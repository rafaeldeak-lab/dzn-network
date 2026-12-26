# DZN Comms Live Moderation Contract

Date: 2026-12-26
Status: production Comms is active; runtime and owner tools remain protected by their server-side feature flags

## Released Scope

DZN Comms supports public Global Chat and invitation-based private groups, with authenticated HTTPS reads and writes. It includes server-side message checks, five-second slow mode, a 20-message-per-minute send ceiling, idempotency receipts, reports, ten-minute safety timeouts for certain severe threats, platform-owner moderation, and a retained-message archive. Replies, forwards, edits, deletion, reactions, typing indicators, and paginated history are separate routes or UI features.

Attachments, WebSockets, Durable Objects, generative-AI moderation, analytics, tracking, billing, entitlements, gameplay rewards and competitive effects are not part of this Comms contract. No paid plan bypass exists.

## Write Contract

`POST /api/comms/messages` accepts `channelSlug`, `clientRequestId`, and `body`, with at most one of `replyTo` or `forwardFrom`. The server requires an exact same-origin browser request and a current Discord-backed DZN session. The public send path is limited to Global Chat; private sends require current membership in the exact channel. Request bodies are capped at 12,288 bytes; message bodies at 2,000 Unicode code points and 8,000 UTF-8 bytes.

The deterministic filter applies Unicode normalization, case folding, diacritic removal, and common leetspeak and punctuation handling. It evaluates severity and context rather than blocking every mild word. Everyday mild wording such as “damn”, “bloody”, and “crap” is allowed; explicit profanity, slurs, targeted abuse, sexual harassment, and threats remain blocked. It rejects external links and Discord invites, detected email addresses and UK-format phone numbers, obvious labelled credentials, token-shaped secrets, and repeated-character spam. First-party DZN links and public game server addresses remain usable. A small built-in set of greetings is translated locally to English; other chat is English-only.

The filter examines up to two recent visible messages from the same sender within ten minutes to detect phrase splitting, without carrying a previous blocked word forward to reject a later unrelated message. Certain severe threats create a ten-minute posting timeout. Message text and displayed chat names are checked before publication; an unsafe display name is shown as “DZN Player”. Rules can make mistakes, and the chat safety panel links to support for false-positive reports.

Rejected message text is not written to the DZN chat database. A keyed body digest, keyed actor/request receipt key, channel, decision and reason code are retained for up to seven days to make retries safe. Accepted messages and archive records have separate retention.

Accepted messages, quota slots and decision receipts are written in one D1 batch. Receipts and accepted-send slots use separate secret-derived actor keys and do not store the raw user ID. The receipt key is `(actor_receipt_key, channel_id, client_request_id)`. Same-key retries return the original result and a different body returns conflict. Each quota write allocates the first free slot atomically, and the receipt records the exact allocated slot while the message is active. Destructive erasure clears the message and slot association but retains the independent pseudonymous quota slot until normal retention, preserving cooldown and per-minute limits without retaining a message-to-author link. The accepted timestamp is checked against the previous accepted send to enforce a full five elapsed seconds, while bounded minute slots enforce the hard ceiling during concurrent sends.

## Reporting And Moderation

`POST /api/comms/reports` requires the current session, exact origin, an existing visible message, and an allowlisted reason. A user cannot report their own message; duplicate reports are idempotent.

`POST /api/owner/comms/moderate` requires the platform-owner allowlist. Hide, restore, delete, resolve-report and dismiss-report actions write an append-only moderation audit row in the same D1 batch as their state change. Server ownership, subscriptions and display roles do not grant Comms moderation.

Only the DZN platform owner can search the retained archive, including private groups. The archive search route currently does not require a user report first; it is intended for safety and moderation investigations and can return related messages for context. Archive searches themselves do not create a moderation audit row.

## Retention And Boundaries

Send receipts expire after seven days. Accepted messages, deleted originals and versions captured for reports may remain in the owner archive for up to thirty days from sending while archive retention is enabled. Deleting a message removes it from the conversation immediately; it does not erase a retained archive copy. The authenticated retention route erases expired message text and author links, then removes expired receipts, timeouts and old quota slots. Retention resolves any open report whose archived message has expired.

Comms reads and writes never alter billing, owner entitlements, server ownership, rankings, discovery, reviews, badges, seasons, events, Server Wars, CTF, XP, calling-card awards, profile visibility, retained exports or competitive eligibility.
