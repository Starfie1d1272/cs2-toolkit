export type GsiTeamSide = 'CT' | 'T' | 'unknown';

export type GsiMapPhase = 'warmup' | 'live' | 'intermission' | 'gameover' | 'unknown';

export type GsiRoundPhase = 'freezetime' | 'live' | 'over' | 'unknown';

export type GsiRoundBombState =
  'planted' | 'exploding' | 'exploded' | 'defused' | 'dropped' | 'unknown';

export type GsiBombState =
  'carried' | 'dropped' | 'planting' | 'planted' | 'defusing' | 'exploded' | 'defused' | 'unknown';

export type GsiCountdownPhase =
  | 'paused'
  | 'timeout_ct'
  | 'timeout_t'
  | 'warmup'
  | 'freezetime'
  | 'live'
  | 'bomb'
  | 'defuse'
  | 'over'
  | 'unknown';

export type GsiWeaponState = 'active' | 'holstered' | 'reloading' | 'unknown';

export interface GsiVector3 {
  x: number;
  y: number;
  z: number;
}

export interface GsiProvider {
  name?: string;
  appid?: number;
  version?: number;
  steamid?: string;
  timestamp?: number;
}

export interface GsiTeamInfo {
  name?: string;
  flag?: string;
  score?: number;
  consecutive_round_losses?: number;
  timeouts_remaining?: number;
  timeouts_used?: number;
  matches_won_this_series?: number;
}

export interface GsiMap {
  mode?: string;
  name?: string;
  phase?: GsiMapPhase;
  round?: number;
  team_ct?: GsiTeamInfo;
  team_t?: GsiTeamInfo;
  num_matches_to_win_series?: number;
  current_spectators?: number;
  souvenirs_total?: number;
  round_wins?: Record<string, string>;
}

export interface GsiRound {
  phase?: GsiRoundPhase;
  bomb?: GsiRoundBombState | null;
  win_team?: GsiTeamSide | null;
}

export interface GsiPlayerState {
  health?: number;
  armor?: number;
  helmet?: boolean;
  defusekit?: boolean;
  flashed?: number;
  smoked?: number;
  burning?: number;
  money?: number;
  round_kills?: number;
  round_killhs?: number;
  round_totaldmg?: number;
  equip_value?: number;
  health_c4_preview?: number;
}

export interface GsiWeapon {
  name?: string;
  paintkit?: string;
  type?: string;
  ammo_clip?: number;
  ammo_clip_max?: number;
  ammo_reserve?: number;
  state?: GsiWeaponState;
  equipped?: boolean;
}

export interface GsiMatchStats {
  kills?: number;
  assists?: number;
  deaths?: number;
  mvps?: number;
  score?: number;
}

export interface GsiPlayerView {
  steamid?: string;
  name?: string;
  observer_slot?: number;
  team?: GsiTeamSide;
  clan?: string;
  activity?: string;
  state?: GsiPlayerState;
  weapons?: Record<string, GsiWeapon>;
  match_stats?: GsiMatchStats;
}

export interface GsiPlayer extends GsiPlayerView {
  position?: string;
  forward?: string;
  spectarget?: string;
}

export interface GsiBomb {
  state?: GsiBombState;
  position?: string;
  player?: string;
  countdown?: string;
}

export interface GsiPhaseCountdowns {
  phase?: GsiCountdownPhase;
  phase_ends_in?: string;
}

export interface GsiGrenade {
  owner?: string;
  position?: string;
  velocity?: string;
  lifetime?: string;
  type?: string;
  effecttime?: string;
  flames?: Record<string, string>;
}

export interface GsiPayload {
  provider?: GsiProvider;
  map?: GsiMap;
  round?: GsiRound;
  player?: GsiPlayer;
  bomb?: GsiBomb;
  phase_countdowns?: GsiPhaseCountdowns;
  allplayers?: Record<string, GsiPlayer>;
  grenades?: Record<string, GsiGrenade>;
  previously?: Record<string, unknown> | boolean;
  added?: Record<string, unknown> | boolean;
}

export interface GsiPlayerPayload {
  provider?: GsiProvider;
  map?: GsiMap;
  round?: GsiRound;
  player?: GsiPlayerView;
}

export type GsiBlockStatus = 'present' | 'absent' | 'degraded';

export interface GsiCoverage {
  provider: GsiBlockStatus;
  map: GsiBlockStatus;
  round: GsiBlockStatus;
  player: GsiBlockStatus;
  bomb: GsiBlockStatus;
  phase_countdowns: GsiBlockStatus;
  allplayers: GsiBlockStatus;
  grenades: GsiBlockStatus;
  previously: GsiBlockStatus;
  added: GsiBlockStatus;
}

export type GsiDiagnosticCode = 'invalid_root' | 'invalid_block' | 'invalid_field' | 'unknown_enum';

export interface GsiDiagnostic {
  code: GsiDiagnosticCode;
  path: string;
}

export interface GsiParseMeta {
  coverage: GsiCoverage;
  diagnostics: readonly GsiDiagnostic[];
  suppressedCount: number;
}

export type GsiParseResult = GsiParseMeta & ({ ok: true; payload: GsiPayload } | { ok: false });
