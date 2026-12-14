#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  assertNoNodeBuiltinImports,
  createIsolatedConsumer,
  createSmokeTempRoot,
  obtainTarball,
  parseSmokeArgs,
  persistTarball,
  readSourcePackageJson,
  run,
  runBrowserBundle,
  runStrictTypecheck,
} from './lib/smoke-harness.mjs';

const STATS_DIR = path.join(REPO_ROOT, 'packages', 'stats');
const { skipBuild, outDir, tarballsDir } = parseSmokeArgs();

const distEntry = path.join(STATS_DIR, 'dist', 'index.js');
if (skipBuild) {
  if (!fs.existsSync(distEntry)) {
    throw new Error(`--skip-build specified, but built entrypoint is missing: ${distEntry}`);
  }
} else {
  run('pnpm', ['--filter', '@cs2-toolkit/stats', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-stats-smoke-');
try {
  const tarball = obtainTarball({
    pkgDir: STATS_DIR,
    destDir: path.join(tmpRoot, 'pack'),
    tarballsDir,
    filePrefix: 'cs2-toolkit-stats-',
    verifyOptions: {
      isAllowedEntry: (rel) =>
        rel === 'package.json' ||
        rel === 'README.md' ||
        rel === 'CONTRACT.md' ||
        rel === 'LICENSE-MIT' ||
        rel === 'LICENSE-APACHE' ||
        rel === 'schemas/performance-projection-v1.schema.json' ||
        rel === 'schemas/map-round-facts.schema.json' ||
        rel.startsWith('dist/'),
      requiredEntries: [
        'package/README.md',
        'package/CONTRACT.md',
        'package/schemas/performance-projection-v1.schema.json',
        'package/schemas/map-round-facts.schema.json',
        'package/dist/index.js',
        'package/dist/index.d.ts',
      ],
    },
  });

  const sourcePackage = readSourcePackageJson(STATS_DIR);
  const packedPackage = tarball.packedPackage;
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
    if (Object.keys(sourcePackage[field] ?? {}).length !== 0) {
      throw new Error(`Stats source package must have no runtime ${field}`);
    }
    if (Object.keys(packedPackage[field] ?? {}).length !== 0) {
      throw new Error(`Stats tarball must have no runtime ${field}`);
    }
  }

  const consumerDir = createIsolatedConsumer(tmpRoot, [tarball.tgzPath], {
    name: 'external-stats-smoke-consumer',
    installArgs: ['--ignore-scripts'],
  });

  const esmSource = `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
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

for (const specifier of [
  '@cs2-toolkit/stats/schemas/performance-projection-v1.schema.json',
  '@cs2-toolkit/stats/schemas/map-round-facts.schema.json',
]) {
  const schemaPath = fileURLToPath(import.meta.resolve(specifier));
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
}
console.log('ESM @cs2-toolkit/stats runtime import and schema exports passed');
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
  runStrictTypecheck(consumerDir, tsSource, { types: [], skipLibCheck: false });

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
  const browserBundlePath = runBrowserBundle(consumerDir, browserEntry);
  assertNoNodeBuiltinImports(browserBundlePath, '@cs2-toolkit/stats');

  console.log(
    JSON.stringify(
      {
        tarball: tarball.tgzName,
        tarballBytes: tarball.tarballBytes,
        tarballSha256: tarball.tarballSha256,
        persistedTarball: tarballsDir ? null : persistTarball(tarball, outDir),
        esmCheck: esmOutput,
        typecheck: 'passed (zero-node browser types)',
        browserBundleBytes: fs.statSync(browserBundlePath).size,
        packOutput: tarball.packOutput,
      },
      null,
      2,
    ),
  );
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
