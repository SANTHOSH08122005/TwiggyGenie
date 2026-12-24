export const APP_TIMEZONE = "Asia/Kolkata";
export const APP_TIMEZONE_LABEL = "IST";

const FULL_IST_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: APP_TIMEZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const TIME_ONLY_IST_FORMATTER = new Intl.DateTimeFormat("en-IN", {
  timeZone: APP_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a UTC Date or ISO-8601 timestamp deterministically in Asia/Kolkata
 * (IST, UTC+05:30), e.g. "22 Dec 2026, 5:07 PM IST".
 *
 * Stored database timestamps and canonical API ISO fields remain UTC.
 */
export function formatTimestampIst(
  value: Date | string | null | undefined
): string | null {
  const date = toValidDate(value);
  if (!date) return null;
  const formatted = FULL_IST_FORMATTER.format(date).replace(/\b(am|pm)\b/gi, (m) =>
    m.toUpperCase()
  );
  return `${formatted} ${APP_TIMEZONE_LABEL}`;
}

/**
 * Formats only the clock time deterministically in Asia/Kolkata (IST),
 * e.g. "5:07 PM IST".
 */
export function formatTimeOnlyIst(
  value: Date | string | null | undefined
): string | null {
  const date = toValidDate(value);
  if (!date) return null;
  const formatted = TIME_ONLY_IST_FORMATTER.format(date).replace(
    /\b(am|pm)\b/gi,
    (m) => m.toUpperCase()
  );
  return `${formatted} ${APP_TIMEZONE_LABEL}`;
}
