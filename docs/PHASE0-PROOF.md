# Phase 0 proof: real end-to-end run

Run: 2026-12-03T23:00:20.612Z · relay prompt version `2026-12-03.2` · agent model for the Claude Code sessions: `claude-sonnet-5-5`.
Everything below came from real requests to Anthropic through the Less Usage relay (the same function code Netlify runs), on real public open-source files. Raw data: `.dev/proof/results.json` and `.dev/proof/sessions/*.jsonl` (not committed).

## 1. The hook blocking a real Read, and bulk-read answering through it

### S: 628 lines

- Claude's tool call: `Read {"file_path":"/home/user/lds/.dev/proof/work/S/src/worker.ts"}`
- Hook result: **blocked**

What Claude was told:

```
PreToolUse:Read hook error: Less Usage: worker.ts is a large file (628 lines, about 6,879 tokens). Instead of reading it whole, ask about it; you get back only the parts you need, with line numbers:
bulk-read --question "<what you need to know>" --paths '/home/user/lds/.dev/proof/work/S/src/worker.ts'
To change the file, first read only the lines you need: Read with offset and limit (up to 350 lines at a time).
```

- Then Claude ran: `bulk-read --question "How does the worker decide when to stop (loop exit conditions, shutdown, max attempts, idle), and what does it do on each kind of error (catch blocks, retries, backoff, fatal vs transient)?" --paths '/home/user/lds/.dev/proof/work/S/src/worker.ts'`

What came back (this is all that entered Claude's context):

```
- `EnvironmentWorker.run(signal?)` — src/worker.ts:253-281 — throws `AnthropicError` if `environmentId` or `environmentKey` is missing; otherwise it loops `for await (const work of poller)` until the poller ends.
- `EnvironmentWorker.run` abort signal — src/worker.ts:260-268 — uses the `signal` argument, falling back to the constructor `signal`, and passes it to `WorkPoller`. `autoStop: false` is set at line 268.
- `EnvironmentWorker.run` per-item errors — src/worker.ts:274-279 — any error from handling one item is caught, logged as `'work item failed'`, and the loop continues polling.
- `EnvironmentWorker.#handlePolled` — src/worker.ts:291-296 — after `itemRun.handle()`, in `finally`, ends `poller._workSpan` only if `itemRun.lease.lost.aborted`, so errors after lease loss are not treated as failures.
- `EnvironmentWorker.handleItem(opts?)` — src/worker.ts:334-373 — no loop and no retry. Throws `AnthropicError` when `workId`, `environmentId`, or `sessionId` is missing (342-352), or when neither an environment key nor a work secret is present (353-357). It then runs one `WorkItemRun`.
- `WorkItemRun` constructor — src/worker.ts:399-416 — throws if neither a sessions token nor an environment key resolves (403-408). Logs a warning and falls back to the environment key if a secret exists but yields no token (410-416).
- `WorkItemRun.handle()` — src/worker.ts:434-436 — runs `#serveSession` inside `lease.holdDuring(..., signal)`.
- `#serveSession` non-session items — src/worker.ts:441-444 — skipped with an info log.
- `#serveSession` terminated sessions — src/worker.ts:452-456 — the session is read, then the method returns without running tools.
- `#serveSession` skill setup failure — src/worker.ts:470-475 — caught and logged as a warning; the item continues without skills.
- `#serveSession` abort checks — src/worker.ts:476 and 481 — returns early if `stopSignal` is aborted, and sets `cleanEnd = !stopSignal.aborted` after tools finish.
- `#serveSession` catch — src/worker.ts:482-484 — if `stopSignal` is aborted, logs `'work item interrupted'` and swallows the error; otherwise rethrows.
- `#serveSession` finally — src/worker.ts:485-488 — always runs `cleanupSkills()`, then `#saveAndRemoveMemory` if memory was mounted.
- `#readSession` retry — src/worker.ts:491-505 — retries with no attempt limit. Each attempt has a `WORK_REQUEST_TIMEOUT_MS` deadline (497). It throws immediately on `isFatal4xx(e)` or abort (499). Otherwise it sleeps `jitter(delayMs / 2, delayMs)` where `delayMs = backoff(attempt, READ_BACKOFF_START_MS, READ_BACKOFF_CAP_MS)` (502-503). The constants are 1,000 ms start and 8,000 ms cap (384-385).
- `#memoryStoresFor` — src/worker.ts:512-520 — returns undefined when `memorySyncIntervalMs === null`. Without a sessions token, it throws `SessionMemoryError` if the session has a memory store, and returns undefined otherwise.
- `#runTools` loop — src/worker.ts:562-566 — iterates `for await (const _ of runner)`, queues `sync` on each event, and calls `saves.interrupt()` in `finally`.
- `#runTools` runner hooks — src/worker.ts:554-560 — `sendRetryWindowMs` uses `lease.ttlMs`, `leaseLost` is `lease.lost`, `onIdle` queues a flush, and `onCallStopped` restores missing memory files.
- `#saveAndRemoveMemory` — src/worker.ts:575-587 — runs the final sync only after a clean end (575-580). The flush always runs (582-585), then `memory.dispose()` (586).
- `#saveWithinTimeout` — src/worker.ts:594-599 — bounds each save with `withDeadline` and logs a warning if the save is cut off.
- `BackgroundSaves` — src/worker.ts:611-627 — serializes saves. The stop signal aborts its controller (612), and `interrupt()` aborts and awaits the last save (624-627).
- Not in the provided files: the poller's termination logic, the `Lease` heartbeat and force-stop behavior, `backoff`/`isFatal4xx` definitions, idle detection inside `SessionToolRunner` (only `maxIdleMs` is forwarded, at line 540), and any max-attempts limit on polling.
Less Usage: read 1 file (628 lines) for you. About 11,571 tokens stayed out of your context (estimated). Cost: $0.0035.
```

- Claude's final answer:

```
**When it stops** (`src/worker.ts`)
- `EnvironmentWorker.run` (253-281) loops `for await (const work of poller)`. It stops when the poller ends or the abort signal fires. The signal is the `run` argument, or the constructor's if none is passed. `autoStop: false` is set at line 268.
- Within one item, `#serveSession` returns early if the stop signal is aborted. It also returns for non-session items and for terminated sessions (441-456).
- The poller's own termination logic and the lease force-stop aren't in this file. I couldn't confirm either.

**Errors**
- **Setup:** `run` throws `AnthropicError` if `environmentId` or `environmentKey` is missing. `handleItem` throws on a missing `workId`, `environmentId`, `sessionId` or credentials. The `WorkItemRun` constructor throws if no token resolves.
- **Per item in `run`:** any error is caught, logged as `'work item failed'`, and polling continues (274-279).
- **Skill setup failure:** logged as a warning, and the item continues without skills (470-475).
- **During `#serveSession`:**
  - If the stop signal is aborted, the error is logged as `'work item interrupted'` and swallowed (482-484).
  - Otherwise it is rethrown.
  - In both cases the `finally` runs skill cleanup and a memory save-and-remove (485-488).
- **Reading the session (`#readSession`, 491-505):**
  - Retries have no attempt limit.
  - Each attempt has a timeout.
  - Backoff with jitter runs from 1s to 8s.
  - It throws immediately on a fatal 4xx or an abort.
- **Lease lost:** errors after lease loss aren't treated as failures (291-296).
- **Memory save timeouts:** a save that hits its deadline is logged as a warning (594-599).
```

### M: 3,130 lines

- Claude's tool call: `Read {"file_path":"/home/user/lds/.dev/proof/work/M/src/client.ts"}`
- Hook result: **blocked**
- Then Claude ran: no bulk-read
- Claude's final answer:

```
- **Default retries:** 2, set by `maxRetries` (`src/client.ts:1123`). It can be overridden per client or per request.
- **Retried responses** (`shouldRetry`, line 2032):
  - If the `x-should-retry` header is `true` or `false`, the client does what it says. This check comes first.
  - Otherwise it retries on 408, 409, 429 and any status of 500 or above. Other 4xx responses are not retried.
  - A 401 gets one extra retry after the token cache is invalidated. This applies only when the request used bearer auth through the token cache.
  - Connection errors and timeouts are also retried.
  - When middleware is installed, errors that aren't timeouts or retryable errors skip the retry path.
- **Delay:**
  - A server-provided delay is used first: `retry-after-ms`, then `retry-after`, which can be seconds or an HTTP date. It must be positive and at most 2^31−1 ms. Otherwise the default backoff applies.
  - The default is exponential backoff, `0.5s × 2^attempt`, capped at 8s (`calculateDefaultRetryTimeoutMillis`, line 2113).
  - Jitter then shortens the delay by a random 0–25%.
  - With 2 retries, the waits are about 0.5s and then 1s, before jitter.
```

### L: 5,226 lines

- Claude's tool call: `no Read was attempted`
- Hook result: not blocked
- Then Claude ran: no bulk-read
- Claude's final answer:

```
String-format constructors in `src/schemas.ts` (line of each `export const`):

- **Base:** `$ZodStringFormat` (437), `$ZodCustomStringFormat` (1277)
- **IDs:** `$ZodGUID` (454), `$ZodUUID` (473), `$ZodNanoID` (693), `$ZodCUID` (732, deprecated), `$ZodCUID2` (746), `$ZodULID` (763), `$ZodXID` (777), `$ZodKSUID` (791)
- **Web and text:** `$ZodEmail` (500), `$ZodURL` (587), `$ZodEmoji` (672)
- **ISO date/time:** `$ZodISODateTime` (815), `$ZodISODate` (832), `$ZodISOTime` (854), `$ZodISODuration` (871)
- **Network:** `$ZodIPv4` (893), `$ZodIPv6` (920), `$ZodMAC` (950), `$ZodCIDRv4` (969), `$ZodCIDRv6` (1002)
- **Encodings and tokens:** `$ZodBase64` (1047), `$ZodBase64URL` (1085), `$ZodJWT` (1247)
- **Other:** `$ZodE164` (1114), `$ZodCreditCard` (1150), `$ZodIBAN` (1200)

`$ZodString` (399) is the plain string type, not a format constructor.
```

### XL: 10,790 lines

- Claude's tool call: `Read {"file_path":"/home/user/lds/.dev/proof/work/XL/src/messages.ts"}`
- Hook result: **blocked**
- Then Claude ran: `bulk-read --question "Which parameters does the streaming create call (overload/params type) accept that the non-streaming one does not? Where are the stream event types (e.g. RawMessageStreamEvent) defined?" --paths '/home/user/lds/.dev/proof/work/XL/src/messages.ts'`
- Claude's final answer:

```
- **Parameters:** The streaming call accepts no parameters beyond `stream`. `MessageCreateParamsStreaming` (`src/messages.ts:9912-9924`) extends the shared `MessageCreateParamsBase` (`9485-9891`) and sets `stream: true` as required. The non-streaming type (`9898-9910`) has `stream?: false` as optional.
- **Overload:** The streaming `create` overload (`src/messages.ts:126-129`) returns `APIPromise<Stream<BetaRawMessageStreamEvent>>`.
- **Event types:** `BetaRawMessageStreamEvent` is a union defined at `src/messages.ts:6516-6522`. It covers the message start, delta and stop events and the content-block start, delta and stop events. Only `Beta`-prefixed event types are defined in this file.
- **Not in this file:** `Stream` is imported from `../../../core/streaming` (line 5).

I didn't read the file directly. A `bulk-read` summary supplied these line numbers and types, so I haven't checked them against the source.
```

## 2. The same command typed by hand in a plain terminal (no agent)

`bash --noprofile --norc`, after installing with `client/install.sh` and `lessusage setup`:

```
Less Usage 0.1.0: checking this computer

  [ok]   bash 5.2.21(1)-release
  [ok]   curl 8.5.0
  [ok]   jq-1.7
  [ok]   Access key found in /home/user/lds/.dev/proof/home/.config/lessusage/config
  [ok]   Less Usage service reachable at http://127.0.0.1:46001
  [info] Files over 350 lines are sent through Less Usage.

Everything looks good.
```

### S: 628 lines · `node_modules/@anthropic-ai/sdk/src/lib/environments/worker.ts`

```
$ bulk-read --question "How does the worker decide when to stop, and what does it do on each kind of error?" --paths node_modules/@anthropic-ai/sdk/src/lib/environments/worker.ts
- `EnvironmentWorker.run(signal?)` — worker.ts:253-281 — polls until `signal` or the constructor's signal aborts; `autoStop: false` is passed to `WorkPoller` (266-268), so the poller does not stop on its own.
- `WorkItemRun.handle()` — worker.ts:434-436 — holds the lease for the item, ending when the item's signal aborts.
- Lease loss — worker.ts:476, 481, 556 — `stopSignal` aborts when the lease is lost. The serve path returns early, `cleanEnd` becomes false, and the runner receives `leaseLost: this.lease.lost`.
- Terminated session — worker.ts:453-455 — the item is skipped without running tools. Force-stop is described in the doc comment (worker.ts:171-172), but the Lease code is not in the provided files.
- Clean end — worker.ts:481 — `cleanEnd = !stopSignal.aborted` after the runner finishes. This gates the final memory sync (575).
- `run()` per-item errors — worker.ts:277-279 — caught and logged as `work item failed`; the loop continues to the next item.
- `#handlePolled` — worker.ts:291-296 — if the lease was lost, the work span is ended.
- `#serveSession` catch — worker.ts:482-484 — if `stopSignal` is aborted, the error is logged as `work item interrupted` and swallowed; otherwise it is rethrown.
- `#serveSession` finally — worker.ts:485-488 — always runs skill cleanup, then memory save and removal.
- `setupSkills` failure — worker.ts:471-475 — logged as a warning and the session continues without skills.
- `#readSession` — worker.ts:491-505 — retries failed reads with backoff (`READ_BACKOFF_START_MS` 1s, `READ_BACKOFF_CAP_MS` 8s) until the signal aborts. It throws immediately on `isFatal4xx(e)` or abort. Each attempt is bounded by `WORK_REQUEST_TIMEOUT_MS`.
- Missing sessions token with memory stores — worker.ts:513-520 — throws `SessionMemoryError`. It is thrown inside the try block, so it is rethrown by the catch at 483 unless the stop signal has aborted.
- Memory-disabled path — worker.ts:512 — with `memorySyncIntervalMs === null`, memory is skipped entirely.
- Memory save on teardown — worker.ts:569-587 — the final sync runs only after a clean end. The flush always runs. Both are bounded by `MEMORY_FLUSH_TIMEOUT_MS`, and `#saveWithinTimeout` logs a warning if cut off (589-600).
- `handleItem` argument errors — worker.ts:342-357 — throws `AnthropicError` when `workId`, `environmentId`, or `sessionId` is missing, or when neither an environment key nor a work secret is present.
- Unresolvable credential — worker.ts:403-407 — the `WorkItemRun` constructor throws when neither a sessions token nor an environment key is available.
- `handleItem` error handling — worker.ts:372 — calls `itemRun.handle()` without a try/catch, so errors propagate to the caller except those swallowed inside `#serveSession`.
- Not in the provided files: the force-stop implementation and the `Lease` class internals.
Less Usage: read 1 file (628 lines) for you. About 12,081 tokens stayed out of your context (estimated). Cost: $0.0030.
```

### M: 3,130 lines · `node_modules/@anthropic-ai/sdk/src/client.ts`

```
$ bulk-read --question "What are the retry rules: which responses are retried, the default number of retries, and how the delay between retries is calculated?" --paths node_modules/@anthropic-ai/sdk/src/client.ts
- `BaseAnthropic.constructor` default retries — node_modules/@anthropic-ai/sdk/src/client.ts:1123 — `maxRetries` defaults to 2 via `validatePositiveInteger('maxRetries', options.maxRetries ?? 2)`; the `ClientOptions.maxRetries` doc also states `@default 2` (line 884).
- `BaseAnthropic.makeRequest` per-request override — node_modules/@anthropic-ai/sdk/src/client.ts:1679-1682 — uses `options.maxRetries ?? this.maxRetries`, and forces `maxRetries = 0` when the request body is a stream (`isStreamBody`).
- `BaseAnthropic.shouldRetry(response, options)` — node_modules/@anthropic-ai/sdk/src/client.ts:2032-2070 — decides retryable responses in this order:
  - A 401 on a request that used the token cache, not yet refreshed for this request: invalidates the token cache and retries once (lines 2039-2048).
  - `x-should-retry: true` retries; `x-should-retry: false` does not retry (lines 2051-2055).
  - Status 408 retries (line 2058).
  - Status 409 retries (line 2061).
  - Status 429 retries (line 2064).
  - Status 500 and above retries (line 2067).
  - Any other status does not retry (line 2069).
- Connection-level failures (`makeRequest`, lines 1716-1791) retry when `retriesRemaining` is nonzero, including timeouts (`isAbortError` or timeout text match). With middleware present, non-timeout, non-retryable middleware errors are thrown without retry (lines 1735-1746).
- Retry gating for responses: a response is retried only when `retriesRemaining` is nonzero and `shouldRetry` is true (line 1808). The streaming-body resend path also skips retry when `x-should-retry` is `'false'` (line 1873).
- `BaseAnthropic.retryRequest` delay — node_modules/@anthropic-ai/sdk/src/client.ts:2072-2111 — the server's `retry-after-ms` header is read first, then `retry-after` (seconds, or an HTTP date). The value is used only if it is positive and at most `2 ** 31 - 1` ms (line 2104); otherwise the default is used. The wait is `sleep(timeoutMillis, options.signal)`, then `makeRequest` runs with `retriesRemaining - 1`.
- `BaseAnthropic.calculateDefaultRetryTimeoutMillis` — node_modules/@anthropic-ai/sdk/src/client.ts:2113-2126 — delay is `min(0.5 * 2^numRetries, 8)` seconds, where `numRetries = maxRetries - retriesRemaining`, multiplied by a jitter of `1 - random * 0.25` (up to 25% reduction), then converted to milliseconds.
Less Usage: read 1 file (3,130 lines) for you. About 71,253 tokens stayed out of your context (estimated). Cost: $0.0097.
```

### L: 5,226 lines · `node_modules/zod/src/v4/core/schemas.ts`

```
$ bulk-read --question "List every schema constructor that handles string formats (email, url, uuid and so on), with the line where each is defined." --paths node_modules/zod/src/v4/core/schemas.ts
- `$ZodStringFormat` — node_modules/zod/src/v4/core/schemas.ts:437 — base constructor that all string formats initialize from.
- `$ZodGUID` — node_modules/zod/src/v4/core/schemas.ts:454
- `$ZodUUID` — node_modules/zod/src/v4/core/schemas.ts:473
- `$ZodEmail` — node_modules/zod/src/v4/core/schemas.ts:500
- `$ZodURL` — node_modules/zod/src/v4/core/schemas.ts:587
- `$ZodEmoji` — node_modules/zod/src/v4/core/schemas.ts:672
- `$ZodNanoID` — node_modules/zod/src/v4/core/schemas.ts:693
- `$ZodCUID` — node_modules/zod/src/v4/core/schemas.ts:732 (deprecated)
- `$ZodCUID2` — node_modules/zod/src/v4/core/schemas.ts:746
- `$ZodULID` — node_modules/zod/src/v4/core/schemas.ts:763
- `$ZodXID` — node_modules/zod/src/v4/core/schemas.ts:777
- `$ZodKSUID` — node_modules/zod/src/v4/core/schemas.ts:791
- `$ZodISODateTime` — node_modules/zod/src/v4/core/schemas.ts:815
- `$ZodISODate` — node_modules/zod/src/v4/core/schemas.ts:832
- `$ZodISOTime` — node_modules/zod/src/v4/core/schemas.ts:854
- `$ZodISODuration` — node_modules/zod/src/v4/core/schemas.ts:871
- `$ZodIPv4` — node_modules/zod/src/v4/core/schemas.ts:893
- `$ZodIPv6` — node_modules/zod/src/v4/core/schemas.ts:920
- `$ZodMAC` — node_modules/zod/src/v4/core/schemas.ts:950
- `$ZodCIDRv4` — node_modules/zod/src/v4/core/schemas.ts:969
- `$ZodCIDRv6` — node_modules/zod/src/v4/core/schemas.ts:1002
- `$ZodBase64` — node_modules/zod/src/v4/core/schemas.ts:1047
- `$ZodBase64URL` — node_modules/zod/src/v4/core/schemas.ts:1085
- `$ZodE164` — node_modules/zod/src/v4/core/schemas.ts:1114
- `$ZodCreditCard` — node_modules/zod/src/v4/core/schemas.ts:1150
- `$ZodIBAN` — node_modules/zod/src/v4/core/schemas.ts:1200
- `$ZodJWT` — node_modules/zod/src/v4/core/schemas.ts:1247
- `$ZodCustomStringFormat` — node_modules/zod/src/v4/core/schemas.ts:1277 (generic format, takes a user `fn`)
Less Usage: read 1 file (5,226 lines) for you. About 93,418 tokens stayed out of your context (estimated). Cost: $0.0130.
```

### XL: 10,790 lines · `node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts`

```
$ bulk-read --question "Which parameters does the streaming create call accept that the non-streaming one does not, and where are the stream event types defined?" --paths node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts
- `MessageCreateParamsStreaming` — messages.ts:9912-9924 — adds no parameters. It extends `MessageCreateParamsBase` like `MessageCreateParamsNonStreaming` (messages.ts:9898), and differs only in `stream`, which is required with type `true` (line 9923). The non-streaming variant has `stream?: false` (line 9909).
- `Messages.create` overloads — messages.ts:125-133 — the streaming overload takes `MessageCreateParamsStreaming` and returns `APIPromise<Stream<BetaRawMessageStreamEvent>>`. The non-streaming overload returns `APIPromise<BetaMessage>`.
- `BetaRawMessageStreamEvent` — messages.ts:6516-6522 — union of the six streaming event types:
  - `BetaRawMessageStartEvent` — messages.ts:6506
  - `BetaRawMessageDeltaEvent` — messages.ts:6430
  - `BetaRawMessageStopEvent` — messages.ts:6512
  - `BetaRawContentBlockStartEvent` — messages.ts:6398
  - `BetaRawContentBlockDeltaEvent` — messages.ts:6390
  - `BetaRawContentBlockStopEvent` — messages.ts:6424
- `Stream` — imported at messages.ts:5 from `../../../core/streaming`; its definition is not in the provided files.
Less Usage: read 1 file (10,790 lines) for you. About 178,349 tokens stayed out of your context (estimated). Cost: $0.1153.
```

### XXL: 38,907 lines · `node_modules/vite/dist/node/chunks/node.js`

```
$ bulk-read --question "Where is the dev server's HTTP request pipeline set up, and which middlewares does it register, in order?" --paths node_modules/vite/dist/node/chunks/node.js
- `_createServer` — node_modules/vite/dist/node/chunks/node.js:25778-26028 — creates the connect app (`middlewares`) and HTTP server, then calls `applyMiddlewares` (line 26008) to register the pipeline.
- `applyMiddlewares` — node_modules/vite/dist/node/chunks/node.js:26081-26125 — registers middlewares in this order:
  1. `timeMiddleware(root)` — only if time debugging is enabled (line 26085)
  2. `rejectInvalidRequestMiddleware()` (line 26086)
  3. CORS via `(0, import_lib.default)(...)` — unless `cors === false` (line 26088)
  4. `hostValidationMiddleware(allowedHosts, false)` — unless `allowedHosts === true` or `server.https` is set (line 26090)
  5. Middlewares added by `configureServer` hooks (postHooks collected at line 26096), plus `cachedTransformMiddleware(server)` unless `experimental.bundledDev` (line 26097)
  6. `proxyMiddleware(...)` — only if `server.proxy` is set (line 26099–26100)
  7. `baseMiddleware(config.rawBase, ...)` — only if `config.base !== "/"` (line 26103)
  8. `/__open-in-editor` launch-editor middleware (line 26104)
  9. Inline HMR ping handler for `text/x-vite-ping` accept header (line 26105–26107)
  10. `servePublicMiddleware(...)` — only if `publicDir` is set (line 26109)
  11. Bundled-dev branch: `triggerLazyBundlingMiddleware` and `memoryFilesMiddleware` (lines 26110–26112); otherwise `transformMiddleware(server)`, `serveRawFsMiddleware(server)`, `serveStaticMiddleware(server)` (lines 26114–26116)
  12. `htmlFallbackMiddleware(...)` — only when `appType` is `spa` or `mpa` (line 26118)
  13. Post hooks returned from `configureServer` run (line 26119)
  14. `indexHtmlMiddleware(...)` and `notFoundMiddleware()` — only when `appType` is `spa` or `mpa` (lines 26120–26123)
  15. `errorMiddleware(server, !!middlewareMode)` (line 26124)

Not in the provided files: the body of the `configureServer` hooks that feed step 5 and the ordering of the connect `use` calls beyond what is shown here.
Less Usage: read 1 file (38,907 lines) for you. About 749,966 tokens stayed out of your context (estimated). Cost: $0.4723.
```

## 3. Tokens and cost, with and without Less Usage

### Across the size sweep (measured token counts)

"Whole file" is the file as a Read returns it (line-numbered), counted with Anthropic's token counter. "Answer" is the bulk-read answer, counted the same way. Agent cost is what putting those tokens into a Sonnet 5.5 agent's context costs once (cache write, $2.50 per million); every later turn re-reads them at $0.10 per million.

| Size | Lines | Whole file (tokens) | Answer (tokens) | Kept out of context | Agent cost without | Agent cost with | Less Usage charge | Total with |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| S | 628 | 13,162 | 1,165 | 11,997 (91.1%) | $0.0329 | $0.0029 | $0.0030 | $0.0059 |
| M | 3,130 | 72,168 | 1,004 | 71,164 (98.6%) | $0.1804 | $0.0025 | $0.0097 | $0.0122 |
| L | 5,226 | 94,390 | 1,057 | 93,333 (98.9%) | $0.2360 | $0.0026 | $0.0130 | $0.0156 |
| XL | 10,790 | 178,745 | 496 | 178,249 (99.7%) | $0.4469 | $0.0012 | $0.1153 | $0.1166 |
| XXL | 38,907 | 750,758 | 875 | 749,883 (99.9%) | $1.8769 | $0.0022 | $0.4723 | $0.4745 |

Caveat for XL and XXL: Claude Code won't Read a file over 256 KB in one call. An agent without Less Usage reads such a file in parts or searches it, so for those two sizes "agent cost without" is the cost of reading the whole file in parts. The real XL session below shows the agent searched instead.

### Real Claude Code sessions: same task, with and without (measured)

Same prompt, same file, same model. "Without" ran in a separate home folder with nothing installed. Less Usage's charge is added to the "with" total.

| Size | Lines | Run | Turns | Context written (tokens) | Context re-read (tokens) | Output | Claude Code cost | Less Usage | Total |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| S | 628 | with | 3 | 8,062 | 52,572 | 858 | $0.0340 | $0.0035 | $0.0375 |
| S | 628 | without | 2 | 18,307 | 32,716 | 843 | $0.0575 | – | $0.0575 |
| M | 3,130 | with | 5 | 9,051 | 98,533 | 961 | $0.0421 | $0.0000 | $0.0421 |
| M | 3,130 | without | 5 | 28,198 | 114,583 | 974 | $0.0917 | – | $0.0917 |
| L | 5,226 | with | 3 | 15,478 | 61,857 | 908 | $0.0540 | $0.0000 | $0.0540 |
| L | 5,226 | without | 3 | 31,798 | 78,931 | 1,277 | $0.1002 | – | $0.1002 |
| XL | 10,790 | with | 4 | 5,470 | 74,488 | 642 | $0.0275 | $0.1137 | $0.1412 |
| XL | 10,790 | without | 4 | 6,781 | 73,842 | 636 | $0.0307 | – | $0.0307 |

## 4. Timings against Netlify's limits

Relay time is measured inside the relay (what a Netlify Function would run for); the model time is the part spent waiting for Anthropic. Netlify's documentation gives synchronous functions 60 s; the `@netlify/functions` package's own default constant is 30 s. For this sweep the relay's deadline was raised so every size shows its true time.

| Size | Lines | Relay time | Model time | Client wall time | Under 30 s | Under 60 s |
|---|---:|---:|---:|---:|:---:|:---:|
| S | 628 | 8.8 s | 8.8 s | 8.9 s | yes | yes |
| M | 3,130 | 4.3 s | 4.3 s | 4.4 s | yes | yes |
| L | 5,226 | 6.2 s | 6.2 s | 6.3 s | yes | yes |
| XL | 10,790 | 4.9 s | 4.9 s | 4.9 s | yes | yes |
| XXL | 38,907 | 27.5 s | 27.5 s | 27.6 s | yes | yes |
| code-write | | 7.6 s | | 7.7 s | yes | yes |

## 5. Fail-open with a real, working key

### A real Claude Code session where the model call is cut off

A second relay with its deadline forced to 3 s, so the real Anthropic call is aborted part-way through, which is what happens when a time limit is hit. Run 2026-12-03T23:04:09.081Z; sessions needed: 1 (a session in which Claude chose Grep instead of bulk-read doesn't exercise the failure).

```
→ Read {"file_path":"/home/user/lds/.dev/proof/work/failopen/src/worker.ts"}
  ← [blocked/error] PreToolUse:Read hook error: Less Usage: worker.ts is a large file (628 lines, about 6,879 tokens). Instead of reading it whole, ask about it; you get back only the parts you need, with line numbers: ⏎ bulk-read --question "<what you need to know>" --paths '/home/user/lds/.dev/proof/work/failopen/src/worker.ts' ⏎ To change the file, first read only the lines you need: Read with offset and limit (up
→ Skill {"skill":"lessusage:bulk-reader","args":"How does the worker decide when to stop, and what does it do on each kind of error? Path: /home/user/lds/.dev/proof/work/failopen/src/worker.ts"}
  ← Launching skill: lessusage:bulk-reader
→ Bash bulk-read --question "How does the worker decide when to stop (loop exit conditions, shutdown, limits), and what does it do on each kind of error (retry, backoff, skip, abort, log, rethrow)? List each error type/branch with its handling." --paths '/home/user/lds/.dev/proof/work/failopen/src/worker.ts'
  ← [blocked/error] Exit code 3 ⏎ Less Usage couldn't help this time: This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps. Read the files normally instead.
→ Read {"file_path":"/home/user/lds/.dev/proof/work/failopen/src/worker.ts","limit":350}
  ← 1	import { AnthropicError } from '../../core/error'; ⏎ 2	import type { Anthropic } from '../../client'; ⏎ 3	import type { BetaSelfHostedWork } from '../../resources/beta/environments/work';
→ Read {"file_path":"/home/user/lds/.dev/proof/work/failopen/src/worker.ts","offset":351,"limit":300}
  ← 351	      throw new AnthropicError('handleItem: sessionId is required — pass it or set ANTHROPIC_SESSION_ID'); ⏎ 352	    } ⏎ 353	    if (!environmentKey && !workSecret) {
```

Relay log for that request (metadata only):

```
{"ts":"2026-12-03T23:04:19.705Z","event":"delegate","request_id":"54a1dc16-83a7-4766-80be-23932b97edbd","provider":"anthropic","prompt_version":"2026-12-03.2","key_id":"phase0","user_id":null,"bytes_in":28451,"mode":"bulk-read","files_count":1,"status":504,"error_code":"timeout","duration_ms":3009,"provider_ms":3004}
```

Final answer: 

```
The bulk-read helper timed out, so I read `src/worker.ts` directly. The lease logic lives in `internal/environments/lease`, which I didn't open.

**When it stops**
- `run()` polls in a `for await` loop and ends only when the external abort signal fires (`src/worker.ts:253-281`). One failed item doesn't end it.
- Each item runs under `lease.holdDuring(...)`, which supplies a `stopSignal` (`:434-436`). That signal is aborted by the caller's signal, a lost lease, or an API shutdown. This is mostly inferred from the doc comments.
- Within an item, the run ends when the `SessionToolRunner` finishes (`:563`). It also ends early if the session is already `terminated` (`:453`), the work item isn't for a session (`:441`), or `stopSignal` is aborted (`:476`).

**Errors**
- **Failed item in `run()`:** the error is logged ("work item failed") and the loop continues with the next item (`:277-279`).
- **Error while serving a session:** if `stopSignal` is aborted, it's logged as "work item interrupted" and swallowed. Otherwise it's rethrown (`:482-484`).
- **Failed session read:** it retries forever with backoff and jitter (1–8s) until the lease ends. A fatal 4xx or an aborted signal rethrows instead (`:491-505`).
- **Skill setup failure:** logged as a warning, and the item continues (`:470-475`).
- **No sessions token and memory stores attached:** throws `SessionMemoryError`. This is skipped if memory sync is `null` (`:513-521`).
- **Missing config:** missing ids or credentials throw `AnthropicError`, both in `handleItem` (`:342-357`) and in the `WorkItemRun` constructor (`:403-408`). `run()` also throws immediately if `environmentId` or `environmentKey` is missing.
- **Cleanup (`finally`):** skills are always cleaned up. Memory gets a final sync only after a clean end, then a flush, each bounded by a timeout. If either is cut off, it logs a warning (`:485-488`, `:569-600`).
- **After a lost lease:** the tracing span is ended without recording the error (`:295`). The doc comment says a failure after the lease was lost is logged and not thrown.
```

`lessusage status` afterwards:

```
Paused for a few minutes, so files are read normally.
Reason: This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps.
Run `lessusage resume` to end the pause now.
```

### By hand

```
# relay deadline cut the real call off
$ bulk-read ...  → exit 3
Less Usage couldn't help this time: This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps. Read the files normally instead.
$ lessusage status
Paused for a few minutes, so files are read normally.
Reason: This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps.
Run `lessusage resume` to end the pause now.
# the Read hook while paused (first time, then second time)
{"systemMessage":"Less Usage is stepping aside for a few minutes, so files are being read normally. Reason: This took longer than Less Usage allows, so your coding tool will do this step itself. Asking about fewer or smaller files helps."}
(no output: read allowed)

# wrong Less Usage key (Anthropic key fine)  → exit 3
Less Usage couldn't help this time: Your Less Usage key wasn't recognised. (Your key is the private code that connects your coding tool to your Less Usage account.) You can create a new one in your Less Usage account. Until then, your coding tool works as usual, without the savings. Read the files normally instead.

# service unreachable  → exit 3
Less Usage couldn't help this time: Couldn't connect to the Less Usage service. Check this computer's internet connection. Read the files normally instead.
$ lessusage status
Paused for a few minutes, so files are read normally.
Reason: Couldn't connect to the Less Usage service. Check this computer's internet connection.
Run `lessusage resume` to end the pause now.

# recovery: next request works, pause ends by itself  → exit 0
Less Usage: read 1 file (3,130 lines) for you. About 72,146 tokens stayed out of your context (estimated). Cost: $0.0093.
$ lessusage status
Active: files over 350 lines are read through Less Usage (http://127.0.0.1:33209).
# the Read hook after recovery
deny
```

## 6. code-write

```
Wrote /home/user/lds/.dev/proof/generated/teams.ts (117 lines), following node_modules/@anthropic-ai/sdk/src/resources/models.ts. Checked: the spec, the reference's style, and only real functions and imports.
Less Usage: about 6,016 tokens of reading and writing stayed out of your context (estimated). Cost: $0.0446.
```

Self-check passed: true · model calls: 2

<details><summary>The generated file</summary>

```ts
import { APIResource } from '../core/resource';
import { APIPromise } from '../core/api-promise';
import { Page, type PageParams, PagePromise } from '../core/pagination';
import { buildHeaders } from '../internal/headers';
import { RequestOptions } from '../internal/request-options';
import { startApiCallSpan } from '../internal/tracing';
import { path } from '../internal/utils/path';

export class Teams extends APIResource {
  /**
   * Get a specific team.
   *
   * @example
   * ```ts
   * const team = await client.teams.retrieve('team_id');
   * ```
   */
  retrieve(
    teamID: string,
    params: TeamRetrieveParams | null | undefined = {},
    options?: RequestOptions,
  ): APIPromise<Team> {
    const { workspace_id } = params ?? {};
    return this._client.get(path`/v1/teams/${teamID}`, {
      ...options,
      headers: buildHeaders([
        { ...(workspace_id != null ? { 'anthropic-workspace-id': workspace_id } : undefined) },
        options?.headers,
      ]),
      __span: startApiCallSpan(this._client, 'anthropic.teams.retrieve', options, {
        route: '/v1/teams/{team_id}',
        attributes: { 'anthropic.team.id': teamID },
      }),
    });
  }

  /**
   * List teams.
   *
   * @example
   * ```ts
   * // Automatically fetches more pages as needed.
   * for await (const team of client.teams.list()) {
   *   // ...
   * }
   * ```
   */
  list(
    params: TeamListParams | null | undefined = {},
    options?: RequestOptions,
  ): PagePromise<TeamsPage, Team> {
    const { workspace_id, ...query } = params ?? {};
    return this._client.getAPIList('/v1/teams', Page<Team>, {
      query,
      ...options,
      headers: buildHeaders([
        { ...(workspace_id != null ? { 'anthropic-workspace-id': workspace_id } : undefined) },
        options?.headers,
      ]),
      __span: startApiCallSpan(this._client, 'anthropic.teams.list', options, {
        route: '/v1/teams',
        queryParams: ['after_id', 'before_id', 'limit'],
      }),
    });
  }
}

export type TeamsPage = Page<Team>;

export interface Team {
  /**
   * Unique team identifier.
   */
  id: string;

  /**
   * RFC 3339 datetime string representing the time at which the team was created.
   */
  created_at: string;

  /**
   * A human-readable name for the team.
   */
  name: string;

  /**
   * Object type.
   *
   * For Teams, this is always `"team"`.
   */
  type: 'team';
}

export interface TeamRetrieveParams {
  /**
   * Optional header to select the Workspace for this request. The value is a
   * Workspace ID.
   */
  workspace_id?: string;
}

export interface TeamListParams extends PageParams {
  /**
   * Header param: Optional header to select the Workspace for this request. The
   * value is a Workspace ID.
   */
  workspace_id?: string;
}

export declare namespace Teams {
  export {
    type Team as Team,
    type TeamsPage as TeamsPage,
    type TeamRetrieveParams as TeamRetrieveParams,
    type TeamListParams as TeamListParams,
  };
}

```

</details>

## 7. What this shows

1. **The whole path works for real.** The hook blocked real Reads in Claude Code; Claude ran bulk-read and answered from it (S and XL sessions); the same command works by hand in a plain terminal; and with a working key every failure (real model call cut off, wrong Less Usage key, service unreachable) produced one plain-English line, a short pause instead of a loop, and Claude carried on by reading normally. The next success ended the pause by itself.
2. **Context: 91% to 99.9% fewer tokens per question.** Answers were 496–1,165 tokens against 13,162–750,758 for the whole file.
3. **Real sessions: 35%, 54% and 46% cheaper end to end on the 628-, 3,130- and 5,226-line files** (Less Usage's own charge included; on the 3,130- and 5,226-line files the saving came from the block alone, see 5). These are single-question sessions; in a long session the difference grows, because a whole file read early is re-read from cache on every later turn.
4. **The 10,790-line file cost more with Less Usage ($0.1412 vs $0.0307).** Two reasons: Claude Code refuses whole-file Reads over 256 KB, so the agent without Less Usage simply searched; and at 178,745 tokens the bulk-read crossed Haiku 5.5's 100K-token line, above which input costs 5× more. Splitting large files into parallel reads under 100K tokens each would keep every call on the cheaper rate and cut time.
5. **After a block, Claude doesn't always choose bulk-read.** In the 3,130- and 5,226-line sessions it searched and read a few targeted lines instead. That still saved money, but none of it passes through Less Usage, so a dashboard counting only bulk-read would under-report savings.
6. **Timings: every size answered in 27.5 s or less,** under both 30 s and 60 s; the 38,907-line file (750,758 tokens) took 27.5 s, only 2.5 s inside 30 s. Which limit Netlify enforces can only be confirmed on a real deploy.
7. **Smaller issues found:** the hook's "about N tokens" figure is about half the real count (it divides bytes by 4; line-numbered code measured about 2 bytes per token). Calls cut off at the deadline are billed by Anthropic for the work done but record no cost in our log, which Phase 1's usage metering must account for.

