import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { afterEach, describe, expect, it } from 'vitest';
import {
  TOOLCHAIN,
  extractAssets,
  parseOverview,
  readBuildIdFromAppManifest,
  resolveOverviewTexture,
} from '../bin/extract.mjs';
import { syncAssets } from '../bin/sync.mjs';
import {
  RADAR_CORE_ICON_IDS,
  checkMapAssetCompatibility,
  createAssetProvider,
  type AssetsManifest,
} from '../src/index.js';

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-assets-test-'));
  tempDirs.push(dir);
  return dir;
}

function makeMinimalPng(width: number, height: number): Buffer {
  // Valid PNG signature + IHDR chunk (enough for extract PNG header/dimension check)
  const buf = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8); // IHDR length
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('cs2-assets sync CLI', () => {
  it('syncs radar profile and produced manifest works with createAssetProvider without missing icon URLs', () => {
    const target = makeTempDir();
    const res = syncAssets({ profile: 'radar', target });
    expect(res.mapsCount).toBe(13);
    expect(res.iconsCount).toBe(7);
    expect(res.totalBytes).toBeGreaterThan(1_500_000);
    expect(res.totalBytes).toBeLessThan(2_100_000);
    expect(fs.existsSync(path.join(target, 'ASSETS-NOTICE.md'))).toBe(true);

    const syncedManifest = JSON.parse(
      fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'),
    ) as AssetsManifest;
    expect(syncedManifest.profile).toBe('radar');

    const provider = createAssetProvider({ manifest: syncedManifest, baseUrl: '/assets/cs2' });
    for (const coreId of RADAR_CORE_ICON_IDS) {
      expect(provider.getItemIconAsset(coreId)).not.toBeNull();
    }
    // Non-radar weapon icons must not be returned when using radar-profile manifest
    expect(provider.getItemIconAsset('weapon_ak47')).toBeNull();
  });

  it('syncs competitive profile (13 radar PNGs + 70 icons)', () => {
    const target = makeTempDir();
    const res = syncAssets({ profile: 'competitive', target });
    expect(res.mapsCount).toBe(13);
    expect(res.iconsCount).toBe(70);
    expect(res.totalBytes).toBeGreaterThan(2_200_000);
  });

  it('cleans stale hashed files when --clean is set', () => {
    const target = makeTempDir();
    const staleMap = path.join(target, 'maps', 'de_mirage', 'default.000000000000.png');
    const staleIcon = path.join(target, 'icons', 'weapon_c4.000000000000.svg');
    fs.mkdirSync(path.dirname(staleMap), { recursive: true });
    fs.mkdirSync(path.dirname(staleIcon), { recursive: true });
    fs.writeFileSync(staleMap, 'stale');
    fs.writeFileSync(staleIcon, 'stale');

    syncAssets({ profile: 'radar', target, clean: true });
    expect(fs.existsSync(staleMap)).toBe(false);
    expect(fs.existsSync(staleIcon)).toBe(false);
  });
});

describe('cs2-assets extract & end-to-end production pipeline', () => {
  it('reads buildid from appmanifest_730.acf and refuses steam.inf fallback', async () => {
    const steamApps = makeTempDir();
    const cs2Root = path.join(steamApps, 'common', 'Counter-Strike Global Offensive');
    fs.mkdirSync(path.join(cs2Root, 'game', 'csgo'), { recursive: true });
    fs.writeFileSync(path.join(cs2Root, 'game', 'csgo', 'pak01_dir.vpk'), '');
    // Only steam.inf present -> must NOT be used as buildid
    fs.writeFileSync(
      path.join(cs2Root, 'game', 'csgo', 'steam.inf'),
      'ClientVersion=99999\nServerVersion=99999\n',
    );
    expect(readBuildIdFromAppManifest(cs2Root)).toBeNull();
    await expect(
      extractAssets({
        cs2Root,
        output: makeTempDir(),
        maps: ['de_mirage'],
      }),
    ).rejects.toThrow(/appmanifest_730\.acf/);

    // Writing appmanifest_730.acf provides authoritative buildid
    fs.writeFileSync(
      path.join(steamApps, 'appmanifest_730.acf'),
      '"AppState"\n{\n\t"appid"\t\t"730"\n\t"buildid"\t\t"26879581"\n}\n',
    );
    expect(readBuildIdFromAppManifest(cs2Root)).toBe('26879581');
  });

  it('E2E: extract -> schema validation -> sync --source -> createAssetProvider -> checkMapAssetCompatibility', async () => {
    const extractOut = makeTempDir();
    const syncOut = makeTempDir();
    const snapshot = getLatestSnapshot();
    const mirage = getMap(snapshot, 'de_mirage')!;

    // Mock Source2Viewer-CLI extracting de_mirage overview + vtex + 1024x1024 PNG
    const mockRunCli = async (_cli: string, args: string[]) => {
      if (args.includes('--version')) {
        return { stdout: TOOLCHAIN.valveResourceFormat.version, stderr: '' };
      }
      if (args.includes('--vpk_list')) {
        return {
          stdout: 'panorama/images/overheadmaps/de_mirage_radar_psd.vtex_c\n',
          stderr: '',
        };
      }
      const outIdx = args.indexOf('-o');
      const outPath = outIdx !== -1 ? args[outIdx + 1]! : '';
      if (outPath.endsWith('.txt')) {
        fs.writeFileSync(
          outPath,
          '"de_mirage"\n{\n  "material" "overviews/de_mirage"\n  "pos_x" "-3230"\n  "pos_y" "1713"\n  "scale" "5"\n}\n',
        );
      } else if (outPath.endsWith('.vtex_c')) {
        // Provide exact vtex bytes? Use fake bytes and verify descriptor carries vtexSha256
        fs.writeFileSync(outPath, Buffer.from('mock-vtex-c-mirage'));
      } else if (outPath.endsWith('.png')) {
        fs.writeFileSync(outPath, makeMinimalPng(1024, 1024));
      }
      return { stdout: '', stderr: '' };
    };

    const extractRes = await extractAssets({
      vpk: path.join(makeTempDir(), 'pak01_dir.vpk'),
      steamBuildId: '26879581',
      output: extractOut,
      maps: ['de_mirage'],
      gameDataSnapshot: snapshot,
      runCli: mockRunCli,
    });

    expect(extractRes.count).toBe(1);

    // 1. Validate archive assets-manifest.json against schemas/assets-manifest.schema.json
    const schema = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, '../../../schemas/assets-manifest.schema.json'),
        'utf8',
      ),
    );
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    const archiveManifest = JSON.parse(fs.readFileSync(extractRes.manifestPath, 'utf8'));
    expect(validate(archiveManifest)).toBe(true);

    // 2. Sync from extracted directory using --source
    const syncRes = syncAssets({
      profile: 'radar',
      source: extractOut,
      target: syncOut,
    });
    expect(syncRes.mapsCount).toBe(1);
    expect(syncRes.iconsCount).toBe(0);

    // 3. Load synced runtime manifest into createAssetProvider
    const syncedManifest = JSON.parse(
      fs.readFileSync(syncRes.manifestPath, 'utf8'),
    ) as AssetsManifest;
    const provider = createAssetProvider({ manifest: syncedManifest, baseUrl: '/extracted' });
    const descriptor = provider.getMapAsset('de_mirage', 'default');
    expect(descriptor).not.toBeNull();
    expect(descriptor!.geometricTransform).toBe('none');
    expect(descriptor!.calibrationSha256).toBe(mirage.calibration.calibrationSha256);
    expect(descriptor!.url).toMatch(/^\/extracted\/maps\/de_mirage\/default\.[a-f0-9]{12}\.png$/);

    // Verify compatibility against a matching snapshot (same vtexSha256)
    const matchingMap = {
      ...mirage,
      radarAssets: {
        ...mirage.radarAssets!,
        default: {
          ...mirage.radarAssets!.default!,
          vtexSha256: descriptor!.vtexSha256,
        },
      },
    };
    const compat = checkMapAssetCompatibility(matchingMap, provider);
    expect(compat.status).toBe('semantic-match');
    expect(compat.compatible).toBe(true);
  });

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
