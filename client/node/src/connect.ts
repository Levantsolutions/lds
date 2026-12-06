/**
 * Connecting this computer without copying a key: ask Less Usage for a code,
 * open the browser at the Allow page, and wait for the customer's click. The
 * key arrives over HTTPS and is saved to the config file, never shown.
 */
import { spawn } from "node:child_process";
import { updateConfig } from "./config";

export type ConnectApp =
  | "claude_desktop"
  | "claude_code"
  | "vscode"
  | "cursor"
  | "windsurf"
  | "codex"
  | "gemini_cli"
  | "copilot_cli"
  | "cline"
  | "kiro"
  | "antigravity";

export interface PendingConnect {
  userCode: string;
  url: string;
  expiresAt: number;
}

/** Other apps an app can set up on the same computer (it offers them on the Allow page). */
export type AlsoApp = "claude_code" | "codex" | "gemini_cli" | "cursor" | "windsurf" | "copilot_cli" | "cline" | "kiro" | "antigravity";

export type ConnectOutcome =
  | { status: "connected"; key: string; endpoint: string; also: AlsoApp[] }
  | { status: "waiting"; pending: PendingConnect; browserOpened: boolean }
  | { status: "denied" | "expired" | "failed"; message: string };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export function platformName(p: NodeJS.Platform = process.platform): "mac" | "windows" | "linux" | "other" {
  return p === "darwin" ? "mac" : p === "win32" ? "windows" : p === "linux" ? "linux" : "other";
}

/** Only our own approval page is ever opened, and never through a shell. */
export function isApprovalUrl(url: string, endpoint: string): boolean {
  let u: URL;
  let e: URL;
  try {
    u = new URL(url);
    e = new URL(endpoint);
  } catch {
    return false;
  }
  return u.origin === e.origin && u.pathname === "/app/connect.html" && /^code=[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/.test(u.search.slice(1));
}

export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): boolean {
  if (process.env.LESSUSAGE_NO_BROWSER === "1") return false; // tests and headless machines
  const [cmd, args] =
    platform === "darwin" ? ["open", [url]] : platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

async function postJson(fetchImpl: FetchLike, url: string, body: unknown, userAgent: string): Promise<{ status: number; data: any }> {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "user-agent": userAgent },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  return { status: res.status, data };
}

export interface ConnectorOptions {
  endpoint: string;
  app: ConnectApp;
  userAgent: string;
  fetch?: FetchLike;
  open?: (url: string) => boolean;
  /** Where the key is saved; defaults to the shared config file. */
  save?: (key: string, endpoint: string) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Apps to offer on the Allow page ("Also turn on Less Usage for …"). */
  offer?: () => AlsoApp[];
  /** Called once when the customer allows, with the apps they ticked. */
  onConnected?: (outcome: Extract<ConnectOutcome, { status: "connected" }>) => void;
}

/**
 * One connection attempt at a time. `begin` starts it (and opens the browser);
 * polling carries on in the background until the customer answers or the code
 * expires, so the key is saved even if nobody is waiting for it.
 */
export class Connector {
  private pending: (PendingConnect & { deviceCode: string; interval: number }) | null = null;
  private result: ConnectOutcome | null = null;
  private loop: Promise<void> | null = null;
  private offered: AlsoApp[] = [];
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly opts: ConnectorOptions) {
    this.fetchImpl = opts.fetch ?? ((u, i) => fetch(u, i));
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Starts a connection if none is under way, and waits up to `waitMs` for the answer. */
  async connect(waitMs: number): Promise<ConnectOutcome> {
    if (this.result?.status === "connected") return this.result;
    if (!this.pending || this.now() >= this.pending.expiresAt) {
      const started = await this.begin();
      if (started) return started;
    }
    const deadline = this.now() + waitMs;
    while (this.now() < deadline && !this.result) await this.sleep(500);
    // The background poll sets this.result while we wait.
    const r = this.result as ConnectOutcome | null;
    if (r) {
      if (r.status !== "connected") this.reset();
      return r;
    }
    return { status: "waiting", pending: this.publicPending()!, browserOpened: true };
  }

  /** What is waiting for the customer's click, if anything. */
  publicPending(): PendingConnect | null {
    return this.pending ? { userCode: this.pending.userCode, url: this.pending.url, expiresAt: this.pending.expiresAt } : null;
  }

  /** Forget a finished connection (for example, after the key was switched off) so the next call connects again. */
  forget(): void {
    this.reset();
  }

  private reset(): void {
    this.pending = null;
    this.result = null;
    this.loop = null;
  }

  private async begin(): Promise<ConnectOutcome | null> {
    this.reset();
    let r: { status: number; data: any };
    try {
      const offer = this.opts.offer?.() ?? [];
      this.offered = offer;
      r = await postJson(this.fetchImpl, `${this.opts.endpoint}/api/connect/start`, { app: this.opts.app, platform: platformName(), ...(offer.length ? { offer } : {}) }, this.opts.userAgent);
    } catch {
      return { status: "failed", message: "Couldn't reach Less Usage to connect. Check the internet connection and try again." };
    }
    const d = r.data;
    if (r.status !== 201 || typeof d?.device_code !== "string" || typeof d?.verification_url !== "string" || !isApprovalUrl(d.verification_url, this.opts.endpoint)) {
      return { status: "failed", message: typeof d?.error?.message === "string" ? d.error.message : "Less Usage couldn't start connecting. Please try again in a minute." };
    }
    this.pending = {
      deviceCode: d.device_code,
      userCode: d.user_code,
      url: d.verification_url,
      expiresAt: this.now() + Math.min(Number(d.expires_in) || 600, 900) * 1000,
      interval: Math.max(1, Math.min(Number(d.interval) || 2, 10)) * 1000,
    };
    (this.opts.open ?? openBrowser)(d.verification_url);
    this.loop = this.pollLoop();
    return null;
  }

  private async pollLoop(): Promise<void> {
    const p = this.pending;
    if (!p) return;
    while (this.pending === p && this.now() < p.expiresAt) {
      await this.sleep(p.interval);
      let r: { status: number; data: any };
      try {
        r = await postJson(this.fetchImpl, `${this.opts.endpoint}/api/connect/poll`, { device_code: p.deviceCode }, this.opts.userAgent);
      } catch {
        continue; // a dropped request: try again next interval
      }
      const status = r.data?.status;
      if (status === "pending") continue;
      if (status === "approved" && typeof r.data.key === "string") {
        const endpoint = typeof r.data.endpoint === "string" ? r.data.endpoint.replace(/\/+$/, "") : this.opts.endpoint;
        (this.opts.save ?? ((key, ep) => updateConfig({ api_key: key, endpoint: ep })))(r.data.key, endpoint);
        // Only apps this app offered, whatever the answer says.
        const offered = new Set(this.offered);
        const also = Array.isArray(r.data.also) ? (r.data.also as unknown[]).filter((a): a is AlsoApp => typeof a === "string" && offered.has(a as AlsoApp)) : [];
        const outcome = { status: "connected" as const, key: r.data.key, endpoint, also };
        this.result = outcome;
        try {
          this.opts.onConnected?.(outcome);
        } catch {
          /* setting up other apps is extra; the key is saved either way */
        }
        return;
      }
      if (status === "denied") {
        this.result = { status: "denied", message: "Connecting was turned down in the browser, so Less Usage isn't connected." };
        return;
      }
      if (r.status === 429) continue;
      this.result = { status: "expired", message: "The connection link expired before it was approved. Ask again to get a new one." };
      return;
    }
    if (this.pending === p && !this.result) this.result = { status: "expired", message: "The connection link expired before it was approved. Ask again to get a new one." };
  }
}
