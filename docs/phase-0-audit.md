# Phase 0 Audit — File Migration Map

## Audit findings (2026-12-13)

Inspected: repo tree, `package.json`, Dexie usage, Supabase client/migrations,
Netlify functions/config, and hardware hooks (camera, QR, voice).

The repository was greenfield: a single-commit repo containing only
`README.md` (`# IronTorque`). Specifically **absent**:

- No source code in any app (`src/`, `index.html`, build config)
- No `package.json`, lockfile, or workspace definition
- No Dexie / IndexedDB code (no global or namespaced DB)
- No Supabase client, migrations, Edge Functions, or RLS policies
- No Netlify config or functions
- No Capacitor / Android project
- No camera, QR/barcode, or voice hardware hooks

Environment: Node 20.20.2, pnpm 12.18.0, Supabase CLI 2.118.0,
OpenJDK 17, Android SDK at `~/Android/Sdk` (platform android-37.0,
build-tools 36.0.0). Docker daemon unavailable, so a local Supabase
stack cannot be started for `db lint`; SQL is validated with a real
PostgreSQL parser (`pglast`) instead (see Phase 2).

## File Migration Map

| v4.0 concept (legacy) | Found? | v5.0 target |
|---|---|---|
| Monolith dispatch/admin web app | No | `apps/web-admin/` (Netlify SPA + functions) |
| Field technician PWA | No | `apps/field-mobile/` (Vite PWA-style web build + Capacitor Android) |
| Client job-status pages | No | `apps/client-portal/` (Netlify SPA + scoped token function) |
| Global singleton Dexie DB | No | `packages/core/src/offline/tenantDb.ts` — `irontorque_v5_${orgId}` |
| Ad-hoc sync / localStorage queues | No | `packages/core/src/offline/syncEngine.ts` — idempotent `client_mutation_id` queue |
| Supabase tables without tenancy | No | `supabase/migrations/` — `org_id` scoping, zero-join JWT hook, FORCE RLS |
| Storage uploads (base64 in IDB) | No | `packages/core/src/offline/media.ts` — metadata + local URI only; Storage path `{org_id}/{job_id}/{uuid}.jpg` |
| Stripe bundled in all clients | No | Stripe only in `apps/web-admin`; abstract `EntitlementProvider` in `packages/core/src/entitlements/` |
| Inline camera/QR/voice browser hacks | No | `apps/field-mobile/src/native/{camera,qr,voice,fileStorage}Adapter.ts` |
| Single Netlify config | No | Per-app `netlify.toml` + `.env.example` (web-admin, client-portal) |
| Android project | No | `apps/field-mobile/android/` — Capacitor, API 36, flavors dev/staging/prod |

No critical blocker. Proceeding directly to Phase 1.
