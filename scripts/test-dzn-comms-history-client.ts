import "./fixtures/comms-css";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addCommsReaction, COMMS_HISTORY_MAX_BYTES, loadCommsHistory, parseCommsHistory, removeCommsReaction, sendCommsMessage } from "../components/comms/comms-history-client";
import { recentVisibleSpeakers } from "../components/comms/dzn-comms-shell";
import { parseDznAssistLocalHistory, selectCompletedDznAssistLocalHistoryTurns, serializeDznAssistLocalHistory } from "../lib/dzn-assist-local-history";
import { commsHistoryFixture } from "./fixtures/comms-history";

const encoder = new TextEncoder();
const jsonResponse = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const load = (fetcher: typeof fetch, signal = new AbortController().signal, timeoutMs = 250) => loadCommsHistory(signal, { fetcher, timeoutMs });
type MutableFixture = Omit<ReturnType<typeof commsHistoryFixture>, "channel" | "access" | "available_channels"> & {
  channel: { slug: string; kind: "public" | "private_group"; name: string; description: string | null; visibility: "public" | "private_group" };
  access: { public_channel: boolean; private_group_membership_required: boolean; current_user_member_role: "owner" | "moderator" | "member" | null };
  available_channels: Array<{ slug: string; kind: "public" | "private_group"; name: string; description: string | null; visibility: "public" | "private_group"; current_user_member_role: "owner" | "moderator" | "member" | null }>;
};
const mutableFixture = () => commsHistoryFixture() as unknown as MutableFixture;

test("accepts the current Global Chat projection and strips unknown properties at each level", () => {
  const input = commsHistoryFixture();
  Object.assign(input, { secret: "private" }); Object.assign(input.channel, { owner_id: "private" });
  Object.assign(input.messages[0], { author_id: "private", raw_body: "private" });
  const parsed = parseCommsHistory(input);
  assert.equal(parsed.messages[0].body, "Local history fixture");
  assert.equal("secret" in parsed, false); assert.equal("owner_id" in parsed.channel, false);
  assert.equal("author_id" in parsed.messages[0], false); assert.equal("raw_body" in parsed.messages[0], false);
});

test("projects only consent-safe same-origin profile routes for a visible message", () => {
  const input = commsHistoryFixture();
  Object.assign(input.messages[0], {
    author_avatar_url: "/api/public/players/visible-player/avatar",
    author_public_profile_url: "/players/visible-player",
  });
  const parsed = parseCommsHistory(input);
  assert.equal(parsed.messages[0].author_avatar_url, "/api/public/players/visible-player/avatar");
  assert.equal(parsed.messages[0].author_public_profile_url, "/players/visible-player");

  const hidden = commsHistoryFixture();
  Object.assign(hidden.messages[0], { visibility_state: "hidden", author_avatar_url: "/api/public/players/visible-player/avatar", author_public_profile_url: "/players/visible-player" });
  assert.equal(parseCommsHistory(hidden).messages[0].author_avatar_url, undefined);
  assert.equal(parseCommsHistory(hidden).messages[0].author_public_profile_url, undefined);

  for (const unsafeUrl of [
    "https://cdn.discordapp.com/avatars/123456789012345678/avatar_hash.webp",
    "https://example.test/avatar.webp",
    "/api/public/players/../avatar",
    "/api/public/players/visible-player/avatar?size=128",
  ]) {
    const untrusted = commsHistoryFixture();
    Object.assign(untrusted.messages[0], { author_avatar_url: unsafeUrl });
    assert.equal(parseCommsHistory(untrusted).messages[0].author_avatar_url, undefined);
  }

  for (const unsafeUrl of ["https://example.test/players/visible-player", "//example.test/players/visible-player", "/players/../private", "/players/visible-player?next=1"]) {
    const untrusted = commsHistoryFixture();
    Object.assign(untrusted.messages[0], { author_public_profile_url: unsafeUrl });
    assert.equal(parseCommsHistory(untrusted).messages[0].author_public_profile_url, undefined);
  }
});

test("selects the latest distinct visible speakers while keeping their display order chronological", () => {
  const message = (id: string, author: string, visibility_state: "visible" | "hidden" = "visible") => ({
    ...parseCommsHistory(commsHistoryFixture()).messages[0],
    id,
    author_display_name: author,
    visibility_state,
  });
  const speakers = recentVisibleSpeakers([
    message("older-raven", "Raven"),
    message("ash", "Ash"),
    message("newer-raven", "Raven"),
    message("hidden-echo", "Echo", "hidden"),
    message("echo", "Echo"),
  ]);
  assert.deepEqual(speakers.map((row) => row.author_display_name), ["Ash", "Raven", "Echo"]);
});

test("accepts only a membership-scoped private group projection", async () => {
  const input = mutableFixture();
  Object.assign(input.channel, { slug: "pandora-squad", kind: "private_group", name: "Pandora Squad", visibility: "private_group" });
  Object.assign(input.access, { public_channel: false, private_group_membership_required: true, current_user_member_role: "member" });
  input.available_channels.push({
    slug: "pandora-squad", kind: "private_group", name: "Pandora Squad", description: "Members only",
    visibility: "private_group", current_user_member_role: "member",
  });
  input.feature_flags.private_groups_enabled = true;
  const parsed = parseCommsHistory(input);
  assert.equal(parsed.channel.slug, "pandora-squad");
  assert.equal(parsed.access.current_user_member_role, "member");
  assert.deepEqual(parsed.available_channels.map((channel) => channel.slug), ["global-chat", "pandora-squad"]);

  let requested = "";
  await loadCommsHistory(new AbortController().signal, {
    channelSlug: "pandora-squad",
    fetcher: async (url) => { requested = String(url); return jsonResponse(input); },
  });
  assert.equal(requested, "/api/comms/message-history?channel=pandora-squad&limit=30");
});

test("requests an earlier Comms page only with a validated opaque cursor", async () => {
  const cursor = "YXJyYXktdGllLTAwMDE";
  let requested = "";
  await loadCommsHistory(new AbortController().signal, {
    cursor,
    fetcher: async (url) => { requested = String(url); return jsonResponse(commsHistoryFixture()); },
  });
  assert.equal(requested, `/api/comms/message-history?channel=global-chat&limit=30&cursor=${cursor}`);
  await assert.rejects(loadCommsHistory(new AbortController().signal, {
    cursor: "not+a+cursor",
    fetcher: async () => jsonResponse(commsHistoryFixture()),
  }));
});

test("persists only bounded DZN Assist transcript text and reconstructable reply context locally", () => {
  const serialized = serializeDznAssistLocalHistory([
    { role: "visitor", text: "How do I add my server?" },
    { role: "assist", text: "Open the server setup route.", guideIds: ["server-setup"], replyKind: "guidance" },
    { role: "assist", text: "Live rankings", replyKind: "ranking" },
    { role: "assist", text: "Transient public ranking rows are not saved." },
  ]);
  assert.ok(serialized);
  assert.deepEqual(parseDznAssistLocalHistory(JSON.parse(serialized ?? "{}")), [
    { id: "dzn-assist-history-1", role: "visitor", text: "How do I add my server?" },
    { id: "dzn-assist-history-2", role: "assist", text: "Open the server setup route.", guideIds: ["server-setup"], replyKind: "guidance" },
    { id: "dzn-assist-history-3", role: "assist", text: "Live rankings", replyKind: "ranking" },
  ]);
  assert.deepEqual(parseDznAssistLocalHistory({ version: 2, messages: [{ role: "visitor", text: "x", guideIds: ["unsafe/id"] }] }), []);
  assert.deepEqual(parseDznAssistLocalHistory({ version: 2, messages: [{ role: "assist", text: "x" }] }), []);
  assert.equal(serializeDznAssistLocalHistory([
    { role: "visitor", text: "password is private", excludeFromLocalHistory: true },
    { role: "assist", text: "Use private support.", replyKind: "boundary", excludeFromLocalHistory: true },
  ]), null);
  const retainedHistory = serializeDznAssistLocalHistory([
    { role: "visitor", text: "Earlier safe question" },
    { role: "assist", text: "Earlier safe answer", replyKind: "guidance" },
    ...Array.from({ length: 40 }, (_, index) => ({
      role: "visitor" as const,
      text: `Sensitive question ${index + 1}`,
      excludeFromLocalHistory: true,
    })),
  ]);
  assert.deepEqual(parseDznAssistLocalHistory(JSON.parse(retainedHistory ?? "{}")), [
    { id: "dzn-assist-history-1", role: "visitor", text: "Earlier safe question" },
    { id: "dzn-assist-history-2", role: "assist", text: "Earlier safe answer", replyKind: "guidance" },
  ]);
  assert.deepEqual(selectCompletedDznAssistLocalHistoryTurns([
    { role: "visitor", text: "Completed question" },
    { role: "assist", text: "Completed answer", replyKind: "guidance" },
    { role: "visitor", text: "Unanswered question" },
  ]), [
    { role: "visitor", text: "Completed question" },
    { role: "assist", text: "Completed answer", replyKind: "guidance" },
  ]);
  assert.equal(serializeDznAssistLocalHistory([]), null);
});

test("rejects unlisted, duplicate, role-mismatched or disabled private channel projections", () => {
  const privateFixture = () => {
    const input = mutableFixture();
    Object.assign(input.channel, { slug: "pandora-squad", kind: "private_group", name: "Pandora Squad", visibility: "private_group" });
    Object.assign(input.access, { public_channel: false, private_group_membership_required: true, current_user_member_role: "member" });
    input.available_channels.push({ slug: "pandora-squad", kind: "private_group", name: "Pandora Squad", description: null, visibility: "private_group", current_user_member_role: "member" });
    input.feature_flags.private_groups_enabled = true;
    return input;
  };
  const unlisted = privateFixture(); unlisted.available_channels.pop(); assert.throws(() => parseCommsHistory(unlisted));
  const duplicate = privateFixture(); duplicate.available_channels.push({ ...duplicate.available_channels[1] }); assert.throws(() => parseCommsHistory(duplicate));
  const roleMismatch = privateFixture(); roleMismatch.available_channels[1].current_user_member_role = "owner"; assert.throws(() => parseCommsHistory(roleMismatch));
  const disabled = privateFixture(); disabled.feature_flags.private_groups_enabled = false; assert.throws(() => parseCommsHistory(disabled));
});

for (const [name, mutate] of Object.entries({
  channel: (x: ReturnType<typeof commsHistoryFixture>) => { x.channel.slug = "another-channel"; },
  privateChannel: x => { x.channel.kind = "private_group"; x.channel.visibility = "private_group"; },
  membership: x => { x.access.private_group_membership_required = true; },
  publicAccess: x => { x.access.public_channel = false; },
  sending: x => { x.feature_flags.sending_enabled = true; },
  reactionWriteWithoutRead: x => { x.feature_flags.reactions_write_enabled = true; },
  routeOff: x => { x.feature_flags.route_enabled = false; },
  unsafe: x => { x.messages[0].public_safe = false; },
  mutable: x => { x.messages[0].read_only = false; },
  expired: x => { x.messages[0].visibility_state = "expired"; },
  duplicateId: x => { x.messages.push({ ...x.messages[0] }); },
  oversizedBody: x => { x.messages[0].body = "x".repeat(2_001); },
  oversizedAuthor: x => { x.messages[0].author_display_name = "x".repeat(61); },
  invalidTime: x => { x.messages[0].created_at = "not a time"; },
  tooManyRows: x => { x.messages = Array.from({ length: 31 }, (_, i) => ({ ...x.messages[0], id: String(i) })); },
  duplicateBoundary: x => { x.fairness_boundary.push(x.fairness_boundary[0]); },
  missingCursor: x => { x.page.has_more = true; },
  unexpectedCursor: x => { x.page.next_cursor = "opaque_123"; },
  malformedCursor: x => { x.page.next_cursor = "not+a+cursor"; x.page.has_more = true; },
} satisfies Record<string, (input: ReturnType<typeof commsHistoryFixture>) => void>)) {
  test(`rejects ${name}`, () => { const input = commsHistoryFixture(); mutate(input); assert.throws(() => parseCommsHistory(input)); });
}

test("accepts, bounds and projects reaction-enabled history", async () => {
  const input = commsHistoryFixture();
  input.feature_flags.reactions_enabled = true;
  Object.assign(input.messages[0], { reactions: {
    revision: "2026-09-28T06:00:00.000Z",
    available_reactions: [
      { key: "heart", emoji: "\u{1F49C}", label: "Heart" }, { key: "boost", emoji: "\u{1F680}", label: "Boost" },
      { key: "laugh", emoji: "\u{1F602}", label: "Laugh" }, { key: "salute", emoji: "\u{1FAE1}", label: "Salute" },
      { key: "fire", emoji: "\u{1F525}", label: "Fire" }, { key: "skull", emoji: "\u{1F480}", label: "Skull" },
    ],
    counts: [{ key: "heart", emoji: "\u{1F49C}", label: "Heart", count: 2, current_user_reacted: true }],
    private_actor_ids: ["must not pass through"],
  } });
  const parsed = parseCommsHistory(input);
  assert.equal(parsed.feature_flags.reactions_enabled, true);
  assert.equal(parsed.feature_flags.reactions_write_enabled, false);
  assert.deepEqual(parsed.messages[0].reactions?.counts, [
    { key: "heart", emoji: "\u{1F49C}", label: "Heart", count: 2, current_user_reacted: true },
  ]);
  assert.equal("private_actor_ids" in (parsed.messages[0].reactions as object), false);
  const loaded = await load(async () => jsonResponse(input));
  assert.equal(loaded.messages[0].body, "Local history fixture");
  assert.equal(loaded.messages[0].reactions?.counts[0]?.count, 2);
});

test("rejects malformed or misplaced reaction projections", () => {
  const malformed = commsHistoryFixture(); malformed.feature_flags.reactions_enabled = true;
  Object.assign(malformed.messages[0], { reactions: { revision: "emoji-reaction", available_reactions: [], counts: [{ key: "emoji:1f44d", emoji: "not-an-emoji", label: "Emoji", count: 1, current_user_reacted: false }] } });
  assert.throws(() => parseCommsHistory(malformed));
  const disabled = commsHistoryFixture(); Object.assign(disabled.messages[0], { reactions: {} });
  assert.throws(() => parseCommsHistory(disabled));
});

test("accepts a server-validated custom emoji only when the capability is enabled", () => {
  const input = commsHistoryFixture();
  input.feature_flags.reactions_enabled = true;
  input.feature_flags.reactions_write_enabled = true;
  input.feature_flags.reactions_custom_emoji_enabled = true;
  input.feature_flags.reactions_custom_emoji_write_enabled = true;
  Object.assign(input.messages[0], { reactions: {
    revision: "emoji-reaction", available_reactions: [],
    counts: [{ key: "emoji:1f44d-1f3fd", emoji: "👍🏽", label: "Emoji", count: 1, current_user_reacted: true }],
  } });
  assert.deepEqual(parseCommsHistory(input).messages[0].reactions?.counts, [
    { key: "emoji:1f44d-1f3fd", emoji: "👍🏽", label: "Emoji", count: 1, current_user_reacted: true },
  ]);
  input.feature_flags.reactions_custom_emoji_enabled = false;
  assert.throws(() => parseCommsHistory(input));
});

test("sends bounded own-reaction add and remove requests", async () => {
  const originalFetch = globalThis.fetch;
  const requests: { url: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (url, options) => {
    requests.push({ url: String(url), method: String(options?.method), body: JSON.parse(String(options?.body)) });
    assert.equal(options?.credentials, "include"); assert.equal(options?.redirect, "error");
    const isAdd = options?.method === "POST";
    return jsonResponse({
      ok: true,
      revision: isAdd ? "reaction-revision-add" : "reaction-revision-remove",
      reaction: { key: "heart", emoji: "\u{1F49C}", label: "Heart", count: isAdd ? 1 : 0, current_user_reacted: isAdd },
    });
  }) as typeof fetch;
  try {
    const added = await addCommsReaction("message/one", "heart", "reaction-client-0001");
    const removed = await removeCommsReaction("message/one", "heart", "reaction-client-0002");
    assert.equal(added.reaction.count, 1);
    assert.equal(added.reaction.current_user_reacted, true);
    assert.equal(removed.reaction.count, 0);
    assert.equal(removed.reaction.current_user_reacted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(requests, [
    { url: "/api/comms/messages/message%2Fone/reactions", method: "POST", body: { reactionKey: "heart", clientMutationId: "reaction-client-0001" } },
    { url: "/api/comms/messages/message%2Fone/reactions/heart", method: "DELETE", body: { clientMutationId: "reaction-client-0002" } },
  ]);
});

test("sends messages only to a validated selected channel slug", async () => {
  const originalFetch = globalThis.fetch;
  let body: unknown;
  globalThis.fetch = (async (_url, options) => {
    body = JSON.parse(String(options?.body));
    return jsonResponse({ ok: true });
  }) as typeof fetch;
  try {
    await sendCommsMessage("pandora-squad", "Hello group", "message-client-0001");
    await assert.rejects(sendCommsMessage("../billing", "No", "message-client-0002"));
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(body, { channelSlug: "pandora-squad", clientRequestId: "message-client-0001", body: "Hello group" });
});

test("rejects malformed nested collections and primitives without reaching the UI", () => {
  for (const key of ["channel", "access", "messages", "page", "feature_flags", "fairness_boundary"]) {
    for (const value of [null, "invalid", 7, true, {}]) {
      assert.throws(() => parseCommsHistory({ ...commsHistoryFixture(), [key]: value }), `${key}: ${JSON.stringify(value)}`);
    }
  }
  for (const value of [null, false, 12, [], "payload"]) assert.throws(() => parseCommsHistory(value));
});

test("masks non-visible author and body even if the response incorrectly supplies raw text", () => {
  for (const state of ["hidden", "deleted", "quarantined"]) {
    const input = commsHistoryFixture();
    Object.assign(input.messages[0], { visibility_state: state, body: "sensitive text", author_display_name: "sensitive author" });
    const row = parseCommsHistory(input).messages[0];
    assert.equal(row.author_display_name, "DZN Safety"); assert.equal(row.author_role_label, "System");
    assert.doesNotMatch(JSON.stringify(row), /sensitive/);
  }
});

test("accepts full Unicode and worst-case JSON-escaped pages within the bounded contract", async () => {
  for (const character of ["\u4e2d", "\ud800", "😀"]) {
    const input = commsHistoryFixture();
    input.messages = Array.from({ length: 30 }, (_, index) => ({ ...input.messages[0],
      id: character.repeat(117) + index, body: character.repeat(2_000),
      author_display_name: character.repeat(60), author_role_label: character.repeat(24) }));
    input.fairness_boundary = Array.from({ length: 8 }, (_, index) => character.repeat(999) + index);
    const bytes = encoder.encode(JSON.stringify(input));
    assert.ok(bytes.byteLength > 128_000); assert.ok(bytes.byteLength < COMMS_HISTORY_MAX_BYTES);
    const loaded = await load(async () => jsonResponse(input));
    assert.equal(loaded.messages.length, 30); assert.equal(loaded.messages[0].body, character.repeat(2_000));
  }
});

test("makes exactly one same-origin GET, no-store with session cookies and cancellation", async () => {
  let requests = 0;
  const result = await load(async (url, options) => {
    requests++; assert.equal(url, "/api/comms/message-history?channel=global-chat&limit=30");
    assert.equal(options?.method, "GET"); assert.equal(options?.cache, "no-store"); assert.equal(options?.credentials, "include");
    assert.equal(options?.redirect, "error");
    assert.ok(options?.signal instanceof AbortSignal);
    return jsonResponse(commsHistoryFixture());
  });
  assert.equal(requests, 1); assert.equal(result.messages.length, 1);
});

test("refuses auth errors, HTML, invalid JSON and invalid UTF-8", async () => {
  for (const response of [new Response("denied", { status: 401 }), new Response("denied", { status: 403 }), new Response("<html>"),
    new Response("bad", { headers: { "content-type": "application/json" } }),
    new Response(new Uint8Array([0xff]), { headers: { "content-type": "application/json" } })]) {
    await assert.rejects(load(async () => response));
  }
});

test("rejects an oversized declared body without consuming the stream", async () => {
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  await assert.rejects(load(async () => new Response(body, { headers: { "content-type": "application/json", "content-length": String(COMMS_HISTORY_MAX_BYTES + 1) } })));
  assert.equal(cancelled, true);
});

test("caps actual UTF-8 bytes for chunked responses despite a false small length", async () => {
  let cancelled = false;
  const body = new ReadableStream({ start(controller) {
    for (let i = 0; i <= Math.ceil(COMMS_HISTORY_MAX_BYTES / 32_000); i++) controller.enqueue(encoder.encode("\u00e9".repeat(16_000)));
  }, cancel() { cancelled = true; } });
  await assert.rejects(load(async () => new Response(body, { headers: { "content-type": "application/json", "content-length": "1" } })));
  assert.equal(cancelled, true);
});

test("decodes multibyte characters split between chunks", async () => {
  const input = commsHistoryFixture(); input.messages[0].body = "caf\u00e9";
  const bytes = encoder.encode(JSON.stringify(input));
  const response = new Response(new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close();
  } }), { headers: { "content-type": "application/json; charset=utf-8" } });
  assert.equal((await load(async () => response)).messages[0].body, "caf\u00e9");
});

test("times out before headers even when a fetch implementation ignores abort", async () => {
  let signal: AbortSignal | null | undefined;
  await assert.rejects(load(async (_, options) => { signal = options?.signal; return new Promise<Response>(() => undefined); }, undefined, 20));
  assert.equal(signal?.aborted, true);
});

test("times out and cancels a stalled response body after headers", async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/json" } });
  await assert.rejects(load(async () => response, undefined, 20));
  assert.equal(cancelled, true);
});

test("unmount abort cancels in-flight reads and already-aborted signals do not fetch", async () => {
  const controller = new AbortController(); let cancelled = false;
  const request = load(async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/json" } }), controller.signal);
  await new Promise(resolve => setTimeout(resolve, 5)); controller.abort();
  await assert.rejects(request); assert.equal(cancelled, true);
  let fetched = false;
  await assert.rejects(load(async () => { fetched = true; return jsonResponse(commsHistoryFixture()); }, controller.signal));
  assert.equal(fetched, false);
});
