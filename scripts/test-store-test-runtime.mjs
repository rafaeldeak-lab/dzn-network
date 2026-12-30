import test from "node:test";
import assert from "node:assert/strict";
import { isSupportedWindowsNode, selectStoreTestNode } from "./run-store-commerce-runtime.mjs";

const bundled = "C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v1_1_x64__3k8sg7r9htsxt\\dependencies\\node\\bin";
const defaults = { platform: "win32", version: "24.15.0", execPath: "C:\\Program Files\\nodejs\\node.exe", env: { ProgramFiles: "C:\\Program Files", PATH: `C:\\Users\\user\\bin;${bundled}` }, probe: () => "v24.24.0" };

test("checks the Windows runtime version", () => {
  assert.equal(isSupportedWindowsNode("v24.15.0"), false);
  assert.equal(isSupportedWindowsNode("24.24.0"), true);
  assert.equal(isSupportedWindowsNode("25.0.0"), true);
  assert.equal(isSupportedWindowsNode("24.24"), false);
});

test("uses a suitable installed runtime and never selects an untrusted PATH entry", () => {
  assert.equal(selectStoreTestNode(defaults), `${bundled}\\node.exe`);
  assert.throws(() => selectStoreTestNode({ ...defaults, env: { ProgramFiles: "C:\\Program Files", PATH: "C:\\Users\\user\\bin" } }), /24\.24/);
  assert.throws(() => selectStoreTestNode({ ...defaults, probe: () => "v24.15.0" }), /24\.24/);
});

test("honours an explicit absolute override and leaves other platforms alone", () => {
  assert.equal(selectStoreTestNode({ ...defaults, env: { DZN_STORE_TEST_NODE: "C:\\tools\\node.exe" } }), "C:\\tools\\node.exe");
  assert.throws(() => selectStoreTestNode({ ...defaults, env: { DZN_STORE_TEST_NODE: "node.exe" } }), /24\.24/);
  assert.equal(selectStoreTestNode({ ...defaults, version: "24.24.0" }), defaults.execPath);
  assert.equal(selectStoreTestNode({ ...defaults, platform: "linux" }), defaults.execPath);
});
