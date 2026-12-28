import type { DeviceRecord } from './store';

/** What happened when a notification was handed to the browser's push service. */
export type PushResult =
  | { ok: true }
  /** The registration no longer exists: only the app can fix this, by subscribing again. */
  | { ok: false; reason: 'gone' }
  /** Any other failure. `status` is missing when the push service couldn't be reached. */
  | { ok: false; reason: 'refused'; status?: number };

/** Push services answer 404 or 410 for a registration that will never work again. */
export function pushFailure(status: number | undefined): PushResult {
  return status === 404 || status === 410 ? { ok: false, reason: 'gone' } : { ok: false, reason: 'refused', status };
}

/** A dead registration stays dead when the app sends the same one again; only a new endpoint clears it. */
export function pushGoneAfterSync(
  prev: Pick<DeviceRecord, 'subscription' | 'pushGone'> | undefined,
  endpoint: string,
): boolean {
  return Boolean(prev?.pushGone && prev.subscription.endpoint === endpoint);
}

/** HTTP answer of the "send test" route. `error` is shown to the user, `code` is for the app. */
export function testResponse(result: PushResult): { status: number; body: Record<string, unknown> } {
  if (result.ok) return { status: 200, body: { ok: true } };
  if (result.reason === 'gone') {
    return {
      status: 410,
      body: { ok: false, code: 'push-gone', error: 'this device’s notification registration has expired' },
    };
  }
  return {
    status: 502,
    body: {
      ok: false,
      code: 'push-refused',
      pushStatus: result.status,
      error: result.status
        ? `the push service refused the notification (status ${result.status})`
        : 'the server couldn’t reach the push service',
    },
  };
}
