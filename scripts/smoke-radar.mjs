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
const ASSETS_DIR = path.join(ROOT, 'packages', 'assets');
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
  run('pnpm', ['--filter', '@cs2-toolkit/assets', 'build'], ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/radar', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-radar-smoke-'));
try {
  run('pnpm', ['pack', '--pack-destination', tmpRoot], GAME_DATA_DIR);
  run('pnpm', ['pack', '--pack-destination', tmpRoot], ASSETS_DIR);
  const packOut = run('pnpm', ['pack', '--pack-destination', tmpRoot], RADAR_DIR).trim();

  const tgzFiles = fs.readdirSync(tmpRoot).filter((f) => f.endsWith('.tgz'));
  const gameDataTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-game-data-'));
  const assetsTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-assets-'));
  const radarTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-radar-'));
  if (!gameDataTgz || !assetsTgz || !radarTgz) {
    throw new Error(
      `Expected game-data, assets, and radar tarballs in ${tmpRoot}, found: ${tgzFiles.join(', ')}`,
    );
  }

  const gameDataTgzPath = path.join(tmpRoot, gameDataTgz);
  const assetsTgzPath = path.join(tmpRoot, assetsTgz);
  const radarTgzPath = path.join(tmpRoot, radarTgz);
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

  const sourcePkg = JSON.parse(fs.readFileSync(path.join(RADAR_DIR, 'package.json'), 'utf8'));
  const packedPkg = JSON.parse(
    run('tar', ['-xOzf', radarTgzPath, 'package/package.json'], tmpRoot),
  );
  const sourceGameDataSpec = sourcePkg.dependencies?.['@cs2-toolkit/game-data'];
  if (
    typeof sourceGameDataSpec !== 'string' ||
    !/^workspace:\^\d+\.\d+\.\d+$/.test(sourceGameDataSpec)
  ) {
    throw new Error(
      `Expected explicit caret workspace range for @cs2-toolkit/game-data in source package.json, got: ${sourceGameDataSpec}`,
    );
  }
  const expectedPackedRange = sourceGameDataSpec.slice('workspace:'.length);
  for (const [dep, spec] of Object.entries(packedPkg.dependencies ?? {})) {
    if (typeof spec === 'string' && spec.startsWith('workspace:')) {
      throw new Error(`Tarball package.json leaked workspace protocol for ${dep}: ${spec}`);
    }
  }
  const packedGameDataSpec = packedPkg.dependencies?.['@cs2-toolkit/game-data'];
  if (packedGameDataSpec !== expectedPackedRange) {
    throw new Error(
      `Expected packed @cs2-toolkit/game-data range "${expectedPackedRange}", got: ${packedGameDataSpec}`,
    );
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

  // Install all 3 tarballs without react to prove . and ./geometry have zero hard React dependency.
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
      assetsTgzPath,
      radarTgzPath,
    ],
    consumerDir,
  );

  const esmScript = `
import assert from 'node:assert/strict';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { checkMapAssetCompatibility, createAssetProvider } from '@cs2-toolkit/assets';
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
const nukeDef = getMap(snap, 'de_nuke');
assert.ok(nukeDef);
const provider = createAssetProvider();
const compat = checkMapAssetCompatibility(nukeDef, provider);
assert.equal(compat.compatible, true);
assert.ok(compat.verifiedAssets);

const nukeInfo = createRadarMapInfo(nukeDef);
const presenter = new RealtimePresenter({
  resolveMap: (id) => (id === 'de_nuke' ? nukeInfo : null),
});
presenter.accept({
  boundary: 'b1',
  sequence: 1,
  mapId: 'de_nuke',
  layers: ['default', 'lower'],
  activeLayer: 'default',
  payload: { players: [], bomb: null, grenades: [] },
}, 1000);
const renderState = presenter.getRenderState(1000);
assert.equal(renderState.mapId, 'de_nuke');
assert.deepEqual(renderState.requiredFloors, ['default', 'lower']);

const placement = resolveRadarCanvasPlacement(
  'de_nuke',
  'lower',
  'broadcast',
  undefined,
  nukeDef.calibration.calibrationSha256,
);
assert.ok(placement);
const pt = radarCanvasPoint({ x: 0.55, y: 0.52 }, placement.viewport, placement.rect);
const recovered = clientPointToNormalized(
  { x: pt.x / 2, y: pt.y / 2 },
  { left: 0, top: 0, width: 500, height: 500 },
  placement,
);
assert.ok(Math.abs(recovered.x - 0.55) < 1e-6);
assert.ok(Math.abs(recovered.y - 0.52) < 1e-6);

const replayState = sampleReplayState({ mapId: 'de_nuke', mapInfo: nukeInfo, samples: [] }, 0);
assert.equal(replayState.mapId, 'de_nuke');
assert.equal(typeof ReplaySampler, 'function');
assert.equal(typeof worldToCanvasPoint, 'function');
console.log('ESM 3-package runtime check passed (react-free)');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmScript);
  const esmOut = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  // Strict TypeScript cross-3-package contract check with ZERO type casts.
  const tsConsumer = `
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { checkMapAssetCompatibility, createAssetProvider } from '@cs2-toolkit/assets';
import {
  RealtimePresenter,
  ReplaySampler,
  broadcastTheme,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
  sampleReplayState,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarMapInfo,
  type RadarRenderState,
  type RadarStatus,
  type RadarVerifiedMapAssets,
} from '@cs2-toolkit/radar';
import {
  clientPointToNormalized,
  resolveRadarCanvasPlacement,
  worldToCanvasPoint,
} from '@cs2-toolkit/radar/geometry';

const snap = getLatestSnapshot();
const nukeDef = getMap(snap, 'de_nuke');
if (nukeDef) {
  const provider = createAssetProvider();
  const radarProvider: RadarAssetProvider = provider;
  const compat = checkMapAssetCompatibility(nukeDef, provider);
  const verified: RadarVerifiedMapAssets | null = compat.verifiedAssets;
  const info: RadarMapInfo = createRadarMapInfo(nukeDef);
  const bindToCanvas = (canvas: HTMLCanvasElement) => {
    const renderer = createRadarRenderer(canvas, {
      assetProvider: radarProvider,
      verifiedAssets: verified,
    });
    renderer.setMapResources(radarProvider, verified);
    return renderer;
  };
  void info;
  void bindToCanvas;
}

const pt = worldToCanvasPoint(
  { x: -3230, y: 1713 },
  { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
);
const placement = resolveRadarCanvasPlacement(
  'de_nuke',
  'default',
  'clean',
  undefined,
  nukeDef?.calibration.calibrationSha256,
);
const norm = clientPointToNormalized(
  { x: 100, y: 100 },
  { left: 0, top: 0, width: 500, height: 500 },
  placement,
);
void pt;
void norm;
void cleanTheme;
void broadcastTheme;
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
        tsTypecheck: 'passed (3-package zero-cast)',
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
