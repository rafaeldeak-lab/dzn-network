import assert from "node:assert/strict";
import { LEGACY_BLOCK, removeLegacyBlock, prepareCandidate } from "./prepare-adm-worker-overload-fix.mjs";

const before = `prefix\n${LEGACY_BLOCK}suffix\n`;
assert.equal(removeLegacyBlock(before), "prefix\nsuffix\n", "Only the exact known block may be removed.");
assert.throws(() => removeLegacyBlock("no matching block"));
assert.throws(() => removeLegacyBlock(`${LEGACY_BLOCK}${LEGACY_BLOCK}`));
assert.throws(() => prepareCandidate(before), /does not match/, "Unknown live source must fail closed.");
console.log("ADM worker hotfix preparation: passed");
