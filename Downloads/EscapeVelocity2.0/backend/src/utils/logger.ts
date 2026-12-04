export type LogMeta = Record<string, unknown>;

const SENSITIVE_KEYS = new Set([
  "apiKey",
  "deepgramApiKey",
  "authorization",
  "token",
  "text",
  "transcript",
]);

function sanitizeMeta(meta?: LogMeta): LogMeta | undefined {
  if (!meta) return undefined;
  const sanitized: LogMeta = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_KEYS.has(key)) {
      sanitized[key] = "[REDACTED]";
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function formatEntry(
  level: "INFO" | "WARN" | "ERROR" | "DEBUG",
  message: string,
  meta?: LogMeta,
): string {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg: message,
  };
  const safeMeta = sanitizeMeta(meta);
  if (safeMeta && Object.keys(safeMeta).length > 0) {
    payload.meta = safeMeta;
  }
  return JSON.stringify(payload);
}

export const logger = {
  info(message: string, meta?: LogMeta): void {
    console.log(formatEntry("INFO", message, meta));
  },
  warn(message: string, meta?: LogMeta): void {
    console.warn(formatEntry("WARN", message, meta));
  },
  error(message: string, meta?: LogMeta): void {
    console.error(formatEntry("ERROR", message, meta));
  },
  debug(message: string, meta?: LogMeta): void {
    if (process.env.NODE_ENV !== "production") {
      console.debug(formatEntry("DEBUG", message, meta));
    }
  },
};
