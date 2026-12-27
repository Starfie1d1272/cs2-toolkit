#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--tarballs-dir');
const tarballsDir = path.resolve(process.cwd(), dirIdx !== -1 ? args[dirIdx + 1] : 'dist');

if (!fs.existsSync(tarballsDir)) {
  throw new Error(`Tarballs directory does not exist: ${tarballsDir}`);
}

const tgzFiles = fs.readdirSync(tarballsDir).filter((f) => f.endsWith('.tgz'));
const requiredPrefixes = [
  'cs2-toolkit-game-data-',
  'cs2-toolkit-assets-',
  'cs2-toolkit-radar-',
  'cs2-toolkit-gsi-',
  'cs2-toolkit-stats-',
  'cs2-toolkit-replay-',
];

const tarballs = requiredPrefixes.map((prefix) => {
  const matches = tgzFiles.filter((f) => f.startsWith(prefix));
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 tarball matching "${prefix}*.tgz" in ${tarballsDir}, found: ${matches.join(', ') || '(none)'}`,
    );
  }
  return path.join(tarballsDir, matches[0]);
});

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-toolkit-node22-consumer-'));
try {
  const consumerDir = path.join(tmpRoot, 'consumer');
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify(
      {
        name: 'cs2-toolkit-node22-consumer-smoke',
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
      '--engine-strict',
      '--no-audit',
      '--no-fund',
      '--offline',
      '--cache',
      path.join(tmpRoot, 'npm-cache'),
      ...tarballs,
    ],
    consumerDir,
  );

  const syncTarget = path.join(consumerDir, 'public', 'assets', 'cs2');
  const cliBin = path.join(consumerDir, 'node_modules', '.bin', 'cs2-assets');
  run(cliBin, ['sync', '--profile', 'radar', '--target', syncTarget, '--clean'], consumerDir);

  if (!fs.existsSync(path.join(syncTarget, 'manifest.json'))) {
    throw new Error('cs2-assets sync did not produce manifest.json');
  }

  const smokeScript = `
import assert from 'node:assert/strict';
import {
  classifyMapLayer,
  getItemDisplayName,
  getLossBonus,
  getMap,
  resolveSnapshot,
  worldToNormalized,
} from '@cs2-toolkit/game-data';
import { BUILD_ID, checkMapAssetCompatibility, createAssetProvider } from '@cs2-toolkit/assets';
import { ReplaySampler, createRadarMapInfo, resolveTheme } from '@cs2-toolkit/radar';
import { worldToCanvasPoint } from '@cs2-toolkit/radar/geometry';
import { PLAYER_COMPONENTS, parseGsiPayload, renderGsiCfg, toPlayerView } from '@cs2-toolkit/gsi';
import { createGsiReceiver, generateGsiToken } from '@cs2-toolkit/gsi/node';
import {
  aggregateMapStats,
  aggregatePerformanceProjections,
  aggregatePerformanceStats,
  collectRoundStats,
  PERFORMANCE_PROJECTION_VERSION,
} from '@cs2-toolkit/stats';

import { replayFrameIndex } from '@cs2-toolkit/replay';
assert.equal(replayFrameIndex({ startTick: 10, tickStep: 4, frameCount: 2 }, 16), 1);

// 1. game-data
const resolved = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
assert.equal(resolved.status, 'exact');
const nuke = getMap(resolved.snapshot, 'de_nuke');
assert.ok(nuke);
const norm = worldToNormalized({ x: 131, y: -697 }, nuke.calibration);
assert.ok(norm.x > 0 && norm.x < 1 && norm.y > 0 && norm.y < 1);
assert.equal(classifyMapLayer(-500, { splitZ: nuke.calibration.splitZ }), 'lower');
assert.equal(getItemDisplayName(resolved.snapshot, 'deagle', 'auto', 'zh-CN'), '沙漠之鹰');
assert.equal(typeof getLossBonus(resolved.snapshot, 2), 'number');

// 2. assets
assert.equal(BUILD_ID, '26879581');
const provider = createAssetProvider({ baseUrl: '/assets/cs2' });
const compat = checkMapAssetCompatibility(nuke, provider);
assert.equal(compat.compatible, true);

// 3. radar (headless replay sampling & geometry)
const theme = resolveTheme({ presentation: { playerScale: 0.9 } });
assert.equal(theme.presentation.playerScale, 0.9);
const mapInfo = createRadarMapInfo(nuke);
const sampler = new ReplaySampler({
  mapId: nuke.id,
  mapInfo,
  samples: [
    {
      boundary: 'smoke:1',
      sequence: 1,
      sourceTimeMs: 0,
      activeLayer: 'default',
      payload: { players: [], bomb: null, grenades: [] },
    },
  ],
});
const state = sampler.sample(0);
assert.equal(state.mapId, 'de_nuke');
const canvasPt = worldToCanvasPoint({ x: 131, y: -697 }, nuke.calibration);
assert.ok(Number.isFinite(canvasPt.x) && Number.isFinite(canvasPt.y));

// 4. gsi + /node receiver (including async callback rejection isolation)
const token = generateGsiToken();
const cfg = renderGsiCfg({ uri: 'http://127.0.0.1:3000/gsi', token, components: PLAYER_COMPONENTS });
assert.ok(cfg.includes('"timeout" "1.1"'));
const parsed = parseGsiPayload({
  provider: { steamid: '76561198000000001' },
  player: { steamid: '76561198000000001', state: { money: 4750 } },
  bomb: { state: 'planted' },
});
assert.equal(parsed.ok, true);
assert.equal('bomb' in toPlayerView(parsed.payload), false);

// 5. stats
assert.equal(PERFORMANCE_PROJECTION_VERSION, 1);
const roundStats = collectRoundStats([{
  roundNumber: 1,
  teamAEconomy: 'pistol',
  teamBEconomy: 'pistol',
  winnerTeamKey: 'teamA',
  winnerSide: 't',
}]);
assert.equal(roundStats.teams.teamA.pistol.wins, 1);
assert.equal(aggregatePerformanceStats([]).totals.roundCount, 0);
assert.equal(aggregatePerformanceProjections([]).totals.mapCount, 0);
assert.equal(typeof aggregateMapStats, 'function');

const capturedErrors = [];
const frames = [];
const receiver = createGsiReceiver({
  auth: { token },
  onFrame: async (frame) => {
    frames.push(frame.seq);
    if (frame.seq === 0) {
      throw new Error('async-smoke-boom');
    }
  },
  onError: (err, source) => {
    capturedErrors.push({ source, message: err instanceof Error ? err.message : String(err) });
  },
});

const { host, port } = await receiver.listen();
try {
  const res1 = await fetch(\`http://\${host}:\${port}/gsi\`, {
    method: 'POST',
    body: JSON.stringify({ auth: { token }, round: { phase: 'live' } }),
  });
  assert.equal(res1.status, 204);

  const res2 = await fetch(\`http://\${host}:\${port}/gsi\`, {
    method: 'POST',
    body: JSON.stringify({ auth: { token }, round: { phase: 'over' } }),
  });
  assert.equal(res2.status, 204);

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(frames, [0, 1]);
  assert.deepEqual(capturedErrors, [{ source: 'onFrame', message: 'async-smoke-boom' }]);
} finally {
  await receiver.close();
}

console.log(\`Node \${process.version} consumer smoke passed for all 5 packages\`);
`;

  fs.writeFileSync(path.join(consumerDir, 'smoke.mjs'), smokeScript);
  const out = run(process.execPath, ['smoke.mjs'], consumerDir).trim();
  console.log(out);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
