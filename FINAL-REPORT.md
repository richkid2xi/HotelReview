# Revanta Backend — Final Report

Date: 27 December 2026. Scope: backend phases 1–8, the platform admin API, the live frontend wiring, and the NO-KEYS adapter setup. Nothing was deployed.

## 1. What is built

### Backend (`server/`)
- **Stack:** Node + Express 5 + TypeScript, Prisma 6 + Postgres, zod 4 validation, helmet security headers, strict CORS, structured JSON logger that strips query strings and bodies.
- **Schema:** `server/prisma/schema.prisma` plus two offline migrations.
  - `0001_init` — hotels, users, zones, spots, forms/versions, templates, reviews, answers, notes, notifications, subscription, invoice, audit log, RLS on every table with no public policies.
  - `0002_ops_admin_security` — `Job`, `RateLimit`, `Reminder`, `AnalyticsCache`, `PlatformAdmin`, `AdminAuditLog`, `LocalAuthUser`, suspension fields, manual payment method.
- **Auth and onboarding:** trial signup (hotel, owner, 30-day Growth trial, zones, spots, forms, templates in one transaction), sign-in, sign-out, temporary-password invite flow, forced password change on first sign-in, forgot password, deactivate/archive/reactivate, membership loader that rejects inactive members.
- **Core API:** workspace, reviews list/filter/export/actions (read, resolve, reopen, note), notifications, zones, spots (bulk create, rename, activate/deactivate, move, plan spot limit, public QR tokens), forms (draft, publish with immutable versions, reset, copy, templates), guest form by public token, guest submission with repeat-device guard, public status lookup by reference (status only), settings, team, audit log export.
- **Analytics and AI summary:** SQL aggregates, cached per hotel/period (`AnalyticsCache`, `CACHE_TTL_SECONDS`), AI summary via provider adapter or local deterministic summary, generated after the response through the `Job` table.
- **Billing:** checkout via Paystack adapter, fake checkout page in local mode, webhook with raw-body HMAC-SHA512 signature check, amount/currency check, duplicate reference idempotency, invoice and subscription extension, trial → active → past due → read-only rules.
- **Platform admin API (`/api/admin/*`):** separate `PlatformAdmin` table and role, MFA requirement, own audit log, property search/list/detail (contacts, plan, usage, trial/sub end, payment history), manual payment, extend, suspend, reactivate, reminder history and manual send (email, SMS, both, one or many), automatic reminders at 14/7/3/1 days and after expiry with unique dedupe keys. Never returns guest contacts, comments, answers or internal notes.
- **Adapters (`server/src/adapters/`):** auth (Supabase or local HMAC/scrypt fake), payment (Paystack or local fake), email (Resend or console outbox), SMS (Twilio or console outbox), AI (OpenAI-compatible or local summary). Fakes are off in production; blank keys in production give a disabled adapter that returns 503. Adding real keys switches the adapter with no code change.
- **Jobs and rate limits:** retryable `Job` queue with backoff, `runJobs`, post-response auto-run in development, cron endpoint `GET/POST /api/internal/run-jobs` (`x-job-token` or `?token=` vs `JOB_RUNNER_TOKEN`), Postgres-backed shared rate limits for general, auth, guest and lookup traffic.
- **Scripts:** `db:seed`, `db:local` (embedded Postgres on port 55433 with migrations applied), `admin:create`, `bench`, `db:deploy`, `lint`, `test`.

### Frontend
- `src/data/api.ts`: live API client (base `VITE_API_BASE_URL`, default `/api`).
- `src/LiveApp.tsx` and `src/features/auth/LiveAuth.tsx`: live sign-in, trial signup, forgot password, forced password change, workspace loaded from the API, optimistic updates with rollback for reviews, spots, zones, forms, templates, settings; read-only handling; guest form and status lookup call the public API.
- `src/App.tsx` renders `LiveApp` when `VITE_USE_MOCKS === "false"`. Otherwise the previous mock app (`src/MockApp.tsx`) renders, so the preview still works without a backend.
- Existing components (`Team`, `Settings`, `GuestForm`, `StatusLookup`, `Spots`, `Auth`) were extended with optional live props; mock behaviour is unchanged.

## 2. Checks and results

| Check | Command | Result |
| --- | --- | --- |
| Migrations + tests on fresh embedded Postgres | `cd server && pnpm run test` | **34 tests, 34 pass, 0 fail** |
| Server type check | `cd server && pnpm run typecheck` | Pass |
| Server build | `cd server && pnpm run build` | Pass (`server/dist`) |
| Server lint | `cd server && pnpm run lint` | Pass, 0 warnings, 0 errors |
| Frontend type check | `pnpm exec tsc --noEmit` | Pass |
| Frontend production build | `pnpm run build` | Pass (`dist/`) |
| Seed against local Postgres | `cd server && pnpm run db:seed` | Pass |
| Speed benchmark | `cd server && pnpm run bench` | Pass, see below |
| Root dependency audit | `pnpm audit` | 2 high (see risks) |
| Server dependency audit | `cd server && pnpm audit` | 2 high (same, see risks) |

Migrations were applied to fresh embedded Postgres on every test run (port 55432) and to the local dev database on port 55433 through `db:local`.

### Integration test coverage (11 integration tests + unit tests)
Trial signup; invite, forced password change and deactivation; role and zone matrix on the server; guest submission, reference lookup privacy, low-rating alerts, jobs and review actions; form versioning, old answers keeping wordings, spot+zone form merge, copy and templates; cross-hotel isolation; billing fake checkout, webhook signature/amount/duplicate, read-only and spot limit; admin MFA, property list, manual payments, suspend/reactivate, reminder dedupe, admin privacy and admin audit; analytics from the database with cached AI summary; shared rate limits across two app instances; settings and audit writes. Unit tests cover env validation, app health/404/CORS, auth middleware, permission helpers and the role matrix.

### Speed measurement (required: p95 < 300 ms)
Measured locally on 27 December 2026 against local Postgres (port 55433), 120 requests per route after 10 warm-up requests. Rate limits were raised for the benchmark run only (they are a separate abuse control). Background jobs were off so only the request path was timed; in production they run after the response.

| Route | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- |
| `GET /api/workspace` | 23.1 | 41.6 | 86.0 |
| `GET /api/reviews` | 11.8 | 14.2 | 18.5 |
| `GET /api/analytics` | 8.4 | 9.4 | 11.6 |
| `GET /api/settings` | 8.8 | 10.1 | 14.9 |
| `GET /api/status/:reference` | 5.9 | 6.4 | 7.0 |

All routes pass the 300 ms p95 target with a wide margin. This is a local database on the same machine; check again on staging with the hosted Supabase region next to the API.

### Dependency audit
- Upgraded `zod` from 3.25.76 to 4.6.7 (fixes GHSA memory-exhaustion advisory). Type check, build, lint and all 34 tests pass on zod 4.
- **Remaining: 2 high advisories** (root and server): `deepmerge-ts < 8.0.0` and `effect <= 3.22.0`, both pulled in only by `prisma` / `@prisma/config` (the Prisma CLI used for generate/migrate, not loaded by the running API). The latest Prisma 6.19.3 still pins these versions; the fix needs Prisma 7/8, which is a breaking upgrade. Not upgraded. Risk is limited to build/dev commands run by developers.

## 3. How to run locally right now (no keys)

1. Start local Postgres: `cd server && pnpm run db:local` (keep it running; prints `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/revanta_dev`).
2. Create `.env` at the repo root from `.env.example` and set:
   ```
   VITE_USE_MOCKS=false
   VITE_API_BASE_URL=http://localhost:3001
   DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55433/revanta_dev
   DIRECT_URL=postgresql://postgres:postgres@127.0.0.1:55433/revanta_dev
   CORS_ORIGIN=http://localhost:8443
   APP_URL=http://localhost:8443
   PUBLIC_API_URL=http://localhost:3001
   ```
3. Optional sample data: `cd server && pnpm run db:seed` (owner `ama@palmcourt.example`, but seeded users have no local password; use a trial signup in the app or `admin:create` for admin).
4. Start the API: `cd server && pnpm run dev` (listens on `127.0.0.1:3001`).
5. The Vite dev server is already running on port 8443. Restart it after editing `.env` so `VITE_USE_MOCKS=false` is picked up. Open the app and use "Start free trial". With no provider keys the local fake auth, payment, email and SMS run, and emails/SMS print to the API log.
6. Platform admin (local): `cd server && pnpm run admin:create -- --email admin@revanta.example --name "Revanta Admin" --password "LongPassword123!"`, then sign in through `POST /api/auth/sign-in` and call `/api/admin/*` with the returned token. There is no admin UI.

To keep the old mock preview instead, leave `VITE_USE_MOCKS=true`.

## 4. Secrets: what you need, where to get it, where it goes

Put values in `.env` at the repo root (the server reads the root `.env`, then `server/.env` overrides it). Vite reads only `VITE_*` values from the root `.env`. For deployment, add the same names in your host's environment settings (for example Vercel → Project → Settings → Environment Variables). Never commit `.env`; never put a server key in a `VITE_*` name.

| Key | Needed for | Where to get it | Local dev (no keys) | Production |
| --- | --- | --- | --- | --- |
| `VITE_USE_MOCKS` | Frontend mode | You choose | `false` to use the API; `true` for mock | `false` |
| `VITE_API_BASE_URL` | Frontend API address | Your API URL + `/api` | `http://localhost:3001` | `https://<your-api-domain>/api` |
| `APP_URL` | Links inside emails/SMS, QR links | Your web app URL | `http://localhost:8443` | `https://<your-app-domain>` |
| `PUBLIC_API_URL` | QR links / API base used by guests | Your API public URL | `http://localhost:3001` | `https://<your-api-domain>` |
| `CORS_ORIGIN` | Allowed browser origins | Your web app URL (comma separated if more) | `http://localhost:8443` | `https://<your-app-domain>` |
| `DATABASE_URL` | API database (pooled) | Supabase → Project Settings → Database → Connection string → **Transaction pooler** (port 6543, add `?pgbouncer=true`) | local Postgres URL from `db:local` | Supabase pooled URL |
| `DIRECT_URL` | Migrations (direct) | Same page → **Session pooler / direct** (port 5432 or 5432 session) | local Postgres URL | Supabase direct URL |
| `SUPABASE_URL` | Auth adapter (also required in production) | Supabase → Project Settings → API → Project URL | blank (local fake auth) | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Auth adapter | Same page → `anon` public key | blank | anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only: create users, invites, bans, email change | Same page → `service_role` key | blank | service role key (never in browser) |
| `PAYSTACK_SECRET_KEY` | Checkout init + webhook signature | Paystack Dashboard → Settings → API Keys & Webhooks → Secret key (`sk_test_...` for test, `sk_live_...` for live) | blank (fake checkout page) | secret key; add webhook URL `https://<your-api-domain>/api/webhooks/paystack` on the same page |
| `RESEND_API_KEY` | Transactional email | resend.com → API Keys | blank (emails printed to log / outbox) | API key; verify your sending domain |
| `EMAIL_FROM` | Sender address | Your verified Resend sender | placeholder is fine | `Revanta <noreply@yourdomain>` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | SMS reminders and alerts | Twilio Console → Account Info (SID, auth token) and a purchased/verified sender number | blank (SMS printed to log) | all three set |
| `AI_API_KEY` | AI summary | platform.openai.com → API keys, or any OpenAI-compatible provider | blank (local summary) | API key |
| `AI_BASE_URL`, `AI_MODEL` | AI provider endpoint and model | Provider docs | defaults work | set if not OpenAI |
| `LOCAL_AUTH_SECRET` | Signs local fake tokens (development only) | Any long random string | optional; a dev default exists | not used (Supabase Auth) |
| `JOB_RUNNER_TOKEN` | Protects `/api/internal/run-jobs` | Any long random string (for example `openssl rand -hex 32`) | optional | **required**; pass as `x-job-token` header from your cron |
| `CACHE_TTL_SECONDS` | Analytics/AI cache lifetime | You choose | default 300 | default 300 |
| `PORT`, `NODE_ENV`, `LOG_LEVEL` | Server basics | You choose | `3001`, `development`, `info` | `3001` (or host port), `production`, `info` |

Notes:
- **Production rules enforced by the server:** `NODE_ENV=production` requires `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and the job endpoint requires `JOB_RUNNER_TOKEN`. Blank Paystack/Resend/Twilio keys in production do not crash the server; those features return a clear "not configured" error instead of silently faking.
- **Supabase Auth:** the frontend signs in through the API (`POST /api/auth/sign-in`), which uses Supabase Auth with the service key. The `VITE_SUPABASE_*` variables from Phase 1 are not needed by the live client.
- After adding Supabase keys, enrol MFA for the platform admin account in Supabase Auth; admin calls fail with `MFA_REQUIRED` until the token has the second factor. Run `pnpm --dir server admin:create -- --email <admin-email>` to link the admin row to the Supabase user.

## 5. Deployment steps (not run)

1. **Supabase:** create a project (region close to your API), copy the pooled and direct Postgres URLs, Project URL, anon key and service role key. Auth: email provider on, set the site URL to your web app.
2. **Database:** set `DATABASE_URL` and `DIRECT_URL` locally to the Supabase values and run `cd server && pnpm run db:deploy` to apply both migrations. Do not use `db push` on production.
3. **API host:** deploy `server/` as a Node service (build `pnpm --dir server run build`, start `node dist/index.js`) or wrap the exported Express app (`server/src/app.ts`) as a serverless function at `/api/*`. Set all production environment variables from the table. Keep the service role key, Paystack secret, DB URLs and job token server-side only.
4. **Web app:** deploy the root Vite build (`pnpm run build`, output `dist/`) to Vercel or any static host with `VITE_USE_MOCKS=false` and `VITE_API_BASE_URL=https://<api-domain>/api`. Set `APP_URL`, `PUBLIC_API_URL`, `CORS_ORIGIN` to the real HTTPS URLs.
5. **Paystack:** on the Paystack dashboard add the webhook URL `https://<api-domain>/api/webhooks/paystack`, then test with a test-mode checkout. Confirm the plan prices in `server/src/lib/billing.ts` match your Paystack amounts (minor units, GHS).
6. **Jobs cron:** schedule a request every few minutes to `https://<api-domain>/api/internal/run-jobs?token=<JOB_RUNNER_TOKEN>` (or header `x-job-token`). This sends queued emails/SMS/AI summaries and run the 14/7/3/1-day and post-expiry reminders. The in-process runner only runs in development.
7. **Admin:** create a Supabase Auth user for the platform admin, enrol MFA, then run `pnpm --dir server admin:create -- --email <admin-email>`. Admin endpoints are API-only.
8. **Before real guest data:** enable Supabase backups/PITR, set up error monitoring and uptime checks, complete legal review of the privacy notice and data retention, and confirm the token-storage decision (see risks).

## 6. Risks and open points

- **Frontend live flow not viewed in a browser.** The live app type checks and builds. The API is covered by integration tests and the benchmark. I did not click through the live UI or run a browser smoke test. Check sign-in, trial signup, reviews, guest form, status lookup, team invite and billing in the browser.
- **Token storage:** the live client keeps the access token in `localStorage` (`revanta.session`), not only in memory, so a refresh keeps you signed in. Change this if your security policy requires memory-only tokens.
- **Session auth through the API:** the browser sends email/password to `/api/auth/sign-in`, which calls Supabase Auth server-side and returns the access token. Refresh tokens are not stored, so an expired token means signing in again.
- **Mock files remain** and remain the default when `VITE_USE_MOCKS` is not `false`. The role switcher still exists in mock mode only.
- **Logo upload** to Supabase Storage is not built; the logo is a data URL stored on the hotel row.
- **Prisma CLI advisories** (2 high, dev/build only) remain until a Prisma 7/8 upgrade.
- **Supabase RLS:** RLS is enabled with no public policies. The API connects as the table owner via Prisma, which bypasses RLS, so hotel isolation depends on server-side scoping and composite foreign keys, not RLS policies. Keep the anon key out of direct table access.
- **Embedded local Postgres scripts** (`db:local`, test runner) are for development on this machine and are not part of production.
- **Not built:** backups/migration runbook beyond `db:deploy`, staging/prod separation, monitoring/uptime, legal/privacy documents.

## 7. Manual test checklist

1. `cd server && pnpm run db:local`, set `.env` (section 3), restart Vite, `cd server && pnpm run dev`.
2. Open the app: start a 30-day trial with a new email. Check the dashboard loads with created zones and spots.
3. Spots & QR: create a spot, open its guest link in a new tab, submit a 2-star review with a comment and contact. Check the guest gets a reference code.
4. Check the review appears in Reviews, an alert appears in the bell for the owner, and the email is printed in the API log (local mode).
5. Mark read, resolve with a note, reopen, add an internal note. Confirm each shows immediately and the state stays after refresh.
6. Status lookup: open `#/status/<reference>` without signing in. Only status, rating, zone, times and the resolution note show; no contact, comment or internal note.
7. Questions: edit a zone form, publish version 2. Confirm old reviews keep the old question wording. Copy to a spot, reset a form, save and delete a template.
8. Team: add a Manager for one zone and a Staff member. Sign in as each with the temporary password, change it, and confirm zone and role limits (Staff cannot open Team or Settings hotel fields; Manager sees only assigned zones).
9. Settings: change hotel details and notification preferences as Owner. Confirm a non-owner cannot change hotel fields.
10. Billing (Owner): start checkout with the fake checkout page, complete it, confirm the subscription becomes active and the invoice is listed. In test mode with Paystack keys, repeat with a real test transaction and confirm the webhook extends access only once.
11. Read-only: as admin, suspend the property (or mark it past due) and confirm staff writes are blocked while guest submission still works. Reactivate.
12. Admin API: sign in as the local admin, list properties, record a manual payment, extend, send a manual reminder, and check `/api/admin/reminders` shows it once. Confirm admin responses contain no guest contact, comment or note text.
13. Rate limits: repeat guest submissions from the same device and confirm the repeat guard; call status lookup past the limit and confirm 429.
14. Cross-hotel: sign in as two trial hotels in two browser profiles and confirm neither token can read or edit the other's spots, reviews, team or settings.
15. Production dry run (staging): set real keys in the host, run migrations with `db:deploy`, complete one Paystack test payment, trigger `/api/internal/run-jobs` with the token, and confirm email/SMS delivery and logs without guest PII.
