/**
 * Calls to the Less Usage API from the console. Same-origin only; the session
 * cookie is HttpOnly, so scripts never see it. Every change sends the custom
 * header the server requires, which a form or link on another site can't.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const FALLBACK = "Something went wrong on our side. Please try again in a few minutes.";

async function handle<T>(res: Response): Promise<T> {
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 401 && body?.error?.code === "signed_out") {
    const back = encodeURIComponent(location.pathname + location.search);
    location.assign(`/?auth=signin_required&return_to=${back}`);
    throw new ApiError(401, "signed_out", body.error.message);
  }
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? FALLBACK);
  return body as T;
}

export async function getJSON<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", headers: { accept: "application/json" } });
  } catch {
    throw new ApiError(0, "network", "Couldn't reach Less Usage. Check your connection and try again.");
  }
  return handle<T>(res);
}

export async function postJSON<T>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "application/json", "x-requested-with": "lessusage" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "network", "Couldn't reach Less Usage. Check your connection and try again.");
  }
  return handle<T>(res);
}

export interface Me {
  signed_in: boolean;
  email?: string;
  plan?: { status: string; trial_ends_at: string | null; current_period_end: string | null; cancel_at_period_end: boolean; has_payment_method: boolean } | null;
  wallet?: { balance_micros: number };
  /** Prices and promotions from the admin area. */
  pricing?: import("./pricing").Pricing;
  self_host?: { status: string; current_period_end: string | null; cancel_at_period_end: boolean; license_until: string | null } | null;
  stripe_test_mode?: boolean;
  /** The owner's on/off switches. */
  features?: { github_connector: boolean };
  /** Whether Less Usage charges for plans (off = free), and the plans on offer. */
  plans?: import("./pricing").Plans;
}
