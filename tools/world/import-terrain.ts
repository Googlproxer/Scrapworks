import path from 'node:path';
import { parseArgs, styleText } from 'node:util';
import { errorMessage } from '../shared.ts';
import { configureImportScene, writeImportFile } from './configure-import-scene.ts';
import { loadLibreTerrainImport } from './libreterrain.ts';
import { terrainSourceWorld } from './terrain-source.ts';
import { checkWaterInfrastructure } from './water-infrastructure.ts';

const usage =
  'Usage: yarn world:import-terrain --profile <import-profile.json> (--scene <scene-directory> [--layout <terrain-lab-layout.json>] [--dry-run] | --out <terrain-source.json>)';
const stdout = { stream: process.stdout };
const stderr = { stream: process.stderr };

function printWaterReport(report: Awaited<ReturnType<typeof checkWaterInfrastructure>>) {
  const { sourceCount, accessible, warnings } = report;
  if (accessible.length)
    console.log(
      `Pump and return sites found at ${accessible.length} of ${sourceCount} water sources.`,
    );
  for (const warning of warnings)
    console.warn(`${styleText('yellow', 'Warning:', stderr)} ${warning}`);
}

try {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string' },
      out: { type: 'string' },
      scene: { type: 'string' },
      layout: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) console.log(usage);
  else {
    if (
      !values.profile ||
      !!values.out === !!values.scene ||
      ((values['dry-run'] || values.layout) && !values.scene)
    )
      throw new Error(usage);
    const profile = path.resolve(values.profile);
    const { source, markerDirectory, authoredLayout } = await loadLibreTerrainImport(
      profile,
      values.layout,
    );
    if (values.scene) {
      if (!markerDirectory && !authoredLayout)
        throw new Error('Set sceneMarkers in the import profile or supply a Terrain Lab --layout');
      const report = await configureImportScene(values.scene, markerDirectory, source, {
        dryRun: values['dry-run'],
        authoredLayout,
      });
      printWaterReport(report.water);
      const label = values['dry-run'] ? 'Validated scene import' : 'Configured scene';
      const action = authoredLayout
        ? 'applied Terrain Lab layout'
        : report.rebake
          ? 'kept existing placement'
          : 'applied profile layout';
      console.log(
        `${styleText('green', label, stdout)} ${report.world.id} in ${path.resolve(values.scene)} (${action})`,
      );
      console.log(`${report.changes} source file changes${values['dry-run'] ? ' planned' : ''}`);
      if (report.backup)
        console.log(`${styleText('cyan', 'Previous source files:', stdout)} ${report.backup}`);
    } else {
      const target = path.resolve(values.out!);
      if (
        path.extname(target) !== '.json' ||
        target === profile ||
        path.basename(target) === 'build.json'
      )
        throw new Error(
          'Choose a JSON output filename separate from the profile and build manifest',
        );
      const water = await checkWaterInfrastructure(terrainSourceWorld(source), false);
      await writeImportFile(target, JSON.stringify(source) + '\n');
      printWaterReport(water);
      console.log(`${styleText('green', 'Imported terrain', stdout)} to ${target}`);
    }
    const { columns, rows, landscape } = source;
    console.log(
      `${columns * 2} × ${rows * 2} m, ${landscape.elevation.length} height chunks and ${landscape.water.length} water bodies`,
    );
  }
} catch (error) {
  console.error(`${styleText('red', 'Terrain import failed:', stderr)} ${errorMessage(error)}`);
  process.exitCode = 1;
}
