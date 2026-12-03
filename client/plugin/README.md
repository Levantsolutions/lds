# Less Usage for Claude Code

Less Usage saves tokens. When Claude is about to read a large file whole, Less
Usage stops that read. A smaller, cheaper model reads the file instead, and only
the answer comes back to Claude, with each point tied to a file and line number.
New files that follow an existing pattern can be written the same way, and are
checked before they are saved.

## What's included

- **A read guard** (hooks): stops whole-file reads of text files over 350 lines,
  through Claude's Read tool or `cat`, `head`, `tail`, `less` and `sed -n`, and
  gives Claude the exact command to use instead. Reads of a few lines, images and
  PDFs are never stopped.
- **Two skills**, `bulk-reader` and `code-writer`, that tell Claude when and how to
  use the `bulk-read` and `code-write` commands.
- **Three commands**: `bulk-read`, `code-write`, and `lessusage` (setup and checks).

## Setup

1. Run the installer from your Less Usage dashboard.
2. Run `lessusage setup` and paste your access key: the private code, starting
   with `lu_`, that connects this computer to your Less Usage account.
3. Run `lessusage doctor` to check everything works.

If Less Usage can't help with a request (no internet connection, or your plan
isn't active), it steps aside for a few minutes, tells you why in one line, and
Claude reads files the usual way. Nothing breaks.

## Privacy

Your files go to the AI model only to answer the request. Less Usage never stores
them, and never writes them to a log. Only counts and costs are recorded, so your
dashboard can show what you saved.

Turn the read guard off for a session with `LESSUSAGE_DISABLE=1`.
