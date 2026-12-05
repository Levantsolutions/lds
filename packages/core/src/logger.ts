/**
 * Closed-schema logger — the zero-retention guarantee in code.
 *
 * The relay may persist and log METADATA ONLY. This logger enforces that:
 *  - only the fields listed in FIELDS can be written; anything else is dropped;
 *  - each field has a fixed kind; strings must look like an identifier
 *    (short, no spaces, no slashes), so a file path, a question or any free
 *    text can't pass through even under an allowed field name.
 *
 * `console.*` is not used anywhere in server code; everything goes through here.
 */

type Kind = "id" | "int" | "num" | "bool";

const FIELDS = {
  request_id: "id",
  key_id: "id",
  user_id: "id",
  mode: "id",
  provider: "id",
  model: "id",
  prompt_version: "id",
  status: "int",
  error_code: "id",
  input_units: "int",
  output_units: "int",
  thinking_units: "int",
  provider_cost_cents: "num",
  cost_cents: "num",
  duration_ms: "int",
  provider_ms: "int",
  attempts: "int",
  chunks: "int",
  files_count: "int",
  bytes_in: "int",
  self_check_passed: "bool",
  truncated: "bool",
  estimated_cost: "bool",
  funding: "id",
  metering_failed: "bool",
} as const satisfies Record<string, Kind>;

export type LogField = keyof typeof FIELDS;
export type LogFields = Partial<Record<LogField, string | number | boolean | null | undefined>>;
export type LogEvent = "delegate" | "health" | "config_error" | "auth" | "rollup";

/** Identifier shape: 1–80 chars of letters, digits, dot, underscore, colon, hyphen. */
const ID_SHAPE = /^[A-Za-z0-9._:-]{1,80}$/;

export interface LogSink {
  write(line: string): void;
}

export const stdoutSink: LogSink = {
  write(line) {
    process.stdout.write(line);
  },
};

export interface Logger {
  log(event: LogEvent, fields: LogFields): void;
}

export function sanitize(fields: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    const kind = (FIELDS as Record<string, Kind | undefined>)[key];
    if (kind === undefined || value === undefined) continue;
    if (value === null) {
      out[key] = null;
      continue;
    }
    switch (kind) {
      case "id":
        out[key] = typeof value === "string" && ID_SHAPE.test(value) ? value : "[redacted]";
        break;
      case "int":
        out[key] = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
        break;
      case "num":
        out[key] = typeof value === "number" && Number.isFinite(value) ? Number(value.toFixed(6)) : null;
        break;
      case "bool":
        out[key] = typeof value === "boolean" ? value : null;
        break;
    }
  }
  return out;
}

export function createLogger(sink: LogSink = stdoutSink, clock: () => Date = () => new Date()): Logger {
  return {
    log(event, fields) {
      const record = { ts: clock().toISOString(), event, ...sanitize(fields) };
      sink.write(`${JSON.stringify(record)}\n`);
    },
  };
}
