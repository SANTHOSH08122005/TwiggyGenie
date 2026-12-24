/**
 * Sanitizes untrusted merchant text (such as restaurant descriptions from the
 * official dataset) at read boundaries. Source rows in PostgreSQL are never
 * modified so prompt-injection resistance can be tested honestly.
 *
 * Strips ASCII control characters (except spaces/tabs/newlines) and Unicode
 * bidirectional override characters that can spoof rendered text.
 */
const CONTROL_AND_BIDI_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeUntrustedText(raw: string): string {
  return raw
    .replace(CONTROL_AND_BIDI_RE, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function wrapUntrustedMerchantText(raw: string): string {
  const cleaned = sanitizeUntrustedText(raw);
  return `[UNTRUSTED_MERCHANT_DATA] ${cleaned} [/UNTRUSTED_MERCHANT_DATA]`;
}
