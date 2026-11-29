import type {
  GsiMap,
  GsiMatchStats,
  GsiPayload,
  GsiPlayerPayload,
  GsiPlayerState,
  GsiPlayerView,
  GsiProvider,
  GsiRound,
  GsiTeamInfo,
  GsiWeapon,
} from './types.js';

function copyProvider(src: GsiProvider): GsiProvider {
  const out: GsiProvider = {};
  if (src.name !== undefined) out.name = src.name;
  if (src.appid !== undefined) out.appid = src.appid;
  if (src.version !== undefined) out.version = src.version;
  if (src.steamid !== undefined) out.steamid = src.steamid;
  if (src.timestamp !== undefined) out.timestamp = src.timestamp;
  return out;
}

function copyTeamInfo(src: GsiTeamInfo): GsiTeamInfo {
  const out: GsiTeamInfo = {};
  if (src.name !== undefined) out.name = src.name;
  if (src.flag !== undefined) out.flag = src.flag;
  if (src.score !== undefined) out.score = src.score;
  if (src.consecutive_round_losses !== undefined) {
    out.consecutive_round_losses = src.consecutive_round_losses;
  }
  if (src.timeouts_remaining !== undefined) out.timeouts_remaining = src.timeouts_remaining;
  if (src.timeouts_used !== undefined) out.timeouts_used = src.timeouts_used;
  if (src.matches_won_this_series !== undefined) {
    out.matches_won_this_series = src.matches_won_this_series;
  }
  return out;
}

function copyMap(src: GsiMap): GsiMap {
  const out: GsiMap = {};
  if (src.mode !== undefined) out.mode = src.mode;
  if (src.name !== undefined) out.name = src.name;
  if (src.phase !== undefined) out.phase = src.phase;
  if (src.round !== undefined) out.round = src.round;
  if (src.team_ct !== undefined) out.team_ct = copyTeamInfo(src.team_ct);
  if (src.team_t !== undefined) out.team_t = copyTeamInfo(src.team_t);
  if (src.num_matches_to_win_series !== undefined) {
    out.num_matches_to_win_series = src.num_matches_to_win_series;
  }
  if (src.current_spectators !== undefined) out.current_spectators = src.current_spectators;
  if (src.souvenirs_total !== undefined) out.souvenirs_total = src.souvenirs_total;
  if (src.round_wins !== undefined) {
    out.round_wins = { ...src.round_wins };
  }
  return out;
}

function copyRound(src: GsiRound): GsiRound {
  const out: GsiRound = {};
  if (src.phase !== undefined) out.phase = src.phase;
  if (src.bomb !== undefined) out.bomb = src.bomb;
  if (src.win_team !== undefined) out.win_team = src.win_team;
  return out;
}

function copyPlayerState(src: GsiPlayerState): GsiPlayerState {
  const out: GsiPlayerState = {};
  if (src.health !== undefined) out.health = src.health;
  if (src.armor !== undefined) out.armor = src.armor;
  if (src.helmet !== undefined) out.helmet = src.helmet;
  if (src.defusekit !== undefined) out.defusekit = src.defusekit;
  if (src.flashed !== undefined) out.flashed = src.flashed;
  if (src.smoked !== undefined) out.smoked = src.smoked;
  if (src.burning !== undefined) out.burning = src.burning;
  if (src.money !== undefined) out.money = src.money;
  if (src.round_kills !== undefined) out.round_kills = src.round_kills;
  if (src.round_killhs !== undefined) out.round_killhs = src.round_killhs;
  if (src.round_totaldmg !== undefined) out.round_totaldmg = src.round_totaldmg;
  if (src.equip_value !== undefined) out.equip_value = src.equip_value;
  if (src.health_c4_preview !== undefined) out.health_c4_preview = src.health_c4_preview;
  return out;
}

function copyWeapon(src: GsiWeapon): GsiWeapon {
  const out: GsiWeapon = {};
  if (src.name !== undefined) out.name = src.name;
  if (src.paintkit !== undefined) out.paintkit = src.paintkit;
  if (src.type !== undefined) out.type = src.type;
  if (src.ammo_clip !== undefined) out.ammo_clip = src.ammo_clip;
  if (src.ammo_clip_max !== undefined) out.ammo_clip_max = src.ammo_clip_max;
  if (src.ammo_reserve !== undefined) out.ammo_reserve = src.ammo_reserve;
  if (src.state !== undefined) out.state = src.state;
  if (src.equipped !== undefined) out.equipped = src.equipped;
  return out;
}

function copyMatchStats(src: GsiMatchStats): GsiMatchStats {
  const out: GsiMatchStats = {};
  if (src.kills !== undefined) out.kills = src.kills;
  if (src.assists !== undefined) out.assists = src.assists;
  if (src.deaths !== undefined) out.deaths = src.deaths;
  if (src.mvps !== undefined) out.mvps = src.mvps;
  if (src.score !== undefined) out.score = src.score;
  return out;
}

function copyPlayerView(src: GsiPlayerView): GsiPlayerView {
  const out: GsiPlayerView = {};
  if (src.steamid !== undefined) out.steamid = src.steamid;
  if (src.name !== undefined) out.name = src.name;
  if (src.observer_slot !== undefined) out.observer_slot = src.observer_slot;
  if (src.team !== undefined) out.team = src.team;
  if (src.clan !== undefined) out.clan = src.clan;
  if (src.activity !== undefined) out.activity = src.activity;
  if (src.state !== undefined) out.state = copyPlayerState(src.state);
  if (src.weapons !== undefined) {
    const weapons: Record<string, GsiWeapon> = {};
    for (const [key, weapon] of Object.entries(src.weapons)) {
      weapons[key] = copyWeapon(weapon);
    }
    out.weapons = weapons;
  }
  if (src.match_stats !== undefined) out.match_stats = copyMatchStats(src.match_stats);
  return out;
}

export function toPlayerView(payload: GsiPayload): GsiPlayerPayload {
  const out: GsiPlayerPayload = {};
  if (payload.provider !== undefined) out.provider = copyProvider(payload.provider);
  if (payload.map !== undefined) out.map = copyMap(payload.map);
  if (payload.round !== undefined) out.round = copyRound(payload.round);
  if (payload.player !== undefined) out.player = copyPlayerView(payload.player);
  return out;
}

export function isLocalPlayer(payload: Pick<GsiPayload, 'provider' | 'player'>): boolean {
  const providerId = payload.provider?.steamid;
  const playerId = payload.player?.steamid;
  return (
    typeof providerId === 'string' &&
    providerId.length > 0 &&
    typeof playerId === 'string' &&
    providerId === playerId
  );
}
