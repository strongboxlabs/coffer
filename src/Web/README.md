# Coffer Web

The Coffer SPA, per [ADR-0007](../../docs/decisions/0007-react-spa-over-nextjs.md).

## Stack (pinned, boring on purpose)

- **Vite 8** + **React 18** + **TypeScript 6** (strict). Pinned to the most-trodden tier of each — see [engineering-standards §4.3.1](../../docs/engineering-standards.md).
- **TanStack Router** (code-based, no codegen) + **TanStack Query** (one client, 30s staleTime).
- **Tailwind v4** (CSS-first; tokens in the `@theme` block of `src/index.css`) + hand-built shadcn-style primitives in `components/ui/`.
- **`@simplewebauthn/browser`** for the login ceremony.
- **Vitest** + Testing Library for component tests.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server on `:5173`. Proxies `/api/*` to `http://localhost:5000` (the .NET API). |
| `npm run typecheck` | `tsc -b --noEmit` over the project references. |
| `npm run lint` | ESLint flat config (typescript-eslint + react-hooks + react-refresh). |
| `npm test` | Vitest (one-shot). `npm run test:watch` for interactive. |
| `npm run themes:gen` | Regenerates the theme tokens (`vite-node src/styles/theme-gen/generate.mjs`). |
| `npm run build` | `tsc -b && vite build` → `dist/`. |
| `npm run preview` | Serves the production build for sanity-check. |

## Layout

See [`engineering-standards §4.3.2`](../../docs/engineering-standards.md) for the layout convention. In short:

- `src/main.tsx` — mount point.
- `src/App.tsx` — pure components (`RootLayout`, `AuthedOutlet`).
- `src/router.ts` — code-based route tree + auth-check `beforeLoad`.
- `src/lib/` — `api.ts` (typed fetch + `ApiError`), `auth.ts` (WebAuthn), `cn.ts`, `types.ts`.
- `src/components/ui/` — hand-built primitives (`Button`, `Input`, `Label`, `Typeahead`, `Modal`, `ContextMenu`, ...); see [engineering-standards §4.3.2](../../docs/engineering-standards.md).
- `src/routes/<route>/` — per-route folder with component + tests.
- The **phone layout** is a second drawing of every screen, not a breakpoint: `src/lib/layoutMode.ts` holds the device rule and the per-browser Layout preference, and the screens that have a phone drawing choose it from `useLayoutMode` (see [ADR-0132](../../docs/decisions/0132-phone-layout-by-device.md), [ADR-0134](../../docs/decisions/0134-phone-layout-for-bank-registers-the-overview-and-reminders.md), [ADR-0135](../../docs/decisions/0135-phone-layout-for-the-remaining-pages.md) and `src/routes/ledgers/register/investment/phone/README.md`, which holds the shared phone pieces). Every page route has a phone drawing in a `phone/` folder beside its desktop page, and `src/router.phoneRoutes.test.ts` fails when a route has neither one nor a named exclusion.

## Security posture

- Cookie auth is HttpOnly + SameSite=Strict (set server-side per ADR-0013). The SPA can't read it; the only authoritative "am I authenticated" answer comes from `GET /api/auth/me`.
- Every `fetch` sets `credentials: 'include'` explicitly so the cookie travels.
- No `dangerouslySetInnerHTML`, no `eval`, no auth state in `localStorage`. Errors from the API surface verbatim via `ApiError.detail`; we don't try to localise or categorise.
- Same-origin in dev via the Vite `/api` proxy; production deploys the SPA behind the same reverse proxy as the API.
