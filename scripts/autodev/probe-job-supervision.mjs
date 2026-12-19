// Synthetic local feasibility test. Never used to run DZN production work.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
if (process.platform !== 'win32' || !process.env.USERPROFILE) throw new Error('Native Windows profile required.');
function hostPinned(path, pin) {
  return path && isAbsolute(path) && pin && /^[a-f0-9]{64}$/.test(pin)
    && createHash('sha256').update(readFileSync(path)).digest('hex') === pin;
}
const probe = process.env.DZN_TEST_JOB_PROBE_EXECUTABLE;
if (!hostPinned(probe, process.env.DZN_TEST_JOB_PROBE_SHA256)) throw new Error('Host-pinned synthetic job probe required.');
const sandbox = process.argv.includes('--sandbox');
const hostDeath = process.argv.includes('--host-death');
const paused = process.argv.includes('--paused');
const deadlineMode = process.argv.includes('--deadline');
const lateControl = process.argv.includes('--late-control');
const earlyHostControl = process.argv.includes('--early-host-control');
const earlyWorkerControl = process.argv.includes('--early-worker-control');
const delayObserverControl = process.argv.includes('--delay-observer-control');
const clockJumpControl = process.argv.includes('--clock-jump-control');
if (deadlineMode && (paused || hostDeath)) throw new Error('Select a single failure mode.');
if (lateControl && !deadlineMode) throw new Error('The late control requires a deadline test.');
if (earlyHostControl && (!deadlineMode || lateControl)) throw new Error('The early-host control requires a separate deadline test.');
if (earlyWorkerControl && (!deadlineMode || lateControl || earlyHostControl)) throw new Error('The early-worker control requires a separate deadline test.');
if (delayObserverControl && !earlyWorkerControl) throw new Error('The delayed observer control requires the early-worker control.');
if (clockJumpControl && (!deadlineMode || lateControl || earlyHostControl || earlyWorkerControl)) throw new Error('The clock-jump control requires a separate deadline test.');
const codex = process.env.DZN_TEST_CODEX_EXECUTABLE;
if (sandbox && !hostPinned(codex, process.env.DZN_TEST_CODEX_SHA256)) throw new Error('Host-pinned Codex executable required.');
const parentPath = join(process.env.USERPROFILE, '.codex', 'worktrees', 'dzn-job-probes');
mkdirSync(parentPath, { recursive: true });
const parent = realpathSync(parentPath);
const allowed = ['SystemRoot','SYSTEMROOT','WINDIR','PATH','PATHEXT','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','LOCALAPPDATA'];
const env = Object.fromEntries(allowed.filter(k => process.env[k]).map(k => [k,process.env[k]]));
const nested = `const fs=require('node:fs');fs.writeFileSync('ready.txt',String(process.pid));${earlyWorkerControl ? 'setTimeout(()=>process.exit(0),2000);' : `setTimeout(()=>fs.writeFileSync('survived.txt','synthetic'),${deadlineMode ? 10000 : 3000});`}`;
const source = `const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e',${JSON.stringify(nested)}],{stdio:'ignore'});c.unref();setTimeout(()=>process.exit(0),${deadlineMode ? 12000 : 7000});`;
function processAlive(pid) { try { process.kill(pid,0); return true; } catch (error) { if(error?.code==='ESRCH') return false; throw error; } }
async function run(crash) {
  const root = mkdtempSync(join(parent,'dzn-job-probe-'));
  const worker = join(root,'worker.cjs'); writeFileSync(worker,source);
  let child, observer;
  try {
    const args=sandbox ? [codex,root,'-c','windows.sandbox="mxc"','-c','permissions.dznprobe.extends=":workspace"',
      '-c','permissions.dznprobe.filesystem={":root"="deny",":minimal"="read",":tmpdir"="deny",":slash_tmp"="deny"}',
      '-c','permissions.dznprobe.network.enabled=false','sandbox','--include-managed-config','--permission-profile','dznprobe','--',process.execPath,worker]
      : [process.execPath,root,worker];
    const controller=fileURLToPath(new URL('./job-probe-controller.mjs', import.meta.url));
    const runEnv = {...env,...(paused?{DZN_JOB_PROBE_PAUSE_BEFORE_RESUME:'1'}:{}),...(lateControl?{DZN_JOB_PROBE_TEST_LATE:'1'}:{})};
    const controllerMode=earlyHostControl?'exit-early':deadlineMode?'block':'normal';
    child = (hostDeath || deadlineMode) ? spawn(process.execPath,[controller,JSON.stringify(args),probe,controllerMode],{cwd:root,env:runEnv,stdio:'ignore',windowsHide:true})
      : spawn(probe,args,{cwd:root,env:runEnv,stdio:['pipe','ignore','ignore'],windowsHide:true});
    child.on('error',()=>{});
    const deadline=Date.now()+5000;
    const marker=join(root,paused?'suspended.pid':'ready.txt');
    while(!existsSync(marker) && Date.now()<deadline && child.exitCode===null && child.signalCode===null) await delay(25);
    if(!existsSync(marker)) throw new Error('Job-contained synthetic process failed to start.');
    if(paused) {
      const pid=Number(readFileSync(marker,'utf8'));
      if(!Number.isSafeInteger(pid) || pid<1) throw new Error('Invalid synthetic process identity.');
      if(!processAlive(pid)) throw new Error('The suspended synthetic process was not observable.');
      child.kill();
      const exitDeadline=Date.now()+4000;
      while(processAlive(pid) && Date.now()<exitDeadline) await delay(50);
      return processAlive(pid);
    }
    if(deadlineMode) {
      const pid=Number(readFileSync(marker,'utf8'));
      if(!Number.isSafeInteger(pid) || pid<1 || !processAlive(pid)) throw new Error('The synthetic descendant was not observable.');
      // Wait on stable host and worker handles together, giving host exit
      // priority. Pipe EOF must not masquerade as deadline enforcement.
      if(!Number.isSafeInteger(child.pid) || child.pid<1) throw new Error('Invalid synthetic host identity.');
      let anchor=readFileSync(join(root,'clock-anchor.txt'),'utf8');
      if (!/^\d+:\d+$/.test(anchor)) throw new Error('Invalid synthetic clock anchor.');
      if (clockJumpControl) { const [tick,utc]=anchor.split(':'); anchor=`${tick}:${BigInt(utc)+30000000n}`; }
      observer=spawn(probe,['--observe-pair',String(pid),String(child.pid),anchor],{cwd:root,env,stdio:['ignore','pipe','ignore'],windowsHide:true});
      let output=''; observer.stdout.on('data',chunk => { output+=String(chunk); });
      const observed=new Promise(resolve => {
        observer.on('error',() => resolve({code:null}));
        observer.on('close',code => resolve({code}));
      });
      // This negative control delays JS callbacks beyond the nominal timeout.
      // Native process timestamps must still expose an early worker exit.
      if (delayObserverControl) { const until=Date.now()+9000; while(Date.now()<until) {} }
      await delay(10500);
      const survived=existsSync(join(root,'survived.txt'));
      if(processAlive(pid)) throw new Error('The synthetic descendant survived the deadline.');
      const result=await observed;
      const match=/^READY\r?\nEXIT:(\d+):1:(\d+):(\d+)\r?\n$/.exec(output);
      const elapsedMs=match ? Number(match[2]) : NaN;
      const monotonicMs=match ? Number(match[3]) : NaN;
      // An unrelated early worker exit must not masquerade as an enforced
      // eight-second timeout, even when the host remains alive throughout.
      if(result.code!==0 || !match || elapsedMs<7000 || elapsedMs>8750 || monotonicMs<7000 || monotonicMs>8750) {
        throw new Error(`The synthetic descendant did not exit within the deadline and timing tolerance (observer=${result.code}, elapsed=${elapsedMs}, output=${JSON.stringify(output)}).`);
      }
      child.kill();
      return survived;
    }
    const pid=Number(readFileSync(marker,'utf8'));
    if(!Number.isSafeInteger(pid) || pid<1 || !processAlive(pid)) throw new Error('The synthetic descendant was not observable.');
    if(crash) child.kill();
    await delay(3700);
    const survived=existsSync(join(root,'survived.txt'));
    if(crash && processAlive(pid)) throw new Error('The synthetic descendant survived the crash.');
    if(!crash) child.kill();
    await delay(500);
    return survived;
  } finally {
    if(observer && observer.exitCode===null && observer.signalCode===null) observer.kill();
    if(child && child.exitCode===null && child.signalCode===null) child.kill();
    await delay(500);
    const actual=realpathSync(root);
    if(dirname(actual)!==parent || actual!==root) throw new Error('Unexpected diagnostic directory.');
    for(const name of ['ready.txt','survived.txt','suspended.pid','clock-anchor.txt','worker.cjs']) if(existsSync(join(actual,name))) unlinkSync(join(actual,name));
    rmdirSync(actual);
  }
}
if (deadlineMode) {
  const afterDeadline=await run(false);
  console.log(JSON.stringify({sandbox, descendantRanAfterDeadline:afterDeadline, note:'Synthetic blocked-host deadline probe only; no production runner was tested.'}));
  if(afterDeadline) process.exitCode=1;
} else if (paused) {
  const suspendedSurvived=await run(true);
  console.log(JSON.stringify({sandbox, hostDeath, suspendedSurvived, note:'Synthetic before-resume crash probe only; no production runner was tested.'}));
  if(suspendedSurvived) process.exitCode=1;
} else {
  const control=await run(false), afterCrash=await run(true);
  console.log(JSON.stringify({sandbox, hostDeath, controlDescendantRan:control, descendantRanAfterCrash:afterCrash, note:'Synthetic Job Object feasibility probe only; no production runner was tested.'}));
  if(!control || afterCrash) process.exitCode=1;
}
