#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  REPO_ROOT,
  assertNoNodeBuiltinImports,
  createIsolatedConsumer,
  createSmokeTempRoot,
  obtainTarball,
  parseSmokeArgs,
  persistTarball,
  run,
  runBrowserBundle,
  runStrictTypecheck,
} from './lib/smoke-harness.mjs';

const GSI_DIR = path.join(REPO_ROOT, 'packages', 'gsi');
const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();

const distEntry = path.join(GSI_DIR, 'dist', 'index.js');
const distNodeEntry = path.join(GSI_DIR, 'dist', 'node.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry) || !fs.existsSync(distNodeEntry)) {
    throw new Error(
      `--skip-build specified, but built entrypoints are missing under ${path.join(GSI_DIR, 'dist')}`,
    );
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/gsi', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-gsi-smoke-');
try {
  const tarball = obtainTarball({
    pkgDir: GSI_DIR,
    destDir: path.join(tmpRoot, 'pack'),
    tarballsDir,
    filePrefix: 'cs2-toolkit-gsi-',
    verifyOptions: {
      isAllowedEntry: (rel) =>
        rel === 'package.json' ||
        rel === 'README.md' ||
        rel === 'LICENSE-MIT' ||
        rel === 'LICENSE-APACHE' ||
        rel.startsWith('dist/'),
      requiredEntries: [
        'package/dist/index.js',
        'package/dist/index.d.ts',
        'package/dist/node.js',
        'package/dist/node.d.ts',
      ],
    },
  });

  const consumerDir = createIsolatedConsumer(tmpRoot, [tarball.tgzPath], {
    name: 'external-gsi-smoke-consumer',
  });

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
if (parsed.ok) {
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
  runStrictTypecheck(consumerDir, tsConsumer, { types: [], skipLibCheck: false });

  // Browser bundle check via esbuild: zero node:* references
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
  const bundleOutPath = runBrowserBundle(consumerDir, browserEntry);
  const bundleText = assertNoNodeBuiltinImports(bundleOutPath, '@cs2-toolkit/gsi');
  const bundleBytes = Buffer.byteLength(bundleText, 'utf8');
  const bundleGzipBytes = zlib.gzipSync(bundleText).length;

  console.log(
    JSON.stringify(
      {
        tarball: tarball.tgzName,
        tarballBytes: tarball.tarballBytes,
        tarballSha256: tarball.tarballSha256,
        persistedTarball: tarballsDir ? null : persistTarball(tarball, outDir),
        esmCheck: esmOut,
        tsTypecheck: 'passed (zero-node browser types)',
        browserBundleBytes: bundleBytes,
        browserBundleGzipBytes: bundleGzipBytes,
        packOutput: tarball.packOutput,
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
