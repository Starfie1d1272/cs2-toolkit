import { createServer, type Server } from 'node:http';
import { captureGsiTimestamps } from './clock.js';
import { parseGsiPayload, sanitizeGsiPayload } from './parse.js';
import { verifyGsiToken } from './token.js';
import type { GsiParseResult } from './types.js';

export const DEFAULT_GSI_HOST = '127.0.0.1';
export const DEFAULT_GSI_MAX_BODY_BYTES = 65536;
export const DEFAULT_GSI_REQUEST_TIMEOUT_MS = 5000;

export type GsiReceiverAuthOptions = { token: string } | { mode: 'none' };

export interface GsiReceiverFrame {
  seq: number;
  result: GsiParseResult;
  rawPayload: Record<string, unknown>;
  receivedAt: string;
  receivedMonotonicNs: bigint;
}

export interface GsiRejectInfo {
  statusCode: number;
  reason: string;
}

export interface CreateGsiReceiverOptions {
  host?: string;
  port?: number;
  path?: string;
  auth: GsiReceiverAuthOptions;
  maxBodyBytes?: number;
  requestTimeoutMs?: number;
  /** Short fire-and-forget local callback invoked after sending HTTP 204. */
  onFrame: (frame: GsiReceiverFrame) => void;
  /** Short fire-and-forget local callback invoked after sending a 4xx rejection response. */
  onReject?: (info: GsiRejectInfo) => void;
  /** Synchronous error handler for throws or rejected Promises from `onFrame` or `onReject`. Defaults to `console.error`. */
  onError?: (error: unknown, source: 'onFrame' | 'onReject') => void;
}

export interface GsiReceiver {
  readonly server: Server;
  listen(): Promise<{ host: string; port: number }>;
  close(): Promise<void>;
  accepted(): number;
  rejected(): number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateAuthOptions(auth: GsiReceiverAuthOptions): string | null {
  if (typeof auth !== 'object' || auth === null) {
    throw new TypeError('GSI receiver requires explicit auth: { token } or { mode: "none" }');
  }
  if ('mode' in auth && auth.mode === 'none') {
    return null;
  }
  if ('token' in auth && typeof auth.token === 'string' && auth.token.length > 0) {
    return auth.token;
  }
  throw new TypeError('GSI receiver auth must be { token: "<non-empty>" } or { mode: "none" }');
}

function reportCallbackError(
  err: unknown,
  source: 'onFrame' | 'onReject',
  onError?: (error: unknown, source: 'onFrame' | 'onReject') => void,
): void {
  if (onError) {
    try {
      onError(err, source);
    } catch {
      // Never allow onError itself to crash the receiver
    }
  } else {
    console.error(`[gsi] Unhandled error in ${source}:`, err);
  }
}

function invokeCallback(
  fn: (() => unknown) | undefined,
  source: 'onFrame' | 'onReject',
  onError?: (error: unknown, source: 'onFrame' | 'onReject') => void,
): void {
  if (!fn) return;
  try {
    const result: unknown = fn();
    if (
      result !== null &&
      (typeof result === 'object' || typeof result === 'function') &&
      typeof (result as { then?: unknown }).then === 'function'
    ) {
      void (result as PromiseLike<unknown>).then(undefined, (err: unknown) => {
        reportCallbackError(err, source, onError);
      });
    }
  } catch (err) {
    reportCallbackError(err, source, onError);
  }
}

export function createGsiReceiver(options: CreateGsiReceiverOptions): GsiReceiver {
  const expectedToken = validateAuthOptions(options.auth);
  const host = options.host ?? DEFAULT_GSI_HOST;
  const requestedPort = options.port ?? 0;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_GSI_MAX_BODY_BYTES;
  const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_GSI_REQUEST_TIMEOUT_MS;
  const targetPaths = options.path !== undefined ? [options.path] : ['/', '/gsi'];

  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new RangeError(`maxBodyBytes must be a positive integer, got ${maxBodyBytes}`);
  }
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new RangeError(`requestTimeoutMs must be a positive integer, got ${requestTimeoutMs}`);
  }

  let acceptedCount = 0;
  let rejectedCount = 0;

  const server = createServer((req, res) => {
    const reject = (statusCode: number, reason: string) => {
      rejectedCount += 1;
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(statusCode).end();
      }
      invokeCallback(
        options.onReject ? () => options.onReject!({ statusCode, reason }) : undefined,
        'onReject',
        options.onError,
      );
    };

    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, accepted: acceptedCount, rejected: rejectedCount }));
      return;
    }

    if (req.method !== 'POST') {
      reject(405, 'method_not_allowed');
      return;
    }

    if (!targetPaths.includes(urlPath)) {
      reject(404, 'not_found');
      return;
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      reject(408, 'request_timeout');
      req.socket?.destroy();
    }, requestTimeoutMs);
    timer.unref?.();

    const cleanup = () => {
      clearTimeout(timer);
    };

    req.on('close', cleanup);

    req.on('error', () => {
      if (finished) return;
      finished = true;
      cleanup();
    });

    req.on('data', (chunk: Buffer) => {
      if (finished) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        finished = true;
        cleanup();
        reject(413, 'body_too_large');
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (finished) return;
      finished = true;
      cleanup();

      let raw: unknown;
      try {
        raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        reject(400, 'invalid_json');
        return;
      }

      if (!isPlainObject(raw)) {
        reject(400, 'invalid_root');
        return;
      }

      if (expectedToken !== null) {
        const authBlock = raw.auth;
        const providedToken =
          isPlainObject(authBlock) && typeof authBlock.token === 'string'
            ? authBlock.token
            : undefined;
        if (!verifyGsiToken(providedToken, expectedToken)) {
          reject(401, 'unauthorized');
          return;
        }
      }

      const rawPayload = sanitizeGsiPayload(raw);
      const result = parseGsiPayload(rawPayload);
      const { receivedAt, receivedMonotonicNs } = captureGsiTimestamps();
      const seq = acceptedCount;
      acceptedCount += 1;

      res.writeHead(204).end();
      invokeCallback(
        () =>
          options.onFrame({
            seq,
            result,
            rawPayload,
            receivedAt,
            receivedMonotonicNs,
          }),
        'onFrame',
        options.onError,
      );
    });
  });

  server.requestTimeout = requestTimeoutMs;

  return {
    server,
    listen: () =>
      new Promise((resolve, reject) => {
        const onError = (err: Error) => {
          server.off('listening', onListening);
          reject(err);
        };
        const onListening = () => {
          server.off('error', onError);
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            resolve({ host: addr.address, port: addr.port });
          } else {
            resolve({ host, port: requestedPort });
          }
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(requestedPort, host);
      }),
    close: () =>
      new Promise((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
    accepted: () => acceptedCount,
    rejected: () => rejectedCount,
  };
}
