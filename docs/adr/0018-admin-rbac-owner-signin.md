# ADR-0018: Control panel: roles, audit log, hidden owner sign-in

- **Status:** Accepted
- **Date:** 2026-12-05

## Context

The owner asked for a full control panel, staff roles and visitor analytics. Later they asked for a simple private way in for themselves.

## Decision

- The owner is named only in Netlify (`LESSUSAGE_OWNER_EMAILS`), never in a table.
- Staff get one role each; a role is any set of the 26 permissions (`packages/core/src/admin/rbac.ts`). Every check runs on the server, and every change writes an append-only `audit_log` row.
- Staff use two-step sign-in.
- The owner's own way in: **Shift+A** on any public page opens a hidden page that takes a username and password set in Netlify. Ten wrong tries lock it for 15 minutes; a session lasts 12 hours.

## Consequences

- To reset the owner's password, change `LESSUSAGE_OWNER_PASSWORD` in Netlify and redeploy.
