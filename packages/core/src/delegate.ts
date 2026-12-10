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
  BULK_READ_MERGE_SYSTEM,
  BULK_READ_PART_SYSTEM,
  BULK_READ_SYSTEM,
  CODE_WRITE_SYSTEM,
  PROMPT_VERSION,
  SELF_CHECK_SCHEMA,
  SELF_CHECK_SYSTEM,
  buildBulkReadMergeUser,
  buildBulkReadPartUser,
  unwrapAnswer,
  buildBulkReadUser,
  buildCodeWriteUser,
  buildSelfCheckUser,
  describePart,
  estimateFileTokens,
  extractFileContent,
  fixAnswerPaths,
  planBulkReadParts,
  relevantPartAnswer,
  type BulkReadPart,
  type CodeWriteInput,
} from "../../prompts/src/index";
import { PLATFORM_MARGIN, ProviderError, isPriced, priceCall, type DelegationResult, type PartialUsage, type ProviderAdapter } from "../../providers/src/index";
import type { Accounts, Reservation } from "./accounts";
import type { AuthContext, Authenticator } from "./auth";
import type { ModeConfig, RelayConfig } from "./config";
import { resolveRoute, type ProviderSet, type Route } from "./routing";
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
  /** The service default provider, used with `config`'s models. */
  provider: ProviderAdapter;
  /**
   * Every provider this server has a key for, by id (the default included).
   * A customer's AI model choice picks from these.
   */
  providers?: ProviderSet;
  authenticate: Authenticator;
  logger: Logger;
  config: RelayConfig;
  /**
   * Per-user accounts (Phase 1): plan gate, rate limit, trial allowance,
   * prepaid credit with holds, and usage rows. Used for keys that belong to a
   * user; without it (Phase 0, self-host) requests are not metered to anyone.
   */
  accounts?: Accounts;
  /** The usage margin from the owner's pricing settings (0.25 = provider price + 25%; 0 = at cost). Default: PLATFORM_MARGIN (0). */
  margin?: () => Promise<number>;
  /** Milliseconds clock; injectable for tests. */
  now?: () => number;
}

export interface RequestMeta {
  requestId: string;
}

interface CallRecord {
  providerCostCents: number;
  chargedCents: number;
  /** False for a call that failed or was cut off: it may still cost us, but the customer doesn't pay for it. */
  completed: boolean;
  /** True when the cost is our estimate (a call cut off before the provider reported its final usage). */
  estimated: boolean;
}

/** Every model call made for one request, priced, including calls that failed part-way. */
class Ledger {
  readonly calls: CallRecord[] = [];
  /** What the customer pays on top of the provider's price (0.25 = +25%); set from the owner's pricing settings. */
  margin = PLATFORM_MARGIN;
  /** What the calls cost us. */
  providerCents(): number {
    return this.calls.reduce((s, c) => s + c.providerCostCents, 0);
  }
  /** What the customer pays: finished calls only, and nothing when the request fails. */
  chargedCents(succeeded: boolean): number {
    return succeeded ? this.calls.reduce((s, c) => s + (c.completed ? c.providerCostCents * (1 + this.margin) : 0), 0) : 0;
  }
  estimated(): boolean {
    return this.calls.some((c) => c.estimated);
  }
}

/** Time spent waiting on the provider: wall time with at least one call in flight. */
interface Timing {
  providerMs: number;
  inFlight: number;
  since: number;
}

interface RunContext {
  /** Provider and models for this request. */
  route: Route;
  signal: AbortSignal;
  deadlineAt: number;
  timing: Timing;
  ledger: Ledger;
  /** The most this request may charge, in cents (the account hold). Undefined: no account, no limit. */
  budgetCents?: number;
  /** What code-write's optional regeneration (and its check) can cost at most. */
  retryCents: number;
}

interface Outcome {
  answer: string;
  model: string;
  inputUnits: number;
  outputUnits: number;
  thinkingUnits: number;
  truncated: boolean;
  chunks?: number;
  check?: { passed: boolean; issues: string[]; attempts: number };
}

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** Cents (fractional) to micro-dollars, rounded up. */
const toMicros = (cents: number) => Math.max(0, Math.ceil(cents * 10_000 - 1e-6));

/** Headroom on estimated input tokens, so a hold is never smaller than the real input. */
const INPUT_SAFETY = 1.1;
/** Tags and labels around each part's lines or answer. */
const PART_FRAME_TOKENS = 40;

const CUT_SHORT_NOTE = "\n- (This answer was cut short at the length limit. Ask a narrower question for the rest.)";
const NOTHING_FOUND = "- Not in the provided files: nothing in them bears on this question.";

/**
 * Run `worker` over `items`, at most `limit` at a time. On the first failure,
 * `onFailure` runs (to cancel the calls still in flight), the remaining items
 * are not started, every started call is allowed to settle (so each one is
 * metered), and the first error is thrown.
 */
async function runLimited<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>, onFailure: () => void): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  async function lane(): Promise<void> {
    while (!failure && next < items.length) {
      const i = next++;
      try {
        results[i] = await worker(items[i]!, i);
      } catch (error) {
        if (!failure) {
          failure = { error };
          onFailure();
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  if (failure) throw failure.error;
  return results;
}

export function createDelegateHandler(deps: DelegateDeps) {
  const now = deps.now ?? (() => performance.now());
  const cfg = deps.config;

  /** Instruction tokens, so input_units reflects the files rather than our own instructions. */
  async function instructionTokens(provider: ProviderAdapter, model: string, system: string): Promise<number> {
    const fallback = estimateTokens(system);
    if (!provider.countSystemTokens) return fallback;
    const counted = provider.countSystemTokens(model, system).catch(() => fallback);
    const timeout = new Promise<number>((resolve) => setTimeout(() => resolve(fallback), 2_000).unref?.());
    return Promise.race([counted, timeout]);
  }

  /** Price usage at the model that served it; if that model isn't in our table, at the model we asked for. */
  function price(usage: Pick<DelegationResult, "model" | "inputTokens" | "cacheReadTokens" | "cacheWriteTokens" | "outputTokens">, requested: string) {
    return priceCall(isPriced(usage.model) ? usage.model : requested, usage);
  }

  /**
   * One model call. Every call is recorded in the request's ledger: a finished
   * call at its reported usage; a failed or cut-off call at whatever usage the
   * provider reported before it stopped, or, for a call cut off before any
   * usage arrived, at an estimate of what it had read.
   */
  async function call(mode: ModeConfig, system: string, user: string, ctx: RunContext, opts: { signal?: AbortSignal; jsonSchema?: Record<string, unknown> } = {}): Promise<DelegationResult> {
    const signal = opts.signal ?? ctx.signal;
    const t = ctx.timing;
    if (t.inFlight++ === 0) t.since = now();
    try {
      const r = await ctx.route.provider.send({ model: mode.model, effort: mode.effort, system, user, maxTokens: mode.maxTokens, jsonSchema: opts.jsonSchema, signal });
      ctx.ledger.calls.push({ ...price(r, mode.model), completed: true, estimated: false });
      return r;
    } catch (err) {
      // Whatever error a provider raises when our deadline aborts it, report it as a timeout.
      const e = err instanceof ProviderError ? err : signal.aborted ? new ProviderError("timeout") : undefined;
      let usage: PartialUsage | undefined = e?.usage;
      if (!usage && signal.aborted) {
        // Cut off before the provider said anything: assume it had read the whole prompt.
        usage = { model: mode.model, inputTokens: estimateTokens(system + user), cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, estimated: true };
      }
      if (usage) ctx.ledger.calls.push({ ...price(usage, mode.model), completed: false, estimated: usage.estimated });
      if (signal.aborted && e?.kind !== "timeout") throw new ProviderError("timeout");
      throw e ?? err;
    } finally {
      if (--t.inFlight === 0) t.providerMs += now() - t.since;
    }
  }

  /**
   * The most a request can cost the customer: every call that may run, at its
   * full input (estimated generously) and its full max_tokens output, at the
   * price card that input size falls under, plus the platform margin. The
   * account hold is taken for this before any call, so a request can't spend
   * money the account doesn't have, even with other requests running at once.
   */
  function costCeiling(body: DelegateBody, parts: BulkReadPart[] | null, route: Route, margin: number): { requiredCents: number; retryCents: number } {
    const est = (s: string | undefined) => estimateTokens(s ?? "");
    const ceiling = (mode: ModeConfig, inputTokens: number) =>
      priceCall(mode.model, { inputTokens: Math.ceil(inputTokens * INPUT_SAFETY), cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: mode.maxTokens }).providerCostCents * (1 + margin);
    const paths = body.files.reduce((n, f) => n + est(f.path), 0);
    const files = estimateFileTokens(body.files) + paths;
    if (body.mode === "bulk-read") {
      const q = est(body.question);
      if (!parts || parts.length <= 1) return { requiredCents: ceiling(route.bulkRead, files + q + est(BULK_READ_SYSTEM)), retryCents: 0 };
      let cents = 0;
      let mergeInput = q + est(BULK_READ_MERGE_SYSTEM);
      for (const p of parts) {
        const partPaths = p.pieces.reduce((n, piece) => n + est(piece.path), 0);
        cents += ceiling(route.bulkReadPart, p.estimatedTokens + partPaths + q + est(BULK_READ_PART_SYSTEM) + PART_FRAME_TOKENS);
        mergeInput += route.bulkReadPart.maxTokens + est(describePart(p)) + PART_FRAME_TOKENS;
      }
      return { requiredCents: cents + ceiling(route.bulkRead, mergeInput), retryCents: 0 };
    }
    const context = files + est(body.spec) + est(body.target);
    const generate = ceiling(route.codeWrite, context + est(CODE_WRITE_SYSTEM));
    const check = ceiling(route.selfCheck, context + route.codeWrite.maxTokens + est(SELF_CHECK_SYSTEM));
    const regenerate = ceiling(route.codeWrite, context + est(CODE_WRITE_SYSTEM) + route.selfCheck.maxTokens);
    return { requiredCents: generate + check, retryCents: regenerate + check };
  }

  async function runBulkRead(body: DelegateBody, parts: BulkReadPart[], ctx: RunContext): Promise<Outcome> {
    const mode = ctx.route.bulkRead;
    const question = body.question ?? "";
    if (parts.length > 1) return runSplitBulkRead(body, parts, ctx);

    const overhead = instructionTokens(ctx.route.provider, mode.model, BULK_READ_SYSTEM);
    const r = await call(mode, BULK_READ_SYSTEM, buildBulkReadUser(body.files, question), ctx);
    let answer = r.text.trim();
    if (!answer) throw new ProviderError("unavailable");
    if (r.truncated) answer += CUT_SHORT_NOTE;
    return {
      answer,
      model: r.model,
      inputUnits: Math.max(0, r.inputTokens - (await overhead)),
      outputUnits: Math.max(0, r.outputTokens - r.thinkingTokens),
      thinkingUnits: r.thinkingTokens,
      truncated: r.truncated,
    };
  }

  /**
   * A read too large for one part: read the parts at the same time, then
   * combine their answers. All or nothing: if any part fails, the others are
   * cancelled and the request fails, because an answer missing a part could
   * mislead the agent.
   */
  async function runSplitBulkRead(body: DelegateBody, parts: BulkReadPart[], ctx: RunContext): Promise<Outcome> {
    const mode = ctx.route.bulkRead;
    const partMode = ctx.route.bulkReadPart;
    const question = body.question ?? "";
    const overhead = instructionTokens(ctx.route.provider, partMode.model, BULK_READ_PART_SYSTEM);
    const cancel = new AbortController();
    const partSignal = AbortSignal.any([ctx.signal, cancel.signal]);

    const results = await runLimited(
      parts,
      cfg.maxParallelParts,
      (part, i) => call(partMode, BULK_READ_PART_SYSTEM, buildBulkReadPartUser(part, i + 1, parts.length, question), ctx, { signal: partSignal }),
      () => cancel.abort(),
    );

    const perPartOverhead = await overhead;
    let inputUnits = 0;
    let thinkingUnits = 0;
    for (const r of results) {
      inputUnits += Math.max(0, r.inputTokens - perPartOverhead);
      thinkingUnits += r.thinkingTokens;
    }
    const truncated = results.some((r) => r.truncated);
    const relevant = results
      .map((r, i) => ({ covers: describePart(parts[i]!), answer: relevantPartAnswer(r.text), r }))
      .filter((p) => p.answer.length > 0);

    let answer: string;
    let outputUnits = relevant.reduce((s, p) => s + Math.max(0, p.r.outputTokens - p.r.thinkingTokens), 0);
    if (relevant.length === 0) {
      answer = NOTHING_FOUND;
      outputUnits = estimateTokens(answer);
    } else if (relevant.length === 1) {
      answer = relevant[0]!.answer;
    } else {
      answer = relevant.map((p) => p.answer).join("\n");
      if (ctx.deadlineAt - now() > cfg.mergeMinRemainingMs) {
        try {
          const m = await call(mode, BULK_READ_MERGE_SYSTEM, buildBulkReadMergeUser(question, relevant), ctx);
          const merged = unwrapAnswer(m.text);
          // A merge that was cut short would drop items; the joined part answers are complete.
          if (merged && !m.truncated) {
            answer = merged;
            outputUnits = Math.max(0, m.outputTokens - m.thinkingTokens);
          }
          thinkingUnits += m.thinkingTokens;
        } catch {
          // The part answers are already in hand; joining them is a complete, if less tidy, answer.
        }
      }
    }
    if (truncated) answer += CUT_SHORT_NOTE;
    return { answer, model: results[0]!.model, inputUnits, outputUnits, thinkingUnits, truncated, chunks: parts.length };
  }

  async function selfCheck(input: CodeWriteInput, content: string, ctx: RunContext): Promise<{ passed: boolean; issues: string[] }> {
    try {
      const r = await call(ctx.route.selfCheck, SELF_CHECK_SYSTEM, buildSelfCheckUser(input, content), ctx, { jsonSchema: SELF_CHECK_SCHEMA as unknown as Record<string, unknown> });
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

  async function runCodeWrite(body: DelegateBody, ctx: RunContext): Promise<Outcome> {
    const mode = ctx.route.codeWrite;
    const input: CodeWriteInput = { files: body.files, spec: body.spec ?? "", reference: body.reference, target: body.target };
    const overhead = instructionTokens(ctx.route.provider, mode.model, CODE_WRITE_SYSTEM);

    let gen = await call(mode, CODE_WRITE_SYSTEM, buildCodeWriteUser(input), ctx);
    if (gen.truncated) throw new RelayError("output_too_long");
    const firstInputTokens = gen.inputTokens;
    let content = extractFileContent(gen.text);
    let check = await selfCheck(input, content, ctx);
    let attempts = 1;

    // One regeneration, when there is time for it and the account hold covers it.
    const affordable = ctx.budgetCents === undefined || ctx.ledger.chargedCents(true) + ctx.retryCents <= ctx.budgetCents;
    if (!check.passed && affordable && ctx.deadlineAt - now() > cfg.regenerateMinRemainingMs) {
      attempts = 2;
      const retry = await call(mode, CODE_WRITE_SYSTEM, buildCodeWriteUser({ ...input, previousIssues: check.issues }), ctx);
      if (!retry.truncated) {
        gen = retry;
        content = extractFileContent(retry.text);
        check = await selfCheck(input, content, ctx);
      }
    }

    return {
      answer: content,
      model: gen.model,
      inputUnits: Math.max(0, firstInputTokens - (await overhead)),
      outputUnits: Math.max(0, gen.outputTokens - gen.thinkingTokens),
      thinkingUnits: gen.thinkingTokens,
      truncated: false,
      check: { passed: check.passed, issues: check.issues.slice(0, 20), attempts },
    };
  }

  return async function handleDelegate(req: Request, meta: RequestMeta): Promise<Response> {
    const started = now();
    const timing: Timing = { providerMs: 0, inFlight: 0, since: 0 };
    const ledger = new Ledger();
    let succeeded = false;
    let auth: AuthContext | null = null;
    let body: DelegateBody | undefined;
    let outcome: Outcome | undefined;
    let reservation: Reservation | null = null;
    let route: Route = resolveRoute(cfg, deps.provider, deps.providers ?? {}, null);
    const log: LogFields = { request_id: meta.requestId, provider: deps.provider.id, prompt_version: PROMPT_VERSION };

    /** What the customer pays, in cents: finished calls of a successful request, never more than the hold. */
    const charged = (ok: boolean) => {
      const cents = ledger.chargedCents(ok);
      return reservation ? Math.min(toMicros(cents), reservation.amountMicros) / 10_000 : cents;
    };

    try {
      if (req.method !== "POST") throw new RelayError("method_not_allowed");

      auth = await deps.authenticate(req).catch((err: unknown) => {
        if (err instanceof RelayError) throw err;
        log.error_code = "auth_unavailable";
        throw new RelayError("internal");
      });
      if (!auth) throw new RelayError("unauthorized");
      log.key_id = auth.keyId;
      log.user_id = auth.userId;
      route = resolveRoute(cfg, deps.provider, deps.providers ?? {}, auth.choice);
      log.provider = route.provider.id;

      const raw = await readBodyLimited(req, cfg.maxBodyBytes);
      log.bytes_in = Buffer.byteLength(raw);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new RelayError("invalid_request", "The request body isn't valid JSON.");
      }
      body = validateBody(parsed);
      log.mode = body.mode;
      log.files_count = body.files.length;
      const parts = body.mode === "bulk-read" ? planBulkReadParts(body.files, cfg.partTokens) : null;

      // Plan, rate limit and money, before any model call.
      let retryCents = 0;
      if (deps.accounts && auth.userId) {
        if (deps.margin) ledger.margin = await deps.margin();
        const ceiling = costCeiling(body, parts, route, ledger.margin);
        retryCents = ceiling.retryCents;
        const userId = auth.userId;
        reservation = await deps.accounts
          .begin(userId, { minMicros: toMicros(ceiling.requiredCents), maxMicros: toMicros(ceiling.requiredCents + ceiling.retryCents) })
          .catch((err: unknown) => {
            if (err instanceof RelayError) throw err;
            log.error_code = "accounts_unavailable";
            throw new RelayError("internal");
          });
        log.funding = reservation.funding;
      }

      // The deadline counts from the request's arrival, not from here.
      const deadlineAt = started + cfg.deadlineMs;
      const ctx: RunContext = {
        route,
        signal: AbortSignal.timeout(Math.max(1, Math.round(deadlineAt - now()))),
        deadlineAt,
        timing,
        ledger,
        budgetCents: reservation ? reservation.amountMicros / 10_000 : undefined,
        retryCents,
      };
      outcome = body.mode === "bulk-read" ? await runBulkRead(body, parts!, ctx) : await runCodeWrite(body, ctx);
      // A file path the model got wrong would send the agent looking for a file that doesn't exist.
      if (body.mode === "bulk-read") outcome.answer = fixAnswerPaths(outcome.answer, body.files.map((f) => f.path));
      succeeded = true;

      Object.assign(log, {
        status: 200,
        model: outcome.model,
        input_units: outcome.inputUnits,
        output_units: outcome.outputUnits,
        thinking_units: outcome.thinkingUnits,
        truncated: outcome.truncated,
        chunks: outcome.chunks,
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
            cost_cents: Number(charged(true).toFixed(4)),
            // Without accounts (self-host) nobody is charged: this is what the provider bills for the calls.
            ...(deps.accounts ? {} : { provider_cost_cents: Number(ledger.providerCents().toFixed(4)) }),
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
      // Every call is metered, including ones that failed or were cut off; the
      // customer is charged only for a request that succeeded.
      if (ledger.calls.length > 0) {
        log.attempts = ledger.calls.length;
        log.provider_cost_cents = ledger.providerCents();
        log.cost_cents = charged(succeeded);
        if (ledger.estimated()) log.estimated_cost = true;
      }
      log.duration_ms = now() - started;
      log.provider_ms = timing.providerMs;
      if (reservation && deps.accounts && body) {
        try {
          await deps.accounts.finish(reservation, {
            apiKeyId: auth?.keyId ?? null,
            mode: body.mode === "bulk-read" ? "bulk_read" : "code_write",
            provider: route.provider.id,
            model: outcome?.model ?? (body.mode === "bulk-read" ? route.bulkRead.model : route.codeWrite.model),
            status: Number(log.status ?? 500),
            errorCode: typeof log.error_code === "string" ? log.error_code : null,
            inputUnits: outcome?.inputUnits ?? 0,
            outputUnits: outcome?.outputUnits ?? 0,
            thinkingUnits: outcome?.thinkingUnits ?? 0,
            chunks: outcome?.chunks ?? 1,
            calls: ledger.calls.length,
            providerCostMicros: toMicros(ledger.providerCents()),
            costMicros: Math.round(charged(succeeded) * 10_000),
            estimatedCost: ledger.estimated(),
            durationMs: Number(log.duration_ms),
            promptVersion: PROMPT_VERSION,
          });
        } catch {
          // The hold expires on its own; the log line raises the alarm.
          log.metering_failed = true;
        }
      }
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
      case "quota":
        // Our Anthropic account hit its spending limit: "on our side" is the truth, and the code alerts us.
        log.error_code = "provider_quota";
        return new RelayError("internal");
      case "misconfigured":
        log.error_code = "provider_misconfigured";
        return new RelayError("internal");
    }
  }
  if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) return new RelayError("timeout");
  log.error_code = "unexpected";
  return new RelayError("internal");
}
