import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { describe, expect, it } from 'vitest';
import {
  COMPETITIVE_MAP_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
  type RadarMapAssetDescriptor,
} from '../src/index.js';

describe('checkMapAssetCompatibility', () => {
  const snapshot = getLatestSnapshot();
  const provider = createAssetProvider({ baseUrl: '/assets/cs2' });

  it('returns strict-match with bound verifiedAssets for all 10 competitive maps from default provider', () => {
    for (const mapId of COMPETITIVE_MAP_IDS) {
      const gdMap = getMap(snapshot, mapId)!;
      const res = checkMapAssetCompatibility(gdMap, provider);
      expect(res.status).toBe('strict-match');
      expect(res.compatible).toBe(true);
      expect(res.verifiedAssets).not.toBeNull();
      expect(res.verifiedAssets!.mapId).toBe(mapId);
      expect(res.verifiedAssets!.calibrationSha256).toBe(gdMap.calibration.calibrationSha256);
      for (const floor of res.verifiedAssets!.requiredFloors) {
        expect(res.verifiedAssets!.floors[floor]).toEqual(provider.getMapAsset(mapId, floor));
      }
    }
  });

  it('returns semantic-match only when all metadata is present and only outputSha256 differs', () => {
    const mirage = getMap(snapshot, 'de_mirage')!;
    const official = provider.getMapAsset('de_mirage', 'default')!;
    const reencoded: RadarMapAssetDescriptor = {
      ...official,
      outputSha256: '0'.repeat(64),
    };
    const res = checkMapAssetCompatibility(mirage, { default: reencoded });
    expect(res.status).toBe('semantic-match');
    expect(res.compatible).toBe(true);
  });

  it('returns incomplete (not semantic-match) when official asset lacks outputSha256, vtexSha256, calibrationSha256, dimensions, or geometricTransform', () => {
    const mirage = getMap(snapshot, 'de_mirage')!;
    const official = provider.getMapAsset('de_mirage', 'default')!;

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, outputSha256: null },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, outputSha256: '' },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, vtexSha256: 'not-a-sha256' },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, calibrationSha256: '' },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, vtexSha256: null },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, calibrationSha256: null },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, width: 0, height: 0 },
      }),
    ).toMatchObject({ status: 'incomplete', compatible: false });

    const withoutTransform: RadarMapAssetDescriptor = {
      mapId: official.mapId,
      floor: official.floor,
      url: official.url,
      width: official.width,
      height: official.height,
      origin: official.origin,
      vtexSha256: official.vtexSha256,
      outputSha256: official.outputSha256,
      calibrationSha256: official.calibrationSha256,
    };
    expect(checkMapAssetCompatibility(mirage, { default: withoutTransform })).toMatchObject({
      status: 'incomplete',
      compatible: false,
    });
  });

  it('returns custom-declared when custom map declares matching calibrationSha256 and 1024x1024 dimensions', () => {
    const nuke = getMap(snapshot, 'de_nuke')!;
    const customProvider = createAssetProvider({
      mapOverrides: {
        de_nuke: {
          default: {
            url: '/custom/nuke_default.png',
            width: 1024,
            height: 1024,
            origin: 'custom',
            calibrationSha256: nuke.calibration.calibrationSha256,
          },
          lower: {
            url: '/custom/nuke_lower.png',
            width: 1024,
            height: 1024,
            origin: 'custom',
            calibrationSha256: nuke.calibration.calibrationSha256,
          },
        },
      },
    });
    const res = checkMapAssetCompatibility(nuke, customProvider);
    expect(res.status).toBe('custom-declared');
    expect(res.compatible).toBe(true);
    expect(res.verifiedAssets).toMatchObject({
      mapId: 'de_nuke',
      calibrationSha256: nuke.calibration.calibrationSha256,
      requiredFloors: ['default', 'lower'],
    });
  });

  it('returns incomplete when a required floor (e.g. de_nuke lower) is missing', () => {
    const nuke = getMap(snapshot, 'de_nuke')!;
    const onlyDefault = provider.getMapAsset('de_nuke', 'default')!;
    const res = checkMapAssetCompatibility(nuke, { default: onlyDefault, lower: null });
    expect(res.status).toBe('incomplete');
    expect(res.compatible).toBe(false);
    expect(res.verifiedAssets).toBeNull();
  });

  it('returns mismatch on calibration, vtexSha256, dimension, or geometricTransform discrepancies', () => {
    const mirage = getMap(snapshot, 'de_mirage')!;
    const official = provider.getMapAsset('de_mirage', 'default')!;

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, calibrationSha256: 'f'.repeat(64) },
      }).status,
    ).toBe('mismatch');

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, vtexSha256: 'f'.repeat(64) },
      }).status,
    ).toBe('mismatch');

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, width: 2048, height: 2048 },
      }).status,
    ).toBe('mismatch');

    expect(
      checkMapAssetCompatibility(mirage, {
        default: { ...official, geometricTransform: 'rotated-90' },
      }).status,
    ).toBe('mismatch');

    expect(
      checkMapAssetCompatibility(mirage, {
        default: {
          ...official,
          origin: 'custom',
          calibrationSha256: null,
        },
      }).status,
    ).toBe('incomplete');
  });
});
