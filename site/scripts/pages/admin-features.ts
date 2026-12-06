/**
 * Features: switch features on and off for every customer. A change reaches
 * every page and the connector within a minute, and is recorded in the
 * activity log.
 */
import { h, notice, toast } from "../lib/dom";
import { dateTime } from "../lib/format";
import { api, card, confirmDialog, failed, pad, pageHead, startAdmin, view } from "../lib/admin";

interface Resp {
  features: Record<string, boolean>;
  labels: Record<string, { title: string; detail: string }>;
  updated_at: string | null;
  updated_by: string | null;
  github_app: { configured: boolean; missing: string[] };
}

async function main(): Promise<void> {
  await startAdmin("features.manage");
  async function load(): Promise<void> {
    let r: Resp;
    try {
      r = await api.get<Resp>("/features");
    } catch (err) {
      failed(err);
      return;
    }
    const rows = Object.entries(r.labels).map(([key, label]) => {
      const on = r.features[key] === true;
      const sw = h("button", { class: "toggle", type: "button", role: "switch", "aria-checked": String(on), "aria-label": label.title });
      const state = h("strong", {}, on ? "On" : "Off");
      sw.addEventListener("click", async () => {
        const next = sw.getAttribute("aria-checked") !== "true";
        const ok = await confirmDialog({
          title: next ? `Switch on ${label.title}?` : `Switch off ${label.title}?`,
          body: next
            ? "Customers see it in their account within a minute. You can switch it off again at any time."
            : "Within a minute it stops working for every customer and disappears from their account. Nothing is deleted; switching it back on carries on where it stopped.",
          yes: next ? "Switch on" : "Switch off",
          danger: !next,
        });
        if (!ok) return;
        sw.disabled = true;
        try {
          await api.post("/features", { [key]: next });
          toast(next ? `${label.title} is on.` : `${label.title} is off.`);
          await load();
        } catch (err) {
          sw.disabled = false;
          toast(err instanceof Error ? err.message : "Couldn’t save. Please try again.");
        }
      });
      const setup =
        key === "github_connector" && !r.github_app.configured
          ? notice(
              "warn",
              "The GitHub App isn’t set up yet",
              `Customers can’t connect GitHub until these are added to the site’s environment in Netlify: ${r.github_app.missing.join(", ") || "the GitHub App settings"}.`,
            )
          : null;
      return pad(h("div", { class: "feature-row" }, h("div", { class: "stack-sm" }, h("h3", { class: "sub-head" }, label.title, " · ", state), h("p", {}, label.detail)), sw), setup);
    });
    view().replaceChildren(
      h(
        "div",
        { class: "stack" },
        pageHead(
          "Features",
          `Switch features on and off for every customer. ${r.updated_at ? `Last changed ${dateTime(r.updated_at)}${r.updated_by ? ` by ${r.updated_by}` : ""}.` : "Nothing has been switched on yet."}`,
        ),
        card(null, null, ...rows),
      ),
    );
  }
  await load();
}

void main();
