/**
 * The Overview chart: tokens per day, two lines on one axis.
 *   - With Less Usage, measured (output_units): solid emerald.
 *   - Without Less Usage, estimated (input_units): dashed blue, labelled
 *     "estimated" directly on the line, because that read never happened.
 * Hover or arrow keys move a crosshair that snaps to a day; the tooltip lists
 * both values. Every value is also in the table view.
 */
import { h, svg } from "./dom";
import { compact, day, tokens } from "./format";

export interface Point {
  day: string;
  used: number;
  without_estimated: number;
}

const M = { top: 22, right: 18, bottom: 30, left: 52 };
const HEIGHT = 300;

function niceMax(v: number): { max: number; step: number } {
  if (v <= 0) return { max: 1_000, step: 250 };
  const raw = v / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return { max: Math.ceil(v / step) * step, step };
}

function lineKey(kind: "measured" | "estimated"): SVGSVGElement {
  return svg("svg", { viewBox: "0 0 22 10", "aria-hidden": "true" }, svg("path", { d: "M1 5h20", class: `line line-${kind}`, stroke: kind === "measured" ? "var(--series-measured)" : "var(--series-estimated)", "stroke-width": 2, "stroke-dasharray": kind === "estimated" ? "5 3" : "none", fill: "none", "stroke-linecap": "round" }));
}

export function legend(): HTMLElement {
  return h(
    "ul",
    { class: "legend", "aria-label": "Legend" },
    h("li", {}, lineKey("estimated"), "Without Less Usage (estimated)"),
    h("li", {}, lineKey("measured"), "With Less Usage (measured)"),
  );
}

export class UsageChart {
  private data: Point[] = [];
  private focusIndex = -1;
  private readonly svgEl: SVGSVGElement;
  private readonly tip: HTMLElement;
  private readonly table: HTMLElement;
  private readonly empty: HTMLElement;
  private width = 800;

  constructor(private readonly host: HTMLElement) {
    this.svgEl = svg("svg", { class: "chart-svg", tabindex: 0, role: "img" });
    this.tip = h("div", { class: "tooltip", hidden: true, "aria-hidden": "true" });
    this.empty = h("div", { class: "empty", hidden: true }, h("strong", {}, "No requests in this range yet"), "Once your coding tool hands a read or a write to Less Usage, it shows up here.");
    this.table = h("div", { class: "table-wrap", hidden: true });
    const body = h("div", { class: "chart-body" }, this.svgEl, this.tip, this.empty);
    host.append(body, this.table);

    new ResizeObserver(() => {
      const w = Math.round(body.clientWidth - 40);
      if (w > 0 && w !== this.width) {
        this.width = w;
        this.render();
      }
    }).observe(body);

    this.svgEl.addEventListener("pointermove", (e) => this.pointAt(e.clientX));
    this.svgEl.addEventListener("pointerleave", () => this.clearFocus());
    this.svgEl.addEventListener("focus", () => this.setFocus(this.focusIndex >= 0 ? this.focusIndex : this.data.length - 1));
    this.svgEl.addEventListener("blur", () => this.clearFocus());
    this.svgEl.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
      if (step === undefined || this.data.length === 0) return;
      e.preventDefault();
      const next = Math.max(0, Math.min(this.data.length - 1, (this.focusIndex < 0 ? this.data.length - 1 : this.focusIndex) + step));
      this.setFocus(next);
    });
  }

  set(points: Point[]): void {
    this.data = points;
    this.focusIndex = -1;
    this.render();
    this.renderTable();
  }

  toggleTable(show: boolean): void {
    this.table.hidden = !show;
  }

  private x(i: number): number {
    const n = Math.max(1, this.data.length - 1);
    return M.left + ((this.width - M.left - M.right) * i) / n;
  }

  private yScale(): { y: (v: number) => number; max: number; step: number } {
    const top = Math.max(0, ...this.data.map((d) => Math.max(d.used, d.without_estimated)));
    const { max, step } = niceMax(top);
    const plotH = HEIGHT - M.top - M.bottom;
    return { y: (v) => M.top + plotH - (plotH * v) / max, max, step };
  }

  private render(): void {
    const s = this.svgEl;
    s.replaceChildren();
    s.setAttribute("viewBox", `0 0 ${this.width} ${HEIGHT}`);
    const n = this.data.length;
    const total = this.data.reduce((a, d) => a + d.used + d.without_estimated, 0);
    this.empty.hidden = n === 0 || total > 0;
    const usedSum = this.data.reduce((a, d) => a + d.used, 0);
    const withoutSum = this.data.reduce((a, d) => a + d.without_estimated, 0);
    s.setAttribute(
      "aria-label",
      n
        ? `Tokens per day from ${day(this.data[0]!.day)} to ${day(this.data[n - 1]!.day)}: ${tokens(withoutSum)} estimated without Less Usage, ${tokens(usedSum)} measured with it. Use the left and right arrow keys to read each day, or show the table.`
        : "No data",
    );
    if (n === 0) return;

    const { y, max, step } = this.yScale();
    const g = svg("g");
    for (let v = 0; v <= max + 0.5; v += step) {
      g.append(svg("line", { class: "grid", x1: M.left, x2: this.width - M.right, y1: y(v), y2: y(v) }));
      g.append(svg("text", { class: "tick", x: M.left - 10, y: y(v) + 4, "text-anchor": "end" }, compact(v)));
    }
    const labels = Math.min(n, this.width < 520 ? 3 : 6);
    for (let k = 0; k < labels; k++) {
      const i = labels === 1 ? 0 : Math.round((k * (n - 1)) / (labels - 1));
      g.append(svg("text", { class: "tick", x: this.x(i), y: HEIGHT - 8, "text-anchor": k === 0 ? "start" : k === labels - 1 ? "end" : "middle" }, day(this.data[i]!.day)));
    }
    s.append(g);

    const path = (key: "used" | "without_estimated") => this.data.map((d, i) => `${i ? "L" : "M"}${this.x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join("");
    s.append(svg("path", { class: "line line-estimated", d: path("without_estimated") }));
    s.append(svg("path", { class: "line line-measured", d: path("used") }));

    if (total > 0) {
      // "estimated", written on the dashed line itself at its highest day.
      let peak = 0;
      this.data.forEach((d, i) => {
        if (d.without_estimated > this.data[peak]!.without_estimated) peak = i;
      });
      const px = this.x(peak);
      const anchor = px > this.width - 120 ? "end" : px < M.left + 60 ? "start" : "middle";
      s.append(svg("text", { class: "end-label", x: px, y: y(this.data[peak]!.without_estimated) - 10, "text-anchor": anchor }, "estimated"));
      // The measured line's latest value, labelled at its end.
      const last = this.data[n - 1]!;
      s.append(svg("circle", { class: "dot dot-measured", cx: this.x(n - 1), cy: y(last.used), r: 4 }));
    }

    this.crosshair = svg("line", { class: "crosshair", y1: M.top, y2: HEIGHT - M.bottom, visibility: "hidden" });
    this.dotA = svg("circle", { class: "dot dot-estimated", r: 4, visibility: "hidden" });
    this.dotB = svg("circle", { class: "dot dot-measured", r: 4, visibility: "hidden" });
    s.append(this.crosshair, this.dotA, this.dotB);
    if (this.focusIndex >= 0) this.setFocus(this.focusIndex);
  }

  private crosshair?: SVGLineElement;
  private dotA?: SVGCircleElement;
  private dotB?: SVGCircleElement;

  private pointAt(clientX: number): void {
    if (!this.data.length) return;
    const r = this.svgEl.getBoundingClientRect();
    const scale = this.width / r.width;
    const px = (clientX - r.left) * scale;
    const n = this.data.length;
    const i = Math.round(((px - M.left) / (this.width - M.left - M.right)) * Math.max(1, n - 1));
    this.setFocus(Math.max(0, Math.min(n - 1, i)));
  }

  private setFocus(i: number): void {
    const d = this.data[i];
    if (!d || !this.crosshair || !this.dotA || !this.dotB) return;
    this.focusIndex = i;
    const { y } = this.yScale();
    const x = this.x(i);
    this.crosshair.setAttribute("x1", String(x));
    this.crosshair.setAttribute("x2", String(x));
    this.dotA.setAttribute("cx", String(x));
    this.dotA.setAttribute("cy", String(y(d.without_estimated)));
    this.dotB.setAttribute("cx", String(x));
    this.dotB.setAttribute("cy", String(y(d.used)));
    for (const el of [this.crosshair, this.dotA, this.dotB]) el.setAttribute("visibility", "visible");

    const saved = Math.max(0, d.without_estimated - d.used);
    this.tip.replaceChildren(
      h("div", { class: "tooltip-date" }, day(d.day, { weekday: "short", month: "short", day: "numeric", year: "numeric" })),
      h("div", { class: "tooltip-row" }, lineKey("estimated"), h("strong", {}, tokens(d.without_estimated)), h("span", {}, "without Less Usage (estimated)")),
      h("div", { class: "tooltip-row" }, lineKey("measured"), h("strong", {}, tokens(d.used)), h("span", {}, "with Less Usage (measured)")),
      h("div", { class: "tooltip-row" }, h("span", {}), h("strong", {}, tokens(saved)), h("span", {}, "saved (estimated)")),
    );
    this.tip.hidden = false;
    const r = this.svgEl.getBoundingClientRect();
    const k = r.width / this.width;
    const left = 20 + x * k;
    const tw = this.tip.offsetWidth;
    const bodyW = (this.svgEl.parentElement?.clientWidth ?? r.width) - 8;
    this.tip.style.left = `${Math.min(Math.max(8, left + 14), bodyW - tw) - (left + 14 + tw > bodyW ? 28 : 0)}px`;
    this.tip.style.top = `${16 + M.top * k}px`;
  }

  private clearFocus(): void {
    if (document.activeElement === this.svgEl) return;
    this.tip.hidden = true;
    for (const el of [this.crosshair, this.dotA, this.dotB]) el?.setAttribute("visibility", "hidden");
  }

  private renderTable(): void {
    const rows = this.data.map((d) =>
      h(
        "tr",
        {},
        h("td", {}, day(d.day, { weekday: "short", month: "short", day: "numeric" })),
        h("td", { class: "num" }, tokens(d.without_estimated)),
        h("td", { class: "num" }, tokens(d.used)),
        h("td", { class: "num" }, tokens(Math.max(0, d.without_estimated - d.used))),
      ),
    );
    this.table.replaceChildren(
      h(
        "table",
        { class: "table" },
        h("caption", { class: "visually-hidden" }, "Tokens per day"),
        h(
          "thead",
          {},
          h("tr", {}, h("th", { scope: "col" }, "Day"), h("th", { scope: "col", class: "num" }, "Without Less Usage (estimated)"), h("th", { scope: "col", class: "num" }, "With Less Usage (measured)"), h("th", { scope: "col", class: "num" }, "Saved (estimated)")),
        ),
        h("tbody", {}, ...rows),
      ),
    );
  }
}
