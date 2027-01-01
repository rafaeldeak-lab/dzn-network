// Opt-in local diagnostic with synthetic, short-lived processes. This does not
// start an agent or prove an autonomous runner is safe for production.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

if (process.platform !== 'win32' || !process.env.USERPROFILE || !process.env.SystemRoot) throw new Error('Native Windows profile required.');
const codex = process.env.DZN_TEST_CODEX_EXECUTABLE;
const pin = process.env.DZN_TEST_CODEX_SHA256;
if (!codex || !isAbsolute(codex) || !pin || !/^[a-f0-9]{64}$/.test(pin)
  || createHash('sha256').update(readFileSync(codex)).digest('hex') !== pin) throw new Error('Host-pinned Codex executable required.');
const parentExitsFirst = process.argv.includes('--parent-exits-first');
const parentOnly = process.argv.includes('--parent-only');
if (parentExitsFirst && parentOnly) throw new Error('Select one diagnostic mode.');
const parentPath = join(process.env.USERPROFILE, '.codex', 'worktrees', 'dzn-mxc-probes');
mkdirSync(parentPath, { recursive: true });
const parent = realpathSync(parentPath);
const root = mkdtempSync(join(parent, 'dzn-descendant-probe-'));
const originalRoot = realpathSync(root);
const originalIdentity = lstatSync(root, { bigint: true });
const workspace = join(root, 'workspace');
mkdirSync(workspace);
const allowed = ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA'];
const env = Object.fromEntries(allowed.filter(key => process.env[key]).map(key => [key, process.env[key]]));
const descendant = `const fs=require('node:fs'); fs.writeFileSync('child-started.txt','synthetic'); setTimeout(() => { fs.writeFileSync('descendant-survived.txt','synthetic'); }, 2500);`;
const worker = `const {spawn}=require('node:child_process'); const fs=require('node:fs');
const child=spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {stdio:'ignore'}); child.unref();
fs.writeFileSync('started.txt','synthetic');
${parentExitsFirst ? "const ready=setInterval(() => { if (fs.existsSync('child-started.txt')) {clearInterval(ready); setTimeout(() => process.exit(0), 250);} }, 25);" : ''}
setTimeout(() => process.exit(0), 5000);`;
writeFileSync(join(workspace, 'worker.cjs'), worker);
const args = ['-c', 'windows.sandbox="mxc"', '-c', 'permissions.dznprobe.extends=":workspace"',
  '-c', 'permissions.dznprobe.filesystem={":root"="deny",":minimal"="read",":tmpdir"="deny",":slash_tmp"="deny"}',
  '-c', 'permissions.dznprobe.network.enabled=false', 'sandbox', '--include-managed-config', '--permission-profile', 'dznprobe', '--',
  process.execPath, join(workspace, 'worker.cjs')];
let child;
function running() { return child && child.exitCode === null && child.signalCode === null && Number.isSafeInteger(child.pid); }
function terminateTree() {
  if (!running()) return false;
  const killed = spawnSync(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
    { env, windowsHide: true, encoding: 'utf8', timeout: 5000 });
  return killed.status === 0;
}
try {
  child = spawn(codex, args, { cwd: workspace, env, windowsHide: true, stdio: 'ignore' });
  child.on('error', () => {});
  const deadline = Date.now() + 10000;
  while ((!existsSync(join(workspace, 'started.txt')) || !existsSync(join(workspace, 'child-started.txt'))) && Date.now() < deadline && running()) await delay(50);
  if (!existsSync(join(workspace, 'started.txt')) || !existsSync(join(workspace, 'child-started.txt'))) throw new Error('The sandbox fixture and descendant did not both start.');
  if (parentExitsFirst) await delay(1500);
  else if (parentOnly) child.kill();
  else if (!terminateTree()) throw new Error('Synthetic process tree termination did not succeed.');
  await delay(3500);
  const survived = existsSync(join(workspace, 'descendant-survived.txt'));
  console.log(JSON.stringify({ mode: parentExitsFirst ? 'parent-exits-first' : parentOnly ? 'parent-only' : 'tree',
    descendantSurvived: survived, note: 'Synthetic diagnostic only; process-tree termination is not an independent watchdog or production release evidence.' }));
  if (survived) process.exitCode = 1;
} finally {
  // Clean only the process we launched. The synthetic descendant exits on its
  // own within 2.5 seconds, so an orphan from the negative control is bounded.
  if (running()) terminateTree();
  await delay(5500);
  const actual = realpathSync(root);
  const identity = lstatSync(root, { bigint: true });
  if (actual !== originalRoot || dirname(actual) !== parent || !resolve(actual).startsWith(join(parent, 'dzn-descendant-probe-'))
    || !identity.isDirectory() || identity.isSymbolicLink() || originalIdentity.ino === 0n
    || identity.dev !== originalIdentity.dev || identity.ino !== originalIdentity.ino) throw new Error('Unexpected diagnostic directory.');
  rmSync(actual, { recursive: true, force: true });
}
