/**
 * POST /v1/delegate — the relay.
 *
 * Runtime-agnostic: takes a web Request and returns a web Response, so the same
 * code runs as a Netlify Function or, if it ever outgrows Netlify's limits, in
 * any other runtime behind the identical contract.
 *
 * ZERO RETENTION: request and response content lives only in local variables
 * for the duration of one call. It is never logged, written to disk or stored.
 * The only record kept is one metadata log line (see logger.ts), and from
 * Phase 1 one usage_events row: counts, model, cost, timestamps.
 */
import { z } from "zod";
import {
  BULK_READ_SYSTEM,
  CODE_WRITE_SYSTEM,
  PROMPT_VERSION,
  SELF_CHECK_SCHEMA,
  SELF_CHECK_SYSTEM,
  buildBulkReadUser,
  buildCodeWriteUser,
  buildSelfCheckUser,
  extractFileContent,
  type CodeWriteInput,
} from "../../prompts/src/index";
import { ProviderError, isPriced, priceCall, type DelegationResult, type ProviderAdapter } from "../../providers/src/index";
import type { Authenticator } from "./auth";
import type { ModeConfig, RelayConfig } from "./config";
import { RelayError } from "./errors";
import { errorResponse, json, readBodyLimited } from "./http";
import type { LogFields, Logger } from "./logger";

const MAX_FILES = 64;
const MAX_QUESTION_CHARS = 8_000;
const MAX_SPEC_CHARS = 20_000;
const MAX_PATH_CHARS = 1_024;

const FileSchema = z.object({
  path: z.string().min(1).max(MAX_PATH_CHARS),
  content: z.string(),
});

const BodySchema = z.object({
  mode: z.enum(["bulk-read", "code-write"]),
  files: z.array(FileSchema).min(1).max(MAX_FILES),
  question: z.string().max(MAX_QUESTION_CHARS).optional(),
  spec: z.string().max(MAX_SPEC_CHARS).optional(),
  reference: z.string().max(MAX_PATH_CHARS).optional(),
  target: z.string().max(MAX_PATH_CHARS).optional(),
});

export type DelegateBody = z.infer<typeof BodySchema>;

/** Plain-English validation messages built from the field name only — never from the submitted values. */
const FIELD_HELP: Record<string, string> = {
  mode: 'Set "mode" to "bulk-read" (answer a question about files) or "code-write" (write a new file).',
  files: `Include between 1 and ${MAX_FILES} files, each with a "path" and its text "content".`,
  question: `The question can be at most ${MAX_QUESTION_CHARS.toLocaleString("en-US")} characters.`,
  spec: `The description of the new file can be at most ${MAX_SPEC_CHARS.toLocaleString("en-US")} characters.`,
  reference: `File paths can be at most ${MAX_PATH_CHARS.toLocaleString("en-US")} characters.`,
  target: `File paths can be at most ${MAX_PATH_CHARS.toLocaleString("en-US")} characters.`,
};

export function validateBody(input: unknown): DelegateBody {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RelayError("invalid_request", "The request must be a JSON object.");
  }
  const result = BodySchema.safeParse(input);
  if (!result.success) {
    const field = String(result.error.issues[0]?.path[0] ?? "");
    throw new RelayError("invalid_request", FIELD_HELP[field] ?? "Check the request format against the Less Usage documentation.");
  }
  const body = result.data;
  if (body.mode === "bulk-read" && !body.question?.trim()) {
    throw new RelayError("invalid_request", 'Add a "question" saying what you want to know about the files.');
  }
  if (body.mode === "code-write" && !body.spec?.trim()) {
    throw new RelayError("invalid_request", 'Add a "spec" describing the file you want written.');
  }
  if (body.reference !== undefined && !body.files.some((f) => f.path === body.reference)) {
    throw new RelayError("invalid_request", 'The "reference" must name one of the files sent.');
  }
  return body;
}

export interface DelegateDeps {
  provider: ProviderAdapter;
  authenticate: Authenticator;
  logger: Logger;
  config: RelayConfig;
  /** Milliseconds clock; injectable for tests. */
  now?: () => number;
}

export interface RequestMeta {
  requestId: string;
}

interface CallRecord {
  providerCostCents: number;
  chargedCents: number;
}

interface Outcome {
  answer: string;
  model: string;
  calls: CallRecord[];
  inputUnits: number;
  outputUnits: number;
  thinkingUnits: number;
  truncated: boolean;
  check?: { passed: boolean; issues: string[]; attempts: number };
}

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export function createDelegateHandler(deps: DelegateDeps) {
  const now = deps.now ?? (() => performance.now());
  const cfg = deps.config;

  /** Instruction tokens, so input_units reflects the files rather than our own instructions. */
  async function instructionTokens(model: string, system: string): Promise<number> {
    const fallback = estimateTokens(system);
    if (!deps.provider.countSystemTokens) return fallback;
    const counted = deps.provider.countSystemTokens(model, system).catch(() => fallback);
    const timeout = new Promise<number>((resolve) => setTimeout(() => resolve(fallback), 2_000).unref?.());
    return Promise.race([counted, timeout]);
  }

  async function call(mode: ModeConfig, system: string, user: string, signal: AbortSignal, timing: { providerMs: number }, jsonSchema?: Record<string, unknown>): Promise<DelegationResult> {
    const t0 = now();
    try {
      return await deps.provider.send({ model: mode.model, effort: mode.effort, system, user, maxTokens: mode.maxTokens, jsonSchema, signal });
    } catch (err) {
      // Whatever error a provider raises when our deadline aborts it, report it as a timeout.
      if (signal.aborted) throw new ProviderError("timeout");
      throw err;
    } finally {
      timing.providerMs += now() - t0;
    }
  }

  /** Price a call at the model that served it; if that model isn't in our table, at the model we asked for. */
  function price(r: DelegationResult, requested: string): CallRecord {
    return priceCall(isPriced(r.model) ? r.model : requested, r);
  }

  async function runBulkRead(body: DelegateBody, signal: AbortSignal, timing: { providerMs: number }): Promise<Outcome> {
    const mode = cfg.bulkRead;
    const overhead = instructionTokens(mode.model, BULK_READ_SYSTEM);
    const r = await call(mode, BULK_READ_SYSTEM, buildBulkReadUser(body.files, body.question ?? ""), signal, timing);
    let answer = r.text.trim();
    if (!answer) throw new ProviderError("unavailable");
    if (r.truncated) answer += "\n- (This answer was cut short at the length limit. Ask a narrower question for the rest.)";
    return {
      answer,
      model: r.model,
      calls: [price(r, mode.model)],
      inputUnits: Math.max(0, r.inputTokens - (await overhead)),
      outputUnits: Math.max(0, r.outputTokens - r.thinkingTokens),
      thinkingUnits: r.thinkingTokens,
      truncated: r.truncated,
    };
  }

  async function selfCheck(input: CodeWriteInput, content: string, signal: AbortSignal, timing: { providerMs: number }, calls: CallRecord[]): Promise<{ passed: boolean; issues: string[] }> {
    try {
      const r = await call(cfg.selfCheck, SELF_CHECK_SYSTEM, buildSelfCheckUser(input, content), signal, timing, SELF_CHECK_SCHEMA as unknown as Record<string, unknown>);
      calls.push(price(r, cfg.selfCheck.model));
      const parsed = z.object({ passed: z.boolean(), issues: z.array(z.string()) }).safeParse(JSON.parse(r.text));
      if (parsed.success) return parsed.data;
      return { passed: false, issues: ["The automatic check returned a result Less Usage couldn't read, so the file wasn't verified."] };
    } catch (err) {
      if (err instanceof ProviderError && err.kind !== "misconfigured") {
        return { passed: false, issues: ["The automatic check couldn't run, so the file wasn't verified."] };
      }
      if (err instanceof SyntaxError) {
        return { passed: false, issues: ["The automatic check returned a result Less Usage couldn't read, so the file wasn't verified."] };
      }
      throw err;
    }
  }

  async function runCodeWrite(body: DelegateBody, signal: AbortSignal, deadlineAt: number, timing: { providerMs: number }): Promise<Outcome> {
    const mode = cfg.codeWrite;
    const input: CodeWriteInput = { files: body.files, spec: body.spec ?? "", reference: body.reference, target: body.target };
    const overhead = instructionTokens(mode.model, CODE_WRITE_SYSTEM);
    const calls: CallRecord[] = [];

    let gen = await call(mode, CODE_WRITE_SYSTEM, buildCodeWriteUser(input), signal, timing);
    calls.push(price(gen, mode.model));
    if (gen.truncated) throw new RelayError("output_too_long");
    const firstInputTokens = gen.inputTokens;
    let content = extractFileContent(gen.text);
    let check = await selfCheck(input, content, signal, timing, calls);
    let attempts = 1;

    if (!check.passed && deadlineAt - now() > cfg.regenerateMinRemainingMs) {
      attempts = 2;
      const retry = await call(mode, CODE_WRITE_SYSTEM, buildCodeWriteUser({ ...input, previousIssues: check.issues }), signal, timing);
      calls.push(price(retry, mode.model));
      if (!retry.truncated) {
        gen = retry;
        content = extractFileContent(retry.text);
        check = await selfCheck(input, content, signal, timing, calls);
      }
    }

    return {
      answer: content,
      model: gen.model,
      calls,
      inputUnits: Math.max(0, firstInputTokens - (await overhead)),
      outputUnits: Math.max(0, gen.outputTokens - gen.thinkingTokens),
      thinkingUnits: gen.thinkingTokens,
      truncated: false,
      check: { passed: check.passed, issues: check.issues.slice(0, 20), attempts },
    };
  }

  return async function handleDelegate(req: Request, meta: RequestMeta): Promise<Response> {
    const started = now();
    const timing = { providerMs: 0 };
    const log: LogFields = { request_id: meta.requestId, provider: deps.provider.id, prompt_version: PROMPT_VERSION };
    try {
      if (req.method !== "POST") throw new RelayError("method_not_allowed");

      const auth = await deps.authenticate(req);
      if (!auth) throw new RelayError("unauthorized");
      log.key_id = auth.keyId;
      log.user_id = auth.userId;

      const raw = await readBodyLimited(req, cfg.maxBodyBytes);
      log.bytes_in = Buffer.byteLength(raw);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new RelayError("invalid_request", "The request body isn't valid JSON.");
      }
      const body = validateBody(parsed);
      log.mode = body.mode;
      log.files_count = body.files.length;

      const deadlineAt = started + cfg.deadlineMs;
      const signal = AbortSignal.timeout(cfg.deadlineMs);
      const outcome = body.mode === "bulk-read" ? await runBulkRead(body, signal, timing) : await runCodeWrite(body, signal, deadlineAt, timing);

      const providerCostCents = outcome.calls.reduce((s, c) => s + c.providerCostCents, 0);
      const chargedCents = outcome.calls.reduce((s, c) => s + c.chargedCents, 0);
      Object.assign(log, {
        status: 200,
        model: outcome.model,
        attempts: outcome.calls.length,
        input_units: outcome.inputUnits,
        output_units: outcome.outputUnits,
        thinking_units: outcome.thinkingUnits,
        provider_cost_cents: providerCostCents,
        cost_cents: chargedCents,
        truncated: outcome.truncated,
        self_check_passed: outcome.check?.passed,
      } satisfies LogFields);

      return json(
        200,
        {
          answer: outcome.answer,
          ...(outcome.check ? { check: outcome.check } : {}),
          model: outcome.model,
          usage: {
            input_units: outcome.inputUnits,
            output_units: outcome.outputUnits,
            cost_cents: Number(chargedCents.toFixed(4)),
          },
          prompt_version: PROMPT_VERSION,
          request_id: meta.requestId,
        },
        { "x-request-id": meta.requestId },
      );
    } catch (err) {
      const relayErr = toRelayError(err, log);
      log.status = relayErr.status;
      log.error_code ??= relayErr.code;
      return errorResponse(relayErr, meta.requestId, relayErr.code === "rate_limited" ? { "retry-after": "60" } : {});
    } finally {
      log.duration_ms = now() - started;
      log.provider_ms = timing.providerMs;
      deps.logger.log("delegate", log);
    }
  };
}

function toRelayError(err: unknown, log: LogFields): RelayError {
  if (err instanceof RelayError) return err;
  if (err instanceof ProviderError) {
    switch (err.kind) {
      case "declined":
        return new RelayError("provider_declined");
      case "rejected":
        return new RelayError("provider_rejected");
      case "busy":
        return new RelayError("provider_busy");
      case "unavailable":
        return new RelayError("provider_unavailable");
      case "timeout":
        return new RelayError("timeout");
      case "misconfigured":
        log.error_code = "provider_misconfigured";
        return new RelayError("internal");
    }
  }
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) return new RelayError("timeout");
  log.error_code = "unexpected";
  return new RelayError("internal");
}
