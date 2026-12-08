export type SourceTier = 'valve-extracted' | 'verified-mechanic' | 'community-maintained';

export interface ProvenanceSource {
  readonly tier: SourceTier;
  readonly description: string;
  readonly path?: string;
  readonly vpkPath?: string;
  readonly sha256?: string;
  readonly url?: string;
}

export interface SnapshotRevisionSummary {
  readonly revision: string;
  readonly gameBuilds: readonly string[];
  readonly patchVersions: readonly string[];
  readonly clientVersions: readonly string[];
  readonly effectiveFrom: string | null;
  readonly contentSha256: string;
}

export interface GameDataIndex {
  readonly schemaVersion: 1;
  readonly latestRevision: string;
  readonly revisions: readonly SnapshotRevisionSummary[];
  readonly buildMap: Readonly<Record<string, string>>;
}

export interface SnapshotManifest {
  readonly schemaVersion: 1;
  readonly revision: string;
  readonly gameBuilds: readonly string[];
  readonly patchVersions: readonly string[];
  readonly clientVersions: readonly string[];
  readonly effectiveFrom: string | null;
  readonly provenance: {
    readonly extractedOn: string;
    readonly platform: string;
    readonly appid: number;
    readonly gameTracking: {
      readonly repository: string;
      readonly commit: string;
      readonly url: string;
    };
    readonly sources: Readonly<Record<string, ProvenanceSource>>;
  };
  readonly contentSha256: string;
}

export type MapMode = 'defusal' | 'hostage' | 'arms-race' | 'rush';

export interface VerticalSection {
  readonly altitudeMin: number;
  readonly altitudeMax: number;
}

export interface MapCalibration {
  readonly posX: number;
  readonly posY: number;
  readonly scale: number;
  readonly referenceSize: number;
  readonly splitZ: number | null;
  readonly verticalSections: {
    readonly default: VerticalSection;
    readonly lower?: VerticalSection;
  } | null;
  readonly calibrationSha256: string;
}

export interface RadarAssetInfo {
  readonly width: number;
  readonly height: number;
  readonly pngSha256: string;
  readonly vtexSha256: string | null;
}

export interface MapDefinition {
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly mode: MapMode;
  readonly calibration: MapCalibration;
  readonly radarAssets: {
    readonly default: RadarAssetInfo | null;
    readonly lower: RadarAssetInfo | null;
  } | null;
  readonly compatibilitySha256: string | null;
  readonly sourceRef: string;
  readonly fieldSources?: Readonly<Record<string, string>>;
}

export interface MapPools {
  readonly localActiveDuty: {
    readonly sourceRef: string;
    readonly keyPath: string;
    readonly maps: readonly string[];
  };
  readonly premier: {
    readonly season: number;
    readonly sourceRef: string;
    readonly status: string;
    readonly asOf: string;
    readonly maps: readonly string[];
  };
}

export interface MapsSnapshot {
  readonly schemaVersion: 1;
  readonly pools: MapPools;
  readonly maps: Readonly<Record<string, MapDefinition>>;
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
  readonly gsi: readonly string[];
  readonly demo: readonly string[];
  readonly short: readonly string[];
}

export interface ItemDefinition {
  readonly id: string;
  readonly itemDefinitionId: number | null;
  readonly category: ItemCategory;
  readonly rawWeaponType: string | null;
  readonly gearSlot: string | null;
  readonly buyable: boolean;
  readonly price: number | null;
  readonly killAward: number | null;
  readonly buyTeams: readonly TeamSide[];
  readonly carryLimit: number | null;
  readonly mutuallyExclusiveWith: readonly string[];
  readonly aliases: ItemAliases;
  readonly sourceRef: string;
  readonly fieldSources?: Readonly<Record<string, string>>;
}

export interface ItemsSnapshot {
  readonly schemaVersion: 1;
  readonly items: Readonly<Record<string, ItemDefinition>>;
}

export interface CompetitiveConstants {
  readonly startMoney: number;
  readonly maxMoney: number;
  readonly afterRoundMoney: number;
  readonly teamEliminationBombMap: number;
  readonly teamWinByTimeRunningOutBomb: number;
  readonly teamWinByDefusingBomb: number;
  readonly teamTerroristWinBomb: number;
  readonly startingLosses: number;
  readonly lossBonusTable: readonly number[];
  readonly teamPlantedBombButDefused: number;
  readonly playerBombPlanted: number;
  readonly playerBombDefused: number;
  readonly playerKilledTeammate: number;
  readonly teamBonusShorthanded: number;
  readonly teamPerDeadEnemy: number;
  readonly grenadeLimitTotal: number;
  readonly grenadeLimitFlashbang: number;
  readonly grenadeLimitDefault: number;
}

export interface CompetitiveSnapshot {
  readonly schemaVersion: 1;
  readonly mode: 'competitive';
  readonly scope: string;
  readonly sourceRef: string;
  readonly fieldSources?: Readonly<Record<string, string>>;
  readonly constants: CompetitiveConstants;
}

export interface GameDataSnapshot {
  readonly manifest: SnapshotManifest;
  readonly maps: MapsSnapshot;
  readonly items: ItemsSnapshot;
  readonly competitive: CompetitiveSnapshot;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export type MapLayer = 'default' | 'lower' | 'single' | 'unknown';

export type ItemAliasSource = 'auto' | 'valve' | 'gsi' | 'demo' | 'itemDefinitionId' | 'short';

export type ItemDisplayLocale = 'en' | 'zh-CN';
