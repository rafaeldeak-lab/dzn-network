// Short-lived synthetic host whose only job is to keep the watchdog pipe open.
import { spawn } from 'node:child_process';
const args = JSON.parse(process.argv[2]);
const helper = process.argv[3];
const child = spawn(helper, args, { stdio: ['pipe','ignore','ignore'], windowsHide: true });
child.on('error', () => process.exit(2));
child.on('exit', code => process.exit(code ?? 2));
