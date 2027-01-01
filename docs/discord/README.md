# DZN help command rollout

## Network stats: staged release

`/dzn-stats` privately displays only the existing public network totals and their
snapshot and latest ADM-import times. It does not provide personal statistics.
Missing, malformed or over-24-hour-old snapshots return an unavailable message.
It shares `/dzn-find`'s existing hourly and daily reservation ceiling; this is
not a cap on rejected requests, D1 rows, shared traffic or Cloudflare charges.

After the reviewed build is deployed, an owner-only `release-stats` endpoint is
available only while `DZN_DISCORD_STATS_RELEASE_ENABLED=true`. Inspect first;
the registration requires the exact existing help and finder commands and
creates only the stats command. An uncertain create retains the shared durable
registration lock. Disable the release flag after verified registration, then
test a real signed Discord interaction. No command is registered merely by
merging the code.

## Server finder: staged, not registered

`dzn-find-command.json` defines a separate `/dzn-find` command with optional
platform, mode and region filters. After an atomic reservation, the interaction
handler reads only the existing signed-out DZN directory snapshot, sends
results privately, labels the snapshot time and refuses missing or over-24-hour
data. Before showing a result it checks current server visibility and returns
current public listing fields; missing or hidden records are not shown. This
uses one additional bounded database read for up to 20 snapshot candidates.
No Discord server data, player profiles or credentials are sent to the
directory.

This definition does not register the command or make it live. Before release,
check the production preview and deployment protections, run the full required
checks, review the exact change and apply `0128_discord_find_budget.sql` through
the tracked production migration workflow. An owner-only release endpoint is
disabled unless `DZN_DISCORD_FIND_RELEASE_ENABLED=true`; when enabled it
verifies the existing global help command and a fresh public snapshot, refuses
conflicts, creates only the finder and verifies Discord's readback. A durable
lock prevents retries after an uncertain write; it requires investigation, not
an automatic reset. Never bulk-overwrite commands. Verify a real invocation by a
regular member in a separately controlled installation. Run
`npm run test:discord-discovery-recovery` for the local interaction tests.

The global limiter permits at most 60 reserved finder snapshot reads per UTC
hour and 600 per UTC day. Rejected attempts still invoke the Worker and attempt
a budget update. The limits therefore do not cap all requests or all database
operations, and cannot guarantee the shared Cloudflare account avoids charges.

The command returns an ephemeral response with four links: free Player Hub, server setup, the public server browser and community help. The interaction handler makes no outbound Discord calls, writes no user data and does not affect billing, roles or scheduled posts.

## Isolated acceptance

1. Use a private Discord QA app and test guild, never customer servers. In a separate isolated Pages project with no live bindings, configure the application's public ID and public key as `DZN_DISCORD_INTERACTIONS_APP_ID` and `DZN_DISCORD_INTERACTIONS_PUBLIC_KEY`. DZN's regular managed previews are intentionally blocked.
2. If the QA app has no existing transport to preserve, save the isolated `/api/discord/interactions` URL in its Developer Portal. Discord must accept its signed PING.
3. Read the QA guild command list. If there is no collision, register only `dzn-help` there using `dzn-help-command.json` without `integration_types` or `contexts`. Never bulk-overwrite commands.
4. Run the four private checks below in that QA guild. This is not a substitute for the official pilot.

## Official DZN guild pilot: no global registration

1. Obtain independent review and approval for the pilot. Verify the exact official app, the active reviewed Pages build, its public ID/key bindings and the current endpoint or Gateway consumers. Inspect both guild and global command lists with the owner release preflight. Stop for conflicting commands, uncertain ownership, any existing global /dzn-help, or a transport change that would break other functionality. Do not rotate credentials.
2. Verify Discord's signed PING for `https://dayz-network.com/api/discord/interactions` before registering the command. An unsigned endpoint check does not count.
3. Use only **guild** mode of the approved owner release path. It targets the DZN guild with `default_member_permissions: "0"`. That defaults to administrator access, not a channel lock or an owner-only lock. Check the guild's command overrides and confirm a normal member in an ordinary channel cannot invoke the pilot. Never broaden access just to test it.
4. From Discord's trusted guild command list, record the application ID, guild ID and exact command ID. A success notice alone does not identify which object to roll back. Do not add a second command or repeat a write when the state is unconfirmed.
5. Run the four private checks below in DZN's OWNER ONLY `#testing`. Do not register a global command unless all four real invocations pass and wider release is separately approved.

## Four private checks

Run four actual invocations, covering desktop and mobile where possible. Record the device, channel and result for each. For every run:

- The invoker sees the response and a second account with access to that channel sees no response or notification. No public test message or scheduled update is sent.
- The four destinations are correct: [free Player Hub](https://dayz-network.com/player), [server setup](https://dayz-network.com/setup), [public server browser](https://dayz-network.com/servers) and the official DZN community invite. For the Player Hub, starting signed out must lead back to the player destination after sign-in, not a paid owner setup flow.
- No command permissions or scheduled-post settings changed. A fixture, unsigned request or green CI run is not a real invocation.

## Separately approved wider release

1. Verify the exact tested revision and recorded pilot evidence. Only then use the approved **global** release path for the existing `dzn-help-command.json`. Confirm the exact global ID from Discord independently of the guild pilot ID. Both scopes can have the same name.
2. Verify an ordinary member in a controlled server installation can see and invoke the global command and only they can see their response. Use a controlled installation without the pilot to distinguish the two scopes. Once the global command works and cleanup is approved, remove only the verified pilot ID if no longer needed.
3. Treat App Directory listing as a separate decision. Recheck its current eligibility and do not enable discovery merely to test the command.

## Rollback

Verify scope and exact ID before removing only the command created by that release. Re-read the affected command list after removal. Restore a prior endpoint only if changed for this release and safe to restore. Do not bulk-overwrite commands, reset the bot, change installs or touch scheduled alerts.

References: [Discord interactions](https://docs.discord.com/developers/interactions/overview), [application commands and permissions](https://docs.discord.com/developers/interactions/application-commands), [App Directory](https://support-dev.discord.com/hc/en-us/articles/9506257727255-App-Directory-Intro).
# Pro command candidate

`dzn-pro-command.json` describes a guild-only `/dzn-pro` command. The handler
uses the signed Discord caller and current guild, checks the caller's current
server-management permission and active DZN Pro entitlement, and returns only
that owner's servers connected to the current guild in a private reply. It does
not assign roles. This definition does not register the command or make it live;
registration must first preserve the existing commands and pass the guarded
release and real-user checks.
