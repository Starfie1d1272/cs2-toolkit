import type { RadarMapInfo } from './types.js';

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
  readonly geometricTransform?: 'none' | string;
}

export interface RadarIconAssetDescriptor {
  readonly itemId: string;
  readonly url: string;
  readonly origin: 'official' | 'custom';
  readonly outputSha256: string | null;
}

export type RadarImageSource = HTMLImageElement | ImageBitmap;

export interface RadarAssetProvider {
  getItemIconAsset(itemId: string): RadarIconAssetDescriptor | null;
  loadImage(url: string, signal?: AbortSignal): Promise<RadarImageSource>;
}

/**
 * Verified map asset binding structurally compatible with
 * @cs2-toolkit/assets checkMapAssetCompatibility().verifiedAssets.
 */
export interface RadarVerifiedMapAssets {
  readonly mapId: string;
  readonly calibrationSha256: string;
  readonly requiredFloors: readonly RadarAssetFloor[];
  readonly floors: Readonly<Partial<Record<RadarAssetFloor, RadarMapAssetDescriptor>>>;
}

export interface UrlRadarAssetBindingOptions {
  readonly mapInfo: RadarMapInfo;
  readonly defaultUrl: string;
  readonly lowerUrl?: string | null;
  /**
   * Controls Image.crossOrigin for WebGL texture uploads.
   * Defaults to 'anonymous'; pass null to omit crossOrigin.
   */
  readonly crossOrigin?: HTMLImageElement['crossOrigin'] | null;
}

export interface UrlRadarAssetBinding {
  readonly mapInfo: RadarMapInfo;
  readonly provider: RadarAssetProvider;
  readonly verifiedAssets: RadarVerifiedMapAssets;
}

/**
 * Create a self-contained custom-URL radar asset binding with AbortSignal support.
 * When a dual-floor map omits lowerUrl, converges mapInfo.requiredFloors to ['default']
 * and mapInfo.layers to ['single'] so asset binding, sampler, WebGL, and SVG overlays
 * share a single consistent effective floor contract.
 */
export function createUrlRadarAssetBinding(
  options: UrlRadarAssetBindingOptions,
): UrlRadarAssetBinding {
  const { mapInfo, defaultUrl, lowerUrl } = options;
  const crossOrigin = options.crossOrigin === undefined ? 'anonymous' : options.crossOrigin;
  const { mapId, calibration, calibrationSha256 } = mapInfo;

  const hasLower = mapInfo.requiredFloors.includes('lower') && Boolean(lowerUrl);
  const effectiveMapInfo: RadarMapInfo = hasLower
    ? mapInfo
    : {
        ...mapInfo,
        requiredFloors: ['default'],
        layers: ['single'],
      };

  const descriptor = (floor: RadarAssetFloor, url: string): RadarMapAssetDescriptor => ({
    mapId,
    floor,
    url,
    width: calibration.referenceSize,
    height: calibration.referenceSize,
    origin: 'custom',
    vtexSha256: null,
    outputSha256: null,
    calibrationSha256,
  });

  const floors: RadarVerifiedMapAssets['floors'] = {
    default: descriptor('default', defaultUrl),
    ...(hasLower && lowerUrl ? { lower: descriptor('lower', lowerUrl) } : {}),
  };

  const provider: RadarAssetProvider = {
    getItemIconAsset: () => null,
    loadImage(url, signal) {
      return new Promise<HTMLImageElement>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const image = new Image();
        if (crossOrigin !== null) {
          image.crossOrigin = crossOrigin;
        }
        const cleanup = () => {
          image.onload = null;
          image.onerror = null;
          signal?.removeEventListener('abort', abort);
        };
        const abort = () => {
          cleanup();
          image.removeAttribute('src');
          reject(signal?.reason);
        };
        image.onload = () => {
          cleanup();
          resolve(image);
        };
        image.onerror = () => {
          cleanup();
          reject(new Error(`Unable to load radar image: ${url}`));
        };
        signal?.addEventListener('abort', abort, { once: true });
        image.src = url;
      });
    },
  };

  return {
    mapInfo: effectiveMapInfo,
    provider,
    verifiedAssets: {
      mapId,
      calibrationSha256,
      requiredFloors: effectiveMapInfo.requiredFloors,
      floors,
    },
  };
}
