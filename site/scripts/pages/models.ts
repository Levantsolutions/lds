/**
 * AI model: choose a provider, then a model and an effort for reading files
 * and for writing code. Picking a provider fills in the recommended settings,
 * so most people pick one thing and press Save.
 */
import { ApiError, getJSON, postJSON } from "../lib/api";
import { $, h, notice, toast } from "../lib/dom";
import { startShell } from "../lib/shell";

interface Effort {
  id: string;
  label: string;
}
interface Model {
  id: string;
  label: string;
  blurb: string;
  efforts: Effort[];
  default_effort: string;
  price: { read_usd_per_mtok: number; write_usd_per_mtok: number };
}
interface ModeChoice {
  model: string;
  effort: string;
}
interface Provider {
  id: string;
  label: string;
  available: boolean;
  recommended: { read: ModeChoice; write: ModeChoice };
  models: Model[];
}
interface Choice {
  provider: string;
  read: ModeChoice;
  write: ModeChoice;
}
interface ModelsReply {
  providers: Provider[];
  choice: Choice;
  deadline_seconds: number;
  prices_as_of: string;
}

type Mode = "read" | "write";

const usd = (n: number) => `$${n < 1 ? n.toFixed(n < 0.1 ? 3 : 2) : n.toFixed(2)}`;

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : "Something went wrong. Please try again.";
}

async function main(): Promise<void> {
  await startShell();
  const form = $("#model-form") as HTMLFormElement;
  const providerSel = $("#provider") as HTMLSelectElement;
  const saveBtn = $("#save") as HTMLButtonElement;
  const recBtn = $("#recommended") as HTMLButtonElement;
  const sel = (mode: Mode, what: "model" | "effort") => $(`#${mode}-${what}`) as HTMLSelectElement;

  let data: ModelsReply;
  try {
    data = await getJSON<ModelsReply>("/api/models");
  } catch (err) {
    $("#page-msg").replaceChildren(notice("bad", "Couldn’t load your AI model settings", errorText(err)));
    return;
  }

  let saved: Choice = data.choice;
  let current: Choice = structuredClone(saved);
  const asOf = new Date(`${data.prices_as_of}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  $("#effort-hint").textContent =
    `Effort is how long the model thinks before it answers. Higher effort can do better on hard work, but it’s slower and costs more. ` +
    `Each request has about ${data.deadline_seconds} seconds to finish, so the highest settings can run out of time on big jobs.`;

  const provider = () => data.providers.find((p) => p.id === current.provider)!;
  const model = (mode: Mode) => provider().models.find((m) => m.id === current[mode].model)!;

  function renderProviders(): void {
    providerSel.replaceChildren(
      ...data.providers.map((p) => h("option", { value: p.id, disabled: !p.available, selected: p.id === current.provider }, p.available ? p.label : `${p.label}: coming soon`)),
    );
    const waiting = data.providers.filter((p) => !p.available).map((p) => p.label);
    $("#provider-hint").textContent = waiting.length ? `${waiting.join(" and ")} will be available here soon.` : "";
  }

  function renderMode(mode: Mode): void {
    const modelSel = sel(mode, "model");
    const effortSel = sel(mode, "effort");
    modelSel.replaceChildren(...provider().models.map((m) => h("option", { value: m.id, selected: m.id === current[mode].model }, m.label)));
    const m = model(mode);
    effortSel.replaceChildren(...m.efforts.map((e) => h("option", { value: e.id, selected: e.id === current[mode].effort }, e.label)));
    const price = mode === "read" ? `${usd(m.price.read_usd_per_mtok)} per million tokens it reads` : `${usd(m.price.write_usd_per_mtok)} per million tokens it writes`;
    $(`#${mode}-about`).textContent = `${m.blurb} About ${price} (prices as of ${asOf}).`;
  }

  function render(): void {
    renderProviders();
    renderMode("read");
    renderMode("write");
    const dirty = JSON.stringify(current) !== JSON.stringify(saved);
    saveBtn.disabled = !dirty;
    const rec = provider().recommended;
    recBtn.disabled = JSON.stringify({ read: current.read, write: current.write }) === JSON.stringify(rec);
    if (dirty) $("#save-status").textContent = "Not saved yet.";
  }

  function enable(on: boolean): void {
    for (const el of [providerSel, sel("read", "model"), sel("read", "effort"), sel("write", "model"), sel("write", "effort")]) el.disabled = !on;
    recBtn.disabled = !on;
  }

  /** A new model keeps the effort if it accepts it; otherwise the recommended or the model's own default. */
  function pickModel(mode: Mode, id: string): void {
    const m = provider().models.find((x) => x.id === id)!;
    const rec = provider().recommended[mode];
    const keep = m.efforts.some((e) => e.id === current[mode].effort);
    current[mode] = { model: m.id, effort: keep ? current[mode].effort : m.id === rec.model ? rec.effort : m.default_effort };
  }

  providerSel.addEventListener("change", () => {
    const p = data.providers.find((x) => x.id === providerSel.value);
    if (!p?.available) return;
    current = { provider: p.id, read: { ...p.recommended.read }, write: { ...p.recommended.write } };
    render();
  });
  for (const mode of ["read", "write"] as const) {
    sel(mode, "model").addEventListener("change", () => {
      pickModel(mode, sel(mode, "model").value);
      render();
    });
    sel(mode, "effort").addEventListener("change", () => {
      current[mode] = { ...current[mode], effort: sel(mode, "effort").value };
      render();
    });
  }
  recBtn.addEventListener("click", () => {
    const rec = provider().recommended;
    current = { provider: current.provider, read: { ...rec.read }, write: { ...rec.write } };
    render();
  });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    saveBtn.disabled = true;
    enable(false);
    $("#save-status").textContent = "Saving…";
    try {
      const reply = await postJSON<{ choice: Choice }>("/api/models", current);
      saved = reply.choice;
      current = structuredClone(saved);
      $("#page-msg").replaceChildren();
      $("#save-status").textContent = "Saved.";
      toast(`Saved. Your next request uses ${provider().label}.`);
    } catch (err) {
      $("#save-status").textContent = "";
      $("#page-msg").replaceChildren(notice("bad", "Couldn’t save", errorText(err)));
    } finally {
      enable(true);
      render();
    }
  });

  enable(true);
  render();
  $("#save-status").textContent = "";
}

void main();
