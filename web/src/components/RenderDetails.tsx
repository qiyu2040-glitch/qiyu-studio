import type { QueueJobItem } from '../types/canvas';

const time = (ms:number) => {
  const s = Math.max(1, Math.round(ms/1000));
  return s < 60 ? s+'秒' : Math.floor(s/60)+'分'+(s%60 ? s%60+'秒' : '');
};
const stepTime = (ms:number) => ms < 60000 ? +(ms/1000).toFixed(2)+'秒' : time(ms);

export function stagePercent(pct:number, waiting?:boolean, phase?:string) {
  if (waiting || !Number.isFinite(pct) || pct<0 || pct>100) return '等待回报';
  const prefix = phase === 'sample' ? '采样 ' : phase ? '本阶段 ' : '';
  return prefix + (pct > 0 && pct < .1 ? '<0.1' : pct < 100 && pct > 99.9 ? '>99.9' : +pct.toFixed(1)) + '%';
}

export function taskPercent(job:QueueJobItem|null|undefined, pct?:number, waiting?:boolean) {
  const value=pct ?? job?.progress;
  if (waiting || job?.indeterminate || value==null) return '等待回报';
  const segmented=job?.kind==='video'&&job.renderMode?.startsWith('upscale_')&&!job.live;
  return (segmented?'全片估算 ':'')+stagePercent(value,false,job?.live?.phase);
}

export function renderStats(job:QueueJobItem, now:number) {
  const live = job.live;
  const elapsed = Math.max(0, now-(live?.updatedAt ?? Date.parse(job.stageAt || job.startedAt || '')));
  const stalled = elapsed >= Math.min(300000, Math.max(60000, (live?.averageMs || 0)*3));
  let speed = '', eta = '';
  if (live?.phase === 'sample') {
    if (live.stepMs && live.samples && live.averageMs) {
      speed = '上步 '+stepTime(live.stepMs)+' · 近'+live.samples+'次均值 '+stepTime(live.averageMs)+'/步';
      if (live.total && live.step && live.step < live.total && live.samples >= 2 &&
          !stalled && elapsed < Math.max(5000,live.averageMs*2)) {
        const remaining = (live.total-live.step)*live.averageMs - Math.min(elapsed,live.averageMs*.9);
        eta = '本轮采样约剩 '+time(remaining);
      }
    } else if (live.firstMs) speed = '首步含准备 '+stepTime(live.firstMs);
  }
  return { speed, eta, warning:stalled && live?.phase !== 'pending' ? time(elapsed)+'未收到新进度 · 请核对引擎' : '' };
}

export function RenderDetails({ job, now=Date.now() }: { job?:QueueJobItem; now?:number }) {
  if (!job || job.status !== 'running' || job.engineType !== 'comfy' ||
      (!job.live && job.kind === 'video' && job.renderMode?.startsWith('upscale_'))) return null;
  const {speed, eta, warning} = renderStats(job, now);
  if (!speed && !warning) return null;
  return <div className="my-1 text-[10.5px] font-normal leading-4 tabular-nums text-sky-100">
    {speed && <div>{speed}</div>}
    {eta && <div className="text-sky-300">{eta}</div>}
    {warning && <div className="text-amber-300">{warning}</div>}
  </div>;
}
