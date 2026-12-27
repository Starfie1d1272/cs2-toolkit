import type { MapDefinition } from '@cs2-toolkit/game-data';
import type { RadarMapInfo } from '@cs2-toolkit/radar';

export interface ReplayGrid {
  startTick: number;
  tickStep: number;
  frameCount: number;
  officialEndTick?: number;
  targetEndTick?: number;
}

interface Point {
  x: number;
  y: number;
  z?: number | null;
}
interface Interval extends Point {
  startTick: number;
  endTick: number;
}
type GrenadeKind = 'hegrenade' | 'flashbang' | 'smoke' | 'molotov' | 'incendiary' | 'decoy';
interface ReplayPosture {
  isScoped?: boolean | null;
  isWalking?: boolean | null;
  isAirborne?: boolean | null;
  isDucking?: boolean | null;
  isInReload?: boolean | null;
}

interface ReplayFrame extends Point, ReplayPosture {
  hasHelmet?: boolean | null;
  weapon?: string | null;
  ammo?: number | null;
  armor?: number | null;
  grenades?: readonly GrenadeKind[] | null;
  tick: number;
  yaw: number;
  hp: number;
  alive: boolean;
  flashed: boolean;
  flashRemainingSeconds?: number | null;
  hasDefuseKit?: boolean | null;
  hasBomb: boolean;
}

export interface ReplayDamage {
  tick: number;
  victimSteamId64: string;
  attackerSteamId64: string | null;
  /** Effective HP lost, excluding overkill and armor. */
  healthDamage: number;
  enemy?: boolean | null;
  attackerPosition?: Point | null;
  victimPosition?: Point | null;
}

/** Structural projection of one decoded round. Extra observations remain with the caller. */
export interface ReplayRound extends ReplayGrid {
  sourceId?: string;
  tickrate?: number;
  mapName?: string;
  roundNumber: number;
  players: readonly {
    playerIndex?: number;
    steamId64: string;
    side: 'ct' | 't';
    teamKey: string;
    crosshairCode?: string | null;
    frames: readonly ReplayFrame[];
  }[];
  grenades: readonly {
    grenadeId?: string | null;
    throwerIndex?: number | null;
    grenade: GrenadeKind;
    effectTick: number;
    destroyTick: number | null;
    effectX: number;
    effectY: number;
    effectZ?: number | null;
    firePoints?: readonly Point[] | null;
  }[];
  projectiles: readonly {
    grenade: GrenadeKind;
    throwerIndex?: number | null;
    startTick: number;
    x: ArrayLike<number>;
    y: ArrayLike<number>;
    z?: ArrayLike<number> | null;
  }[];
  bomb:
    (Point & { plantTick: number; defuseTick: number | null; explodeTick: number | null }) | null;
  groundBombs?: readonly Interval[] | null;
  groundDefusers?: readonly (Interval & { inferred?: boolean })[] | null;
  kills?: readonly { tick: number; killerBlinded?: boolean | null }[];
  bombEvents?: readonly {
    tick: number;
    type:
      | 'plant_begin'
      | 'plant_abort'
      | 'planted'
      | 'defuse_begin'
      | 'defuse_abort'
      | 'defused'
      | 'exploded'
      | 'dropped'
      | 'picked_up';
    actorIndex: number | null;
    position: Point;
  }[];
  groundWeapons?:
    | readonly {
        entityId: number;
        weapon: string;
        startTick: number;
        endTick: number;
        /** Previous holder, never an inferred picker or current owner. */
        previousOwnerIndex: number | null;
        startPosition: Point;
        endPosition: Point;
      }[]
    | null;
  shots?:
    | readonly {
        ammo?: number | null;
        posture?: ReplayPosture | null;
        tick: number;
        playerSteamId64: string;
        weapon: string | null;
      }[]
    | null;
  damages?: readonly ReplayDamage[] | null;
}

export interface TimelineInput {
  /** Stable identity of the actual demo, e.g. its content digest. */
  sourceId: string;
  tickrate: number;
  round: ReplayRound;
  /** Host resolves the historical calibration, including asset availability. */
  map: MapDefinition;
  mapInfo?: RadarMapInfo;
  playerNumbers?: Readonly<Record<string, string>>;
  teamColors?: Readonly<Record<string, string>>;
}
