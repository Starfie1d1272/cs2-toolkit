#!/usr/bin/env node
import { extractAssets, TOOLCHAIN } from './extract.mjs';
import { syncAssets } from './sync.mjs';

function usage() {
  return [
    'Usage: cs2-assets <command> [options]',
    '',
    'Commands:',
    '  sync      Copy packaged or extracted CS2 radar maps and icons into a target directory',
    '  extract   Extract and verify CS2 radar overview PNGs only (not weapon/item SVGs) from local VPKs',
    '',
    'sync options:',
    '  --profile <radar|competitive>   Asset subset to sync (required)',
    '  --target <dir>                  Target output directory (required)',
    '  --source <dir>                  Source directory with manifest.json (defaults to packaged files/)',
    '  --manifest-out <path>           Optional custom output path for synced manifest.json',
    '  --clean                         Remove existing maps/ and icons/ in target before syncing',
    '',
    'extract options (radar overview PNGs only):',
    '  --cs2-root <dir>                Counter-Strike 2 installation directory (reads appmanifest_730.acf buildid)',
    '  --vpk <pak01_dir.vpk>           Direct path to pak01_dir.vpk',
    '  --steam-build-id <id>           Numeric Steam build ID (required with --vpk or when appmanifest_730.acf is absent)',
    '  --output <dir>                  Output directory (writes assets-manifest.json & runtime manifest.json)',
    '  --cli <path>                    Path to Source2Viewer-CLI (or SOURCE2VIEWER_CLI env)',
    '  --maps <id1,id2,...>            Comma-separated map IDs (defaults to bound build competitive maps)',
    '  --allow-unpinned-cli            Bypass pinned Source2Viewer-CLI version check',
    '',
    `Pinned extractor: ${TOOLCHAIN.valveResourceFormat.tool} ${TOOLCHAIN.valveResourceFormat.version}`,
  ].join('\n');
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg === '--clean' || arg === '--allow-unpinned-cli') {
      flags[arg.slice(2)] = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      flags[arg.slice(2)] = next;
      i++;
      continue;
    }
    throw new Error(`Unexpected argument: ${arg}`);
  }
  return flags;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    console.log(usage());
    return;
  }

  const flags = parseFlags(rest);
  if (flags.help) {
    console.log(usage());
    return;
  }

  if (command === 'sync') {
    const result = syncAssets({
      profile: flags.profile,
      target: flags.target,
      source: flags.source,
      clean: Boolean(flags.clean),
      manifestOut: flags['manifest-out'],
    });
    console.log(
      `Synced profile "${result.profile}" (build ${result.buildId}): ${result.mapsCount} radar PNGs, ${result.iconsCount} icon SVGs (${(result.totalBytes / 1024).toFixed(1)} KB) -> ${result.target}`,
    );
    return;
  }

  if (command === 'extract') {
    const maps = flags.maps
      ? flags.maps
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const result = await extractAssets({
      cs2Root: flags['cs2-root'],
      vpk: flags.vpk,
      steamBuildId: flags['steam-build-id'],
      cli: flags.cli,
      output: flags.output,
      maps,
      allowUnpinnedCli: Boolean(flags['allow-unpinned-cli']),
    });
    const counts = {
      verified: 0,
      'unverified-unknown-build': 0,
      'calibration-mismatch': 0,
    };
    const flagged = [];
    for (const item of result.verificationSummary) {
      counts[item.verificationStatus] = (counts[item.verificationStatus] ?? 0) + 1;
      if (item.verificationStatus !== 'verified') {
        flagged.push(`${item.mapId}/${item.floor} (${item.verificationStatus})`);
      }
    }
    console.log(
      `Extracted ${result.count} radar overview PNGs (radar-only) for build ${result.buildId} -> ${result.output}`,
    );
    console.log(
      `Calibration verification: verified=${counts.verified}, unverified-unknown-build=${counts['unverified-unknown-build']}, calibration-mismatch=${counts['calibration-mismatch']}`,
    );
    if (flagged.length > 0) {
      console.log(`Unverified or mismatched layers: ${flagged.join(', ')}`);
    }
    return;
  }

  throw new Error(`Unknown command "${command}".\n\n${usage()}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
