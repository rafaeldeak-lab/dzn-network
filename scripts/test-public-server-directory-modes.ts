import assert from "node:assert/strict";
import {
  countPublicServerDirectoryModes,
  matchesPublicServerDirectoryMode,
  normalizePublicServerDirectoryMode,
} from "../lib/public-server-directory-modes";

for (const value of ["deathmatch", " DEATHMATCH ", "Deathmatch"]) {
  assert.equal(normalizePublicServerDirectoryMode(value), "DEATHMATCH");
  assert.equal(matchesPublicServerDirectoryMode(value, "DEATHMATCH"), true);
  assert.equal(matchesPublicServerDirectoryMode(value, "PVP"), false);
}
assert.equal(normalizePublicServerDirectoryMode(" PvP "), "PVP");
assert.equal(normalizePublicServerDirectoryMode("pve"), "PVE");
for (const value of ["pvp_pve", " PVP/PVE ", "PvP / PvE", "pvp/  pve"]) {
  assert.equal(normalizePublicServerDirectoryMode(value), "PVP / PVE");
  assert.equal(matchesPublicServerDirectoryMode(value, "PVP / PVE"), true);
  assert.equal(matchesPublicServerDirectoryMode(value, "PVP"), false);
  assert.equal(matchesPublicServerDirectoryMode(value, "PVE"), false);
}
for (const value of ["SURVIVAL", "survival", "Official Survival", "Survival / Official", "official_survival"]) {
  assert.equal(normalizePublicServerDirectoryMode(value), "SURVIVAL");
  assert.equal(matchesPublicServerDirectoryMode(value, "SURVIVAL"), true);
  assert.equal(matchesPublicServerDirectoryMode(value, "PVE"), false);
  assert.equal(matchesPublicServerDirectoryMode(value, "PVP / PVE"), false);
}
for (const value of ["deathmatch arena", "unknown", "", undefined, null, 2]) {
  assert.equal(normalizePublicServerDirectoryMode(value), null);
  assert.equal(matchesPublicServerDirectoryMode(value, "DEATHMATCH"), false);
  assert.equal(matchesPublicServerDirectoryMode(value, "All"), true);
}
assert.deepEqual(countPublicServerDirectoryModes(
  ["PVP", " pvP ", " pve ", "Deathmatch", "deathmatch", "PvP/PvE", "pvp_pve", "survival", "Official Survival", "SURVIVAL", null].map((server_type) => ({ server_type })),
), { pvpServers: 2, pveServers: 1, deathmatchServers: 2, pvpPveServers: 2, survivalServers: 3 });

console.log("Public server directory mode normalization and counts passed.");
