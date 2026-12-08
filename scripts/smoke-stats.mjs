#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const STATS_DIR = path.join(ROOT, 'packages', 'stats');

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const args = process.argv.slice(2);
const skipBuild = args.includes('--skip-build');
const outDirIndex = args.indexOf('--out-dir');
const outDirArg = outDirIndex === -1 ? null : args[outDirIndex + 1];
const distEntry = path.join(STATS_DIR, 'dist', 'index.js');

if (skipBuild) {
  if (!fs.existsSync(distEntry))
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/stats', 'build'], ROOT);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-stats-smoke-'));
try {
  const packOutput = run('pnpm', ['pack', '--pack-destination', tmpRoot], STATS_DIR).trim();
  const tarball = fs.readdirSync(tmpRoot).find((name) => name.startsWith('cs2-toolkit-stats-'));
  if (!tarball) throw new Error(`Expected a cs2-toolkit-stats-*.tgz in ${tmpRoot}`);

  const tarballPath = path.join(tmpRoot, tarball);
  const tarballBytes = fs.readFileSync(tarballPath);
  const tarballSha256 = crypto.createHash('sha256').update(tarballBytes).digest('hex');
  const files = run('tar', ['-tzf', tarballPath], tmpRoot).trim().split('\n').filter(Boolean);
  for (const entry of files) {
    const relative = entry.replace(/^package\//, '');
    const allowed =
      relative === 'package.json' ||
      relative === 'README.md' ||
      relative === 'LICENSE-MIT' ||
      relative === 'LICENSE-APACHE' ||
      relative.startsWith('dist/');
    if (!allowed) throw new Error(`Unexpected file in stats tarball: ${entry}`);
  }
  for (const required of [
    'package/LICENSE-MIT',
    'package/LICENSE-APACHE',
    'package/README.md',
    'package/dist/index.js',
    'package/dist/index.d.ts',
  ]) {
    if (!files.includes(required)) throw new Error(`Stats tarball is missing ${required}`);
  }

  const sourcePackage = JSON.parse(fs.readFileSync(path.join(STATS_DIR, 'package.json'), 'utf8'));
  const packedPackage = JSON.parse(
    run('tar', ['-xOzf', tarballPath, 'package/package.json'], tmpRoot),
  );
  const expectedMetadata = {
    name: '@cs2-toolkit/stats',
    license: 'MIT OR Apache-2.0',
    type: 'module',
  };
  for (const [field, expected] of Object.entries(expectedMetadata)) {
    if (sourcePackage[field] !== expected || packedPackage[field] !== expected) {
      throw new Error(`Expected ${field}=${JSON.stringify(expected)} in source and packed package`);
    }
  }
  if (!(
    typeof sourcePackage.version === 'string' &&
    sourcePackage.version.length > 0 &&
    packedPackage.version === sourcePackage.version
  )) {
    throw new Error('Stats packed package version must match its non-empty source package version');
  }
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    if (Object.keys(sourcePackage[field] ?? {}).length !== 0)
      throw new Error(`Stats source package must have no runtime ${field}`);
    if (Object.keys(packedPackage[field] ?? {}).length !== 0)
      throw new Error(`Stats tarball must have no runtime ${field}`);
  }
  for (const [dependency, range] of Object.entries(packedPackage.devDependencies ?? {})) {
    if (typeof range === 'string' && range.startsWith('workspace:'))
      throw new Error(`Stats tarball leaked workspace protocol for ${dependency}: ${range}`);
  }

  const consumerDir = path.join(tmpRoot, 'consumer');
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify(
      { name: 'external-stats-smoke-consumer', private: true, type: 'module' },
      null,
      2,
    ),
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--offline', '--ignore-scripts', tarballPath],
    consumerDir,
  );

  const esmSource = `
import assert from 'node:assert/strict';
import {
  aggregateMapStats,
  aggregatePerformanceStats,
  aggregateWeaponStats,
  aggregatePerformanceProjections,
  collectPerformanceProjection,
  collectRoundStats,
  PERFORMANCE_PROJECTION_VERSION,
  remapPerformanceProjection,
  scopePerformanceProjectionToTeam,
} from '@cs2-toolkit/stats';

assert.equal(PERFORMANCE_PROJECTION_VERSION, 1);
const roundStats = collectRoundStats([{
  roundNumber: 1,
  teamAEconomy: 'pistol',
  teamBEconomy: 'pistol',
  winnerTeamKey: 'teamA',
  winnerSide: 't',
}]);
assert.equal(roundStats.teams.teamA.pistol.wins, 1);
assert.equal(roundStats.teams.teamB.pistol.wins, 0);
assert.equal(aggregatePerformanceStats([]).totals.roundCount, 0);
assert.equal(aggregateWeaponStats([]).totals.kills, 0);
assert.equal(aggregatePerformanceProjections([]).totals.roundCount, 0);
assert.equal(typeof aggregateMapStats, 'function');
assert.equal(typeof collectPerformanceProjection, 'function');
assert.equal(typeof remapPerformanceProjection, 'function');
assert.equal(typeof scopePerformanceProjectionToTeam, 'function');
console.log('ESM @cs2-toolkit/stats runtime import passed');
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), esmSource);
  const esmOutput = run(process.execPath, ['smoke.mjs'], consumerDir).trim();

  const tsSource = `
import {
  aggregateMapStats,
  aggregateWeaponStats,
  collectRoundStats,
  type MapRoundFacts,
  type PerformanceMapFacts,
  type PerformanceProjection,
  type PerformanceProjectionIdentityRemap,
  type RatioSample,
  type RoundFact,
  type WeaponMapFacts,
  type WeaponStatsAnalytics,
  type WeaponSummary,
  type WinLossCount,
} from '@cs2-toolkit/stats';

const rounds: RoundFact[] = [{
  roundNumber: 1,
  teamAEconomy: 'pistol',
  teamBEconomy: 'pistol',
  winnerTeamKey: 'teamA',
  winnerSide: 't',
}];
const result = collectRoundStats(rounds);
const facts: MapRoundFacts = {
  semanticProfile: 'fixture/1',
  analysisVersion: 'fixture/1',
  mapKey: 'map-1',
  matchKey: 'match-1',
  mapName: 'de_mirage',
  teamEntityKeys: { teamA: 'a', teamB: 'b' },
  rounds,
};
const aggregate = aggregateMapStats([facts]);
const weaponStats: WeaponStatsAnalytics = aggregateWeaponStats([
  {
    semanticProfile: 'fixture/1',
    analysisVersion: 'fixture/1',
    mapKey: 'map-1',
    matchKey: 'match-1',
    mapName: 'de_mirage',
    playerWeapons: [],
  } satisfies WeaponMapFacts,
]);
const weaponRows: WeaponSummary[] = weaponStats.weapons;
const count: WinLossCount = result.teams.teamA.pistol;
const ratio: RatioSample = result.teams.teamA.pistolWinRate;
void aggregate;
void weaponRows;
void count;
void ratio;
type _PerformanceTypes = [PerformanceMapFacts, PerformanceProjection, PerformanceProjectionIdentityRemap];
`;
  fs.writeFileSync(path.join(consumerDir, 'smoke.ts'), tsSource);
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
        skipLibCheck: false,
      },
      include: ['smoke.ts'],
    }),
  );
  run(path.join(ROOT, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.json'], consumerDir);

  const browserEntry = `
export {
  aggregateMapStats,
  aggregatePerformanceStats,
  aggregateWeaponStats,
  aggregatePerformanceProjections,
  collectPerformanceProjection,
  collectRoundStats,
  PERFORMANCE_PROJECTION_VERSION,
  remapPerformanceProjection,
  scopePerformanceProjectionToTeam,
} from '@cs2-toolkit/stats';
`;
  const browserEntryPath = path.join(consumerDir, 'browser-entry.mjs');
  const browserBundlePath = path.join(consumerDir, 'browser-bundle.js');
  fs.writeFileSync(browserEntryPath, browserEntry);
  run(
    path.join(ROOT, 'node_modules', '.bin', 'esbuild'),
    [
      browserEntryPath,
      '--bundle',
      '--platform=browser',
      '--format=esm',
      '--minify',
      `--outfile=${browserBundlePath}`,
    ],
    consumerDir,
  );
  if (/node:[a-z]+/i.test(fs.readFileSync(browserBundlePath, 'utf8')))
    throw new Error('Browser bundle contains a forbidden node:* reference');

  let persistedTarball = null;
  if (outDirArg) {
    const destination = path.join(path.resolve(ROOT, outDirArg), tarball);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(tarballPath, destination);
    persistedTarball = path.relative(ROOT, destination);
  }

  console.log(
    JSON.stringify(
      {
        tarball,
        tarballBytes: tarballBytes.length,
        tarballSha256,
        persistedTarball,
        esmCheck: esmOutput,
        typecheck: 'passed (zero-node browser types)',
        browserBundleBytes: fs.statSync(browserBundlePath).size,
        packOutput: packOutput.split('\n').pop(),
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
