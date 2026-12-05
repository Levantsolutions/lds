/** Website visitors: how many, from which countries, at what time of day, on which days, from where and on what. */
import { h } from "../lib/dom";
import { compact } from "../lib/format";
import { api, barChart, card, failed, pad, pageHead, rangePicker, rankList, startAdmin, tiles, view } from "../lib/admin";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let countryName: (code: string) => string = (c) => c;
try {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  countryName = (c) => (c ? (names.of(c) ?? c) : "Unknown");
} catch {
  /* older browsers show the code */
}

function heatmap(grid: number[][]): HTMLElement {
  const max = Math.max(1, ...grid.flat());
  const table = h("table", { class: "heat" }, h("caption", { class: "visually-hidden" }, "Page views by weekday and visitor’s local hour"));
  table.append(h("thead", {}, h("tr", {}, h("th", {}, ""), ...Array.from({ length: 24 }, (_, i) => h("th", { scope: "col" }, i % 3 === 0 ? String(i) : "")))));
  const body = h("tbody", {});
  grid.forEach((row, d) => {
    body.append(
      h(
        "tr",
        {},
        h("th", { scope: "row" }, DAYS[d]!),
        ...row.map((v, hr) => {
          const cell = h("td", { title: `${DAYS[d]} ${hr}:00–${hr}:59 · ${v.toLocaleString("en-US")} views` }, h("span", { class: "visually-hidden" }, `${v}`));
          cell.style.setProperty("--a", String(v ? 0.12 + (v / max) * 0.88 : 0));
          return cell;
        }),
      ),
    );
  });
  table.append(body);
  return h("div", { class: "table-wrap" }, table);
}

async function main(): Promise<void> {
  await startAdmin("analytics.view");
  const body = h("div", { class: "stack" });
  view().replaceChildren(
    h(
      "div",
      { class: "stack" },
      pageHead("Visitors", "Visits to the public website. No cookies: a visitor is counted by a code that changes every day, so nobody can be followed over time. Browsers that ask not to be tracked aren’t counted."),
      rangePicker((from, to) => void load(from, to)),
      body,
    ),
  );

  async function load(from: string, to: string): Promise<void> {
    try {
      const a = await api.get(`/analytics?from=${from}&to=${to}`);
      const days = a.daily.length || 1;
      body.replaceChildren(
        tiles([
          ["Page views", compact(a.total.views), "In these dates"],
          ["Visits", compact(a.total.visits), "Arrivals on the site"],
          ["Visitors per day", compact(Math.round(a.total.visitor_days / days)), "On average"],
          ["Pages per visit", a.total.visits ? (a.total.views / a.total.visits).toFixed(1) : "—", "On average"],
        ]),
        card("Visitors per day", null, pad(barChart(a.daily.map((d: any) => ({ label: d.day.slice(5), tip: d.day, value: d.visitors })), { title: "Visitors per day" }))),
        h(
          "div",
          { class: "grid-2" },
          card("Countries", null, pad(rankList(a.countries.map((c: any) => ({ key: countryName(c.key), value: c.views, sub: "views" }))))),
          card("Time of day", "The visitor’s own local time.", pad(barChart(a.hours.map((x: any) => ({ label: String(x.hour), tip: `${x.hour}:00–${x.hour}:59`, value: x.views })), { title: "Views by local hour" }))),
        ),
        card("Day and time", "Darker squares mean more views.", pad(heatmap(a.weekday_hour))),
        h(
          "div",
          { class: "grid-2" },
          card("Pages", null, pad(rankList(a.pages.map((p: any) => ({ key: p.key, value: p.views }))))),
          card("Where visitors came from", "Other websites that linked here. Direct visits aren’t listed.", pad(rankList(a.referrers.filter((r: any) => r.key).map((r: any) => ({ key: r.key, value: r.views })), undefined, "No visits from other websites in these dates."))),
        ),
        card("Devices", null, pad(rankList(a.devices.map((d: any) => ({ key: d.key[0].toUpperCase() + d.key.slice(1), value: d.views }))))),
      );
    } catch (err) {
      failed(err);
    }
  }
}

void main().catch(() => {});
