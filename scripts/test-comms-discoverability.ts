import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readSource(path: string) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n");
}

const layoutSource = readSource("app/layout.tsx");
const communityPageSource = readSource("app/community/page.tsx");
const globalStylesSource = readSource("app/globals.css");
const headerSource = readSource("components/site-header.tsx");
const launcherSource = readSource("components/comms/dzn-comms-launcher.tsx");
const navigationStyles = readSource("app/dzn-navigation.css");
const commsSource = readSource("components/comms/dzn-comms-shell.tsx");
const chatStyles = readSource("components/comms/chat.module.css");
for (const drawer of ["rooms", "activity"]) {
  assert.ok(commsSource.includes('aria-controls="comms-' + drawer + '" aria-expanded={'));
  assert.ok(commsSource.includes('id="comms-' + drawer + '"'));
}
assert.ok(commsSource.includes('event.key === "Escape"') && commsSource.includes('trigger?.focus('));
assert.match(chatStyles, /\.updates\s*\{[^}]*min-height:0;[^}]*overflow-y:auto/);
assert.match(chatStyles, /\.messageWrap\s*\{[^}]*min-height:10rem/);
assert.match(chatStyles, /\.room\s*\{[^}]*overflow-y:auto/);
assert.match(chatStyles, /\.workspace > aside\s*\{overscroll-behavior:contain/);
assert.ok(chatStyles.includes("env(safe-area-inset-bottom)"));
assert.ok(navigationStyles.includes('body:has(main[data-dzn-chat]) .dzn-mobile-quick-nav {display:none;}'));
const staticPayloadSource = commsSource.slice(
  commsSource.indexOf("const staticPayload"),
  commsSource.indexOf("export function DznCommsShell"),
);
const assistSource = readSource("components/comms/dzn-assist.tsx");
const assistGuidesSource = readSource("lib/dzn-assist.ts");
const assistRuntimeSource = readSource("lib/dzn-assist-runtime.ts");
const updatesSource = readSource("lib/dzn-updates.ts");
const updatesFeedSource = readSource("components/comms/dzn-updates-feed.tsx");
const updatesPageSource = readSource("app/updates/page.tsx");
const publicAccessPolicy = readSource("docs/PUBLIC_ACCESS_POLICY.md");

assert.equal(layoutSource.includes("<DznCommsLauncher />"), true, "The Comms launcher must be mounted across the site.");
assert.equal(headerSource.includes('{ href: "/community", label: "Chat & Help", active: "community", icon: MessageCircle }'), true, "The shared header must clearly link to chat and help.");
assert.equal(headerSource.includes('if (pathname.startsWith("/community")) return "community";'), true, "The Comms header link must receive the active state.");

assert.equal(launcherSource.includes('href="/community#global-chat"'), true, "The global launcher must open Global Chat directly.");
assert.equal(launcherSource.includes('href="/community#dzn-assist"'), true, "The global launcher must expose the DZN Assist status location.");
assert.equal(launcherSource.includes('href="/updates"'), true, "The global launcher must expose the official DZN Updates feed.");
assert.equal(launcherSource.includes("NEXT_PUBLIC_DZN_OWNER_DISCORD_ACCESS_UI_ENABLED"), true, "The global launcher must expose owner Discord access only after the explicit public activation flag is enabled.");
assert.equal(launcherSource.includes('href="/login?returnTo=%2Fdiscord-owner-access"'), true, "The global launcher must provide a sign-in-safe route to the owner Discord request flow.");
assert.equal(launcherSource.includes("Server owner access"), true, "The global launcher must name the owner-only request path clearly.");
assert.equal(launcherSource.includes("Guided help live"), true, "The launcher must identify the available guided-help experience.");
assert.equal(launcherSource.includes('pathname.startsWith("/community")'), true, "The floating launcher must not cover the Comms page itself.");
assert.equal(launcherSource.includes('pathname.startsWith("/games")'), true, "Games Hub must compact the floating launcher because its own navigation already labels the Community route.");
assert.equal(launcherSource.includes("<details"), true, "The launcher must use a native disclosure so it works before client hydration completes.");
assert.equal(launcherSource.includes('aria-label="Open DZN Comms"'), true, "The launcher disclosure must have an explicit accessible name.");
assert.equal(launcherSource.includes('disclosureRef.current?.removeAttribute("open")'), true, "The launcher must close when client-side navigation changes the route.");
assert.equal(launcherSource.includes('disclosure.querySelector<HTMLElement>("summary")?.focus()'), true, "The launcher must restore focus to its summary after closing the panel.");
assert.equal(launcherSource.includes('event.key === "Escape"'), true, "The launcher must let keyboard users dismiss the panel with Escape.");
assert.equal(launcherSource.includes("z-40"), true, "The launcher must remain below the shared header and modal layer.");
assert.equal(launcherSource.includes("z-[70]"), false, "The launcher must not cover the DZN Pulse modal.");
assert.equal(launcherSource.includes("Open Global Chat"), true, "The launcher must use neutral copy until the authoritative runtime state is known.");
assert.equal(launcherSource.includes("Open live chat"), false, "The launcher must not infer live availability from public build flags.");
assert.equal(launcherSource.includes("DZN Comms"), true, "The persistent launcher control must name the communication surface without relying on an icon or tooltip.");
assert.equal(launcherSource.includes("Chat &amp; help"), false, "The launcher must not render a second duplicate Chat and Help label.");
assert.equal(launcherSource.includes('aria-label="Open DZN Comms"'), true, "The compact mobile launcher must retain an accessible Comms label.");
assert.match(layoutSource, /\{children\}\s*<DznCommsLauncher \/>\s*<\/div>/, "Help belongs after page content and before the bottom navigation clearance.");
assert.equal(launcherSource.includes("h-11 w-11"), true, "Compact launchers must preserve a stable touch target.");
assert.equal(launcherSource.includes('data-home={pathname === "/"'), true, "The launcher must identify the homepage.");
const mobileStyles = navigationStyles.split("@media (max-width: 900px), (pointer: coarse) and (max-height: 520px)")[1].split("@media")[0];
assert.match(mobileStyles, /\.dzn-comms-launcher-root\[data-home\]\s*\{\s*display: none;/, "The phone homepage must defer to Chat and Help navigation.");
assert.match(mobileStyles, /\.dzn-comms-launcher-root\s*\{[^}]*position: relative;\s*inset: auto;/, "All mobile pages must keep Help in flow without desktop offsets.");
assert.match(mobileStyles, /scroll-margin-bottom: var\(--dzn-quick-nav-space/, "Opening help must clear quick navigation.");
for (const edge of ["bottom", "left", "right"]) {
  assert.match(mobileStyles, new RegExp("\\.dzn-comms-launcher-root\\s*\\{[^}]*safe-area-inset-" + edge), `The launcher must clear the ${edge} safe area.`);
}
assert.equal(launcherSource.includes('disclosure.open = false'), true, "The panel close control must close the native disclosure.");

assert.equal(commsSource.includes('id="global-chat"'), true, "Global Chat must have a direct-link target.");
assert.equal(commsSource.includes('selectedChannel === "dzn-updates"'), true, "Comms must present DZN Updates as a distinct channel state.");
assert.equal(commsSource.includes('window.location.hash === "#dzn-updates" ? "dzn-updates" : "global-chat"'), true, "Comms history navigation must restore Global Chat whenever the updates hash is no longer active.");
assert.equal(commsSource.includes('<DznUpdatesFeed />'), true, "Comms must render the official release feed inside its Updates channel.");
assert.equal(commsSource.includes('DZN Updates'), true, "Comms must name the official updates channel clearly.");
assert.equal(commsSource.includes('selectedChannelAccessLabel = isUpdatesChannel\n    ? "Official updates"'), true, "The selected Comms channel must identify the official update feed separately from live sending.");
assert.equal(commsSource.includes('? "Read-only history"'), true, "Global Chat must identify read-only history.");
assert.equal(commsSource.includes('? "Checking access"'), true, "Global Chat must identify access checks in progress.");
assert.equal(commsSource.includes(': "Preview only"'), true, "Global Chat must identify the static preview state.");
assert.equal(commsSource.includes('label="New Players" meta="Future"'), false, "Comms must not advertise an unimplemented New Players channel.");
assert.equal(commsSource.includes('label="Server Owners" meta="Future"'), false, "Comms must not advertise an unimplemented Server Owners channel.");
assert.equal(commsSource.includes('label="Private Groups" meta="Unavailable"'), false, "Comms must only list private groups when an accessible private channel exists.");
assert.equal(commsSource.includes('label="Private groups"'), false, "Comms must not advertise unavailable private groups in its channel details.");
assert.equal(commsSource.includes("Available now"), false, "Global Chat must not claim unconditional availability.");
assert.equal(staticPayloadSource.includes("messages: []"), true, "An unavailable history route must not invent preview messages.");
assert.equal(staticPayloadSource.includes("static-1"), false, "The fallback must not render fabricated chat rows.");
assert.equal(commsSource.includes("No old or fabricated messages are shown."), true, "The fallback must explain that stale chat is never substituted for live history.");
assert.equal(commsSource.includes("No public messages yet"), true, "An empty history must receive a compact, honest visual state.");
assert.equal(commsSource.includes("visible rows"), false, "The public chat count must use normal message language.");
assert.equal(commsSource.includes("<DznAssist />"), true, "The Comms page must render the working DZN Assist experience.");
assert.equal(commsSource.includes("NEXT_PUBLIC_DZN_OWNER_DISCORD_ACCESS_UI_ENABLED"), true, "Comms must use the explicit public owner-access flag before exposing an owner Discord entry point.");
assert.equal(commsSource.includes('href="/login?returnTo=%2Fdiscord-owner-access"'), true, "Comms must send anonymous server owners through sign-in before opening the feature-gated request route.");
assert.equal(assistSource.includes('id="dzn-assist"'), true, "DZN Assist must keep its direct-link target on the functional panel.");
assert.equal(assistSource.includes('window.location.hash === "#dzn-assist"'), true, "DZN Assist must restore direct-anchor position after hydration.");
assert.equal(assistSource.includes('scrollIntoView({ block: "start" })'), true, "DZN Assist must move the direct-linked panel into view after hydration.");
assert.equal(assistSource.includes('window.addEventListener("click", onAssistLinkClick)'), true, "DZN Assist must restore a repeated direct-link fragment.");
assert.equal(assistSource.includes('link?.hash === "#dzn-assist"'), true, "DZN Assist must limit repeated direct-link handling to its own anchor.");
assert.equal(assistSource.includes("Questions stay in this browser."), true, "DZN Assist must explain its local-only question boundary.");
assert.equal(assistSource.includes('fetch("/api/public/leaderboards"'), true, "DZN Assist may read only the existing public standings after an explicit ranking request.");
assert.equal(assistSource.includes('role="log"'), true, "DZN Assist must present a real support conversation transcript.");
assert.equal(assistSource.includes("answerDznAssist"), true, "DZN Assist must use the bounded local support responder.");
assert.equal(assistSource.includes("DZN_SUPPORT_EMAIL_HREF"), true, "DZN Assist must provide a private human-support route.");
assert.equal(assistSource.includes("DZN_PUBLIC_DISCORD_INVITE_URL"), true, "DZN Assist must provide the public DZN Discord route.");
assert.equal(assistSource.includes("ownerDiscordAccessUiEnabled"), true, "DZN Assist must keep the owner-access guide and action behind the explicit public owner-access flag.");
assert.equal(assistSource.includes('href="/login?returnTo=%2Fdiscord-owner-access"'), true, "DZN Assist must send a server owner through Discord sign-in before opening the private request flow.");
assert.equal(assistGuidesSource.includes('href: "/setup"'), true, "DZN Assist must guide owners to resumable server setup.");
assert.equal(assistGuidesSource.includes('id: "server-owner-discord-access"'), true, "DZN Assist must include specific server-owner Discord guidance.");
assert.equal(assistGuidesSource.includes('id: "dzn-updates"'), true, "DZN Assist must route update questions to the official release feed.");
assert.equal(assistRuntimeSource.includes('"dzn-updates"'), true, "DZN Assist must recognize update requests.");
assert.equal(assistGuidesSource.includes('href: "/login?returnTo=%2Fplayer%2Fprofile%23game-account"'), true, "DZN Assist must preserve the game-account anchor across Discord sign-in.");
assert.equal(assistGuidesSource.includes('href: "/login?returnTo=%2Fdashboard", label: "Manage billing"'), true, "DZN Assist must route cancellation and payment-recovery help to account billing controls.");
assert.equal(publicAccessPolicy.includes("The browser-local DZN Assist may remain public"), true, "The public access policy must permit the released local-only support desk.");
assert.equal(publicAccessPolicy.includes("Any account-aware or generative AI runtime remains a separate release"), true, "The public access policy must keep future AI runtime activation separate.");
assert.equal(commsSource.includes('pb-24 pt-4 text-zinc-100 sm:pt-6'), true, "Comms must begin directly below the shared header without the old empty spacer.");
assert.equal(readSource("components/comms/chat.module.css").includes("@media (min-width: 1280px)"), true, "Reserve the persistent channel list for wide desktops.");
assert.equal(commsSource.includes('xl:static xl:z-auto xl:w-auto xl:translate-x-0 xl:shadow-none'), true, "Chat rooms must remain a drawer on narrower screens.");
assert.equal(commsSource.includes('text-violet-100 xl:hidden" aria-label="Open chat rooms"'), true, "Laptop readers must retain an explicit chat-rooms drawer control.");
assert.equal(commsSource.includes('title="Events and servers" aria-label="Open event and server panel"'), true, "Laptop readers must retain an explicit event-and-server drawer control.");
assert.equal(communityPageSource.includes("Open moderated DZN Global Chat"), true, "Default share metadata must describe the Comms destination accurately.");
assert.equal(updatesPageSource.includes("DznUpdatesFeed"), true, "The official release feed must have a direct public page.");
assert.equal(updatesSource.includes("source-controlled public release log"), true, "Official update entries must be source-controlled instead of fabricated chat activity.");
assert.equal(updatesSource.includes("Global Chat stays for real player conversation"), true, "Official updates must remain distinct from player conversation.");
assert.equal(updatesFeedSource.includes("Official DZN release log"), true, "The public update feed must identify its verified source.");
assert.equal(globalStylesSource.includes(".dzn-header-nav--logged-out .dzn-header-links {\n  grid-template-columns: repeat(4, minmax(96px, 1fr));"), true, "The signed-out desktop header must allocate one column for each public link.");
assert.equal(globalStylesSource.includes(".dzn-header-nav--logged-out .dzn-header-links {\n    grid-template-columns: repeat(2, minmax(0, 1fr));"), true, "The signed-out mobile header must restore its two-column wrapping.");

for (const forbidden of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "chat.completions", "responses.create", "trackEvent", "checkout.sessions.create"]) {
  assert.equal(launcherSource.includes(forbidden), false, `Comms discovery must not introduce ${forbidden}.`);
  assert.equal(assistSource.includes(forbidden), false, `DZN Assist must not introduce ${forbidden}.`);
  assert.equal(assistGuidesSource.includes(forbidden), false, `DZN Assist guides must not introduce ${forbidden}.`);
  assert.equal(assistRuntimeSource.includes(forbidden), false, `DZN Assist runtime must not introduce ${forbidden}.`);
}

console.log("Comms discoverability tests passed.");
