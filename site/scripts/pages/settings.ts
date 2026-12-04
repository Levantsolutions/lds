/** Settings: the account, in plain words. */
import { setText } from "../lib/dom";
import { planSummary, startShell } from "../lib/shell";

async function main(): Promise<void> {
  const me = await startShell();
  setText("#s-email", me.email ?? "—");
  const p = planSummary(me);
  setText("#s-plan", `${p.title} · ${p.detail}`);
}

void main();
