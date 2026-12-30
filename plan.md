# Revanta Platform Admin — scope

This plan extends the existing Revanta code. It does not rebuild it.

## 1. Expired subscription (read-only)

- Guests can always scan QR codes, submit feedback and get a reference code. Guests never see billing.
- A read-only hotel sees only counts of locked reviews: by zone and by date. No text, rating, answers or guest contact.
- The API enforces this. Locked reviews never reach the browser. They are excluded from:
  - workspace reviews,
  - review list and search,
  - exports (review and audit),
  - notifications (new and listed),
  - analytics and AI summary,
  - review status updates.
- Reviews created before the lock time stay readable.
- Hotel edits (questions, zones, spots, team, settings) stay blocked while read-only.
- Suspension by an admin also blocks guest submissions.
- Payment (Paystack or admin manual payment) clears the lock at once.
- A locked review cutoff is `lockedAt`, or `suspendedAt`, or `(paidUntil ?? trialEndsAt) + 7 days grace`.

## 2. Admin features

Admin is a separate area. It has its own middleware, routes and auth. Hotel tokens cannot pass it.

- Overview: active, trial, expiring in 7 days, expired, suspended hotels; monthly revenue; review volume; locked reviews waiting; "needs action" list.
- Hotels: search, filter, add directly (details, owner, plan or trial, starter zones and QR codes), owner invite, edit, extend trial, change plan, suspend, reactivate, archive.
- Hotel detail: subscription, payments, team, zones, QR codes, usage, last login, private admin notes, activity history.
- Onboarding tracker: invited, logged in, zones added, QR ready, first review. Stuck hotels highlighted.
- Billing: manual payments (amount, method, reference, period), duplicate reference block, receipts, renewal reminders, payment history, CSV export.
- Admin team: invite, roles (Owner, Support, Finance), permissions, deactivate, per-member actions.
- Access help: find user, reset link, expiring one-time password (change at login), resend verification, unlock, revoke sessions. Admins never see stored passwords.
- Support: ticket inbox with status, assignee, notes and history.
- View as hotel: read-only, time-limited, reason required, banner in UI, logged, guest contacts hidden.
- Announcements: in-app and email, to all hotels or a filtered group.
- Templates: manage default question templates hotels start from.
- Abuse control: flag spam reviews, per-QR and IP rate limits, regenerate or disable a QR code.
- System health: failed emails, failed webhooks, API errors, last scheduled job run.
- Audit log: every admin action with who, what, when, before and after. Append-only.

## 3. Backend

- Node.js/Express, Prisma, Postgres. Endpoints with zod validation, server-side role checks, pagination and tests.
- Admin 2FA middleware stays. Admin roles: Owner (`ADMIN`), `SUPPORT`, `FINANCE` with a permission map.
- Passwords and tokens are hashed. One-time passwords store an scrypt hash and an expiry.
- Paystack webhook: signature check, idempotent claim, webhook event log.
- Archive instead of delete.

## 4. UI

- Compact admin shell: static top bar, sidebar, workspace-only scroll.
- Pages open in the workspace. Record details open in a right drawer.
- Global search and command palette (Ctrl/Cmd+K).
- Tables with filters, saved views and bulk actions.
- Skeletons, empty states, errors, confirmations. Risky actions wait for the server.
- Mobile responsive sidebar. Light and dark.
- No fake data.

## 5. Done when

- Every button calls a real endpoint.
- Permission tests per admin role pass.
- A test proves an expired hotel cannot get locked review content by any route.
- Missing keys stay as placeholders in env docs.
