import { Buffer } from 'node:buffer';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const TOOLCHAIN = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'toolchain.json'), 'utf8'),
);

export const DEFAULT_COMPETITIVE_MAPS = [
  'de_ancient',
  'de_anubis',
  'de_cache',
  'de_dust2',
  'de_inferno',
  'de_mirage',
  'de_nuke',
  'de_overpass',
  'de_train',
  'de_vertigo',
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function normalizeOverviewText(raw) {
  const text = raw
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .trimEnd();
  return text + '\n';
}

export function parseOverview(text, mapKey) {
  const tokens = text.replace(/\/\/[^\r\n]*/g, '').match(/"(?:\\.|[^"\\])*"|[{}]|[^\s{}"]+/g) ?? [];
  let i = 0;
  const token = () => {
    const v = tokens[i++];
    assert(v !== undefined, `Truncated overview for ${mapKey}`);
    return v.startsWith('"') ? JSON.parse(v) : v;
  };
  const readObject = () => {
    const result = {};
    while (i < tokens.length && tokens[i] !== '}') {
      const key = token();
      assert(!Object.hasOwn(result, key), `Duplicate overview key: ${key}`);
      const value = token();
      result[key] = value === '{' ? readObject() : value;
    }
    assert(token() === '}', `Unclosed overview object for ${mapKey}`);
    return result;
  };
  assert(token() === mapKey && token() === '{', `Overview map identity mismatch for ${mapKey}`);
  const value = readObject();
  assert(i === tokens.length, `Trailing overview content for ${mapKey}`);
  assert(
    typeof value.material === 'string' && /^overviews\/[a-z0-9_]+$/.test(value.material),
    `Invalid overview material reference for ${mapKey}`,
  );
  for (const key of ['pos_x', 'pos_y', 'scale']) {
    assert(
      typeof value[key] === 'string' && Number.isFinite(Number(value[key])),
      `Invalid overview ${key} for ${mapKey}`,
    );
  }
  assert(Number(value.scale) > 0, `Invalid overview scale for ${mapKey}`);
  if (value.verticalsections) {
    assert(
      value.verticalsections.default &&
        value.verticalsections.lower &&
        Object.keys(value.verticalsections).length === 2,
      `Unsupported vertical sections for ${mapKey}`,
    );
    for (const section of Object.values(value.verticalsections)) {
      for (const k of ['AltitudeMin', 'AltitudeMax']) {
        assert(Number.isFinite(Number(section[k])), `Invalid ${k} for ${mapKey}`);
      }
    }
    assert(
      Number(value.verticalsections.default.AltitudeMin) ===
        Number(value.verticalsections.lower.AltitudeMax),
      `Non-contiguous floors for ${mapKey}`,
    );
  }
  return value;
}

/**
 * Resolves a Valve overview material + floor section to the compiled Panorama PSD texture path.
 * Retains the de_dust2_v2 -> de_dust2 Source 1 alias mapping observed in CS2 VPKs.
 */
export function resolveOverviewTexture(overview, section, available) {
  const material =
    overview.material === 'overviews/de_dust2_v2' ? 'overviews/de_dust2' : overview.material;
  const stem = path.posix.basename(material).replace(/_radar$/, '');
  const resource = `panorama/images/overheadmaps/${stem}${section === 'lower' ? '_lower' : ''}_radar_psd.vtex_c`;
  assert(available.has(resource), `Overview texture reference unavailable: ${resource}`);
  return resource;
}

function resolveVpkAndBuild({ cs2Root, vpk, steamBuildId }) {
  if (vpk) {
    assert(steamBuildId && /^\d+$/.test(steamBuildId), '--vpk requires numeric --steam-build-id');
    return { vpkPath: path.resolve(vpk), buildId: steamBuildId };
  }
  assert(cs2Root, 'Must provide --cs2-root or --vpk');
  const resolvedRoot = path.resolve(cs2Root);
  const vpkPath = path.join(resolvedRoot, 'game', 'csgo', 'pak01_dir.vpk');
  assert(fs.existsSync(vpkPath), `pak01_dir.vpk not found at ${vpkPath}`);
  let buildId = steamBuildId;
  if (!buildId) {
    const steamInf = path.join(resolvedRoot, 'game', 'csgo', 'steam.inf');
    if (fs.existsSync(steamInf)) {
      const content = fs.readFileSync(steamInf, 'utf8');
      const match = /^ServerVersion=(\d+)/m.exec(content) ?? /^ClientVersion=(\d+)/m.exec(content);
      if (match) buildId = match[1];
    }
  }
  assert(
    buildId && /^\d+$/.test(buildId),
    'Could not determine numeric buildId from steam.inf; pass --steam-build-id <id>',
  );
  return { vpkPath, buildId };
}

export async function extractAssets({
  cs2Root,
  vpk,
  steamBuildId,
  cli = process.env.SOURCE2VIEWER_CLI || 'Source2Viewer-CLI',
  output,
  maps = DEFAULT_COMPETITIVE_MAPS,
  allowUnpinnedCli = false,
}) {
  assert(output && typeof output === 'string', 'Must provide --output <dir>');
  const { vpkPath, buildId } = resolveVpkAndBuild({ cs2Root, vpk, steamBuildId });

  const { stdout: versionOut } = await execFileAsync(cli, ['--version']);
  const detectedVersion = versionOut.trim();
  const pinnedVersion = TOOLCHAIN.valveResourceFormat.version;
  if (!allowUnpinnedCli && !detectedVersion.includes(pinnedVersion)) {
    throw new Error(
      `Source2Viewer-CLI version mismatch: expected "${pinnedVersion}", got "${detectedVersion}". Pass --allow-unpinned-cli to override.`,
    );
  }

  const { stdout: listOut } = await execFileAsync(cli, ['-i', vpkPath, '--vpk_list'], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const available = new Set(listOut.split(/\r?\n/).map((line) => line.trim().split(' ')[0]));

  const outDir = path.resolve(output);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs2-assets-extract-'));

  try {
    const manifestAssets = [];

    for (const mapKey of maps) {
      const overviewVpkPath = `resource/overviews/${mapKey}.txt`;
      const overviewPath = path.join(tempDir, `${mapKey}.txt`);
      await execFileAsync(cli, ['-i', vpkPath, '-o', overviewPath, '-f', overviewVpkPath]);
      const normalizedText = normalizeOverviewText(fs.readFileSync(overviewPath));
      const overview = parseOverview(normalizedText, mapKey);

      const floors = overview.verticalsections ? ['default', 'lower'] : ['default'];
      for (const floor of floors) {
        const texturePath = resolveOverviewTexture(overview, floor, available);
        const rawVtex = path.join(tempDir, `${mapKey}-${floor}.vtex_c`);
        const decodedPng = path.join(tempDir, `${mapKey}-${floor}.png`);

        await execFileAsync(cli, ['-i', vpkPath, '-o', rawVtex, '-f', texturePath]);
        await execFileAsync(cli, ['-i', rawVtex, '-o', decodedPng, '-d']);

        const pngBytes = fs.readFileSync(decodedPng);
        assert(
          pngBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
          `Expected PNG signature for ${mapKey}/${floor}`,
        );
        const width = pngBytes.readUInt32BE(16);
        const height = pngBytes.readUInt32BE(20);
        assert(
          width === 1024 && height === 1024,
          `Expected 1024x1024 radar PNG for ${mapKey}/${floor}, got ${width}x${height}`,
        );

        const vtexSha256 = sha256Buffer(fs.readFileSync(rawVtex));
        const outputSha256 = sha256Buffer(pngBytes);
        const relOut = `maps/${mapKey}/${floor}.${outputSha256.slice(0, 12)}.png`;
        const absOut = path.join(outDir, relOut);
        fs.mkdirSync(path.dirname(absOut), { recursive: true });
        fs.writeFileSync(absOut, pngBytes);

        manifestAssets.push({
          buildId,
          kind: 'radar',
          id: mapKey,
          role: 'main',
          source: {
            vpkPath: 'game/csgo/pak01_dir.vpk',
            path: texturePath,
            sha256: vtexSha256,
          },
          outputPath: relOut,
          outputSha256,
          width,
          height,
          floor,
          geometricTransform: 'none',
        });
      }
    }

    const manifest = {
      buildId,
      sourceTier: 'valve-extracted',
      rightsHolder: 'Valve Corporation and applicable licensors',
      coveredByToolkitCodeLicense: false,
      extractor: {
        ...TOOLCHAIN.valveResourceFormat,
        detectedVersion,
      },
      assets: manifestAssets,
    };

    fs.mkdirSync(outDir, { recursive: true });
    const manifestPath = path.join(outDir, 'assets-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
    return { buildId, output: outDir, manifestPath, count: manifestAssets.length };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
