import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { testPlayerHubProfileState } from "./test-player-hub-profile-state";

const route = readFileSync("functions/api/player/hub.ts", "utf8");
const statBridge = readFileSync("functions/_lib/player-stat-bridge.ts", "utf8");
const playerHome = readFileSync("components/player/player-home.tsx", "utf8");
const profileQa = readFileSync("scripts/qa-player-hub-profile-state.mjs", "utf8");
const platformSpec = readFileSync("docs/DZN_PLAYER_OWNER_PLATFORM_SPEC.md", "utf8");
const packageJson = readFileSync("package.json", "utf8");

assert.match(route, /readPlayerProfileProgression/, "Player Hub must build a private profile/progression read model.");
assert.match(route, /profile_summary: profileProgression\.profileSummary/, "Player Hub payload must expose a profile summary.");
assert.match(route, /progression_summary: profileProgression\.progressionSummary/, "Player Hub payload must expose a progression summary.");
assert.match(route, /readTrustedPlayerGameplayAggregate/, "Player Hub profile/progression summary must use the shared trusted stat bridge.");
assert.match(route, /readTrustedPlayerFeaturedServer/, "Player Hub featured server summary must use the shared trusted stat bridge.");
assert.match(statBridge, /FROM player_profiles/, "Profile/progression summary may read existing gameplay profile rows.");
assert.match(statBridge, /player_profiles\.discord_id = \?/, "Profile/progression summary must be scoped to the current Discord user.");
assert.match(statBridge, /kill_events\.killer_id = trusted_public_player_profiles\.player_id/, "Profile/progression summary must mirror leaderboard kill rows through the per-server player ID bridge.");
assert.match(statBridge, /kill_events\.victim_id = trusted_public_player_profiles\.player_id/, "Profile/progression summary must mirror leaderboard death rows through the per-server player ID bridge.");
assert.doesNotMatch(statBridge, /lower\([^)]*(?:player_name|killer_name|victim_name)|(?:player_profiles\.player_name|kill_events\.killer_name|kill_events\.victim_name)\s*=/i, "Profile/progression summary must not attach gameplay rows by ambiguous public names.");
assert.match(route, /WHERE preferences\.user_id = \?/, "Saved publishing state must be scoped to the current account.");
assert.match(route, /row\.status === "active" && row\.handle/, "Only an existing active public handle may be offered.");
assert.doesNotMatch(route, /ensureCurrentPublicProfileHandle/, "A hub read must never create or activate a public handle.");
assert.match(route, /future_earned_runtime/, "XP, challenge, and calling-card runtime must remain future earned systems.");
assert.match(route, /private: true/, "Profile/progression payload must carry private flags.");
assert.match(route, /presentation_only: true/, "Profile/progression payload must carry presentation-only flags.");
assert.match(route, /privateNoStoreHeaders\(\)/, "Profile/progression payload must be delivered as private no-store data.");
assert.doesNotMatch(route, /\b(?:INSERT INTO|UPDATE\s+[a-z_]+|DELETE FROM)\b/i, "Profile/progression route work must not add SQL writes.");
assert.doesNotMatch(
  route,
  /\b(?:STRIPE|checkout_session|checkout\.session|nitrado_connections|account_entitlements|supporter_cards|earned_spins|spin_ledger|wheel_cooldowns|server_reviews|review_score|badge_awards|user_badges|dzn_season|server_war_events|ctf_tournaments|xp_award|calling_card_awards|dynamic_visibility_score|network_rank|profile_privacy|profile_visibility|public_handle)\b/i,
  "Profile/progression summary must stay out of payment, owner, review, award, privacy-publication, and competitive systems.",
);
assert.doesNotMatch(
  statBridge,
  /\b(?:STRIPE|checkout_session|checkout\.session|nitrado_connections|account_entitlements|supporter_cards|earned_spins|spin_ledger|wheel_cooldowns|server_reviews|review_score|badge_awards|user_badges|dzn_season|server_war_events|ctf_tournaments|xp_award|calling_card_awards|dynamic_visibility_score|network_rank|profile_privacy|profile_visibility|public_handle|INSERT\s+INTO|UPDATE\s+[a-z_]+|DELETE\s+FROM)\b/i,
  "Trusted profile/stat bridge must stay read-only and out of payment, owner, review, award, privacy-publication, and competitive systems.",
);

assert.match(playerHome, /My Profile/, "Player Hub UI must render the profile panel.");
assert.match(playerHome, /My Player Stats/, "Player Hub UI must render current-user statistics.");
assert.match(playerHome, /import \{ publicMapLabel \} from "@\/lib\/showcase-labels";/, "Player Hub must use the shared public-friendly map label formatter.");
assert.match(playerHome, /publicMapLabel\(server\.map_name\)/, "Followed server cards must not expose raw DayZ mission identifiers.");
assert.match(playerHome, /publicMapLabel\(progression\.featured_server\.map_name\)/, "Featured player server details must not expose raw DayZ mission identifiers.");
assert.match(playerHome, /aria-label="Player statistics"/, "Player Hub stats must be labelled as the player's aggregate stats.");
assert.match(playerHome, /CompactStat label="Total deaths"/, "Player Hub must distinguish total recorded deaths from leaderboard PvP deaths.");
assert.match(playerHome, /Ranked K\/D counts PvP deaths and suicides. Natural deaths do not affect K\/D/, "Player Hub must explain the leaderboard death scope.");
assert.match(playerHome, /profile\.public_profile_status === "published" && profile\.public_profile_href/, "Public view actions require a confirmed published profile.");
assert.match(playerHome, /hasStats && progression\.gameplay_totals\.kills !== null/, "Missing totals must not display as zero activity.");
assert.match(playerHome, /onSaved=\{refreshProfileSummary\}/, "Saving privacy settings must refresh the hub summary.");
assert.match(playerHome, /profileRefreshKey/, "Updated settings must trigger a cancellable hub refresh.");
assert.match(playerHome, /id="game-account"/, "The game account action must have a real destination.");
assert.match(playerHome, /ProfileWorkspaceNavigation/, "The profile route must use compact section navigation.");
assert.match(playerHome, /authState\.status === "loading" \? \(\s*<div role="status"[^>]*>\s*Checking your Discord session/, "Checking an existing session must show a loading state before signed-out controls.");
assert.match(playerHome, /authState\.status === "loading" \? null : \(\s*<LoggedOutHubPreview \/>/, "Signed-out preview must wait until the session check finishes.");
assert.match(playerHome, /Overview/, "The profile workspace must expose an overview section.");
assert.match(playerHome, /Game Stats/, "The profile workspace must expose game-stat linking without a long-page hunt.");
assert.match(playerHome, /Privacy & Sharing/, "The profile workspace must expose privacy and sharing controls.");
assert.match(playerHome, /hidden=\{activeProfileSection !== "profile-summary"\}/, "The profile workspace must show only one primary section at a time.");
assert.match(playerHome, /visitedProfileSections\.has\("game-account"\)/, "The profile workspace must preserve a visited game-link form while it is hidden.");
assert.match(profileQa, /Switching sections must preserve an in-progress link request/, "Rendered QA must protect game-link drafts across profile navigation.");
assert.match(playerHome, /activeProfileSection === section && window\.location\.hash === sectionHash/, "Selecting the active profile section must not add duplicate history entries.");
assert.match(playerHome, /overflow-x-clip/, "The page shell must preserve sticky profile navigation without horizontal overflow.");
assert.match(profileQa, /page shell must not trap sticky profile navigation/, "Rendered QA must protect the sticky profile navigation contract.");
assert.match(profileQa, /selected section must start below the sticky navigation/, "Rendered QA must reject section content hidden under the sticky navigation.");
assert.match(profileQa, /Hash-only Back navigation must not leave page progress active/, "Rendered QA must reject a stuck page-progress indicator after section history traversal.");
assert.match(playerHome, /mode === "home"/, "The full dashboard panels must remain on the Player Hub route.");
assert.match(playerHome, /section \?\? "profile-summary"/, "Clearing or invalidating the profile hash must restore Overview.");
assert.match(playerHome, /setProfileReturnTo\(section \? `\/player\/profile#\$\{section\}` : "\/player\/profile"\)/, "Discord login must preserve a recognized profile deep link.");
assert.doesNotMatch(playerHome, /dedicated profile privacy slices|Current Profile Signals|This profile summary is private and read-only/, "The summary must not expose internal development wording.");
assert.match(playerHome, /progression\.tracks\.map/, "Player Hub UI must render earned progression track readiness.");
assert.match(playerHome, /future_earned_runtime/, "Player Hub UI must keep earned progression runtime marked as future.");
assert.match(playerHome, /Owner Setup Stays Gated/, "Player Hub UI must keep owner setup separated.");
assert.match(playerHome, /\/pricing\?intent=owner_setup&returnTo=%2Fsetup/, "Player Hub owner action must remain routed through pricing.");
assert.doesNotMatch(playerHome, /\b(?:sendBeacon|analytics|localStorage|sessionStorage)\b/i, "Player Hub profile/progression UI must not add tracking or browser storage.");
assert.doesNotMatch(playerHome, /fetch\([^)]*(?:checkout|STRIPE|nitrado_connections|account_entitlements|supporter_cards|earned_spins|spin_ledger|wheel_cooldowns)/i, "Player Hub profile/progression UI must not call Store/payment/owner runtime routes.");

assert.match(platformSpec, /Player Hub profile\/progression entry-point real-data polish/i, "Master spec must track the profile/progression slice.");
assert.match(platformSpec, /read-only current-user profile\/progression summary/i, "Master spec must describe the read-only summary contract.");
assert.match(platformSpec, /does not publish public profile handles/i, "Master spec must preserve the public profile privacy boundary.");
assert.match(packageJson, /"test:player-hub-profile-progression": "tsx scripts\/test-player-hub-profile-progression\.ts"/, "Dedicated Player Hub profile/progression test script must be registered.");

console.log("Player Hub profile/progression guardrail tests passed.");
testPlayerHubProfileState().catch((error) => { console.error(error); process.exitCode = 1; });
