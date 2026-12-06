/**
 * A real relay (the production handler, logger and HTTP layer) wired to the
 * MockAdapter instead of Anthropic. Used by the client tests so that bulk-read,
 * code-write and the hooks are exercised over real HTTP without an API key.
 *
 * Words in the question or spec steer the mock model:
 *   MOCK_BUSY        the model provider is overloaded (503 provider_busy)
 *   MOCK_SLOW        the model takes 3 s to answer
 *   MOCK_CHECK_FAIL  code-write's self-check finds a problem
 *   MOCK_BAD_SYNTAX  code-write returns a JavaScript file with a syntax error
 *
 * One-click connect (/api/connect/start and /poll): the customer "clicks Allow"
 * at the second poll. Under a /deny prefix (endpoint http://127.0.0.1:<port>/deny)
 * they click Don't allow instead.
 *
 * Prints "PORT=<n>" once listening. Test-only: never deployed.
 */
import { createServer } from "node:http";
import { BULK_READ_SYSTEM, CODE_WRITE_SYSTEM } from "../../packages/prompts/src/index";
import { MockAdapter, ProviderError, type DelegationRequest } from "../../packages/providers/src/index";
import { createDelegateHandler, createLogger, loadRelayConfig, phase0Authenticator, sha256Hex } from "../../packages/core/src/index";

const KEY = process.env.MOCK_RELAY_KEY ?? "lu_test_0000000000000000000000000000000000000000";

function respond(req: DelegationRequest): string {
  if (req.user.includes("MOCK_BUSY")) throw new ProviderError("busy", 529);
  if (req.system === BULK_READ_SYSTEM) {
    const path = /<file path="([^"]+)"/.exec(req.user)?.[1] ?? "unknown";
    return `- \`MockAnswer\` — ${path}:1 — the mock model read ${req.user.length} characters.`;
  }
  if (req.system === CODE_WRITE_SYSTEM) {
    if (req.user.includes("MOCK_BAD_SYNTAX")) return "<file_content>\nexport function broken( {\n</file_content>";
    return "<file_content>\nexport function generated() {\n  return 42;\n}\n</file_content>";
  }
  // Self-check (structured JSON).
  if (req.user.includes("MOCK_CHECK_FAIL")) {
    return JSON.stringify({ passed: false, issues: ["`generated` does not implement the save method the spec asks for."] });
  }
  return JSON.stringify({ passed: true, issues: [] });
}

const provider = new MockAdapter(async (req) => {
  if (req.user.includes("MOCK_SLOW")) await new Promise((r) => setTimeout(r, 3000));
  return respond(req);
});

const handle = createDelegateHandler({
  provider,
  authenticate: phase0Authenticator(sha256Hex(KEY)),
  logger: createLogger(),
  config: loadRelayConfig({}),
});

let devices = 0;
const polls = new Map<string, number>();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/v1/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "lessusage-relay", api: "v1" }));
    return;
  }
  const connect = /^(\/deny)?\/api\/connect\/(start|poll)$/.exec(url.pathname);
  if (connect && req.method === "POST") {
    const deny = Boolean(connect[1]);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (connect[2] === "start") {
      const port = (server.address() as { port: number }).port;
      const device = `dev-${++devices}${deny ? "-deny" : ""}`;
      polls.set(device, 0);
      send(201, { device_code: device, user_code: "ABCD-EFGH", verification_url: `http://127.0.0.1:${port}${connect[1] ?? ""}/app/connect.html?code=ABCD-EFGH`, expires_in: 600, interval: 1 });
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const device = String(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}").device_code ?? "");
    const n = (polls.get(device) ?? -1) + 1;
    if (n === 0) return send(404, { status: "expired" });
    polls.set(device, n);
    if (n < 2) return send(200, { status: "pending" });
    polls.delete(device);
    return send(200, device.endsWith("-deny") ? { status: "denied" } : { status: "approved", key: KEY, name: "Claude Code (Linux)" });
  }
  if (url.pathname !== "/v1/delegate") {
    res.writeHead(404).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  const request = new Request(url, { method: req.method, headers, body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
  const response = await handle(request, { requestId: crypto.randomUUID() });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => {
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  process.stdout.write(`PORT=${port}\n`);
});
