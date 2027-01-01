/*
 * Local inference worker for the Windows host. The host supplies the paths to
 * its pinned llama.cpp runtime and model, and launches this program inside the
 * no-network sandbox and job watchdog. This program cannot establish either
 * boundary itself and is not a service, publisher, or release authorization.
 * Its result is untrusted proposal text which must be reviewed and validated.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const MAX_PROMPT_BYTES = 65536;
const MAX_OUTPUT_BYTES = 262144;
const MAX_RUNTIME_MS = 180000;

function regularFile(value, maximum) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw new Error('invalid input');
  const item = fs.lstatSync(value);
  if (!item.isFile() || item.isSymbolicLink() || item.nlink !== 1 || item.size < 1 || item.size > maximum) throw new Error('invalid input');
  return fs.realpathSync(value);
}

function main() {
  if (process.platform !== 'win32' || process.argv.length !== 6) throw new Error('invalid host configuration');
  const runtime = regularFile(process.argv[2], 512 * 1024 * 1024);
  const model = regularFile(process.argv[3], 64 * 1024 * 1024 * 1024);
  const [inputName, outputName] = process.argv.slice(4);
  // Names are chosen by the host, cannot escape the isolated workspace, and
  // must differ so input is never replaced by generated content.
  if (![inputName, outputName].every((name) => /^[a-z][a-z0-9-]{0,63}\.txt$/.test(name)) || inputName === outputName) {
    throw new Error('invalid host configuration');
  }
  if ([inputName, outputName].some((name) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\.txt$/.test(name))) {
    throw new Error('invalid host configuration');
  }
  if (path.basename(runtime).toLowerCase() !== 'llama-cli.exe') throw new Error('invalid host configuration');
  const workspace = fs.realpathSync(process.cwd());
  if (!fs.statSync(workspace).isDirectory()) throw new Error('invalid workspace');
  const promptPath = path.join(workspace, inputName);
  const outputPath = path.join(workspace, outputName);
  const prompt = regularFile(promptPath, MAX_PROMPT_BYTES);
  if (path.dirname(prompt).toLowerCase() !== workspace.toLowerCase() || fs.existsSync(outputPath)) throw new Error('invalid workspace');

  const root = process.env.SystemRoot || process.env.SYSTEMROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('invalid host configuration');
  // Do not forward credentials, proxy settings, provider configuration or
  // arbitrary task environment to the inference process.
  const environment = { SystemRoot: root, WINDIR: root, PATH: `${path.join(root, 'System32')};${root}` };
  const args = ['-m', model, '--offline', '--single-turn', '--reasoning', 'off', '--no-display-prompt', '--color', 'off',
    '-c', '4096', '-n', '512', '--temp', '0', '-f', prompt];
  const child = spawn(runtime, args, { cwd: workspace, env: environment, windowsHide: true, shell: false,
    stdio: ['ignore', 'pipe', 'ignore'] });
  let size = 0, stopped = false;
  const chunks = [];
  const timer = setTimeout(() => { stopped = true; child.kill(); }, MAX_RUNTIME_MS);
  child.stdout.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_OUTPUT_BYTES) { stopped = true; child.kill(); return; }
    chunks.push(chunk);
  });
  child.on('error', () => { stopped = true; });
  child.on('close', (code, signal) => {
    clearTimeout(timer);
    if (stopped || code !== 0 || signal !== null || size === 0) { process.exitCode = 1; return; }
    try {
      // The result is data inside the isolated workspace, not executable host
      // instructions. Never overwrite an existing artifact.
      fs.writeFileSync(outputPath, Buffer.concat(chunks), { flag: 'wx' });
    } catch { process.exitCode = 1; }
  });
}

try { main(); } catch { process.exitCode = 1; }
