import {
  collectPerformanceAccumulator,
  finalizePerformanceAccumulator,
  type PerformanceAccumulator,
} from './performance.js';
import type { EntityLabels, PerformanceAnalytics, PerformanceMapFacts, TeamSlot } from './types.js';

export const PERFORMANCE_PROJECTION_VERSION = 1 as const;

type ProjectionValue =
  string | number | null | ProjectionValue[] | { [key: string]: ProjectionValue };

/**
 * A JSON-safe, versioned single-map sufficient accumulator. Persist the `data`
 * value verbatim and use the public aggregation, remap, and scope operations.
 * Round sets contain local sequence numbers, never repeated map identifiers.
 */
export interface PerformanceProjection {
  version: typeof PERFORMANCE_PROJECTION_VERSION;
  semanticProfile: string;
  analysisVersion: string;
  mapKey: string;
  matchKey: string;
  mapName: string;
  teamEntityKeys: Record<TeamSlot, string>;
  data: ProjectionValue;
}

export interface PerformanceProjectionIdentityRemap {
  teamEntityKey: (teamEntityKey: string) => string;
  playerEntityKey: (playerEntityKey: string, teamEntityKey: string) => string;
}

// The order is part of projection version 1's persisted wire format.
// Exported internally for contract drift tests; not re-exported from src/index.ts.
export const QUANTITY_SCHEMAS = [
  [
    'combat',
    [
      'kills',
      'deaths',
      'assists',
      'damage',
      'headshots',
      'twoKillRounds',
      'threeKillRounds',
      'fourKillRounds',
      'fiveKillRounds',
    ],
  ],
  [
    'opening',
    [
      'firstKills',
      'firstDeaths',
      'roundWinsAfterWinningOpeningDuel',
      'roundWinsAfterLosingOpeningDuel',
    ],
  ],
  ['trade', ['tradeKills', 'tradedDeaths', 'tradedOpeningDeaths', 'deaths']],
  [
    'utility',
    [
      'flashesThrown',
      'enemyBlindSeconds',
      'teamBlindSeconds',
      'enemyBlindVictims',
      'flashAssists',
      'heThrows',
      'heDamage',
      'fireThrows',
      'fireDamage',
      'smokesThrown',
      'utilityKills',
      'utilityDamage',
    ],
  ],
  ['objective', ['plants', 'defuses', 'plantsConverted', 'knownPlantOpportunities']],
  [
    'clutch',
    [
      'attempts',
      'wins',
      ...(['1', '2', '3', '4', '5'] as const).flatMap((key) => [
        `byOpponentCount.${key}.successes`,
        `byOpponentCount.${key}.attempts`,
      ]),
    ],
  ],
] as const;

function fail(message: string): never {
  throw new Error(`Invalid PerformanceProjection: ${message}`);
}

function freeze(value: unknown, field = ''): ProjectionValue {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  if (value instanceof Set) {
    if (field === 'roundKeys' || field === 'roundsWithOpening') {
      return {
        rounds: [...value].map((key) => Number(key.slice(key.lastIndexOf('\u0000') + 1))),
      };
    }
    return { set: [...value].map((item) => freeze(item)) };
  }
  if (value instanceof Map)
    return { entries: [...value].map(([key, item]) => [key, freeze(item)]) };
  if (typeof value !== 'object' || value === undefined || Array.isArray(value))
    return fail('unsupported accumulator value');

  const schema = QUANTITY_SCHEMAS.find(([name]) => name === field);
  if (schema) {
    const row = value as Record<string, unknown>;
    return {
      q: [
        QUANTITY_SCHEMAS.indexOf(schema),
        ...schema[1].map((path) =>
          path
            .split('.')
            .reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], row),
        ),
      ] as ProjectionValue[],
    };
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, freeze(item, key)]),
  ) as { [key: string]: ProjectionValue };
}

function thaw(value: ProjectionValue, mapKey: string): unknown {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0)
      fail('accumulator quantities must be finite and non-negative');
    return value;
  }
  if (Array.isArray(value)) return fail('invalid accumulator object');
  if (!value || typeof value !== 'object') return fail('invalid accumulator object');

  if (Object.keys(value).length === 1 && Array.isArray(value.q)) {
    const [index, ...quantities] = value.q;
    if (typeof index !== 'number' || !Number.isInteger(index) || !QUANTITY_SCHEMAS[index])
      return fail('unknown quantity schema');
    const fields = QUANTITY_SCHEMAS[index]![1];
    if (quantities.length !== fields.length) return fail('incomplete quantities');
    const result: Record<string, unknown> = {};
    fields.forEach((path, offset) => {
      const quantity = quantities[offset];
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0)
        fail('invalid quantity');
      const keys = path.split('.');
      const last = keys.pop()!;
      let target = result;
      for (const key of keys) target = (target[key] ??= {}) as Record<string, unknown>;
      target[last] = quantity;
    });
    return result;
  }

  if (Object.keys(value).length === 1 && Array.isArray(value.rounds)) {
    const rounds = value.rounds;
    if (rounds.some((round) => typeof round !== 'number' || !Number.isInteger(round) || round <= 0))
      fail('invalid round sequence');
    if (new Set(rounds).size !== rounds.length) fail('duplicate round sequence');
    return new Set(rounds.map((round) => `${mapKey}\u0000${round}`));
  }

  if (Object.keys(value).length === 1 && Array.isArray(value.set)) {
    const entries = value.set;
    if (entries.some((item) => typeof item !== 'string' || !item)) fail('invalid identity set');
    if (new Set(entries).size !== entries.length) fail('duplicate identity');
    return new Set(entries);
  }

  if (Object.keys(value).length === 1 && Array.isArray(value.entries)) {
    const entries = value.entries.map((entry) => {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !entry[0])
        return fail('invalid keyed accumulator');
      return [entry[0], thaw(entry[1]!, mapKey)] as const;
    });
    if (new Set(entries.map(([key]) => key)).size !== entries.length)
      fail('duplicate accumulator key');
    return new Map(entries);
  }

  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, thaw(item, mapKey)]));
}

function restore(projection: PerformanceProjection): PerformanceAccumulator {
  if (!projection || typeof projection !== 'object') fail('projection must be an object');
  if (projection.version !== PERFORMANCE_PROJECTION_VERSION) fail('unsupported version');
  for (const field of [
    'mapKey',
    'matchKey',
    'mapName',
    'semanticProfile',
    'analysisVersion',
  ] as const) {
    if (typeof projection[field] !== 'string' || !projection[field]) fail(`missing ${field}`);
  }

  const stored = thaw(projection.data, projection.mapKey) as Record<string, unknown>;
  const storedPlayers = stored.players;
  const storedTeams = stored.teams;
  const storedTeamOpenings = stored.teamOpenings;
  if (
    !(storedPlayers instanceof Map) ||
    !(storedTeams instanceof Map) ||
    !(storedTeamOpenings instanceof Map)
  )
    fail('invalid entity accumulators');

  const teamKeys = Object.values(projection.teamEntityKeys);
  if (
    teamKeys.length !== 2 ||
    new Set(teamKeys).size !== 2 ||
    teamKeys.some((key) => typeof key !== 'string' || !key || !storedTeams.has(key)) ||
    storedTeams.size !== 2
  )
    fail('invalid map teams');

  const mapKeys = new Set([projection.mapKey]);
  const matchKeys = new Set([projection.matchKey]);
  const state = {
    ...stored,
    mapKeys,
    matchKeys,
    semanticProfile: projection.semanticProfile,
    analysisVersions: new Set([projection.analysisVersion]),
    maps: new Map([
      [
        projection.mapName,
        {
          mapKeys,
          matchKeys,
          shared: stored.global,
          opening: stored.globalOpening,
        },
      ],
    ]),
    globalWeapons: new Map(),
  } as unknown as PerformanceAccumulator;

  for (const team of state.teams.values()) {
    team.mapKeys = new Set(mapKeys);
    team.matchKeys = new Set(matchKeys);
    team.weapons = new Map();
  }
  for (const player of state.players.values()) {
    player.mapKeys = new Set(mapKeys);
    player.matchKeys = new Set(matchKeys);
    if (
      !(player.teamEntityKeys instanceof Set) ||
      player.teamEntityKeys.size !== 1 ||
      !(player.weapons instanceof Map)
    )
      fail('invalid player accumulator');
    const team = state.teams.get([...player.teamEntityKeys][0]!);
    if (!team) fail('unknown player team');
    team.weapons = merge(team.weapons, structuredClone(player.weapons)) as typeof team.weapons;
    state.globalWeapons = merge(
      state.globalWeapons,
      structuredClone(player.weapons),
    ) as typeof state.globalWeapons;
  }
  return state;
}

/** Merge counters, union sample identities, and combine weapon/player buckets. */
function merge(left: unknown, right: unknown): unknown {
  if (typeof left === 'number' && typeof right === 'number') return left + right;
  if (left instanceof Set && right instanceof Set) return new Set([...left, ...right]);
  if (left instanceof Map && right instanceof Map) {
    const result = new Map(left);
    for (const [key, value] of right) {
      result.set(key, result.has(key) ? merge(result.get(key), value) : value);
    }
    return result;
  }
  if (left === null) return right;
  if (left === right) return left;
  if (typeof left === 'object' && left !== null && typeof right === 'object' && right !== null) {
    const rightRecord = right as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(left).map(([key, value]) => [key, merge(value, rightRecord[key])]),
    );
  }
  return fail('incompatible accumulators');
}

/** Omit single-map metadata and repeated map/weapon aggregates from the wire data. */
function pack(state: PerformanceAccumulator): ProjectionValue {
  return freeze({
    global: state.global,
    globalOpening: state.globalOpening,
    players: new Map(
      [...state.players].map(([key, player]) => [
        key,
        {
          teamEntityKeys: player.teamEntityKeys,
          slices: player.slices,
          weapons: player.weapons,
        },
      ]),
    ),
    teams: new Map([...state.teams].map(([key, team]) => [key, { slices: team.slices }])),
    teamOpenings: state.teamOpenings,
  });
}

/** Validate one map's frozen facts, then retain the additive v1 accumulator. */
export function collectPerformanceProjection(facts: PerformanceMapFacts): PerformanceProjection {
  const state = collectPerformanceAccumulator([facts]);
  return {
    version: PERFORMANCE_PROJECTION_VERSION,
    semanticProfile: facts.semanticProfile,
    analysisVersion: facts.analysisVersion,
    mapKey: facts.mapKey,
    matchKey: facts.matchKey,
    mapName: facts.mapName,
    teamEntityKeys: { ...facts.teamEntityKeys },
    data: pack(state),
  };
}

/** Aggregate persisted v1 projections through the same finalizer as frozen player-round facts. */
export function aggregatePerformanceProjections(
  projections: readonly PerformanceProjection[],
  options: { labels?: EntityLabels } = {},
): PerformanceAnalytics {
  let merged = collectPerformanceAccumulator([]);
  const ordered = [...projections].sort((left, right) =>
    left.mapKey < right.mapKey ? -1 : left.mapKey > right.mapKey ? 1 : 0,
  );
  for (const projection of ordered) {
    const state = restore(projection);
    if (merged.mapKeys.has(projection.mapKey)) fail(`duplicate mapKey ${projection.mapKey}`);
    if (merged.semanticProfile !== null && merged.semanticProfile !== projection.semanticProfile)
      fail('mixed semantic profile');
    merged = merge(merged, state) as PerformanceAccumulator;
  }
  return finalizePerformanceAccumulator(merged, options);
}

/** Remapping is explicit and cannot collapse two identities within one map. */
export function remapPerformanceProjection(
  projection: PerformanceProjection,
  remap: PerformanceProjectionIdentityRemap,
): PerformanceProjection {
  const state = restore(projection);
  const teams = new Map(
    [...state.teams.keys()].map((key) => [key, remap.teamEntityKey(key)] as const),
  );
  const players = new Map(
    [...state.players].map(
      ([key, player]) => [key, remap.playerEntityKey(key, [...player.teamEntityKeys][0]!)] as const,
    ),
  );

  for (const identities of [teams, players]) {
    if (
      [...identities.values()].some((key) => typeof key !== 'string' || !key) ||
      new Set(identities.values()).size !== identities.size
    )
      fail('remap must preserve distinct non-empty identities within a map');
  }

  function remapKeys<T>(values: Map<string, T>, identities: Map<string, string>): Map<string, T> {
    return new Map([...values].map(([key, value]) => [identities.get(key) ?? key, value]));
  }

  function remapWeapons(
    weapons: Map<string, { players: Map<string, number>; teamEntityKeys: Set<string> }>,
  ) {
    for (const weapon of weapons.values()) {
      weapon.players = remapKeys(weapon.players, players);
      weapon.teamEntityKeys = new Set(
        [...weapon.teamEntityKeys].map((key) => {
          const mapped = teams.get(key);
          if (!mapped) fail('weapon references an unknown team');
          return mapped;
        }),
      );
    }
  }

  for (const player of state.players.values()) {
    player.teamEntityKeys = new Set(
      [...player.teamEntityKeys].map((key) => {
        const mapped = teams.get(key);
        if (!mapped) fail('player references an unknown team');
        return mapped;
      }),
    );
    remapWeapons(player.weapons);
  }
  for (const team of state.teams.values()) remapWeapons(team.weapons);
  remapWeapons(state.globalWeapons);
  state.players = remapKeys(state.players, players);
  state.teams = remapKeys(state.teams, teams);
  state.teamOpenings = remapKeys(state.teamOpenings, teams);

  return {
    ...projection,
    teamEntityKeys: {
      teamA: teams.get(projection.teamEntityKeys.teamA)!,
      teamB: teams.get(projection.teamEntityKeys.teamB)!,
    },
    data: pack(state),
  };
}

/**
 * Scope to one team's contribution from a complete-map projection. This is a
 * lossy projection: opening duels retain their map result, while the opponent
 * stays as a zero-sample team identity. It only includes the fixed player
 * appearance set recorded in the supplied map facts and cannot infer an
 * unobserved or changing roster.
 */
export function scopePerformanceProjectionToTeam(
  projection: PerformanceProjection,
  teamEntityKey: string,
): PerformanceProjection {
  const state = restore(projection);
  const selected = state.teams.get(teamEntityKey);
  if (!selected) fail('team does not belong to map');

  state.players = new Map(
    [...state.players].filter(([, player]) => player.teamEntityKeys.has(teamEntityKey)),
  );
  const empty = collectPerformanceAccumulator([
    { ...projection, playerRounds: [], objectives: [], playerWeapons: [] },
  ]);
  for (const [key] of state.teams) {
    if (key !== teamEntityKey) state.teams.set(key, empty.teams.get(key)!);
  }
  state.global = selected.slices.overall;
  state.globalOpening = state.teamOpenings.get(teamEntityKey) ?? empty.globalOpening;
  state.globalWeapons = selected.weapons;
  state.teamOpenings = new Map([[teamEntityKey, state.globalOpening]]);
  const map = state.maps.get(projection.mapName)!;
  map.shared = state.global;
  map.opening = state.globalOpening;

  return { ...projection, data: pack(state) };
}
