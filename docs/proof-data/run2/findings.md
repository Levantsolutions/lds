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
