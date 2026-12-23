import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { hasTreeAreas, type TreeAreaSource } from '../../src/core/tree-areas.ts';
import { hasCode } from '../shared.ts';
import {
  createLayoutMarker,
  defaultLayoutSettings,
  layoutMarkers,
  type AuthoringLayout,
} from './authoring-layout.ts';
import { compileMarkers, compileWorld, markerTransforms, type MarkerNode } from './compile.ts';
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
const authoredKinds = new Set(['PlayerSpawn', 'Deposit']);
const kind = (node: MarkerNode) => node.metadata?.scrapworks?.kind ?? '';
/** Areas painted for another terrain size no longer line up with the ground. */
const fitsTerrain = (areas: TreeAreaSource, { columns, rows }: TerrainSource) =>
  areas.columns === columns && areas.rows === rows;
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
  markerDirectory: string | undefined,
  source: TerrainSource,
  {
    dryRun = false,
    workDirectory = path.resolve('tmp'),
    authoredLayout,
  }: {
    dryRun?: boolean;
    workDirectory?: string;
    authoredLayout?: AuthoringLayout;
  } = {},
) {
  const scene = await fs.realpath(directory);
  const original = await sceneFiles(scene);
  const layout = new Map(
    [...(markerDirectory ? await readJsonFiles(markerDirectory) : [])]
      .filter(([, content]) => markerKinds.has(kind(JSON.parse(content) as MarkerNode)))
      .map(([name, content]) => [`nodes/${name}`, content]),
  );
  const layoutSettings = parseNodes(layout).filter((node) => kind(node) === 'WorldSettings');
  const templateId = layoutSettings[0]?.metadata?.scrapworks?.id;
  if (
    markerDirectory &&
    (layoutSettings.length !== 1 || typeof templateId !== 'string' || !templateId.trim())
  )
    throw new Error('Scene markers must supply one WorldSettings marker with a world ID');
  if (authoredLayout && templateId !== undefined && authoredLayout.worldId !== templateId)
    throw new Error(`The Terrain Lab layout must use the profile map ID (${templateId})`);
  const id = authoredLayout?.worldId ?? templateId;
  if (!id) throw new Error('Provide sceneMarkers or a Terrain Lab layout to configure the scene');

  const currentNodes = parseNodes(original);
  const currentSettings = currentNodes.filter((node) => kind(node) === 'WorldSettings');
  const rebake =
    currentSettings.length === 1 &&
    currentSettings[0].metadata?.scrapworks?.id === id &&
    (authoredLayout !== undefined ||
      currentNodes.filter((node) => kind(node) === 'PlayerSpawn').length === 1);
  const next = new Map(original);
  dropMarkers(next, (node) =>
    rebake ? terrainKinds.has(kind(node)) : markerKinds.has(kind(node)),
  );

  const claimed = new Set([...currentNodes, ...parseNodes(layout)].map((node) => node.uniqueId));
  let generatedId = 910002000;
  const nextId = () => {
    while (claimed.has(generatedId)) generatedId++;
    return generatedId++;
  };
  const add = (file: string, content: string) => {
    if ([...next.keys()].some((name) => name.toLowerCase() === file.toLowerCase()))
      throw new Error(`Scene marker ${file} conflicts with a retained scene file`);
    next.set(file, content);
  };
  if (!rebake) {
    for (const [file, content] of layout) {
      if (terrainKinds.has(kind(JSON.parse(content) as MarkerNode))) continue;
      add(file, content);
    }
    if (!markerDirectory && authoredLayout)
      add(
        'nodes/terrain-lab-world.json',
        json(defaultLayoutSettings(authoredLayout, source, nextId)),
      );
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
  const painted = authoredLayout?.treeAreas ?? node.metadata!.treeAreas;
  if (painted && hasTreeAreas(painted) && fitsTerrain(painted, source))
    node.metadata!.treeAreas = painted;
  else delete node.metadata!.treeAreas;
  node.id = id;
  next.set(settingsFile, json(node));

  if (authoredLayout) {
    const reusable = new Map<string, { file: string; node: MarkerNode }>();
    for (const [file, content] of next) {
      if (!file.startsWith('nodes/')) continue;
      const existing = JSON.parse(content) as MarkerNode;
      if (authoredKinds.has(kind(existing)) && existing.metadata?.scrapworks)
        reusable.set(existing.metadata.scrapworks.id, { file, node: existing });
    }
    dropMarkers(next, (existing) => authoredKinds.has(kind(existing)));
    const origin = markerTransforms(parseNodes(next))(node).position;
    for (const { marker, position } of layoutMarkers(authoredLayout, origin)) {
      const existing = reusable.get(marker.id);
      const retained =
        existing &&
        kind(existing.node) === marker.kind &&
        existing.node.parentId == null &&
        existing.node.metadata?.parentId == null
          ? existing
          : undefined;
      if (!retained) {
        add(
          `nodes/terrain-lab-marker-${marker.id}.json`,
          json(createLayoutMarker(marker, position, nextId())),
        );
        continue;
      }
      const updated = retained.node;
      updated.position = position;
      updated.rotation = [0, 0, 0];
      delete updated.rotationQuaternion;
      updated.scaling = [1, 1, 1];
      Object.assign(updated.metadata!.scrapworks!, marker);
      add(retained.file, json(updated));
    }
  }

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
