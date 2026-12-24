const REDACT_SECRET_RE =
  /(AIza[0-9A-Za-z_-]{10,}|AQ\.[0-9A-Za-z._-]{10,}|twg_[0-9A-Za-z_-]{10,}|ses_[0-9A-Za-z_-]{10,}|cfm_[0-9A-Za-z_-]{10,}|Bearer\s+\S+|postgres(?:ql)?:\/\/[^\s"'<>]+)/gi;

const MAX_LOG_MESSAGE_LENGTH = 500;

function collectEnvSecrets(): string[] {
  const rawValues = [
    process.env.GOOGLE_GENERATIVE_AI_API_KEY,
    process.env.DATABASE_URL,
    process.env.DIRECT_URL,
  ];
  const secrets = new Set<string>();

  for (const raw of rawValues) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    secrets.add(trimmed);

    // Also redact embedded DB passwords so partial connection-string errors never leak them.
    try {
      const parsed = new URL(trimmed);
      if (parsed.password && parsed.password.length >= 4) {
        secrets.add(parsed.password);
        secrets.add(decodeURIComponent(parsed.password));
      }
    } catch {
      // Not a URL (e.g., API key); full trimmed value is already added.
    }
  }

  return Array.from(secrets);
}

/**
 * Redacts credentials, tokens, API keys, and PostgreSQL connection strings
 * from error messages before writing them to server logs.
 */
export function redactSecrets(text: string): string {
  let safe = text;
  for (const secret of collectEnvSecrets()) {
    safe = safe.split(secret).join("[REDACTED]");
  }
  safe = safe.replace(REDACT_SECRET_RE, "[REDACTED]");
  return safe.length > MAX_LOG_MESSAGE_LENGTH
    ? `${safe.slice(0, MAX_LOG_MESSAGE_LENGTH)}…`
    : safe;
}

export interface SafeErrorDetails {
  errorName: string;
  errorCode?: string;
  errorMessage?: string;
  statusCode?: number;
  causeName?: string;
  causeCode?: string;
  causeMessage?: string;
}

/**
 * Extracts structured, credential-free diagnostics from an unknown error
 * without dumping raw error objects, headers, request bodies, or stacks.
 */
export function extractSafeError(err: unknown): SafeErrorDetails {
  if (!err || typeof err !== "object") {
    return {
      errorName: typeof err,
      errorMessage: redactSecrets(String(err)),
    };
  }

  const e = err as Record<string, unknown>;
  const cause =
    e.cause && typeof e.cause === "object"
      ? (e.cause as Record<string, unknown>)
      : null;

  const details: SafeErrorDetails = {
    errorName: typeof e.name === "string" ? e.name : "UnknownError",
  };

  if (typeof e.code === "string" || typeof e.code === "number") {
    details.errorCode = String(e.code);
  }
  if (typeof e.message === "string") {
    details.errorMessage = redactSecrets(e.message);
  }
  if (typeof e.statusCode === "number") {
    details.statusCode = e.statusCode;
  } else if (typeof cause?.statusCode === "number") {
    details.statusCode = cause.statusCode;
  }

  if (cause) {
    if (typeof cause.name === "string") {
      details.causeName = cause.name;
    }
    if (typeof cause.code === "string" || typeof cause.code === "number") {
      details.causeCode = String(cause.code);
    }
    if (typeof cause.message === "string") {
      details.causeMessage = redactSecrets(cause.message);
    }
  }

  return details;
}
