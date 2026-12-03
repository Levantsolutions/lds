---
name: code-writer
description: Write a new file that follows the pattern of an existing one (a new repository, controller, service, test, handler or component like one already in the codebase) without spending your own context on it. Use it when the new file is mostly modelled on an existing file. Not for edits to existing files.
---

# Writing a new file with code-write

`code-write` has a model write one new file in the style of a reference file.
A second pass then checks it: syntax, that it does everything the spec asks,
that it only uses functions and imports the reference files show, and that it
follows their conventions. The file is saved only if that check passes.

```bash
code-write --spec "<what the new file must do>" --reference <existing file> --target <new file> [--paths <more files>]
```

## When to use it

- The new file follows a pattern that already exists: "a `PaymentsRepository` like `OrdersRepository`".
- The file is mostly boilerplate in that pattern: a CRUD service, a test suite, a route module, a form component.

Write the file yourself when it needs judgement across many parts of the codebase,
or when it is a small change to an existing file.

## Writing the spec

Be concrete: the class or function names, every method with its parameters and
return type, which existing types and helpers to use, and anything that differs
from the reference.

- Good: "A PaymentsRepository with findById(id: string): Promise<Payment | null>, findByOrder(orderId: string): Promise<Payment[]>, and save(p: Payment): Promise<void>. Use the Payment type from src/types/payment.ts. Table name: payments."
- Weak: "A repository for payments."

Pass the files that define the types and helpers the new file uses with `--paths`,
so the model doesn't have to guess them.

## After it runs

- On success it prints what was written and how it was checked. Review the file as you would your own work.
- It never replaces an existing file unless you pass `--overwrite`.

## Exit codes

- `0`: the file was written and passed the check.
- `2`: the command was used wrongly (for example, the target already exists). Fix it and run it again.
- `3`: Less Usage couldn't help this time, or the new file didn't pass its check (the problems
  found are listed). Nothing was saved. Write the file yourself.
