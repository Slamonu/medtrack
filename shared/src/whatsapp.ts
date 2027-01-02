/**
 * Clean up a WhatsApp number typed by a person: "+00 (000) 000-000" becomes "+00000000000".
 * Returns '' if it's empty, or undefined if it isn't an international number (+ and 8 to 15 digits).
 */
export function normalizeWhatsAppNumber(input: string): string | undefined {
  // Also drops the invisible direction marks that come along when copying from a contacts app.
  const n = input.replace(/[\s()\-\u2010-\u2015\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
  if (n === '') return '';
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : undefined;
}
