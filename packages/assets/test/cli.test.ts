import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseOverview, resolveOverviewTexture } from '../bin/extract.mjs';
import { syncAssets } from '../bin/sync.mjs';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-assets-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('cs2-assets sync CLI', () => {
  it('syncs radar profile (13 radar PNGs + 7 core icons + manifest + ASSETS-NOTICE)', () => {
    const target = makeTempDir();
    const res = syncAssets({ profile: 'radar', target });
    expect(res.mapsCount).toBe(13);
    expect(res.iconsCount).toBe(7);
    expect(res.totalBytes).toBeGreaterThan(1_500_000);
    expect(res.totalBytes).toBeLessThan(2_100_000);
    expect(fs.existsSync(path.join(target, 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(target, 'ASSETS-NOTICE.md'))).toBe(true);
  });

  it('syncs competitive profile (13 radar PNGs + 70 icons)', () => {
    const target = makeTempDir();
    const res = syncAssets({ profile: 'competitive', target });
    expect(res.mapsCount).toBe(13);
    expect(res.iconsCount).toBe(70);
    expect(res.totalBytes).toBeGreaterThan(2_200_000);
  });
});

describe('cs2-assets extract helpers', () => {
  it('parses Valve overview files and resolves de_dust2_v2 alias', () => {
    const text = `"de_dust2"
{
  "material" "overviews/de_dust2_v2"
  "pos_x" "-2476"
  "pos_y" "3239"
  "scale" "4.4"
}
`;
    const parsed = parseOverview(text, 'de_dust2');
    const available = new Set(['panorama/images/overheadmaps/de_dust2_radar_psd.vtex_c']);
    expect(resolveOverviewTexture(parsed, 'default', available)).toBe(
      'panorama/images/overheadmaps/de_dust2_radar_psd.vtex_c',
    );
  });
});
