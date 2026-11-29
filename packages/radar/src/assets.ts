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
  readonly calibrationSha256: string | null;
}

export interface RadarIconAssetDescriptor {
  readonly itemId: string;
  readonly url: string;
  readonly origin: 'official' | 'custom';
  readonly outputSha256: string | null;
}

export type RadarImageSource = HTMLImageElement | ImageBitmap;

export interface RadarAssetProvider {
  readonly buildId?: string;
  getMapAsset(mapId: string, floor: RadarAssetFloor): RadarMapAssetDescriptor | null;
  getItemIconAsset(itemId: string): RadarIconAssetDescriptor | null;
  loadImage?(url: string, signal?: AbortSignal): Promise<RadarImageSource>;
}
