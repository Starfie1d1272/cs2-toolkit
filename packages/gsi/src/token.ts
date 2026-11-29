import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function generateGsiToken(bytes = 32): string {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new RangeError(`Expected positive integer byte length, got ${bytes}`);
  }
  return randomBytes(bytes).toString('hex');
}

export function verifyGsiToken(provided: string | undefined, expected: string): boolean {
  if (typeof provided !== 'string' || expected.length === 0) {
    return false;
  }
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}
