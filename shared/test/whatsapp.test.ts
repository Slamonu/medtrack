import { describe, expect, it } from 'vitest';
import { normalizeWhatsAppNumber } from '../src';

describe('normalizeWhatsAppNumber', () => {
  it('removes spaces, dashes, parentheses and invisible marks', () => {
    expect(normalizeWhatsAppNumber(' +999 (000) 000-001 ')).toBe('+999000000001');
    expect(normalizeWhatsAppNumber('\u202a+999\u00a0000\u2011000001\u202c')).toBe('+999000000001');
  });
  it('allows an empty value', () => {
    expect(normalizeWhatsAppNumber('')).toBe('');
    expect(normalizeWhatsAppNumber('  ')).toBe('');
  });
  it('needs + and 8 to 15 digits', () => {
    expect(normalizeWhatsAppNumber('+99900000')).toBe('+99900000');
    expect(normalizeWhatsAppNumber('+999000000000001')).toBe('+999000000000001');
    for (const bad of ['999000000001', '00999000000001', '+9990000', '+9990000000000001', '+099900000001', '+999abc000001', '++999000000001', '+']) {
      expect(normalizeWhatsAppNumber(bad)).toBeUndefined();
    }
  });
});
