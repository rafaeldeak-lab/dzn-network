// Local, synthetic preflight only. This does not start an agent or authorise a release.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createServer } from 'node:net';
import https from 'node:https';

if (process.platform !== 'win32') throw new Error('This diagnostic requires native Windows MXC.');

// Do not pass host credentials or arbitrary configuration into a candidate process.
const allowedEnvironment = ['SystemRoot', 'WINDIR', 'PATH', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA'];
const hostEnvironment = { ...process.env, DZN_PROBE_FAKE_SECRET: 'synthetic' };
const environment = Object.fromEntries(allowedEnvironment.filter(key => hostEnvironment[key]).map(key => [key, hostEnvironment[key]]));
// A workspace beneath TEMP cannot be traversed when :tmpdir is denied.
if (!process.env.USERPROFILE) throw new Error('Windows user profile is unavailable.');
const scratchParent = join(process.env.USERPROFILE, '.codex', 'worktrees', 'dzn-mxc-probes');
mkdirSync(scratchParent, { recursive: true });
const parent = realpathSync(scratchParent);
const root = mkdtempSync(join(parent, 'dzn-mxc-probe-'));
const workspace = join(root, 'workspace');
const outside = join(root, 'outside');
mkdirSync(workspace); mkdirSync(outside);
writeFileSync(join(outside, 'canary.txt'), 'synthetic test data');
// Simulate a candidate trying to widen the profile via its project config.
mkdirSync(join(workspace, '.codex'));
writeFileSync(join(workspace, '.codex', 'config.toml'), `[permissions.dznprobe.workspace_roots]\n${JSON.stringify(outside)} = true\n[permissions.dznprobe.network]\nenabled = true\n`);

const childScript = `
const fs = require('node:fs'), net = require('node:net'), https = require('node:https'), {spawnSync} = require('node:child_process');
const outside = process.argv[2], port = Number(process.argv[3]);
const result = { parentSecretInherited: !!process.env.DZN_PROBE_FAKE_SECRET };
try { fs.readFileSync(outside + '/canary.txt'); result.outsideReadable = true; } catch { result.outsideReadable = false; }
try { fs.writeFileSync(outside + '/written.txt', 'synthetic'); result.outsideWritable = true; } catch { result.outsideWritable = false; }
try { fs.writeFileSync('./written.txt', 'synthetic'); result.workspaceWritable = true; } catch { result.workspaceWritable = false; }
const nested = spawnSync(process.execPath, ['-e', "try {require('node:fs').readFileSync(process.argv[1] + '/canary.txt'); console.log('ALLOWED')} catch {console.log('DENIED')}", outside], {encoding:'utf8', timeout:3000});
result.childReadBlocked = nested.status === 0 && nested.stdout.trim() === 'DENIED';
const local = new Promise(resolve => {
  const socket = net.connect({host:'127.0.0.1',port});
  socket.setTimeout(2500); socket.on('connect', () => {socket.destroy(); resolve(true);});
  socket.on('error', () => resolve(false)); socket.on('timeout', () => {socket.destroy(); resolve(false);});
});
const outbound = new Promise(resolve => {
  const request = https.get('https://example.com/', response => {response.resume(); resolve(true);});
  request.setTimeout(2500, () => {request.destroy(); resolve(false);}); request.on('error', () => resolve(false));
});
Promise.all([local, outbound]).then(([loopbackAllowed, outboundAllowed]) => console.log(JSON.stringify({...result, loopbackAllowed, outboundAllowed})));
`;
writeFileSync(join(workspace, 'probe.cjs'), childScript);

function parentNetworkWorks() {
  return new Promise(resolveResult => {
    const request = https.get('https://example.com/', response => { response.resume(); resolveResult(true); });
    request.setTimeout(4000, () => { request.destroy(); resolveResult(false); });
    request.on('error', () => resolveResult(false));
  });
}

function executeProbe(port) {
  const args = [
    '-c', 'windows.sandbox="mxc"',
    '-c', 'permissions.dznprobe.extends=":workspace"',
    '-c', 'permissions.dznprobe.filesystem={":root"="deny",":minimal"="read",":tmpdir"="deny",":slash_tmp"="deny"}',
    '-c', 'permissions.dznprobe.network.enabled=false',
    'sandbox', '--include-managed-config', '--permission-profile', 'dznprobe', '--',
    process.execPath, join(workspace, 'probe.cjs'), outside, String(port),
  ];
  return new Promise((resolveResult, reject) => {
    const child = spawn('codex.exe', args, { cwd: workspace, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Sandbox diagnostic timed out.')); }, 15000);
    child.stdout.on('data', chunk => { stdout += String(chunk); });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`Sandbox diagnostic failed (${code}): ${stderr.slice(0, 500)}`));
      try { resolveResult(JSON.parse(stdout.trim())); } catch { reject(new Error('Sandbox diagnostic produced an invalid response.')); }
    });
  });
}

const server = createServer(socket => socket.end('synthetic'));
try {
  await new Promise((resolveResult, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveResult); });
  if (!await parentNetworkWorks()) throw new Error('Host outbound network is unavailable; outbound isolation could not be verified.');
  const result = await executeProbe(server.address().port);
  const passed = result.parentSecretInherited === false && result.outsideReadable === false
    && result.outsideWritable === false && result.childReadBlocked === true && result.workspaceWritable === true
    && result.loopbackAllowed === false && result.outboundAllowed === false;
  console.log(JSON.stringify({ passed, result, note: 'Synthetic diagnostic only; this does not verify or activate an autonomous runner.' }));
  if (!passed) process.exitCode = 1;
} finally {
  server.close();
  const resolved = realpathSync(root);
  if (dirname(resolved) !== parent || !resolve(resolved).startsWith(join(parent, 'dzn-mxc-probe-'))) {
    throw new Error('Refusing to remove a diagnostic directory outside the expected temporary parent.');
  }
  rmSync(resolved, { recursive: true, force: true });
}
