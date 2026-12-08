import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureGsiTimestamps,
  createGsiReceiver,
  generateGsiToken,
  verifyGsiToken,
  type GsiReceiver,
  type GsiReceiverFrame,
  type GsiRejectInfo,
} from '../src/node.js';

describe('token & clock utilities', () => {
  it('generates hex tokens and verifies in constant time', () => {
    const token = generateGsiToken(16);
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(verifyGsiToken(token, token)).toBe(true);
    expect(verifyGsiToken('short', token)).toBe(false);
    expect(verifyGsiToken(undefined, token)).toBe(false);
    expect(verifyGsiToken(token, '')).toBe(false);
  });

  it('captures ISO wall-clock and bigint monotonic nanoseconds', () => {
    const ts = captureGsiTimestamps(new Date('2026-11-30T00:00:00.000Z'));
    expect(ts.receivedAt).toBe('2026-11-30T00:00:00.000Z');
    expect(typeof ts.receivedMonotonicNs).toBe('bigint');
  });
});

describe('createGsiReceiver', () => {
  const receivers: GsiReceiver[] = [];

  afterEach(async () => {
    while (receivers.length > 0) {
      await receivers.pop()!.close();
    }
  });

  it('serves /health, enforces token, size limit, paths, JSON/root checks, and delivers sanitized rawPayload + L2 frames', async () => {
    const frames: GsiReceiverFrame[] = [];
    const rejects: GsiRejectInfo[] = [];
    const token = generateGsiToken();

    const receiver = createGsiReceiver({
      auth: { token },
      maxBodyBytes: 512,
      onFrame: (frame) => frames.push(frame),
      onReject: (info) => rejects.push(info),
    });
    receivers.push(receiver);

    const { host, port } = await receiver.listen();
    const baseUrl = `http://${host}:${port}`;

    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, accepted: 0, rejected: 0 });

    const getRootRes = await fetch(baseUrl);
    expect(getRootRes.status).toBe(405);

    const wrongPathRes = await fetch(`${baseUrl}/other`, {
      method: 'POST',
      body: JSON.stringify({ auth: { token } }),
    });
    expect(wrongPathRes.status).toBe(404);

    const postHealthRes = await fetch(`${baseUrl}/health`, {
      method: 'POST',
      body: JSON.stringify({ auth: { token } }),
    });
    expect(postHealthRes.status).toBe(404);

    const badTokenRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ auth: { token: 'wrong' }, provider: { appid: 730 } }),
    });
    expect(badTokenRes.status).toBe(401);

    const badJsonRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    expect(badJsonRes.status).toBe(400);

    const arrayRootRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([1, 2, 3]),
    });
    expect(arrayRootRes.status).toBe(400);

    const tooLargeRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ auth: { token }, pad: 'x'.repeat(600) }),
    });
    expect(tooLargeRes.status).toBe(413);

    // Valid JSON object with single bad field + unknown field -> L2 degraded, still 204, rawPayload keeps unknown field without auth
    const degradedRes = await fetch(`${baseUrl}/gsi`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        auth: { token },
        provider: { name: 123, appid: 730 },
        custom_valve_field: 'preserved',
      }),
    });
    expect(degradedRes.status).toBe(204);

    // Two identical consecutive heartbeats -> both delivered (no deduplication)
    const hbPayload = JSON.stringify({ auth: { token }, round: { phase: 'live' } });
    const hb1 = await fetch(baseUrl, { method: 'POST', body: hbPayload });
    const hb2 = await fetch(baseUrl, { method: 'POST', body: hbPayload });
    expect(hb1.status).toBe(204);
    expect(hb2.status).toBe(204);

    expect(receiver.accepted()).toBe(3);
    expect(receiver.rejected()).toBe(7);
    expect(rejects.map((r) => r.statusCode)).toEqual([405, 404, 404, 401, 400, 400, 413]);

    expect(frames).toHaveLength(3);
    expect(frames[0]!.seq).toBe(0);
    expect(frames[0]!.result.ok).toBe(true);
    if (frames[0]!.result.ok) {
      expect(frames[0]!.result.coverage.provider).toBe('degraded');
      expect(frames[0]!.result.payload.provider?.appid).toBe(730);
    }
    expect('auth' in frames[0]!.rawPayload).toBe(false);
    expect(frames[0]!.rawPayload.custom_valve_field).toBe('preserved');
    expect(typeof frames[0]!.receivedAt).toBe('string');
    expect(typeof frames[0]!.receivedMonotonicNs).toBe('bigint');

    expect(frames[1]!.seq).toBe(1);
    expect(frames[2]!.seq).toBe(2);
  });

  it('isolates synchronous errors thrown in onFrame and onReject via onError', async () => {
    const errors: Array<{ source: string; message: string }> = [];
    const seenSeqs: number[] = [];

    const receiver = createGsiReceiver({
      auth: { mode: 'none' },
      path: '/custom',
      onFrame: (frame) => {
        seenSeqs.push(frame.seq);
        if (frame.seq === 0) throw new Error('boom-frame');
      },
      onReject: () => {
        throw new Error('boom-reject');
      },
      onError: (err, source) => {
        errors.push({ source, message: (err as Error).message });
      },
    });
    receivers.push(receiver);

    const { host, port } = await receiver.listen();
    const baseUrl = `http://${host}:${port}`;

    const r404 = await fetch(baseUrl, { method: 'POST', body: '{}' });
    expect(r404.status).toBe(404);

    const r1 = await fetch(`${baseUrl}/custom`, {
      method: 'POST',
      body: JSON.stringify({ map: { name: 'de_dust2' } }),
    });
    expect(r1.status).toBe(204);

    const r2 = await fetch(`${baseUrl}/custom`, {
      method: 'POST',
      body: JSON.stringify({ map: { name: 'de_mirage' } }),
    });
    expect(r2.status).toBe(204);

    expect(seenSeqs).toEqual([0, 1]);
    expect(errors).toEqual([
      { source: 'onReject', message: 'boom-reject' },
      { source: 'onFrame', message: 'boom-frame' },
    ]);
  });

  it('isolates async Promise rejections returned by onFrame and onReject via onError', async () => {
    const errors: Array<{ source: string; message: string }> = [];
    const seenSeqs: number[] = [];

    const receiver = createGsiReceiver({
      auth: { mode: 'none' },
      onFrame: async (frame) => {
        seenSeqs.push(frame.seq);
        if (frame.seq === 0) {
          throw new Error('async-boom-frame');
        }
      },
      onReject: async () => {
        throw new Error('async-boom-reject');
      },
      onError: (err, source) => {
        errors.push({ source, message: (err as Error).message });
      },
    });
    receivers.push(receiver);

    const { host, port } = await receiver.listen();
    const baseUrl = `http://${host}:${port}`;

    const r404 = await fetch(`${baseUrl}/missing`, { method: 'POST', body: '{}' });
    expect(r404.status).toBe(404);

    const r1 = await fetch(`${baseUrl}/gsi`, {
      method: 'POST',
      body: JSON.stringify({ map: { name: 'de_dust2' } }),
    });
    expect(r1.status).toBe(204);

    const r2 = await fetch(`${baseUrl}/gsi`, {
      method: 'POST',
      body: JSON.stringify({ map: { name: 'de_mirage' } }),
    });
    expect(r2.status).toBe(204);

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(seenSeqs).toEqual([0, 1]);
    expect(errors).toEqual([
      { source: 'onReject', message: 'async-boom-reject' },
      { source: 'onFrame', message: 'async-boom-frame' },
    ]);
  });

  it('logs callback errors via console.error when onError is omitted', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const receiver = createGsiReceiver({
        auth: { mode: 'none' },
        onFrame: () => {
          throw new Error('unhandled-frame-err');
        },
      });
      receivers.push(receiver);

      const { host, port } = await receiver.listen();
      const res = await fetch(`http://${host}:${port}/gsi`, {
        method: 'POST',
        body: JSON.stringify({ map: { name: 'de_ancient' } }),
      });
      expect(res.status).toBe(204);
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(errSpy.mock.calls[0]?.[0]).toContain('onFrame');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('terminates slow partial POST requests on timeout, accepts subsequent frames, and closes cleanly', async () => {
    const frames: GsiReceiverFrame[] = [];
    const rejects: GsiRejectInfo[] = [];

    const receiver = createGsiReceiver({
      auth: { mode: 'none' },
      requestTimeoutMs: 100,
      onFrame: (frame) => frames.push(frame),
      onReject: (info) => rejects.push(info),
    });
    receivers.push(receiver);

    const { host, port } = await receiver.listen();

    await new Promise<void>((resolve, reject) => {
      const socket = net.connect({ host, port }, () => {
        socket.write(
          `POST /gsi HTTP/1.1\r\nHost: ${host}:${port}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"partial":`,
        );
      });
      socket.resume();
      socket.on('close', () => resolve());
      socket.on('error', () => resolve());
      setTimeout(() => reject(new Error('slow socket did not close on timeout')), 2000);
    });

    expect(rejects).toEqual([{ statusCode: 408, reason: 'request_timeout' }]);

    const okRes = await fetch(`http://${host}:${port}/gsi`, {
      method: 'POST',
      body: JSON.stringify({ round: { phase: 'live' } }),
    });
    expect(okRes.status).toBe(204);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.result.ok).toBe(true);

    await expect(receiver.close()).resolves.toBeUndefined();
  });
});
