export type SourceTier = 'valve-extracted' | 'verified-mechanic' | 'community-maintained';

export interface ProvenanceSource {
  tier: SourceTier;
  description: string;
  path?: string;
  vpkPath?: string;
  sha256?: string;
  url?: string;
}

export interface SnapshotRevisionSummary {
  revision: string;
  gameBuilds: string[];
  patchVersions: string[];
  clientVersions: string[];
  effectiveFrom: string | null;
  contentSha256: string;
}

export interface GameDataIndex {
  schemaVersion: 1;
  latestRevision: string;
  revisions: SnapshotRevisionSummary[];
  buildMap: Record<string, string>;
}

export interface SnapshotManifest {
  schemaVersion: 1;
  revision: string;
  gameBuilds: string[];
  patchVersions: string[];
  clientVersions: string[];
  effectiveFrom: string | null;
  provenance: {
    extractedOn: string;
    platform: string;
    appid: number;
    gameTracking: {
      repository: string;
      commit: string;
      url: string;
    };
    sources: Record<string, ProvenanceSource>;
  };
  contentSha256: string;
}

export type MapMode = 'defusal' | 'hostage' | 'arms-race' | 'rush';

export interface VerticalSection {
  altitudeMin: number;
  altitudeMax: number;
}

export interface MapCalibration {
  posX: number;
  posY: number;
  scale: number;
  referenceSize: number;
  splitZ: number | null;
  verticalSections: {
    default: VerticalSection;
    lower?: VerticalSection;
  } | null;
  calibrationSha256: string;
}

export interface RadarAssetInfo {
  width: number;
  height: number;
  pngSha256: string;
  vtexSha256: string | null;
}

export interface MapDefinition {
  id: string;
  name: string;
  aliases: string[];
  mode: MapMode;
  core: boolean;
  calibration: MapCalibration;
  radarAssets: {
    default: RadarAssetInfo | null;
    lower: RadarAssetInfo | null;
  } | null;
  compatibilitySha256: string;
  sourceRef: string;
  fieldSources?: Record<string, string>;
}

export interface MapsSnapshot {
  schemaVersion: 1;
  pools: {
    localActiveDuty: {
      sourceRef: string;
      keyPath: string;
      maps: string[];
    };
    premierSeasonFive: {
      sourceRef: string;
      status: string;
      asOf: string;
      maps: string[];
    };
    coreMaps: string[];
  };
  maps: Record<string, MapDefinition>;
}

export type ItemCategory =
  | 'pistol'
  | 'smg'
  | 'shotgun'
  | 'machinegun'
  | 'rifle'
  | 'sniper_rifle'
  | 'grenade'
  | 'equipment'
  | 'knife'
  | 'taser'
  | 'c4'
  | 'stackable';

export type TeamSide = 'CT' | 'T';

export interface ItemAliases {
  gsi: string[];
  demo: string[];
  short: string[];
}

export interface ItemDefinition {
  id: string;
  itemDefinitionId: number | null;
  category: ItemCategory;
  rawWeaponType: string | null;
  gearSlot: string | null;
  buyable: boolean;
  price: number | null;
  killAward: number | null;
  teams: TeamSide[];
  carryLimit: number | null;
  mutuallyExclusiveWith: string[];
  aliases: ItemAliases;
  sourceRef: string;
  fieldSources?: Record<string, string>;
}

export interface ItemsSnapshot {
  schemaVersion: 1;
  items: Record<string, ItemDefinition>;
}

export interface CompetitiveConstants {
  startMoney: number;
  maxMoney: number;
  afterRoundMoney: number;
  teamEliminationBombMap: number;
  teamWinByTimeRunningOutBomb: number;
  teamWinByDefusingBomb: number;
  teamTerroristWinBomb: number;
  teamLoserBonusBase: number;
  teamLoserBonusConsecutive: number;
  startingLosses: number;
  lossBonusTable: number[];
  maxLossBonusLevel: number;
  teamPlantedBombButDefused: number;
  playerBombPlanted: number;
  playerBombDefused: number;
  playerKilledTeammate: number;
  teamBonusShorthanded: number;
  teamPerDeadEnemy: number;
  grenadeLimitTotal: number;
  grenadeLimitFlashbang: number;
  grenadeLimitDefault: number;
  helmetUpgradeCostWithFullArmor: number;
}

export interface CompetitiveSnapshot {
  schemaVersion: 1;
  mode: 'competitive';
  scope: string;
  sourceRef: string;
  fieldSources?: Record<string, string>;
  constants: CompetitiveConstants;
}

export interface GameDataSnapshot {
  manifest: SnapshotManifest;
  maps: MapsSnapshot;
  items: ItemsSnapshot;
  competitive: CompetitiveSnapshot;
}

export interface SnapshotRegistry {
  index: GameDataIndex;
  snapshots: Readonly<Record<string, GameDataSnapshot>>;
}

export interface Point2D {
  x: number;
  y: number;
}

export type MapLayer = 'default' | 'lower' | 'single' | 'unknown';

export type ItemAliasSource = 'auto' | 'valve' | 'gsi' | 'demo' | 'itemDefinitionId' | 'short';
