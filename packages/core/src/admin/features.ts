/**
 * Features: the owner (or anyone given features.manage) switches features on
 * and off. Every change is in the audit record.
 */
import { json } from "../http";
import { FEATURE_LABELS, loadFeatures, saveFeatures, type Features } from "../features";
import { BadInput, type Ctx, type Route } from "./router";

async function getFeatures(c: Ctx): Promise<Response> {
  const features = await loadFeatures(c.db, { fresh: true });
  const { rows } = await c.db.query<{ updated_at: Date; email: string | null }>(
    "SELECT s.updated_at, u.email FROM app_settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = 'features'",
  );
  return json(200, {
    features,
    labels: FEATURE_LABELS,
    updated_at: rows[0]?.updated_at ?? null,
    updated_by: rows[0]?.email ?? null,
    // What the GitHub connector still needs from the owner before customers can use it.
    github_app: c.deps.githubApp ?? { configured: false, missing: [] },
  });
}

async function setFeatures(c: Ctx): Promise<Response> {
  const before = await loadFeatures(c.db, { fresh: true });
  const next: Features = { ...before };
  let touched = false;
  for (const k of Object.keys(before) as (keyof Features)[]) {
    const v = c.body[k];
    if (v === undefined) continue;
    if (typeof v !== "boolean") throw new BadInput("Each switch must be on or off.");
    next[k] = v;
    touched = true;
  }
  if (!touched) throw new BadInput("Choose a switch to change.");
  await saveFeatures(c.db, next, c.staff.userId);
  const changed = Object.fromEntries(
    (Object.keys(next) as (keyof Features)[]).filter((k) => next[k] !== before[k]).map((k) => [k, { from: before[k], to: next[k] }]),
  );
  await c.audit("features.change", null, { changed });
  return json(200, { ok: true, features: next });
}

export const featureRoutes: Route[] = [
  { method: "GET", path: "/features", perm: "features.manage", handler: getFeatures },
  { method: "POST", path: "/features", perm: "features.manage", handler: setFeatures },
];
