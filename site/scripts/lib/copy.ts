/** Copy buttons: copy the text of the element named by data-copy, or select it when the clipboard is blocked. */
import { toast } from "./dom";

export async function copyText(text: string, button: HTMLButtonElement, source: Element): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 2_000);
  } catch {
    window.getSelection()?.selectAllChildren(source);
    toast("Press Ctrl+C (or ⌘C) to copy the selected text.");
  }
}

export function wireCopyButtons(root: ParentNode = document): void {
  for (const b of root.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
    const source = document.getElementById(b.dataset.copy ?? "");
    if (!source) continue;
    b.setAttribute("aria-label", `Copy ${source.textContent ?? ""}`);
    b.addEventListener("click", () => void copyText(source.textContent ?? "", b, source));
  }
}
