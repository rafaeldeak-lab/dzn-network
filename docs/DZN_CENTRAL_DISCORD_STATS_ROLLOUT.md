# Weekly network stats in the central DZN Discord

This sends a new weekly **snapshot**, not a seven-day leaderboard or a look-back at the current lifetime totals. It is separate from advertiser announcements, Pulse messages and the posting preferences of customer Discord guilds. It never uses customer webhooks. Customer auto-posts retain their existing opt-in and subscription rules.

## Safe verification order

1. Run the central stats helper, cron-route, Worker scheduling and installed-guild cadence tests four times in the sandbox. Confirm Friday, Monday before the window, manual worker runs and absent settings cannot send anything; simultaneous Monday attempts should produce one message and one durable receipt.
2. Stage Pages and the auto-update Worker with both weekly flags unset or false. Review and apply only the additive central delivery receipt migration separately. Do not apply a batch of unrelated migrations.
3. Before any activation, choose the dedicated network-stats text channel in DZN’s own Discord server and verify the existing DZN bot has View Channel, Send Messages, Embed Links and Read Message History there. Exercise a private delivery against the separate test environment first. Never send test posts into the public stats channel. Ensure the public home-stats snapshot is fresh.
4. Configure the exact guild and verified channel in Pages using `DZN_CENTRAL_STATS_GUILD_ID` and `DZN_CENTRAL_STATS_CHANNEL_ID`. Enable `DZN_CENTRAL_STATS_WEEKLY_ENABLED` in Pages and the auto-update Worker only when the private gate has passed. Preserve all existing bot, scheduler, advertiser, and billing credentials and settings. Do not reuse the advertiser feature flag.
5. The auto-update Worker attempts this on five-minute ticks during Monday 18:00–18:59 UTC. The Pages runtime also checks the window. It does not backfill missed weeks or treat a dry-run, permission check or manual preview as a real delivery. Verify the first scheduled message in the configured channel and its single stored receipt.

## Deploying a transport-only repair

After human review and CI, deploy and verify Pages first, then use an operator-reviewed, code-only release of the auto-update Worker from the same merged revision. Do not use the bootstrap workflow for this repair: it rewrites the cron secret after the code deploy. A Pages-only rollout leaves the old scheduler unable to reach it; a Worker-only rollout can reach old Pages and consume a weekly claim before a send is possible. Keep the window, flags, channel, and credentials unchanged. The currently enabled Worker flag is dashboard-managed plaintext; preserve it with keep_vars and verify the effective weekly flag and cron-secret binding on the final active version. Verify the Pages production bindings and exact destination as well. Do not copy or rewrite secret values. Verify both versions before the next scheduled window; do not replay a missed week or delete a receipt.

Both credentialed POSTs use manual redirects on the pinned Cloudflare compatibility date and treat 3xx as a failed hop without following Location. An unexpected Discord redirect leaves an uncertain receipt, so the scheduler never sends a replacement for that period.

To pause, turn off the weekly setting in the Worker and Pages. Existing delivery receipts do not need to be deleted and should be retained to avoid replay.
