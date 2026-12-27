# DZN Public Access Policy

This policy separates public entry points from authenticated product pages. It is intentionally conservative: hidden navigation is not enough; direct URLs must match the same access model.

## Logged-Out Visitors

Logged-out visitors may access:

- `/` Network home with the public feature explorer
- `/network` alias of Network home with existing bookmarks preserved
- `/#features`
- `/#pricing`
- `/pricing`
- `/login`
- `/signup`
- `/servers` and public server-profile routes, with redacted preview data
- `/leaderboards`, with a redacted public preview
- the public Discord invite link

Logged-out navigation must only expose the public funnel through Network, Servers, DZN Comms, Store & Vaults, pricing, Login/Signup, and Discord. The Network page combines the feature explorer and the public overview. Signed-out map and events tabs show illustrative previews. Live operational data and event standings require a session. The header keeps dashboard, stats, events, owner tools and add-server controls hidden until sign-in. Public server browsing and leaderboards may appear only as deliberately redacted previews: player detail, invite links, reviews, private saved-server controls, and other account-aware actions remain locked behind Discord login. Signed-out visitors may open the moderated Global Chat surface, but sending remains protected by Discord authentication and the live Comms feature switches. The browser-local DZN Assist may remain public because it resolves trusted guidance locally and reads the existing public leaderboard only when a visitor explicitly asks for rankings. It does not inspect accounts, send question text to a backend, track questions, or change settings. Any account-aware or generative AI runtime remains a separate release requiring explicit privacy, moderation, credential, cost, and operational controls.

Logged-out visitors are redirected to `/login?returnTo=...` before app-page rendering for:

- `/dashboard`
- `/dzn-pulse`
- `/events`
- `/player`
- `/seasons`
- `/setup`
- `/test`

Nested routes under those paths follow the same rule. Examples include `/player/profile`, `/events/suggest`, `/events/server-wars`, `/dashboard/events`, and `/setup/...`.

## Logged-In Visitors

Logged-in visitors may open the authenticated app pages above. Page visibility inside those pages still depends on the existing server ownership, role, and package checks.

Starter trial and Pro behavior must continue to come from the billing/entitlement helpers and API responses. A page redirect must not replace owner authorization, plan enforcement, Stripe webhook checks, Nitrado ownership checks, or protected API 401/403 behavior.

Free or Starter/trial accounts should see trial-safe app navigation, including the personal Player Hub, plus a clear Pro upgrade action. Pro-effective accounts should see Player Hub and Pro tools in the header. This header visibility is product guidance only; APIs and owner/product pages must continue enforcing access server-side.

Player-owned preferences, including saved/followed servers, are free logged-in player features. They must be read and written through private no-store player APIs, remain scoped to the current user, and stay out of shared public API caches.

Dashboard package visibility must follow the same split. Starter/trial users may see the normal setup, public listing, basic stats, events, billing comparison, and basic Discord posting surfaces, but any Pro-only analytics, promotion, Server VS Server hosting, or enhanced Discord post controls must read as locked or upgrade-gated. Pro-effective users may see those tools as active, while server-side entitlement checks remain authoritative.

Package copy must not imply a competitive advantage. Pro presentation, promotion, analytics, owner tooling, and private saved/followed preferences must not change leaderboard rank, K/D, score, discovery score, reviews, crowns, badges, season wins, event outcomes, or gameplay results.

## Owner Pages

`/owner` and nested owner pages remain stricter than normal logged-in pages. They must continue to require platform-owner or platform-creator authorization through the owner page functions.

## Public APIs

The homepage and public preview surfaces still need public read-only JSON. These APIs remain callable without a session unless a later high-risk access redesign explicitly changes them:

- `/api/public/servers`
- `/api/public/home-stats`
- `/api/public/server-rail`
- `/api/public/leaderboards`
- `/api/public/leaderboards/advanced`
- `/api/public/server-wars`
- `/api/events`
- `/api/events/suggestions?sort=newest&limit=5`
- `/api/dzn-pulse/config`

These APIs must keep their existing preview redaction and `Vary: Cookie` behavior where applicable. `/servers` and `/leaderboards` intentionally render those redacted public previews; all private actions and account-specific data stay behind the authenticated APIs.

Private player APIs are not public APIs. `/api/player/saved-servers` requires a logged-in Discord session, returns `private, no-store` responses, varies by Cookie, rejects mismatched `Origin` headers on mutations when present, and may only write rows owned by the current user in `player_saved_servers`.

## Production Verification

Post-merge verification should expect:

- `/` returns `200`.
- `/pricing` returns `200` with a dedicated server-rendered owner comparison and payment FAQ. The homepage only contains a short pricing teaser.
- `/servers`, public server-profile routes, and `/leaderboards` return `200` when logged out and show only their existing redacted public-preview data.
- Logged-out direct app pages such as `/player`, `/player/profile`, `/events`, `/dashboard`, `/setup`, `/dzn-pulse`, and `/seasons` return a login redirect.
- Logged-out header/navigation does not expose app/product controls, while authenticated headers show package-appropriate Starter/Pro actions.
- The dashboard sidebar shows package-aware guidance: trial-safe tools, Pro locks/upgrade prompts, or active Pro tools based on the authenticated account summary.
- Public APIs above return `200` and no unexpected 5xx.
- Owner/protected APIs such as `/api/owner/events`, `/api/billing/status`, and `/api/nitrado/services` remain `401` without authentication.
- No production D1, Stripe, Nitrado, Discord, or secrets mutation is required for this policy.
