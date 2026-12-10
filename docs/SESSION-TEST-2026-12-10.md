# Whole-session test, 10 December 2026

**Question asked by the owner:** does Less Usage really save tokens, tested with and without it on huge files?

**How:**
- 32 real Claude Code sessions (Claude Code 2.1.341, model Claude Sonnet 5.5), run with `scripts/phase0-proof.mjs`
  (`PROOF_PARTS=sessions`).
- Each question was asked twice with Less Usage installed exactly as a customer would install it, and twice in
  a separate home with nothing installed.
- **Cost** is the whole session as Claude Code reports it (cache discounts included), plus what Less Usage's
  own reading cost.
- **Answers** were checked against facts taken from the files themselves.
- **Spend:** $1.27 in total.

**Files** (real open-source code, copied into an empty project):

| Size | File | Question |
| --- | --- | --- |
| M · 3,130 lines | Anthropic SDK `client.ts` | The retry rules |
| L · 5,226 lines | Zod `schemas.ts` | Every string-format schema, with its line |
| XL · 10,790 lines | Anthropic SDK beta `messages.ts` | Streaming-only parameters, and where the stream events are defined |
| XXL · 38,907 lines | Vite `node.js` chunk | The dev server's middlewares, in order |

**Two prompt styles:**
- **"read":** "Read src/<file> and answer: …". This is the case Less Usage is built for.
- **"natural":** "In src/<file>: …". This leaves Claude free to search, as people often ask.

## Results (average of 2 runs each)

| Style | File | With Less Usage | Without | Difference | Less Usage used | Seconds (with / without) |
| --- | --- | --- | --- | --- | --- | --- |
| read | M | $0.0419 | $0.0886 | **−53%** | 2 of 2 | 15 / 8 |
| read | L | $0.0534 | $0.0641 | −17% | 0 of 2 | 8 / 8 |
| read | XL | $0.0232 | $0.0310 | −25% | 0 of 2 | 6 / 9 |
| read | XXL | $0.0296 | $0.0342 | −13% | 0 of 2 | 7 / 10 |
| natural | M | $0.0370 | $0.0365 | +1% | 0 of 2 | 8 / 9 |
| natural | L | $0.0425 | $0.0468 | −9% | 0 of 2 | 8 / 11 |
| natural | XL | $0.0259 | $0.0200 | +29% | 0 of 2 | 6 / 5 |
| natural | XXL | $0.0300 | $0.0298 | +1% | 0 of 2 | 8 / 8 |
| **read, all** | | **$0.296** | **$0.436** | **−32%** | | |
| **natural, all** | | **$0.271** | **$0.266** | **+2%** | | |

**Accuracy:** every answer, with and without, had the facts right: the retry rules, all 24 string formats, line
6516, and all 16 middlewares in order.

## What this shows

1. **Less Usage clearly saves when Claude would read a large file whole.** On the 3,130-line file it was used
   both times and the session cost about half as much, with the same correct answer. It took about 7 seconds
   longer.
2. **On the larger files, Claude chose to search, not delegate.** The read hook and the bulk-reader skill
   steered it to Grep. That cost 13–25% less than without, but the saving came from the guidance, not from the
   cheaper model reading.
3. **With natural questions, Claude Code already searches efficiently.** Less Usage was never used and made no
   real difference (+2% overall, within run-to-run variation; one pair was +29%, another −9%).
4. **Whole sessions are small to begin with.** On Sonnet 5.5, these questions cost 2–9 cents. The best saving
   seen was about 4.7 cents per question. With a pricier main model (for example Opus), the same reads cost
   more, so the saving in case 1 grows.
5. **The home page's "96% fewer tokens" is about the file read itself, not the whole session.** In whole
   sessions, this test found 0–53% savings depending on how the question is asked.

**Limits of this test:**
- 2 runs per case; Claude's choice of tool varies between runs.
- One model.
- Single-file questions only. Broad questions across many files ("explain how this module works"), where
  searching helps least, weren't tested and are where Less Usage should matter most.

Raw data, not committed: `.dev/proof/results-test-read.json`, `.dev/proof/results-test-natural.json` and
`.dev/proof/sessions/`.
