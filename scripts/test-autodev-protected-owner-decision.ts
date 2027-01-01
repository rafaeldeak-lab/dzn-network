import assert from "node:assert/strict";
import { consumeProtectedOwnerDecision } from "./autodev/protected-owner-decision";
import { ownerPublishEnabled } from "./autodev/protected-publisher-readiness";

async function main() {
  assert.equal(ownerPublishEnabled(), false, "Publishing remains blocked until the installed host and evidence controls are verified.");
  let called = false;
  const fakeStore = { consumeOwnerDecision: async () => { called = true; return "consumed" as const; } };
  const input = { store: fakeStore as never, authorityId: "authority", taskId: "task",
    id: "12345678-1234-4123-8123-123456789abc", ownerDiscordId: "123", pullRequestNumber: 613,
    baseSha: "a".repeat(40), headSha: "b".repeat(40) };
  assert.equal(await consumeProtectedOwnerDecision(input), "denied");
  assert.equal(called, false, "An arbitrary store cannot consume an owner decision.");
  console.log("Protected owner decisions deny an untrusted store before reading credentials or contacting a provider.");
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
