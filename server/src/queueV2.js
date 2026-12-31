import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export function measurePeak(job, bridge) {
  if (bridge?.mode === 'cloud' || !bridge?.engineQueue) return () => {};
  let busy = false,
    closed = false;
  async function sample() {
    if (busy || closed) return;
    busy = true;
    try {
      const { stdout } = await exec('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], {
        timeout: 3500,
        windowsHide: true,
      });
      const mb = Number(stdout.trim().split(/\r?\n/)[0]);
      if (!closed && mb > 0) job.peakMB = Math.max(job.peakMB || 0, mb);
    } catch {
      clearInterval(timer);
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(sample, 2500).unref();
  sample();
  return () => {
    closed = true;
    clearInterval(timer);
  };
}
export function retryTransient(q, job, err, submitted) {
  if (
    !q.retryLimit ||
    q.comfyBridge?.mode === 'cloud' ||
    submitted ||
    job.promptId ||
    job.uncertain ||
    (job.attempts || 0) >= q.retryLimit ||
    !/服务尚未启动|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i.test(err.message)
  )
    return false;
  job.attempts = (job.attempts || 0) + 1;
  const seconds = job.attempts * 10;
  job.status = 'queued';
  job.progress = 0;
  job.startedAt = null;
  job.message = '引擎连接中断，' + seconds + ' 秒后重试 ' + job.attempts + '/' + q.retryLimit;
  q.waitingRetryJob = job.id;
  q.waitingRetry = setTimeout(() => {
    q.waitingRetry = null;
    q.waitingRetryJob = null;
    q.pump();
  }, seconds * 1000).unref();
  q.saveState();
  q.broadcastQueue('queue_update');
  return true;
}
async function power(action) {
  const opts = { windowsHide: true, timeout: 30000 };
  if (action === 'shutdown') await exec('shutdown.exe', ['/s', '/t', '0'], opts);
  else if (action === 'sleep')
    await exec(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Add-Type -AssemblyName System.Windows.Forms; if(-not [System.Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)){exit 1}",
      ],
      opts,
    );
}
export function queuePolicy(post, q, bridge, execute = power) {
  let plan = null,
    note = '',
    timer;
  const pending = () => q.jobs.filter((j) => ['running', 'queued', 'paused_recovery'].includes(j.status));
  function stop(message) {
    clearInterval(timer);
    plan = null;
    note = message;
  }
  const status = () => ({
    paused: !!q.paused, resumeAt: q.resumeAt || null,
    retries: q.retryLimit || 0,
    action: plan?.action || '',
    remaining: plan?.at ? Math.ceil((plan.at - Date.now()) / 1000) : null,
    note,
  });
  q.disarm = () => {
    if (plan) stop('队列改变，已取消电源操作');
  };
  q.hasPowerPlan = () => !!plan;
  async function check() {
    const p = plan;
    if (!p || p.busy) return;
    if (
      bridge.mode === 'cloud' ||
      q.paused ||
      p.jobs.some((j) => !q.jobs.includes(j) || !['queued', 'running', 'completed'].includes(j.status)) ||
      pending().some((j) => !p.jobs.includes(j))
    )
      return q.disarm();
    if (!p.jobs.every((j) => j.status === 'completed') || q.running) return;
    if (p.at && p.at > Date.now()) return;
    p.busy = true;
    try {
      const list = await bridge.engineQueue();
      if (plan !== p) return;
      if (
        list.running.length ||
        list.pending.length ||
        pending().length ||
        q.paused ||
        q.running ||
        bridge.mode === 'cloud'
      )
        return q.disarm();
      if (!p.at) {
        p.at = Date.now() + 60000;
        note = '全部成功，60 秒内可取消电源操作';
        return;
      }
      stop('已提交电源操作');
      await execute(p.action);
    } catch {
      if (!plan || plan === p) stop('无法确认空闲或执行失败，已取消电源操作');
    } finally {
      p.busy = false;
    }
  }
  post('policy', ({ retries, action, confirm, ids }) => {
    if ([0, 1, 2].includes(retries)) q.retryLimit = retries;
    if (action === 'cancel') stop('已取消');
    else if (action) {
      if (
        process.platform !== 'win32' ||
        !['sleep', 'shutdown'].includes(action) ||
        confirm !== 'confirm-' + action ||
        bridge.mode === 'cloud'
      )
        throw Error('仅支持 Windows 本地队列');
      const jobs = pending();
      if (
        q.paused ||
        !jobs.length ||
        jobs.some((j) => j.status === 'paused_recovery') ||
        JSON.stringify(jobs.map((j) => j.id).sort()) !== JSON.stringify(ids)
      )
        throw Error('请刷新队列，在本地派发期间设置');
      stop('仅本批全部成功且引擎空闲后执行');
      plan = { action, jobs };
      timer = setInterval(check, 1000).unref();
    }
    return status();
  });
  return check;
}
