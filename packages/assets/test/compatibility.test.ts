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

  it('returns strict-match for all 10 competitive maps from default provider', () => {
    for (const mapId of COMPETITIVE_MAP_IDS) {
      const gdMap = getMap(snapshot, mapId)!;
      const res = checkMapAssetCompatibility(gdMap, provider);
      expect(res).toEqual({ status: 'strict-match', compatible: true });
    }
  });

  it('returns semantic-match when PNG output bytes differ but calibrationSha256 and vtexSha256 match', () => {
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

  it('returns custom-declared when custom map declares matching calibrationSha256', () => {
    const nuke = getMap(snapshot, 'de_nuke')!;
    const customProvider = createAssetProvider({
      mapOverrides: {
        de_nuke: {
          default: {
            url: '/custom/nuke_default.png',
            origin: 'custom',
            calibrationSha256: nuke.calibration.calibrationSha256,
          },
          lower: {
            url: '/custom/nuke_lower.png',
            origin: 'custom',
            calibrationSha256: nuke.calibration.calibrationSha256,
          },
        },
      },
    });
    const res = checkMapAssetCompatibility(nuke, customProvider);
    expect(res).toEqual({ status: 'custom-declared', compatible: true });
  });

  it('returns incomplete when a required floor (e.g. de_nuke lower) is missing', () => {
    const nuke = getMap(snapshot, 'de_nuke')!;
    const onlyDefault = provider.getMapAsset('de_nuke', 'default')!;
    const res = checkMapAssetCompatibility(nuke, { default: onlyDefault, lower: null });
    expect(res.status).toBe('incomplete');
    expect(res.compatible).toBe(false);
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
    ).toBe('mismatch');
  });
});
