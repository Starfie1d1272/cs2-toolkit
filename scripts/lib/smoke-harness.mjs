import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

const REQUIRED_LICENSE_ENTRIES = ['package/LICENSE-MIT', 'package/LICENSE-APACHE'];

export function run(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Parses the shared smoke CLI contract: `--skip-build`, `--out-dir <dir>`, `--tarballs-dir <dir>`.
 */
export function parseSmokeArgs(argv = process.argv.slice(2)) {
  const valueOf = (flag) => {
    const index = argv.indexOf(flag);
    return index !== -1 ? (argv[index + 1] ?? null) : null;
  };
  return {
    skipBuild: argv.includes('--skip-build'),
    outDir: valueOf('--out-dir'),
    tarballsDir: valueOf('--tarballs-dir'),
  };
}

export function createSmokeTempRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function resolveRepoPath(relPath) {
  return path.resolve(REPO_ROOT, relPath);
}

export function resolveExistingTarball(tarballsDir, filePrefix) {
  const dir = resolveRepoPath(tarballsDir);
  if (!fs.existsSync(dir)) {
    throw new Error(`Tarballs directory does not exist: ${dir}`);
  }
  const matches = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(filePrefix) && name.endsWith('.tgz'));
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly 1 tarball matching "${filePrefix}*.tgz" in ${dir}, found: ${matches.join(', ') || '(none)'}`,
    );
  }
  return path.join(dir, matches[0]);
}

/**
 * Validates a packed tarball: file whitelist, license presence, and zero `workspace:` residue
 * in the packed package.json. Returns the tarball metadata shared by every package smoke.
 */
export function verifyTarball(tgzPath, options = {}) {
  const { isAllowedEntry, requiredEntries = [], forbiddenEntryPattern = null } = options;
  if (typeof isAllowedEntry !== 'function') {
    throw new Error('verifyTarball requires an isAllowedEntry(relPath) whitelist predicate.');
  }

  const tgzName = path.basename(tgzPath);
  const cwd = path.dirname(tgzPath);
  const tarList = run('tar', ['-tzf', tgzPath], cwd).trim().split('\n').filter(Boolean);

  for (const entry of tarList) {
    const rel = entry.replace(/^package\//, '');
    if (!isAllowedEntry(rel)) {
      throw new Error(`Unexpected file in tarball ${tgzName}: ${entry}`);
    }
    if (forbiddenEntryPattern?.test(rel)) {
      throw new Error(`Forbidden file in tarball ${tgzName}: ${entry}`);
    }
  }

  for (const required of [...REQUIRED_LICENSE_ENTRIES, ...requiredEntries]) {
    if (!tarList.includes(required)) {
      throw new Error(`Tarball ${tgzName} is missing required file: ${required}`);
    }
  }

  const packedPackage = JSON.parse(run('tar', ['-xOzf', tgzPath, 'package/package.json'], cwd));
  for (const field of DEPENDENCY_FIELDS) {
    for (const [dep, spec] of Object.entries(packedPackage[field] ?? {})) {
      if (typeof spec === 'string' && spec.startsWith('workspace:')) {
        throw new Error(`Tarball ${tgzName} leaked workspace protocol for ${dep}: ${spec}`);
      }
    }
  }

  const bytes = fs.readFileSync(tgzPath);
  return {
    tgzName,
    tgzPath,
    tarList,
    packedPackage,
    tarballBytes: bytes.length,
    tarballSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
}

/**
 * Runs `pnpm pack` exactly once into destDir and validates the produced tarball.
 * destDir must not already contain unrelated `.tgz` files.
 */
export function packPackage(pkgDir, destDir, options = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const packOutput = run('pnpm', ['pack', '--pack-destination', destDir], pkgDir).trim();
  const tgzFiles = fs.readdirSync(destDir).filter((name) => name.endsWith('.tgz'));
  if (tgzFiles.length !== 1) {
    throw new Error(`Expected 1 tarball in ${destDir}, found: ${tgzFiles.join(', ') || '(none)'}`);
  }
  return {
    ...verifyTarball(path.join(destDir, tgzFiles[0]), options),
    packOutput: packOutput.split('\n').pop(),
  };
}

/**
 * Reuses a pre-packed tarball from `--tarballs-dir` when provided, otherwise packs the package.
 */
export function obtainTarball({ pkgDir, destDir, tarballsDir, filePrefix, verifyOptions }) {
  if (tarballsDir) {
    return {
      ...verifyTarball(resolveExistingTarball(tarballsDir, filePrefix), verifyOptions),
      packOutput: null,
    };
  }
  return packPackage(pkgDir, destDir, verifyOptions);
}

/**
 * Creates an isolated temporary consumer project and installs the given tarballs offline.
 */
export function createIsolatedConsumer(
  tmpRoot,
  tarballPaths,
  {
    name = 'external-smoke-consumer',
    installArgs = ['--cache', path.join(tmpRoot, 'npm-cache')],
  } = {},
) {
  const consumerDir = path.join(tmpRoot, 'consumer');
  fs.mkdirSync(consumerDir, { recursive: true });
  fs.writeFileSync(
    path.join(consumerDir, 'package.json'),
    JSON.stringify({ name, private: true, type: 'module' }, null, 2),
  );
  run(
    'npm',
    ['install', '--no-audit', '--no-fund', '--offline', ...installArgs, ...tarballPaths],
    consumerDir,
  );
  return consumerDir;
}

/**
 * Strict `NodeNext` type resolution check against the installed tarballs, using the root `tsc`.
 */
export function runStrictTypecheck(consumerDir, tsSource, compilerOptions = {}) {
  fs.writeFileSync(path.join(consumerDir, 'smoke.ts'), tsSource);
  fs.writeFileSync(
    path.join(consumerDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          lib: ['ES2022', 'DOM'],
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          ...compilerOptions,
        },
        include: ['smoke.ts'],
      },
      null,
      2,
    ),
  );
  run(path.join(REPO_ROOT, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.json'], consumerDir);
}

/**
 * Browser-target bundle check against the installed tarballs, using the root `esbuild`.
 * Returns the bundle output path.
 */
export function runBrowserBundle(consumerDir, entrySource) {
  const entryPath = path.join(consumerDir, 'browser-entry.mjs');
  const outPath = path.join(consumerDir, 'browser-bundle.js');
  fs.writeFileSync(entryPath, entrySource);
  run(
    path.join(REPO_ROOT, 'node_modules', '.bin', 'esbuild'),
    [
      entryPath,
      '--bundle',
      '--platform=browser',
      '--format=esm',
      '--minify',
      `--outfile=${outPath}`,
    ],
    consumerDir,
  );
  return outPath;
}

export function readSourcePackageJson(pkgDir) {
  return JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
}

/**
 * Asserts the source package declares an explicit caret workspace range for an internal
 * dependency and that the packed tarball resolves to exactly that range.
 */
export function assertWorkspaceRangePreserved(pkgDir, packedPackage, dependencyName) {
  const sourceSpec = readSourcePackageJson(pkgDir).dependencies?.[dependencyName];
  if (typeof sourceSpec !== 'string' || !/^workspace:\^\d+\.\d+\.\d+$/.test(sourceSpec)) {
    throw new Error(
      `Expected explicit caret workspace range for ${dependencyName} in source package.json, got: ${sourceSpec}`,
    );
  }
  const expectedPackedRange = sourceSpec.slice('workspace:'.length);
  const packedSpec = packedPackage.dependencies?.[dependencyName];
  if (packedSpec !== expectedPackedRange) {
    throw new Error(
      `Expected packed ${dependencyName} range "${expectedPackedRange}", got: ${packedSpec}`,
    );
  }
}

/**
 * Copies a freshly packed tarball into `--out-dir` so CI artifact uploads and
 * `node22-consumer-smoke` keep consuming `dist/cs2-toolkit-<pkg>-*.tgz`.
 */
export function persistTarball(tarball, outDir) {
  if (!outDir) return null;
  const destPath = path.join(resolveRepoPath(outDir), tarball.tgzName);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(tarball.tgzPath, destPath);
  return path.relative(REPO_ROOT, destPath);
}

export function assertNoNodeBuiltinImports(bundlePath, label) {
  const text = fs.readFileSync(bundlePath, 'utf8');
  if (/node:[a-z]+/i.test(text)) {
    throw new Error(`Browser bundle of ${label} contains a forbidden node:* reference`);
  }
  return text;
}
