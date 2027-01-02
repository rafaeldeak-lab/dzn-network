import assert from "node:assert/strict";
import test from "node:test";
import { windowsTestInvocation } from "./run-windows-test-suite.mjs";

const bundled = "C:\\Program Files\\WindowsApps\\OpenAI.CodexPrimaryRuntime.v1_1_x64__3k8sg7r9htsxt\\dependencies\\node\\bin";
const npm = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js";
const input = { version: "24.15.0", execPath: "C:\\Program Files\\nodejs\\node.exe",
  env: { ProgramFiles: "C:\\Program Files", Path: `C:\\Users\\user\\bin;${bundled}`, npm_execpath: npm },
  probe: () => "v24.24.0" };

test("uses the protected runtime for npm and every child test", () => {
  const result = windowsTestInvocation(input);
  assert.equal(result.node, `${bundled}\\node.exe`);
  assert.deepEqual(result.args, [npm, "test"]);
  assert.ok(result.env.Path.startsWith(`${bundled};`));
  assert.equal(input.env.Path, `C:\\Users\\user\\bin;${bundled}`);
});

test("fails when npm or a supported runtime cannot be verified", () => {
  assert.throws(() => windowsTestInvocation({ ...input, env: { ...input.env, npm_execpath: "npm-cli.js" } }), /npm's CLI/);
  assert.throws(() => windowsTestInvocation({ ...input, probe: () => "v24.15.0" }), /24\.24/);
  assert.throws(() => windowsTestInvocation({ ...input, env: { ...input.env, Path: "C:\\Users\\user\\bin" } }), /24\.24/);
});
