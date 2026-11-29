import type {
  GsiBlockStatus,
  GsiBomb,
  GsiBombState,
  GsiCountdownPhase,
  GsiCoverage,
  GsiDiagnostic,
  GsiDiagnosticCode,
  GsiGrenade,
  GsiMap,
  GsiMapPhase,
  GsiMatchStats,
  GsiParseResult,
  GsiPayload,
  GsiPhaseCountdowns,
  GsiPlayer,
  GsiPlayerState,
  GsiProvider,
  GsiRound,
  GsiRoundBombState,
  GsiRoundPhase,
  GsiTeamInfo,
  GsiTeamSide,
  GsiVector3,
  GsiWeapon,
  GsiWeaponState,
} from './types.js';

export const MAX_GSI_DIAGNOSTICS = 64;
const MAX_DIAGNOSTIC_PATH_LENGTH = 64;

const DECIMAL_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const ROUND_WIN_RE = /^(ct|t)_win_(elimination|bomb|defuse|time)$/i;

export function parseGsiDecimal(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!DECIMAL_RE.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseGsiVector(value: unknown): GsiVector3 | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = value.split(',');
  if (parts.length !== 3) return undefined;
  const x = parseGsiDecimal(parts[0]);
  const y = parseGsiDecimal(parts[1]);
  const z = parseGsiDecimal(parts[2]);
  if (x === undefined || y === undefined || z === undefined) return undefined;
  return { x, y, z };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function emptyCoverage(): GsiCoverage {
  return {
    provider: 'absent',
    map: 'absent',
    round: 'absent',
    player: 'absent',
    bomb: 'absent',
    phase_countdowns: 'absent',
    allplayers: 'absent',
    grenades: 'absent',
    previously: 'absent',
    added: 'absent',
  };
}

class DiagnosticSink {
  readonly entries: GsiDiagnostic[] = [];
  suppressedCount = 0;

  add(code: GsiDiagnosticCode, path: string): void {
    if (this.entries.length >= MAX_GSI_DIAGNOSTICS) {
      this.suppressedCount += 1;
      return;
    }
    this.entries.push({ code, path: path.slice(0, MAX_DIAGNOSTIC_PATH_LENGTH) });
  }
}

interface BlockTracker {
  hasError: boolean;
  emit(code: GsiDiagnosticCode, path: string): void;
}

function createBlockTracker(sink: DiagnosticSink): BlockTracker {
  return {
    hasError: false,
    emit(code: GsiDiagnosticCode, path: string): void {
      this.hasError = true;
      sink.add(code, path);
    },
  };
}

function readString(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): string | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'string') return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readVectorString(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): string | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'string' && parseGsiVector(val) !== undefined) return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readDecimalString(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): string | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'string' && parseGsiDecimal(val) !== undefined) return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readNumber(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): number | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readInteger(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): number | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'number' && Number.isSafeInteger(val)) return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readBoolean(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
): boolean | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val === 'boolean') return val;
  tracker.emit('invalid_field', `${path}.${key}`);
  return undefined;
}

function readEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
  normalize: (raw: string) => T | undefined,
): T | 'unknown' | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (typeof val !== 'string') {
    tracker.emit('invalid_field', `${path}.${key}`);
    return undefined;
  }
  const normalized = normalize(val);
  if (normalized === undefined) {
    tracker.emit('unknown_enum', `${path}.${key}`);
    return 'unknown';
  }
  return normalized;
}

function readNullableEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  path: string,
  tracker: BlockTracker,
  normalize: (raw: string) => T | undefined,
): T | 'unknown' | null | undefined {
  if (!Object.hasOwn(record, key) || record[key] === undefined) return undefined;
  const val = record[key];
  if (val === null) return null;
  if (typeof val !== 'string') {
    tracker.emit('invalid_field', `${path}.${key}`);
    return undefined;
  }
  const normalized = normalize(val);
  if (normalized === undefined) {
    tracker.emit('unknown_enum', `${path}.${key}`);
    return 'unknown';
  }
  return normalized;
}

function normalizeTeamSide(raw: string): GsiTeamSide | undefined {
  const upper = raw.toUpperCase();
  if (upper === 'CT' || upper === 'T') return upper;
  return undefined;
}

function normalizeMapPhase(raw: string): GsiMapPhase | undefined {
  switch (raw.toLowerCase()) {
    case 'warmup':
      return 'warmup';
    case 'live':
      return 'live';
    case 'intermission':
      return 'intermission';
    case 'gameover':
      return 'gameover';
    default:
      return undefined;
  }
}

function normalizeRoundPhase(raw: string): GsiRoundPhase | undefined {
  switch (raw.toLowerCase()) {
    case 'freezetime':
      return 'freezetime';
    case 'live':
      return 'live';
    case 'over':
      return 'over';
    default:
      return undefined;
  }
}

function normalizeRoundBomb(raw: string): GsiRoundBombState | undefined {
  switch (raw.toLowerCase()) {
    case 'planted':
      return 'planted';
    case 'exploding':
      return 'exploding';
    case 'exploded':
      return 'exploded';
    case 'defused':
      return 'defused';
    case 'dropped':
      return 'dropped';
    default:
      return undefined;
  }
}

function normalizeBombState(raw: string): GsiBombState | undefined {
  switch (raw.toLowerCase()) {
    case 'carried':
      return 'carried';
    case 'dropped':
      return 'dropped';
    case 'planting':
      return 'planting';
    case 'planted':
      return 'planted';
    case 'defusing':
      return 'defusing';
    case 'exploded':
      return 'exploded';
    case 'defused':
      return 'defused';
    default:
      return undefined;
  }
}

function normalizeCountdownPhase(raw: string): GsiCountdownPhase | undefined {
  switch (raw.toLowerCase()) {
    case 'paused':
      return 'paused';
    case 'timeout_ct':
      return 'timeout_ct';
    case 'timeout_t':
      return 'timeout_t';
    case 'warmup':
      return 'warmup';
    case 'freezetime':
      return 'freezetime';
    case 'live':
      return 'live';
    case 'bomb':
      return 'bomb';
    case 'defuse':
      return 'defuse';
    case 'over':
      return 'over';
    default:
      return undefined;
  }
}

function normalizeWeaponState(raw: string): GsiWeaponState | undefined {
  switch (raw.toLowerCase()) {
    case 'active':
      return 'active';
    case 'holstered':
      return 'holstered';
    case 'reloading':
      return 'reloading';
    default:
      return undefined;
  }
}

function parseProviderBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiProvider; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'provider');
    return { status: 'degraded' };
  }
  const out: GsiProvider = {};
  const name = readString(raw, 'name', 'provider', tracker);
  if (name !== undefined) out.name = name;
  const appid = readInteger(raw, 'appid', 'provider', tracker);
  if (appid !== undefined) out.appid = appid;
  const version = readInteger(raw, 'version', 'provider', tracker);
  if (version !== undefined) out.version = version;
  const steamid = readString(raw, 'steamid', 'provider', tracker);
  if (steamid !== undefined) out.steamid = steamid;
  const timestamp = readNumber(raw, 'timestamp', 'provider', tracker);
  if (timestamp !== undefined) out.timestamp = timestamp;
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseTeamInfo(raw: unknown, path: string, tracker: BlockTracker): GsiTeamInfo | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out: GsiTeamInfo = {};
  const name = readString(raw, 'name', path, tracker);
  if (name !== undefined) out.name = name;
  const flag = readString(raw, 'flag', path, tracker);
  if (flag !== undefined) out.flag = flag;
  const score = readInteger(raw, 'score', path, tracker);
  if (score !== undefined) out.score = score;
  const losses = readInteger(raw, 'consecutive_round_losses', path, tracker);
  if (losses !== undefined) {
    if (losses >= 0) {
      out.consecutive_round_losses = losses;
    } else {
      tracker.emit('invalid_field', `${path}.consecutive_round_losses`);
    }
  }
  const timeoutsRemaining = readInteger(raw, 'timeouts_remaining', path, tracker);
  if (timeoutsRemaining !== undefined) out.timeouts_remaining = timeoutsRemaining;
  const timeoutsUsed = readInteger(raw, 'timeouts_used', path, tracker);
  if (timeoutsUsed !== undefined) out.timeouts_used = timeoutsUsed;
  const matchesWon = readInteger(raw, 'matches_won_this_series', path, tracker);
  if (matchesWon !== undefined) out.matches_won_this_series = matchesWon;
  return out;
}

function parseRoundWins(
  raw: unknown,
  path: string,
  tracker: BlockTracker,
): Record<string, string> | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out = Object.create(null) as Record<string, string>;
  for (const [key, val] of Object.entries(raw)) {
    const roundNumber = /^\d+$/.test(key) ? Number(key) : Number.NaN;
    if (!Number.isSafeInteger(roundNumber) || roundNumber <= 0 || typeof val !== 'string') {
      tracker.emit('invalid_field', `${path}.${key}`);
      continue;
    }
    if (!ROUND_WIN_RE.test(val.trim())) {
      tracker.emit('unknown_enum', `${path}.${key}`);
    }
    out[key] = val;
  }
  return out;
}

function parseMapBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiMap; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'map');
    return { status: 'degraded' };
  }
  const out: GsiMap = {};
  const mode = readString(raw, 'mode', 'map', tracker);
  if (mode !== undefined) out.mode = mode;
  const name = readString(raw, 'name', 'map', tracker);
  if (name !== undefined) out.name = name;
  const phase = readEnum(raw, 'phase', 'map', tracker, normalizeMapPhase);
  if (phase !== undefined) out.phase = phase;
  const round = readInteger(raw, 'round', 'map', tracker);
  if (round !== undefined) out.round = round;
  if (Object.hasOwn(raw, 'team_ct') && raw.team_ct !== undefined) {
    const ct = parseTeamInfo(raw.team_ct, 'map.team_ct', tracker);
    if (ct !== undefined) out.team_ct = ct;
  }
  if (Object.hasOwn(raw, 'team_t') && raw.team_t !== undefined) {
    const t = parseTeamInfo(raw.team_t, 'map.team_t', tracker);
    if (t !== undefined) out.team_t = t;
  }
  const numMatches = readInteger(raw, 'num_matches_to_win_series', 'map', tracker);
  if (numMatches !== undefined) out.num_matches_to_win_series = numMatches;
  const spectators = readInteger(raw, 'current_spectators', 'map', tracker);
  if (spectators !== undefined) out.current_spectators = spectators;
  const souvenirs = readInteger(raw, 'souvenirs_total', 'map', tracker);
  if (souvenirs !== undefined) out.souvenirs_total = souvenirs;
  if (Object.hasOwn(raw, 'round_wins') && raw.round_wins !== undefined) {
    const roundWins = parseRoundWins(raw.round_wins, 'map.round_wins', tracker);
    if (roundWins !== undefined) out.round_wins = roundWins;
  }
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseRoundBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiRound; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'round');
    return { status: 'degraded' };
  }
  const out: GsiRound = {};
  const phase = readEnum(raw, 'phase', 'round', tracker, normalizeRoundPhase);
  if (phase !== undefined) out.phase = phase;
  const bomb = readNullableEnum(raw, 'bomb', 'round', tracker, normalizeRoundBomb);
  if (bomb !== undefined) out.bomb = bomb;
  const winTeam = readNullableEnum(raw, 'win_team', 'round', tracker, normalizeTeamSide);
  if (winTeam !== undefined) out.win_team = winTeam;
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parsePlayerState(
  raw: unknown,
  path: string,
  tracker: BlockTracker,
): GsiPlayerState | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out: GsiPlayerState = {};
  const health = readNumber(raw, 'health', path, tracker);
  if (health !== undefined) out.health = health;
  const armor = readNumber(raw, 'armor', path, tracker);
  if (armor !== undefined) out.armor = armor;
  const helmet = readBoolean(raw, 'helmet', path, tracker);
  if (helmet !== undefined) out.helmet = helmet;
  const defusekit = readBoolean(raw, 'defusekit', path, tracker);
  if (defusekit !== undefined) out.defusekit = defusekit;
  const flashed = readNumber(raw, 'flashed', path, tracker);
  if (flashed !== undefined) out.flashed = flashed;
  const smoked = readNumber(raw, 'smoked', path, tracker);
  if (smoked !== undefined) out.smoked = smoked;
  const burning = readNumber(raw, 'burning', path, tracker);
  if (burning !== undefined) out.burning = burning;
  const money = readNumber(raw, 'money', path, tracker);
  if (money !== undefined) out.money = money;
  const roundKills = readInteger(raw, 'round_kills', path, tracker);
  if (roundKills !== undefined) out.round_kills = roundKills;
  const roundKillhs = readInteger(raw, 'round_killhs', path, tracker);
  if (roundKillhs !== undefined) out.round_killhs = roundKillhs;
  const roundTotaldmg = readNumber(raw, 'round_totaldmg', path, tracker);
  if (roundTotaldmg !== undefined) out.round_totaldmg = roundTotaldmg;
  const equipValue = readNumber(raw, 'equip_value', path, tracker);
  if (equipValue !== undefined) out.equip_value = equipValue;
  const healthC4Preview = readInteger(raw, 'health_c4_preview', path, tracker);
  if (healthC4Preview !== undefined) out.health_c4_preview = healthC4Preview;
  return out;
}

function parseWeapon(raw: unknown, path: string, tracker: BlockTracker): GsiWeapon | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out: GsiWeapon = {};
  const name = readString(raw, 'name', path, tracker);
  if (name !== undefined) out.name = name;
  const paintkit = readString(raw, 'paintkit', path, tracker);
  if (paintkit !== undefined) out.paintkit = paintkit;
  const type = readString(raw, 'type', path, tracker);
  if (type !== undefined) out.type = type;
  const ammoClip = readInteger(raw, 'ammo_clip', path, tracker);
  if (ammoClip !== undefined) out.ammo_clip = ammoClip;
  const ammoClipMax = readInteger(raw, 'ammo_clip_max', path, tracker);
  if (ammoClipMax !== undefined) out.ammo_clip_max = ammoClipMax;
  const ammoReserve = readInteger(raw, 'ammo_reserve', path, tracker);
  if (ammoReserve !== undefined) out.ammo_reserve = ammoReserve;
  const state = readEnum(raw, 'state', path, tracker, normalizeWeaponState);
  if (state !== undefined) out.state = state;
  const equipped = readBoolean(raw, 'equipped', path, tracker);
  if (equipped !== undefined) out.equipped = equipped;
  return out;
}

function parseWeaponsMap(
  raw: unknown,
  path: string,
  tracker: BlockTracker,
): Record<string, GsiWeapon> | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out = Object.create(null) as Record<string, GsiWeapon>;
  for (const [key, val] of Object.entries(raw)) {
    const weapon = parseWeapon(val, `${path}.${key}`, tracker);
    if (weapon !== undefined) out[key] = weapon;
  }
  return out;
}

function parseMatchStats(
  raw: unknown,
  path: string,
  tracker: BlockTracker,
): GsiMatchStats | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out: GsiMatchStats = {};
  const kills = readInteger(raw, 'kills', path, tracker);
  if (kills !== undefined) out.kills = kills;
  const assists = readInteger(raw, 'assists', path, tracker);
  if (assists !== undefined) out.assists = assists;
  const deaths = readInteger(raw, 'deaths', path, tracker);
  if (deaths !== undefined) out.deaths = deaths;
  const mvps = readInteger(raw, 'mvps', path, tracker);
  if (mvps !== undefined) out.mvps = mvps;
  const score = readInteger(raw, 'score', path, tracker);
  if (score !== undefined) out.score = score;
  return out;
}

function parsePlayerFields(
  raw: Record<string, unknown>,
  path: string,
  tracker: BlockTracker,
): GsiPlayer {
  const out: GsiPlayer = {};
  const steamid = readString(raw, 'steamid', path, tracker);
  if (steamid !== undefined) out.steamid = steamid;
  const name = readString(raw, 'name', path, tracker);
  if (name !== undefined) out.name = name;
  const observerSlot = readInteger(raw, 'observer_slot', path, tracker);
  if (observerSlot !== undefined) out.observer_slot = observerSlot;
  const team = readEnum(raw, 'team', path, tracker, normalizeTeamSide);
  if (team !== undefined) out.team = team;
  const clan = readString(raw, 'clan', path, tracker);
  if (clan !== undefined) out.clan = clan;
  const activity = readString(raw, 'activity', path, tracker);
  if (activity !== undefined) out.activity = activity;
  if (Object.hasOwn(raw, 'state') && raw.state !== undefined) {
    const state = parsePlayerState(raw.state, `${path}.state`, tracker);
    if (state !== undefined) out.state = state;
  }
  if (Object.hasOwn(raw, 'weapons') && raw.weapons !== undefined) {
    const weapons = parseWeaponsMap(raw.weapons, `${path}.weapons`, tracker);
    if (weapons !== undefined) out.weapons = weapons;
  }
  if (Object.hasOwn(raw, 'match_stats') && raw.match_stats !== undefined) {
    const matchStats = parseMatchStats(raw.match_stats, `${path}.match_stats`, tracker);
    if (matchStats !== undefined) out.match_stats = matchStats;
  }
  const position = readVectorString(raw, 'position', path, tracker);
  if (position !== undefined) out.position = position;
  const forward = readVectorString(raw, 'forward', path, tracker);
  if (forward !== undefined) out.forward = forward;
  const spectarget = readString(raw, 'spectarget', path, tracker);
  if (spectarget !== undefined) out.spectarget = spectarget;
  return out;
}

function parsePlayerBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiPlayer; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'player');
    return { status: 'degraded' };
  }
  const out = parsePlayerFields(raw, 'player', tracker);
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseAllPlayersBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: Record<string, GsiPlayer>; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'allplayers');
    return { status: 'degraded' };
  }
  const out = Object.create(null) as Record<string, GsiPlayer>;
  for (const [id, entry] of Object.entries(raw)) {
    if (id.length === 0 || !isPlainObject(entry)) {
      tracker.emit('invalid_field', `allplayers.${id}`);
      continue;
    }
    out[id] = parsePlayerFields(entry, `allplayers.${id}`, tracker);
  }
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseBombBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiBomb; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'bomb');
    return { status: 'degraded' };
  }
  const out: GsiBomb = {};
  const state = readEnum(raw, 'state', 'bomb', tracker, normalizeBombState);
  if (state !== undefined) out.state = state;
  const position = readVectorString(raw, 'position', 'bomb', tracker);
  if (position !== undefined) out.position = position;
  const player = readString(raw, 'player', 'bomb', tracker);
  if (player !== undefined) out.player = player;
  const countdown = readDecimalString(raw, 'countdown', 'bomb', tracker);
  if (countdown !== undefined) out.countdown = countdown;
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parsePhaseCountdownsBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: GsiPhaseCountdowns; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'phase_countdowns');
    return { status: 'degraded' };
  }
  const out: GsiPhaseCountdowns = {};
  const phase = readEnum(raw, 'phase', 'phase_countdowns', tracker, normalizeCountdownPhase);
  if (phase !== undefined) out.phase = phase;
  const phaseEndsIn = readDecimalString(raw, 'phase_ends_in', 'phase_countdowns', tracker);
  if (phaseEndsIn !== undefined) out.phase_ends_in = phaseEndsIn;
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseFlamesMap(
  raw: unknown,
  path: string,
  tracker: BlockTracker,
): Record<string, string> | undefined {
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_field', path);
    return undefined;
  }
  const out = Object.create(null) as Record<string, string>;
  for (const [id, val] of Object.entries(raw)) {
    if (typeof val !== 'string' || parseGsiVector(val) === undefined) {
      tracker.emit('invalid_field', `${path}.${id}`);
      continue;
    }
    out[id] = val;
  }
  return out;
}

function parseGrenadesBlock(
  raw: unknown,
  sink: DiagnosticSink,
): { value?: Record<string, GsiGrenade>; status: GsiBlockStatus } {
  const tracker = createBlockTracker(sink);
  if (!isPlainObject(raw)) {
    tracker.emit('invalid_block', 'grenades');
    return { status: 'degraded' };
  }
  const out = Object.create(null) as Record<string, GsiGrenade>;
  for (const [id, entry] of Object.entries(raw)) {
    if (id.length === 0 || !isPlainObject(entry)) {
      tracker.emit('invalid_field', `grenades.${id}`);
      continue;
    }
    const path = `grenades.${id}`;
    const grenade: GsiGrenade = {};
    const owner = readString(entry, 'owner', path, tracker);
    if (owner !== undefined) grenade.owner = owner;
    const position = readVectorString(entry, 'position', path, tracker);
    if (position !== undefined) grenade.position = position;
    const velocity = readVectorString(entry, 'velocity', path, tracker);
    if (velocity !== undefined) grenade.velocity = velocity;
    const lifetime = readDecimalString(entry, 'lifetime', path, tracker);
    if (lifetime !== undefined) grenade.lifetime = lifetime;
    const type = readString(entry, 'type', path, tracker);
    if (type !== undefined) grenade.type = type;
    const effecttime = readDecimalString(entry, 'effecttime', path, tracker);
    if (effecttime !== undefined) grenade.effecttime = effecttime;
    if (Object.hasOwn(entry, 'flames') && entry.flames !== undefined) {
      const flames = parseFlamesMap(entry.flames, `${path}.flames`, tracker);
      if (flames !== undefined) grenade.flames = flames;
    }
    out[id] = grenade;
  }
  return { value: out, status: tracker.hasError ? 'degraded' : 'present' };
}

function parseDeltaBlock(
  raw: unknown,
  blockName: 'previously' | 'added',
  sink: DiagnosticSink,
): { value?: Record<string, unknown> | boolean; status: GsiBlockStatus } {
  if (typeof raw === 'boolean') {
    return { value: raw, status: 'present' };
  }
  if (isPlainObject(raw)) {
    return { value: raw, status: 'present' };
  }
  sink.add('invalid_block', blockName);
  return { status: 'degraded' };
}

export function parseGsiPayload(raw: unknown): GsiParseResult {
  const coverage = emptyCoverage();
  const sink = new DiagnosticSink();

  if (!isPlainObject(raw)) {
    sink.add('invalid_root', '');
    return {
      ok: false,
      coverage,
      diagnostics: sink.entries,
      suppressedCount: sink.suppressedCount,
    };
  }

  const payload: GsiPayload = {};

  if (Object.hasOwn(raw, 'provider') && raw.provider !== undefined) {
    const res = parseProviderBlock(raw.provider, sink);
    coverage.provider = res.status;
    if (res.value !== undefined) payload.provider = res.value;
  }

  if (Object.hasOwn(raw, 'map') && raw.map !== undefined) {
    const res = parseMapBlock(raw.map, sink);
    coverage.map = res.status;
    if (res.value !== undefined) payload.map = res.value;
  }

  if (Object.hasOwn(raw, 'round') && raw.round !== undefined) {
    const res = parseRoundBlock(raw.round, sink);
    coverage.round = res.status;
    if (res.value !== undefined) payload.round = res.value;
  }

  if (Object.hasOwn(raw, 'player') && raw.player !== undefined) {
    const res = parsePlayerBlock(raw.player, sink);
    coverage.player = res.status;
    if (res.value !== undefined) payload.player = res.value;
  }

  if (Object.hasOwn(raw, 'bomb') && raw.bomb !== undefined) {
    const res = parseBombBlock(raw.bomb, sink);
    coverage.bomb = res.status;
    if (res.value !== undefined) payload.bomb = res.value;
  }

  if (Object.hasOwn(raw, 'phase_countdowns') && raw.phase_countdowns !== undefined) {
    const res = parsePhaseCountdownsBlock(raw.phase_countdowns, sink);
    coverage.phase_countdowns = res.status;
    if (res.value !== undefined) payload.phase_countdowns = res.value;
  }

  if (Object.hasOwn(raw, 'allplayers') && raw.allplayers !== undefined) {
    const res = parseAllPlayersBlock(raw.allplayers, sink);
    coverage.allplayers = res.status;
    if (res.value !== undefined) payload.allplayers = res.value;
  }

  if (Object.hasOwn(raw, 'grenades') && raw.grenades !== undefined) {
    const res = parseGrenadesBlock(raw.grenades, sink);
    coverage.grenades = res.status;
    if (res.value !== undefined) payload.grenades = res.value;
  }

  if (Object.hasOwn(raw, 'previously') && raw.previously !== undefined) {
    const res = parseDeltaBlock(raw.previously, 'previously', sink);
    coverage.previously = res.status;
    if (res.value !== undefined) payload.previously = res.value;
  }

  if (Object.hasOwn(raw, 'added') && raw.added !== undefined) {
    const res = parseDeltaBlock(raw.added, 'added', sink);
    coverage.added = res.status;
    if (res.value !== undefined) payload.added = res.value;
  }

  return {
    ok: true,
    payload,
    coverage,
    diagnostics: sink.entries,
    suppressedCount: sink.suppressedCount,
  };
}

export function sanitizeGsiPayload<T extends Record<string, unknown>>(raw: T): Omit<T, 'auth'> {
  const copy = { ...raw };
  delete (copy as Record<string, unknown>).auth;
  return copy as Omit<T, 'auth'>;
}
