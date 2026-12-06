# Phase 5: the GitHub connector, from the official docs (read 2026-12-06)

Products move fast: re-check a section before building on it if it's more than a few weeks old.

## Claude custom connectors (support.claude.com, claude.com/docs connector guides)

- Available on Free (one connector), Pro, Max, Team and Enterprise. On Team and Enterprise an owner
  adds it under Organization settings → Connectors, then each person clicks Connect.
- Customer steps: Customize → Connectors → + Add → Add custom connector → paste the URL → Continue
  → Add → Connect. In a chat: the + button → Connectors to switch it on.
- Remote MCP over Streamable HTTP, reachable from Anthropic's addresses on port 443.
- Sign-in: OAuth, with Claude identifying itself by CIMD or dynamic client registration (DCR). PKCE
  S256 is required. A 401 with `WWW-Authenticate: Bearer resource_metadata="…"` starts sign-in.
  Protected-resource metadata's `resource` must equal the MCP URL; Claude uses the first
  `authorization_servers` entry.
- Callback: `https://claude.ai/api/mcp/auth_callback`; Claude Code uses `http://localhost:<any
  port>/callback`. The token endpoint must accept form posts and answer within 10 s; a bad refresh
  should get `invalid_grant`. Without a refresh token, the access token is used until it gets a 401.
- Tool calls time out at 240 s; results up to about 150,000 characters.

**Built:** DCR only (no fetching of client metadata documents from arbitrary addresses), PKCE S256,
`iss` on the redirect, loopback redirects match on any port. No refresh tokens: the access token is a
Less Usage key that lasts until switched off.

## GitHub Apps (docs.github.com)

- App credential: a JWT signed RS256 with the app's private key, `iss` = client ID, `exp` at most 10
  minutes ahead (issued 60 s early for clock drift).
- `POST /app/installations/{id}/access_tokens` makes a one-hour token, which can be limited to some
  repositories and to fewer permissions (`contents: read`, `metadata: read`). A repository the
  installation can't see gets 422.
- The `installation_id` on the setup URL can be forged, so it is never trusted; GitHub's docs say to
  check with a user token instead: `GET /user/installations`.
- User sign-in: `https://github.com/login/oauth/authorize` with `state` and PKCE; the user token is
  revoked with `DELETE /applications/{client_id}/token` straight after use.
- Requests send `X-GitHub-Api-Version: 2026-03-10`. Token formats change, so their length is never
  assumed.

## Netlify

- Functions: designed against 30 s per call (see "Netlify timeout" in PLAN.md). The connector's reads use a 20 s relay
  deadline, leaving time to fetch from GitHub.
- Environment variables for functions are believed to share a 4 KB limit (AWS Lambda's; from memory, not re-checked against Netlify's docs today). A GitHub App private key is
  about 1.7 KB, so it fits next to the existing settings, but it is the largest one. It may be pasted
  as-is, with `\n` for line breaks, or as base64.

## Not checked

- ChatGPT's connector sign-in rules. The connector follows the MCP authorization spec, so other MCP
  clients should work, but only Claude was tested against the docs.
