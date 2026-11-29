import { afterEach, describe, expect, it } from 'vitest';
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

  it('serves /health, enforces token, size limit, JSON/root checks, and delivers sanitized L2 frames', async () => {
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

    // Valid JSON object with single bad field -> L2 degraded, still 204!
    const degradedRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ auth: { token }, provider: { name: 123, appid: 730 } }),
    });
    expect(degradedRes.status).toBe(204);

    // Second valid frame -> seq increments to 1
    const okRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ auth: { token }, round: { phase: 'live' } }),
    });
    expect(okRes.status).toBe(204);

    expect(receiver.accepted()).toBe(2);
    expect(receiver.rejected()).toBe(5);
    expect(rejects.map((r) => r.statusCode)).toEqual([405, 401, 400, 400, 413]);

    expect(frames).toHaveLength(2);
    expect(frames[0]!.seq).toBe(0);
    expect(frames[0]!.result.ok).toBe(true);
    expect(frames[0]!.result.coverage.provider).toBe('degraded');
    expect(frames[0]!.result.payload?.provider?.appid).toBe(730);
    expect('auth' in (frames[0]!.result.payload as Record<string, unknown>)).toBe(false);
    expect(typeof frames[0]!.receivedAt).toBe('string');
    expect(typeof frames[0]!.receivedMonotonicNs).toBe('bigint');

    expect(frames[1]!.seq).toBe(1);
    expect(frames[1]!.result.payload?.round?.phase).toBe('live');
  });

  it('supports explicit { mode: "none" } auth', async () => {
    const frames: GsiReceiverFrame[] = [];
    const receiver = createGsiReceiver({
      auth: { mode: 'none' },
      onFrame: (frame) => frames.push(frame),
    });
    receivers.push(receiver);

    const { host, port } = await receiver.listen();
    const res = await fetch(`http://${host}:${port}`, {
      method: 'POST',
      body: JSON.stringify({ map: { name: 'de_dust2' } }),
    });
    expect(res.status).toBe(204);
    expect(frames[0]!.result.payload?.map?.name).toBe('de_dust2');
  });
});
