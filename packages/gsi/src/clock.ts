export interface GsiTimestamps {
  receivedAt: string;
  receivedMonotonicNs: bigint;
}

export function captureGsiTimestamps(now = new Date()): GsiTimestamps {
  return {
    receivedAt: now.toISOString(),
    receivedMonotonicNs: process.hrtime.bigint(),
  };
}
