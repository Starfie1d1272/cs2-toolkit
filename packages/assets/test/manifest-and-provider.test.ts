import { getMap, resolveSnapshot } from '@cs2-toolkit/game-data';
import { describe, expect, it, vi } from 'vitest';
import {
  BUILD_ID,
  COMPETITIVE_ASSETS_MANIFEST,
  COMPETITIVE_ICON_IDS,
  COMPETITIVE_MAP_IDS,
  RADAR_CORE_ICON_IDS,
  createAssetProvider,
  loadAssetProvider,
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
    const resolved = resolveSnapshot({ mode: 'historical', gameBuild: BUILD_ID });
    expect(resolved.status).toBe('exact');
    if (resolved.status !== 'exact') {
      throw new Error(`Expected an exact snapshot for build ${BUILD_ID}`);
    }
    const snapshot = resolved.snapshot;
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

  it('loadAssetProvider deduplicates concurrent requests by normalized baseUrl', async () => {
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const p1 = loadAssetProvider({
      baseUrl: '/assets/cs2-dedupe/',
      fetch: fetchMock as unknown as typeof fetch,
    });
    const p2 = loadAssetProvider({
      baseUrl: ' /assets/cs2-dedupe ',
      fetch: fetchMock as unknown as typeof fetch,
    });

    expect(p1).toBe(p2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/assets/cs2-dedupe/manifest.json');

    resolveFetch({
      ok: true,
      status: 200,
      json: async () => COMPETITIVE_ASSETS_MANIFEST,
    } as unknown as Response);

    const [provider1, provider2] = await Promise.all([p1, p2]);
    expect(provider1).toBe(provider2);
    expect(provider1.buildId).toBe(BUILD_ID);
    expect(provider1.getMapAsset('de_mirage', 'default')?.url).toMatch(
      /^\/assets\/cs2-dedupe\/maps\/de_mirage\/default\./,
    );
  });

  it('loadAssetProvider clears failed cache on network, HTTP, or validation errors so retries can succeed', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({}),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ ...COMPETITIVE_ASSETS_MANIFEST, coveredByToolkitCodeLicense: true }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => COMPETITIVE_ASSETS_MANIFEST,
      } as unknown as Response);

    const baseUrl = '/assets/cs2-retry';
    await expect(
      loadAssetProvider({ baseUrl, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow('network down');
    await expect(
      loadAssetProvider({ baseUrl, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 503/);
    await expect(
      loadAssetProvider({ baseUrl, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow(/coveredByToolkitCodeLicense/);

    const provider = await loadAssetProvider({
      baseUrl: `${baseUrl}/`,
      fetch: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(provider.buildId).toBe(BUILD_ID);
  });
});
