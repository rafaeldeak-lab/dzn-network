import assert from "node:assert/strict";

import {
  buildPublicMapNodeFromRow,
  buildPublicMapNodesFromRows,
  sanitizePublicHomeStatsSnapshot,
  type MapNodeRow,
} from "../functions/api/public/home-stats";
import { cities, hostingLocation } from "../lib/server-map";
import { geolocateServerIp, shouldRefreshServerGeo } from "../functions/_lib/geoip";

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  const privateLookup = await geolocateServerIp("192.168.1.10");
  assert.equal(privateLookup.latitude, null);
  assert.equal(privateLookup.longitude, null);

  const host = "8.8.8.8";
  const london = { ip: host, city: "London", country: "United Kingdom", region: "England",
    latitude: 51.5074, longitude: -0.1278, timezone: { id: "Europe/London" } };
  const urls: string[] = [];
  const providerLookup = await geolocateServerIp(host + ":2302", {
    fetcher: async (input, options) => {
      urls.push(String(input));
      assert.equal(options?.redirect, "error");
      assert.equal(options?.credentials, "omit");
      assert.deepEqual(options?.headers, { accept: "application/json" });
      return Response.json(String(input).includes("geojs") ? { ...london, country: "GB",
        city: "LONDON", latitude: "51.5", longitude: "-0.11", timezone: "Europe/London" } : london);
    },
  });
  assert.deepEqual(urls, ["https://ipwho.is/8.8.8.8", "https://get.geojs.io/v1/ip/geo/8.8.8.8.json"]);
  assert.equal(providerLookup.source, "geoip-consensus");
  assert.equal(providerLookup.latitude, 51.5074);
  assert.equal(providerLookup.longitude, -0.1278);
  assert.equal(providerLookup.timezone, "Europe/London");
  for (const place of cities) {
    const found = await geolocateServerIp(host, { fetcher: async () =>
      Response.json({ ...london, city: place.name, country: place.country, latitude: place.lat, longitude: place.lon }) });
    assert.equal(found.source, "geoip-consensus");
    assert.equal(hostingLocation(found.source, found.country, found.city), place.name);
  }
  const now = Date.parse("2026-12-26T11:00:00Z");
  const previous = { ip_address: host, geo_source: "geoip-consensus", geo_country: "United Kingdom",
    geo_city: "London", geo_latitude: london.latitude, geo_longitude: london.longitude,
    geo_last_checked_at: new Date(now).toISOString() };
  const pair = async (second: Record<string, unknown> | null) => geolocateServerIp(host, {
    fetcher: async input => String(input).includes("ipwho.is") ? Response.json(london)
      : second ? Response.json({ ...london, ...second }) : new Response(null, { status: 503 }),
  });
  const district = await pair({ city: "Canary Wharf" });
  assert.equal(district.source, "geoip-consensus");
  assert.equal(district.city, "London");
  assert.equal(hostingLocation("geoip-consensus", "US", "Canary Wharf"), "United States");
  for (const fallback of [await pair(null), await pair({ city: "Manchester" }), await pair({ ip: "1.1.1.1" }),
    await pair({ city: "" }), await pair({ success: false }), await pair({ latitude: 125 })]) {
    assert.equal(fallback.source, "geoip-country");
    assert.equal(fallback.approximate, true);
    assert.equal(fallback.city, null);
    assert.equal(fallback.latitude, null);
    assert.equal(fallback.longitude, null);
    assert.equal(hostingLocation(fallback.source, fallback.country, "London"), "United Kingdom");
  }
  const conflict = await pair({ country: "Germany", city: "Frankfurt" });
  assert.equal(conflict.country, null);
  assert.equal(conflict.city, null);
  assert.equal(conflict.source, "geoip-conflict");
  const down = async () => { throw new Error("provider offline"); };
  const partialRefresh = (city: string | null, country = "United Kingdom") => geolocateServerIp(host, {
    previous, fetcher: async input => String(input).includes("ipwho.is")
      ? new Response(null, { status: 503 }) : Response.json({ ...london, country, city }),
  });
  const moved = await partialRefresh("Manchester");
  assert.equal(moved.city, null, "A valid unlisted town contradicts a previous London pin");
  assert.equal(moved.source, "geoip-country");
  assert.equal(moved.country, "United Kingdom");
  assert.equal(moved.approximate, true);
  assert.equal((await partialRefresh("Paris", "France")).country, null, "An unlisted country also invalidates the old pin");
  assert.equal((await partialRefresh(null)).city, "London", "No city reported is not evidence of a move");
  assert.equal((await partialRefresh("Canary Wharf")).city, "London");
  const kept = await geolocateServerIp(host, { previous, fetcher: down });
  assert.equal(kept.city, "London");
  assert.equal(kept.source, "geoip-recheck");
  const changed = await geolocateServerIp("1.1.1.1", { previous, fetcher: down });
  assert.equal(changed.city, null);
  assert.equal(changed.country, null);
  const invalidProviderLookup = await geolocateServerIp(host, {
    fetcher: async () => Response.json({ ...london, latitude: 123.4 }),
  });
  assert.equal(invalidProviderLookup.latitude, null, "Out-of-range provider coordinates must be discarded rather than clamped.");
  assert.equal(invalidProviderLookup.longitude, null);
  assert.equal(invalidProviderLookup.source, "geoip-unavailable");
  assert.equal(invalidProviderLookup.approximate, true);
  const hour = 3600000;
  assert.equal(shouldRefreshServerGeo(previous, host, now + hour), false);
  assert.equal(shouldRefreshServerGeo(previous, host, now + 168 * hour), true);
  assert.equal(shouldRefreshServerGeo(previous, "1.1.1.1", now), true);
  assert.equal(shouldRefreshServerGeo({ ...previous, geo_latitude: null }, host, now + hour), true);
  assert.equal(shouldRefreshServerGeo({ ...previous, geo_city: null }, host, now + hour), true);
  assert.equal(shouldRefreshServerGeo({ ...previous, geo_source: "geoip-recheck" }, host, now + hour), true);
  assert.equal(shouldRefreshServerGeo({ ...previous, geo_city: null }, host, now + 1000), false);
  let calls = 0;
  for (const ip of ["", "127.0.0.1", "10.0.0.2", "192.0.2.12", "169.254.169.254", "localhost"]) {
    const result = await geolocateServerIp(ip, { fetcher: async () => { calls++; return Response.json(london); } });
    assert.equal(result.city, null);
  }
  assert.equal(calls, 0);

  const baseRow: MapNodeRow = {
    id: "server-1",
    public_slug: "london-dayz",
    server_name: "London DayZ",
    guild_name: null,
    server_type: "PVP",
    region: null,
    platform: "PlayStation",
    map_name: "Chernarus",
    geo_latitude: 51.5074,
    geo_longitude: -0.1278,
    geo_country: "United Kingdom",
    geo_region: "England",
    geo_city: "London",
    geo_timezone: "Europe/London",
    geo_source: "ipapi",
    stats_active: 1,
  };

  const node = buildPublicMapNodeFromRow(baseRow);
  assert.ok(node);
  assert.equal(node.location_label, "United Kingdom");
  assert.equal(node.region, "United Kingdom");
  assert.equal(node.country, "United Kingdom");
  assert.equal(node.platform, "PlayStation");
  const missingCountry = buildPublicMapNodeFromRow({
    ...baseRow, region: "192.0.2.120", geo_region: "192.0.2.120", platform: "Xbox",
    geo_country: null, geo_latitude: null, geo_longitude: null,
  });
  assert.equal(missingCountry.platform, "Xbox");
  assert.equal(missingCountry.location_label, "Location awaiting metadata");
  assert.ok(!JSON.stringify(missingCountry).includes("192.0.2.120"));
  assert.equal(buildPublicMapNodeFromRow({ ...baseRow, platform: "192.0.2.120" }).platform, null);
  assert.equal(node.approximate, true);
  assert.equal(node.active, true);
  assert.equal(JSON.stringify(node).includes("8.8.8.8"), false);
  assert.equal("ip_address" in node, false);
  assert.equal("latitude" in node, false);
  assert.equal("longitude" in node, false);
  assert.equal("lat" in node, false);
  assert.equal("lng" in node, false);
  assert.equal("city" in node, false);

  const sameRegionNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "server-elsewhere",
    public_slug: "elsewhere-uk",
    geo_latitude: 57.1497,
    geo_longitude: -2.0943,
    geo_region: "Scotland",
    geo_city: "Aberdeen",
  });
  assert.equal(sameRegionNode.x, node.x);
  assert.equal(sameRegionNode.y, node.y);
  assert.equal(sameRegionNode.location_label, "United Kingdom");

  for (const [country, latitude, longitude] of [
    ["Sweden", 59.3293, 18.0686],
    ["Russia", 55.7558, 37.6173],
    ["South Africa", -33.9249, 18.4241],
  ] as const) {
    const countryNode = buildPublicMapNodeFromRow({
      ...baseRow,
      id: country.toLowerCase().replace(/\s+/g, "-"),
      public_slug: country.toLowerCase().replace(/\s+/g, "-"),
      geo_country: country,
      geo_region: null,
      geo_latitude: latitude,
      geo_longitude: longitude,
    });
    assert.equal(countryNode.location_label, country);
    assert.equal(countryNode.country, country);
    assert.notEqual(`${countryNode.x}:${countryNode.y}`, "50:38.9");
    assert.equal("latitude" in countryNode, false);
    assert.equal("longitude" in countryNode, false);
  }

  const southAmericaNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "south-america",
    public_slug: "south-america",
    geo_country: null,
    geo_region: "South America",
    geo_latitude: null,
    geo_longitude: null,
  });
  assert.equal(southAmericaNode.location_label, "South America");
  assert.equal(southAmericaNode.x, 33.8);

  const coordinateOnlyNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "nukeproof-coordinate-only",
    public_slug: "nukeproof-coordinate-only",
    server_name: "NukeProof",
    region: null,
    geo_country: null,
    geo_region: null,
    geo_city: null,
    geo_latitude: 53.6,
    geo_longitude: -1.2,
  });
  assert.equal(coordinateOnlyNode.location_label, "Approximate server region", "Valid server coordinates must still produce an aggregate public globe marker when country metadata is unavailable.");
  assert.equal(coordinateOnlyNode.region, "Approximate server region");
  assert.equal(coordinateOnlyNode.country, null);
  assert.notEqual(`${coordinateOnlyNode.x}:${coordinateOnlyNode.y}`, "50:38.9", "A coordinate-only server must not fall back to the awaiting-metadata marker.");
  assert.equal(JSON.stringify(coordinateOnlyNode).includes("53.6"), false, "Aggregate map nodes must not disclose raw latitude.");
  assert.equal(JSON.stringify(coordinateOnlyNode).includes("-1.2"), false, "Aggregate map nodes must not disclose raw longitude.");

  const invalidCoordinateNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "invalid-coordinate",
    public_slug: "invalid-coordinate",
    geo_country: null,
    geo_region: null,
    geo_latitude: 123.4,
    geo_longitude: -1.2,
  });
  assert.equal(invalidCoordinateNode.location_label, "Location awaiting metadata", "Out-of-range coordinates must not produce a public globe marker.");

  const americanSamoaNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "american-samoa",
    public_slug: "american-samoa",
    geo_country: "American Samoa",
    geo_region: null,
    geo_latitude: -14.271,
    geo_longitude: -170.1322,
  });
  assert.equal(americanSamoaNode.location_label, "American Samoa");
  assert.notEqual(`${americanSamoaNode.x}:${americanSamoaNode.y}`, `${node.x}:${node.y}`);

  for (const [id, latitude, longitude] of [
    ["country-only", null, null],
    ["missing-latitude", null, 18.0686],
    ["missing-longitude", 59.3293, null],
  ] as const) {
    const incompleteNode = buildPublicMapNodeFromRow({
      ...baseRow,
      id,
      public_slug: id,
      geo_country: "Sweden",
      geo_region: null,
      geo_latitude: latitude,
      geo_longitude: longitude,
    });
    assert.equal(incompleteNode.location_label, "Location awaiting metadata");
    assert.equal(incompleteNode.country, null);
  }

  const unknownNode = buildPublicMapNodeFromRow({
    ...baseRow,
    id: "unknown",
    public_slug: "unknown",
    server_name: "Unknown Server",
    region: null,
    geo_latitude: null,
    geo_longitude: null,
    geo_country: null,
    geo_region: null,
    geo_city: null,
    geo_timezone: null,
    geo_source: null,
  });
  assert.ok(unknownNode);
  assert.equal(unknownNode.location_label, "Location awaiting metadata");
  assert.equal(unknownNode.approximate, true);
  assert.equal("latitude" in unknownNode, false);
  assert.equal("longitude" in unknownNode, false);

  const coordinateCounts = new Map<string, number>();
  const firstNode = buildPublicMapNodeFromRow(baseRow, 0, coordinateCounts);
  const secondNode = buildPublicMapNodeFromRow({ ...baseRow, id: "server-2", public_slug: "london-dayz-2" }, 1, coordinateCounts);
  assert.ok(firstNode);
  assert.ok(secondNode);
  assert.notEqual(`${firstNode.x}:${firstNode.y}`, `${secondNode.x}:${secondNode.y}`);

  const publicRows: MapNodeRow[] = [
    { ...baseRow, id: "pandora", public_slug: "pandora-dayz", server_name: "PANDORA DayZ" },
    { ...baseRow, id: "nuketown", public_slug: "nuketown-deathmatch", server_name: "NukeTown DEATHMATCH", geo_latitude: 54.3, geo_longitude: -2.5 },
    {
      ...baseRow,
      id: "warlords",
      public_slug: "warlords-pvp",
      server_name: "Warlords PvP",
      stats_active: 0,
      geo_latitude: null,
      geo_longitude: null,
      geo_country: null,
      geo_region: null,
      geo_city: null,
      geo_timezone: null,
      geo_source: null,
    },
  ];
  const [labelled, unknown] = buildPublicMapNodesFromRows([
    { ...publicRows[0], platform: null, last_processed_file: "DayZServer_PS4_x64_2026-12-28_10-20-30.adm", map_name: "dayzOffline.chernarusplus" },
    { ...publicRows[1], map_name: "untrusted-mission-path" },
  ]);
  assert.equal(labelled.platform, "PlayStation");
  assert.equal(labelled.map_label, "Chernarus");
  assert.equal(unknown.map_label, undefined);
  const cachedNodes = sanitizePublicHomeStatsSnapshot({ map_nodes: [labelled, { ...unknown, map_label: "untrusted-mission-path" }] });
  assert.equal(cachedNodes.map_nodes[0].map_label, "Chernarus");
  assert.doesNotMatch(JSON.stringify([labelled, unknown, cachedNodes]), /untrusted-mission-path|processed_file|DayZServer_PS4/);

  const publicNodes = buildPublicMapNodesFromRows(publicRows);
  assert.equal(publicNodes.length, 3);
  assert.deepEqual(publicNodes.map((item) => item.name), ["PANDORA DayZ", "NukeTown DEATHMATCH", "Warlords PvP"]);
  assert.equal(publicNodes[2].sync_status, "pending");
  assert.equal(publicNodes[2].location_label, "Location awaiting metadata");
  assert.equal(JSON.stringify(publicNodes).includes("ip_address"), false);
  assert.equal(JSON.stringify(publicNodes).includes("London"), false);

  const filteredNodes = buildPublicMapNodesFromRows([
    ...publicRows,
    { ...baseRow, id: "private", status: "private", public_slug: "private-server", server_name: "Private Server" },
    { ...baseRow, id: "merged", merged_into_server_id: "canonical", public_slug: "merged-server", server_name: "Merged Server" },
  ]);
  assert.equal(filteredNodes.length, 3);

  const sanitizedSnapshot = sanitizePublicHomeStatsSnapshot({
    map_nodes: [
      {
        id: "safe-current",
        name: "Safe current node",
        platform: "Xbox One",
        country: "192.0.2.120",
        region: "192.0.2.120",
        location_label: "192.0.2.120",
        x: 40,
        y: 60,
        latitude: 51.5074,
        longitude: -0.1278,
        lat: 51.5074,
        lng: -0.1278,
        city: "London",
        ip_address: "8.8.8.8",
        approximate: false,
      },
      {
        id: "legacy-exact",
        name: "Legacy exact node",
        latitude: 51.5074,
        longitude: -0.1278,
      },
    ],
  });
  assert.equal(sanitizedSnapshot.map_nodes.length, 1);
  assert.deepEqual(sanitizedSnapshot.map_nodes[0], {
    id: "safe-current",
    name: "Safe current node",
    platform: "Xbox",
    display_name: "Safe current node",
    slug: null,
    mode: "UNKNOWN",
    server_type: "UNKNOWN",
    status: "pending",
    sync_status: "pending",
    active: false,
    x: 40,
    y: 60,
    country: null,
    region: null,
    approximate: true,
    location_label: "Location awaiting metadata",
  });
  assert.equal(JSON.stringify(sanitizedSnapshot).includes("latitude"), false);
  assert.equal(JSON.stringify(sanitizedSnapshot).includes("longitude"), false);
  assert.equal(JSON.stringify(sanitizedSnapshot).includes("ip_address"), false);

  console.log("GeoIP and public map node tests passed.");
}
