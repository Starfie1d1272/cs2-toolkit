#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  REPO_ROOT,
  assertWorkspaceRangePreserved,
  createIsolatedConsumer,
  createSmokeTempRoot,
  obtainTarball,
  parseSmokeArgs,
  persistTarball,
  run,
  runBrowserBundle,
  runStrictTypecheck,
} from './lib/smoke-harness.mjs';

const GAME_DATA_DIR = path.join(REPO_ROOT, 'packages', 'game-data');
const ASSETS_DIR = path.join(REPO_ROOT, 'packages', 'assets');
const RADAR_DIR = path.join(REPO_ROOT, 'packages', 'radar');
const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();

const distEntry = path.join(RADAR_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], REPO_ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/assets', 'build'], REPO_ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/radar', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-radar-smoke-');
try {
  const gameDataTarball = obtainTarball({
    pkgDir: GAME_DATA_DIR,
    destDir: path.join(tmpRoot, 'game-data-pack'),
    tarballsDir,
    filePrefix: 'cs2-toolkit-game-data-',
    verifyOptions: {
      isAllowedEntry: (rel) =>
        rel === 'package.json' ||
        rel === 'README.md' ||
        rel === 'LICENSE-MIT' ||
        rel === 'LICENSE-APACHE' ||
        rel.startsWith('dist/'),
    },
  });

  const assetsTarball = obtainTarball({
    pkgDir: ASSETS_DIR,
    destDir: path.join(tmpRoot, 'assets-pack'),
    tarballsDir,
    filePrefix: 'cs2-toolkit-assets-',
    verifyOptions: {
      isAllowedEntry: (rel) =>
        rel === 'package.json' ||
        rel === 'constants.json' ||
        rel === 'README.md' ||
        rel === 'LICENSE-MIT' ||
        rel === 'LICENSE-APACHE' ||
        rel === 'ASSETS-NOTICE.md' ||
        rel.startsWith('dist/') ||
        rel.startsWith('bin/') ||
        rel.startsWith('files/'),
    },
  });

  const radarTarball = obtainTarball({
    pkgDir: RADAR_DIR,
    destDir: path.join(tmpRoot, 'radar-pack'),
    tarballsDir,
    filePrefix: 'cs2-toolkit-radar-',
    verifyOptions: {
      isAllowedEntry: (rel) =>
        rel === 'package.json' ||
        rel === 'README.md' ||
        rel === 'LICENSE-MIT' ||
        rel === 'LICENSE-APACHE' ||
        rel === 'THIRD-PARTY-NOTICES.md' ||
        rel.startsWith('dist/'),
      forbiddenEntryPattern: /\.(png|jpg|jpeg|webp|svg|woff2?|ttf)$/i,
      requiredEntries: [
        'package/THIRD-PARTY-NOTICES.md',
        'package/dist/index.js',
        'package/dist/geometry.js',
        'package/dist/react.js',
      ],
    },
  });

  assertWorkspaceRangePreserved(RADAR_DIR, radarTarball.packedPackage, '@cs2-toolkit/game-data');

  // Install all 3 tarballs without react to prove . and ./geometry have zero hard React dependency.
  const consumerDir = createIsolatedConsumer(
    tmpRoot,
    [gameDataTarball.tgzPath, assetsTarball.tgzPath, radarTarball.tgzPath],
    { name: 'external-radar-smoke-consumer' },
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
  runStrictTypecheck(consumerDir, tsConsumer);

  // Standalone consumer: game-data + radar only, proving radar needs neither assets nor react.
  const standaloneDir = createIsolatedConsumer(
    path.join(tmpRoot, 'standalone'),
    [gameDataTarball.tgzPath, radarTarball.tgzPath],
    { name: 'external-radar-standalone-smoke-consumer' },
  );

  const standaloneScript = `
import assert from 'node:assert/strict';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { createRadarMapInfo, sampleReplayState } from '@cs2-toolkit/radar';
import {
  resolveRadarCanvasPlacement,
  worldToCanvasPoint,
} from '@cs2-toolkit/radar/geometry';

await assert.rejects(() => import('@cs2-toolkit/assets'));
await assert.rejects(() => import('react'));

const snap = getLatestSnapshot();
const nukeDef = getMap(snap, 'de_nuke');
assert.ok(nukeDef);

const mapInfo = createRadarMapInfo(nukeDef);
const replayState = sampleReplayState({ mapId: 'de_nuke', mapInfo, samples: [] }, 0);
assert.equal(replayState.mapId, 'de_nuke');

const placement = resolveRadarCanvasPlacement(
  'de_nuke',
  'default',
  'clean',
  undefined,
  nukeDef.calibration.calibrationSha256,
);
assert.ok(placement);
assert.equal(typeof worldToCanvasPoint, 'function');
console.log('ESM standalone radar check passed (no assets, no react)');
`;
  fs.writeFileSync(path.join(standaloneDir, 'smoke.mjs'), standaloneScript);
  const standaloneOut = run(process.execPath, ['smoke.mjs'], standaloneDir).trim();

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
  const bundleOutPath = runBrowserBundle(consumerDir, browserEntry);
  const bundleBytes = fs.readFileSync(bundleOutPath);
  const bundleGzipBytes = zlib.gzipSync(bundleBytes).length;

  console.log(
    JSON.stringify(
      {
        tarball: radarTarball.tgzName,
        tarballBytes: radarTarball.tarballBytes,
        tarballSha256: radarTarball.tarballSha256,
        persistedTarball: tarballsDir ? null : persistTarball(radarTarball, outDir),
        esmCheck: esmOut,
        standaloneCheck: standaloneOut,
        tsTypecheck: 'passed (3-package zero-cast)',
        browserBundleBytes: bundleBytes.length,
        browserBundleGzipBytes: bundleGzipBytes,
        packOutput: radarTarball.packOutput,
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
