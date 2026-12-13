import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hasCode } from '../shared.ts';
import { compileMarkers, compileWorld, type MarkerNode } from './compile.ts';
import { assertTerrainSource, type TerrainSource } from './terrain-source.ts';
import { checkWaterInfrastructure } from './water-infrastructure.ts';

const directories = ['nodes', 'meshes'] as const;
const terrainKinds = new Set(['TerrainRelief', 'TerrainPad', 'WaterOutline']);
const markerKinds = new Set([
  'WorldSettings',
  'PlayerSpawn',
  'Deposit',
  'Blocker',
  'PhysicsBody',
  ...terrainKinds,
]);
const kind = (node: MarkerNode) => node.metadata?.scrapworks?.kind ?? '';
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

interface MeshFile {
  meshes?: MarkerNode[];
  transformNodes?: MarkerNode[];
}

async function checkDirectory(directory: string) {
  const stat = await fs.lstat(directory).catch((error) => {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  });
  if (stat && !stat.isDirectory()) throw new Error(`Expected a local directory at ${directory}`);
}

async function readFileIfPresent(file: string): Promise<string | undefined> {
  try {
    if (!(await fs.lstat(file)).isFile()) throw new Error(`Expected a regular file at ${file}`);
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error;
    return undefined;
  }
}

async function readJsonFiles(directory: string): Promise<Map<string, string>> {
  await checkDirectory(directory);
  const names = await fs.readdir(directory).catch((error) => {
    if (hasCode(error, 'ENOENT')) return [];
    throw error;
  });
  const files = new Map<string, string>();
  for (const name of names.sort()) {
    if (!name.endsWith('.json')) continue;
    const content = await readFileIfPresent(path.join(directory, name));
    if (content !== undefined) files.set(name, content);
  }
  return files;
}

async function sceneFiles(scene: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const directory of directories)
    for (const [name, content] of await readJsonFiles(path.join(scene, directory)))
      files.set(`${directory}/${name}`, content);
  return files;
}

function parseNodes(files: ReadonlyMap<string, string>): MarkerNode[] {
  const sorted = [...files.keys()].sort();
  return directories.flatMap((directory) =>
    sorted
      .filter((file) => file.startsWith(directory + '/'))
      .flatMap((file) => {
        const content = files.get(file)!;
        if (directory === 'nodes') return [JSON.parse(content) as MarkerNode];
        const mesh = JSON.parse(content) as MeshFile;
        return [...(mesh.meshes ?? []), ...(mesh.transformNodes ?? [])];
      }),
  );
}

function dropMarkers(files: Map<string, string>, remove: (node: MarkerNode) => boolean) {
  for (const [file, content] of files) {
    if (file.startsWith('nodes/')) {
      if (remove(JSON.parse(content) as MarkerNode)) files.delete(file);
      continue;
    }
    const mesh = JSON.parse(content) as MeshFile;
    let changed = false;
    for (const node of [...(mesh.meshes ?? []), ...(mesh.transformNodes ?? [])]) {
      if (!remove(node)) continue;
      delete node.metadata?.scrapworks;
      changed = true;
    }
    if (changed) files.set(file, json(mesh));
  }
}

/** Write a saved source file without exposing a half-written JSON document to the exporter. */
export async function writeImportFile(file: string, content: string | undefined) {
  if (content === undefined) {
    await fs.rm(file, { force: true });
    return;
  }
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.writeFile(temporary, content, { flag: 'wx' });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

interface Change {
  file: string;
  previous: string | undefined;
  next: string | undefined;
}

export async function configureImportScene(
  directory: string,
  markerDirectory: string,
  source: TerrainSource,
  { dryRun = false, workDirectory = path.resolve('tmp') } = {},
) {
  const scene = await fs.realpath(directory);
  const original = await sceneFiles(scene);
  const layout = new Map(
    [...(await readJsonFiles(markerDirectory))]
      .filter(([, content]) => markerKinds.has(kind(JSON.parse(content) as MarkerNode)))
      .map(([name, content]) => [`nodes/${name}`, content]),
  );
  const layoutSettings = parseNodes(layout).filter((node) => kind(node) === 'WorldSettings');
  const id = layoutSettings[0]?.metadata?.scrapworks?.id;
  if (layoutSettings.length !== 1 || typeof id !== 'string' || !id.trim())
    throw new Error('Scene markers must supply one WorldSettings marker with a world ID');

  const currentNodes = parseNodes(original);
  const currentSettings = currentNodes.filter((node) => kind(node) === 'WorldSettings');
  const rebake =
    currentSettings.length === 1 &&
    currentSettings[0].metadata?.scrapworks?.id === id &&
    currentNodes.filter((node) => kind(node) === 'PlayerSpawn').length === 1;
  const next = new Map(original);
  dropMarkers(next, (node) =>
    rebake ? terrainKinds.has(kind(node)) : markerKinds.has(kind(node)),
  );
  if (!rebake) {
    for (const [file, content] of layout) {
      if (terrainKinds.has(kind(JSON.parse(content) as MarkerNode))) continue;
      if ([...next.keys()].some((name) => name.toLowerCase() === file.toLowerCase()))
        throw new Error(`Scene marker ${file} conflicts with a retained scene file`);
      next.set(file, content);
    }
  }

  const settings = [...next].find(
    ([file, content]) =>
      file.startsWith('nodes/') && kind(JSON.parse(content) as MarkerNode) === 'WorldSettings',
  );
  if (!settings)
    throw new Error('WorldSettings must be saved as a scene node to configure terrain');
  const [settingsFile, settingsContent] = settings;
  const node = JSON.parse(settingsContent) as MarkerNode;
  const metadata = node.metadata!.scrapworks!;
  const reference = metadata.terrainSource ?? 'terrain/landscape.json';
  if (typeof reference !== 'string' || !/^terrain\/[^/\\:]+\.json$/.test(reference))
    throw new Error(
      'WorldSettings terrainSource must name a JSON file in the scene terrain directory',
    );
  delete metadata.defaultElevationCm;
  delete metadata.terrainCells;
  Object.assign(metadata, {
    columns: source.columns,
    rows: source.rows,
    cellSizeCm: 200,
    elevationSpacingCm: 200,
    terrainSource: reference,
  });
  node.id = id;
  next.set(settingsFile, json(node));

  assertTerrainSource(source);
  const nodes = parseNodes(next);
  const existingIds = new Map<string | number, MarkerNode>();
  for (const node of nodes) {
    for (const identifier of new Set([node.id, node.uniqueId])) {
      if (identifier == null) continue;
      const other = existingIds.get(identifier);
      if (other && (markerKinds.has(kind(node)) || markerKinds.has(kind(other))))
        throw new Error(`Scene marker uses a node identifier already in the scene: ${identifier}`);
      existingIds.set(identifier, node);
    }
  }
  const world = compileMarkers(nodes, source);
  const water = await checkWaterInfrastructure(world);
  await checkDirectory(path.join(scene, 'terrain'));
  const previousTerrain = await readFileIfPresent(path.join(scene, reference));
  const terrain = JSON.stringify(source) + '\n';
  const changes: Change[] = [];
  if (previousTerrain !== terrain)
    changes.push({ file: reference, previous: previousTerrain, next: terrain });
  for (const file of new Set([...original.keys(), ...next.keys()])) {
    const previous = original.get(file);
    const after = next.get(file);
    if (previous !== after) changes.push({ file, previous, next: after });
  }

  const report = { world, water, rebake, changes: changes.length, terrainPath: reference };
  if (dryRun || !changes.length) return { ...report, backup: undefined };
  const lockFile = path.join(scene, '.terrain-import.lock');
  const lock = await fs.open(lockFile, 'wx').catch((error) => {
    if (hasCode(error, 'EEXIST')) throw new Error(`Another import owns ${lockFile}`);
    throw error;
  });
  try {
    if (
      !isDeepStrictEqual(await sceneFiles(scene), original) ||
      (await readFileIfPresent(path.join(scene, reference))) !== previousTerrain
    )
      throw new Error(
        'Scene files changed during validation. Rerun the import using the latest saved scene.',
      );

    await fs.mkdir(workDirectory, { recursive: true });
    const backup = await fs.mkdtemp(path.join(await fs.realpath(workDirectory), 'terrain-import-'));
    for (const change of changes) {
      if (change.previous === undefined) continue;
      const archived = path.join(backup, 'previous', change.file);
      await fs.mkdir(path.dirname(archived), { recursive: true });
      await fs.writeFile(archived, change.previous);
    }
    await fs.writeFile(
      path.join(backup, 'changes.json'),
      json({
        scene,
        replacedOrRemoved: changes
          .filter((change) => change.previous !== undefined)
          .map(({ file }) => file),
        created: changes.filter((change) => change.previous === undefined).map(({ file }) => file),
      }),
    );

    const applied: Change[] = [];
    try {
      for (const change of changes) {
        const file = path.join(scene, change.file);
        if ((await readFileIfPresent(file)) !== change.previous)
          throw new Error(`Scene file changed during import: ${change.file}`);
        await writeImportFile(file, change.next);
        applied.push(change);
      }
      if (!isDeepStrictEqual(await compileWorld(scene), world))
        throw new Error('Saved scene differs from the validated import');
    } catch (error) {
      const failures = [];
      for (const change of applied.reverse()) {
        const file = path.join(scene, change.file);
        try {
          if ((await readFileIfPresent(file)) !== change.next)
            throw new Error(`Cannot roll back concurrently edited file ${change.file}`);
          await writeImportFile(file, change.previous);
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length)
        throw new AggregateError(
          [error, ...failures],
          `Incomplete rollback. Scene backup: ${backup}`,
        );
      throw error;
    }
    return { ...report, backup };
  } finally {
    await lock.close();
    await fs.unlink(lockFile);
  }
}
