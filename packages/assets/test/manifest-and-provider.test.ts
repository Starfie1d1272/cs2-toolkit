import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { describe, expect, it } from 'vitest';
import {
  BUILD_ID,
  COMPETITIVE_ASSETS_MANIFEST,
  COMPETITIVE_ICON_IDS,
  COMPETITIVE_MAP_IDS,
  RADAR_CORE_ICON_IDS,
  createAssetProvider,
} from '../src/index.js';
import { COMPETITIVE_ASSETS_MANIFEST as MANIFEST_SUBPATH } from '../src/manifest.js';

describe('@cs2-toolkit/assets manifest & provider', () => {
  it('exports the same competitive manifest from root and ./manifest', () => {
    expect(MANIFEST_SUBPATH).toBe(COMPETITIVE_ASSETS_MANIFEST);
    expect(BUILD_ID).toBe('26879581');
    expect(COMPETITIVE_ASSETS_MANIFEST.coveredByToolkitCodeLicense).toBe(false);
    expect(COMPETITIVE_ASSETS_MANIFEST.sourceTier).toBe('valve-extracted');
    expect(COMPETITIVE_MAP_IDS).toHaveLength(10);
    expect(COMPETITIVE_ASSETS_MANIFEST.maps).toHaveLength(13);
    expect(COMPETITIVE_ICON_IDS.length).toBe(70);
  });

  it('aligns 100% with game-data@0.1.1 vtexSha256 and calibrationSha256 for all 10 maps / 13 layers', () => {
    const snapshot = getLatestSnapshot();
    const provider = createAssetProvider({ baseUrl: '/assets/cs2' });
    expect(provider.buildId).toBe('26879581');

    let layerCount = 0;
    for (const mapId of COMPETITIVE_MAP_IDS) {
      const gdMap = getMap(snapshot, mapId);
      expect(gdMap).not.toBeNull();
      const floors =
        gdMap!.calibration.splitZ !== null
          ? (['default', 'lower'] as const)
          : (['default'] as const);
      for (const floor of floors) {
        layerCount++;
        const descriptor = provider.getMapAsset(mapId, floor);
        expect(descriptor).not.toBeNull();
        expect(descriptor!.origin).toBe('official');
        expect(descriptor!.width).toBe(1024);
        expect(descriptor!.height).toBe(1024);
        expect(descriptor!.geometricTransform).toBe('none');
        expect(descriptor!.vtexSha256).toBe(gdMap!.radarAssets![floor]!.vtexSha256);
        expect(descriptor!.outputSha256).toBe(gdMap!.radarAssets![floor]!.pngSha256);
        expect(descriptor!.calibrationSha256).toBe(gdMap!.calibration.calibrationSha256);
        expect(descriptor!.url).toMatch(
          new RegExp(`^/assets/cs2/maps/${mapId}/${floor}\.[a-f0-9]{12}\.png$`),
        );
      }
    }
    expect(layerCount).toBe(13);
  });

  it('provides all 7 RADAR_CORE_ICON_IDS', () => {
    const provider = createAssetProvider({ baseUrl: '/assets/cs2' });
    for (const iconId of RADAR_CORE_ICON_IDS) {
      const icon = provider.getItemIconAsset(iconId);
      expect(icon).not.toBeNull();
      expect(icon!.itemId).toBe(iconId);
      expect(icon!.origin).toBe('official');
      expect(icon!.url).toMatch(new RegExp(`^/assets/cs2/icons/${iconId}\.[a-f0-9]{12}\.svg$`));
    }
  });

  it('strictly filters role === "main" and rejects implicit latest fallback', () => {
    const fakeManifest = {
      ...COMPETITIVE_ASSETS_MANIFEST,
      maps: [
        {
          ...COMPETITIVE_ASSETS_MANIFEST.maps[0]!,
          id: 'de_dust2',
          floor: 'default' as const,
          role: 'alternate' as unknown as 'main',
        },
      ],
    };
    const provider = createAssetProvider({ manifest: fakeManifest });
    expect(provider.getMapAsset('de_dust2', 'default')).toBeNull();

    expect(() =>
      createAssetProvider({
        manifest: { ...COMPETITIVE_ASSETS_MANIFEST, buildId: 'latest' },
      }),
    ).toThrow(/explicit buildId/);
  });

  it('resolves package-relative URLs when baseUrl is omitted', () => {
    const provider = createAssetProvider();
    const mirage = provider.getMapAsset('de_mirage', 'default');
    expect(mirage).not.toBeNull();
    expect(mirage!.url).toContain('/files/maps/de_mirage/default.');
  });
});
