# Revanta implementation handoff

## 1. Product and roles

Revanta is a hotel feedback workspace. A hotel creates feedback spots, assigns published question sets to them, and uses QR links to collect and triage guest reviews. Staff can follow issues and inspect service trends. **This repository is a React/Vite prototype, not a live hotel service.** Use sample data only.

- **Owner:** All work areas, all zone categories, workspace settings, and the audit log.
- **Manager:** By default, reviews and resolution, spots, questions, and analytics in assigned zones.
- **Staff:** By default, reviews in assigned zones. A permitted team administrator can customize non-owner grants.
- **Guest:** Uses an active, published spot link without a staff account.
- **Workspace choices:** Demo starts with Palm Court Hotel, sample feedback and scan history, a team, forms, and sample invoices. Empty starts with a neutral local owner and no sample property details, reviews, spots, question sets, staff, or invoices. Trial signup creates a new owner and only the requested spots; those spots start unassigned. The sidebar switches between demo and empty, or back to demo from a trial. The account menu and login expose the latest trial when available.

## 2. Folder structure

| Path | Purpose |
| --- | --- |
| `index.html`, `src/main.tsx`, `src/index.css` | HTML shell, React mount, Tailwind and theme tokens |
| `src/App.tsx` | Hash routing, service entry gate, permission gates, cross-screen actions, notifications and toasts |
| `src/features/auth/`, `src/features/team/` | Login/recovery/trial, policy dialogs, and team screens and role grants |
| `src/features/dashboard/`, `reviews/`, `analytics/` | Overview, review queue, and continuous analytics |
| `src/features/spots/`, `questions/`, `guest/` | Spot/QR tools, question editor, and guest form |
| `src/features/settings/` | Settings, Help, plan rules, local billing UI and audit UI |
| `src/ui/` | Shared controls, drawers, confirmations, sidebar tooltips and exports |
| `src/data/` | Typed workspace storage, mock auth and fixtures, HTTP client and service selection |
| `shared/` | Model types, route registry and runtime validation helpers used on both sides |
| `server/`, `prisma/schema.prisma` | Standalone 501-only Express scaffold and unapplied Postgres schema |
| `public/hospitality/` | Login carousel images |
| `package.json`, `vite.config.ts`, `tsconfig.json`, `.mise.toml`, `vercel.json`, `.env.example` | Scripts, build/toolchain, static deployment config and variable names only |

Run `pnpm exec tsc --noEmit && pnpm build` to check types and build static output in `dist/`.

### Phone layout and QA

- Phone styles apply through 767 CSS pixels, and in landscape up to 1000 pixels wide when the viewport is 500 pixels tall or less. Keep the `phone` Tailwind variant and `phoneQuery` in `src/ui/mobile.ts` in sync. Desktop keeps the inline filters and workspace-bounded drawers.
- The phone sidebar opens from the header and closes on a left swipe, backdrop tap, Escape, close button, or navigation. The logo and footer stay in place while the navigation list scrolls. Theme and sign-out are in the footer; there is no bottom tab bar.
- Detail drawers fill the visible viewport on phones. Filters open in a bottom sheet and update the same state as their desktop counterparts. Tabs scroll horizontally. Questions opens a separate guest preview without publishing. Mobile chart values are accessible by tap and keyboard.
- The first signed-in phone visit shows a dismissible desktop recommendation. Only dismissal is remembered in `localStorage`, per workspace and member in the browser. No server or cross-device persistence was added. Signup's scroll gate and explicit consent are unchanged.
- Check at 360×800, 390×844 and 430×932 CSS pixels, then at 800×360, 844×390 and 932×430. Cover login, recovery, trial signup and both policy notices; all workspace pages and Settings sections; the published guest route; and the empty workspace. Check body and drawer scroll widths, keyboard focus return, filter and chart updates, question reordering and preview, landscape drawer scrolling, and the notice after signing out and back in.
- On real iOS and Android devices, also check the notch and home indicator, status-bar color, virtual keyboard, momentum scrolling, swipe dismissal, and reduced motion. A resized browser frame exercises responsive layout but does not reproduce these OS behaviors.

## 3. Current screens, routes, and actions

These are client-side hash routes, not server endpoints. The root and unknown non-guest hashes resolve to Dashboard, then to Login if signed out.

| Route or surface | Current actions |
| --- | --- |
| `#/login` | Log in, remember email, show/hide password, reset via displayed code, enter demo or empty, return to latest trial, read policy modals, switch theme. Trial wizard: account details, displayed verification code, hotel, room/area counts, plan and frequency, then final scroll-gated policy review and explicit agreement. |
| `#/change-password` | Replace a temporary password and confirm it, or return to login. Required on first sign-in when flagged. |
| `#/dashboard` | Date and zone filters, rating/review/open issue totals, rating trend, zone chart, issue statuses, recent reviews, links to filtered reviews, and setup prompts. The trial checklist tracks marking Questions reviewed, downloading QR PDFs, and adding a member. |
| `#/reviews` | Search, date/zone/rating/status filters, topic or spot links from Analytics, pagination, confirmed CSV export. Drawer shows answers, guest contact, and activity; authorized users can assign, change status, resolve, and add internal notes. |
| `#/qr-codes` | Filter existing zones; create named spots with confirmation and optional published set; open/copy guest link; download PNG or PDF, download active QR codes within the current filter; activate or confirm deactivation; navigate to Questions. |
| `#/questions` | Create first spot if needed and permitted; confirm creation of a blank set; apply templates, add/edit questions, reorder using up/down, confirm removing draft-only questions, test the branded guest form, choose spot assignments and confirm publication. Required star rating and valid wording/options are checked. Published questions may be edited, not deleted; revision snapshots and wording changes are retained on publication. |
| `#/analytics` | One view: follow-up advice, date/zone filters, volume, scan conversion, resolution time, rating distribution, sortable/paginated locations, complaints and praise. Open source reviews where permitted; export location CSV. |
| `#/team` | Active/deactivated/archived views; member details and activity; add, edit permitted members, choose roles, zones and grants, generate/show/copy temporary passwords; confirm access reductions and destructive actions; restore or reactivate. No invitation email. |
| `#/settings` | Hotel name, contact details and logo; low-rating and daily summary preferences; own name/email/password and sign-in activity; plan and billing; searchable audit log with filters, event details and CSV; read Terms and Privacy and record acceptance. Sections are role-gated. Hotel type/city fields are shown when present. |
| `#/billing` | Compatibility hash that opens Settings → Plan & billing for permitted members. See billing actions below. |
| `#/help` | Expand guides for reviews, QR codes, questions, and invitations. |
| `#/guest/:id` | Open published guest form, enter feedback and optionally name/email, submit, view previous question versions when available, and return to workspace. Inactive or unpublished links have an explanatory state. |
| Workspace shell | Sidebar navigation, workspace switch, collapse/mobile drawer, global review search and keyboard shortcut, theme, account menu, sign out, dismissible action toasts. Notifications show eligible unresolved low ratings from today, optional daily summary, and billing deadlines; open a review or billing, or mark review alerts read. No email/push delivery. |

## 4. Models and relationships

The frontend uses TypeScript objects and session keys. Every business collection is scoped to the selected mock workspace. The unconnected Prisma draft adds `Hotel`, tenant-level `User` membership, `Permission`, `UserZone`, `Zone`, `Spot`, `QuestionSet`, `Question`, `Review`, `Answer`, `Note`, `Subscription`, `Invoice`, and `AuditLog`. Every hotel-owned model has `hotelId`; composite foreign keys keep related records in the same hotel. This does not implement row-level security, API authorization, or published revision history. No migration has been run.

| Model | Fields and relationships |
| --- | --- |
| Workspace and preferences | Demo and empty identifiers plus generated trial-owner IDs used as workspace keys. Property name, address, contact, type/city, logo data URL, alert settings. Active workspace and latest trial are tab-wide pointers; theme is shared. |
| `Member` | ID, name/email/phone, role, zones, grants, status, assignment display name, optional local credential and first-login flag, activity, optional agreement version and timestamp. Review assignees are strings, not foreign keys. |
| `Code` (spot) | ID, name, zone, active flag, scan count/timestamps and nullable question-set ID. Zone is a fixed category (Room, Restaurant, Poolside, Lobby, Spa, General), not a separate record. One question set can serve multiple spots. |
| `QuestionSet`, `Question` | Sets have ID/name/template zone; drafts and published question arrays are keyed by set ID. Questions have ID, wording, type, required flag and choice options. Draft spot assignments are kept separately; publication applies them. Earlier question snapshots are kept on published detail revisions. |
| `Review` | ID, guest/contact, zone, optional spot ID, rating, comment, answer prompt/value snapshots, timestamps, optional issue status, assignee, notes, history and resolution duration. No durable link to a specific published form revision. |
| `BillingState`, `AuditEntry` | Billing stores plan, cycle, Mobile Money, trial/deadline timestamps and lock/custom flags. Audit stores ID, time, actor display name, action, item and details. Neither has a durable ledger. |

Demo fixtures are centralized in `src/data/mock/fixtures.ts`. The mock workspace service preserves the original session keys and isolates scoped edits. Ordinary UI defaults such as plan names and zone categories are shared. Exact untouched legacy trial form fixtures are cleared on opening; existing trial configurations with edits, activity indicating question changes, scans, or reviews are preserved.

## 5. API endpoints

**There are no working business API endpoints.** The standalone Express scaffold registers the routes below. Every registered route ignores request bodies and returns `501` with `{ "error": { "code": "NOT_IMPLEMENTED", "message": "The workspace API is not implemented yet." } }`. No production permission checks run; auth, permission and hotel-scoping middleware are non-passing placeholders. An unknown route returns `404`. The static Vercel build does not expose these routes.

| Method | Path | Request | Response | Errors | Permission |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/workspace`, `/api/reviews`, `/api/spots`, `/api/question-sets`, `/api/analytics`, `/api/team`, `/api/settings`, `/api/billing`, `/api/audit` | Body ignored | 501 stub | Shared error envelope | Not implemented |
| GET | `/api/guest/:id` | Path slot; not used | 501 stub | Shared error envelope | Not implemented |
| POST | `/api/auth/sign-in`, `/api/auth/trial`, `/api/spots`, `/api/question-sets`, `/api/question-sets/:id/publish`, `/api/team`, `/api/guest/:id/reviews`, `/api/webhooks/paystack` | Body ignored; no provider calls | 501 stub | Shared error envelope | Not implemented |
| PATCH | `/api/reviews/:id`, `/api/spots/:id`, `/api/settings` | Body ignored | 501 stub | Shared error envelope | Not implemented |

`VITE_USE_MOCKS=false` selects HTTP mode. The typed HTTP request helper can construct the draft client requests and validate response envelopes; the UI only calls the workspace availability probe in this mode and stops on an unavailable screen. It does not fall back to the mock or send mock credentials or records. Live data mapping and authentication are unimplemented. In default mock mode, `?mock=slow`, `?mock=error` and `?mock=empty` exercise connection and empty states without a backend.

## 6. Authentication and agreement

Login looks up active members in the selected session. Credential verification uses browser Web Crypto PBKDF2 with a stored salt/digest; this is not production authentication. The in-memory login counter blocks further attempts for five minutes after five failed attempts and resets on reload. Remember me stores only the email in that workspace’s session. The local demo and empty owner shortcuts work without credentials until a password is set. Trial and member credential setup are local. Sign-out clears the workspace’s signed-in flag.

Signup validates work email within the currently opened workspace, a Ghanaian phone number, and a password of at least 12 characters. The final step opens both notices in one keyboard-scrollable modal. Account creation stays disabled until the content end is reached and the applicant checks the explicit agreement. Opening either notice earlier does not count. The displayed signup code has a regeneration cooldown but no expiry; the displayed recovery code expires after ten minutes and is only usable with an active local account that has a password. Neither sends an email or proves ownership of an address. Temporary passwords require replacement on first sign-in. Account Settings asks for current password when one exists, new password, and confirmation. Activity is derived from local audit events matched by display name, not a device/session inventory.

The shared notices describe evaluation use and session storage. Acceptance records the notice version and local timestamp per member. Scrolling and checking agreement record a UI interaction; they cannot prove that someone read or understood the notices. These notices are not reviewed legal documents or evidence of production consent. Missing: server identity, email delivery and verification, secure cookies, session revocation, server rate limits, production account recovery and a durable agreement trail.

## 7. Permission matrix and hotel isolation

| Surface | Owner | Manager default | Staff default | Guest |
| --- | --- | --- | --- | --- |
| Dashboard, own account/terms/help | Yes | Yes | Yes | No |
| View reviews | All zones | Assigned zones | Assigned zones | No |
| Resolve, assign or add internal notes | Yes | Assigned zones | No | No |
| Spots and questions | Yes | Assigned zones | No | No |
| Analytics | Yes | Assigned zones | No | No |
| Team administration, billing | Yes | No | No | No |
| Hotel details, workspace notifications, audit | Yes | No | No | No |
| Guest form | Via link | Via link | Via link | Active published link |

Non-owner grants can differ. Team admins cannot edit themselves through Team; non-owners cannot manage owners and are constrained by their own scope and grants. Owners cannot be deactivated or archived. Read-only billing status blocks hotel operational edits and pauses guest submission; account security, agreement and billing functions remain available where appropriate.

Isolation today is selection of a `sessionStorage` namespace and client-side filtering, **not** a tenant security boundary. There is no authorization at a server or database, no cross-device workspace synchronization, and no reliable audit of actor identity. Scope keys, roles and session data must not be trusted in a production request.

## 8. Guest QR and spam protection

The app generates a QR for the current origin and `#/guest/:id`. In the matching tab and workspace, an active spot with an assigned, published set displays the hotel name and logo (or initials), zone, and question list. Opening an active assigned link records a scan per route visit; this is not unique visitor analytics. Submission validates required answers, uses the required star answer for the review rating, saves the review in that scope, and marks ratings at or below two stars as open and unassigned. The question editor’s interactive preview does not save a review.

There is **no spam protection**: no server validation, rate limiting, CAPTCHA, deduplication, moderation, bot detection, or expiring/signed tokens. A printed QR does not provision a shared form for another device. Recommended next: a public tenant-bound opaque token and server validation, abuse controls, data minimization and a separate guest privacy notice before using real feedback.

## 9. Billing: trial, plans, Mobile Money, and Paystack

| Plan | Monthly, GHS | Yearly, GHS | Spots |
| --- | ---: | ---: | ---: |
| Starter | 250 | 2,500 | 15 |
| Growth | 550 | 5,500 | 50 |
| Pro | 1,200 | 12,000 | 150 |

- **Implemented locally:** 30-day trial labelled Growth with no payment details; recommendation based on requested spot count, including a custom-plan contact placeholder above 150; 50-spot usage display during active trial. Plan selection/change and sample payment controls check plan fit. Creating spots is not hard-limited by entitlement. Feature tiers are not enforced. The sample Mobile Money action extends the paid-through date by one or twelve months and clears manual lock. Demo invoices are static sample records with downloadable PDFs. No invoice or receipt is generated by a sample payment.
- **Reminders and access:** In-app billing dates/reminders only. Unpaid trial expiry makes operational views read-only. Paid overdue workspaces show reminders; after seven days, the permitted operator can confirm a manual lock. The paid grace window does not automatically lock the workspace. No dunning job or out-of-app reminder exists.
- **Not implemented:** Paystack checkout, real Mobile Money collection or reconciliation, card capture or auto-renewal, webhooks, receipts, automatic retries, refunds, provider failures or a payment failure state machine. The current UI supports **manual Mobile Money only**. Treat card auto-renewal as an unapproved future option, not a requirement or supported method.
- **Future assumptions to confirm:** Provider and supported Ghana Mobile Money channels; actual prices and entitlements; how to handle pending, failed, abandoned, reversed or duplicate payments; reminder schedule and operator lock authority. If a provider is selected, validate transactions and webhook signatures server-side with idempotent processing and never extend access based on a client event alone.

## 10. Audit events

Local entries cover trial start, sign-in/sign-out/session opening, password changes/reset, workspace settings and agreement, member and permission changes, spot/QR creation and activation state, question set creation/editing/publication, spot assignments, guest review receipt and review updates, plan changes, sample payments and manual locks. Signup acceptance is stored on the created member; it does not create a separate acceptance event. Review and team drawers also display their own activity lists.

The owner audit view supports search, actor/action/date filters, pagination, a detail drawer, and CSV export. It is read-only in the UI, not append-only or tamper-evident storage. There is no audit of every read, export, failed action, or network request.

## 11. Environment and deployment

The Vercel config builds the static Vite app; it does not deploy a server. No secrets are required for the preview. Login photography uses Vite’s built-in `BASE_URL`. `.env.example` lists blank names for the optional frontend transport and future providers. No provider values are configured.

The Prisma draft expects a server-only `DATABASE_URL` for an appropriate pooled Supabase runtime connection, and a separate server-only `DIRECT_URL` for migrations. Verify pool mode, prepared statement support, networking and access requirements with the chosen driver. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `PAYSTACK_SECRET_KEY` are reserved names only; no integration reads them yet. Do not place privileged keys or connection strings in `VITE_*`. Choose deployment environments, secrets, previews, migrations and backups before connecting services.

## 12. Ghana data protection and security review

Before processing real data, obtain qualified Ghanaian legal and privacy advice on the Data Protection Act, 2012 (Act 843), including controller/processor duties, registration where applicable, notices and lawful basis, data subject rights, cross-border hosting and breach obligations. This is a technical handoff, not legal advice or a claim of compliance.

Agree retention and deletion rules for reviews, contact data, consent and exports. Collect only necessary data, restrict access by hotel and role, avoid secrets and guest PII in logs, protect backups, document subprocessors and incident response, and test data access, correction and deletion workflows. Do not collect real guest or staff data in this prototype.

## 13. Ordered backend implementation checklist (not implemented)

1. Confirm tenancy, roles, zone scope, review retention, approved policies, billing rules and operational ownership.
2. Design the schema and migrations for hotels, users/memberships, zones/spots, question revisions and assignments, submissions, review activity, agreements, billing and audit. Keep demo seeding isolated and opt-in.
3. Add a managed identity provider, verified email, invitation/recovery flows and revocable sessions. Enforce tenant and role permissions server-side and in database policies where applicable.
4. Define API contracts with methods, paths, validation, permissions and error shapes. Replace session fixtures with workspace-scoped reads and mutations without changing the established workflows.
5. Implement publication invariants, immutable version history, public QR token resolution and resilient, rate-limited guest submissions. Add review triage, analytics, exports and notification jobs against shared data.
6. Implement approved billing entitlements and manual grace/lock rules. If a payment provider is chosen, add sandbox verification, idempotent webhooks and retry/reconciliation procedures before enabling payments.
7. Add durable audit and privacy workflows. Test cross-hotel isolation, role changes, guest-link abuse, billing edge cases, accessibility and end-to-end flows.
8. Configure deployment, separate staging/production secrets and data, migrations, monitoring, backups and a rollback procedure; complete security and privacy review before launch.
