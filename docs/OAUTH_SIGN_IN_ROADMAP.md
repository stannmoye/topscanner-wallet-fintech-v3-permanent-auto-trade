# Google & Microsoft Customer Sign-in — Resumable Roadmap

> **Start here:** Stage **O4** — first/last name confirmation gate. **O1**, **O2** and **O3** are `DONE`.

This is a **new** programme (the previous 20-item UI roadmap in
`docs/PORTAL_ENHANCEMENT_ROADMAP.md` is complete). It adds Google and Microsoft
OpenID Connect sign-in / sign-up for **customers**, configurable from the admin
portal, with a mandatory first-name + last-name confirmation before the main
customer portal opens.

> **Parallel shipped work (2026-12-08):** the customer **first-login Terms &
> Conditions gate** (full-page, admin-editable, accept-before-portal, first login
> only) and the **global language switcher** (globe dropdown on registration,
> sign-in and the portal) are complete — see the top entry in `progress.md`. They
> touch the same auth/registration surface as O3/O4 but are tracked there, not as
> an O-stage.

## Owner-confirmed decisions

1. **Implementation** — reuse the existing **`jose`** dependency for ID-token /
   JWKS verification, hand-rolled OIDC Authorization Code flow with **PKCE** and a
   **signed `state`**. **No new runtime dependency.**
2. **Account linking** — when the provider asserts a **verified** email that
   matches an existing email/password account, **auto-link** and sign them in;
   record the link in the administrator audit log.
3. **Name gate** — after a social sign-up the customer must confirm **first +
   last name**; the provider's given/family name is **prefilled** and the customer
   confirms or edits before the portal opens.

## Guardrails (this programme)

- **Fail closed.** If a provider is disabled/unconfigured, or a token/state is
  invalid, refuse and record an unavailable/blocked state — never fall back.
- **No fabricated values.** Only provider-asserted facts are stored; never invent
  an email, name or verification status.
- **Secrets never leave the server.** The admin read API returns only
  `…Configured: boolean` and a masked hint; the raw client secret is write-only.
- **Verified email required to link.** Auto-link only when the provider marks the
  email verified; otherwise treat as a distinct account or refuse.
- **Email-enumeration safe.** Public endpoints keep neutral, identical responses.
- **Money/ledger paths untouched.** This feature never touches balances, ledger
  rows or settlement. `server/**` changes are limited to auth + settings.
- **One stage = one commit + push to `main`.** Update this file's pointer, the
  stage table and `progress.md` at every stage.

## Stages

| Stage | Scope | Status |
| --- | --- | --- |
| **O1** | Admin: Google/Microsoft provider configuration (shared registry + `app_settings`-backed server module + admin console + nav + contract test) | DONE |
| **O2** | Server: OIDC engine (PKCE, signed state, JWKS via `jose`) + customer `/api/customer/oauth/providers`, `:provider/start` & `:callback` routes + account create/link + `customer_social_identities` migration + audit + rate limits | DONE |
| **O3** | Customer UI: "Continue with Google / Microsoft" buttons on the auth screen + OAuth error surfacing | DONE |
| **O4** | First/last name confirmation gate: `customer_controls.profileNameConfirmed` migration (`0150`) + `auth.me` flag + `POST /api/customer/complete-profile` + profile-gate screen (prefilled) | QUEUED |
| **O5** | Hardening + full `pnpm check`/`pnpm test` verification + docs + final tracker update | QUEUED |

## Stage detail

### O1 — Admin OAuth provider configuration
- `shared/oauth-providers.ts` — canonical provider registry (id, label, issuer,
  authorize/token/userinfo endpoints, JWKS URI, scopes, Microsoft tenant default),
  `OAuthProviderConfig`, storage key, normalisation + validation, secret masking.
- `server/oauth/settings.ts` — read/write the config JSON in `app_settings`
  (`getAppSetting`/`setAppSetting`), resolve "enabled & usable", mask secrets.
- `server/routers.ts` — `adminOperations.oauthSettings` (query, masked) +
  `adminOperations.updateOauthSettings` (mutation, validated + audited).
- Admin console `client/src/components/AdminOAuthSettings.tsx` (+ CSS), new admin
  navigation group, mounted in the admin render boundary.
- Contract test registered in `vitest.config.ts`.

### O2 — OIDC engine + customer routes
- `server/oauth/oidc.ts` — HMAC-signed expiring `state` (carrying the PKCE
  verifier + CSRF nonce), S256 PKCE, cached remote JWKS, authorize-URL build,
  token exchange, ID-token verification via `jose` (signature/audience/exp/issuer/
  nonce) with a userinfo fallback, and provider-claim → identity extraction.
- `server/oauth/customerLink.ts` — find-or-link-or-create: an existing identity
  link wins; otherwise a **verified** email links to the matching account; else a
  new account is created from provider facts only. Writes prefilled names,
  provisions customer controls + signup credit, and audits
  `oauth_account_created` / `oauth_account_linked`. Closed accounts are refused.
- `drizzle/0149_customer_social_identities.sql` (+ schema table) — durable
  `provider`+`subject` → `userId` links.
- `server/oauth/customerRoutes.ts` (registered in `server/_core/index.ts`) —
  `GET /api/customer/oauth/providers`, `…/:provider/start`, `…/:callback`; reuse
  the existing `setLocalSession`, device step, sign-in activity and analytics
  helpers; redirect to `/customer?oauth=complete&provider=…` on success and
  `/customer?oauth_error=…` on failure. Per-route rate limits.
- Contract test `server/oauth/oauth-signin.contract.test.ts`.

### O3 — Customer UI buttons
- `client/src/components/CustomerAuthScreen.tsx` — a gold reference-matched
  credential card with a Login / Create Account tab switch, remember-me + forgot
  row, and a "continue with" row that renders the official Google and Microsoft
  marks; each button navigates to `/api/customer/oauth/:provider/start`. Both
  providers are offered from first render (the server still fails closed).
- OAuth error surfacing: a mount effect reads `?oauth_error=…`, maps every
  server code (`provider_unavailable`, `provider_unsupported`, `state_invalid`,
  `device_blocked`, `email_unverified`, `email_unavailable`, `account_closed`,
  `signin_failed`) to neutral, non-enumerating copy, then strips the query.
- `client/src/customer-auth.css` — gold accent palette, the reference hero +
  bull/bear foreground art, and the new card-control classes.
- Contract test `client/src/customer-oauth-ui.contract.test.ts` (registered in
  `vitest.config.ts`).

### O4 — Name confirmation gate
- Migration `0150_…` adds `customer_controls.profileNameConfirmed` (default 1);
  OAuth-created accounts (already written in O2) prefill `customer_personal_details`
  names and the new column defaults to 0 so they are asked to confirm.
- `auth.me` gains `profileComplete`; `POST /api/customer/complete-profile` writes
  the names and flips the flag; `CustomerProfileGate` screen shows before the
  workspace.

### O5 — Hardening + verification
- Rate limits, audit entries, fail-closed review, email-enumeration review, full
  `pnpm check` + `pnpm test` (only the 4 known pre-existing failures), docs.
