# Revanta

A hotel feedback web app built with React, Vite, and Tailwind CSS. There is no live database, identity provider, email delivery, or payment processing yet.

## Frontend

```sh
pnpm install
pnpm dev
pnpm exec tsc --noEmit && pnpm build
```

The default service is the mock. Demo, empty, and trial data are isolated in the current tab’s `sessionStorage`. Vite reads configuration at startup/build time. Use only sample information.

| Configuration | Result |
| --- | --- |
| `VITE_USE_MOCKS` unset or `true` | Normal working prototype; no network API required. |
| `?mock=slow` before the hash | Simulated connection delay. |
| `?mock=error` before the hash | One simulated connection failure per page load; **Try again** succeeds. |
| `?mock=empty` before the hash | Opens a separate empty scenario scope. It starts empty in a fresh tab and retains that scenario’s edits for the session. |
| `VITE_USE_MOCKS=false` | Uses the typed HTTP transport and checks `GET /workspace` against `VITE_API_BASE_URL` (default `/api`). Shows an unavailable state rather than silently switching back to mock data. The live feature screens are not connected. |

## Phone layout

The same routes and mock data are available on phones. Use the top-left menu to open the sidebar, **Filters** to open page filters, and **Preview** in Questions to open the guest-form preview. Tap compact list rows to see their details. The one-time phone notice stores only its dismissal in this browser; workspace data stays tab-local as before.

For responsive QA and device-specific checks, see [the handoff](HANDOFF.md#phone-layout-and-qa).

## Search and link previews

The title, description, and favicon are set in `index.html`. The demo keeps its existing `noindex` policy. For a public launch, publish a separate indexable landing page on the production domain and set its canonical URL, share image, and sitemap there. Keep sign-in, workspace, and guest-review routes out of that sitemap.

## Layout

- `src/features/`: auth, dashboard, reviews, spots, questions, analytics, team, settings, and guest.
- `src/ui/`: shared components, picker/dialog primitives, tooltips, icons and visual tokens.
- `src/data/`: typed session state, service selector, HTTP transport, and all sample records and simulated auth under `mock/`.
- `shared/`: reusable model types, draft route names, and runtime validation helpers.
- `server/`: separate Node/Express scaffold with stub routes, controllers, services, middleware and Paystack webhook path.
- `prisma/schema.prisma`: draft Postgres data model with hotel-scoped records and same-hotel relation keys.

## Backend scaffold (optional, not used by the preview)

With Node 22.18 or newer, install the separate package and run its loopback-only scaffold:

```sh
pnpm --dir server install
pnpm --dir server start
```

Routes listed in `shared/contracts.ts` return `501 NOT_IMPLEMENTED`. No Supabase client, Prisma client, auth middleware enforcement or webhook processing is wired up. The root install/build does not install or start the server. `vercel.json` configures only the static Vite site; it does not expose Express. A future deployment will need an explicit API host or same-origin routing, auth, authorization, and migrations. `.env.example` is a list of names, not working configuration. See [HANDOFF.md](HANDOFF.md) for current behavior and the remaining implementation work.
