import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  createSmokeTempRoot,
  obtainTarball,
  parseSmokeArgs,
  persistTarball,
  run,
  runBrowserBundle,
  runStrictTypecheck,
  assertNoNodeBuiltinImports,
} from './lib/smoke-harness.mjs';

const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();
if (!skipBuild) run('pnpm', ['--filter', '@cs2-toolkit/replay...', 'build'], REPO_ROOT);
const tmp = createSmokeTempRoot('cs2-toolkit-replay-');
try {
  const pack = (name) =>
    obtainTarball({
      pkgDir: path.join(REPO_ROOT, 'packages', name),
      destDir: path.join(tmp, name),
      tarballsDir,
      filePrefix: 'cs2-toolkit-' + name + '-',
      verifyOptions: {
        isAllowedEntry: (rel) =>
          [
            'package.json',
            'README.md',
            'LICENSE-MIT',
            'LICENSE-APACHE',
            'THIRD-PARTY-NOTICES.md',
          ].includes(rel) || rel.startsWith('dist/'),
        requiredEntries:
          name === 'replay'
            ? [
                'package/THIRD-PARTY-NOTICES.md',
                'package/dist/heatmap.d.ts',
                'package/dist/index.d.ts',
              ]
            : [],
      },
    });
  const replay = pack('replay');
  assert.deepEqual(replay.packedPackage.dependencies, {
    '@cs2-toolkit/game-data': '^1.0.0',
    '@cs2-toolkit/radar': '^1.0.0',
  });
  const consumer = path.join(tmp, 'consumer');
  fs.mkdirSync(consumer);
  fs.writeFileSync(
    path.join(consumer, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { '@cs2-toolkit/replay': 'file:' + replay.tgzPath },
      overrides: {
        '@cs2-toolkit/game-data': 'file:' + pack('game-data').tgzPath,
        '@cs2-toolkit/radar': 'file:' + pack('radar').tgzPath,
      },
    }),
  );
  run(
    'npm',
    [
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache',
      path.join(tmp, 'cache'),
    ],
    consumer,
  );
  assert.deepEqual(
    Object.keys(
      JSON.parse(fs.readFileSync(path.join(consumer, 'package-lock.json'), 'utf8')).packages,
    )
      .filter(Boolean)
      .sort(),
    ['game-data', 'radar', 'replay'].map((name) => 'node_modules/@cs2-toolkit/' + name),
  );
  const entry = `
    import { replayFrameIndex, buildRadarReplayTimeline } from '@cs2-toolkit/replay';
    import { damageHeatmapPoints, HeatmapRenderer } from '@cs2-toolkit/replay/heatmap';
    if (replayFrameIndex({startTick:10,tickStep:8,frameCount:2},19)!==1 || damageHeatmapPoints({damages:[]},'victim')?.length!==0) throw Error('bad replay');
    export {buildRadarReplayTimeline,HeatmapRenderer};
  `;
  run(process.execPath, ['--input-type=module', '-e', entry], consumer);
  runStrictTypecheck(consumer, entry, { skipLibCheck: false });
  const bundle = runBrowserBundle(consumer, entry);
  assertNoNodeBuiltinImports(bundle, 'replay');
  persistTarball(replay, outDir);
  console.log(replay.tgzName, replay.tarballBytes, 'bytes', replay.tarballSha256);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
