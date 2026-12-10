# Less Usage

Less Usage makes AI coding apps use far fewer tokens. When an app needs to read a big file, a cheaper AI reads it
and sends back only the short answer. Nothing a customer sends is ever stored.

Live at `https://lessusage.netlify.app`. Netlify deploys from branch `claude/upbeat-faraday-udaty6`.

## Start here

| Read | When |
| --- | --- |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | First. What it is, what's built, history, what's in progress and planned, the owner's rules, how to carry on. |
| [`docs/adr/`](docs/adr/README.md) | Why things are the way they are (one record per decision). |
| [`docs/SOP.md`](docs/SOP.md) | How to run it: daily checks, support, customers, money, website, team, incidents, releases. |
| [`docs/TRAINING.md`](docs/TRAINING.md) | Training for support staff, the owner and new developers, with self-checks. |
| [`docs/RUNBOOK.md`](docs/RUNBOOK.md) | Every setting, rotating secrets, incidents, backups. |
| [`docs/PLAN.md`](docs/PLAN.md) | The original plan, the owner's decisions 1–17 and detailed build notes. |

## Develop

```bash
npm ci
npm run check
```

`npm run check` runs the dependency audit, typecheck, all tests and shell lint, like CI. `npm run build` builds
`dist/` with the no-secrets scan. See `docs/HANDOFF.md` §11 for running the whole site locally.
