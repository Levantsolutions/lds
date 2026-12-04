/** Install: three steps, and whether a key exists yet. */
import { getJSON } from "../lib/api";
import { $, h, notice } from "../lib/dom";
import { wireCopyButtons } from "../lib/copy";
import { startShell } from "../lib/shell";

async function main(): Promise<void> {
  await startShell();
  wireCopyButtons();
  try {
    const { keys } = await getJSON<{ keys: unknown[] }>("/api/keys");
    $("#key-state").replaceChildren(
      keys.length === 0
        ? notice("info", "Start with step 1", h("p", {}, "You don't have an access key yet. ", h("a", { href: "/app/keys.html" }, "Create one")))
        : notice("good", `You have ${keys.length} access key${keys.length === 1 ? "" : "s"}`, "Use a new key for each computer, so you can switch one off on its own."),
    );
  } catch {
    /* the steps still read fine without this */
  }
}

void main();
