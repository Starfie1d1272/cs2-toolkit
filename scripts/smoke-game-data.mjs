#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PKG_DIR = path.join(ROOT, 'packages', 'game-data');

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

const distEntry = path.join(PKG_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/game-data', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-smoke-'));
try {
  const packOut = run('pnpm', ['pack', '--pack-destination', tmpRoot], PKG_DIR).trim();
  const tgzFiles = fs.readdirSync(tmpRoot).filter((f) => f.endsWith('.tgz'));
  if (tgzFiles.length !== 1) {
    throw new Error(`Expected 1 tarball in ${tmpRoot}, found: ${tgzFiles.join(', ')}`);
  }
  const tgzName = tgzFiles[0];
  const tgzPath = path.join(tmpRoot, tgzName);
  const tgzBytes = fs.readFileSync(tgzPath);
  const tgzSha256 = crypto.createHash('sha256').update(tgzBytes).digest('hex');

  const tarList = run('tar', ['-tzf', tgzPath], tmpRoot).trim().split('\n').filter(Boolean);
  for (const entry of tarList) {
    const rel = entry.replace(/^package\//, '');
    const allowed =
      rel === 'package.json' ||
      rel === 'README.md' ||
      rel === 'LICENSE-MIT' ||
      rel === 'LICENSE-APACHE' ||
      rel.startsWith('dist/');
    if (!allowed) {
      throw new Error(`Unexpected file in tarball: ${entry}`);
    }
  }
  if (
    !tarList.some((e) => e === 'package/LICENSE-MIT') ||
    !tarList.some((e) => e === 'package/LICENSE-APACHE')
  ) {
    throw new Error('Tarball is missing LICENSE-MIT or LICENSE-APACHE');
  }

  const consumerDir = path.join(tmpRoot, 'consumer');
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify(
      {
        name: 'external-smoke-consumer',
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
      tgzPath,
    ],
    consumerDir,
  );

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
  fs.writeFileSync(path.join(consumerDir, 'smoke.ts'), tsConsumer);
  fs.writeFileSync(
    path.join(consumerDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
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
  resolveSnapshot,
  getLatestSnapshot,
  getMap,
  worldToNormalized,
  getItem,
  getLossBonus,
} from '@cs2-toolkit/game-data';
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

  let persistedTarball = null;
  if (outDirArg) {
    const destPath = path.join(path.resolve(ROOT, outDirArg), tgzName);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(tgzPath, destPath);
    persistedTarball = path.relative(ROOT, destPath);
  }

  console.log(
    JSON.stringify(
      {
        tarball: tgzName,
        tarballBytes: tgzBytes.length,
        tarballSha256: tgzSha256,
        persistedTarball,
        esmCheck: esmOut,
        tsTypecheck: 'passed',
        browserBundleBytes: bundleSize,
        packOutput: packOut.split('\n').pop(),
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
