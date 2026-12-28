import { describe, expect, it } from 'vitest';
import { pushFailure, pushGoneAfterSync, testResponse } from '../src/registration';

const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } });

describe('pushGoneAfterSync', () => {
  const dead = { subscription: sub('https://push.example/old'), pushGone: true };
  it('stays set when the app sends the same dead endpoint again', () => {
    expect(pushGoneAfterSync(dead, 'https://push.example/old')).toBe(true);
  });
  it('is cleared by a new endpoint', () => {
    expect(pushGoneAfterSync(dead, 'https://push.example/new')).toBe(false);
  });
  it('is not set for a working or unknown device, or a record stored before the flag existed', () => {
    expect(pushGoneAfterSync(undefined, 'https://push.example/old')).toBe(false);
    expect(pushGoneAfterSync({ subscription: sub('https://push.example/old') }, 'https://push.example/old')).toBe(false);
  });
});

describe('push failures', () => {
  it('only treats 404 and 410 as a dead registration', () => {
    expect(pushFailure(404)).toEqual({ ok: false, reason: 'gone' });
    expect(pushFailure(410)).toEqual({ ok: false, reason: 'gone' });
    expect(pushFailure(403)).toEqual({ ok: false, reason: 'refused', status: 403 });
    expect(pushFailure(undefined)).toEqual({ ok: false, reason: 'refused', status: undefined });
  });
  it('gives the test route a reason', () => {
    expect(testResponse({ ok: true })).toEqual({ status: 200, body: { ok: true } });
    expect(testResponse(pushFailure(410))).toMatchObject({ status: 410, body: { code: 'push-gone', error: expect.stringMatching(/expired/) } });
    expect(testResponse(pushFailure(403))).toMatchObject({ status: 502, body: { code: 'push-refused', pushStatus: 403, error: expect.stringContaining('403') } });
    expect(testResponse(pushFailure(undefined)).body.error).toMatch(/couldn’t reach/);
  });
});
