# Revanta Backend Plan

This plan matches `LOGIC.md` and the current UI. The preview still runs on local mock services. This document describes the live service that replaces them.

## 1. Stack

| Layer | Choice |
| --- | --- |
| Frontend | React + Vite on Vercel (static build). |
| API | Node 22 + Express 5 + TypeScript. Deployed as a Vercel Function (or the same Express app on any Node host). |
| Database | Supabase Postgres with Prisma ORM. Pooled `DATABASE_URL` for the app, `DIRECT_URL` for migrations. |
| Auth | Supabase Auth (email + password). The API verifies the Supabase access token and maps `authUserId` to a Revanta hotel membership. |
| Payments | Paystack checkout (card and Mobile Money) with server-side verification and signed webhooks. |
| Email | Transactional email for low rating alerts, invites and password resets (provider chosen at Phase 7; abstracted behind one mailer module). |
| Hosting / env | Vercel project for the app and API, Supabase project for database and Auth, Paystack account for billing. |

## 2. Assumptions

These choices were made while the owner was away. Change them before Phase 2 only if a different direction is chosen.

1. **Plan file name:** the existing plan file is `BACKEND_PLAN.md`. It is rewritten in place.
2. **One API host:** the Express app is exported from `server/src/app.ts` and mounted on Vercel as a function at `/api/*`. The same app can run as a normal Node process on any host.
3. **Auth transport:** the frontend sends `Authorization: Bearer <supabase-access-token>`. No server sessions or cookies are stored by the API.
4. **Database access:** the API connects with a Postgres role that can read and write the tables. Row Level Security is enabled on every table with **no public policies**, so the Supabase anon and authenticated keys cannot read or write hotel data directly. The API applies hotel scoping in code (and the schema enforces same-hotel foreign keys).
5. **Membership:** one Supabase identity can belong to more than one hotel in theory, but the API selects the active membership from the `x-hotel-id` header plus the `User` table. If a user has one active membership, the header is optional.
6. **Invited members:** the owner creates the member with a temporary password. Phase 2 creates the Supabase user with the Admin API (service role key, server only), stores `status = INVITED` and `firstLogin = true`. First sign-in requires a password change before the API returns full workspace data.
7. **Questions are versioned documents:** a `Form` stores the current draft as JSONB (`Question[]`). Published versions live in `FormVersion.questions` as immutable JSONB snapshots. Reviews also store the prompt and answer text, so old reviews keep their wording. A separate `Question` table is not used, because questions live inside a published version. Built-in templates are static code in the API and the web app; custom templates are rows in `Template`.
8. **Form scopes:** scope is `HOTEL`, `ZONE`, or `SPOT`. The key is `hotel`, `zone:<zoneId>`, or `spot:<spotId>`. A spot shows the published zone questions (or hotel default) followed by its own published spot questions.
9. **Reference codes:** format `RV-XXXX-XXXX` using a 32-character alphabet without similar characters (40 random bits). The code is unique across all reviews (`Review.reference @unique`) so public status lookup needs no hotel id.
10. **Public status lookup:** `GET /api/status/:reference` returns only reference, status, rating, zone, sent/read/resolved times, and the optional public resolution note. Internal notes, comments and contact details are never returned.
11. **Free-form answers:** `Answer.value` stores the answer as text (for example `4 / 5`, `Yes`, or a comma list for multiple choice). The review `rating` column is the overall 1–5 score.
12. **Low rating alert:** created when `rating <= 3` and the hotel preference `lowAlerts` is true. One row per active member whose zones include the review zone and whose role allows `reviews`.
13. **Billing:** trial starts at signup with `plan = GROWTH` for 30 days and no Paystack record. Checkout uses Paystack transaction initialize; the access extension happens only from a verified webhook. Prices remain the preview values (Starter/Growth/Pro: GHS 250/550/1,200 per month, yearly = 10× monthly; spot limits 15/50/150).
14. **Read-only:** blocks review actions, spots, zones, forms, templates, team and settings writes. Guest submission and billing stay open.
15. **Phase 1 scope:** schema, offline migration, seed, Express foundation and middleware. It does not implement business endpoints yet. Health check must answer without a database and report `database: "not connected"`.

16. **Live mode switch:** `VITE_USE_MOCKS=false` renders the live app (`src/LiveApp.tsx`); the mock preview stays as `src/MockApp.tsx` and remains the default so the preview works without a backend. Mock files were not deleted.
17. **Session token storage:** the live client keeps the access token in browser `localStorage` under `revanta.session` so a page refresh keeps the session. Plans item 4.2 said memory only; change this before launch if stricter token handling is required.
18. **Logo:** the logo stays a data URL in `Hotel.logoUrl`. Supabase Storage upload was not built.
19. **Not done / manual before launch:** creating the Supabase project, backups, staging/prod separation, monitoring and uptime checks, and legal review of the privacy notice. See `FINAL-REPORT.md`.
20. **Job runner:** instead of a separate `run-jobs.ts` script, the runner is the endpoint `GET/POST /api/internal/run-jobs` (header `x-job-token` or `?token=`, checked against `JOB_RUNNER_TOKEN`) and `POST /api/admin/jobs/run` for admins. In development the app also runs jobs 30 ms after each response. Call the internal endpoint from a cron job in production.
21. **Adapter modes:** Supabase Auth is `provider` only when `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are all set. Paystack, Resend and Twilio turn `provider` when their keys are set. In production a blank provider key gives a `disabled` adapter (503), never a fake. The AI summary uses the provider when `AI_API_KEY` is set and a local deterministic summary otherwise (also in production, it is not a fake).
22. **Data access:** `DATABASE_URL` connects as the Postgres owner role through Prisma. RLS has no public policies, so the Supabase anon/authenticated keys cannot read data directly; all hotel scoping is enforced in the API and by composite same-hotel foreign keys.

## 3. Models (Prisma / Postgres)

Every hotel-owned model has `hotelId`. Same-hotel relations use composite foreign keys `(hotelId, id)` so a row can never point at another hotel's data.

| Model | Key fields | Notes |
| --- | --- | --- |
| `Hotel` | id, name, city, address, contactEmail, phone, logoUrl, timezone, createdAt | Root tenant row. |
| `User` | id, hotelId, authUserId (unique with hotelId), name, email, phone, role, status, firstLogin, restoreStatus, agreementVersion, agreementAcceptedAt, createdAt | `role`: OWNER, MANAGER, STAFF. `status`: INVITED, ACTIVE, DEACTIVATED, ARCHIVED. No passwords stored. |
| `UserZone` | hotelId, userId, zoneId | Which zones a manager or staff member covers. Owner covers all zones. |
| `Zone` | id, hotelId, name, position, createdAt | Unique name per hotel. |
| `Spot` | id, hotelId, zoneId, name, publicToken (unique), active, scans, createdAt | `publicToken` is a random URL token for the QR link. |
| `Template` | id, hotelId, name, questions (Json), createdBy, createdAt | Hotel-saved templates. Built-in templates are code. |
| `Form` | id, hotelId, scope, scopeKey, zoneId?, spotId?, draftQuestions (Json), updatedBy, updatedAt | `@@unique([hotelId, scopeKey])`; scopeKey `hotel`, `zone:<id>`, `spot:<id>`. |
| `FormVersion` | id, hotelId, formId, version, questions (Json), publishedBy, publishedAt | `@@unique([hotelId, formId, version])`. Immutable after insert. |
| `Review` | id, hotelId, spotId, zoneId, reference (unique), guestName, contact, rating, comment, status, readAt, resolvedAt, resolutionNote, createdAt | `status`: NEW, READ, RESOLVED. `rating` 1–5. Indexes: hotelId+createdAt, hotelId+status, hotelId+zoneId, hotelId+spotId, hotelId+rating, spotId. |
| `Answer` | id, hotelId, reviewId, prompt, value, position | Snapshot of question wording and the guest's answer. |
| `ReviewNote` | id, hotelId, reviewId, authorId, body, createdAt | Internal notes. Never returned to guests. |
| `Notification` | id, hotelId, userId, kind, title, body, reviewId?, emailSentAt, readAt, createdAt | `kind`: LOW_RATING. |
| `Subscription` | id, hotelId (unique), plan, cycle, status, trialEndsAt, paidUntil, lockedAt, paystackCustomerCode, paystackEmailToken, updatedAt | One row per hotel. |
| `Invoice` | id, hotelId, subscriptionId, number, amountMinor, currency, status, paystackReference (unique), paidAt, createdAt | Created only from a verified Paystack event. |
| `AuditLog` | id, hotelId, actorId?, action, target, details, before, after, createdAt | Append-only in the API. |

## 4. Endpoints and permissions

Base path `/api`. All routes except `/health`, `/status/:reference`, `/guest/*`, and `/webhooks/paystack` need a valid Supabase token and an active membership.

| Method | Path | Purpose | Who |
| --- | --- | --- | --- |
| GET | `/health` | Liveness, env mode, database connectivity (`connected` or `not connected`). No auth. | Public |
| POST | `/auth/trial` | Create hotel + owner + default subscription (30-day trial Growth) and seed default zones/forms. | Public (rate limited) |
| POST | `/auth/sign-in` | Optional server-side email/password check; normally the app signs in with Supabase directly. | Public (rate limited) |
| GET | `/workspace` | Current member, hotel, zones, subscription stage, read-only flag. | Any active member |
| GET | `/reviews` | List reviews in the member's zones. Filters: `status`, `zoneId`, `spotId`, `rating`, `from`, `to`, `q` (matches reference code, comment, answers), page. | `reviews` |
| PATCH | `/reviews/:id` | Mark Read, Resolve (optional note), reopen, add internal note. Body `{ action: "read" \| "resolve" \| "reopen" \| "note", note? }`. | `reviews` (zone scoped) |
| GET | `/spots` | List spots in the member's zones. | `reviews` (own zones) |
| POST | `/spots` | Create one or many spots (room ranges are expanded by the client). Enforces plan spot limit. | `spots` |
| PATCH | `/spots/:id` | Rename, activate or deactivate, move to another zone. | `spots` |
| GET | `/zones` | List zones. | Any member |
| POST | `/zones` | Create a zone. | `questions` (owner/manager) |
| PATCH | `/zones/:id` | Rename a zone. | `questions` |
| GET | `/forms` | All forms and published versions for zones/spots visible to the member. | `questions` |
| PUT | `/forms/:scopeKey` | Save draft questions for `hotel`, a zone, or a spot. | `questions` |
| POST | `/forms/:scopeKey/publish` | Publish a new version (validates questions, max 6 suggested warning). | `questions` |
| DELETE | `/forms/:scopeKey` | Reset a zone form to hotel default, or remove a spot's own questions. | `questions` |
| POST | `/forms/:scopeKey/copy` | Copy published questions to selected spot ids. | `questions` |
| GET | `/templates` | Built-in and hotel templates. | `questions` |
| POST | `/templates` | Save or replace a custom template. | `questions` |
| DELETE | `/templates/:id` | Delete a custom template (never built-ins). | `questions` |
| GET | `/analytics` | Ratings, volume, scans, resolution time, locations, insights, AI summary for a period and zone. | `analytics` |
| GET | `/team` | Members visible to the caller. | `team` |
| POST | `/team` | Add a member (Supabase invite with temporary password, status INVITED). | `team` |
| PATCH | `/team/:id` | Edit name/role/zones or deactivate/archive/reactivate. Never delete. | `team` |
| GET | `/settings` | Hotel details and notification preferences. | Owner, or member for own account fields |
| PATCH | `/settings` | Save hotel details/preferences (owner), or own name/email/agreement. | Owner (hotel) / any member (own account) |
| GET | `/billing` | Subscription, plan, usage, invoices. | Owner |
| POST | `/billing/checkout` | Create a Paystack transaction for a plan/cycle. | Owner |
| GET | `/audit` | Paginated audit log with filters. | Owner |
| GET | `/status/:reference` | Public review status lookup. No login. | Public (rate limited) |
| GET | `/guest/:publicToken` | Guest form for an active spot: hotel, spot, published questions (zone + spot). Records a scan. | Public (rate limited) |
| POST | `/guest/:publicToken/reviews` | Submit a review. Returns `{ reference, status }`. Creates low rating alerts. | Public (rate limited) |
| POST | `/webhooks/paystack` | Verify `x-paystack-signature`, process `charge.success` once, extend `paidUntil`, write invoice and audit. | Paystack signature |

### Permission matrix

| Action | Owner | Manager | Staff |
| --- | --- | --- | --- |
| View and act on reviews | All zones | Assigned zones | Assigned zones |
| Internal notes | Yes | Yes | Yes (assigned zones) |
| Spots and zones | Yes | Yes (assigned zones) | No |
| Questions and templates | Yes | Yes (assigned zones) | No |
| Analytics (AI summary) | Yes | Yes (assigned zones) | No |
| Team | Yes | Yes (assigned zones) | No |
| Settings (hotel) | Yes | No | No |
| Billing / Paystack | Yes | No | No |
| Audit log | Yes | No | No |

Rules: roles decide permissions (there are no toggles). Billing belongs to Owner only. A manager cannot change an owner or grant zones they do not cover. Read-only billing status blocks operational writes.

## 5. Phases

### Phase 1 — Database schema and core backend setup

- [x] Prisma schema with all models, enums, relations, indexes and hotel scoping (`server/prisma/schema.prisma`).
- [x] Offline migration SQL with RLS enabled on every table and no public policies (`server/prisma/migrations/0001_init/migration.sql`).
- [x] Seed script for one sample hotel (Palm Court Hotel), owner/manager/staff, zones, spots, templates, forms, reviews, notes, alerts, subscription and audit entries.
- [x] Express app setup: env validation, Prisma client singleton, structured logging, error handler, 404, CORS, security headers, rate limiting, `/health`, auth middleware (Supabase token verification) and role/zone/hotel middleware.
- [x] Pooled `DATABASE_URL` for the app and `DIRECT_URL` for migrations.
- [x] `.env.example` with blank or placeholder values only; `.env` ignored by git.
- [x] Type check, build and tests run. Health check works without a database and reports `database: "not connected"`.

**Acceptance tests**
- `prisma validate` passes and the migration SQL contains `ENABLE ROW LEVEL SECURITY` for every table and no `CREATE POLICY`.
- `pnpm --dir server test` passes, including: health check without a database, health payload shape, 404 error envelope, CORS origin allowance, auth middleware rejects missing/invalid tokens, role middleware hides manager-only routes from staff and billing from non-owners, env validation rejects missing secrets.
- `pnpm --dir server build` produces `server/dist`.

### Phase 2 — Auth, membership and trial

- [ ] Supabase Auth project, admin key only on the server.
- [x] Replace the placeholder token verifier with `supabase.auth.getUser(token)` (or JWKS verification) and load `User` + `Hotel`.
- [x] `POST /auth/trial` in one transaction: hotel, owner, UserZone (none), default zones, hotel form, subscription trial 30 days, audit entry; create Supabase user.
- [x] Change-password gate for `firstLogin` members; `PATCH /team/:id` invite flow with temporary password.
- [x] Deactivate/archive: Supabase ban or session revoke; API rejects non-active status.

**Acceptance tests:** trial creates hotel + owner + trial; invited member must change password before workspace access; deactivated member gets 403; two hotels cannot read each other's rows (cross-tenant test); staff/manager/owner role matrix passes for each route.

### Phase 3 — Core API (spots, zones, questions, guest reviews, review actions)

- [x] Workspace, zones, spots, forms, templates endpoints with validation and permissions.
- [x] Spot creation enforces plan limit and expands room ranges on the client; server checks duplicates per zone.
- [x] Guest endpoints: resolve active spot by token, compose zone + spot published questions, record scan, submit review, generate unique reference code, create low rating alerts.
- [x] Public status lookup and staff reference search.
- [x] Review actions: mark read, resolve with optional note, reopen, internal note; audit before/after.
- [x] Read-only guard on operational writes.

**Acceptance tests:** guest submits 2-star review and gets unique code; status lookup shows New, then Read after staff action, then Resolved with note; internal notes never appear in public lookup; repeated submission for the same spot/device is rate limited; old review answers keep the original question wording after publishing version 2; spot form returns zone questions plus spot questions; staff outside zone gets 403.

### Phase 4 — Frontend wiring

- [x] Replace `src/data/mock/*` usage with the HTTP client; `VITE_USE_MOCKS=false`.
- [x] Map Supabase sign-in and trial to the API; store access tokens in memory.
- [ ] Upload hotel logo to Supabase Storage (or keep data URL in phase 4 if small).
- [ ] Remove mock files once every flow uses the API.

**Acceptance tests:** all existing screens work against a seeded local API; no console errors; read-only workspace disables writes; role switcher is removed or hidden behind a development flag.

### Phase 5 — Analytics and AI summary

- [x] SQL aggregations for ratings, volume, scans, scan-to-review rate, resolution time, zone/spot table, recurring complaints and praise.
- [x] AI summary: server-side summariser generated from period aggregates (model or deterministic template fallback), cached per hotel/period.

**Acceptance tests:** analytics numbers match a known seeded dataset; AI summary is labelled and never invents counts; zone filter and period comparisons match the preview logic.

### Phase 6 — Billing with Paystack

- [x] `POST /billing/checkout` initialises a Paystack transaction with hotel metadata and returns the authorization URL.
- [x] Webhook verifies signature with the raw body, handles `charge.success` once (unique reference), updates invoice and subscription `paidUntil`, writes audit.
- [x] Entitlement rules: trial 30 days > active > past due 7 days > read-only; spot limit only blocks new spots; guests can still submit.
- [x] Daily job to mark past-due/locked state and send reminders.

**Acceptance tests:** test webhook with valid signature extends access once; duplicate webhook is a no-op; invalid signature is rejected; tampered client request cannot extend access; read-only allows guest submit and blocks other writes; spot limit blocks new spots.

### Phase 7 — Notifications and email

- [x] Email provider integration for low rating alerts, invites, password resets, daily helper summary.
- [x] Preferences respected (`lowAlerts`, daily summary).
- [x] Retry and failure handling; `emailSentAt` recorded.

**Acceptance tests:** low rating creates in-app alert and sends email when enabled; disabled preference skips email; failure does not block review creation.

### Phase 8 — Security, testing, launch

- [x] Automated API tests for permissions, cross-hotel isolation, rate limits, guest submission, status privacy, read-only.
- [ ] Backups, migration runbook, staging and production env separation.
- [ ] Privacy notice and data retention decisions; legal review before real guest data.
- [ ] Monitoring, logging without guest PII, uptime checks.

**Acceptance tests:** end-to-end smoke test on staging with real QR link; pen-test checklist (IDOR, token leakage, webhook forgery); restore from backup tested; account deletion/retention procedure documented.

## 6. Admin scope, adapters and remaining requirements

### 6.1 Platform admin API (no admin UI)
- A separate `PlatformAdmin` table and `ADMIN` role. Admins sign in with Supabase Auth and must have a verified second factor. The API verifies the MFA claim from the token verifier. A hotel `User` row can never pass admin auth, and hotel users can never be invited as platform admins.
- Admin routes live under `/api/admin/*` and use a separate `AdminAuditLog` table (who, what, when, target hotel, details, before/after).
- Endpoints:
  - `GET /api/admin/properties` — search and list properties with owner contact, hotel contact, plan, subscription status, spot count, member count, 30-day review count, trial end, subscription end and last payment date. No guest contacts, comments, review text or internal notes.
  - `GET /api/admin/properties/:hotelId` — one property with contacts, usage counts, subscription and payment history (invoices only). Never returns reviews, answers, notes or guest data.
  - `POST /api/admin/properties/:hotelId/payments` — record a manual payment (amount, method, reference, period in days/months/years, note). Extends the subscription period and writes an invoice with `method = MANUAL`.
  - `POST /api/admin/properties/:hotelId/extend` — extend access by a number of days without a payment.
  - `POST /api/admin/properties/:hotelId/suspend` — suspend a property (read-only lock, `suspendedAt`).
  - `POST /api/admin/properties/:hotelId/reactivate` — clear suspension and restore the billing stage.
  - `GET /api/admin/reminders` — reminder history with hotel, channel, kind, day offset, status and dedupe key.
  - `POST /api/admin/reminders` — manual send to one hotel or many hotel ids, channels `EMAIL`, `SMS` or both. Each send is logged in `Reminder` and deduplicated per request key.
  - `POST /api/admin/jobs/run` — run due background jobs now (also used by tests and the scheduled runner).
- Automatic reminders run from the scheduled runner at 14, 7, 3 and 1 days before the subscription or trial expiry, and once after expiry. A unique `dedupeKey` (`<hotelId>:<periodEndIso>:<stage>`) on `Reminder` stops duplicates when the runner runs more than once.
- Reminder delivery uses the Email and SMS adapters. Delivery and errors are logged; a failure is retried through the job table and never blocks the request.
- Owners still pay through Paystack checkout. There is no automatic Mobile Money debit. Manual payments and extensions are recorded by admins only.
- Admin endpoints never return guest contact details, review comments, answer text or internal notes. Tests check this.

### 6.2 No-keys mode and adapters
- All env values in `.env.example` stay blank or placeholder.
- Supabase Auth, Paystack, email, SMS and AI sit behind adapter interfaces in `server/src/adapters/`.
- Local fakes are used only when `NODE_ENV !== 'production'` and the provider key is blank. Fakes create local users, sign local tokens (HMAC, server secret), record outbox rows instead of sending, and produce a local Paystack checkout URL. No code change is needed when real keys are added: the adapter switches on the key.
- In production a blank provider key selects a disabled adapter: adapter calls fail with a clear `503` or a retried job error; the fake is never used.
- Fake auth endpoint `POST /api/auth/fake/sign-up` exists only outside production and creates a local user for local testing. Admin fake sign-in uses the same path with `role: "admin"` and an MFA flag. In production only Supabase Auth tokens are accepted.
- Admin access in local mode requires a `PlatformAdmin` row. The seed script and an admin bootstrap script (`server/src/scripts/create-admin.ts`) create one. Local fake admin tokens carry `mfa: true` only for that account.

### 6.3 Background jobs and shared rate limits
- A `Job` table (`kind`, `payload`, `status`, `attempts`, `maxAttempts`, `runAt`, `lockedAt`, `lastError`) is the retryable queue. Low-rating emails, invite emails, reminders, daily summaries and AI summaries are enqueued in the same transaction as the request and run after the response.
- A scheduled runner (`server/src/scripts/run-jobs.ts`, an optional in-process interval in development, and `POST /api/admin/jobs/run`) claims due jobs with `FOR UPDATE SKIP LOCKED`, retries with backoff, and records the last error.
- Rate limits use a Postgres-backed shared store (`RateLimit` table) through `express-rate-limit`'s store interface. Memory fallback is used only when no database is configured (health check). Tests check limits across two app instances sharing the same store.
- Guest repeat guard: one review per spot per device every 6 hours. The client sends a random `x-device-id` header (hashed before storage) with the IP as fallback. The guard is checked in the database.

### 6.4 Security requirements (all phases)
- Every query is filtered by `hotelId` from the authenticated membership, never from a request body or path. Role and zone checks happen on the server. A member cannot change their own role or zones, and no hotel user can obtain the admin role.
- RLS stays on for every table with no public policies. Service role and database keys stay server-side. Supabase browser access is limited to Auth.
- All input is validated with zod (body, query, params). Limits on body size and string lengths.
- Strict CORS (configured origins only). Helmet security headers. No auth cookies, so CSRF tokens are not needed; if cookies are added, SameSite=Strict plus double-submit CSRF is required.
- Long random reference codes (`RV-XXXX-XXXX`, 32-char alphabet). Public lookup returns status and public resolution note only.
- Paystack webhook: raw body, HMAC-SHA512 signature check with timing-safe compare, amount and currency check against the expected plan price, idempotency by unique reference inside a transaction.
- Passwords and tokens are never logged or stored by the API (passwords only pass through to Supabase/local fake hasher). Logs strip query strings and bodies. Local fake auth stores scrypt hashes for local dev only.
- Tokens expire: Supabase access tokens are short lived; local fake tokens carry an expiry and HMAC signature. Sessions are encrypted in transit (HTTPS in production).
- Tests: one hotel cannot read or change another hotel's rows on every resource; Owner/Manager/Staff/Admin role limits; cross-zone limits; guest lookup privacy; webhook forgery; duplicate webhook; rate limits.

### 6.5 Speed requirements
- Target p95 under 300 ms for normal API requests on local Postgres; measured with a benchmark script and reported in `FINAL-REPORT.md`.
- Indexes for all hot filters, cursor/page pagination with page size caps, no N+1 queries (batch lookups and `include`/`_count`), Prisma in the API region as Supabase, pooled URL for the app.
- Email, SMS and AI run after the response through the `Job` table. Analytics results are cached (in-memory short TTL plus `AnalyticsCache` Postgres table when no shared cache is configured; `CACHE_TTL_SECONDS`).
- Frontend uses optimistic updates with rollback for marking read, resolving, editing and publishing. Not for payments, sign-in or role changes.

## 7. Environment variables

| Name | Used by | Notes |
| --- | --- | --- |
| `DATABASE_URL` | API | Supabase pooled URL (transaction mode). |
| `DIRECT_URL` | Prisma migrations | Supabase direct URL (session mode). |
| `SUPABASE_URL` | API | Project URL. |
| `SUPABASE_ANON_KEY` | API | Public anon key (token verification). |
| `SUPABASE_SERVICE_ROLE_KEY` | API (server only) | Admin actions: invites, bans. Never in the browser. |
| `PAYSTACK_SECRET_KEY` | API (server only) | Checkout init and webhook verification. |
| `CORS_ORIGIN` | API | Frontend origin, comma separated if needed. |
| `PORT` | API | Local port, default 3001. |
| `NODE_ENV` | API | `development` / `test` / `production`. |
| `LOG_LEVEL` | API | `debug`, `info`, `warn`, `error`. |
| `VITE_API_BASE_URL` | Frontend | Default `/api`. |
| `VITE_SUPABASE_URL` | Frontend | Project URL. |
| `VITE_SUPABASE_ANON_KEY` | Frontend | Public anon key only. |
| `VITE_USE_MOCKS` | Frontend | `true` for preview, `false` for live API. |

Never put service role keys or database URLs in `VITE_*` variables.
