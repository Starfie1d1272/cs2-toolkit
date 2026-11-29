export type RadarAssetFloor = 'default' | 'lower';

export const RADAR_CORE_ICON_IDS = [
  'weapon_smokegrenade',
  'weapon_flashbang',
  'weapon_hegrenade',
  'weapon_decoy',
  'weapon_molotov',
  'weapon_incgrenade',
  'weapon_c4',
] as const;

export type RadarCoreIconId = (typeof RADAR_CORE_ICON_IDS)[number];

export interface RadarMapAssetDescriptor {
  readonly mapId: string;
  readonly floor: RadarAssetFloor;
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly origin: 'official' | 'custom';
  readonly vtexSha256: string | null;
  readonly outputSha256: string | null;
  /** 官方已验证校准哈希，或 custom 底图显式声明绑定的 game-data calibrationSha256 */
  readonly calibrationSha256: string | null;
  /** 可选几何变形声明；官方校准底图必须为 'none' */
  readonly geometricTransform?: 'none' | string;
}

export interface RadarIconAssetDescriptor {
  readonly itemId: string;
  readonly url: string;
  readonly origin: 'official' | 'custom';
  readonly outputSha256: string | null;
}

export type RadarImageSource = HTMLImageElement | ImageBitmap;

/**
 * 最小 3 方法结构契约；每个实例严格绑定单一明确 manifest/build 快照，禁止隐式回退 latest。
 *
 * 注意：`loadImage` 返回的图像资源归属 Provider 实例共享缓存，Renderer 只借用绘制，绝不可销毁。
 */
export interface RadarAssetProvider {
  readonly buildId?: string;
  getMapAsset(mapId: string, floor: RadarAssetFloor): RadarMapAssetDescriptor | null;
  getItemIconAsset(itemId: string): RadarIconAssetDescriptor | null;
  loadImage(url: string, signal?: AbortSignal): Promise<RadarImageSource>;
}

export interface AssetsManifestSource {
  readonly vpkPath: string;
  readonly path: string;
  readonly sha256: string;
}

export interface AssetsManifestRadarEntry {
  readonly buildId: string;
  readonly kind: 'radar';
  readonly id: string;
  readonly role: 'main';
  readonly floor: RadarAssetFloor;
  readonly width: number;
  readonly height: number;
  readonly source: AssetsManifestSource;
  readonly filePath: string;
  readonly outputSha256: string;
  readonly geometricTransform: 'none';
  readonly calibrationSha256: string | null;
}

export interface AssetsManifestIconEntry {
  readonly buildId: string;
  readonly kind: 'icons';
  readonly id: string;
  readonly source: AssetsManifestSource;
  readonly filePath: string;
  readonly outputSha256: string;
}

export interface AssetsManifest {
  readonly schemaVersion: 1;
  readonly profile: 'competitive' | 'radar';
  readonly buildId: string;
  readonly sourceTier: 'valve-extracted';
  readonly rightsHolder: 'Valve Corporation and applicable licensors';
  readonly coveredByToolkitCodeLicense: false;
  readonly maps: readonly AssetsManifestRadarEntry[];
  readonly icons: readonly AssetsManifestIconEntry[];
}

export type MapAssetCompatibilityStatus =
  'strict-match' | 'semantic-match' | 'custom-declared' | 'mismatch' | 'incomplete';

export interface VerifiedMapAssets {
  readonly mapId: string;
  readonly calibrationSha256: string;
  readonly requiredFloors: readonly RadarAssetFloor[];
  readonly floors: Readonly<Partial<Record<RadarAssetFloor, RadarMapAssetDescriptor>>>;
}

export interface MapAssetCompatibilityResult {
  readonly status: MapAssetCompatibilityStatus;
  readonly compatible: boolean;
  readonly verifiedAssets: VerifiedMapAssets | null;
  readonly reason?: string;
}

export type MapAssetsRecord = {
  readonly default?: RadarMapAssetDescriptor | null;
  readonly lower?: RadarMapAssetDescriptor | null;
};

export type MapAssetsInput = RadarAssetProvider | MapAssetsRecord;

export type ImageLoadFunction = (url: string, signal?: AbortSignal) => Promise<RadarImageSource>;

export interface MapAssetOverride {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly origin: 'official' | 'custom';
  readonly vtexSha256?: string | null;
  readonly outputSha256?: string | null;
  readonly calibrationSha256: string | null;
  readonly geometricTransform?: 'none' | string;
}

export interface IconAssetOverride {
  readonly url: string;
  readonly origin: 'official' | 'custom';
  readonly outputSha256?: string | null;
}

export interface CreateAssetProviderOptions {
  /** Base URL for packaged or synced asset files (e.g. '/assets/cs2'). Defaults to package-relative URL. */
  readonly baseUrl?: string;
  /** Explicit manifest snapshot; defaults to the bundled build snapshot (never 'latest'). */
  readonly manifest?: AssetsManifest;
  /** Optional custom or overridden map layers keyed by `${mapId}:${floor}` or nested by mapId/floor. */
  readonly mapOverrides?: Readonly<
    Record<string, Partial<Record<RadarAssetFloor, MapAssetOverride>>>
  >;
  /** Optional custom or overridden item icons keyed by itemId. */
  readonly iconOverrides?: Readonly<Record<string, IconAssetOverride>>;
  /** Maximum entries in the shared image LRU cache (default: 64). */
  readonly maxImageCacheSize?: number;
  /** Request timeout in milliseconds for image loads (default: 15000). */
  readonly imageTimeoutMs?: number;
  /** Custom image loader implementation (defaults to browser HTMLImageElement loader). */
  readonly imageLoader?: ImageLoadFunction;
}

export interface LoadAssetProviderOptions extends Omit<
  CreateAssetProviderOptions,
  'baseUrl' | 'manifest'
> {
  /** Base URL for synced asset files (e.g. '/assets/cs2'). */
  readonly baseUrl: string;
  /** Optional custom fetch implementation (defaults to globalThis.fetch). */
  readonly fetch?: typeof fetch;
}

export interface PreloadMapAssetsOptions {
  /** Explicit floors to preload; defaults to all floors required by `gameDataMap`. */
  readonly floors?: readonly RadarAssetFloor[];
  /** Item icon IDs to preload alongside the map; defaults to `RADAR_CORE_ICON_IDS`. */
  readonly iconIds?: readonly string[];
  /** Optional AbortSignal for cancelling this caller's wait without aborting shared downloads. */
  readonly signal?: AbortSignal;
}

export interface PreloadMapAssetsResult {
  readonly loadedUrls: readonly string[];
  readonly failed: readonly { readonly url: string; readonly error: unknown }[];
}
