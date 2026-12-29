import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const baseMigration = read("migrations/0071_dzn_comms_live_moderation.sql");
const privacyMigration = read("migrations/0072_dzn_comms_private_rate_ledgers.sql");
const migration = `${baseMigration}\n${privacyMigration}`;
const runtime = read("functions/_lib/dzn-comms-live.ts");
const shell = read("components/comms/dzn-comms-shell.tsx");
const networkRail = read("components/comms/dzn-comms-network-rail.tsx");
const assist = read("components/comms/dzn-assist.tsx");
const deletionNotices = read("components/comms/deletion-notices.ts");
const client = read("components/comms/comms-history-client.ts");
const env = read(".env.example");
const cloudflareEnv = read("cloudflare-env.d.ts");

test("device alerts open only a validated DZN message when every tab is closed", async () => {
  const listeners = new Map(), notifications = [], opened = [];
  const origin = "https://dayz-network.com";
  const self = {
    location: { origin },
    addEventListener: (name, handler) => listeners.set(name, handler),
    registration: { showNotification: async (title, options) => notifications.push({ title, ...options }) },
    clients: { matchAll: async () => [], openWindow: async url => opened.push(url) },
  };
  runInNewContext(read("public/dzn-push.js"), { self, URL });
  assert.deepEqual([...listeners.keys()].sort(), ["notificationclick", "push"]);
  const emit = (name, event) => {
    let done;
    listeners.get(name)({ ...event, waitUntil(promise) { done = promise; } });
    return done;
  };
  for (const slug of ["global-chat", "group-01234567-89ab-cdef-0123-456789abcdef", "dm-01234567-89ab-cdef-0123-456789abcdef"]) {
    const data = { slug, id: "older-mention" };
    await emit("push", { data: { json: () => ({ ...data, body: "Never show this" }) } });
    const notification = notifications.at(-1);
    assert.ok(!JSON.stringify(notification).includes("Never show this"));
    await emit("notificationclick", { notification: { ...notification, close() {} } });
    assert.equal(opened.at(-1), origin + "/community#" + slug + "/mention/" + data.id);
  }
  for (const data of [{ slug: "//example.org", id: "test" }, { slug: "global-chat", id: "../escape" }, null]) {
    await emit("push", { data: { json: () => data } });
    await emit("notificationclick", { notification: { data, close() {} } });
  }
  assert.equal(opened.length, 3);
  assert.equal(notifications.length, 3);
});

test("live Comms implementation remains default-off and migration-gated", () => {
  assert.match(env, /^DZN_COMMS_LIVE_ENABLED=false$/m);
  assert.match(env, /^DZN_COMMS_LIVE_SCOPE=local_test$/m);
  assert.match(env, /^DZN_COMMS_LEDGER_SECRET=$/m);
  assert.match(env, /^DZN_COMMS_PRIVATE_GROUPS_ENABLED=false$/m);
  assert.match(cloudflareEnv, /DZN_COMMS_LEDGER_SECRET\?: string/);
  assert.match(cloudflareEnv, /DZN_COMMS_PRIVATE_GROUPS_ENABLED\?: string/);
  assert.match(env, /^NEXT_PUBLIC_DZN_COMMS_LIVE_UI_ENABLED=false$/m);
  assert.match(env, /^DZN_COMMS_OWNER_MODERATION_ENABLED=false$/m);
  assert.match(env, /^DZN_COMMS_OWNER_ARCHIVE_ENABLED=false$/m);
  assert.match(cloudflareEnv, /DZN_COMMS_OWNER_ARCHIVE_ENABLED\?: string/);
  assert.match(env, /^DZN_COMMS_RETENTION_ENABLED=false$/m);
  assert.ok(existsSync(new URL("functions/api/comms/messages.ts", root)));
  assert.ok(existsSync(new URL("functions/api/comms/reports.ts", root)));
  assert.ok(existsSync(new URL("functions/api/owner/comms/moderate.ts", root)));
  assert.ok(existsSync(new URL("functions/api/owner/comms/archive.ts", root)));
  assert.ok(existsSync(new URL("functions/owner/comms.ts", root)), "The owner Comms page must have a platform-owner page guard.");
  assert.ok(existsSync(new URL("scripts/test-dzn-comms-live-runtime.ts", root)));
  assert.match(migration, /Production application remains a separate release operation/);
});

test("schema supplies durable idempotency, quotas, reports, timeouts and audit", () => {
  for (const table of ["dzn_comms_send_receipts", "dzn_comms_send_slots", "dzn_comms_attempt_slots", "dzn_comms_report_slots", "dzn_comms_timeouts", "dzn_comms_reports", "dzn_comms_moderation_audit"]) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
  assert.match(migration, /UNIQUE\(actor_user_id, channel_id, client_request_id\)/);
  assert.match(migration, /accepted_at TEXT NOT NULL/);
  assert.match(migration, /actor_rate_key TEXT NOT NULL/);
  assert.match(migration, /actor_receipt_key TEXT NOT NULL/);
  assert.match(privacyMigration, /actor_attempt_key TEXT NOT NULL/);
  assert.match(privacyMigration, /dzn_comms_rate_cutover_guard/);
  assert.match(privacyMigration, /FROM dzn_comms_send_receipts\s+WHERE julianday\(expires_at\) > julianday\('now'\)/, "Privacy cutover must preserve every still-valid legacy replay and conflict decision.");
  assert.match(privacyMigration, /minute_bucket = strftime\('%Y-%m-%dT%H:%M', 'now'\)/, "Privacy cutover must reject current-minute legacy quotas.");
  assert.match(privacyMigration, /julianday\(accepted_at\) > julianday\('now', '-5 seconds'\)/, "Privacy cutover must reject a legacy slow-mode slot crossing a minute boundary.");
  assert.doesNotMatch(privacyMigration, /CREATE TABLE dzn_comms_attempt_slots_v2[\s\S]*?actor_user_id TEXT/, "The upgraded attempt ledger must not retain raw account IDs.");
  assert.match(migration, /send_rate_key TEXT/);
  assert.match(migration, /send_minute_bucket TEXT/);
  assert.match(migration, /send_slot INTEGER/);
  assert.match(migration, /CHECK\(slot BETWEEN 1 AND 20\)/);
  assert.match(migration, /CHECK\(slot BETWEEN 1 AND 30\)/);
  assert.match(migration, /CHECK\(slot BETWEEN 1 AND 10\)/);
  assert.doesNotMatch(migration, /\b(?:stripe|billing|subscription|nitrado|player_profiles|server_war|ranking|xp_award)\b/i);
});

test("send and report routes are session-bound, same-origin and bounded", () => {
  assert.match(runtime, /getSessionUser\(env, request\)/);
  assert.match(runtime, /if \(!sameOrigin\(request\)\)/);
  assert.match(runtime, /readBoundedJson<SendInput>\(request, MAX_REQUEST_BYTES\)/);
  assert.match(runtime, /MAX_BODY_CODE_POINTS = 2_000/);
  assert.match(runtime, /MAX_BODY_BYTES = 8_000/);
  assert.match(runtime, /\^\[a-z0-9-\]\{1,64\}\$/);
  assert.match(runtime, /readDznCommsPrivateGroupFlags/);
  assert.match(runtime, /membership_state = 'active'/);
  assert.match(runtime, /PRIVATE_GROUP_ACCESS_REVOKED/);
  assert.match(runtime, /FROM dzn_comms_send_receipts AS receipts[\s\S]*membership_state = 'active'/, "Private receipt replays must atomically require current exact-channel membership.");
  assert.match(runtime, /slug = 'global-chat' AND kind = 'public'/, "Only the established Global Chat may use the public send path.");
  assert.match(runtime, /: privateGroupUnavailable\(\)/, "Unknown private slugs must not reveal whether a private channel exists.");
  assert.match(runtime, /message\.kind === "private_group"[\s\S]*hasActivePrivateGroupMembership/, "Private reports must require current exact-channel membership.");
  assert.match(runtime, /privateGroupsEnabled/, "The platform-owner moderation queue must expose private reports only behind the private-group flag.");
  assert.match(runtime, /requirePlatformOwner\(env, request\)/);
  assert.match(runtime, /db\.batch\(statements\)/);
  assert.match(runtime, /channels\.slug = 'global-chat'/);
  assert.match(runtime, /keyedDigest/);
  assert.match(runtime, /rateLimitDigest/);
  assert.match(runtime, /attemptLimitDigest/);
  assert.match(runtime, /receiptDigest/);
  assert.match(runtime, /receiptDigest\(user\.id, requestId, env\.DZN_COMMS_LEDGER_SECRET!\)/, "Replay keys must be scoped to one actor and one client request using the stable Comms ledger secret.");
  assert.match(runtime, /rateLimitDigest\(user\.id, env\.DZN_COMMS_LEDGER_SECRET!\)/);
  assert.match(runtime, /attemptLimitDigest\(user\.id, env\.DZN_COMMS_LEDGER_SECRET!\)/);
  assert.doesNotMatch(runtime, /(?:receiptDigest|rateLimitDigest|attemptLimitDigest)\([^\n]+env\.SESSION_SECRET/, "Persistent ledger keys must not rotate with the login session secret.");
  assert.match(runtime, /actorId\.normalize\("NFKC"\).*requestId\.normalize\("NFKC"\)/, "Separate receipts from one actor must not share a stable join key.");
  assert.doesNotMatch(runtime, /dzn_comms_send_receipts \(id, actor_user_id/, "Receipt writes must not retain the raw account ID.");
  assert.match(runtime, /secretReady/);
  assert.match(runtime, /scope === "local_test" && localRequest/);
  assert.match(runtime, /WITH RECURSIVE slots\(slot\)/);
  assert.match(runtime, /await allocateAttemptSlot\(db, actorAttemptKey, minuteBucket\)\.run\(\)[\s\S]*const replay = await readReceipt/, "Attempt quota must be reserved before an idempotency replay can return.");
  assert.doesNotMatch(runtime, /boundedSlot/);
  assert.match(runtime, /julianday\(accepted_at\) > julianday\(\?, '-5 seconds'\)/);
  assert.match(runtime, /exactKeys\(parsed\.value, \["messageId", "reason"\]\)/);
  assert.match(runtime, /exactKeys\(parsed\.value, \["messageId", "action", "reason"\]\)/);
  assert.match(runtime, /concurrentReplay\) return error\(409, "REQUEST_ID_CONFLICT"/, "Concurrent different-body retries must preserve 409 conflict semantics.");
  assert.match(runtime, /WHERE changes\(\) > 0/, "Moderation audit rows must depend on a real state transition.");
  assert.match(runtime, /MODERATION_NO_CHANGE/, "No-op moderation must return a conflict instead of a false success.");
  assert.match(runtime, /SET message_id = NULL, send_rate_key = NULL, send_minute_bucket = NULL, send_slot = NULL/, "Destructive erasure must clear the exact receipt-to-rate-slot association.");
  assert.doesNotMatch(runtime, /DELETE FROM dzn_comms_send_slots[\s\S]{0,500}message_id/, "Destructive erasure must not refund accepted-send rate limits.");
});

test("moderation publishes only allow decisions and never stores rejected text", () => {
  assert.match(runtime, /moderated\.decision !== "allow"/);
  assert.match(runtime, /SECRET_DETECTED/);
  assert.match(runtime, /SPAM_BLOCKED/);
  assert.match(runtime, /SAFETY_TIMEOUT/);
  const rejected = runtime.slice(runtime.indexOf("async function storeRejected"));
  assert.doesNotMatch(rejected, /moderated\.body|parsed\.value\.body/);
  assert.match(runtime, /body = 'Message deleted\.'/);
});

test("browser UI polls history, posts through protected routes and stays isolated", () => {
  assert.match(shell, /window\.setInterval/);
  assert.match(shell, /sendAttemptRef/);
  assert.match(shell, /const targetChannel = payload\.channel\.slug;[\s\S]*selectedChannelRef\.current !== targetChannel[\s\S]*sendCommsMessage\(targetChannel, draft, pendingAttempt\.requestId\)/, "The composer target must match the channel represented by the visible validated payload.");
  assert.match(shell, /selectedChannelRef\.current === targetChannel[\s\S]*refreshed\.channel\.slug === targetChannel/, "A stale mutation refresh must not replace a newer channel selection.");
  assert.match(shell, /function applyReactionMutation\(messageId: string, mutation: CommsReactionMutation\)[\s\S]*messages: current\.payload\.messages\.map/, "Reaction updates must patch only the affected visible message.");
  assert.doesNotMatch(shell, /async function refreshReactions\(/, "A reaction click must not replace paginated history with the newest page.");
  assert.match(shell, /reaction\.key\.startsWith\("emoji:"\) \? reaction\.emoji : reaction\.key/, "Legacy reaction joins must retain their catalog keys while custom reactions submit validated emoji.");
  assert.match(shell, /const historyRequestGenerationRef = useRef\(0\)/, "History reads must share a monotonic request generation.");
  assert.match(shell, /const privateAccessRequestGenerationRef = useRef\(0\)/, "Private capability checks need an independent generation while an earlier page is loading.");
  assert.ok((shell.match(/const requestGeneration = \+\+historyRequestGenerationRef\.current/g) ?? []).length >= 2, "Send refreshes and earlier-history reads must both advance the shared request generation.");
  assert.ok((shell.match(/historyRequestGenerationRef\.current === requestGeneration/g) ?? []).length >= 3, "All successful history refresh paths must reject older same-channel responses.");
  assert.match(shell, /const isCurrentRequest = \(\) => retainPrivateEarlierPage[\s\S]*privateAccessRequestGenerationRef\.current === requestGeneration[\s\S]*historyRequestGenerationRef\.current === requestGeneration/, "Private capability checks must not cancel pagination while retaining a stale-response guard.");
  assert.match(shell, /!isCurrentRequest\(\)[\s\S]*selectedChannelRef\.current !== selectedChannel/, "Polling failures must not replace state after a newer same-channel request.");
  assert.match(shell, /if \(selectedChannel !== "global-chat"\) \{\s*setLoadingEarlierMessages\(false\);\s*setHistoryPageMode\("latest"\);/, "Private access recovery must reset pagination before loading Global Chat.");
  assert.match(shell, /await sendCommsMessage[\s\S]*selectedChannelRef\.current !== targetChannel\) return;\s*setLoadingEarlierMessages\(false\);\s*setHistoryPageMode\("latest"\);/, "A successful message send must release an earlier-history loading state only for its original channel.");
  assert.match(shell, /await sendCommsMessage[\s\S]*sendAttemptRef\.current = null;[\s\S]*draftsByChannelRef\.current\[targetChannel\] = "";[\s\S]*if \(selectedChannelRef\.current === targetChannel\)/, "A successful send must clear its room cache even if the reader switches rooms before completion.");
  assert.doesNotMatch(shell, /reactionAttemptRef|\bheart\b|\bboost\b|\blaugh\b|\bsalute\b|\bskull\b/, "The compact Global Chat UI must not retain a fixed reaction catalog.");
  assert.match(networkRail, /<Metric label="Registered servers" value=\{event\.registered_servers\} \/>/, "The event rail must label the verified event count as registered servers.");
  assert.doesNotMatch(networkRail, /total_participants|label="Players"/, "The event rail must not present the event API's server-registration total as a player count.");
  assert.match(shell, /Add an emoji reaction/, "The compact Global Chat UI must expose only an on-demand emoji reaction control.");
  assert.match(shell, /is typing\.\.\./, "The chat shell must provide an ephemeral Discord-style typing indicator.");
  assert.match(shell, /const TYPING_IDLE_TIMEOUT_MS = 5_000/, "Typing must stop after a short idle interval.");
  assert.match(shell, /typingLastInputAtRef\.current = Date\.now\(\)/, "Only actual composer input may refresh typing activity.");
  assert.match(shell, /const stop = \(\) => \{[\s\S]*void setCommsTyping\(channel, false\)/, "Typing cleanup must remove the server-side typing state.");
  assert.match(shell, /now - typingLastInputAtRef\.current > TYPING_IDLE_TIMEOUT_MS[\s\S]*stop\(\);/, "An idle draft must clear its typing state instead of renewing indefinitely.");
  assert.match(shell, /function selectCommsChannel\(nextChannel: string\)[\s\S]*historyRequestGenerationRef\.current \+= 1;[\s\S]*selectedChannelRef\.current = nextChannel/, "Changing channels must invalidate in-flight history reads immediately.");
  assert.match(shell, /draftsByChannelRef\.current\[currentChannel\] = draft/, "Changing rooms must retain the current unsent draft.");
  assert.match(shell, /messageRailByChannelRef\.current\[currentChannel\] = \{[\s\S]*scrollTop: log\.scrollTop/, "Changing rooms must retain the current scroll position.");
  assert.match(shell, /const DELETED_MESSAGE_NOTICE_MS = 2_000/, "A self-deletion notice must stay brief and deterministic.");
  assert.match(shell, /const \[deletionNotices, setDeletionNotices\] = useState<ReadonlyMap<string, DeletionNotice>>\(\(\) => new Map\(\)\)/, "A temporary deletion notice must remain independent of polling payloads.");
  assert.match(shell, /A newer deletion replaces any earlier placeholder,[\s\S]*deletionNoticeTimeoutsRef\.current\.clear\(\)/, "Repeated deletes must collapse to one brief public placeholder instead of stacking rows.");
  assert.match(shell, /const \[deletedMessageIds, setDeletedMessageIds\] = useState<ReadonlySet<string>>\(\(\) => new Set\(\)\)/, "A successful deletion must leave an ID-only local tombstone for late history responses.");
  assert.match(shell, /mergeDeletionNotices\(payload\.messages, deletionNotices, deletedMessageIds, payload\.channel\.slug\)/, "Rendered history must merge active notices and suppress deleted IDs in the latest channel payload.");
  assert.match(shell, /function handleMessageDeleted\(messageId: string, deletedChannelSlug: string\)/, "A completed delete must retain the channel that originally rendered the action.");
  assert.match(shell, /onMessageDeleted=\{\(messageId\) => handleMessageDeleted\(messageId, payload\.channel\.slug\)\}/, "A completed delete must not read the mutable selected channel after its request resolves.");
  assert.match(shell, /setDeletedMessageIds\(\(current\) => \{[\s\S]*next\.add\(messageId\);/, "A completed delete must suppress any late stale history row without canceling a newer channel load.");
  assert.doesNotMatch(shell, /selectedChannelRef\.current === deletedChannelSlug\) historyRequestGenerationRef\.current \+= 1/, "A completed delete must not invalidate a newer same-channel history request.");
  assert.match(deletionNotices, /function insertNoticeChronologically\(messages: CommsHistoryMessage\[\], notice: CommsHistoryMessage\)/, "A polling refresh must restore an active deletion notice to its original chronological position.");
  assert.match(deletionNotices, /function historyTimestamp\(value: string \| null\)/, "Chronological reinsertion must normalize the database timestamp formats used by history.");
  assert.match(deletionNotices, /messageTimestamp === noticeTimestamp && message\.id > notice\.id/, "Chronological reinsertion must use the history ID tie-breaker for equal timestamps.");
  assert.match(shell, /window\.setTimeout\([\s\S]*DELETED_MESSAGE_NOTICE_MS/, "A self-deletion placeholder must be removed after the bounded notice window.");
  assert.match(shell, /messages: current\.payload\.messages\.filter\(\(item\) => item\.visibility_state !== "deleted"\)/, "The expired deletion placeholders must be removed from local chat state.");
  assert.match(shell, /Message sent\. Chat history will refresh shortly\./);
  assert.match(shell, /reportCommsMessage\(message\.id\)/);
  assert.match(shell, /reportActionsEnabled = historyReady && payload\.feature_flags\.report_actions_enabled/, "Report controls must require the verified server capability response.");
  assert.match(shell, /sendingEnabled = historyReady && payload\.feature_flags\.sending_enabled/, "Composer controls must require the verified server capability response.");
  assert.match(shell, /message: payload\.feature_flags\.sending_enabled \? `\$\{payload\.channel\.name\} is live/, "Read-only history must not claim chat is live before the server enables sending.");
  assert.match(shell, /Report received\./);
  assert.match(shell, /Report failed\. Try again\./);
  assert.match(shell, /statusCopy\(history\.status, sendingEnabled\)/, "The live status label must use the verified server capability response.");
  assert.match(client, /"\/api\/comms\/messages"/);
  assert.match(client, /"\/api\/comms\/reports"/);
  assert.match(client, /setTimeout\(\(\) => controller\.abort\(\), COMMS_HISTORY_TIMEOUT_MS\)/, "Send and report mutations must have a bounded abort timeout.");
  assert.match(client, /body: JSON\.stringify\(body\), signal: controller\.signal/, "Every mutation request must carry the timeout signal.");
  assert.match(runtime, /CHAT_STORAGE_UNAVAILABLE/);
  assert.match(runtime, /REPORT_STORAGE_UNAVAILABLE/);
  assert.match(runtime, /julianday\(expires_at\) > julianday\('now'\)/, "Expired idempotency receipts must not replay forever.");
  assert.match(runtime, /DELETE FROM dzn_comms_send_receipts[^\n]+julianday\(expires_at\) <= julianday\('now'\)/, "An exact expired receipt must be replaceable atomically.");
  assert.match(runtime, /host === "\[::1\]"/, "Local activation must accept WHATWG bracketed IPv6 loopback hosts.");
  assert.match(shell, /current\.status === "ready"[\s\S]*last received messages/, "A failed poll after a successful load must preserve real history.");
  assert.match(shell, /const CAPABILITY_PROBE_RETRY_LIMIT = 3/, "A failed initial capability probe must retry without relying on a browser reload.");
  assert.match(shell, /poller === undefined && capabilityProbeRetries < CAPABILITY_PROBE_RETRY_LIMIT[\s\S]*window\.setTimeout\(\(\) => void refresh\(\), CAPABILITY_PROBE_RETRY_DELAY_MS\)/, "Capability retries must remain bounded and must not turn public read-only history into a permanent polling loop.");
  assert.match(assist, /const interactionLocked = busy \|\| !localHistoryReady/, "Assist interactions must remain disabled until local history restoration completes.");
  assert.match(assist, /if \(!text \|\| interactionLocked\) return;/, "Assist requests must not begin before history restoration completes.");
  assert.match(assist, /if \(!localHistoryReady\) return;[\s\S]*requestRef\.current \+= 1;/, "The clear action must not race local history restoration.");
  assert.match(assist, /disabled=\{interactionLocked\}/, "Visible Assist prompt actions must respect the history restoration lock.");
  assert.doesNotMatch(runtime + shell + client, /STRIPE_SECRET|DZN_LIVE_CHECKOUT_ENABLED|NITRADO_TOKEN|DISCORD_BOT_TOKEN|WebSocket|DurableObject|OPENAI_API_KEY/);
});
