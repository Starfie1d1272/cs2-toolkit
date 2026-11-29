export type {
  CompetitiveConstants,
  CompetitiveSnapshot,
  GameDataIndex,
  GameDataSnapshot,
  ItemAliases,
  ItemAliasSource,
  ItemCategory,
  ItemDefinition,
  ItemsSnapshot,
  MapCalibration,
  MapDefinition,
  MapLayer,
  MapMode,
  MapsSnapshot,
  Point2D,
  ProvenanceSource,
  RadarAssetInfo,
  SnapshotManifest,
  SnapshotRegistry,
  SnapshotRevisionSummary,
  SourceTier,
  TeamSide,
  VerticalSection,
} from './types.js';

export { GAME_DATA_INDEX, GAME_DATA_SNAPSHOTS } from './generated-data.js';

export {
  SnapshotConflictError,
  getLatestSnapshot,
  getSnapshotIndex,
  resolveSnapshot,
  type ResolveSnapshotContext,
  type ResolveSnapshotResult,
} from './resolve.js';

export {
  classifyMapLayer,
  getMap,
  getMapPools,
  isMapRadarCompatible,
  normalizedToReferencePixel,
  resolveMapId,
  worldToNormalized,
} from './maps.js';

export { getItem, resolveItemId } from './items.js';

export { getCompetitiveRules, getLossBonus } from './competitive.js';
