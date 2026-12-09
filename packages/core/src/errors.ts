/**
 * Every failure the relay can return, each with a machine code (for the client
 * scripts and tests) and a message written for a person (shown verbatim to the
 * user and to their coding agent).
 *
 * Rules for messages: plain English, no jargon without an explanation, say what
 * happens next. Every one of these makes the client step aside so the coding
 * agent does the step itself, so they all say so (in words that fit both reading
 * and writing). A message must never include request content.
 */

export type RelayErrorCode =
  | "unauthorized"
  | "invalid_request"
  | "payload_too_large"
  | "method_not_allowed"
  | "rate_limited"
  | "subscription_inactive"
  | "insufficient_balance"
  | "provider_declined"
  | "provider_busy"
  | "provider_unavailable"
  | "provider_rejected"
  | "timeout"
  | "output_too_long"
  | "internal";

const CATALOG: Record<RelayErrorCode, { status: number; message: string }> = {
  unauthorized: {
    status: 401,
    message:
      "Your Less Usage key wasn't recognised. (Your key is the private code that connects your coding tool to your Less Usage account.) You can create a new one in your Less Usage account. Until then, your coding tool works as usual, without the savings.",
  },
  invalid_request: {
    status: 400,
    message: "Less Usage couldn't process this request, so your coding tool will do this step itself.",
  },
  payload_too_large: {
    status: 413,
    message:
      "These files are too big to send in one go (the limit is 5 MB), so your coding tool will handle them itself. Asking about fewer files at once helps.",
  },
  method_not_allowed: {
    status: 405,
    message: "This address only accepts requests from the Less Usage tools.",
  },
  rate_limited: {
    status: 429,
    message:
      "Too many requests arrived at once. Less Usage will be ready again in a minute; until then, your coding tool works as usual.",
  },
  subscription_inactive: {
    status: 402,
    message:
      "Your Less Usage plan isn't active, so your coding tool is working as usual, without the savings. Choose a plan on the Billing page of your Less Usage account to keep saving tokens.",
  },
  insufficient_balance: {
    status: 402,
    message:
      "There's no Less Usage prepaid credit left to pay for AI usage, so your coding tool is working as usual, without the savings. Add credit in your Less Usage account (from $5), or use your own AI key there, to keep saving tokens.",
  },
  provider_declined: {
    status: 422,
    message: "The AI model declined this request, so your coding tool will do this step itself.",
  },
  provider_busy: {
    status: 503,
    message:
      "The AI model is busy right now, so your coding tool will do this step itself. Less Usage will try again in a few minutes.",
  },
  provider_unavailable: {
    status: 502,
    message: "The AI model couldn't be reached just now, so your coding tool will do this step itself.",
  },
  provider_rejected: {
    status: 422,
    message:
      "The AI model couldn't accept this request (the files may be too large for it), so your coding tool will do this step itself.",
  },
  timeout: {
    status: 504,
    message:
      "This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps.",
  },
  output_too_long: {
    status: 422,
    message: "The new file was too long to write in one pass, so nothing was written. Splitting it into smaller files helps.",
  },
  internal: {
    status: 500,
    message: "Something went wrong on our side, so your coding tool will do this step itself.",
  },
};

export class RelayError extends Error {
  readonly status: number;
  readonly humanMessage: string;

  /**
   * @param detail Optional extra sentence. Must be built from fixed text in code,
   *               never from request content.
   */
  constructor(
    readonly code: RelayErrorCode,
    detail?: string,
  ) {
    super(code);
    this.name = "RelayError";
    const entry = CATALOG[code];
    this.status = entry.status;
    this.humanMessage = detail ? `${entry.message} ${detail}` : entry.message;
  }
}

export function errorStatus(code: RelayErrorCode): number {
  return CATALOG[code].status;
}
