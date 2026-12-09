---
name: bulk-reader
description: Answer questions about large files, or many files at once, without reading them into context. Use it instead of reading, or grepping and reading in pieces, any file over about 350 lines you need to understand (how something works, where something happens, a list of endpoints, callers or config keys), when exploring an unfamiliar codebase, and whenever Less Usage blocks a Read. Grep is the better tool for finding one exact name or string. When a file is too large to read whole (over 256 KB) and the question is about one or two named things, Grep for them first; use bulk-read for that file when the question needs much of it.
---

# Reading large files with bulk-read

`bulk-read` sends the files to a smaller, cheaper model that reads them for you.
You get back only the answer to your question: short bullets, each tied to an
identifier and a `path:line`. The file contents never enter your context.

```bash
bulk-read --question "<what you need to know>" --paths <file> [<file> ...]
```

## When to use it

- A file is over about 350 lines and you need to understand it, not edit specific lines.
  Prefer bulk-read to Grep plus partial reads: one question returns the whole answer,
  with line numbers, for a small fraction of the tokens.
- You need facts spread across several files: "Which of these services call `chargeCard`, and where?"
- Less Usage blocked a Read or `cat` of a large file. The block message contains the exact command.

## When Grep is better

- To find one exact name or string, Grep is cheaper.
- A file over 256 KB is too large to read whole anyway. For a question about one or two
  named things in it, Grep for them first. Use bulk-read when the question needs much of
  the file: how something works across it, or a complete list of something.

## How to ask

Ask for exactly what your task needs, in one question. Name what you want listed.

- Good: "List every exported function with its parameters and what it returns."
- Good: "Where is the session token validated, and what happens when it has expired?"
- Good: "Which config keys does this file read, with their default values?"
- Weak: "Summarize this file." (Ask for what you will use.)

Up to 64 files per question. For more, group them by topic and ask one question per group.

## Reading the answer

- Every bullet names the identifier and its location, like `src/orders.ts:212-248`.
- "Not in the provided files:" means the files don't contain it. Look elsewhere; don't assume.
- "(inferred)" marks a conclusion drawn from the code rather than stated by it. Check it if it matters.

## Editing after bulk-read

To change a large file, use the line numbers from the answer and read only that
part: `Read` with `offset` and `limit` (350 lines or fewer). Then edit as usual.

## Exit codes

- `0`: the answer was printed. A one-line note on stderr shows the estimated tokens saved.
- `2`: the command was used wrongly (for example, a wrong path). Fix it and run it again.
- `3`: Less Usage couldn't help this time (for example, no internet connection, or the account needs attention).
  The message says why. Read the files normally; the hook lets that read through.
