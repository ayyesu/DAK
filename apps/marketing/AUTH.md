# Website and app authentication

## Free setup: GitHub sign-in (no vendor, no domain)

The website can sign people in with GitHub alone. It costs nothing and works on
a `vercel.app` address.

1. Go to github.com/settings/developers, choose OAuth Apps, then New OAuth App.
   Set the homepage to your site and the callback URL to
   `https://<your-site>/api/auth/github/callback`.
2. In Vercel, add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (generate the
   secret on the GitHub page). Optionally add `DATABASE_URL` (free Neon) so
   accounts are saved. Redeploy.
3. Leave the Clerk keys unset on the website. When both are set, GitHub wins.

DAK keeps only a signed session cookie (`dak_session`, 30 days). The GitHub
token is discarded right after the profile is read. Rotating
`GITHUB_CLIENT_SECRET` (or `DAK_SESSION_SECRET`, if set) signs everyone out.
The desktop and web app use this same GitHub sign-in (see below), so the
website account and the app account are one identity.

---

Clerk-backed accounts for dak-code.vercel.app and the DAK desktop/web app.
The account is optional everywhere: the homepage states that downloading DAK
never needs one, nothing on the marketing pages is gated behind sign-in, and
local app work is never gated either. Signing in unlocks `/dashboard`, an
account menu in the nav, and the in-app account surfaces described below.

## How it fits together

- `src/lib/auth.ts` lazily loads ClerkJS (immediately on auth pages, on idle
  for browsers that have signed in before, otherwise on first auth intent)
  and drives every auth surface from data attributes: `[data-clerk-sign-in]`,
  `[data-clerk-sign-up]`, `[data-clerk-profile]`, `[data-clerk-sign-out]`, and
  the `[data-auth-signed-in]` / `[data-auth-signed-out]` visibility contract.
  It also handles the `[data-auth-mode]` pages (`/sign-in`, `/sign-up`, which
  auto-open the modal and honor `?redirect_url=`) and the `[data-auth-guard]`
  dashboard.
- ClerkJS and its UI bundle are code-split out of the initial page bundle;
  anonymous marketing visitors do not pay for them up front.
- `api/me.ts` (repo-root Vercel function) verifies the session token with
  `CLERK_SECRET_KEY` and lazily syncs the user into Neon.
- `api/webhooks/clerk.ts` mirrors `user.created` / `user.updated` /
  `user.deleted` events into the `users` table after Svix signature
  verification. Both paths write the same row shape (`api/_lib/users.ts`).
- The `users` table is created by `vp run auth:db:setup` or automatically on
  the first write from either function.

## Desktop and web app

The optional account in `apps/web` (the desktop app wraps it) is GitHub-only,
issued by this site's account API (`apps/web/src/cloud/githubAccount.ts`):

- The first-run wizard shows a skippable **Account** step only when the build
  has an account API configured (`DAK_ACCOUNT_API_URL`). Skipping changes
  nothing locally, and sign-in stays available later in Settings.
- The Settings sidebar footer shows **Sign in with GitHub** (or the GitHub
  avatar menu when signed in, with dashboard and sign-out).
- Sign-in opens this website in the system browser. A browser that already
  holds a `dak_session` cookie skips GitHub entirely: `start` mints a
  one-time `dakx1` exchange code bound to the app's PKCE challenge and
  redirects to the app (`dak://app/auth/callback` on desktop,
  `/auth/github-return` on web), which trades code + verifier at
  `POST /api/auth/desktop/exchange` for the same 30-day `dak1` session the
  website uses. That browser-app session sharing is the sync: one GitHub
  identity, every device.
- DAK Connect relay linking is separate and unchanged: only a full relay
  config (Clerk publishable key + JWT template + relay URL, propagated from
  `DAK_CLERK_PUBLISHABLE_KEY` by `scripts/lib/public-config.ts` to
  `VITE_CLERK_PUBLISHABLE_KEY`) mounts the Clerk provider and lets relay
  environments activate. Release builds bake `DAK_ACCOUNT_API_URL`
  (repository variable, default `https://dak-code.vercel.app`) instead of a
  Clerk key, so shipped desktop builds carry no Clerk identity flow.
- Cross-device continuity is identity plus connection, honestly scoped: the
  account does not copy projects or threads between machines. Sign in with
  the same GitHub account on another device, then connect or pair this
  computer (`npx dak pair`, or DAK Connect where deployed) and the threads
  on this machine are there to continue.

Builds pick the account API up from `DAK_ACCOUNT_API_URL` (root `.env` or the
release workflow), which `scripts/lib/public-config.ts` propagates to
`VITE_DAK_ACCOUNT_API_URL`. App builds never contain secret keys.

Signed-in users can also save their MCP connector presets to the account
(`GET`/`PUT /api/account-mcp`, stored in the `account_mcp_presets` table) from
Settings → MCP connectors, and apply them on any other computer where they
sign in. Set `DAK_ACCOUNT_API_URL` (e.g. `https://dak-code.vercel.app`) in the
root `.env` so desktop/web builds can reach that API; without it the account
MCP section stays hidden. OAuth-gated presets are remembered on the account
and become connectable once connector sign-in exists.

The primary connector flow is a services gateway: one MCP endpoint (a
self-hosted or hosted OpenConnector runtime, `github.com/oomol-lab/open-connector`)
that aggregates 1,700+ provider connections behind a single MCP server.
Settings presents it brand-free as "Your services gateway": the user pastes
the endpoint URL and an optional runtime token (stored only in the
environment's connector vault, sent as a bearer header by the proxy, never
returned to clients), and sets up individual apps in the gateway console.
The account syncs only the endpoint URL, never the token. Vendor presets
and custom URLs remain as direct connections underneath.

To remove the self-hosting step entirely, deploy the gateway runtime
publicly (Docker/Cloudflare with Postgres state) and set
`DAK_HOSTED_GATEWAY_URL=https://<your-gateway>/mcp` in desktop/web builds.
Settings then offers one-click **Connect hosted gateway**, which uses the
direct OAuth connector flow against the gateway's own authorization server
(tokens refresh in the vault; nothing to paste). The self-hosted URL/token
form stays available under "Use your own gateway".

## Environment variables

Set these in Vercel (Production and Preview) and in a local
`apps/marketing/.env.local` for development. See `.env.example`.

| Variable                       | Where it comes from                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `CLERK_PUBLISHABLE_KEY`        | Clerk Dashboard, API keys. No public prefix; `PUBLIC_`, `NEXT_PUBLIC_`, and `VITE_` names are still accepted for compatibility. |
| `CLERK_SECRET_KEY`             | Clerk Dashboard, API keys. Server only, never prefixed.                                                                         |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Clerk Dashboard, Webhooks, after creating the endpoint below.                                                                   |
| `DATABASE_URL`                 | Neon connection string (pooled).                                                                                                |

The publishable key is public by design: Clerk's browser SDK needs it, so it
reaches the browser whatever the variable is called. The secret key, webhook
secret, and database URL are read only by the server-side `/api` functions and
never enter the browser bundle.

## Clerk Dashboard checklist

1. Add `https://dak-code.vercel.app` (and `http://localhost:4173` for local
   dev) as an allowed origin, and set the sign-in and sign-up URLs to
   `https://dak-code.vercel.app/sign-in` and `/sign-up`.
   The production frontend domain encoded in the publishable key (for
   example `clerk.dak-code.vercel.app`) must actually resolve to Clerk:
   production instances need DNS you control (a CNAME on your own domain),
   which a `vercel.app` subdomain cannot provide. Without it the modal
   bundle fails to load and sign-in buttons fall back to the `/sign-in`
   page. Either use a custom domain for the Clerk production instance, or
   use a development instance key (`pk_test_…`, `*.accounts.dev` domain)
   while on `vercel.app`.
2. For desktop release builds, the repository **variable**
   `DAK_ACCOUNT_API_URL` may point builds at a self-hosted account API
   (Settings → Secrets and variables → Actions → Variables; it is public).
   Unset, release builds bake `https://dak-code.vercel.app`, which enables
   the GitHub sign-in entry points in desktop builds.
3. Create a webhook endpoint pointing at
   `https://dak-code.vercel.app/api/webhooks/clerk` with events
   `user.created`, `user.updated`, and `user.deleted`. Copy its signing
   secret into Vercel as `CLERK_WEBHOOK_SIGNING_SECRET`.
4. Run `vp run auth:db:setup` once with `DATABASE_URL` set to confirm the
   `users` table exists.

## Notes

- The Vercel install command installs the root package too, because the
  `/api` functions live at the repo root and import its dependencies
  (`@clerk/backend`, `pg`, `svix`).
- If `CLERK_WEBHOOK_SIGNING_SECRET` is unset the webhook fails closed with a
  500; `/api/me` still syncs on sign-in, so accounts keep working in the
  meantime.
- Rotate `CLERK_SECRET_KEY` and the database password immediately if either
  was ever pasted into chat, tickets, or commits.
