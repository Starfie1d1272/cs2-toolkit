import type { MapCalibration, MapDefinition, MapLayer, TeamSide } from '@cs2-toolkit/game-data';
import type { RadarAssetFloor } from './assets.js';
import type { RadarZoomState } from './geometry.js';

export type RadarSide = TeamSide | 'unknown';
export type RadarLifeState = 'alive' | 'dead' | 'unknown';
export type RadarCoverage = 'full' | 'partial' | 'unknown';
export type RadarUtilityPhase = 'projectile' | 'effect' | 'terminal';

export interface RadarMapInfo {
  readonly mapId: string;
  readonly requiredFloors: readonly RadarAssetFloor[];
  readonly layers: readonly MapLayer[];
  readonly calibration: Pick<MapCalibration, 'posX' | 'posY' | 'scale' | 'referenceSize'>;
  readonly calibrationSha256: string;
}

/** Convert a @cs2-toolkit/game-data MapDefinition into a RadarMapInfo descriptor. */
export function createRadarMapInfo(
  mapDef: Pick<MapDefinition, 'id' | 'calibration' | 'radarAssets'>,
): RadarMapInfo {
  const hasLower = mapDef.calibration.splitZ != null || mapDef.radarAssets?.lower != null;
  const requiredFloors: readonly RadarAssetFloor[] = hasLower ? ['default', 'lower'] : ['default'];
  const layers: readonly MapLayer[] = hasLower ? ['default', 'lower'] : ['single'];
  return {
    mapId: mapDef.id,
    requiredFloors,
    layers,
    calibration: {
      posX: mapDef.calibration.posX,
      posY: mapDef.calibration.posY,
      scale: mapDef.calibration.scale,
      referenceSize: mapDef.calibration.referenceSize,
    },
    calibrationSha256: mapDef.calibration.calibrationSha256,
  };
}

export interface RadarPoint {
  readonly x: number;
  readonly y: number;
  readonly layer: MapLayer;
  readonly outOfBounds?: boolean;
  /** Optional calibrated vertical displacement in world units, used only for local motion continuity. */
  readonly z?: number;
}

export interface RadarPlayer {
  readonly sourcePlayerId: string;
  readonly side: RadarSide;
  readonly lifeState: RadarLifeState;
  readonly position: RadarPoint | null;
  readonly facing: { readonly x: number; readonly y: number } | null;
  readonly label?: string;
  readonly health?: number | null;
  readonly flashAmount?: number | null;
  readonly color?: string | null;
  readonly hasDefuseKit?: boolean;
  readonly flashed?: boolean;
  readonly flashRemainingSeconds?: number | null;
  readonly activeWeapon?: {
    readonly name: string | null;
    readonly ammoClip: number | null;
    readonly state: string | null;
    readonly firearm: boolean;
  } | null;
}

export interface RadarFlamePoint {
  readonly sourceFlameId: string;
  readonly position: RadarPoint;
}

export interface RadarUtility {
  readonly sourceEntityId: string;
  readonly kind: string | null;
  readonly ownerSourceId: string | null;
  readonly position: RadarPoint | null;
  readonly lifetimeSeconds: number | null;
  readonly effectTimeSeconds: number | null;
  /** Optional actual effect duration in seconds (falls back by grenade kind when absent). */
  readonly effectDurationSeconds?: number | null;
  /** Optional explicit Hex/RGB color override for utility trail/outline/timer. */
  readonly color?: string | null;
  /** Optional explicit lifecycle phase for deterministic replay adapters. */
  readonly phase?: RadarUtilityPhase;
  /** Absent on public Live: never invent local velocity. */
  readonly moving?: boolean | null;
  readonly flames: readonly RadarFlamePoint[];
}

export interface RadarBomb {
  readonly position: RadarPoint | null;
  readonly state?: string | null;
  readonly sourcePlayerId?: string | null;
  /** Playback timestamp (ms) when the current bomb state started (e.g. exploded). */
  readonly stateSinceMs?: number | null;
}

export type RadarVisualEvent =
  | {
      readonly type: 'shot';
      readonly sourcePlayerId: string;
      readonly weapon?: string | null;
      readonly atMs?: number;
      readonly boundary?: string;
    }
  | {
      readonly type: 'damage';
      readonly sourcePlayerId: string;
      readonly attackerSourceId?: string | null;
      readonly amount?: number | null;
      readonly atMs?: number;
      readonly boundary?: string;
    }
  | {
      readonly type: 'grenade-detonate';
      readonly sourceEntityId?: string | null;
      readonly kind: 'hegrenade' | 'flashbang' | 'smoke' | 'decoy' | 'firebomb';
      readonly position: RadarPoint;
      readonly atMs?: number;
      readonly boundary?: string;
    };

export interface RadarFramePayload {
  readonly players: readonly RadarPlayer[];
  readonly bomb: RadarBomb | null;
  readonly grenades: readonly RadarUtility[];
  readonly observedPlayerSourceId?: string | null;
  /** Local replay may preserve known stationary effects; public invalid positions clear. */
  readonly retainEffectAnchors?: boolean;
  readonly playersComplete?: boolean;
  readonly coverage?: RadarCoverage;
  readonly events?: readonly RadarVisualEvent[];
}

export interface RadarViewFrame {
  /** Host-owned continuity identity: match, authority, generation and map epoch. */
  readonly boundary: string;
  /** Delivery sequence (monotonic per stream). */
  readonly sequence: number;
  /** Distinguishes new telemetry from local runtime-only publications; omit if unavailable. */
  readonly sampleSequence?: number | null;
  /** Original source timestamp in ms (e.g. demo tick time or GSI timestamp). */
  readonly sourceTimeMs?: number | null;
  readonly mapId: string;
  readonly calibrationRevision?: string | null;
  /** Explicit map calibration & floor metadata resolved by the host. */
  readonly mapInfo?: RadarMapInfo | null;
  readonly layers: readonly MapLayer[];
  readonly activeLayer: MapLayer | null;
  /** Expected host sampling cadence, used only to detect visual discontinuity. */
  readonly sampleGapMs?: number;
  readonly payload: RadarFramePayload;
}

/** A synchronous, latest-value presentation input. Transport stays in the host. */
export interface RadarViewSource {
  getSnapshot(): RadarViewFrame | null;
  subscribe(listener: () => void): () => void;
}

export type RadarStatus = 'loading' | 'ready' | 'recovering' | 'unavailable';

export type RadarDiagnosticCode =
  | 'webgl-unavailable'
  | 'webgl-init-failed'
  | 'webgl-context-lost'
  | 'unsupported-map'
  | 'map-calibration-mismatch'
  | 'asset-load-failed';

export interface RadarDiagnostic {
  readonly code: RadarDiagnosticCode;
  readonly message: string;
  readonly mapId?: string;
  readonly url?: string;
  readonly detail?: string;
}

export interface RadarFrameRenderedInfo {
  readonly sequence: number | null;
  readonly sampleSequence: number | null;
  readonly mapId: string | null;
}

export interface RadarTrailPoint {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

export interface RadarRenderPlayer {
  readonly sourcePlayerId: string;
  readonly side: RadarSide;
  readonly lifeState: RadarLifeState;
  readonly position: RadarPoint;
  readonly angleDeg: number;
  readonly hasFacing: boolean;
  readonly label: string;
  readonly color: string | null;
  readonly hasDefuseKit: boolean;
  readonly flashed: boolean;
  readonly flashRatio: number;
  readonly observed: boolean;
  readonly bombCarrier: boolean;
  readonly damageAlpha: number;
  readonly shootingAlpha: number;
  readonly deathPosition: { readonly x: number; readonly y: number } | null;
}

export interface RadarRenderGrenade {
  readonly sourceEntityId: string;
  readonly kind: string | null;
  readonly ownerSourceId: string | null;
  readonly side: RadarSide;
  readonly color: string | null;
  readonly phase: RadarUtilityPhase;
  readonly position: RadarPoint;
  readonly iconItemId: string | null;
  readonly trail: readonly RadarTrailPoint[];
  readonly enterAlpha: number;
  readonly smokeRemainingRatio: number | null;
  readonly smokeRemainingSeconds: number | null;
  readonly infernoApproximate: boolean;
  readonly flames: readonly RadarFlamePoint[];
}

export interface RadarRenderExit {
  readonly sourceEntityId: string;
  readonly kind: string | null;
  readonly side: RadarSide;
  readonly color: string | null;
  readonly phase: RadarUtilityPhase;
  readonly position: RadarPoint;
  readonly iconItemId: string | null;
  readonly includeProjectileIcon: boolean;
  readonly trail: readonly RadarTrailPoint[];
  /** 1 = just started exiting, 0 = fully exited. */
  readonly alpha: number;
  readonly smokeRemainingRatio: number | null;
  readonly smokeRemainingSeconds: number | null;
  readonly infernoApproximate: boolean;
  readonly flames: readonly RadarFlamePoint[];
  readonly showDetonation: boolean;
}

export interface RadarRenderBomb {
  readonly position: RadarPoint;
  readonly state: string;
  readonly alpha: number;
  readonly pulsePhase?: number;
  readonly exploding?: boolean;
}

export interface RadarRenderState {
  readonly mapId: string | null;
  readonly requiredFloors: readonly RadarAssetFloor[];
  readonly calibrationSha256: string | null;
  readonly layers: readonly MapLayer[];
  readonly activeLayer: MapLayer;
  readonly unitRadius: number;
  readonly presentationTimeMs: number;
  readonly zoom: RadarZoomState;
  readonly players: readonly RadarRenderPlayer[];
  readonly grenades: readonly RadarRenderGrenade[];
  readonly exits: readonly RadarRenderExit[];
  readonly bomb: RadarRenderBomb | null;
  readonly activeMotion: boolean;
  readonly boundary: string | null;
  readonly sequence: number | null;
  readonly sampleSequence: number | null;
  readonly sourceTimeMs: number | null;
  readonly diagnostic: RadarDiagnostic | null;
}
