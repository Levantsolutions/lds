1. **Large reads now cost what they should, and finish well inside the time limit.** Split into parts under Haiku 5.5's 100,000-token price step, Less Usage's charge for the 10,790-line file fell from $0.115 to $0.024, and for the 38,907-line file from $0.472 to $0.098. The 38,907-line file now answers in 8.8 s (was 27.5 s). Every size answered within the 25 s deadline, the slowest in 11.1 s.
2. **3,130-line file: Claude called bulk-read in 3 of 3 runs** after the block (0 of 1 before the rewording). With Less Usage the session cost 57% less on average ($0.038 against $0.089).
3. **5,226-line file: Less Usage was never involved.** In all six runs, with and without Less Usage, Claude's first move was to search the file (Grep), never to read it, so the hook had nothing to block, and the two cost about the same ($0.046 against $0.048). This is a limit of the approach, not of the wording: the hook can only step in when the agent tries to read a large file. When the agent searches instead, nothing is lost and nothing is saved, and none of it shows on a Less Usage dashboard.
4. **10,790-line file: not reversed.** With Less Usage the session cost 1.76× the cost without: $0.050 on average over 4 runs, against $0.028 over 3 runs (was 4.6×).
   - **What Claude did:** despite the new advice that searching is cheapest for one name, Claude chose bulk-read in 3 of the 4 runs. In the one run where it searched instead, the session cost $0.026.
   - **Why it can't be reversed as built:** Claude Code refuses to open a file over 256 KB whole, so without Less Usage Claude answers this narrow question by searching. Reading 179,000 tokens costs about $0.02 even at the cheapest rate, plus the agent's own turns, so on a narrow question it can't beat a search.
   - **Proposed change (not made):** for files over 256 KB, let the whole-file Read through; Claude Code refuses it itself and tells Claude to search or read in portions. Keep blocking large portion reads (over 350 lines) with the bulk-read message. A narrow question would then cost the same as without Less Usage, and a question that needs the whole file would still go to bulk-read.
5. **Accuracy: splitting made the 10,790-line answer wrong in the second run. It is now fixed, and the fix is checked (section 7).**
   - **In the second run:** split reads gave the right line for where the stream event types are defined (6516) in only 1 of 4 reads. The first run's single read got it right 2 of 2 times. Claude's final answer was right in 2 of 4 runs with Less Usage (one of them from searching, not bulk-read), and 3 of 3 without.
   - **The new part instructions alone did not fix it:** 0 of 4.
   - **The cause:** the part holding line 6516 (lines 4023–7709) answered "Nothing relevant in this part" every time. Asked directly, the same part reader:
     - with the full question at low effort, said "nothing relevant" in 2 of 2 calls;
     - with only "where are the stream event types defined?" at low effort, found line 6516 in 2 of 2;
     - with the full question at medium effort, found it in 2 of 2.

     At low effort, a part reader given a two-part question gave up when the first half wasn't in its lines.
   - **The fix (relay version 2026-12-04.3):** part readers run at medium effort. Single reads and the combining step stay at low.
     - **Result:** 4 of 4 reads gave line 6516, with no false "not in the files" claims. Every line they cite was checked against the file.
     - **Cost and time:** a 10,790-line read costs $0.0263 instead of $0.0243 (+8%). The slowest of the six reads took 14.2 s, inside the 25 s deadline.
   - **The 5,226-line list is complete and exact:** all 29 string-format entries, every line number correct.
   - **The 38,907-line answer is right on the question:** the function that sets up the pipeline, and all 17 middlewares in order, each at the correct line. Three small defects remain:
     - **One wrong line:** 26799 where the file says 25799.
     - **Four helper locations under internal names:** they are given under the bundle's internal source-file names (`src/node/server/middlewares/proxy.ts:21271`) instead of `node.js`, although the line numbers are right.
     - **A stray `<answer>` wrapper:** the combining step added it. The relay now strips it; that is covered by a test, but no real read has shown it since.
   - **Not yet checked:** Claude's own final answer on this file after the fix. This check went through the relay by hand, without Claude sessions.
6. **Fail-open is proven with a real call cut off at the deadline,** after the limit was raised. In a real Claude Code session and by hand, the relay gave up at its forced 3 s limit:
   - **Metering worked:** the customer was charged $0, and our own cost of the cut-off call was recorded (an estimated $0.0016 and $0.0075).
   - **The client stepped aside:** one plain line, and a short pause instead of a loop.
   - **Claude carried on:** it read the file normally and answered.

   A wrong key and an unreachable service were handled the same way, and the next successful request ended the pause by itself.
7. **Zero retention held with a real key.** The automated leak test, which sends a real request to Anthropic and scans every log and file write for the content, ran and passed. The other 74 automated tests and all 61 client tests passed too. After the accuracy fix, the full check passed again with the real key: 80 of 80 automated tests (the leak test included), all 61 client tests, the shell lint, and the build with its secret scan.
8. **The Anthropic key reached its spending limit partway through the second run.** That stopped most of the 10,790-line sessions and the fail-open section until the limit was raised. Sections 3 and 5 mark the runs it stopped, and they were run again afterwards.

   The limit also exposed a wrong message: users were told the files "may be too large". That is fixed: a spending limit on our account now says the problem is on our side, and is logged as `provider_quota` so it can alert us.
9. **What remains open before Phase 0 is fully proven:**
   - **The 10,790-line file still costs more with Less Usage (1.76×).** The proposed change for files over 256 KB (item 4) needs your approval. A run of about $0.30 would then check it, with Claude sessions on that file, which would also check Claude's final answers after the accuracy fix.
   - **Spend so far is about $2.73 of the ~$5 benchmark budget.**
