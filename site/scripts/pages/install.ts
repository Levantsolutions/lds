/** Connect apps: download the Claude desktop add-on or the editor extension; each connects itself with one click on Allow. */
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
    // Keys made by Allow are named after the app and the computer, e.g. "Claude desktop (Mac)" or "VS Code (Windows)".
    const apps = keys.filter((k) => /^(Claude desktop|Claude Code|VS Code|Grok Build|Cursor|Devin Desktop|Windsurf|Codex|Gemini CLI) \(/.test(k.name));
    if (apps.length) {
      $("#state").replaceChildren(
        notice("good", "Connected", `${apps.map((k) => k.name).join(", ")}. To connect another computer, install Less Usage there too.`),
      );
    }
  } catch {
    /* the steps read fine without this */
  }
}

void main();
