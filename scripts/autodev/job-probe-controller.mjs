// Short-lived synthetic host whose only job is to keep the watchdog pipe open.
import { spawn } from 'node:child_process';
const args = JSON.parse(process.argv[2]);
const helper = process.argv[3];
const child = spawn(helper, args, { stdio: ['pipe','ignore','ignore'], windowsHide: true });
child.on('error', () => process.exit(2));
child.on('exit', code => process.exit(code ?? 2));
if (process.argv[4] === 'exit-early') setTimeout(() => process.exit(0), 2000);
if (process.argv[4] === 'block') {
  // Synthetic test: the separate supervisor must enforce its deadline even
  // while this host's event loop cannot process timers or callbacks.
  const end = Date.now() + 12000;
  while (Date.now() < end) { /* intentionally blocked fixture */ }
}
