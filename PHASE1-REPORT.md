# Phase 1 report — Database schema and core backend setup

Date: 2026-12-27. Phase 1 is complete. Phase 2 was not started.

## What was built

### Database schema (`server/prisma/schema.prisma`)
- 15 models: `Hotel`, `User`, `UserZone`, `Zone`, `Spot`, `Template`, `Form`, `FormVersion`, `Review`, `Answer`, `ReviewNote`, `Notification`, `Subscription`, `Invoice`, `AuditLog`.
- 8 enums: `Role`, `MemberStatus`, `FormScope`, `ReviewStatus`, `NotificationKind`, `Plan`, `BillingCycle`, `SubscriptionStatus`.
- Every hotel-owned table has `hotelId`. Child records use composite foreign keys `(hotelId, id)` so a row can only point to data from the same hotel.
- Indexes cover hotel lookups, zone/spot filters, review status and date, reference code, notifications and audit history.
- Reviews store a globally unique `reference` code. Answers are stored as `{ prompt, value }` snapshots, so old reviews keep the wording they were answered with after a form is republished. Internal notes live in `ReviewNote`.

### Migration (`server/prisma/migrations/0001_init/migration.sql`)
- Generated offline with `prisma migrate diff --from-empty` (no database connection).
- Content: 15 `CREATE TABLE`, 8 `CREATE TYPE`, 21 `CREATE INDEX`, 31 constraints.
- Row Level Security is enabled on all 15 tables. There are **no** `CREATE POLICY` statements and no public policies. The API connects as the table owner and enforces hotel scoping in code (Phase 2 adds the strict tenant guards).

### Seed script (`server/src/scripts/seed.ts`)
- Idempotent: removes the fixed sample hotel id and its children, then recreates it.
- One sample hotel: Palm Court Hotel (Accra). Owner Ama Mensah, Manager Kofi Addo (all zones), Staff Esi Arthur (Lobby and Spa).
- 6 zones, 6 spots, hotel/zone forms with published version 1, one custom template, 12 reviews (New / Read / Resolved, including low ratings), answers, one internal note, low-rating notifications for Owner and Manager, a 30-day trial subscription, one sample paid invoice and audit entries.
- It does not create Supabase Auth users. `authUserId` stays null until Phase 2 links them.

### API server (`server/`)
- Express 5 + TypeScript (ESM, `NodeNext`), build to `server/dist`.
- `src/config/env.ts`: zod validation. Blank optional values are treated as unset. `NODE_ENV=production` requires `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_ANON_KEY`. `CORS_ORIGIN` accepts a comma-separated list of http(s) origins. Loads `server/.env`, then the repo root `.env`.
- `src/lib/prisma.ts`: shared Prisma client factory. Returns `null` when no `DATABASE_URL` is set, so health checks work without a database. `checkDatabase()` pings `SELECT 1` with a 1.5 s timeout and never throws.
- `src/lib/logger.ts`: structured JSON logger with levels. No query strings or bodies are logged.
- `src/lib/errors.ts` + `src/middleware/errors.ts`: `AppError` and one error envelope `{ "error": { "code", "message" } }`. Handles zod errors, bad JSON, 404 and unknown errors (500).
- `src/middleware/requestLogger.ts`: adds `x-request-id` and logs method, path, status and duration.
- `src/middleware/rateLimit.ts`: general API limiter plus auth, guest and lookup limiters prepared for later phases. 429 uses the same error envelope.
- `src/middleware/auth.ts`: `createRequireAuth`. Reads `Authorization: Bearer <token>`, verifies it with Supabase Auth (`auth.getUser` by default, injectable in tests), loads the active `User` membership (and zone ids) and puts `req.member` on the request. Optional `x-hotel-id` header selects the hotel for users in more than one hotel. Missing or invalid token: 401. Valid token without active membership, or wrong hotel: 403. Invalid hotel header: 400.
- `src/middleware/permissions.ts`: role matrix (Owner: reviews, spots, questions, analytics, team, billing, settings, audit; Manager: reviews, spots, questions, analytics, team; Staff: reviews). Billing, settings and audit are owner only. `requirePermission`, `requireRole`, `requireZoneScope` and `canAccessZone` (Owner covers all zones; others only assigned zones).
- `src/routes/health.ts`: `GET /health` and `GET /api/health` always return 200 with `status: "ok"` and `database: "connected" | "not connected"`.
- `src/routes/index.ts`: `GET /api` (service info) and `GET /api/me` (requires auth, returns the member).
- `src/app.ts`: `createApp(deps)` with helmet, CORS from `CORS_ORIGIN`, JSON body limit 1 MB, request logging, health routes, general limiter, API router, 404 and error handler. `deps` allows injecting env, token verifier, member loader and Prisma client for tests.
- `src/index.ts`: listens on `127.0.0.1:$PORT`, logs startup, closes the server and Prisma client on SIGINT/SIGTERM.

### Env files
- `.env.example` (repo root) was replaced: all values are blank or safe local placeholders. It lists frontend `VITE_*`, server settings, Supabase, Postgres and Paystack keys.
- `server/.env.example` lists the API-only values for an optional `server/.env` override.
- `.gitignore` already ignores `.env*` and keeps `!.env.example`, so `.env` and `server/.env` are not tracked.
- `server/pnpm-workspace.yaml` was created by `pnpm approve-builds --all` and allows install scripts for `@prisma/client`, `@prisma/engines`, `esbuild` and `prisma`. This is required because pnpm 12 blocks dependency build scripts by default.

### Plan correction
- `BACKEND_PLAN.md` was updated: schema and migration paths are now `server/prisma/...`, and the permission table now shows Manager `team` access, which matches `LOGIC.md` and the frontend permission map.

## What was verified (real runs)

All commands ran in Git Bash on Windows, Node v26.13.1, pnpm 12.23.0.

| Check | Command | Result |
| --- | --- | --- |
| Install | `pnpm --dir server install` | Exit 0. Build scripts were approved first with `pnpm --dir server approve-builds --all`; without that the install failed with `ERR_PNPM_IGNORED_BUILDS`. |
| Prisma client generation | `pnpm --dir server run schema:generate` | Exit 0. Client generated from `server/prisma/schema.prisma`. |
| Schema validation | `DATABASE_URL='postgresql://user:pass@localhost:5432/revanta' DIRECT_URL='postgresql://user:pass@localhost:5432/revanta' pnpm --dir server run schema:validate` | Exit 0: "The schema at prisma\\schema.prisma is valid". Dummy URLs are needed only because the schema references env vars. |
| Migration SQL | `prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script` (offline) then RLS block appended | Exit 0. 15 tables, 8 enums, 21 indexes, 31 constraints, 15 `ENABLE ROW LEVEL SECURITY`, 0 `CREATE POLICY`. |
| Type check | `pnpm --dir server run typecheck` | Exit 0, no errors. |
| Build | `pnpm --dir server run build` | Exit 0, emits `server/dist` (`app.js`, `index.js`, `config/`, `lib/`, `middleware/`, `routes/`, `scripts/`). |
| Tests | `pnpm --dir server test` | 23 tests passed, 0 failed. |
| Runtime health without a database | Start `node server/dist/index.js` with `PORT=3112` and `DATABASE_URL` / `DIRECT_URL` unset; `curl http://127.0.0.1:3112/health` | HTTP 200, body: `{"status":"ok","service":"revanta-api","version":"0.1.0","env":"development","uptimeSeconds":2,"database":"not connected","time":"..."}`. |

The 23 tests cover:
- **Env validation (6):** defaults without secrets, parsing and CORS trimming, rejecting non-Postgres `DATABASE_URL`, bad port, bad CORS origin, production requires `DATABASE_URL` + `SUPABASE_URL` + `SUPABASE_ANON_KEY`, blank optional values treated as unset.
- **App basics (6):** `/health` and `/api/health` return 200 with `database: "not connected"` when no database exists, 404 envelope, invalid JSON returns 400 envelope, CORS allows the configured origin and hides it for other origins, rate-limit headers present.
- **Auth middleware (5):** missing header → 401, malformed/invalid token → 401, valid token without membership → 403, valid token and member → 200 with member, `x-hotel-id` is passed to the loader and invalid header → 400.
- **Role and zone middleware (6):** permission matrix for Owner/Manager/Staff, billing/settings/audit owner only, zone access (Owner all, Manager/Staff assigned zones), missing member → 401, `requireRole`, `requireZoneScope` allow/deny.

### Notes from the build
- Tests use `NODE_ENV=test`. The local shell had `PORT=0` set, so the config accepts port `0` (useful for ephemeral ports in tests and previews).
- The first schema validation showed a `SetNull` warning on `Notification.review`; it was changed to `Restrict` because reviews are never deleted.

## What could not be verified

- **No live database was used.** The migration SQL was not applied to Postgres or Supabase, the seed script was not executed (it type-checks and builds only), and RLS behavior (API works as table owner, anon key sees no rows) was not tested against a real database. These need real Supabase credentials.
- **Real Supabase token verification** (`auth.getUser`) was not tested with a live project. Auth behavior was verified with injected token verifier and member loader.
- **Paystack** is not used in Phase 1.
- **Deployment** (Vercel serverless entry) and pooled vs direct connections (`DATABASE_URL` port 6543 with `pgbouncer=true`, `DIRECT_URL` port 5432) were not tested.
- **Task 1 frontend UI changes** were not checked in a browser after the rewrite. The frontend type check and production build passed before Phase 1 began; no frontend source was changed during Phase 1.

## Environment values needed and where to find them

Real `.env` is not created. Copy `.env.example` to `.env` and fill in:

| Variable | Needed for | Where to find it |
| --- | --- | --- |
| `DATABASE_URL` | API queries (pooled) | Supabase Dashboard → Project Settings → Database → Connection string → Transaction pooler (port `6543`, add `?pgbouncer=true` if not present). |
| `DIRECT_URL` | Prisma migrations | Same page → Session pooler or direct connection (port `5432`). |
| `SUPABASE_URL` | Token verification | Project Settings → API → Project URL. |
| `SUPABASE_ANON_KEY` | Token verification | Project Settings → API → Project API keys → `anon` public key. |
| `SUPABASE_SERVICE_ROLE_KEY` | Phase 2 admin actions (invites, bans) | Same keys section → `service_role` secret. Server only. Leave blank in Phase 1. |
| `PAYSTACK_SECRET_KEY` | Phase 6 billing | Paystack Dashboard → Settings → API Keys & Webhooks → Secret key. Leave blank in Phase 1. |
| `CORS_ORIGIN` | API CORS | Frontend origin, e.g. `http://localhost:8443`; comma separated if more than one. |
| `PORT` | Local API port | Default `3001`. |
| `NODE_ENV` | Config mode | `development` locally. Production requires `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`. |
| `LOG_LEVEL` | Log verbosity | `debug`, `info`, `warn` or `error`. |
| `VITE_API_BASE_URL` | Frontend API base | `http://localhost:3001` locally. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Phase 4 frontend auth | Same Supabase Project URL and anon key. Never put secrets in `VITE_*`. |
| `VITE_USE_MOCKS` | Frontend mode | `true` for preview, `false` when wired to the API in Phase 4. |

Never put `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_SERVICE_ROLE_KEY` or `PAYSTACK_SECRET_KEY` in any `VITE_*` variable.

## Exact commands

```bash
# Install (already done; approve build scripts once if pnpm asks)
pnpm --dir server install
pnpm --dir server approve-builds --all

# Prisma schema validation (dummy URLs only satisfy env() references)
DATABASE_URL='postgresql://user:pass@localhost:5432/revanta' DIRECT_URL='postgresql://user:pass@localhost:5432/revanta' pnpm --dir server run schema:validate

# Regenerate Prisma client after schema edits
pnpm --dir server run schema:generate

# Checks
pnpm --dir server run typecheck
pnpm --dir server run build
pnpm --dir server test

# Run built API without a database
pnpm --dir server start
curl http://127.0.0.1:3001/health

# With real Supabase credentials in .env (not run in Phase 1)
pnpm --dir server exec prisma migrate deploy
pnpm --dir server run db:seed
```

Stop here. Phase 2 (Auth, membership and trial) was not started.
