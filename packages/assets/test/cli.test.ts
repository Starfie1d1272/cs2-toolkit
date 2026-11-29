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
  const buf = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeMockRunCli(options: { posX: string; vtexBytes: Buffer }) {
  return async (_cli: string, args: string[]) => {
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
        `"de_mirage"\n{\n  "material" "overviews/de_mirage"\n  "pos_x" "${options.posX}"\n  "pos_y" "1713"\n  "scale" "5"\n}\n`,
      );
    } else if (outPath.endsWith('.vtex_c')) {
      fs.writeFileSync(outPath, options.vtexBytes);
    } else if (outPath.endsWith('.png')) {
      fs.writeFileSync(outPath, makeMinimalPng(1024, 1024));
    }
    return { stdout: '', stderr: '' };
  };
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

  it('enforces non-overlapping source/target, subdir whitelist, symlink boundary, and forbids radar -> competitive upgrade', () => {
    const dir = makeTempDir();
    expect(() => syncAssets({ profile: 'radar', source: dir, target: dir })).toThrow(
      /same directory or nested/,
    );

    // Nested target inside source and source inside target must both be rejected
    const outer = makeTempDir();
    const inner = path.join(outer, 'sub', 'nested');
    fs.mkdirSync(inner, { recursive: true });
    expect(() =>
      syncAssets({ profile: 'radar', source: outer, target: inner, clean: true }),
    ).toThrow(/same directory or nested/);
    expect(() =>
      syncAssets({ profile: 'radar', source: inner, target: outer, clean: true }),
    ).toThrow(/same directory or nested/);

    // Non-maps/icons filePath must be rejected
    const wrongSubdirSource = makeTempDir();
    fs.writeFileSync(
      path.join(wrongSubdirSource, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        profile: 'radar',
        buildId: '26879581',
        sourceTier: 'valve-extracted',
        rightsHolder: 'Valve Corporation and applicable licensors',
        coveredByToolkitCodeLicense: false,
        maps: [
          {
            buildId: '26879581',
            kind: 'radar',
            id: 'de_mirage',
            role: 'main',
            floor: 'default',
            width: 1024,
            height: 1024,
            source: { vpkPath: 'pak01_dir.vpk', path: 'x', sha256: '0'.repeat(64) },
            filePath: 'other/de_mirage.png',
            outputSha256: '0'.repeat(64),
            geometricTransform: 'none',
            calibrationSha256: '0'.repeat(64),
          },
        ],
        icons: [],
      }),
    );
    expect(() =>
      syncAssets({ profile: 'radar', source: wrongSubdirSource, target: makeTempDir() }),
    ).toThrow(/must reside under "maps\/"/);

    // Symlink escaping source directory must be rejected
    const symSource = makeTempDir();
    const outsideFile = path.join(makeTempDir(), 'secret.png');
    fs.writeFileSync(outsideFile, 'outside');
    const mapsDir = path.join(symSource, 'maps', 'de_mirage');
    fs.mkdirSync(mapsDir, { recursive: true });
    fs.symlinkSync(outsideFile, path.join(mapsDir, 'default.000000000000.png'));
    fs.writeFileSync(
      path.join(symSource, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        profile: 'radar',
        buildId: '26879581',
        sourceTier: 'valve-extracted',
        rightsHolder: 'Valve Corporation and applicable licensors',
        coveredByToolkitCodeLicense: false,
        maps: [
          {
            buildId: '26879581',
            kind: 'radar',
            id: 'de_mirage',
            role: 'main',
            floor: 'default',
            width: 1024,
            height: 1024,
            source: { vpkPath: 'pak01_dir.vpk', path: 'x', sha256: '0'.repeat(64) },
            filePath: 'maps/de_mirage/default.000000000000.png',
            outputSha256: '0'.repeat(64),
            geometricTransform: 'none',
            calibrationSha256: '0'.repeat(64),
          },
        ],
        icons: [],
      }),
    );
    expect(() =>
      syncAssets({ profile: 'radar', source: symSource, target: makeTempDir() }),
    ).toThrow(/escapes source directory/);

    // Target subdirectory symlink escaping target directory must fail even without --clean
    const symTarget = makeTempDir();
    const symOutsideDir = makeTempDir();
    fs.symlinkSync(symOutsideDir, path.join(symTarget, 'maps'));
    expect(() => syncAssets({ profile: 'radar', target: symTarget, clean: false })).toThrow(
      /escapes target directory/,
    );

    // radar source manifest cannot be upgraded to competitive
    const radarSource = makeTempDir();
    syncAssets({ profile: 'radar', target: radarSource });
    expect(() =>
      syncAssets({ profile: 'competitive', source: radarSource, target: makeTempDir() }),
    ).toThrow(/Cannot upgrade a "radar" source manifest/);

    // Path traversal in manifest must fail BEFORE --clean deletes target files
    const badSource = makeTempDir();
    fs.writeFileSync(
      path.join(badSource, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        profile: 'radar',
        buildId: '26879581',
        sourceTier: 'valve-extracted',
        rightsHolder: 'Valve Corporation and applicable licensors',
        coveredByToolkitCodeLicense: false,
        maps: [
          {
            buildId: '26879581',
            kind: 'radar',
            id: 'de_mirage',
            role: 'main',
            floor: 'default',
            width: 1024,
            height: 1024,
            source: { vpkPath: 'pak01_dir.vpk', path: 'x', sha256: '0'.repeat(64) },
            filePath: '../escape.png',
            outputSha256: '0'.repeat(64),
            geometricTransform: 'none',
            calibrationSha256: '0'.repeat(64),
          },
        ],
        icons: [],
      }),
    );
    const protectedTarget = makeTempDir();
    const sentinel = path.join(protectedTarget, 'maps', 'keep.txt');
    fs.mkdirSync(path.dirname(sentinel), { recursive: true });
    fs.writeFileSync(sentinel, 'must-remain');

    expect(() =>
      syncAssets({ profile: 'radar', source: badSource, target: protectedTarget, clean: true }),
    ).toThrow(/Invalid source path|Path traversal/);
    expect(fs.existsSync(sentinel)).toBe(true);
  });
});

describe('cs2-assets extract & end-to-end production pipeline', () => {
  it('reads buildid from appmanifest_730.acf and refuses steam.inf fallback', async () => {
    const steamApps = makeTempDir();
    const cs2Root = path.join(steamApps, 'common', 'Counter-Strike Global Offensive');
    fs.mkdirSync(path.join(cs2Root, 'game', 'csgo'), { recursive: true });
    fs.writeFileSync(path.join(cs2Root, 'game', 'csgo', 'pak01_dir.vpk'), '');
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

    const extractRes = await extractAssets({
      vpk: path.join(makeTempDir(), 'pak01_dir.vpk'),
      steamBuildId: '26879581',
      output: extractOut,
      maps: ['de_mirage'],
      runCli: makeMockRunCli({ posX: '-3230', vtexBytes: Buffer.from('mock-vtex-c-mirage') }),
    });

    expect(extractRes.count).toBe(1);
    expect(extractRes.snapshotMatched).toBe(true);
    expect(extractRes.verificationSummary[0]?.verificationStatus).toBe('verified');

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

    const syncRes = syncAssets({
      profile: 'radar',
      source: extractOut,
      target: syncOut,
    });
    expect(syncRes.mapsCount).toBe(1);
    expect(syncRes.iconsCount).toBe(0);

    const syncedManifest = JSON.parse(
      fs.readFileSync(syncRes.manifestPath, 'utf8'),
    ) as AssetsManifest;
    const provider = createAssetProvider({ manifest: syncedManifest, baseUrl: '/extracted' });
    const descriptor = provider.getMapAsset('de_mirage', 'default');
    expect(descriptor).not.toBeNull();
    expect(descriptor!.geometricTransform).toBe('none');
    expect(descriptor!.calibrationSha256).toBe(mirage.calibration.calibrationSha256);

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
    expect(checkMapAssetCompatibility(matchingMap, provider)).toMatchObject({
      status: 'semantic-match',
      compatible: true,
    });
  });

  it('negative: changed overview calibration (VTEX unchanged) fails checkMapAssetCompatibility with mismatch', async () => {
    const extractOut = makeTempDir();
    const snapshot = getLatestSnapshot();
    const mirage = getMap(snapshot, 'de_mirage')!;

    const extractRes = await extractAssets({
      vpk: path.join(makeTempDir(), 'pak01_dir.vpk'),
      steamBuildId: '26879581',
      output: extractOut,
      maps: ['de_mirage'],
      // pos_x changed from -3230 to -3200 while VTEX stays identical
      runCli: makeMockRunCli({ posX: '-3200', vtexBytes: Buffer.from('identical-vtex') }),
    });

    expect(extractRes.verificationSummary[0]?.verificationStatus).toBe('calibration-mismatch');

    const runtimeManifest = JSON.parse(
      fs.readFileSync(extractRes.runtimeManifestPath, 'utf8'),
    ) as AssetsManifest;
    const provider = createAssetProvider({ manifest: runtimeManifest, baseUrl: '/extracted' });
    const descriptor = provider.getMapAsset('de_mirage', 'default')!;

    const mapWithMatchingVtex = {
      ...mirage,
      radarAssets: {
        ...mirage.radarAssets!,
        default: {
          ...mirage.radarAssets!.default!,
          vtexSha256: descriptor.vtexSha256,
        },
      },
    };
    expect(checkMapAssetCompatibility(mapWithMatchingVtex, provider)).toMatchObject({
      status: 'mismatch',
      compatible: false,
    });
  });

  it('negative: unknown Steam Build ID does not fall back to latest or forge calibrationSha256', async () => {
    const extractOut = makeTempDir();
    const snapshot = getLatestSnapshot();
    const mirage = getMap(snapshot, 'de_mirage')!;

    const extractRes = await extractAssets({
      vpk: path.join(makeTempDir(), 'pak01_dir.vpk'),
      steamBuildId: '99999999',
      output: extractOut,
      maps: ['de_mirage'],
      runCli: makeMockRunCli({ posX: '-3230', vtexBytes: Buffer.from('mock-vtex') }),
    });

    expect(extractRes.snapshotMatched).toBe(false);
    expect(extractRes.verificationSummary[0]?.verificationStatus).toBe('unverified-unknown-build');

    const runtimeManifest = JSON.parse(
      fs.readFileSync(extractRes.runtimeManifestPath, 'utf8'),
    ) as AssetsManifest;
    const provider = createAssetProvider({ manifest: runtimeManifest, baseUrl: '/extracted' });
    const descriptor = provider.getMapAsset('de_mirage', 'default')!;
    expect(descriptor.calibrationSha256).toBeNull();

    expect(checkMapAssetCompatibility(mirage, provider)).toMatchObject({
      status: 'incomplete',
      compatible: false,
    });
  });

  it('negative: VTEX hash mismatch returns mismatch', async () => {
    const extractOut = makeTempDir();
    const snapshot = getLatestSnapshot();
    const mirage = getMap(snapshot, 'de_mirage')!;

    const extractRes = await extractAssets({
      vpk: path.join(makeTempDir(), 'pak01_dir.vpk'),
      steamBuildId: '26879581',
      output: extractOut,
      maps: ['de_mirage'],
      runCli: makeMockRunCli({ posX: '-3230', vtexBytes: Buffer.from('different-vtex-bytes') }),
    });

    const runtimeManifest = JSON.parse(
      fs.readFileSync(extractRes.runtimeManifestPath, 'utf8'),
    ) as AssetsManifest;
    const provider = createAssetProvider({ manifest: runtimeManifest, baseUrl: '/extracted' });
    expect(checkMapAssetCompatibility(mirage, provider)).toMatchObject({
      status: 'mismatch',
      compatible: false,
    });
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
