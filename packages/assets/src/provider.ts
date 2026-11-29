import type { MapDefinition } from '@cs2-toolkit/game-data';
import { SharedImageLoader } from './image-loader.js';
import { COMPETITIVE_ASSETS_MANIFEST } from './manifest.js';
import {
  RADAR_CORE_ICON_IDS,
  type AssetsManifest,
  type AssetsManifestIconEntry,
  type AssetsManifestRadarEntry,
  type CreateAssetProviderOptions,
  type LoadAssetProviderOptions,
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

const assetProviderCache = new Map<string, Promise<RadarAssetProvider>>();

function normalizeBaseUrl(baseUrl: string): string {
  if (typeof baseUrl !== 'string') {
    throw new TypeError('loadAssetProvider: options.baseUrl must be a string.');
  }
  return baseUrl.trim().replace(/\/+$/, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateAssetsManifest(raw: unknown): AssetsManifest {
  if (!isRecord(raw)) {
    throw new Error('Invalid assets manifest: expected a JSON object.');
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(
      `Invalid assets manifest: unsupported schemaVersion "${String(raw.schemaVersion)}".`,
    );
  }
  if (raw.profile !== 'competitive' && raw.profile !== 'radar') {
    throw new Error(`Invalid assets manifest: unsupported profile "${String(raw.profile)}".`);
  }
  if (typeof raw.buildId !== 'string' || raw.buildId.length === 0 || raw.buildId === 'latest') {
    throw new Error(`Invalid assets manifest: invalid buildId "${String(raw.buildId)}".`);
  }
  if (raw.sourceTier !== 'valve-extracted') {
    throw new Error(`Invalid assets manifest: unsupported sourceTier "${String(raw.sourceTier)}".`);
  }
  if (typeof raw.rightsHolder !== 'string' || raw.rightsHolder.length === 0) {
    throw new Error('Invalid assets manifest: missing rightsHolder.');
  }
  if (raw.coveredByToolkitCodeLicense !== false) {
    throw new Error('Invalid assets manifest: coveredByToolkitCodeLicense must be false.');
  }
  if (!Array.isArray(raw.maps) || !Array.isArray(raw.icons)) {
    throw new Error('Invalid assets manifest: maps and icons must be arrays.');
  }

  for (const entry of raw.maps) {
    if (
      !isRecord(entry) ||
      entry.kind !== 'radar' ||
      typeof entry.role !== 'string' ||
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      (entry.floor !== 'default' && entry.floor !== 'lower') ||
      typeof entry.filePath !== 'string' ||
      entry.filePath.length === 0 ||
      typeof entry.width !== 'number' ||
      !Number.isFinite(entry.width) ||
      entry.width <= 0 ||
      typeof entry.height !== 'number' ||
      !Number.isFinite(entry.height) ||
      entry.height <= 0 ||
      entry.geometricTransform !== 'none' ||
      (entry.calibrationSha256 !== null && typeof entry.calibrationSha256 !== 'string') ||
      typeof entry.outputSha256 !== 'string' ||
      !isRecord(entry.source) ||
      typeof entry.source.sha256 !== 'string'
    ) {
      throw new Error('Invalid assets manifest: malformed radar map entry.');
    }
  }

  for (const entry of raw.icons) {
    if (
      !isRecord(entry) ||
      entry.kind !== 'icons' ||
      typeof entry.id !== 'string' ||
      entry.id.length === 0 ||
      typeof entry.filePath !== 'string' ||
      entry.filePath.length === 0 ||
      typeof entry.outputSha256 !== 'string'
    ) {
      throw new Error('Invalid assets manifest: malformed icon entry.');
    }
  }

  return raw as unknown as AssetsManifest;
}

/**
 * 请求并校验 `<baseUrl>/manifest.json`，按规范化 `baseUrl` 做 in-flight Promise 并发去重，
 * 创建并返回 `RadarAssetProvider`。请求或校验失败时会立即清除缓存，允许后续重试。
 */
export function loadAssetProvider(options: LoadAssetProviderOptions): Promise<RadarAssetProvider> {
  let normalizedBaseUrl: string;
  try {
    normalizedBaseUrl = normalizeBaseUrl(options?.baseUrl);
  } catch (error) {
    return Promise.reject(error);
  }

  const cached = assetProviderCache.get(normalizedBaseUrl);
  if (cached) {
    return cached;
  }

  const { baseUrl: _baseUrl, fetch: customFetch, ...providerOptions } = options;
  const fetchFn = customFetch ?? globalThis.fetch;
  const manifestUrl = normalizedBaseUrl ? `${normalizedBaseUrl}/manifest.json` : '/manifest.json';

  const pending = (async () => {
    if (typeof fetchFn !== 'function') {
      throw new Error('loadAssetProvider: fetch implementation is unavailable.');
    }
    const response = await fetchFn(manifestUrl);
    if (!response.ok) {
      throw new Error(
        `Failed to load assets manifest from "${manifestUrl}": HTTP ${response.status}`,
      );
    }
    const raw: unknown = await response.json();
    const manifest = validateAssetsManifest(raw);
    return createAssetProvider({
      ...providerOptions,
      baseUrl: normalizedBaseUrl,
      manifest,
    });
  })().catch((error) => {
    if (assetProviderCache.get(normalizedBaseUrl) === pending) {
      assetProviderCache.delete(normalizedBaseUrl);
    }
    throw error;
  });

  assetProviderCache.set(normalizedBaseUrl, pending);
  return pending;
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
