# IronTorque Ops v5 — Launch Runbook

Monorepo: `packages/core`, `apps/web-admin` (Netlify), `apps/field-mobile`
(Capacitor Android), `apps/client-portal` (Netlify), `supabase/` migrations.
Billing model **B2B_COMPANION**: Stripe exists only in `web-admin`;
the Android app is login-only (verified by Gate 4 grep, see below).

---

## 1. Environment-variable matrix

Browser-exposed values are `VITE_`-prefixed (publishable key only — safe to
ship). Everything else is server-side (Netlify functions / CI) and must
never be prefixed `VITE_`.

### web-admin (`apps/web-admin/.env.example`)

| Variable | dev | staging | prod | Set in |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` | `http://127.0.0.1:54321` | staging project URL | prod project URL | Netlify (per context) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | local publishable key | staging key | prod key | Netlify |
| `SUPABASE_URL` | `http://127.0.0.1:54321` | staging project URL | prod project URL | Netlify functions |
| `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY` fallback) | local secret key | staging secret | prod secret | Netlify functions |
| `SUPABASE_PUBLISHABLE_KEY` | (functions may reuse it as apikey) | … | … | Netlify functions |
| `STRIPE_SECRET_KEY` | `sk_test_…` | `sk_test_…` | `sk_live_…` | Netlify functions |
| `STRIPE_WEBHOOK_SECRET` | from Stripe CLI/`listen` | staging endpoint secret | prod endpoint secret | Netlify functions |
| `STRIPE_PRICE_ID` | test price | test price | live price | Netlify functions |
| `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET` | Xero developer app | staging app | prod app | Netlify functions |
| `XERO_REDIRECT_URI` | `http://localhost:5173/api/integrations/xero/callback` | staging domain equivalent | prod equivalent | Netlify + Xero app |
| `XERO_STATE_SECRET` | random 32+ char secret | rotated per env | rotated per env | Netlify functions |
| `SITE_URL` | `http://localhost:5173` | staging domain | prod domain | Netlify functions |

### field-mobile (`apps/field-mobile/.env.example`)

| Variable | dev | staging | prod (Play) | Set in |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` | local URL | staging URL | prod URL | build env per flavor job |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | local key | staging key | prod key | build env |
| `VITE_IS_NATIVE_ANDROID` | unset (web dev) | `true` for APK builds | `true` (required) | CI/build command |
| `VITE_DELETE_ACCOUNT_URL` | `http://localhost:5173/.netlify/functions/delete-account` | staging function URL | prod function URL | build env |

Per-flavor builds (applicationId suffixes are Gradle-side; backend env is
injected at Vite build time per pipeline job):

```bash
# prod — com.irontorque.ops
VITE_IS_NATIVE_ANDROID=true VITE_SUPABASE_URL=<prod-url> \
VITE_SUPABASE_PUBLISHABLE_KEY=<prod-key> \
VITE_DELETE_ACCOUNT_URL=https://<admin-domain>/.netlify/functions/delete-account \
pnpm --filter @irontorque/field-mobile build
pnpm --filter @irontorque/field-mobile exec cap sync android
```

### client-portal (`apps/client-portal/.env.example`)

| Variable | dev | staging | prod | Set in |
|---|---|---|---|---|
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` | local | staging | prod | Netlify |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | local secret | staging secret | prod secret | Netlify functions (token endpoint) |

Netlify: create **two sites** from this repo — one per web app — with the
base directory set to repo root for pnpm, or to the app folder using the
per-app `netlify.toml` (`command = pnpm --filter … build`, `publish = dist`).
Set env vars per deploy context (dev = branch deploy / staging site, prod =
production site).

---

## 2. Supabase dashboard steps (per environment)

1. **Migrations**: `supabase link --project-ref <ref>` then
   `supabase db push`, in order:
   `20261213000001_core_saas_tables.sql`,
   `20261213000002_operational_tables.sql`,
   `20261213000003_storage_rls.sql`.
   (Or paste each file into SQL Editor in order.)
2. **Auth hook**: Dashboard → Authentication → Hooks → *Customize Access
   Token (JWT) Claims* → enable `public.custom_access_token_hook`.
   CLI equivalent already exists in `supabase/config.toml`
   (`[auth.hook.custom_access_token]`). Without this, `active_org_id()`
   returns null and all RLS denies access.
3. **Vault key**: Dashboard → Project Settings → Vault → create the
   encryption key / initialise Vault. Required before
   `store_integration_secret` (Xero refresh tokens) works.
4. **Auth URL config**: Site URL = web-admin origin. Redirect URLs allow
   list: `http://localhost:5173`, `http://localhost:5174`,
   `http://localhost:5175`, both Netlify domains, custom domains, and
   `https://localhost` (Capacitor Android origin).
5. **JWT**: switch to asymmetric signing keys (Settings → JWT Keys) for
   fast local verification; keep access-token expiry short.
6. **SMTP**: configure custom SMTP before launch (built-in sender is
   dev-only).
7. **Storage**: buckets `inspection-photos`, `signatures`, `job-docs`
   are created private by migration 003 — verify under Storage.
8. **Security Advisor**: resolve every “RLS disabled”/advisor warning
   (all tables ship with FORCE RLS).

Stripe side: create the product/price (`STRIPE_PRICE_ID`), then add a
webhook endpoint `https://<admin-domain>/.netlify/functions/stripe-webhook`
with events `customer.subscription.created`, `.updated`, `.deleted`,
`checkout.session.completed`; put its signing secret in
`STRIPE_WEBHOOK_SECRET`. Xero side: create a Xero app whose redirect URI is
`https://<admin-domain>/api/integrations/xero/callback`.

ELD tokens: generate a long random secret per org, store
`sha256(secret)` hex in `org_integrations.webhook_secret_hash`, and give
the fleet provider the URL
`https://<admin-domain>/api/webhooks/eld/<org_id>/<secret>`.

---

## 3. Android release (Google Play, `.aab`)

Toolchain: **Node ≥ 24** for the Capacitor 9 CLI, **JDK 21** (Gradle
toolchain), Android SDK platform 36 + build-tools, NDK
`28.0.12433566`:

```bash
sdkmanager "platforms;android-36" "build-tools;36.0.0" "ndk;28.0.12433566"
```

> **compileSdk resolution:** the Capacitor 9 template's AndroidX
> dependencies (`androidx.core:1.19.1`) require compileSdk ≥ 37 to
> *compile*, so `android/variables.gradle` pins `compileSdkVersion = 37`
> with `targetSdkVersion = 36` (the Android 16 behaviour pin Play checks)
> — this is what CI (.github/workflows/ci-deploy.yml) builds. Alternative:
> pin the Capacitor 8 stack whose libraries compile against SDK 36.

Signing: generate an upload key once (never commit it — `*.keystore` and
`key.properties` are gitignored) and add a `signingConfigs.release`
wired from `key.properties`:

```bash
keytool -genkeypair -v -keystore upload.jks -alias upload \
  -keyalg RSA -keysize 2048 -validity 9125
```

Build + verify:

```bash
cd apps/field-mobile
VITE_IS_NATIVE_ANDROID=true pnpm build     # billing code tree-shaken out
pnpm exec cap sync android
cd android
./gradlew bundleProdRelease
# → app/build/outputs/bundle/prodRelease/app-prod-release.aab

# 16 KB page-size alignment (spec command, on the extracted APK from bundletool):
$ANDROID_HOME/build-tools/36.0.0/zipalign -v -c -P 16 4 app-prod-release.apk
# equivalently verify every .so LOAD segment is 0x4000-aligned:
llvm-readelf -lW lib/arm64-v8a/*.so | grep LOAD
```

Flavors: `bundleDevRelease` → `com.irontorque.ops.dev`,
`bundleStagingRelease` → `com.irontorque.ops.staging`,
`bundleProdRelease` → `com.irontorque.ops` (names in launcher:
DEV / STG / IronTorque Field Ops).

Local-drive note: pnpm needs symlinks. On FAT32/exFAT volumes install
with `pnpm install --node-linker=hoisted` or work from an ext4/NTFS
checkout (this repo was developed in an ext4 mirror for that reason).

---

## 4. Play Console reviewer demo account

1. Create the reviewer user (Dashboard → Authentication → Users), e.g.
   `review@irontorque.example` with a strong password, Auto Confirm on.
2. Replace the placeholder UUID in `supabase/seed.sql`
   (`99999999-9999-4999-8999-999999999999`) with that user's UUID.
3. Apply the seed (`supabase db reset` locally, or paste into SQL Editor).
   It creates: demo org `demo-haulage`, **active `manual` subscription**
   (fleet, 25 seats, +30 days), demo Kenworth asset, an in-progress
   *diesel injector service* job, accepted quote + issued invoice, and a
   client-portal token.
4. Reviewer notes for Play Console: the field app is login-only by design
   (B2B companion app); organisations subscribe via the web console, so
   there are intentionally no purchases, prices, or external upgrade
   links in the Android app. Account deletion: in-app under Account, plus
   the public URL below.
5. Account-deletion URL (Play Console → App content):  
   `https://<web-admin-domain>/account-deletion`

Portal demo link (dev/staging):
`https://<portal-domain>/?token=demo-portal-token`

---

## 5. Verification record (this refactor)

| Gate | Command | Result |
|---|---|---|
| 1 | `pnpm install && pnpm typecheck` | ✅ 0 errors |
| 2 | SQL parse (pglast; `supabase db lint` needs Docker, unavailable) + `pnpm typecheck` + function bundles | ✅ 132 statements parse |
| 3 | `pnpm --filter @irontorque/core test` + typecheck | ✅ 12/12 → 19/19 with Phase 4 |
| 4 | `VITE_IS_NATIVE_ANDROID=true pnpm --filter @irontorque/field-mobile build` + grep `dist/` | ✅ zero `stripe.com`/`checkout.stripe`/`@stripe`; BillingPanel chunk eliminated (present in web build) |
| 5 | `pnpm --filter @irontorque/field-mobile build && npx cap sync android` + `./gradlew :app:tasks` | ✅ 6 plugins synced; Gradle config valid, dev/staging/prod tasks resolve |
| CI | `.github/workflows/ci-deploy.yml` installed (pnpm 12, Node 24, tests in `verify`) | pushed on PR; deploy jobs run on `main` when secrets are configured |
| AAB | `./gradlew :app:bundleProdRelease` (JDK 21, compileSdk 37/targetSdk 36) | ✅ unsigned 15 MB bundle built locally; `zipalign -v -c -P 16 4` verification successful. CI builds the signed bundle with injected keystore secrets |
| 6 | `pnpm typecheck && pnpm build:all` | ✅ (see below) |

Phase 6 gate output is appended to this file’s commit message; re-run
locally any time with:

```bash
pnpm typecheck && pnpm build:all && pnpm test
```
