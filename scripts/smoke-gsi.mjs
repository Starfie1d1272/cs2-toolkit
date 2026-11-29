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
const GSI_DIR = path.join(ROOT, 'packages', 'gsi');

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

const distEntry = path.join(GSI_DIR, 'dist', 'index.js');
const distNodeEntry = path.join(GSI_DIR, 'dist', 'node.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry) || !fs.existsSync(distNodeEntry)) {
    throw new Error(
      `--skip-build specified, but built entrypoints are missing under ${path.join(GSI_DIR, 'dist')}`,
    );
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/gsi', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-gsi-smoke-'));
try {
  const packOut = run('pnpm', ['pack', '--pack-destination', tmpRoot], GSI_DIR).trim();
  const tgzFiles = fs.readdirSync(tmpRoot).filter((f) => f.endsWith('.tgz'));
  const gsiTgz = tgzFiles.find((f) => f.startsWith('cs2-toolkit-gsi-'));
  if (!gsiTgz) {
    throw new Error(`Expected cs2-toolkit-gsi-*.tgz in ${tmpRoot}, found: ${tgzFiles.join(', ')}`);
  }

  const gsiTgzPath = path.join(tmpRoot, gsiTgz);
  const gsiTgzBytes = fs.readFileSync(gsiTgzPath);
  const gsiTgzSha256 = crypto.createHash('sha256').update(gsiTgzBytes).digest('hex');

  const tarList = run('tar', ['-tzf', gsiTgzPath], tmpRoot).trim().split('\n').filter(Boolean);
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
  for (const required of [
    'package/LICENSE-MIT',
    'package/LICENSE-APACHE',
    'package/dist/index.js',
    'package/dist/index.d.ts',
    'package/dist/node.js',
    'package/dist/node.d.ts',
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
        name: 'external-gsi-smoke-consumer',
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
      gsiTgzPath,
    ],
    consumerDir,
  );

  const esmScript = `
import assert from 'node:assert/strict';
import {
  PLAYER_COMPONENTS,
  OBSERVER_COMPONENTS,
  isLocalPlayer,
  parseGsiPayload,
  renderGsiCfg,
  sanitizeGsiPayload,
  toPlayerView,
} from '@cs2-toolkit/gsi';
import {
  captureGsiTimestamps,
  createGsiReceiver,
  generateGsiToken,
  verifyGsiToken,
} from '@cs2-toolkit/gsi/node';

const cfg = renderGsiCfg({ uri: 'http://127.0.0.1:3000/gsi', token: 'tok' });
assert.ok(!cfg.startsWith('\\uFEFF'));
assert.ok(cfg.includes('"timeout" "1.1"'));
assert.ok(PLAYER_COMPONENTS.includes('player_state'));
assert.ok(OBSERVER_COMPONENTS.includes('bomb'));

const parsed = parseGsiPayload({
  auth: { token: 'tok' },
  provider: { steamid: '76561198000000001' },
  player: { steamid: '76561198000000001', state: { health_c4_preview: 0 } },
  bomb: { state: 'planted' },
});
assert.equal(parsed.ok, true);
assert.equal(parsed.payload?.player?.state?.health_c4_preview, 0);
assert.equal(isLocalPlayer(parsed.payload), true);

const view = toPlayerView(parsed.payload);
assert.equal('bomb' in view, false);

const sanitized = sanitizeGsiPayload({ auth: { token: 'tok' }, map: { name: 'de_mirage' } });
assert.equal('auth' in sanitized, false);

const token = generateGsiToken();
assert.equal(verifyGsiToken(token, token), true);
assert.equal(verifyGsiToken('bad', token), false);

const ts = captureGsiTimestamps();
assert.equal(typeof ts.receivedAt, 'string');
assert.equal(typeof ts.receivedMonotonicNs, 'bigint');

const frames = [];
const receiver = createGsiReceiver({
  auth: { token },
  onFrame: (f) => frames.push(f),
});
const { host, port } = await receiver.listen();
try {
  const res = await fetch(\`http://\${host}:\${port}\`, {
    method: 'POST',
    body: JSON.stringify({ auth: { token }, round: { phase: 'live' } }),
  });
  assert.equal(res.status, 204);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].result.payload.round.phase, 'live');
} finally {
  await receiver.close();
}

console.log('ESM @cs2-toolkit/gsi + /node runtime check passed');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmScript);
  const esmOut = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  // Strict TypeScript resolution check for browser-safe root entry (types: [] -> zero @types/node)
  const tsConsumer = `
import {
  OBSERVER_COMPONENTS,
  PLAYER_COMPONENTS,
  isLocalPlayer,
  parseGsiPayload,
  renderGsiCfg,
  sanitizeGsiPayload,
  toPlayerView,
  type GsiCoverage,
  type GsiDiagnostic,
  type GsiParseResult,
  type GsiPayload,
  type GsiPlayerPayload,
} from '@cs2-toolkit/gsi';

const cfg: string = renderGsiCfg({
  uri: 'http://127.0.0.1:3000/gsi',
  components: PLAYER_COMPONENTS,
});
const parsed: GsiParseResult = parseGsiPayload({
  provider: { steamid: '309' },
  player: { steamid: '309', state: { health_c4_preview: 0 } },
});
if (parsed.ok && parsed.payload) {
  const local: boolean = isLocalPlayer(parsed.payload);
  const view: GsiPlayerPayload = toPlayerView(parsed.payload);
  void local;
  void view;
}
const clean = sanitizeGsiPayload({ auth: { token: 'x' }, map: { name: 'de_nuke' } });
void cfg;
void clean;
void OBSERVER_COMPONENTS;
type _Check = [GsiCoverage, GsiDiagnostic, GsiPayload];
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
        types: [],
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['smoke.ts'],
    }),
  );
  const tscBin = path.join(ROOT, 'node_modules', '.bin', 'tsc');
  run(tscBin, ['-p', 'tsconfig.json'], consumerDir);

  // Browser bundle check via esbuild: zero node:* references
  const esbuildBin = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
  const bundleOutPath = path.join(consumerDir, 'browser-bundle.js');
  const browserEntry = `
export {
  OBSERVER_COMPONENTS,
  PLAYER_COMPONENTS,
  isLocalPlayer,
  parseGsiPayload,
  renderGsiCfg,
  sanitizeGsiPayload,
  toPlayerView,
} from '@cs2-toolkit/gsi';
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
  const bundleText = fs.readFileSync(bundleOutPath, 'utf8');
  if (/node:[a-z]+/i.test(bundleText)) {
    throw new Error('Browser bundle of @cs2-toolkit/gsi contains forbidden node:* reference');
  }
  const bundleBytes = Buffer.byteLength(bundleText, 'utf8');
  const bundleGzipBytes = zlib.gzipSync(bundleText).length;

  let persistedTarball = null;
  if (outDirArg) {
    const destPath = path.join(path.resolve(ROOT, outDirArg), gsiTgz);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(gsiTgzPath, destPath);
    persistedTarball = path.relative(ROOT, destPath);
  }

  console.log(
    JSON.stringify(
      {
        tarball: gsiTgz,
        tarballBytes: gsiTgzBytes.length,
        tarballSha256: gsiTgzSha256,
        persistedTarball,
        esmCheck: esmOut,
        tsTypecheck: 'passed (zero-node browser types)',
        browserBundleBytes: bundleBytes,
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
