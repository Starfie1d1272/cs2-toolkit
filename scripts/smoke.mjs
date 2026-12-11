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

const PACKAGES = ['game-data', 'assets', 'radar', 'gsi', 'stats'];

const { skipBuild, outDir = 'dist' } = parseSmokeArgs();
const outDirAbs = resolveRepoPath(outDir);

if (!skipBuild) {
  run('pnpm', ['-r', 'build'], REPO_ROOT);
}

// Pack each package exactly once. Package-specific tarball whitelists stay authoritative in the
// per-package smokes below, which re-verify the very same tarballs from --tarballs-dir.
const tmpRoot = createSmokeTempRoot('cs2-toolkit-pack-');
try {
  fs.mkdirSync(outDirAbs, { recursive: true });
  for (const name of PACKAGES) {
    const tarball = packPackage(path.join(REPO_ROOT, 'packages', name), path.join(tmpRoot, name), {
      isAllowedEntry: () => true,
    });
    const destPath = path.join(outDirAbs, tarball.tgzName);
    fs.copyFileSync(tarball.tgzPath, destPath);
    console.log(`Packed ${path.relative(REPO_ROOT, destPath)} (${tarball.tarballBytes} bytes)`);
  }
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

for (const name of PACKAGES) {
  const output = run(
    process.execPath,
    [
      path.join(REPO_ROOT, 'scripts', `smoke-${name}.mjs`),
      '--skip-build',
      '--tarballs-dir',
      outDirAbs,
    ],
    REPO_ROOT,
  );
  process.stdout.write(output);
}
