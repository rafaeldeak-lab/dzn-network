export type DznUpdateAudience = "Everyone" | "Players" | "Server owners";
export type DznUpdateCategory = "Community" | "Website" | "Games" | "Servers";

export type DznOfficialUpdate = {
  id: string;
  publishedAt: string;
  audience: DznUpdateAudience;
  category: DznUpdateCategory;
  title: string;
  summary: string;
  href: string;
};

// This is the source-controlled public release log. A material player or
// server-owner change is added here with the same reviewed website release;
// it is deliberately separate from player conversation and private notices.
export const DZN_OFFICIAL_UPDATES: readonly DznOfficialUpdate[] = [
  {
    id: "event-theme-films",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "Three event cards come to life",
    summary: "See Firebreak, Red Extraction and Vybor Storm in motion in the Store and Player Vault. Equip a theme to bring its scene to your Competition Centre and event headers.",
    href: "/store",
  },
  {
    id: "shorter-server-map",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "Less scrolling below the server map",
    summary: "We’ve removed the five game mode cards from the Network page. Choose Browse servers on the map to filter the directory by game mode.",
    href: "/servers",
  },
  {
    id: "mobile-network-logo",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "The animated DZN logo is back on mobile",
    summary: "The DZN logo in the top corner now plays the same silent animation on phones and desktop. It stays still if you’ve enabled reduced motion.",
    href: "/",
  },
  {
    id: "animated-network-banner",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "The Network homepage has a new animated map",
    summary: "Watch signals travel between server towers on the homepage. The animation plays silently and pauses when you scroll past it. If your device prefers reduced motion, you’ll see a still map.",
    href: "/",
  },
  {
    id: "directory-global-server-ranks",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "See global ranks in the server directory",
    summary: "Server cards now show the global leaderboard position even when you’re signed out. Look for medals on the top three, or choose Best rank to see ranked servers first. Filters keep the original rank numbers.",
    href: "/servers",
  },
  {
    id: "live-feed-server-rotation",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "Every public server gets a turn in the live feed",
    summary: "Browse compact server cards on desktop and mobile. Each page stays in place for 12 seconds. Swipe or use the arrows to go back, and select a server to open its profile.",
    href: "/#feed",
  },
  {
    id: "server-map-city-browser",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "Find servers by city and live status",
    summary: "Select a map pin to see how many servers are online. Search by name, filter by platform, game mode or status, and look for the gold crown on Pro listings.",
    href: "/#map",
  },
  {
    id: "rankings-preview-hd",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "A sharper Rankings preview",
    summary: "When you browse Features while signed out, the Rankings video now plays in HD. If your browser reports a slow connection or Data Saver, DZN loads a smaller version.",
    href: "/#features",
  },
  {
    id: "automatic-hosting-city",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "Hosting cities are checked on sign-up",
    summary: "DZN checks the public game server address when you link a server. The globe shows a hosting city when two sources agree, or an approximate country when only the country is known.",
    href: "/#map",
  },
  {
    id: "live-server-map-pins",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "Find live servers on the globe",
    summary: "Explore public servers with or without signing in. Green pins show recently confirmed online servers. Tap a number to see nearby listings or jump to a Nitrado hosting city. Locations are approximate.",
    href: "/#map",
  },
  {
    id: "store-direct-stripe-checkout",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "Buy store items directly through Stripe",
    summary: "Choose Buy with Stripe to go straight to checkout. Check the price and confirm digital delivery on Stripe before you pay.",
    href: "/store",
  },
  {
    id: "compact-server-directory",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Servers",
    title: "Compare more servers at a glance",
    summary: "Smaller server cards keep status, players, rank and rating in view. Open Details for tags and extra stats. A gold frame marks Pro servers, including those outside the spotlight.",
    href: "/servers",
  },
  {
    id: "comms-mild-language",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Community",
    title: "DZN Safety allows mild language",
    summary: "DZN Comms now allows everyday wording such as “damn” while continuing to block targeted abuse, hate speech, threats and spam.",
    href: "/community#global-chat",
  },
  {
    id: "satellite-server-map-preview",
    publishedAt: "2026-12-26",
    audience: "Everyone",
    category: "Website",
    title: "Explore the Earth on the Server map",
    summary: "Drag the globe, zoom in or jump to a city to see its coordinates. The original preview featured reference cities.",
    href: "/#map",
  },
  {
    id: "server-platform-checks",
    publishedAt: "2026-12-26",
    audience: "Server owners",
    category: "Servers",
    title: "Fair Play follows your linked server",
    summary: "Fair Play and Link My Game Stats now show checks for your server’s platform. If you manage several servers, choose one by name to switch. Your main account stays the same.",
    href: "/player/fair-play",
  },
  {
    id: "community-player-picker",
    publishedAt: "2026-12-25",
    audience: "Server owners",
    category: "Community",
    title: "Choose a player from Manage members",
    summary: "Search public DZN profiles by name, @handle or a visible gamertag linked to your server. Pick a player to fill in their handle, then save. Players still approve their public listing.",
    href: "/dashboard/community",
  },
  {
    id: "network-home-feature-explorer",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Website",
    title: "Find Features on the Network home page",
    summary: "Choose Features to explore eight interactive previews. Explore the Server map or sign in for the Live feed and Events. Open a server profile to check its latest confirmed Nitrado status, even when nobody is playing.",
    href: "/#features",
  },
  {
    id: "community-members-and-approvals",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Community",
    title: "Join your server’s member directory",
    summary: "Copy your public handle in Privacy & Sharing and send it to the server owner. Owners can now open Manage members from the directory or dashboard. You decide whether to appear and can revoke approval at any time.",
    href: "/player/profile#profile-settings",
  },
  {
    id: "automatic-site-motion",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Website",
    title: "Animations follow your device settings",
    summary: "Player profiles, Fair Play and Games now animate automatically. The extra motion switches are gone. Turn on reduced motion on your device if you prefer less movement.",
    href: "/player/fair-play",
  },
  {
    id: "chat-terms-and-reporting",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Community",
    title: "How chat reports work",
    summary: "DZN investigates chats only after a report. Read how to report a message, what automatic checks do and how long messages are kept.",
    href: "/terms#chat",
  },
  {
    id: "comms-mobile-and-group-tools",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Community",
    title: "More room for chat on mobile",
    summary: "Hold a message for quick reactions and more actions. Search or pin conversations, open group details to manage members and find DZN Assist in the rooms menu. Follow DZN Updates for release alerts.",
    href: "/community#global-chat",
  },
  {
    id: "comms-private-invitations",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Community",
    title: "Invite players to a DM or squad chat",
    summary: "Open New conversation to invite up to nine other players. Reply, forward, edit or delete your messages, send GIFs and choose which conversations trigger alerts.",
    href: "/community#global-chat",
  },
  {
    id: "public-server-profile-refresh",
    publishedAt: "2026-12-25",
    audience: "Everyone",
    category: "Servers",
    title: "Explore the new server profiles",
    summary: "Filter the server directory by PSN or Xbox. Open a profile for community links, player activity and the latest confirmed server status on desktop or mobile.",
    href: "/servers",
  },
  {
    id: "player-rankings-by-mode",
    publishedAt: "2026-12-25",
    audience: "Players",
    category: "Website",
    title: "Compare players by game mode",
    summary: "Choose a mode on Leaderboards to compare players in the same type of game. Official Survival ranks players by completed time alive, even if they haven’t had a kill. Server rankings stay global.",
    href: "/leaderboards",
  },
  {
    id: "competition-centre-server-wars",
    publishedAt: "2026-12-25",
    audience: "Players",
    category: "Community",
    title: "See how Server Wars brackets work",
    summary: "Watch the example tournament play through each round in the Competition Centre. Search tournaments and check for verified events.",
    href: "/events",
  },
  {
    id: "global-chat-english-only-safety",
    publishedAt: "2026-10-23",
    audience: "Everyone",
    category: "Community",
    title: "Global Chat English-only safety has been strengthened",
    summary: "Global Chat now has stronger English-only and abuse controls before messages are posted. A small set of common safe greetings can be converted locally into English, while known unsupported foreign phrases are rejected.",
    href: "/community#global-chat",
  },
  {
    id: "dzn-assist-saved-conversations",
    publishedAt: "2026-10-23",
    audience: "Everyone",
    category: "Website",
    title: "DZN Assist now keeps conversations on this device",
    summary: "DZN Assist can recall a recent support conversation on the same device, so players can return to useful guidance without turning it into a public chat record or exposing private account data.",
    href: "/community#dzn-assist",
  },
  {
    id: "dzn-assist-verified-server-guidance",
    publishedAt: "2026-10-23",
    audience: "Everyone",
    category: "Servers",
    title: "DZN Assist can guide players to verified servers",
    summary: "Ask DZN Assist how to find or join a server for direct guidance to verified public DZN server information. It does not expose private player, owner, billing or Discord details.",
    href: "/community#dzn-assist",
  },
  {
    id: "global-chat-earlier-history",
    publishedAt: "2026-10-23",
    audience: "Everyone",
    category: "Community",
    title: "Global Chat can now load earlier public messages",
    summary: "Players can load earlier Global Chat history when it is available, while the official DZN Updates channel remains read-only and separate from player conversation.",
    href: "/community#global-chat",
  },
  {
    id: "official-comms-updates-channel",
    publishedAt: "2026-10-21",
    audience: "Everyone",
    category: "Community",
    title: "Official DZN Updates now have their own Comms channel",
    summary: "Major DZN website and community changes are published here as verified release notes. Global Chat stays for real player conversation, not automated filler.",
    href: "/community#dzn-updates",
  },
  {
    id: "dzn-assist-conversation-improvements",
    publishedAt: "2026-10-21",
    audience: "Everyone",
    category: "Website",
    title: "DZN Assist now supports guided conversations",
    summary: "Ask a question, continue with a follow-up, open a verified DZN route, or request current public leaderboards. Private account, payment, player and server data stays protected.",
    href: "/community#dzn-assist",
  },
  {
    id: "games-hub-development-notice",
    publishedAt: "2026-10-21",
    audience: "Players",
    category: "Games",
    title: "Games Hub is in active development",
    summary: "DZN is improving its games in focused releases. Finished changes will be announced here when they are ready to play, rather than being presented as complete early.",
    href: "/games",
  },
  {
    id: "games-hub-maintenance-window",
    publishedAt: "2026-10-22",
    audience: "Players",
    category: "Games",
    title: "Games Hub is temporarily closed for maintenance",
    summary: "DZN is rebuilding the arcade before the next public opening. Existing verified player records remain protected, and completed game releases will be announced here when they are ready to play.",
    href: "/games",
  },
] as const;

export function officialDznUpdates() {
  return DZN_OFFICIAL_UPDATES
    .map((update, index) => ({ update, index }))
    .sort((left, right) => Date.parse(right.update.publishedAt) - Date.parse(left.update.publishedAt) || left.index - right.index)
    .map(({ update }) => update);
}

export function formatDznUpdateDate(value: string) {
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
