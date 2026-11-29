import type { MapDefinition } from '@cs2-toolkit/game-data';
import { SharedImageLoader } from './image-loader.js';
import { COMPETITIVE_ASSETS_MANIFEST } from './manifest.js';
import {
  RADAR_CORE_ICON_IDS,
  type AssetsManifest,
  type AssetsManifestIconEntry,
  type AssetsManifestRadarEntry,
  type CreateAssetProviderOptions,
  type PreloadMapAssetsOptions,
  type PreloadMapAssetsResult,
  type RadarAssetFloor,
  type RadarAssetProvider,
  type RadarIconAssetDescriptor,
  type RadarMapAssetDescriptor,
} from './types.js';

function resolveAssetUrl(filePath: string, baseUrl: string | undefined): string {
  const cleanFilePath = filePath.replace(/^\/+/, '');
  if (baseUrl !== undefined) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    return cleanBase ? `${cleanBase}/${cleanFilePath}` : `/${cleanFilePath}`;
  }
  return new URL(`../files/${cleanFilePath}`, import.meta.url).href;
}

/**
 * 创建绑定单一明确 manifest/build 快照的资产提供者。
 * 严格过滤 `role === 'main'` 雷达底图，禁止隐式回退 `latest`。
 */
export function createAssetProvider(options: CreateAssetProviderOptions = {}): RadarAssetProvider {
  const manifest: AssetsManifest = options.manifest ?? COMPETITIVE_ASSETS_MANIFEST;
  if (!manifest.buildId || manifest.buildId === 'latest') {
    throw new Error(
      `AssetProvider must bind to an explicit buildId snapshot, got "${String(manifest.buildId)}".`,
    );
  }
  if (manifest.coveredByToolkitCodeLicense !== false) {
    throw new Error('Assets manifest must explicitly declare coveredByToolkitCodeLicense: false.');
  }

  const mapIndex = new Map<string, AssetsManifestRadarEntry>();
  for (const entry of manifest.maps) {
    if (entry.kind !== 'radar' || entry.role !== 'main') {
      continue;
    }
    mapIndex.set(`${entry.id}:${entry.floor}`, entry);
  }

  const iconIndex = new Map<string, AssetsManifestIconEntry>();
  for (const entry of manifest.icons) {
    if (entry.kind !== 'icons') {
      continue;
    }
    iconIndex.set(entry.id, entry);
  }

  const imageLoader = new SharedImageLoader({
    maxCacheSize: options.maxImageCacheSize,
    timeoutMs: options.imageTimeoutMs,
    imageLoader: options.imageLoader,
  });

  const baseUrl = options.baseUrl;
  const mapOverrides = options.mapOverrides;
  const iconOverrides = options.iconOverrides;

  return {
    buildId: manifest.buildId,

    getMapAsset(mapId: string, floor: RadarAssetFloor): RadarMapAssetDescriptor | null {
      const override = mapOverrides?.[mapId]?.[floor];
      if (override) {
        return {
          mapId,
          floor,
          url: override.url,
          width: override.width,
          height: override.height,
          origin: override.origin,
          vtexSha256: override.vtexSha256 ?? null,
          outputSha256: override.outputSha256 ?? null,
          calibrationSha256: override.calibrationSha256,
          geometricTransform: override.geometricTransform,
        };
      }

      const entry = mapIndex.get(`${mapId}:${floor}`);
      if (!entry) {
        return null;
      }

      return {
        mapId: entry.id,
        floor: entry.floor,
        url: resolveAssetUrl(entry.filePath, baseUrl),
        width: entry.width,
        height: entry.height,
        origin: 'official',
        vtexSha256: entry.source.sha256,
        outputSha256: entry.outputSha256,
        calibrationSha256: entry.calibrationSha256,
        geometricTransform: entry.geometricTransform,
      };
    },

    getItemIconAsset(itemId: string): RadarIconAssetDescriptor | null {
      const override = iconOverrides?.[itemId];
      if (override) {
        return {
          itemId,
          url: override.url,
          origin: override.origin,
          outputSha256: override.outputSha256 ?? null,
        };
      }

      const entry = iconIndex.get(itemId);
      if (!entry) {
        return null;
      }

      return {
        itemId: entry.id,
        url: resolveAssetUrl(entry.filePath, baseUrl),
        origin: 'official',
        outputSha256: entry.outputSha256,
      };
    },

    loadImage(url: string, signal?: AbortSignal) {
      return imageLoader.load(url, signal);
    },
  };
}

/**
 * 独立辅助函数：预加载指定地图必需楼层底图与核心雷达图标。
 * 不挂载在最小 `RadarAssetProvider` 接口上。
 */
export async function preloadMapAssets(
  provider: RadarAssetProvider,
  gameDataMap: MapDefinition,
  options: PreloadMapAssetsOptions = {},
): Promise<PreloadMapAssetsResult> {
  if (typeof provider.loadImage !== 'function') {
    throw new Error('preloadMapAssets requires a provider with loadImage(url, signal) support.');
  }

  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new Error('Preload aborted.');
  }

  const floors: readonly RadarAssetFloor[] =
    options.floors ??
    (gameDataMap.calibration.splitZ !== null ? ['default', 'lower'] : ['default']);
  const iconIds = options.iconIds ?? RADAR_CORE_ICON_IDS;

  const urls = new Set<string>();
  for (const floor of floors) {
    const mapAsset = provider.getMapAsset(gameDataMap.id, floor);
    if (!mapAsset) {
      throw new Error(
        `preloadMapAssets: missing required map asset for "${gameDataMap.id}" floor "${floor}".`,
      );
    }
    urls.add(mapAsset.url);
  }
  for (const itemId of iconIds) {
    const iconAsset = provider.getItemIconAsset(itemId);
    if (iconAsset) {
      urls.add(iconAsset.url);
    }
  }

  const urlList = [...urls];
  const loadFn = provider.loadImage.bind(provider);
  const settled = await Promise.allSettled(urlList.map((url) => loadFn(url, options.signal)));

  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new Error('Preload aborted.');
  }

  const loadedUrls: string[] = [];
  const failed: { url: string; error: unknown }[] = [];

  for (let i = 0; i < urlList.length; i++) {
    const url = urlList[i]!;
    const result = settled[i]!;
    if (result.status === 'fulfilled') {
      loadedUrls.push(url);
    } else {
      failed.push({ url, error: result.reason });
    }
  }

  return { loadedUrls, failed };
}
