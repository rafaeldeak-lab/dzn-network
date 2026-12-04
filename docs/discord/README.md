# DZN help command rollout

The command serves three fixed links and responds ephemerally. It has no Discord outbound calls, production bot token, user storage, role changes, plan changes, or effect on scheduled posts.

## Isolated acceptance

1. Use a private Discord QA app and a private test guild, never customer servers. Configure `DZN_DISCORD_INTERACTIONS_APP_ID` and `DZN_DISCORD_INTERACTIONS_PUBLIC_KEY` as variables on an approved isolated Pages instance, with no live account bindings. These two values are the application's public metadata, not its bot token or OAuth secret. For isolated Pages use a separate project; the normal DZN managed preview hosts are intentionally blocked.
2. Only if the QA app has no existing interaction transport to preserve, save `https://<isolated-host>/api/discord/interactions` under General Information → Interactions Endpoint URL. Discord must accept the signed PING.
3. Register one guild-scoped CHAT_INPUT command by POST to `/api/v10/applications/{app.id}/guilds/{guild.id}/commands` with the QA credential supplied securely at runtime. Use `dzn-help-command.json` without `integration_types` or `contexts` for the guild-scoped request. Read the guild's existing command list first, avoid a same-name collision, and never overwrite the whole list.
4. Invoke `/dzn-help` four times in the private test channel, including on desktop and mobile. The runner sees the links; a second permitted test account sees no message. Check the three destinations and that no scheduled post or permission changed.

## After review and approval

1. Verify the exact official DZN app ID, that its existing global and guild commands don't collide, and whether it already has an Interactions Endpoint URL or any Gateway-based command consumers. The delivery modes are mutually exclusive; stop if switching would break anything. Do not rotate a bot token for rollout.
2. Verify the reviewed build is live and bind the two public application values to the approved production Pages deployment. Set the endpoint only once the configured build is available at `https://dayz-network.com/api/discord/interactions`.
3. After the production endpoint accepts the signed PING, create only `dzn-help` via single-command POST to `/api/v10/applications/{app.id}/commands` using `dzn-help-command.json`. Check the returned identity/name and re-read the exact command. Repeat the private invocation checks using the official app in DZN's private test channel. No manual post in a public channel.
4. Recheck Discovery Status. If eligible, opt into App Directory publishing only after reviewing the full checklist and the current policy. This command is not a substitute for Discord's other eligibility requirements.
5. To roll back, remove only the newly created command by exact ID, and restore the prior endpoint setting if it was changed. Do not reset the bot, change existing installs, or alter scheduled alerts.

References: [Discord interactions](https://docs.discord.com/developers/interactions/overview), [application commands](https://docs.discord.com/developers/interactions/application-commands), [App Directory](https://support-dev.discord.com/hc/en-us/articles/9506257727255-App-Directory-Intro).
