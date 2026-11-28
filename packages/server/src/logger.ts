import type { Logger } from "@kit/llm";

/**
 * Structured JSON logs with IDs only. Never pass document text, extracted values, prompts or
 * secrets in `fields`.
 */
export function createLogger(
  base: Record<string, unknown> = {},
): Logger & { child(fields: Record<string, unknown>): Logger } {
  const write = (level: string, event: string, fields?: Record<string, unknown>) => {
    const line = JSON.stringify({ level, event, ...base, ...fields, at: new Date().toISOString() });
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
  return {
    info: (e, f) => write("info", e, f),
    warn: (e, f) => write("warn", e, f),
    error: (e, f) => write("error", e, f),
    child: (fields) => createLogger({ ...base, ...fields }),
  };
}
