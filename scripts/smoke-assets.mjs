#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GD_DIR = path.join(ROOT, 'packages', 'game-data');
const ASSETS_DIR = path.join(ROOT, 'packages', 'assets');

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

const distEntry = path.join(ASSETS_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], ROOT);
  run('pnpm', ['--filter', '@cs2-toolkit/assets', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-assets-smoke-'));
try {
  const gdPackDir = path.join(tmpRoot, 'gd-pack');
  const assetsPackDir = path.join(tmpRoot, 'assets-pack');
  fs.mkdirSync(gdPackDir, { recursive: true });
  fs.mkdirSync(assetsPackDir, { recursive: true });

  run('pnpm', ['pack', '--pack-destination', gdPackDir], GD_DIR);
  const packOut = run('pnpm', ['pack', '--pack-destination', assetsPackDir], ASSETS_DIR).trim();

  const gdTgz = fs.readdirSync(gdPackDir).find((f) => f.endsWith('.tgz'));
  const assetsTgz = fs.readdirSync(assetsPackDir).find((f) => f.endsWith('.tgz'));
  if (!gdTgz || !assetsTgz) {
    throw new Error('Expected tarballs for @cs2-toolkit/game-data and @cs2-toolkit/assets');
  }

  const gdTgzPath = path.join(gdPackDir, gdTgz);
  const assetsTgzPath = path.join(assetsPackDir, assetsTgz);
  const tgzBytes = fs.readFileSync(assetsTgzPath);
  const tgzSha256 = crypto.createHash('sha256').update(tgzBytes).digest('hex');

  const tarList = run('tar', ['-tzf', assetsTgzPath], tmpRoot).trim().split('\n').filter(Boolean);
  for (const entry of tarList) {
    const rel = entry.replace(/^package\//, '');
    const allowed =
      rel === 'package.json' ||
      rel === 'constants.json' ||
      rel === 'README.md' ||
      rel === 'LICENSE-MIT' ||
      rel === 'LICENSE-APACHE' ||
      rel === 'ASSETS-NOTICE.md' ||
      rel.startsWith('dist/') ||
      rel.startsWith('bin/') ||
      rel.startsWith('files/');
    if (!allowed) {
      throw new Error(`Unexpected file in tarball: ${entry}`);
    }
  }
  for (const required of [
    'package/LICENSE-MIT',
    'package/LICENSE-APACHE',
    'package/ASSETS-NOTICE.md',
    'package/files/manifest.json',
    'package/bin/cs2-assets.mjs',
  ]) {
    if (!tarList.includes(required)) {
      throw new Error(`Tarball is missing required file: ${required}`);
    }
  }

  const sourcePkg = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'package.json'), 'utf8'));
  const packedPkg = JSON.parse(
    run('tar', ['-xOzf', assetsTgzPath, 'package/package.json'], tmpRoot),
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
        name: 'external-assets-smoke-consumer',
        private: true,
        type: 'module',
      },
      null,
      2,
    ),
  );

  run(
    'npm',
    [
      'install',
      '--no-audit',
      '--no-fund',
      '--offline',
      '--cache',
      path.join(tmpRoot, 'npm-cache'),
      gdTgzPath,
      assetsTgzPath,
    ],
    consumerDir,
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

  // Browser bundler smoke (esbuild --platform=browser)
  const esbuildBin = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
  const bundleOutPath = path.join(consumerDir, 'browser-bundle.js');
  const browserEntry = `
export {
  RADAR_CORE_ICON_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
  preloadMapAssets,
} from '@cs2-toolkit/assets';
export { COMPETITIVE_ASSETS_MANIFEST } from '@cs2-toolkit/assets/manifest';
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

  let persistedTarball = null;
  if (outDirArg) {
    const destPath = path.join(path.resolve(ROOT, outDirArg), assetsTgz);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(assetsTgzPath, destPath);
    persistedTarball = path.relative(ROOT, destPath);
  }

  console.log(
    JSON.stringify(
      {
        tarball: assetsTgz,
        tarballBytes: tgzBytes.length,
        tarballSha256: tgzSha256,
        persistedTarball,
        esmCheck: esmOut,
        tsTypecheck: 'passed',
        browserBundleBytes: bundleSize,
        cliSync: cliOut,
        packOutput: packOut.split('\n').pop(),
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
