#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  createIsolatedConsumer,
  createSmokeTempRoot,
  obtainTarball,
  parseSmokeArgs,
  persistTarball,
  run,
  runBrowserBundle,
  runStrictTypecheck,
} from './lib/smoke-harness.mjs';

const PKG_DIR = path.join(REPO_ROOT, 'packages', 'game-data');
const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();

const distEntry = path.join(PKG_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-smoke-');
try {
  const tarball = obtainTarball({
    pkgDir: PKG_DIR,
    destDir: path.join(tmpRoot, 'pack'),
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

  const consumerDir = createIsolatedConsumer(tmpRoot, [tarball.tgzPath], {
    name: 'external-smoke-consumer',
  });

  const esmScript = `
import assert from 'node:assert/strict';
import {
  resolveSnapshot,
  getMap,
  worldToNormalized,
  getItem,
  getLossBonus,
} from '@cs2-toolkit/game-data';

const res = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
assert.equal(res.status, 'exact');
assert.equal(res.matchedBy, 'gameBuild');

const nuke = getMap(res.snapshot, 'nuke');
assert.ok(nuke);
assert.equal(nuke.calibration.splitZ, -495);

const norm = worldToNormalized(
  { x: nuke.calibration.posX, y: nuke.calibration.posY },
  nuke.calibration,
);
assert.deepEqual(norm, { x: 0, y: 0 });

const normMinimal = worldToNormalized(
  { x: -3230, y: 1713 },
  { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
);
assert.deepEqual(normMinimal, { x: 0, y: 0 });

const ak = getItem(res.snapshot, 'ak47', 'short');
assert.equal(ak?.price, 2700);
assert.equal(getLossBonus(res.snapshot, 2), 2400);
console.log('ESM runtime check passed');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmScript);
  const esmOut = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  const tsConsumer = `
import {
  resolveSnapshot,
  getMap,
  worldToNormalized,
  normalizedToReferencePixel,
  classifyMapLayer,
  getItem,
  getLossBonus,
  type GameDataSnapshot,
} from '@cs2-toolkit/game-data';

const res = resolveSnapshot({ mode: 'realtime', allowRealtimeFallback: true });
if (res.status === 'exact' || res.status === 'realtime-fallback') {
  const snap: GameDataSnapshot = res.snapshot;
  const mirage = getMap(snap, 'de_mirage');
  const norm = worldToNormalized(
    { x: -670, y: -847 },
    { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
  );
  const px = normalizedToReferencePixel(norm, { referenceSize: 1024 });
  const layer = classifyMapLayer(-500, { splitZ: -495 });
  const ak = getItem(snap, 7, 'itemDefinitionId');
  const bonus: number = getLossBonus(snap, 1);
  void mirage;
  void px;
  void layer;
  void ak;
  void bonus;
}
`;
  runStrictTypecheck(consumerDir, tsConsumer);

  const browserEntry = `
export {
  resolveSnapshot,
  getLatestSnapshot,
  getMap,
  worldToNormalized,
  getItem,
  getLossBonus,
} from '@cs2-toolkit/game-data';
`;
  const bundleOutPath = runBrowserBundle(consumerDir, browserEntry);
  const bundleSize = fs.statSync(bundleOutPath).size;

  console.log(
    JSON.stringify(
      {
        tarball: tarball.tgzName,
        tarballBytes: tarball.tarballBytes,
        tarballSha256: tarball.tarballSha256,
        persistedTarball: tarballsDir ? null : persistTarball(tarball, outDir),
        esmCheck: esmOut,
        tsTypecheck: 'passed',
        browserBundleBytes: bundleSize,
        packOutput: tarball.packOutput,
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
