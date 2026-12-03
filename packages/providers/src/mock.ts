/**
 * Deterministic in-memory provider for tests and offline development.
 * Token counts are estimated as characters / 4.
 */
import type { DelegationRequest, DelegationResult, ProviderAdapter } from "./types";

export type MockResponder = (req: DelegationRequest) => string | Promise<string>;

export class MockAdapter implements ProviderAdapter {
  readonly id = "mock" as const;
  readonly calls: Array<{ model: string; effort: string; systemChars: number; userChars: number; json: boolean }> = [];

  constructor(
    private readonly respond: MockResponder = () => "- `Mock` — mock.ts:1 — mock answer",
    private readonly opts: { delayMs?: number; model?: string } = {},
  ) {}

  async send(req: DelegationRequest): Promise<DelegationResult> {
    this.calls.push({
      model: req.model,
      effort: req.effort,
      systemChars: req.system.length,
      userChars: req.user.length,
      json: req.jsonSchema !== undefined,
    });
    if (this.opts.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.opts.delayMs);
        req.signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }
    const text = await this.respond(req);
    const inputTokens = Math.ceil((req.system.length + req.user.length) / 4);
    const outputTokens = Math.ceil(text.length / 4);
    return {
      text,
      model: this.opts.model ?? req.model,
      inputTokens,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens,
      thinkingTokens: 0,
      truncated: false,
    };
  }

  async countSystemTokens(_model: string, system: string): Promise<number> {
    return Math.ceil(system.length / 4);
  }
}
