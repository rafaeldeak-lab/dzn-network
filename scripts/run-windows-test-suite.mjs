import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { selectStoreTestNode } from "./run-store-commerce-runtime.mjs";

// Run npm and all of its child test commands with the same supported Node.
// The existing selector only accepts an explicit override or the protected
// installed Codex runtime; it does not search arbitrary writable PATH entries.
export function windowsTestInvocation({ version, execPath, env, probe }) {
  const npm = env.npm_execpath;
  if (!npm || !path.win32.isAbsolute(npm) || !/[\\/]npm-cli\.js$/i.test(npm)) {
    throw new Error("Run this test through npm run test:windows so npm's CLI can be located.");
  }
  const node = selectStoreTestNode({ platform: "win32", version, execPath, env, probe });
  const childEnv = { ...env };
  const pathKey = Object.keys(childEnv).find((key) => key.toLowerCase() === "path") ?? "Path";
  childEnv[pathKey] = `${path.win32.dirname(node)};${childEnv[pathKey] ?? ""}`;
  return { node, args: [npm, "test"], env: childEnv };
}

function main() {
  if (process.platform !== "win32") throw new Error("This command is for Windows; use npm test on other platforms.");
  const invocation = windowsTestInvocation({ version: process.versions.node, execPath: process.execPath, env: process.env,
    probe: (candidate) => {
      const result = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 10000, windowsHide: true });
      return result.status === 0 ? result.stdout.trim() : "";
    } });
  console.log("Windows full test suite: using the supported Node runtime for npm and child tests.");
  const result = spawnSync(invocation.node, invocation.args, { cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: invocation.env, stdio: "inherit", windowsHide: true });
  if (result.error) throw new Error(`Could not start the Windows test suite: ${result.error.message}`);
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
