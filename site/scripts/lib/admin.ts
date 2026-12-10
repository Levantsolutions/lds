/**
 * The admin area's shell and building blocks. Pages are drawn with h() (text
 * only, never HTML), and every action goes to /api/admin, which checks the
 * person's role again on the server: hiding a button here is only tidiness.
 */
import { ApiError, getJSON, postJSON } from "./api";
import { $, h, keyboardScrollAreas, notice, toast } from "./dom";
import { wireMenus } from "./shell";

export interface AdminMe {
  email: string;
  owner: boolean;
  role: string;
  permissions: string[];
  catalog: Record<string, Record<string, string>>;
  features: { stripe: boolean; stripe_test_mode: boolean; password_reset: boolean; email: boolean };
}

export const api = {
  get: <T = any>(path: string) => getJSON<T>(`/api/admin${path}`),
  post: <T = any>(path: string, body: unknown = {}) => postJSON<T>(`/api/admin${path}`, body),
};

export const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "Something went wrong. Please try again.");

export const view = () => $("#view");

/** Starts an admin page: who is signed in, what they may see. Shows a plain message instead of the page when they can't use it. */
export async function startAdmin(need?: string | string[]): Promise<AdminMe> {
  wireMenus();
  keyboardScrollAreas();
  let me: AdminMe;
  try {
    me = await api.get<AdminMe>("/me");
  } catch (err) {
    $("#side-role-meta").textContent = "";
    const back = encodeURIComponent(location.pathname + location.search);
    if (err instanceof ApiError && err.code === "mfa_required") {
      view().replaceChildren(
        h(
          "div",
          { class: "stack" },
          notice("warn", "Two-step sign-in needed", "The admin area asks for a second step (a code from an app or a text) every time you sign in, so a stolen password alone can’t open it."),
          h("div", {}, h("a", { class: "btn btn-primary", href: `/api/auth/login?mfa=1&screen_hint=login&return_to=${back}` }, "Sign in with two-step verification")),
        ),
      );
    } else if (err instanceof ApiError && err.code === "not_staff") {
      view().replaceChildren(notice("bad", "No access to the admin area", h("span", {}, "This account isn’t on the Less Usage team. ", h("a", { href: "/app/" }, "Go to your console"), ".")));
    } else {
      view().replaceChildren(notice("bad", "Couldn’t open the admin area", errorText(err)));
    }
    throw err;
  }
  $("#account-email").textContent = me.email;
  $("#avatar").textContent = (me.email[0] ?? "?").toUpperCase();
  $("#account-btn").setAttribute("aria-label", `Account menu for ${me.email}`);
  $("#side-role").textContent = me.owner ? "Owner" : me.role;
  $("#side-role-meta").textContent = me.owner ? "Every permission" : `${me.permissions.length} permission${me.permissions.length === 1 ? "" : "s"}`;
  $("#test-mode").hidden = !me.features.stripe_test_mode;
  const perms = new Set(me.permissions);
  for (const li of document.querySelectorAll<HTMLElement>("[data-perm]")) {
    const need = li.dataset.perm!.split(" ");
    li.hidden = !(need.includes("*") || need.some((p) => perms.has(p)));
  }
  for (const g of document.querySelectorAll<HTMLElement>("[data-group-wrap]")) g.hidden = !g.querySelector("[data-perm]:not([hidden])");
  if (need) {
    const list = Array.isArray(need) ? need : [need];
    if (!list.some((p) => perms.has(p))) {
      view().replaceChildren(notice("warn", "Not part of your role", "Ask the owner if you need this page."));
      throw new Error("no permission");
    }
  }
  return me;
}

export const can = (me: AdminMe, p: string) => me.permissions.includes(p);

/** The page heading with optional actions on the right. */
export function pageHead(title: string, intro: string | Node | null, ...actions: (Node | null | false)[]): HTMLElement {
  return h("div", { class: "page-head" }, h("div", {}, h("h1", {}, title), intro ? h("p", {}, intro) : null), actions.some(Boolean) ? h("div", { class: "actions" }, ...actions) : null);
}

export function card(title: string | null, sub: string | null, ...body: (Node | null | false)[]): HTMLElement {
  return h("section", { class: "card" }, title ? h("div", { class: "card-head" }, h("div", {}, h("h2", {}, title), sub ? h("p", {}, sub) : null)) : null, ...body);
}

export const pad = (...c: (Node | string | null | false)[]) => h("div", { class: "card-pad stack-sm" }, ...c);

export interface Column<T> {
  label: string;
  cell: (row: T) => Node | string | number | null;
  num?: boolean;
}

export function table<T>(rows: T[], cols: Column<T>[], empty = "Nothing here yet."): HTMLElement {
  if (!rows.length) return h("div", { class: "empty" }, empty);
  return h(
    "div",
    { class: "table-wrap" },
    h(
      "table",
      { class: "table" },
      h("thead", {}, h("tr", {}, ...cols.map((c) => h("th", { scope: "col", class: c.num ? "num" : undefined }, c.label)))),
      h("tbody", {}, ...rows.map((r) => h("tr", {}, ...cols.map((c) => h("td", { class: c.num ? "num" : undefined }, c.cell(r) ?? "—"))))),
    ),
  );
}

export function kv(pairs: [string, Node | string | number | null][]): HTMLElement {
  return h("dl", { class: "kv" }, ...pairs.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v ?? "—")]));
}

export function badge(text: string, tone: "good" | "warn" | "bad" | "info" | "plain" = "plain"): HTMLElement {
  return h("span", { class: `badge badge-${tone}` }, text);
}

export const STATUS_TONE: Record<string, "good" | "warn" | "bad" | "info" | "plain"> = {
  active: "good",
  trialing: "info",
  past_due: "warn",
  unpaid: "bad",
  canceled: "plain",
  suspended: "warn",
  banned: "bad",
  open: "info",
  waiting: "warn",
  closed: "plain",
  high: "bad",
  normal: "plain",
  low: "plain",
  disabled: "plain",
};

export const label = (s: string | null | undefined) => (s ? s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()) : "—");
export const statusBadge = (s: string | null | undefined) => (s ? badge(label(s), STATUS_TONE[s] ?? "plain") : badge("None"));

export function link(text: string, href: string): HTMLAnchorElement {
  return h("a", { href }, text);
}

/** A button that runs an action, shows a toast, and shows any error in place. */
export function actionButton(text: string, cls: string, run: () => Promise<unknown>, opts: { done?: string; after?: () => void; confirm?: { title: string; body: string; yes: string; danger?: boolean } } = {}): HTMLButtonElement {
  const btn = h("button", { class: `btn ${cls}`, type: "button" }, text);
  btn.addEventListener("click", async () => {
    if (opts.confirm && !(await confirmDialog(opts.confirm))) return;
    btn.disabled = true;
    try {
      await run();
      if (opts.done) toast(opts.done);
      opts.after?.();
    } catch (err) {
      toast(errorText(err));
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

/** A yes/no question in a dialog. */
export function confirmDialog(o: { title: string; body: string; yes: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    const yes = h("button", { class: `btn ${o.danger ? "btn-danger-solid" : "btn-primary"}`, type: "button" }, o.yes);
    const no = h("button", { class: "btn btn-ghost", type: "button" }, "Cancel");
    const d = h("dialog", { class: "dialog" }, h("div", { class: "dialog-body" }, h("h2", {}, o.title), h("p", {}, o.body)), h("div", { class: "dialog-actions" }, no, yes));
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    yes.addEventListener("click", () => close(true));
    no.addEventListener("click", () => close(false));
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      close(false);
    });
    document.body.append(d);
    d.showModal();
  });
}

export interface FieldSpec {
  name: string;
  label: string;
  type?: "text" | "textarea" | "select" | "number" | "email" | "checkbox";
  value?: string;
  options?: [string, string][];
  hint?: string;
  required?: boolean;
  max?: number;
  rows?: number;
}

export function fieldEl(f: FieldSpec): HTMLElement {
  const id = `f-${f.name}-${Math.random().toString(36).slice(2, 7)}`;
  let input: HTMLElement;
  if (f.type === "textarea") {
    input = h("textarea", { class: "input", id, name: f.name, rows: String(f.rows ?? 5), maxlength: f.max ? String(f.max) : undefined, required: f.required });
    (input as HTMLTextAreaElement).value = f.value ?? "";
  } else if (f.type === "select") {
    input = h("select", { class: "input", id, name: f.name }, ...(f.options ?? []).map(([v, t]) => h("option", { value: v, selected: v === f.value }, t)));
  } else if (f.type === "checkbox") {
    const box = h("input", { type: "checkbox", id, name: f.name, checked: f.value === "1" });
    return h("label", { class: "check" }, box, h("span", {}, f.label, f.hint ? h("span", { class: "hint" }, ` ${f.hint}`) : null));
  } else {
    input = h("input", { class: "input", id, name: f.name, type: f.type ?? "text", value: f.value ?? "", maxlength: f.max ? String(f.max) : undefined, required: f.required, step: f.type === "number" ? "0.01" : undefined, autocomplete: "off" });
  }
  return h("div", { class: "field" }, h("label", { for: id }, f.label), input, f.hint ? h("span", { class: "hint" }, f.hint) : null);
}

export function formValues(form: HTMLFormElement): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const el of Array.from(form.elements) as HTMLInputElement[]) {
    if (!el.name) continue;
    out[el.name] = el.type === "checkbox" ? el.checked : el.value;
  }
  return out;
}

/** A form in a dialog. `submit` gets the values; throwing keeps the dialog open with the message. */
export function formDialog(o: { title: string; intro?: string; fields: FieldSpec[]; submit: string; danger?: boolean; onSubmit: (v: Record<string, string | boolean>) => Promise<unknown> }): Promise<boolean> {
  return new Promise((resolve) => {
    const err = h("div", {});
    const btn = h("button", { class: `btn ${o.danger ? "btn-danger-solid" : "btn-primary"}`, type: "submit" }, o.submit);
    const cancel = h("button", { class: "btn btn-ghost", type: "button" }, "Cancel");
    const form = h("form", {}, h("div", { class: "dialog-body" }, h("h2", {}, o.title), o.intro ? h("p", {}, o.intro) : null, ...o.fields.map(fieldEl), err), h("div", { class: "dialog-actions" }, cancel, btn));
    const d = h("dialog", { class: "dialog" }, form);
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    cancel.addEventListener("click", () => close(false));
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      close(false);
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.disabled = true;
      err.replaceChildren();
      try {
        await o.onSubmit(formValues(form));
        close(true);
      } catch (x) {
        err.replaceChildren(notice("bad", "Not done", errorText(x)));
      } finally {
        btn.disabled = false;
      }
    });
    document.body.append(d);
    d.showModal();
    form.querySelector<HTMLElement>("input,textarea,select")?.focus();
  });
}

/** Date range inputs (defaults: the last 30 days). Calls back with from/to. */
export function rangePicker(onChange: (from: string, to: string) => void): HTMLElement {
  const today = new Date();
  const back = new Date(today);
  back.setUTCDate(back.getUTCDate() - 29);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const from = h("input", { class: "input", type: "date", value: iso(back), "aria-label": "From" });
  const to = h("input", { class: "input", type: "date", value: iso(today), "aria-label": "To" });
  const quick = (days: number, text: string) =>
    h("button", { class: "btn btn-ghost btn-sm", type: "button" }, text);
  const presets: [number, string][] = [
    [7, "7 days"],
    [30, "30 days"],
    [90, "90 days"],
    [365, "1 year"],
  ];
  const wrap = h("form", { class: "filters", "aria-label": "Date range" });
  for (const [days, text] of presets) {
    const b = quick(days, text);
    b.addEventListener("click", () => {
      const f = new Date();
      f.setUTCDate(f.getUTCDate() - (days - 1));
      from.value = iso(f);
      to.value = iso(new Date());
      onChange(from.value, to.value);
    });
    wrap.append(b);
  }
  wrap.append(from, h("span", { "aria-hidden": "true" }, "–"), to, h("button", { class: "btn btn-secondary btn-sm", type: "submit" }, "Apply"));
  wrap.addEventListener("submit", (e) => {
    e.preventDefault();
    if (from.value && to.value) onChange(from.value, to.value);
  });
  queueMicrotask(() => onChange(from.value, to.value));
  return wrap;
}

/** Simple tiles: [label, value, sub]. */
export function tiles(items: [string, string, string?][]): HTMLElement {
  return h("section", { class: "tiles", "aria-label": "Summary" }, ...items.map(([l, v, s]) => h("article", { class: "card tile" }, h("div", { class: "tile-head" }, h("h2", {}, l)), h("div", { class: "tile-value" }, v), h("div", { class: "tile-sub" }, s ?? " "))));
}

/**
 * A single-series bar chart (one colour, a value per bar), with a hover
 * tooltip and an accessible table underneath for screen readers.
 */
export function barChart(points: { label: string; value: number; tip?: string }[], opts: { title: string; format?: (n: number) => string }): HTMLElement {
  const fmt = opts.format ?? ((n: number) => n.toLocaleString("en-US"));
  const max = Math.max(1, ...points.map((p) => p.value));
  const wrap = h("figure", { class: "bars" });
  const plot = h("div", { class: "bars-plot", role: "img", "aria-label": `${opts.title}: bar chart. The same numbers are in the table that follows.` });
  const tip = h("div", { class: "bars-tip", hidden: true });
  for (const p of points) {
    const bar = h("div", { class: "bar" }, h("span", { class: "bar-fill" }));
    (bar.firstChild as HTMLElement).style.height = `${Math.max(p.value > 0 ? 2 : 0, (p.value / max) * 100)}%`;
    const show = () => {
      tip.textContent = `${p.tip ?? p.label}: ${fmt(p.value)}`;
      tip.hidden = false;
    };
    bar.addEventListener("mouseenter", show);
    bar.addEventListener("mouseleave", () => (tip.hidden = true));
    plot.append(bar);
  }
  const first = points[0]?.label ?? "";
  const last = points[points.length - 1]?.label ?? "";
  wrap.append(
    h("div", { class: "bars-head" }, h("span", { class: "bars-max" }, `Peak ${fmt(max === 1 && !points.some((p) => p.value) ? 0 : max)}`), tip),
    plot,
    h("div", { class: "bars-axis" }, h("span", {}, first), h("span", {}, last)),
    h(
      "table",
      { class: "visually-hidden" },
      h("caption", {}, opts.title),
      h("tbody", {}, ...points.map((p) => h("tr", {}, h("th", { scope: "row" }, p.tip ?? p.label), h("td", {}, fmt(p.value))))),
    ),
  );
  return wrap;
}

/** Horizontal bars for a ranked list (pages, countries…). */
export function rankList(rows: { key: string; value: number; sub?: string }[], fmt = (n: number) => n.toLocaleString("en-US"), empty = "No data for these dates."): HTMLElement {
  if (!rows.length) return h("div", { class: "empty" }, empty);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h(
    "ol",
    { class: "rank" },
    ...rows.map((r) => {
      const fill = h("span", { class: "rank-fill" });
      fill.style.width = `${(r.value / max) * 100}%`;
      return h("li", {}, h("span", { class: "rank-bar" }, fill), h("span", { class: "rank-key" }, r.key), h("span", { class: "rank-val" }, fmt(r.value), r.sub ? h("span", { class: "muted" }, ` ${r.sub}`) : null));
    }),
  );
}

export function pager(total: number, offset: number, limit: number, go: (offset: number) => void): HTMLElement | null {
  if (total <= limit) return null;
  const prev = h("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: offset === 0 }, "Previous");
  const next = h("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: offset + limit >= total }, "Next");
  prev.addEventListener("click", () => go(Math.max(0, offset - limit)));
  next.addEventListener("click", () => go(offset + limit));
  return h("div", { class: "pager" }, prev, h("span", { class: "muted" }, `${offset + 1}–${Math.min(total, offset + limit)} of ${total.toLocaleString("en-US")}`), next);
}

export const qs = (k: string) => new URLSearchParams(location.search).get(k);

export function failed(err: unknown): void {
  view().replaceChildren(notice("bad", "Couldn’t load this page", errorText(err)));
}
