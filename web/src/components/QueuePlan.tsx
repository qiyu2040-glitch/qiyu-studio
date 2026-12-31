import { useState, useEffect } from 'react';
import { v2 } from './StudioV2';
import type { QueueJobItem as Job } from '../types/canvas';

import {estimate} from '../queueEstimate';
type Status = { paused?:boolean;resumeAt?:number|null; action: string; retries: number; note: string; remaining: number | null };
export function QueuePlan({ jobs, now, open, advanced = true }: { advanced?: boolean; jobs: Job[]; now: number; open: boolean }) {
  const [data, set] = useState<Status>(),
    [error, say] = useState('');
  const [busy, lock] = useState(false);
  useEffect(() => {
    if (busy) return;
    let active = true;
    let sequence = 0;
    const poll = () => {
      const ticket=++sequence;
      return v2('policy', {})
        .then((r) => {
          if (active && ticket===sequence) {
            set(r);
            say('');
          }
        })
        .catch((e) => {
          if (active && ticket===sequence) say(e.message);
        });
    };
    poll();
    window.addEventListener('local-queue',poll);
    const timer = data?.action ? window.setInterval(poll, 1000) : undefined;
    return () => {
      active = false;
      window.removeEventListener('local-queue',poll);
      clearInterval(timer);
    };
  }, [busy, data?.action, open]);
  async function apply(body: object) {
    lock(true);
    try {
      set(await v2('policy', body));
      say('');
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const ids = jobs
    .filter((x) => x.status === 'queued' || x.status === 'running')
    .map((x) => x.id)
    .sort();
  const arm = (action: string) => {
    if (
      confirm(
        '本批 ' +
          ids.length +
          ' 项全部成功且引擎空闲 60 秒后，电脑将' +
          (action === 'sleep' ? '睡眠' : '关机') +
          '。关闭页面不会取消，请先保存所有工作。确认启用？',
      )
    )
      apply({ action, ids, confirm: 'confirm-' + action });
  };
  if (!open && !data?.action) return null;
  const eta = open ? estimate(jobs, now,data?.paused,data?.resumeAt) : '';
  if (!advanced && !eta && !data?.retries && !data?.action && !data?.note && !error) return null;
  return (
    <div className={'q-plan ' + (open ? '' : 'fixed right-5 bottom-20 z-[200] rounded-xl shadow-lg')}>
      {open && (
        <>
          <div title="依据同模型、模式、规格的历史中位数与当前进度估算，包含定时等待，不含重试">{eta}</div>
{!advanced && !!data?.retries && <span>连接失败重试 {data.retries} 次</span>}
{advanced && <>
          <label>
            连接失败重试{' '}
            <select
              value={data?.retries || 0}
              disabled={!data || busy}
              onChange={(e) => apply({ retries: +e.target.value })}
            >
              <option value="0">关闭</option>
              <option value="1">1 次</option>
              <option value="2">2 次</option>
            </select>
          </label>
          {!data?.action && (
            <>
              <button disabled={busy || !ids.length} onClick={() => arm('sleep')}>
                完成睡眠
              </button>
              <button disabled={busy || !ids.length} onClick={() => arm('shutdown')}>
                完成关机
              </button>
            </>
          )}
</>}
        </>
      )}
      {data?.action && (
        <span role="alert" className="text-amber-300">
          {data.remaining == null ? '本批完成后' : Math.max(0, data.remaining) + ' 秒后'}
          {data.action === 'sleep' ? '睡眠' : '关机'}{' '}
          <button disabled={busy} onClick={() => apply({ action: 'cancel' })}>
            取消
          </button>
        </span>
      )}
      <div>{error || data?.note}</div>
    </div>
  );
}
