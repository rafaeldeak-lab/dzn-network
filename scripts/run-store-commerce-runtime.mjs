import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export function isSupportedWindowsNode(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return false;
  const major = Number(match[1]);
  return major > 24 || (major === 24 && Number(match[2]) >= 24);
}

export function selectStoreTestNode({ platform, version, execPath, env, probe }) {
  if (platform !== "win32" || isSupportedWindowsNode(version)) return execPath;

  // The override is optional and deliberately explicit. Otherwise only inspect
  // the Codex runtime under Windows' protected application directory.
  const override = env.DZN_STORE_TEST_NODE;
  const root = path.win32.join(env.ProgramFiles || "C:\\Program Files", "WindowsApps");
  const installed = (env.PATH || env.Path || "").split(";").filter(Boolean).filter((dir) => {
    const relative = path.win32.relative(root, path.win32.resolve(dir));
    return /^OpenAI\.CodexPrimaryRuntime\.[^\\]+_3k8sg7r9htsxt\\dependencies\\node\\bin$/i.test(relative);
  }).map((dir) => path.win32.join(dir, "node.exe"));
  const candidates = override ? [override] : installed;
  for (const candidate of candidates) {
    if (path.win32.isAbsolute(candidate) && isSupportedWindowsNode(probe(candidate))) return candidate;
  }
  throw new Error("The Windows Store test needs Node.js 24.24 or newer. Update Node.js or set DZN_STORE_TEST_NODE to a trusted newer node.exe.");
}

function main() {
  const node = selectStoreTestNode({
    platform: process.platform, version: process.versions.node, execPath: process.execPath, env: process.env,
    probe: (candidate) => {
      const result = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 10000, windowsHide: true });
      return result.status === 0 ? result.stdout.trim() : "";
    },
  });
  if (node !== process.execPath) console.log("Windows Store test: using the installed newer Node runtime.");
  const result = spawnSync(node, ["--import", "tsx", fileURLToPath(new URL("./test-store-commerce-runtime.ts", import.meta.url))], { stdio: "inherit", windowsHide: true });
  if (result.error) throw new Error(`Could not start the Store test: ${result.error.message}`);
  process.exitCode = result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
