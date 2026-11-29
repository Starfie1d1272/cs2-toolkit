import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..', '..');

let cachedPrettierConfig = null;

function getRootPrettierConfig() {
  if (!cachedPrettierConfig) {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    cachedPrettierConfig = pkg.prettier ?? {};
  }
  return cachedPrettierConfig;
}

export function sortKeysDeep(val) {
  if (Array.isArray(val)) return val.map(sortKeysDeep);
  if (val !== null && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = sortKeysDeep(val[k]);
    }
    return out;
  }
  return val;
}

export function canonicalJson(val) {
  return JSON.stringify(sortKeysDeep(val));
}

export function sha256Hex(val) {
  const input = typeof val === 'string' ? val : canonicalJson(val);
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export async function formatWithRootPrettier(relPath, content) {
  const parser = relPath.endsWith('.ts') ? 'typescript' : 'json';
  return prettier.format(content, { ...getRootPrettierConfig(), parser });
}
