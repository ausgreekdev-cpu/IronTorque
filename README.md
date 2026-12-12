# IronTorque Ops v5

Multi-tenant SaaS platform for heavy-vehicle / diesel field operations:
tenant-isolated dispatch (web), a gloved-hand offline field app (Android 16 /
API 36 via Capacitor), and a read-only client portal.

## Monorepo layout

```text
packages/core/        Domain types + Zod schemas, tenant-namespaced Dexie DB,
                      idempotent sync engine, entitlements, Supabase client
apps/web-admin/       Dispatch board, fleet CRM, Xero/ELD config, Stripe billing (Netlify)
apps/field-mobile/    Offline field app, camera/QR/voice adapters, Capacitor Android
apps/client-portal/   Read-only magic-link job status, quotes & invoices (Netlify)
supabase/migrations/  Versioned PostgreSQL schema, RLS, storage & auth hook
supabase/functions/   Edge functions (scoped per app where noted)
```

## Quick start

```bash
pnpm install
pnpm dev:admin     # http://localhost:5173
pnpm dev:mobile    # http://localhost:5174
pnpm dev:portal    # http://localhost:5175
pnpm typecheck
pnpm build:all
```

See `LAUNCH_CHECKLIST.md` for the environment-variable matrix (dev/staging/prod
per app), Supabase dashboard steps, and the Google Play release runbook.
Audit trail: `docs/phase-0-audit.md`.
