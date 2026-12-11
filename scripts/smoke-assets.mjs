#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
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

const GD_DIR = path.join(REPO_ROOT, 'packages', 'game-data');
const ASSETS_DIR = path.join(REPO_ROOT, 'packages', 'assets');
const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();

const distEntry = path.join(ASSETS_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], REPO_ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/assets', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-assets-smoke-');
try {
  const gameDataTarball = obtainTarball({
    pkgDir: GD_DIR,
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
      requiredEntries: [
        'package/ASSETS-NOTICE.md',
        'package/files/manifest.json',
        'package/bin/cs2-assets.mjs',
      ],
    },
  });

  assertWorkspaceRangePreserved(ASSETS_DIR, assetsTarball.packedPackage, '@cs2-toolkit/game-data');

  const consumerDir = createIsolatedConsumer(
    tmpRoot,
    [gameDataTarball.tgzPath, assetsTarball.tgzPath],
    { name: 'external-assets-smoke-consumer' },
  );

  const esmScript = `
import assert from 'node:assert/strict';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RADAR_CORE_ICON_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
} from '@cs2-toolkit/assets';
import { COMPETITIVE_ASSETS_MANIFEST, BUILD_ID } from '@cs2-toolkit/assets/manifest';

assert.equal(BUILD_ID, '26879581');
assert.equal(COMPETITIVE_ASSETS_MANIFEST.coveredByToolkitCodeLicense, false);
assert.equal(RADAR_CORE_ICON_IDS.length, 7);

const provider = createAssetProvider({ baseUrl: '/assets/cs2' });
const snap = getLatestSnapshot();
const nuke = getMap(snap, 'de_nuke');
assert.ok(nuke);
const compat = checkMapAssetCompatibility(nuke, provider);
assert.equal(compat.status, 'strict-match');
assert.equal(compat.compatible, true);
assert.equal(compat.verifiedAssets?.mapId, 'de_nuke');
assert.deepEqual(compat.verifiedAssets?.requiredFloors, ['default', 'lower']);
assert.ok(compat.verifiedAssets?.floors.default);
assert.ok(compat.verifiedAssets?.floors.lower);
assert.ok(provider.getItemIconAsset('weapon_smokegrenade'));
console.log('ESM runtime check passed');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmScript);
  const esmOut = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  const tsConsumer = `
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RADAR_CORE_ICON_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
  preloadMapAssets,
  type RadarAssetProvider,
  type RadarMapAssetDescriptor,
  type RadarIconAssetDescriptor,
  type RadarImageSource,
} from '@cs2-toolkit/assets';
import { COMPETITIVE_ASSETS_MANIFEST } from '@cs2-toolkit/assets/manifest';

const provider: RadarAssetProvider = createAssetProvider({ baseUrl: '/assets/cs2' });
const snap = getLatestSnapshot();
const mirage = getMap(snap, 'de_mirage')!;
const compat = checkMapAssetCompatibility(mirage, provider);
const mapAsset: RadarMapAssetDescriptor | null = provider.getMapAsset('de_mirage', 'default');
const iconAsset: RadarIconAssetDescriptor | null = provider.getItemIconAsset(RADAR_CORE_ICON_IDS[0]);
void compat;
void mapAsset;
void iconAsset;
void preloadMapAssets;
void COMPETITIVE_ASSETS_MANIFEST;
type _Img = RadarImageSource;
`;
  runStrictTypecheck(consumerDir, tsConsumer);

  const browserEntry = `
export {
  RADAR_CORE_ICON_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
  preloadMapAssets,
} from '@cs2-toolkit/assets';
export { COMPETITIVE_ASSETS_MANIFEST } from '@cs2-toolkit/assets/manifest';
`;
  const bundleOutPath = runBrowserBundle(consumerDir, browserEntry);
  const bundleSize = fs.statSync(bundleOutPath).size;

  // CLI smoke: cs2-assets sync --profile radar
  const syncTarget = path.join(consumerDir, 'public-radar');
  const cliBin = path.join(consumerDir, 'node_modules', '.bin', 'cs2-assets');
  const cliOut = run(
    cliBin,
    ['sync', '--profile', 'radar', '--target', syncTarget],
    consumerDir,
  ).trim();
  if (!fs.existsSync(path.join(syncTarget, 'manifest.json'))) {
    throw new Error('cs2-assets sync did not produce manifest.json');
  }

  console.log(
    JSON.stringify(
      {
        tarball: assetsTarball.tgzName,
        tarballBytes: assetsTarball.tarballBytes,
        tarballSha256: assetsTarball.tarballSha256,
        persistedTarball: tarballsDir ? null : persistTarball(assetsTarball, outDir),
        esmCheck: esmOut,
        tsTypecheck: 'passed',
        browserBundleBytes: bundleSize,
        cliSync: cliOut,
        packOutput: assetsTarball.packOutput,
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
