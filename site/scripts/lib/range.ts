/** The date-range filter shared by Overview and Usage, kept in the page URL so a reload or a shared link keeps it. */
import { $, notice, setText } from "./dom";
import { day } from "./format";
import { daysAgo, todayLocal, type Range } from "./usage";

function fromUrl(): Range {
  const q = new URLSearchParams(location.search);
  const r = q.get("range");
  if (r === "7" || r === "30" || r === "90") return { kind: "days", days: Number(r) };
  const from = q.get("from");
  const to = q.get("to");
  if (r === "custom" && from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) return { kind: "custom", from, to };
  return { kind: "period" };
}

function toUrl(r: Range): void {
  const q = new URLSearchParams();
  if (r.kind === "days") q.set("range", String(r.days));
  if (r.kind === "custom") {
    q.set("range", "custom");
    q.set("from", r.from);
    q.set("to", r.to);
  }
  history.replaceState(null, "", q.size ? `?${q}` : location.pathname);
}

export function showRange(from: string, to: string): void {
  const f = { month: "short", day: "numeric", year: "numeric" } as const;
  setText("#range-label", `${day(from, f)} – ${day(to, f)}`);
}

/** Wires the filter and returns the starting range. `onChange` runs when the person picks another. */
export function rangeFilter(onChange: (r: Range) => void, onError: (n: HTMLElement) => void): Range {
  const form = $("#filters") as HTMLFormElement;
  const custom = $("#custom-range");
  const from = $("#from") as HTMLInputElement;
  const to = $("#to") as HTMLInputElement;
  from.max = to.max = todayLocal();
  const start = fromUrl();
  const radio = start.kind === "period" ? "period" : start.kind === "days" ? String(start.days) : "custom";
  (form.querySelector(`input[value="${radio}"]`) as HTMLInputElement).checked = true;
  custom.hidden = start.kind !== "custom";
  from.value = start.kind === "custom" ? start.from : daysAgo(29);
  to.value = start.kind === "custom" ? start.to : todayLocal();

  form.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement;
    if (target.name !== "range") return;
    custom.hidden = target.value !== "custom";
    if (target.value === "custom") {
      from.focus();
      return; // applied with the button
    }
    const r: Range = target.value === "period" ? { kind: "period" } : { kind: "days", days: Number(target.value) };
    toUrl(r);
    onChange(r);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!from.value || !to.value || from.value > to.value) {
      onError(notice("warn", "Check the dates", "Choose a start date on or before the end date."));
      return;
    }
    const r: Range = { kind: "custom", from: from.value, to: to.value };
    toUrl(r);
    onChange(r);
  });
  return start;
}
