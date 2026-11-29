#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GAME_DATA_DIR = path.join(ROOT, 'packages', 'game-data');
const RADAR_DIR = path.join(ROOT, 'packages', 'radar');

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const outDirIdx = args.indexOf('--out-dir');
const outDirArg = outDirIdx !== -1 ? args[outDirIdx + 1] : null;

const distEntry = path.join(RADAR_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/radar', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-radar-smoke-'));
try {
  run('pnpm', ['pack', '--pack-destination', tmpRoot], GAME_DATA_DIR);
  const packOut = run('pnpm', ['pack', '--pack-destination', tmpRoot], RADAR_DIR).trim();

  const tgzFiles = fs.readdirSync(tmpRoot).filter((f) => f.endsWith('.tgz'));
  const gameDataTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-game-data-'));
  const radarTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-radar-'));
  if (!gameDataTgz || !radarTgz) {
    throw new Error(
      `Expected game-data and radar tarballs in ${tmpRoot}, found: ${tgzFiles.join(', ')}`,
    );
  }

  const radarTgzPath = path.join(tmpRoot, radarTgz);
  const gameDataTgzPath = path.join(tmpRoot, gameDataTgz);
  const radarTgzBytes = fs.readFileSync(radarTgzPath);
  const radarTgzSha256 = crypto.createHash('sha256').update(radarTgzBytes).digest('hex');

  const tarList = run('tar', ['-tzf', radarTgzPath], tmpRoot).trim().split('\n').filter(Boolean);
  for (const entry of tarList) {
    const rel = entry.replace(/^package\//, '');
    const allowed =
      rel === 'package.json' ||
      rel === 'README.md' ||
      rel === 'LICENSE-MIT' ||
      rel === 'LICENSE-APACHE' ||
      rel === 'THIRD-PARTY-NOTICES.md' ||
      rel.startsWith('dist/');
    if (!allowed) {
      throw new Error(`Unexpected file in tarball: ${entry}`);
    }
    if (/\.(png|jpg|jpeg|webp|svg|woff2?|ttf)$/i.test(rel)) {
      throw new Error(`Binary/font asset is forbidden in @cs2-toolkit/radar: ${entry}`);
    }
  }
  for (const required of [
    'package/LICENSE-MIT',
    'package/LICENSE-APACHE',
    'package/THIRD-PARTY-NOTICES.md',
    'package/dist/index.js',
    'package/dist/geometry.js',
    'package/dist/react.js',
  ]) {
    if (!tarList.includes(required)) {
      throw new Error(`Tarball is missing ${required}`);
    }
  }

  const consumerDir = path.join(tmpRoot, 'consumer');
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify(
      {
        name: 'external-radar-smoke-consumer',
        private: true,
        type: 'module',
      },
      null,
      2,
    ),
  );

  // Install without react to prove . and ./geometry have zero hard React dependency.
  run(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--offline',
      '--cache',
      path.join(tmpRoot, 'npm-cache'),
      gameDataTgzPath,
      radarTgzPath,
    ],
    consumerDir,
  );

  const esmScript = `
import assert from 'node:assert/strict';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RealtimePresenter,
  ReplaySampler,
  broadcastTheme,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
  sampleReplayState,
} from '@cs2-toolkit/radar';
import {
  clientPointToNormalized,
  radarCanvasPoint,
  resolveRadarCanvasPlacement,
  worldToCanvasPoint,
} from '@cs2-toolkit/radar/geometry';

assert.equal(cleanTheme.id, 'clean');
assert.equal(broadcastTheme.id, 'broadcast');
assert.equal(typeof createRadarRenderer, 'function');

const snap = getLatestSnapshot();
const mirageInfo = createRadarMapInfo(getMap(snap, 'de_mirage'));

const presenter = new RealtimePresenter({
  resolveMap: (id) => (id === 'de_mirage' ? mirageInfo : null),
});
presenter.accept({
  boundary: 'b1',
  sequence: 1,
  mapId: 'de_mirage',
  layers: ['single'],
  activeLayer: 'single',
  payload: { players: [], bomb: null, grenades: [] },
}, 1000);
const renderState = presenter.getRenderState(1000);
assert.equal(renderState.mapId, 'de_mirage');
assert.deepEqual(renderState.requiredFloors, ['default']);

const placement = resolveRadarCanvasPlacement('de_nuke', 'lower', 'broadcast');
assert.ok(placement);
const pt = radarCanvasPoint({ x: 0.55, y: 0.52 }, placement.viewport, placement.rect);
const recovered = clientPointToNormalized(
  { x: pt.x / 2, y: pt.y / 2 },
  { left: 0, top: 0, width: 500, height: 500 },
  placement,
);
assert.ok(Math.abs(recovered.x - 0.55) < 1e-6);
assert.ok(Math.abs(recovered.y - 0.52) < 1e-6);

const replayState = sampleReplayState({ mapId: 'de_mirage', mapInfo: mirageInfo, samples: [] }, 0);
assert.equal(replayState.mapId, 'de_mirage');
assert.equal(typeof ReplaySampler, 'function');
assert.equal(typeof worldToCanvasPoint, 'function');
console.log('ESM runtime check passed (react-free)');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmScript);
  const esmOut = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  const tsConsumer = `
import {
  RealtimePresenter,
  ReplaySampler,
  cleanTheme,
  broadcastTheme,
  createRadarMapInfo,
  createRadarRenderer,
  sampleReplayState,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarMapInfo,
  type RadarRenderState,
  type RadarStatus,
} from '@cs2-toolkit/radar';
import {
  clientPointToNormalized,
  resolveRadarCanvasPlacement,
  worldToCanvasPoint,
} from '@cs2-toolkit/radar/geometry';

const pt = worldToCanvasPoint(
  { x: -3230, y: 1713 },
  { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
);
const placement = resolveRadarCanvasPlacement('de_nuke', 'default', 'clean');
const norm = clientPointToNormalized(
  { x: 100, y: 100 },
  { left: 0, top: 0, width: 500, height: 500 },
  placement,
);
void pt;
void norm;
void cleanTheme;
void broadcastTheme;
void createRadarMapInfo;
void createRadarRenderer;
void sampleReplayState;
void RealtimePresenter;
void ReplaySampler;
type _Check = [RadarAssetProvider, RadarDiagnostic, RadarMapInfo, RadarRenderState, RadarStatus];
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.ts'), tsConsumer);
  fs.writeFileSync(
    path.join(consumerDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        lib: ['ES2022', 'DOM'],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['smoke.ts'],
    }),
  );
  const tscBin = path.join(ROOT, 'node_modules', '.bin', 'tsc');
  run(tscBin, ['-p', 'tsconfig.json'], consumerDir);

  const esbuildBin = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
  const bundleOutPath = path.join(consumerDir, 'browser-bundle.js');
  const browserEntry = `
export {
  RealtimePresenter,
  ReplaySampler,
  broadcastTheme,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
  sampleReplayState,
} from '@cs2-toolkit/radar';
`;
  fs.writeFileSync(path.join(consumerDir, 'browser-entry.mjs'), browserEntry);
  run(
    esbuildBin,
    [
      'browser-entry.mjs',
      '--bundle',
      '--platform=browser',
      '--format=esm',
      '--minify',
      `--outfile=${bundleOutPath}`,
    ],
    consumerDir,
  );
  const bundleBytes = fs.readFileSync(bundleOutPath);
  const bundleGzipBytes = zlib.gzipSync(bundleBytes).length;

  let persistedTarball = null;
  if (outDirArg) {
    const destPath = path.join(path.resolve(ROOT, outDirArg), radarTgz);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(radarTgzPath, destPath);
    persistedTarball = path.relative(ROOT, destPath);
  }

  console.log(
    JSON.stringify(
      {
        tarball: radarTgz,
        tarballBytes: radarTgzBytes.length,
        tarballSha256: radarTgzSha256,
        persistedTarball,
        esmCheck: esmOut,
        tsTypecheck: 'passed',
        browserBundleBytes: bundleBytes.length,
        browserBundleGzipBytes: bundleGzipBytes,
        packOutput: packOut.split('\n').pop(),
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
