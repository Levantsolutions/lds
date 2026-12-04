# Phase 0 proof: real end-to-end run

Second run: 2026-12-04T03:23:57.378Z · relay prompt version `2026-12-04.1` · agent model for the Claude Code sessions: `claude-sonnet-5-5`. First run, for comparison: 2026-12-03T23:00:20.612Z (prompt version `2026-12-03.2`).

Everything below came from real requests to Anthropic through the Less Usage relay (the same function code Netlify runs), on real public open-source files. The relay ran with its production settings: it gives up at 25 s, and reads over about 90,000 tokens are split into parts read at the same time. Raw data: `docs/proof-data/` (session transcripts are not committed).

## Before and after the fixes

What changed between the runs: large reads are split into parts under Haiku 5.5's 100,000-token price step and read at the same time; the block message names bulk-read as the tool for questions about a file, and tells Claude when Grep is cheaper (files over 256 KB, which Claude Code won't open whole); the token estimate in that message divides bytes by 1.9 instead of 4; the relay gives up at 25 s instead of 50 s; and calls cut off part-way are now metered.

| What was checked | First run | Second run |
|---|---|---|
| 10,790-line file: Less Usage's charge for the same question | $0.1153 (one call, 178,839 tokens, above the 100K price step) | $0.0241 (3 parts, each under 100K) |
| 10,790-line file: session total with Less Usage vs without | $0.1412 vs $0.0307 (**4.60×**) | $0.0597 vs $0.0307 (**1.94×**; 1 run with Less Usage; the without figure is the first run's, because the second run's was stopped by the spend limit) |
| 10,790-line file: Claude used bulk-read | 1 of 1 | 1 of 1 |
| 3,130-line file: Claude used bulk-read after the block | 0 of 1 | **3 of 3** |
| 5,226-line file: Claude used bulk-read | 0 of 1 | **0 of 3** (Claude never tried to Read the file, so nothing was blocked) |
| 3,130-line file: session total with vs without | $0.0421 vs $0.0917 | $0.0379 vs $0.0885 (average of 3 runs with, 3 runs without) |
| 5,226-line file: session total with vs without | $0.0540 vs $0.1002 | $0.0459 vs $0.0478 (average of 3 runs with, 3 runs without) |
| 38,907-line file: relay time | 27.5 s (deadline raised to 110 s for measuring) | 8.8 s with the 25 s deadline, 10 parts |
| 38,907-line file: Less Usage's charge | $0.4723 | $0.0981 |
| Token estimate in the block message, 10,790-line file (real count 178,745) | 81,774 (bytes ÷ 4) | 172,156 (bytes ÷ 1.9) |

Automated checks in the second run's session, with the real key set (`npm run check`):

```
Test Files  6 passed (6)
      Tests  75 passed (75)
1..61
Real-provider leak test in tests/retention/zero-retention.test.ts: RAN (no SKIPPED notice; key was set; all tests passed)
```

## 1. The hook blocking a real Read, and what Claude did next

Every session with Less Usage, in order. "Tools" is the sequence of tool calls Claude made.

| Size | Lines | Run | Tools Claude used | bulk-read called |
|---|---:|---:|---|:---:|
| M | 3,130 | 1 | Read → Skill → bulk-read | yes |
| M | 3,130 | 2 | Read → Skill → bulk-read | yes |
| M | 3,130 | 3 | Read → bulk-read | yes |
| L | 5,226 | 1 | Grep → Grep | **no** |
| L | 5,226 | 2 | Grep → Grep | **no** |
| L | 5,226 | 3 | Grep → Grep | **no** |
| XL | 10,790 | 1 | Glob → Read → Skill → bulk-read | yes |
| XL | 10,790 | 2 | did not run: 400 You have reached your specified API usage limits. | – |
| XL | 10,790 | 3 | did not run: 400 You have reached your specified API usage limits. | – |

### M: 3,130 lines (run 1)

What Claude was told when its Read was blocked:

```
PreToolUse:Read hook error: Less Usage: client.ts is a large file (3,130 lines, about 72,178 tokens). Use bulk-read to answer your question about it: a smaller model reads the file and returns only the answer, with exact line numbers, for a small fraction of these tokens. Use it rather than Grep plus partial reads for anything beyond finding one exact name: how something works, where something happens, or a list of things.
bulk-read --question "<your question about the file>" --paths '/home/user/lds/.dev/proof/work/M/src/client.ts'
To change the file afterwards, Read only the lines the answer points to, with offset and limit (up to 350 lines at a time).
```

Then Claude ran: `bulk-read --question "What are the retry rules: which responses/errors are retried, the default number of retries, and how is the delay between retries calculated (backoff, jitter, Retry-After, max)? Give line numbers." --paths '/home/user/lds/.dev/proof/work/M/src/client.ts'`

What came back (this is all that entered Claude's context):

```
- `BaseAnthropic` constructor default retry count — src/client.ts:1123 — `maxRetries = validatePositiveInteger('maxRetries', options.maxRetries ?? 2)`, so the default is 2.
- `ClientOptions.maxRetries` — src/client.ts:880-886 — documented as default 2; the per-request `options.maxRetries` overrides the client value (src/client.ts:1679).
- `BaseAnthropic.makeRequest()` streaming bodies — src/client.ts:1680-1682 — if the body is a stream (`isStreamBody`), `maxRetries` is forced to 0.
- Network/fetch errors — src/client.ts:1716-1791 — retried while `retriesRemaining` is nonzero, unless the error is a middleware error that is not retryable (src/client.ts:1735-1746) or the request was user-aborted (src/client.ts:1719-1721). Timeouts and retryable errors are retried (src/client.ts:1737). Exhausted retries throw `APIConnectionTimeoutError` for timeouts (src/client.ts:1777-1781) or `APIConnectionError` (src/client.ts:1787-1790).
- HTTP non-OK responses — src/client.ts:1806-1829 — retried when `shouldRetry` returns true and retries remain.
- `BaseAnthropic.shouldRetry()` rules — src/client.ts:2032-2070, in order:
  - 401 when the request used the token cache and has not yet refreshed: invalidate the token cache and retry once (src/client.ts:2039-2048).
  - `x-should-retry: true` retries; `false` does not (src/client.ts:2051-2055).
  - 408, 409, 429 retry (src/client.ts:2058-2064).
  - Status 500 and above retry (src/client.ts:2067).
  - All other statuses do not retry (src/client.ts:2069).
- Success-path resend when reading the body fails — src/client.ts:1862-1878 — retry is offered only if `retries` is nonzero and the `x-should-retry` header is not `'false'`.
- `BaseAnthropic.retryRequest()` delay selection — src/client.ts:2072-2111:
  - `retry-after-ms` is read first (src/client.ts:2082-2088).
  - `retry-after` is read as seconds, or as an HTTP date if not numeric, only when `retry-after-ms` gave no value (src/client.ts:2091-2099).
  - A header value is used only if it is positive and at most `2 ** 31 - 1` ms; otherwise the default is used (src/client.ts:2104-2107).
  - Sleep honours `options.signal` (src/client.ts:2108).
- `BaseAnthropic.calculateDefaultRetryTimeoutMillis()` — src/client.ts:2113-2126 — exponential backoff starting at 0.5 s, doubling per retry (`numRetries = maxRetries - retriesRemaining`), capped at 8.0 s, then jitter of up to 25% (`1 - Math.random() * 0.25`), in milliseconds.
Less Usage: read 1 file (3,130 lines) for you. About 71,209 tokens stayed out of your context (estimated). Cost: $0.0098.
```

Claude's final answer:

```
- **Default retries:** 2 (`src/client.ts:1123`). You can override it per client or per request. Streaming request bodies are forced to 0 retries (`:1680-1682`).
- **What gets retried** (`shouldRetry`, `:2032-2070`):
  - Network errors and timeouts, unless the user aborted the request.
  - An `x-should-retry` header decides first: `true` retries and `false` doesn't.
  - Status 408, 409, 429, and any status 500 or above.
  - A 401 gets one retry after the token cache is invalidated and refreshed, if the request used the token cache.
  - Other statuses are not retried.
- **Delay:**
  - If the server sends `retry-after-ms`, or `retry-after` (in seconds or as an HTTP date), that value is used. This only applies when it is positive and at most 2³¹−1 ms (`:2082-2107`).
  - Otherwise the delay is exponential backoff (`:2113-2126`). It starts at 0.5 s, doubles each retry, and is capped at 8 s. Jitter then reduces it by up to 25%.

I didn't read the file directly. A hook blocked the read, so these details come from a `bulk-read` summary with line numbers.
```

### XL: 10,790 lines (run 1)

What Claude was told when its Read was blocked:

```
PreToolUse:Read hook error: Less Usage: messages.ts is a very large file (10,790 lines, about 172,156 tokens), too large to read whole. To find one exact name or string, Grep is cheapest. For a question that needs much of the file (how something works across it, or a complete list of something), ask bulk-read: a smaller model reads the whole file and returns only the answer, with exact line numbers:
bulk-read --question "<your question about the file>" --paths '/home/user/lds/.dev/proof/work/XL/src/messages.ts'
To change the file, Read only the lines you need, with offset and limit (up to 350 lines at a time).
```

Then Claude ran: `bulk-read --question "Which parameters does the streaming create call (overload/params type with stream: true) accept that the non-streaming create params do not? Where are the stream event types (e.g. MessageStreamEvent and its members) defined? Give line numbers." --paths '/home/user/lds/.dev/proof/work/XL/src/messages.ts'`

What came back (this is all that entered Claude's context):

```
- `MessageCreateParamsStreaming` — src/messages.ts:9912-9924 — extends `MessageCreateParamsBase` and only redeclares `stream: true` (line 9923); it adds no parameters.
- `MessageCreateParamsNonStreaming` — src/messages.ts:9898-9910 — extends `MessageCreateParamsBase` and only declares `stream?: false` (line 9909); it adds no parameters.
- `MessageCreateParamsBase` — src/messages.ts:9485-9891 — holds all request parameters shared by both overloads, so the streaming and non-streaming params differ only in the `stream` field.
- `MessageCreateParams` — src/messages.ts:9483 — union type `MessageCreateParamsNonStreaming | MessageCreateParamsStreaming`.
- `Messages.create` streaming overload — src/messages.ts:126-129 — takes `MessageCreateParamsStreaming` and returns `APIPromise<Stream<BetaRawMessageStreamEvent>>`; the non-streaming overload at line 125 takes `MessageCreateParamsNonStreaming` and returns `APIPromise<BetaMessage>`.
- `BetaMessageStreamParams` — src/messages.ts:572 — alias `= MessageCreateParamsBase`.
- `BetaRawMessageStreamEvent` — re-exported in the namespace block at src/messages.ts:10562-10569; its definition is not in the provided lines.
- Other re-exported stream types in src/messages.ts:10562-10569 and 10434: `BetaRawMessageStartEvent`, `BetaRawMessageDeltaEvent`, `BetaRawMessageStopEvent`, `BetaRawContentBlockStartEvent`, `BetaRawContentBlockDeltaEvent`, `BetaRawContentBlockStopEvent`, `BetaRawContentBlockDelta`, and `BetaCompactionContentBlockDelta` (line 10434). Their definitions are not in the provided lines.
- `MessageStreamEvent` — not found in the provided files; it does not appear in the shown lines.
- Not in the provided files: the definitions of `BetaRawMessageStreamEvent` and the other stream event types, and any `MessageStreamEvent` definition.
Less Usage: read 1 file (10,790 lines) for you. About 178,353 tokens stayed out of your context (estimated). Cost: $0.0242.
```

Claude's final answer:

```
- **No extra parameters.** The streaming call accepts nothing the non-streaming one doesn't. `MessageCreateParamsStreaming` (`src/messages.ts:9912-9924`) and `MessageCreateParamsNonStreaming` (`src/messages.ts:9898-9910`) both extend `MessageCreateParamsBase` (`src/messages.ts:9485-9891`). They differ only in `stream`. It is required and `true` when streaming (line 9923). It is optional and `false` otherwise (line 9909).
- **Return type differs.** The streaming overload (`src/messages.ts:126-129`) returns `APIPromise<Stream<BetaRawMessageStreamEvent>>`. The non-streaming overload (line 125) returns `APIPromise<BetaMessage>`.
- **Stream event types are not defined in this file.** `src/messages.ts` only re-exports `BetaRawMessageStreamEvent` and related types such as `BetaRawMessageStartEvent` and `BetaRawContentBlockDeltaEvent`. The re-exports are in the namespace block at `src/messages.ts:10562-10569`. Their definitions are elsewhere, probably in an imported module, and I haven't checked where.
- **No `MessageStreamEvent`.** The summary I used found nothing by that name in this file.
```

## 2. The same command typed by hand in a plain terminal (no agent)

`bash --noprofile --norc`, after installing with `client/install.sh` and `lessusage setup`:

```
Less Usage 0.1.0: checking this computer

  [ok]   bash 5.2.21(1)-release
  [ok]   curl 8.5.0
  [ok]   jq-1.7
  [ok]   Access key found in /home/user/lds/.dev/proof/home/.config/lessusage/config
  [ok]   Less Usage service reachable at http://127.0.0.1:32849
  [info] Files over 350 lines are sent through Less Usage.

Everything looks good.
```

### S: 628 lines · `node_modules/@anthropic-ai/sdk/src/lib/environments/worker.ts`

```
$ bulk-read --question "How does the worker decide when to stop, and what does it do on each kind of error?" --paths node_modules/@anthropic-ai/sdk/src/lib/environments/worker.ts
- `EnvironmentWorker.run(signal?)` — src/lib/environments/worker.ts:253-281 — stops when the `for await` loop over the `WorkPoller` ends, and the poller gets `externalSignal` (the argument, else the constructor's `signal`). The file does not show the poller's own stop logic (inferred).
- `EnvironmentWorker.run` error handling — src/lib/environments/worker.ts:277-279 — any error from one work item is logged as `'work item failed'` and the loop continues polling.
- `WorkItemRun.handle()` — src/lib/environments/worker.ts:434-436 — holds the lease via `lease.holdDuring(...)` with the item's signal. Losing the lease is tracked as `this.lease.lost` (lines 295, 556).
- `EnvironmentWorker.#handlePolled` — src/lib/environments/worker.ts:291-296 — if the lease was aborted (lost), an error is treated as a consequence of losing it, and the poll work span is ended.
- `WorkItemRun.#serveSession` — src/lib/environments/worker.ts:453-456 — returns without running tools when the session status is `'terminated'`.
- `WorkItemRun.#serveSession` — src/lib/environments/worker.ts:476 — returns early if the stop signal is aborted after skill setup.
- `WorkItemRun.#serveSession` — src/lib/environments/worker.ts:481 — `cleanEnd` is true only if the stop signal was not aborted after tools ran; it gates the final memory sync.
- `WorkItemRun.#serveSession` catch — src/lib/environments/worker.ts:482-484 — if the stop signal is aborted, the error is logged as `'work item interrupted'` and swallowed; otherwise it is rethrown.
- `WorkItemRun.#serveSession` finally — src/lib/environments/worker.ts:485-488 — always runs `cleanupSkills()`, and runs `#saveAndRemoveMemory` if memory was mounted.
- `WorkItemRun.#readSession` — src/lib/environments/worker.ts:495-504 — retries the session read with backoff indefinitely while the lease lasts, except it rethrows on a fatal 4xx (`isFatal4xx`) or when the signal is aborted.
- Read backoff constants — src/lib/environments/worker.ts:384-385 — start at 1,000 ms, capped at 8,000 ms.
- Skill setup failure — src/lib/environments/worker.ts:471-475 — logged as a warning and the session continues without skills.
- Missing sessions token with memory stores — src/lib/environments/worker.ts:512-520 — `#memoryStoresFor` throws `SessionMemoryError` when `memorySyncIntervalMs` is not `null`, the item has no sessions token, and the session has a memory store. This flows into the catch at lines 482-484, so it is rethrown and logged by `run`.
- Memory teardown timeouts — src/lib/environments/worker.ts:594-599 — when the final sync or flush is cut off by `MEMORY_FLUSH_TIMEOUT_MS`, a warning is logged and work continues.
- `WorkItemRun` constructor — src/lib/environments/worker.ts:403-408 — throws if there is neither a sessions token nor an environment key.
- `EnvironmentWorker.handleItem(opts?)` — src/lib/environments/worker.ts:342-357 — throws for a missing work ID, environment ID, session ID, or credentials.
- `EnvironmentWorker.handleItem(opts?)` — src/lib/environments/worker.ts:372 — calls `itemRun.handle()` with no catch, so errors propagate to the caller, unlike `run`.
- Constructor — src/lib/environments/worker.ts:219-228 — throws if `unrestrictedPaths` is passed.
- Not in the provided files: the `Lease` implementation (`holdDuring`, `lost`, and how the lease is lost or renewed) and the `WorkPoller` stop behavior.
Less Usage: read 1 file (628 lines) for you. About 11,856 tokens stayed out of your context (estimated). Cost: $0.0031.
```

### M: 3,130 lines · `node_modules/@anthropic-ai/sdk/src/client.ts`

```
$ bulk-read --question "What are the retry rules: which responses are retried, the default number of retries, and how the delay between retries is calculated?" --paths node_modules/@anthropic-ai/sdk/src/client.ts
- `BaseAnthropic.constructor` — node_modules/@anthropic-ai/sdk/src/client.ts:1123 — sets `maxRetries` to `options.maxRetries ?? 2`, so the default is 2 retries (validated as a positive integer).
- `ClientOptions.maxRetries` — node_modules/@anthropic-ai/sdk/src/client.ts:880-886 — documented default is 2.
- `BaseAnthropic.makeRequest` — node_modules/@anthropic-ai/sdk/src/client.ts:1679-1682 — per-request `options.maxRetries` overrides the client value, and retries are forced to 0 when the body is a stream (`isStreamBody`).
- `BaseAnthropic.shouldRetry` — node_modules/@anthropic-ai/sdk/src/client.ts:2032-2070 — retry decision, in order:
  - 401 on a request that used the token cache, only once per request (after invalidating the cache): retried (lines 2038-2048).
  - `x-should-retry: true` header: retried; `x-should-retry: false`: not retried (2051-2055).
  - Status 408: retried (2058).
  - Status 409: retried (2061).
  - Status 429: retried (2064).
  - Status 500 and above: retried (2067).
  - Any other status: not retried (2069).
- `BaseAnthropic.makeRequest` — node_modules/@anthropic-ai/sdk/src/client.ts:1747-1762 — connection failures and timeouts are retried while retries remain; a timeout is detected via abort errors or "timed out" text (1726-1728). Middleware errors are not retried unless retryable (1735-1746, 1784-1786).
- `BaseAnthropic.makeRequest` — node_modules/@anthropic-ai/sdk/src/client.ts:1806-1829 — non-OK responses are retried when `shouldRetry` is true and retries remain.
- `BaseAnthropic.retryRequest` — node_modules/@anthropic-ai/sdk/src/client.ts:2072-2111 — delay selection:
  - Uses `retry-after-ms` header if present (2081-2088).
  - Otherwise uses `retry-after` header: seconds if numeric, else HTTP date minus now (2090-2099).
  - If no valid value, or value is not in (0, 2^31-1] ms, falls back to the default calculation (2104-2107).
  - Then `sleep(timeoutMillis, options.signal)` before retrying (2108-2110).
- `BaseAnthropic.calculateDefaultRetryTimeoutMillis` — node_modules/@anthropic-ai/sdk/src/client.ts:2113-2126 — default delay is `min(0.5 * 2^numRetries, 8)` seconds, multiplied by jitter `1 - random * 0.25` (up to 25% reduction), converted to milliseconds. `numRetries = maxRetries - retriesRemaining`.
- `BaseAnthropic.makeRequest` — node_modules/@anthropic-ai/sdk/src/client.ts:1862-1871 — a response body read failure also triggers a retry, unless the `x-should-retry` header is `'false'` (1872-1878).
Less Usage: read 1 file (3,130 lines) for you. About 71,151 tokens stayed out of your context (estimated). Cost: $0.0098.
```

### L: 5,226 lines · `node_modules/zod/src/v4/core/schemas.ts` · read in 2 parts

```
$ bulk-read --question "List every schema constructor that handles string formats (email, url, uuid and so on), with the line where each is defined." --paths node_modules/zod/src/v4/core/schemas.ts
- `$ZodGUID` — node_modules/zod/src/v4/core/schemas.ts:454
- `$ZodUUID` — node_modules/zod/src/v4/core/schemas.ts:473
- `$ZodEmail` — node_modules/zod/src/v4/core/schemas.ts:500
- `$ZodURL` — node_modules/zod/src/v4/core/schemas.ts:587
- `$ZodEmoji` — node_modules/zod/src/v4/core/schemas.ts:672
- `$ZodNanoID` — node_modules/zod/src/v4/core/schemas.ts:693
- `$ZodCUID` — node_modules/zod/src/v4/core/schemas.ts:732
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
- `$ZodCustomStringFormat` — node_modules/zod/src/v4/core/schemas.ts:1277 (generic; used for hex, hash, hostname, currency_code variants at src/v4/core/schemas.ts:5223-5226)
- `$ZodStringFormat` — node_modules/zod/src/v4/core/schemas.ts:437 (base that all format constructors above initialize through)
- `$ZodStringFormatTypes` — packages/zod/src/v4/core/schemas.ts:5196-5226 (union of the format schema types; a type alias, not a constructor)
Less Usage: read 1 file (5,226 lines) for you. About 93,463 tokens stayed out of your context (estimated). Cost: $0.0150.
```

### XL: 10,790 lines · `node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts` · read in 3 parts

```
$ bulk-read --question "Which parameters does the streaming create call accept that the non-streaming one does not, and where are the stream event types defined?" --paths node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts
- `MessageCreateParamsStreaming` — node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:9912-9924 — extends `MessageCreateParamsBase` and overrides only `stream` as required `true`, so it adds no parameters beyond the base.
- `MessageCreateParamsNonStreaming` — node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:9898-9910 — overrides `stream` as optional `false`; no extra parameters.
- `MessageCreateParamsBase` — node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:9485-9891 — holds all shared request parameters (e.g. `max_tokens`, `messages`, `model`, `tools`, `stream`) used by both variants.
- Streaming-only parameters: none found in the provided files. The only difference is the `stream` flag (true vs. false/optional), and the runtime body uses `stream: modifiedParams.stream ?? false` (messages.ts:167-174).
- Overloads — node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:125-137 — the streaming overload takes `MessageCreateParamsStreaming` and returns `APIPromise<Stream<BetaRawMessageStreamEvent>>`; the non-streaming overload takes `MessageCreateParamsNonStreaming` and returns `APIPromise<BetaMessage>`.
- Stream event types — exported in node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:10562-10569: `BetaRawMessageStreamEvent`, `BetaRawMessageStartEvent`, `BetaRawContentBlockStartEvent`, `BetaRawContentBlockDeltaEvent`, `BetaRawContentBlockStopEvent`, `BetaRawMessageDeltaEvent`, `BetaRawMessageStopEvent`. Their definitions are not in the shown lines.
- `BetaRawContentBlockDelta` and `BetaCompactionContentBlockDelta` — exported at messages.ts:10434 and 10562; definitions not in the shown lines.
- `BetaMessageStreamParams` — node_modules/@anthropic-ai/sdk/src/resources/beta/messages/messages.ts:572 — defined as `MessageCreateParamsBase`.
- Not in the provided files: the bodies of the stream event type definitions (e.g. `BetaRawMessageStreamEvent`), which may be in another file.
Less Usage: read 1 file (10,790 lines) for you. About 178,210 tokens stayed out of your context (estimated). Cost: $0.0241.
```

### XXL: 38,907 lines · `node_modules/vite/dist/node/chunks/node.js` · read in 10 parts

```
$ bulk-read --question "Where is the dev server's HTTP request pipeline set up, and which middlewares does it register, in order?" --paths node_modules/vite/dist/node/chunks/node.js
- `_createServer(inlineConfig, options)` — node_modules/vite/dist/node/chunks/node.js:25778-28028 — creates the HTTP server via `resolveHttpServer(middlewares, httpsOptions)` (line 25800) and calls `applyMiddlewares(server, reflexServer, publicFiles)` (line 26008) during setup.
- `createServer` (connect app factory) — node_modules/vite/dist/node/chunks/node.js:13300-13309 — creates the connect app with an empty `stack`; `proto.use(route, fn)` at lines 13326-13348 pushes `{route, handle}` onto `this.stack`, so middlewares run in registration order, and `proto.handle` at lines 13355-13396 walks the stack via `next()`.
- `applyMiddlewares(server, reflexServer, publicFiles)` — node_modules/vite/dist/node/chunks/node.js:26081-26125 — the dev server's pipeline setup. It registers middlewares on `middlewares` in this order:
  - `timeMiddleware(root)` — only if `isTimeDebugEnabled` (line 26085)
  - `rejectInvalidRequestMiddleware()` (line 26086)
  - CORS middleware `(0, import_lib.default)(...)` — only if `cors !== false` (line 26088)
  - `hostValidationMiddleware(allowedHosts, false)` — only if `allowedHosts !== true && !serverConfig.https` (line 26090)
  - Plugin `configureServer` hooks run here, collecting `postHooks` (lines 26096-26097)
  - `cachedTransformMiddleware(server)` — unless `config.experimental.bundledDev` (line 26097)
  - `proxyMiddleware(middlewareServer, proxy, config)` — only if `proxy` is set (line 26101)
  - `baseMiddleware(config.rawBase, !!middlewareMode)` — only if `config.base !== "/"` (line 26103)
  - `/__open-in-editor` launch-editor middleware (line 26104)
  - `viteHMRPingMiddleware` (inline function, lines 26105-26108)
  - `servePublicMiddleware(server, publicFiles)` — only if `publicDir` (line 26109)
  - If `config.experimental.bundledDev`: `triggerLazyBundlingMiddleware(server)` and `memoryFilesMiddleware(server)` (lines 26111-26112); otherwise `transformMiddleware(server)`, `serveRawFsMiddleware(server)`, `serveStaticMiddleware(server)` (lines 26114-26116)
  - `htmlFallbackMiddleware(root, config.appType === "spa", server.environments.client)` — only if appType is "spa" or "mpa" (line 26118)
  - `postHooks.forEach((fn) => fn && fn())` — runs the post-middleware hooks returned by `configureServer` (line 26119)
  - If appType is "spa" or "mpa": `indexHtmlMiddleware(root, server)` and `notFoundMiddleware()` (lines 26121-26122)
  - `errorMiddleware(server, !!middlewareMode)` (line 26124)
- `httpServer.listen` is wrapped so `initServer(true)` runs before listening (lines 26009-26019); in middleware mode or without an httpServer, `initServer(false)` runs instead (line 26020).
- Middleware factories defined but registered elsewhere or not in the sequence above: `indexHtmlMiddleware` (node.js:19657-19708), `transformMiddleware` (19287-19425), `cachedTransformMiddleware` (19266-19286), `serveRawFsMiddleware` (19534-19559), `serveStaticMiddleware` (18497-18523), `servePublicMiddleware` (18479-18496), `memoryFilesMiddleware` (19779-19811), `htmlFallbackMiddleware` (17021-17060), `baseMiddleware` (16893-16919), `hostValidationMiddleware` (17010-17018), `notFoundMiddleware` (19813-19818), `proxyMiddleware` (21271-21376), `rejectInvalidRequestMiddleware` (21381-21390), `timeMiddleware` (21394-21404), `triggerLazyBundlingMiddleware` (21406-21430).
Less Usage: read 1 file (38,907 lines) for you. About 750,324 tokens stayed out of your context (estimated). Cost: $0.0981.
```

## 3. Tokens and cost, with and without Less Usage

### Across the size sweep (measured token counts)

"Whole file" is the file as a Read returns it (line-numbered), counted with Anthropic's token counter. "Answer" is the bulk-read answer, counted the same way. Agent cost is what putting those tokens into a Sonnet 5.5 agent's context costs once (cache write, $2.50 per million); every later turn re-reads them at $0.10 per million.

| Size | Lines | Parts | Whole file (tokens) | Answer (tokens) | Kept out of context | Agent cost without | Agent cost with | Less Usage charge | Total with |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| S | 628 | 1 | 13,162 | 1,390 | 11,772 (89.4%) | $0.0329 | $0.0035 | $0.0031 | $0.0065 |
| M | 3,130 | 1 | 72,168 | 1,106 | 71,062 (98.5%) | $0.1804 | $0.0028 | $0.0098 | $0.0126 |
| L | 5,226 | 2 | 94,390 | 1,141 | 93,249 (98.8%) | $0.2360 | $0.0029 | $0.0150 | $0.0179 |
| XL | 10,790 | 3 | 178,745 | 902 | 177,843 (99.5%) | $0.4469 | $0.0023 | $0.0241 | $0.0263 |
| XXL | 38,907 | 10 | 750,758 | 1,492 | 749,266 (99.8%) | $1.8769 | $0.0037 | $0.0981 | $0.1019 |

Less Usage's charge per size, first run → second run: S $0.0030 → $0.0031 · M $0.0097 → $0.0098 · L $0.0130 → $0.0150 · XL $0.1153 → $0.0241 · XXL $0.4723 → $0.0981.

Caveat for XL and XXL: Claude Code won't Read a file over 256 KB in one call. An agent without Less Usage reads such a file in parts or searches it, so for those two sizes "agent cost without" is the cost of reading the whole file in parts. The real XL sessions below show what the agent actually does.

### Real Claude Code sessions: same task, with and without (measured)

Same prompt, same file, same model. "Without" ran in a separate home folder with nothing installed. Less Usage's charge is added to the "with" total. Each pair was run 3 times, because Claude's choice of tool varies from run to run.

| Size | Lines | Run | With: tools | With: Claude Code | With: Less Usage | With: total | Without: tools | Without: total |
|---|---:|---:|---|---:|---:|---:|---|---:|
| M | 3,130 | 1 | Read → Skill → bulk-read | $0.0358 | $0.0098 | $0.0456 | Read → Grep → Read | $0.0956 |
| M | 3,130 | 2 | Read → Skill → bulk-read | $0.0318 | $0.0098 | $0.0416 | Read → Grep → Read → Read | $0.0890 |
| M | 3,130 | 3 | Read → bulk-read | $0.0167 | $0.0099 | $0.0266 | Read → Grep → Read → Read | $0.0807 |
| L | 5,226 | 1 | Grep → Grep | $0.0557 | $0.0000 | $0.0557 | Grep → Grep | $0.0562 |
| L | 5,226 | 2 | Grep → Grep | $0.0478 | $0.0000 | $0.0478 | Grep → Grep | $0.0364 |
| L | 5,226 | 3 | Grep → Grep | $0.0340 | $0.0000 | $0.0340 | Grep → Grep → Grep | $0.0509 |
| XL | 10,790 | 1 | Glob → Read → Skill → bulk-read | $0.0355 | $0.0242 | $0.0597 | did not run: 400 You have reached your specified API usage limits. | |
| XL | 10,790 | 2 | did not run: 400 You have reached your specified API usage limits. | | | | did not run: 400 You have reached your specified API usage limits. | |
| XL | 10,790 | 3 | did not run: 400 You have reached your specified API usage limits. | | | | did not run: 400 You have reached your specified API usage limits. | |

| Size | Lines | Runs that ran (with / without) | Average with (total) | Average without | With ÷ without | bulk-read used |
|---|---:|---:|---:|---:|---:|---:|
| M | 3,130 | 3 / 3 | $0.0379 | $0.0885 | 0.43× | 3 of 3 |
| L | 5,226 | 3 / 3 | $0.0459 | $0.0478 | 0.96× | 0 of 3 |
| XL | 10,790 | 1 / 0 | $0.0597 | $0.0307 (first run) | 1.94× | 1 of 1 |

## 4. Timings against the time limit

Designed against 30 s: the `@netlify/functions` package's default for synchronous functions (Netlify's documentation says 60 s; the real figure will be confirmed on the first deploy, before Phase 3). The relay gives up at 25 s, leaving 5 s to log and answer. Relay time is measured inside the relay; model time is the time with at least one call to Anthropic in flight.

| Size | Lines | Parts | Relay time | Model time | Client wall time | Status | Within 25 s | Under 30 s |
|---|---:|---:|---:|---:|---:|:---:|:---:|:---:|
| S | 628 | 1 | 9.2 s | 9.2 s | 9.3 s | 200 | yes | yes |
| M | 3,130 | 1 | 4.8 s | 4.8 s | 4.9 s | 200 | yes | yes |
| L | 5,226 | 2 | 11.1 s | 11.1 s | 11.2 s | 200 | yes | yes |
| XL | 10,790 | 3 | 5.5 s | 5.5 s | 5.6 s | 200 | yes | yes |
| XXL | 38,907 | 10 | 8.8 s | 8.7 s | 8.9 s | 200 | yes | yes |
| code-write | | | 7.2 s | | 7.3 s | 200 | yes | yes |

## 5. Fail-open with a real, working key

**Second run:** the Anthropic key reached its account spending limit before this section ran (Anthropic: "400 You have reached your specified API usage limits."), so it could not show a call cut off at the deadline. What it did show is a real provider failure end to end: every request was refused by Anthropic, and the client stepped aside each time with one line and a short pause (exit 3). It also exposed a wrong message: the relay said the files "may be too large", because Anthropic reports a spending limit as an ordinary bad request. That is now fixed: a spending limit is reported as a problem on our side and logged as `provider_quota` so it can alert us. Relay log lines (metadata only):

```
{"ts":"2026-12-04T03:27:32.519Z","event":"delegate","request_id":"cc476544-fa38-4d01-8ed2-434753248c9c","provider":"anthropic","prompt_version":"2026-12-04.1","key_id":"phase0","user_id":null,"bytes_in":140454,"mode":"bulk-read","files_count":1,"status":422,"error_code":"provider_rejected","duration_ms":109,"provider_ms":106}
{"ts":"2026-12-04T03:27:31.781Z","event":"delegate","request_id":"c36d3176-5700-4b29-818a-e3332c579e3d","provider":"anthropic","prompt_version":"2026-12-04.1","key_id":"phase0","user_id":null,"bytes_in":140554,"mode":"bulk-read","files_count":1,"status":422,"error_code":"provider_rejected","duration_ms":164,"provider_ms":156}
```

The first run's fail-open results follow; the client code they exercise is unchanged.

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

Relay log for that request (metadata only). The call was cut off, so the customer is charged nothing (`cost_cents` 0), and what Anthropic may still bill us is recorded in `provider_cost_cents`:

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
Wrote /home/user/lds/.dev/proof/generated/teams.ts (95 lines), following node_modules/@anthropic-ai/sdk/src/resources/models.ts. Checked: the spec, the reference's style, and only real functions and imports.
Less Usage: about 5,732 tokens of reading and writing stayed out of your context (estimated). Cost: $0.0404.
```

Self-check passed: true · model calls: 2

<details><summary>The generated file</summary>

```ts
import { APIResource } from '../core/resource';
import { APIPromise } from '../core/api-promise';
import { Page, type PageParams, PagePromise } from '../core/pagination';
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
    return this._client.get(path`/v1/teams/${teamID}`, {
      ...options,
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
    const query = params ?? {};
    return this._client.getAPIList('/v1/teams', Page<Team>, {
      query,
      ...options,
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

export interface TeamRetrieveParams {}

export interface TeamListParams extends PageParams {}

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

1. **Large reads now cost what they should, and finish well inside the time limit.** Split into parts under Haiku 5.5's 100,000-token price step, Less Usage's charge for the 10,790-line file fell from $0.115 to $0.024, and for the 38,907-line file from $0.472 to $0.098. The 38,907-line file now answers in 8.8 s (was 27.5 s). Every size answered within the 25 s deadline, the slowest in 11.1 s.
2. **3,130-line file: Claude called bulk-read in 3 of 3 runs** after the block (0 of 1 before the rewording). With Less Usage the session cost 57% less on average ($0.038 against $0.089).
3. **5,226-line file: Less Usage was never involved.** In all six runs, with and without Less Usage, Claude's first move was to search the file (Grep), never to read it, so the hook had nothing to block, and the two cost about the same ($0.046 against $0.048). This is a limit of the approach, not of the wording: the hook can only step in when the agent tries to read a large file. When the agent searches instead, nothing is lost and nothing is saved, and none of it shows on a Less Usage dashboard.
4. **10,790-line file: not reversed.** With Less Usage the session cost 1.9× the cost without (was 4.6×). That comes from one valid run, compared with the first run's figure without Less Usage, because the spending limit stopped the second run's. The reason is structural. Claude Code refuses to open a file over 256 KB whole, so without Less Usage Claude answers this narrow question with one search, for about $0.03. With Less Usage, Claude still chose bulk-read, despite the new advice that searching is cheapest for one name. Reading 179,000 tokens costs about $0.02 even at the cheapest rate, plus the agent's own turns, so on a narrow question it can't beat one search. **Proposed change (not made):** for files over 256 KB, let the whole-file Read through; Claude Code refuses it itself and tells Claude to search or read in portions. Keep blocking large portion reads (over 350 lines) with the bulk-read message. A narrow question would then cost the same as without Less Usage, and a question that needs the whole file would still go to bulk-read. One more real run would confirm it.
5. **Splitting brought in a correctness risk, now addressed but not yet proven.**
   - **The miss:** on the 10,790-line file, the split read missed where the stream event types are defined (line 6516, which fell in the second part). The combining step then wrote a false "Not in the provided files", and Claude repeated it in its final answer.
   - **The other two split reads were complete.** The 38,907-line one had one wrong line number. The 5,226-line one had one bullet with a wrong path prefix.
   - **The fix (instructions version 2026-12-04.2):**
     - each part must report any part of the answer it sees;
     - a part may never claim something is absent, since it sees only its own lines;
     - the combining step ignores such claims;
     - the relay itself drops absence-only bullets from part answers before combining.
   - **Not yet verified:** this needs real requests, which the spending limit currently blocks.
6. **Zero retention held with a real key.** The automated leak test that sends a real request to Anthropic and scans every log and file write for the content ran and passed, with the other 74 automated tests and 61 client tests.
7. **The Anthropic key reached its spending limit partway through the run.** Anthropic's reply says access returns on 2027-01-01. That stopped:
   - two of the three 10,790-line pairs, and the third pair's run without Less Usage;
   - the fail-open section, so a real call cut off at the deadline couldn't be shown being metered. The automated test against a stand-in for Anthropic's streaming API covers it.

   The limit did act as a real provider failure. Every request stepped aside with one plain line and a short pause. It also exposed a wrong message: users were told the files "may be too large". That is fixed: a spending limit on our account now says the problem is on our side, and is logged as `provider_quota` so it can alert us.
8. **What remains before Phase 0 is fully proven: one more real run, about $0.50.** It would cover:
   - the 10,790-line sessions, with and without, three times each;
   - the split reads with the new instructions;
   - the fail-open section, including a real cut-off call being metered.

   It needs the key's spending limit raised in the Anthropic Console, or waiting until 2027-01-01.

## Spend

Second run, charged to the Anthropic key: Claude Code sessions $0.68 (with and without, all repeats, including the ones the spending limit stopped) plus the relay's model calls $0.20 at provider cost: about $0.87. First run: about $1.18. Both runs together: about $2.05, within the ~$5 benchmark budget.

