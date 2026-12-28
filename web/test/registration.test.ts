import { describe, expect, it, vi } from 'vitest';
import {
  nextSyncStatus,
  registrationStep,
  reminderHealth,
  ServerError,
  serverError,
  syncRegistration,
  testWithRepair,
  type SyncDeps,
} from '../src/registration';

describe('registrationStep', () => {
  const base = { permission: 'granted' as const, subscribed: true, gone: false, renewed: false };
  it('renews a missing or dead registration, once', () => {
    expect(registrationStep(base)).toBe('ok');
    expect(registrationStep({ ...base, subscribed: false })).toBe('renew');
    expect(registrationStep({ ...base, gone: true })).toBe('renew');
    expect(registrationStep({ ...base, gone: true, renewed: true })).toBe('expired');
  });
  it('never renews without permission', () => {
    expect(registrationStep({ ...base, permission: 'denied', subscribed: false })).toBe('blocked');
    expect(registrationStep({ ...base, permission: 'default', gone: true })).toBe('blocked');
  });
});

describe('syncRegistration', () => {
  function deps(over: Partial<SyncDeps<string>> = {}) {
    return {
      permission: vi.fn(() => 'granted' as NotificationPermission),
      getSubscription: vi.fn(async (): Promise<string | null> => 'old'),
      send: vi.fn(async (sub: string) => ({ gone: sub === 'old' })),
      renew: vi.fn(async (_old: string | null) => 'new'),
      ...over,
    };
  }
  it('leaves a working registration alone', async () => {
    const d = deps({ send: vi.fn(async () => ({ gone: false })) });
    expect(await syncRegistration(d)).toBe(false);
    expect(d.renew).not.toHaveBeenCalled();
  });
  it('replaces a dead one and syncs the new one', async () => {
    const d = deps();
    expect(await syncRegistration(d)).toBe(true);
    expect(d.renew).toHaveBeenCalledWith('old');
    expect(d.send.mock.calls.map((c) => c[0])).toEqual(['old', 'new']);
  });
  it('creates a missing one', async () => {
    const d = deps({ getSubscription: vi.fn(async () => null) });
    expect(await syncRegistration(d)).toBe(true);
    expect(d.send.mock.calls.map((c) => c[0])).toEqual(['new']);
  });
  it('does not loop when the new one is dead too', async () => {
    const d = deps({ send: vi.fn(async () => ({ gone: true })) });
    await expect(syncRegistration(d)).rejects.toMatchObject({ problem: 'expired', retryable: false });
    expect(d.renew).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledTimes(2);
  });
  it('reports blocked notifications, after still sending the state it can', async () => {
    const d = deps({ permission: vi.fn(() => 'denied' as NotificationPermission) });
    await expect(syncRegistration(d)).rejects.toMatchObject({ problem: 'blocked' });
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.renew).not.toHaveBeenCalled();
  });
  it('keeps a plain server failure apart from a failed renewal', async () => {
    const down = new ServerError('down');
    await expect(syncRegistration(deps({ send: vi.fn(async () => { throw down; }) }))).rejects.toBe(down);
    await expect(syncRegistration(deps({ renew: vi.fn(async () => { throw down; }) })))
      .rejects.toMatchObject({ problem: 'expired', retryable: true });
    await expect(syncRegistration(deps({ renew: vi.fn(async () => { throw new Error('push service error'); }) })))
      .rejects.toMatchObject({ problem: 'expired', retryable: false });
  });
});

describe('testWithRepair', () => {
  const gone = new ServerError('gone', 410, 'push-gone');
  it('repairs once and tries again', async () => {
    const test = vi.fn().mockRejectedValueOnce(gone).mockResolvedValue(undefined);
    const sync = vi.fn(async () => undefined);
    await testWithRepair(test, sync);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(test).toHaveBeenCalledTimes(2);
  });
  it('gives up after one repair and reports the real result', async () => {
    const test = vi.fn().mockRejectedValue(gone);
    const sync = vi.fn(async () => undefined);
    await expect(testWithRepair(test, sync)).rejects.toBe(gone);
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('does not repair when the push service refused for another reason', async () => {
    const refused = new ServerError('refused', 502, 'push-refused');
    const sync = vi.fn(async () => undefined);
    await expect(testWithRepair(vi.fn().mockRejectedValue(refused), sync)).rejects.toBe(refused);
    expect(sync).not.toHaveBeenCalled();
  });
});

describe('serverError', () => {
  it('shows the reason, or says the server is not responding behind its address', () => {
    expect(serverError(502, { error: 'push refused', code: 'push-refused' })).toMatchObject({ message: 'Server: push refused', code: 'push-refused' });
    expect(serverError(502, null).message).toMatch(/isn’t responding behind its address/);
    expect(serverError(500, null).message).toBe('Server responded 500');
  });
});

describe('sync status', () => {
  const broken = { registration: { problem: 'expired' as const, message: 'x' } };
  it('works with a status stored by an older version', () => {
    expect(reminderHealth({})).toBe('ok');
    expect(reminderHealth({ lastOkAt: '1', lastErrorAt: '2', lastError: 'x' })).toBe('server');
    expect(reminderHealth({ lastOkAt: '3', lastErrorAt: '2' })).toBe('ok');
  });
  it('does not call a dead registration fixed just because the server answered', () => {
    expect(reminderHealth(nextSyncStatus(broken, { type: 'contact' }, 'now'))).toBe('registration');
    expect(reminderHealth(nextSyncStatus(broken, { type: 'contact-failed', message: 'y' }, 'now'))).toBe('registration');
    expect(reminderHealth(nextSyncStatus(broken, { type: 'registered', renewed: false }, 'now'))).toBe('ok');
  });
  it('keeps a refused test until a renewal or a successful test', () => {
    const refused = nextSyncStatus({}, { type: 'registration-failed', problem: 'refused', message: 'x' }, 'now');
    expect(reminderHealth(nextSyncStatus(refused, { type: 'registered', renewed: false }, 'now'))).toBe('registration');
    expect(reminderHealth(nextSyncStatus(refused, { type: 'registered', renewed: true }, 'now'))).toBe('ok');
    expect(reminderHealth(nextSyncStatus(refused, { type: 'push-ok' }, 'now'))).toBe('ok');
  });
});
