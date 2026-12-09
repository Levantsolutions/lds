/** The admin API: every route of the control panel and control plane. */
import { customerRoutes } from "./customers";
import { reportRoutes } from "./reports";
import { createAdminRouter, type AdminDeps, type Route } from "./router";
import { siteRoutes } from "./site";
import { planRoutes } from "./plans";
import { pricingRoutes } from "./pricing";
import { featureRoutes } from "./features";
import { staffRoutes } from "./staff";
import { supportRoutes } from "./support";

export const ADMIN_ROUTES: Route[] = [...staffRoutes, ...customerRoutes, ...supportRoutes, ...reportRoutes, ...siteRoutes, ...pricingRoutes, ...planRoutes, ...featureRoutes];

export function createAdminApi(deps: AdminDeps) {
  return createAdminRouter(deps, ADMIN_ROUTES);
}

export { ALL_PERMISSIONS, PERMISSIONS, ownerEmails, type Permission } from "./rbac";
export { createAdminStripe, auth0PasswordReset } from "./stripe";
export { CONTENT_KEYS } from "./site";
export { csvCell, toCsv } from "./reports";
export type { AdminDeps, AdminStripe, AdminInvoice, AdminCharge } from "./router";
