import { describe, expect, it } from 'vitest';
import type { Medication } from '@medtrack/shared';
import { formatDays } from '../src/dates';
import { checkImport, type ExportFile } from '../src/db';

const file = (med: object): ExportFile => ({
  app: 'medtrack', version: 1, exportedAt: '', logs: [],
  medications: [{ id: 'm1', name: 'Example med', dosage: '', times: ['08:00'], days: [], startDate: '2026-01-01', active: true, createdAt: '', ...med } as Medication],
});

describe('importing medications', () => {
  it('accepts exports with and without an interval', () => {
    expect(() => checkImport(file({}))).not.toThrow();
    expect(() => checkImport(JSON.parse(JSON.stringify(file({ intervalDays: 2 }))))).not.toThrow();
  });
  it('rejects an invalid interval and other files', () => {
    for (const intervalDays of [0, 1, 2.5, '2', null]) expect(() => checkImport(file({ intervalDays }))).toThrow(/nothing was imported/);
    expect(() => checkImport({} as ExportFile)).toThrow(/not a MedTrack export/);
  });
});

describe('formatDays', () => {
  it('describes every kind of schedule', () => {
    expect(formatDays({ days: [], intervalDays: 2 })).toBe('Every other day');
    expect(formatDays({ days: [], intervalDays: 3 })).toBe('Every 3 days');
    expect(formatDays({ days: [] })).toBe('Every day');
    expect(formatDays({ days: [1, 4] }).split(', ')).toHaveLength(2);
  });
});
