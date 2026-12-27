#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  REPO_ROOT,
  createSmokeTempRoot,
  packPackage,
  parseSmokeArgs,
  resolveRepoPath,
  run,
} from './lib/smoke-harness.mjs';

const PACKAGES = ['game-data', 'assets', 'radar', 'gsi', 'stats', 'replay'];

const { skipBuild, outDir } = parseSmokeArgs();
const outDirAbs = resolveRepoPath(outDir ?? 'dist');

if (!skipBuild) {
  run('pnpm', ['-r', 'build'], REPO_ROOT);
}

const tmpRoot = createSmokeTempRoot('cs2-toolkit-pack-');
const stagingDir = path.join(tmpRoot, 'tarballs');
try {
  // Pack each package exactly once into a private staging directory. Package-specific tarball
  // whitelists stay authoritative in the per-package smokes below, which re-verify the very same
  // tarballs from --tarballs-dir.
  fs.mkdirSync(stagingDir, { recursive: true });
  for (const name of PACKAGES) {
    const tarball = packPackage(
      path.join(REPO_ROOT, 'packages', name),
      path.join(tmpRoot, 'pack', name),
      { isAllowedEntry: () => true },
    );
    fs.renameSync(tarball.tgzPath, path.join(stagingDir, tarball.tgzName));
  }

  for (const name of PACKAGES) {
    const output = run(
      process.execPath,
      [
        path.join(REPO_ROOT, 'scripts', `smoke-${name}.mjs`),
        '--skip-build',
        '--tarballs-dir',
        stagingDir,
      ],
      REPO_ROOT,
    );
    process.stdout.write(output);
  }

  // Publish only after every package smoke passed, replacing stale artifacts of the same package.
  fs.mkdirSync(outDirAbs, { recursive: true });
  for (const name of PACKAGES) {
    const tgzName = fs
      .readdirSync(stagingDir)
      .find((entry) => entry.startsWith(`cs2-toolkit-${name}-`) && entry.endsWith('.tgz'));
    if (!tgzName) {
      throw new Error(`Missing staged tarball for ${name} in ${stagingDir}`);
    }
    for (const existing of fs.readdirSync(outDirAbs)) {
      if (existing.startsWith(`cs2-toolkit-${name}-`) && existing.endsWith('.tgz')) {
        fs.rmSync(path.join(outDirAbs, existing));
      }
    }
    const destPath = path.join(outDirAbs, tgzName);
    fs.copyFileSync(path.join(stagingDir, tgzName), destPath);
    console.log(`Published ${path.relative(REPO_ROOT, destPath)}`);
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
