import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

const requireFromTest = createRequire(import.meta.url);
// Next handles CSS modules during a build; tsx only needs the component markup here.
requireFromTest.extensions[".css"] = () => {};
const { default: LeaderboardsPage } = requireFromTest("../app/leaderboards/page") as typeof import("../app/leaderboards/page");
const { PublicNetwork } = requireFromTest("../components/network/public-network") as typeof import("../components/network/public-network");

const noop = () => {};
const servers = renderToStaticMarkup(createElement(AppRouterContext.Provider, {
  value: { bfcacheId: "test", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop },
}, createElement(PublicNetwork)));
const metricLabels = ["Total Servers", "PvP Servers", "PvE Servers", "Deathmatch", "Stats Sync"];
for (const label of metricLabels) {
  assert.match(servers, new RegExp(`>Syncing</p><p[^>]*>${label}</p>`));
}
assert.doesNotMatch(servers, /0 Active, 0 Pending/);

const leaderboards = renderToStaticMarkup(createElement(LeaderboardsPage));
for (const label of ["Servers Ranked", "Kills Tracked", "Longest Kill"]) {
  assert.match(leaderboards, new RegExp(`>Syncing</span><span[^>]*>${label}</span>`));
}
assert.equal((leaderboards.match(/leaderboard-reference-stat-value[^>]*>Syncing<\/span>/g) ?? []).length, 4);
console.log("Public listing metrics show Syncing before data arrives.");
