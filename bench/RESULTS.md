# Less Usage savings benchmark

Run 2026-12-05 · agent model claude-opus-5-5 · code: express@5.1.0, commander@14.0.0, axios@1.10.0 (from the npm registry).

**21 tasks, 21 answered correctly.** Tokens kept out of the agent's chat: median **95.7%** (range 86.9% to 99%; overall 96.5%).

Cost of Less Usage's own model for all tasks: $0.1815 (provider price + 25%). Cost of the same tokens on claude-opus-5-5: $1.3874.

## Method

- **Without Less Usage:** the agent reads each whole file into its chat, numbered line by line as its file-reading tool shows it; for a new file, it reads the reference file and writes every line itself.
- **With Less Usage:** the agent's chat holds only its question (or a short description of the file) and Less Usage's answer, exactly as the add-on shows it.
- Token counts come from Anthropic's token counter for the agent model. The smaller model's work runs through the relay's own code, with its default model choice.
- Each answer is checked for facts that are in the file (listed in `bench/tasks.mjs`); a new file must also be valid JavaScript.
- One read per task, counted once. In a real session the agent re-reads its whole chat on every later step, so the real saving is usually larger.

## Tasks

| Task | Lines | Without | With | Saved | Correct | Seconds |
| --- | ---: | ---: | ---: | ---: | :---: | ---: |
| express-defaults | 632 | 7562 | 577 | 92.4% | yes | 3.8 |
| express-listen | 632 | 7562 | 335 | 95.6% | yes | 1.5 |
| express-mount | 632 | 7562 | 694 | 90.8% | yes | 2.6 |
| express-send-etag | 1040 | 13265 | 575 | 95.7% | yes | 2.8 |
| express-redirect | 1040 | 13265 | 481 | 96.4% | yes | 2.1 |
| express-clearcookie | 1040 | 13265 | 593 | 95.5% | yes | 2.6 |
| express-both | 1672 | 20827 | 1002 | 95.2% | yes | 6 |
| commander-env | 2779 | 42718 | 716 | 98.3% | yes | 3.5 |
| commander-exit | 2779 | 42718 | 944 | 97.8% | yes | 3.7 |
| commander-unknown | 2779 | 42718 | 578 | 98.6% | yes | 3.1 |
| commander-methods | 2779 | 42718 | 441 | 99% | yes | 4.1 |
| commander-help-extra | 748 | 10705 | 399 | 96.3% | yes | 3 |
| commander-help-sort | 748 | 10705 | 448 | 95.8% | yes | 2 |
| axios-decompress | 696 | 10789 | 465 | 95.7% | yes | 1.8 |
| axios-limits | 696 | 10789 | 777 | 92.8% | yes | 5.8 |
| axios-proxy | 696 | 10789 | 789 | 92.7% | yes | 6.2 |
| axios-merge | 745 | 10145 | 891 | 91.2% | yes | 3.5 |
| axios-type-checks | 745 | 10145 | 1332 | 86.9% | yes | 6.2 |
| express-router-test | 48 | 8020 | 174 | 97.8% | yes | 5.7 |
| commander-example | 20 | 10897 | 167 | 98.5% | yes | 6.2 |
| axios-helper | 15 | 10280 | 196 | 98.1% | yes | 3.6 |

Repeat with `LESSUSAGE_ANTHROPIC_API_KEY=… node bench/run.mjs`.
