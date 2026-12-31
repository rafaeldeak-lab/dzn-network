# DZN help command rollout

## Server finder: staged, not registered

`dzn-find-command.json` defines a separate `/dzn-find` command with optional
platform, mode and region filters. The interaction handler reads only the
signed-out DZN server directory, sends the results privately, labels stale data
and fails safely when the directory cannot be reached. No Discord server data,
player profiles, session cookies or credentials are sent to that directory.

This definition does not register the command or make it live. Before release,
check the production preview and deployment protections, run the full required
checks and review the exact change. Register only this one command through a
verified owner-controlled release path that detects an existing conflicting
command and verifies the result; never bulk-overwrite other commands. Verify a
real invocation by a regular member in a separately controlled installation.
Run `npm run test:discord-discovery-recovery` for the local interaction tests.
The existing help-command inspection deliberately rejects extra commands; its
checks must be updated and tested to recognise the finder before registration.
The finder also needs an enforced abuse and usage limit before registration: a
two-second timeout and response-size limit do not bound aggregate request volume
or guarantee that the shared Cloudflare account will avoid extra charges.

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
