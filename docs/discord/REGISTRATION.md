# Scoped Discord help registration

The public interactions handler stays credential-free. This optional registration route is disabled unless a release mode is set. It uses the official app's existing encrypted client credentials in place, requesting only the applications.commands.update scope. It does not read messages, post replies, change tier access, rotate the token, or disclose a credential. Do not copy production credentials to GitHub, a workstation, or a QA app.

## Verification before activation

- Review the exact release route and verify the scoped provider exchange with fixtures. Run the isolated app QA in the separate interactions rollout runbook. Use the owner-only read-only command-list check before switching transport. Confirm no existing interaction endpoint, Gateway listener, or active commands would be displaced. The HTTP and Gateway interaction transport modes are mutually exclusive. Stop rather than switch the app if there is a dependency.
- Verify the canonical build and the public signature-verification bindings. Verify Discord's signed PING when setting the endpoint. Do not register a visible command before the endpoint works.
- Start in guild mode for the exact DZN Network guild, then invoke in the private #testing channel. Check reply visibility using a second permitted QA account, the fixed support links, and absence of public messages. Leave global mode disabled until that private check passes.
- Only the signed-in platform owner on the canonical site can use the release action. One command only, list first, stop on any same-name mismatch, and re-read the exact Discord command ID after success. If a submission fails or its outcome is unknown, verify the existing list before any later attempt. Never use the bulk overwrite endpoint.
- Review whether to remove the one test-guild registration after global registration to avoid duplicates. If approved, remove only the exact verified test command ID. Unset the release mode and redeploy after completing the operation. App Directory publishing and paid features remain separate.
