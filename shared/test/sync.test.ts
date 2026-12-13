import { describe, expect, it } from 'vitest';
import { ackLogs, queueLog } from '../src';

describe('pending log reports', () => {
  it('keeps the latest action for a dose', () => {
    let p = queueLog({}, 'm1|2026-12-13|20:00', true);
    p = queueLog(p, 'm1|2026-12-13|20:00', false);
    expect(p).toEqual({ 'm1|2026-12-13|20:00': false });
  });

  it('only forgets what the server confirmed', () => {
    const sent = { a: true, b: true };
    // "b" was undone while the request was in flight: it must still be sent.
    const now = { a: true, b: false, c: true };
    expect(ackLogs(now, sent)).toEqual({ b: false, c: true });
  });
});
