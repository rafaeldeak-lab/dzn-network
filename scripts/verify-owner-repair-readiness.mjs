import { pathToFileURL } from "node:url";

const base = "https://dayz-network.com";

export async function verifyOwnerRepairReadiness(fetcher = fetch) {
  const request = async path => {
    try { return await fetcher(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(15000) }); }
    catch { throw new Error("A production readiness check could not be completed."); }
  };
  const home = await request("/");
  if (home.status !== 200) throw new Error("Production homepage is unavailable.");
  const mock = await request("/api/auth/mock/start");
  if (mock.status !== 302 || mock.headers.get("location") !== "/login?error=mock_disabled") throw new Error("Mock authentication is not confirmed disabled.");
  const vault = await request("/api/player/vault");
  if (![401, 403].includes(vault.status)) throw new Error("Signed-out Vault access was not denied.");
  const discord = await request("/api/auth/discord/start?returnTo=%2Fdashboard");
  let destination;
  try { destination = new URL(discord.headers.get("location") || ""); } catch { throw new Error("Discord login did not return a valid authorization redirect."); }
  if (discord.status !== 302 || destination.protocol !== "https:" || destination.hostname !== "discord.com" || destination.port || destination.username || destination.password || destination.pathname !== "/oauth2/authorize") throw new Error("Discord login did not return the expected authorization redirect.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await verifyOwnerRepairReadiness();
    console.log("Public readiness checks passed. No configuration repair or database write was performed.");
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
