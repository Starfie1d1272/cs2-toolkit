import type { MapDefinition, RadarAssetInfo } from '@cs2-toolkit/game-data';
import type {
  MapAssetCompatibilityResult,
  MapAssetsInput,
  MapAssetsRecord,
  RadarAssetFloor,
  RadarAssetProvider,
  RadarMapAssetDescriptor,
} from './types.js';

const SHA256_RE = /^[a-f0-9]{64}$/;

function isValidSha256(value: unknown): value is string {
  return typeof value === 'string' && SHA256_RE.test(value);
}

function isProvider(input: MapAssetsInput): input is RadarAssetProvider {
  return typeof (input as RadarAssetProvider).getMapAsset === 'function';
}

function resolveFloorAsset(
  input: MapAssetsInput,
  mapId: string,
  floor: RadarAssetFloor,
): RadarMapAssetDescriptor | null {
  if (isProvider(input)) {
    return input.getMapAsset(mapId, floor);
  }
  const record = input as MapAssetsRecord;
  return record[floor] ?? null;
}

/**
 * 语义兼容校验：保留 `@cs2-toolkit/game-data` 原有 `isMapRadarCompatible()` 不改动，
 * 在此提供 5 态语义兼容判定：
 * - `strict-match`：官方同源且完整元数据 + PNG 字节哈希完全一致
 * - `semantic-match`：官方同源（calibrationSha256 + 全部必需楼层 vtexSha256 + 1024x1024 + geometricTransform === 'none' + 非空 outputSha256），仅 PNG 编码字节不同
 * - `custom-declared`：显式声明 `origin: 'custom'` 且绑定匹配的 `calibrationSha256` 与 1024x1024 尺寸
 * - `incomplete`：缺少必需楼层，或官方素材缺少 vtexSha256 / outputSha256 / calibrationSha256 / 有效宽高 / geometricTransform 依据
 * - `mismatch`：校准哈希、源纹理 `vtexSha256`、尺寸、mapId/floor 或几何变形声明不匹配
 */
export function checkMapAssetCompatibility(
  gameDataMap: MapDefinition,
  providerOrAssets: MapAssetsInput,
): MapAssetCompatibilityResult {
  if (!gameDataMap.radarAssets) {
    return {
      status: 'incomplete',
      compatible: false,
      reason: `Map "${gameDataMap.id}" has no radarAssets metadata in game-data.`,
    };
  }

  const requiredFloors: RadarAssetFloor[] =
    gameDataMap.calibration.splitZ !== null ? ['default', 'lower'] : ['default'];

  const resolved: Array<{
    floor: RadarAssetFloor;
    expected: RadarAssetInfo;
    actual: RadarMapAssetDescriptor;
  }> = [];

  for (const floor of requiredFloors) {
    const expected = gameDataMap.radarAssets[floor];
    if (!expected) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Map "${gameDataMap.id}" is missing game-data radarAssets.${floor} metadata.`,
      };
    }

    const actual = resolveFloorAsset(providerOrAssets, gameDataMap.id, floor);
    if (!actual) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing required radar asset for "${gameDataMap.id}" floor "${floor}".`,
      };
    }

    resolved.push({ floor, expected, actual });
  }

  let hasCustom = false;
  let hasOutputByteDifference = false;

  for (const { floor, expected, actual } of resolved) {
    if (actual.mapId !== gameDataMap.id || actual.floor !== floor) {
      return {
        status: 'mismatch',
        compatible: false,
        reason: `Asset identity mismatch: expected ${gameDataMap.id}/${floor}, got ${actual.mapId}/${actual.floor}.`,
      };
    }

    if (
      !Number.isFinite(actual.width) ||
      !Number.isFinite(actual.height) ||
      actual.width <= 0 ||
      actual.height <= 0
    ) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing valid dimensions on ${gameDataMap.id}/${floor}.`,
      };
    }

    if (
      actual.width !== 1024 ||
      actual.height !== 1024 ||
      actual.width !== expected.width ||
      actual.height !== expected.height
    ) {
      return {
        status: 'mismatch',
        compatible: false,
        reason: `Dimension mismatch on ${gameDataMap.id}/${floor}: expected ${expected.width}x${expected.height} (1024x1024), got ${actual.width}x${actual.height}.`,
      };
    }

    if (!isValidSha256(actual.calibrationSha256)) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing or invalid calibrationSha256 on ${gameDataMap.id}/${floor}.`,
      };
    }

    if (actual.calibrationSha256 !== gameDataMap.calibration.calibrationSha256) {
      return {
        status: 'mismatch',
        compatible: false,
        reason: `calibrationSha256 mismatch on ${gameDataMap.id}/${floor}.`,
      };
    }

    if (actual.origin === 'custom') {
      if (actual.geometricTransform !== undefined && actual.geometricTransform !== 'none') {
        return {
          status: 'mismatch',
          compatible: false,
          reason: `Unsupported geometricTransform "${actual.geometricTransform}" on custom asset ${gameDataMap.id}/${floor}.`,
        };
      }
      hasCustom = true;
      continue;
    }

    // Official asset: must have complete provenance and geometricTransform === 'none'
    if (actual.geometricTransform === undefined) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing geometricTransform declaration on official asset ${gameDataMap.id}/${floor}.`,
      };
    }

    if (actual.geometricTransform !== 'none') {
      return {
        status: 'mismatch',
        compatible: false,
        reason: `Unsupported geometricTransform "${actual.geometricTransform}" on official asset ${gameDataMap.id}/${floor}.`,
      };
    }

    if (!isValidSha256(expected.vtexSha256) || !isValidSha256(actual.vtexSha256)) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing or invalid vtexSha256 on official asset ${gameDataMap.id}/${floor}.`,
      };
    }

    if (actual.vtexSha256 !== expected.vtexSha256) {
      return {
        status: 'mismatch',
        compatible: false,
        reason: `vtexSha256 mismatch on official asset ${gameDataMap.id}/${floor}.`,
      };
    }

    if (!isValidSha256(actual.outputSha256)) {
      return {
        status: 'incomplete',
        compatible: false,
        reason: `Missing or invalid outputSha256 on official asset ${gameDataMap.id}/${floor}.`,
      };
    }

    if (actual.outputSha256 !== expected.pngSha256) {
      hasOutputByteDifference = true;
    }
  }

  if (hasCustom) {
    return {
      status: 'custom-declared',
      compatible: true,
    };
  }

  if (hasOutputByteDifference) {
    return {
      status: 'semantic-match',
      compatible: true,
      reason:
        'PNG output bytes differ from game-data snapshot, but calibrationSha256, vtexSha256, outputSha256 presence, and geometry match.',
    };
  }

  return {
    status: 'strict-match',
    compatible: true,
  };
}
