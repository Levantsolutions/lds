/** Connect apps: download the Claude desktop add-on; it connects itself with one click on Allow. */
import { getJSON } from "../lib/api";
import { $, notice } from "../lib/dom";
import { startShell } from "../lib/shell";

interface Key {
  name: string;
}

async function main(): Promise<void> {
  await startShell();
  try {
    const { keys } = await getJSON<{ keys: Key[] }>("/api/keys");
    const desktop = keys.filter((k) => k.name.startsWith("Claude desktop"));
    if (desktop.length) {
      $("#state").replaceChildren(
        notice("good", "Claude desktop is connected", `${desktop.map((k) => k.name).join(", ")}. To connect another computer, install the add-on there too.`),
      );
    }
  } catch {
    /* the steps read fine without this */
  }
}

void main();
