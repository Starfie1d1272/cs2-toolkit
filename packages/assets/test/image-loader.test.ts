import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { describe, expect, it } from 'vitest';
import {
  RADAR_CORE_ICON_IDS,
  SharedImageLoader,
  createAssetProvider,
  preloadMapAssets,
  type RadarImageSource,
} from '../src/index.js';

function fakeImage(label: string): RadarImageSource {
  return { label } as unknown as RadarImageSource;
}

describe('SharedImageLoader & preloadMapAssets', () => {
  it('deduplicates concurrent in-flight loads and isolates single-consumer AbortSignal', async () => {
    let fetchCount = 0;
    let resolveLoad!: (img: RadarImageSource) => void;
    const loader = new SharedImageLoader({
      imageLoader: () => {
        fetchCount++;
        return new Promise<RadarImageSource>((resolve) => {
          resolveLoad = resolve;
        });
      },
    });

    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const p1 = loader.load('https://example.com/mirage.png', ac1.signal);
    const p2 = loader.load('https://example.com/mirage.png', ac2.signal);
    expect(fetchCount).toBe(1);

    // Consumer 1 aborts; shared download must NOT be cancelled for consumer 2
    ac1.abort(new Error('consumer-1-cancelled'));
    await expect(p1).rejects.toThrow('consumer-1-cancelled');

    const img = fakeImage('mirage');
    resolveLoad(img);

    await expect(p2).resolves.toBe(img);
    expect(loader.hasCached('https://example.com/mirage.png')).toBe(true);

    // Subsequent call hits LRU cache without fetching
    const p3 = loader.load('https://example.com/mirage.png');
    await expect(p3).resolves.toBe(img);
    expect(fetchCount).toBe(1);
  });

  it('rejects pre-aborted signals immediately without starting a download', async () => {
    let fetchCount = 0;
    const loader = new SharedImageLoader({
      imageLoader: async () => {
        fetchCount++;
        return fakeImage('never');
      },
    });
    const ac = new AbortController();
    ac.abort();
    await expect(loader.load('https://example.com/test.png', ac.signal)).rejects.toThrow();
    expect(fetchCount).toBe(0);
  });

  it('times out stalled requests and allows subsequent retries after failure', async () => {
    let attempt = 0;
    const img = fakeImage('recovered');
    const loader = new SharedImageLoader({
      timeoutMs: 25,
      imageLoader: () => {
        attempt++;
        if (attempt === 1) {
          return new Promise<RadarImageSource>(() => {
            // Never resolves -> triggers timeout
          });
        }
        return Promise.resolve(img);
      },
    });

    await expect(loader.load('https://example.com/flaky.png')).rejects.toThrow(/timed out/);
    expect(loader.hasCached('https://example.com/flaky.png')).toBe(false);

    // Second attempt must not be deadlocked and must succeed
    await expect(loader.load('https://example.com/flaky.png')).resolves.toBe(img);
    expect(attempt).toBe(2);
    expect(loader.hasCached('https://example.com/flaky.png')).toBe(true);
  });

  it('enforces bounded LRU eviction', async () => {
    let fetchCount = 0;
    const loader = new SharedImageLoader({
      maxCacheSize: 2,
      imageLoader: async (url) => {
        fetchCount++;
        return fakeImage(url);
      },
    });

    await loader.load('a');
    await loader.load('b');
    await loader.load('a'); // refresh 'a'
    await loader.load('c'); // evicts 'b'

    expect(loader.cacheSize).toBe(2);
    expect(loader.hasCached('a')).toBe(true);
    expect(loader.hasCached('b')).toBe(false);
    expect(loader.hasCached('c')).toBe(true);
    expect(fetchCount).toBe(3);
  });

  it('preloadMapAssets loads required floors and throws if a required floor descriptor is missing', async () => {
    const loaded: string[] = [];
    const provider = createAssetProvider({
      baseUrl: '/assets/cs2',
      imageLoader: async (url) => {
        loaded.push(url);
        return fakeImage(url);
      },
    });

    const snapshot = getLatestSnapshot();
    const nuke = getMap(snapshot, 'de_nuke')!;
    const result = await preloadMapAssets(provider, nuke);

    // 2 floors (default + lower) + 7 core icons = 9 URLs
    expect(result.failed).toHaveLength(0);
    expect(result.loadedUrls).toHaveLength(2 + RADAR_CORE_ICON_IDS.length);
    expect(loaded).toHaveLength(9);

    const incompleteProvider = createAssetProvider({
      manifest: {
        ...(createAssetProvider().buildId
          ? (await import('../src/manifest.js')).COMPETITIVE_ASSETS_MANIFEST
          : (await import('../src/manifest.js')).COMPETITIVE_ASSETS_MANIFEST),
        maps: [],
      },
      imageLoader: async (url) => fakeImage(url),
    });
    await expect(preloadMapAssets(incompleteProvider, nuke)).rejects.toThrow(
      /missing required map asset/,
    );
  });
});
