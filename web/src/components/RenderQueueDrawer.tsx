import {RenderDetails,taskPercent} from './RenderDetails';
import { AdvancedToggle, useAdvancedOptions } from './AdvancedOptions';
import {qutuNotice} from '../data/videoDuration';
import {previewUrl} from './PreviewTile'
import {QueuePlan} from './QueuePlan'
import {QueueTools,queueAction} from './LocalStudio';
import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  ListChecks,
  Loader2,
  CheckCircle2,
  XCircle,
  Ban,
  Clock,
  Cpu,
  Square,
  Crosshair,
  RefreshCw,
  Play,
  Trash2,
  Zap,
  Plus,
  Minus,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import { formatElapsedClock, formatElapsedZh } from '../utils/timeFormat';

function queueTime(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string') return 0;
  return /^\d+$/.test(value) ? Number(value) : Date.parse(value) || 0;
}

// Decode a single frame at a time. Keep only the small bitmap in the drawer.
let pendingThumb=Promise.resolve()
function OutputThumb({url,video}:{url:string;video:boolean}){
 const src=previewUrl(url)
 const [fallback,retry]=useState(false)
 const anchor=useRef<HTMLAnchorElement>(null)
 const canvas=useRef<HTMLCanvasElement>(null)
 const [error,fail]=useState(false)
 useEffect(()=>{
   if(src&&!fallback)return
   let stopped=false,abort=()=>{}
   const io=new IntersectionObserver(([item])=>{
    if(!item.isIntersecting)return
    io.disconnect()
    pendingThumb=pendingThumb.then(()=>new Promise<void>(resolve=>{
      if(stopped||!canvas.current)return resolve()
      const media=video?document.createElement('video'):new Image()
      const release=()=>{
        clearTimeout(timer)
        media.onerror=null
        media.onload=null
        if(media instanceof HTMLVideoElement){media.onloadeddata=null;media.removeAttribute('src');media.load()}
        resolve()
      }
      abort=release
      const bad=()=>{if(!stopped)fail(true);release()}
      const timer=setTimeout(bad,9000)
      const ready=()=>{
        try{
          const el=canvas.current
          if(!el||stopped)return release()
          const [w,h]=media instanceof HTMLVideoElement?[media.videoWidth,media.videoHeight]:[media.naturalWidth,media.naturalHeight]
          const k=Math.min(el.width/w,el.height/h)
          el.getContext('2d')!.drawImage(media,(el.width-w*k)/2,(el.height-h*k)/2,w*k,h*k)
          release()
        }catch{bad()}
      }
      media.onerror=bad
      if(media instanceof HTMLVideoElement){media.muted=true;media.preload='auto';media.onloadeddata=ready}
      else media.onload=ready
      media.src=url
    })).catch(()=>{if(!stopped)fail(true)})
   },{rootMargin:'100px'})
   if(anchor.current)io.observe(anchor.current)
   return ()=>{stopped=true;io.disconnect();abort()}
 },[src,fallback,url,video])
 return <a ref={anchor} href={url} target="_blank" rel="noreferrer" title={video?'打开生成视频':'打开生成图片'} className="relative grid h-16 w-[88px] shrink-0 place-items-center overflow-hidden rounded-lg border border-white/10 bg-black/40 text-[10px] text-zinc-500 hover:border-sky-400">
 {src&&!fallback?<img alt={video?'视频首帧':'生成图片'} loading="lazy" decoding="async" src={src} onError={()=>retry(true)} className="w-full h-16 object-contain"/>:error?'预览不可用':<canvas width={176} height={128} className="h-16 w-full" ref={canvas} aria-label={video?'视频首帧':'生成图片'}/> }
 {video&&!error&&<Play className="absolute bottom-1 right-1 h-4 w-4 rounded-full bg-black/70 p-0.5 text-white"/>}
 </a>
}
const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  running: { label: '渲染中', color: '#38bdf8', bg: 'rgba(56,189,248,0.14)' },
  queued: { label: '排队中', color: '#fbbf24', bg: 'rgba(251,191,36,0.14)' },
  paused_recovery: { label: '中断待恢复', color: '#f59e0b', bg: 'rgba(245,158,11,0.18)' },
  completed: { label: '已完成', color: '#34d399', bg: 'rgba(52,211,153,0.14)' },
  failed: { label: '失败', color: '#f87171', bg: 'rgba(248,113,113,0.14)' },
  cancelled: { label: '已取消', color: '#a1a1aa', bg: 'rgba(161,161,170,0.14)' },
};

export const RenderQueueDrawer: React.FC = () => {
  const queueDrawerOpen = useStudioStore((s) => s.queueDrawerOpen);
  const setQueueDrawerOpen = useStudioStore((s) => s.setQueueDrawerOpen);
  const queueJobs = useStudioStore((s) => s.queueJobs);
  const queueConcurrency = useStudioStore((s) => s.queueConcurrency);
  const setMediaApiConcurrency = useStudioStore((s) => s.setMediaApiConcurrency);
  const refreshQueue = useStudioStore((s) => s.refreshQueue);
  const nodes = useStudioStore((s) => s.nodes);
  const projectId = useStudioStore(s=>s.projectId);
  const canvasId = useStudioStore(s=>s.activeCanvasId);
  const hardware = useStudioStore((s) => s.hardware);
  const comfy = useStudioStore((s) => s.comfy);
  const focusNode = useStudioStore((s) => s.focusNode);
  const forceStopJobs = useStudioStore((s) => s.forceStopJobs);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const pushToast = useStudioStore((s) => s.pushToast);
  const drawerRef = useRef<HTMLDivElement>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hasRunning = queueJobs.some((j) => j.status === 'running'||j.status==='queued');

  useEffect(() => {
    if (!queueDrawerOpen || !hasRunning) return;
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [queueDrawerOpen, hasRunning]);

  useEffect(() => {
    if (queueDrawerOpen) {
      refreshQueue();
    }
  }, [queueDrawerOpen, refreshQueue]);

  useEffect(() => {
    if (!queueDrawerOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (drawerRef.current?.contains(target)) return;
      if (target?.closest('[data-queue-toggle]')) return;
      setQueueDrawerOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQueueDrawerOpen(false);
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [queueDrawerOpen, setQueueDrawerOpen]);

  const queueView = useAdvancedOptions('queue');
  const plan=<QueuePlan jobs={queueJobs} now={nowMs} open={queueDrawerOpen} advanced={queueView.open}/>;
  if (!queueDrawerOpen) return plan;

  const activeJobs = queueJobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const recoveredJobs = queueJobs.filter((j) => j.status === 'paused_recovery');
  const finishedCount = queueJobs.filter((j) => ['completed', 'failed', 'cancelled'].includes(j.status)).length;
  const sortedJobs = [...queueJobs].sort((a, b) => {
    const rank = (s: string) => (s === 'running' ? 0 : s === 'queued' ? 1 : s === 'paused_recovery' ? 2 : 3);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    if(a.status==='queued')return 0;
    return queueTime(b.createdAt) - queueTime(a.createdAt);
  });

  const handleResumeRecovered = async () => {
    try {
      const res = await api.resumeQueue();
      await refreshQueue();
      pushToast(`已从断点恢复 ${res.resumed} 个中断的渲染任务`, 'success');
    } catch (err: any) {
      pushToast(`恢复队列失败: ${err?.message || err}`, 'error');
    }
  };

  const handleClearFinished = async () => {
    const finished=queueJobs.filter(j=>['completed','failed','cancelled'].includes(j.status));
    const kept=finished.some(j=>j.resumeOnly||j.savedParts||j.uncertainOrder);
    if ((kept || finished.some(j=>j.status==='failed')) && !window.confirm(
      '清理已完成、失败和已取消的记录？清理后无法从队列重试失败任务。'+(kept?'其中还有可恢复的订单或超分片段，清理后将无法继续查询或断点续跑。':''))) return;
    try {
      const res = await api.clearFinishedQueue();
      await refreshQueue();
      pushToast(`已清理 ${res.removed} 条历史记录`, 'info');
    } catch (err: any) {
      pushToast(`清理失败: ${err?.message || err}`, 'error');
    }
  };

  const handleCancelJob = async (jobId: string) => {
    await forceStopJobs({ jobId });
  };

  const handleCancelAll = async () => {
    await forceStopJobs({ cancelAll: true });
  };

  const handleFreeVram = async () => {
    try {
      await api.freeVram();
      pushToast('已请求 ComfyUI 清理显存临时缓存', 'success');
    } catch (err: any) {
      pushToast(`释放显存失败: ${err?.message || err}`, 'error');
    }
  };

  return (
    <div
      ref={drawerRef}
      className="fixed top-[56px] right-4 bottom-4 z-[85] w-[380px] max-w-[calc(100vw-32px)] rounded-2xl border border-white/[0.12] bg-[#141418]/95 backdrop-blur-xl shadow-[0_24px_70px_rgba(0,0,0,0.72)] flex flex-col overflow-hidden"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300">
            <ListChecks className="w-4 h-4" />
          </div>
          <div>
            <div className="text-[13px] font-semibold text-zinc-100 flex items-center gap-2">
              渲染队列
              {activeJobs.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/20 text-sky-300 border border-sky-400/25">
                  {activeJobs.length} 进行中
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400">
              {comfy.mode === 'cloud'
                ? `云端 ComfyUI 串行 · 商业 API ${queueConcurrency.apiRunning}/${queueConcurrency.apiMax} 并发`
                : `本地单卡串行 · 商业 API ${queueConcurrency.apiRunning}/${queueConcurrency.apiMax} 并发`}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => refreshQueue()}
            title="刷新队列"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setQueueDrawerOpen(false)}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="shrink-0 border-b border-white/[0.07] px-4 py-2 flex items-center justify-between gap-2">
        <span className="text-xs text-zinc-400">并发、定时、重试和完成操作</span>
        <AdvancedToggle {...queueView} label="渲染队列" />
      </div>
      <div className="max-h-[45%] shrink-0 overflow-y-auto">
      {queueView.open && (

      <div className="px-4 py-2 border-b border-white/[0.07] bg-white/[0.02] flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 text-zinc-300">
          <Zap className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span>商业 API 并发池</span>
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200 tabular-nums">
            {queueConcurrency.apiRunning}/{queueConcurrency.apiMax}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/30 p-0.5">
            <button
              type="button"
              disabled={queueConcurrency.apiMax <= 1}
              onClick={() => void setMediaApiConcurrency(queueConcurrency.apiMax - 1)}
              className="grid h-5 w-5 place-items-center rounded text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              title="减少 API 并发数"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="w-5 text-center text-[11px] font-semibold tabular-nums text-amber-300">
              {queueConcurrency.apiMax}
            </span>
            <button
              type="button"
              disabled={queueConcurrency.apiMax >= 8}
              onClick={() => void setMediaApiConcurrency(queueConcurrency.apiMax + 1)}
              className="grid h-5 w-5 place-items-center rounded text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              title="增加 API 并发数（最高 8）"
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setQueueDrawerOpen(false);
              setSidebarTab('apis');
            }}
            className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] text-amber-200 hover:bg-amber-500/20"
          >
            管理渠道
          </button>
        </div>
      </div>
      )}

      {/* Offline ComfyUI Warning Banner */}
      {!comfy.connected && (
        <div className="px-4 py-2 border-b border-amber-400/25 bg-amber-500/[0.12] flex items-center justify-between gap-2">
          <div className="text-[11px] text-amber-200">
            {comfy.mode === 'cloud' ? '云端 ComfyUI 未连通（商业 API 不受影响）' : '本地 ComfyUI 未启动，商业 API 仍可使用'}
          </div>
          <button
            type="button"
            onClick={() => {
              setQueueDrawerOpen(false);
              if (comfy.mode === 'cloud') setSidebarTab('cloud');
              else setHardwareModalOpen(true);
            }}
            className="px-2.5 h-6 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[10.5px] font-semibold shrink-0"
          >
            {comfy.mode === 'cloud' ? '检查云端' : '去启动'}
          </button>
        </div>
      )}

      {/* Crash-Recovery Resume Banner */}
      {queueConcurrency.storageWarning && <div role="alert" className="mx-4 mb-2 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-xs leading-5 text-amber-200 break-words">{queueConcurrency.storageWarning}</div>}
      {recoveredJobs.length > 0 && (
        <div className="px-4 py-2.5 border-b border-amber-400/25 bg-amber-500/[0.12] flex items-center justify-between gap-2">
          <div className="text-[11px] text-amber-200">
            检测到 <span className="font-semibold">{recoveredJobs.length}</span> 个上次重启中断的任务
          </div>
          <button
            type="button"
            onClick={handleResumeRecovered}
            className="px-2.5 h-7 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 text-[11px] font-semibold flex items-center gap-1 shrink-0"
          >
            <Play className="w-3 h-3 fill-current" /> 断点续跑
          </button>
        </div>
      )}

      {/* Action Bar */}
      <QueueTools advanced={queueView.open}/>
      </div>
      {plan}
      <div className="px-4 py-2.5 border-b border-white/[0.08] bg-white/[0.02] flex items-center gap-1.5">
        <button
          onClick={handleFreeVram}
          className="flex-1 h-8 rounded-lg bg-white/[0.06] hover:bg-white/10 border border-white/10 text-zinc-200 text-[11px] font-medium flex items-center justify-center gap-1 transition"
        >
          <Cpu className="w-3.5 h-3.5 text-emerald-400" />
          释放显存
        </button>
        <button
          onClick={handleCancelAll}
          disabled={activeJobs.length === 0}
          className="flex-1 h-8 rounded-lg bg-rose-500/[0.12] hover:bg-rose-500/[0.22] disabled:opacity-40 disabled:pointer-events-none border border-rose-500/25 text-rose-300 text-[11px] font-medium flex items-center justify-center gap-1 transition"
        >
          <Square className="w-3 h-3 fill-current" />
          全停 ({activeJobs.length})
        </button>
        <button
          onClick={handleClearFinished}
          disabled={finishedCount === 0}
          title="清理已完成、失败和已取消的历史队列记录"
          className="h-8 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none border border-white/10 text-zinc-300 text-[11px] flex items-center justify-center"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Job List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {sortedJobs.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 text-zinc-500">
            <ListChecks className="w-9 h-9 mb-3 opacity-35" />
            <div className="text-[13px] font-medium text-zinc-300 mb-1">当前暂无渲染任务</div>
            <div className="text-[11px] leading-relaxed text-zinc-500">
              点击任意图片/视频节点「生成」，或框选多个相连分镜后点击多选条上的
              <span className="text-sky-300 font-medium">「▶ 串行渲染」</span>
              自动逐段接续出片。
            </div>
          </div>
        ) : (
          sortedJobs.map((job) => {
            const stopping = job.status==='cancelled' && job.stopState && job.stopState!=='released';
            const meta = stopping ? {...STATUS_META.queued,label:job.stopState==='unknown'?'停止待确认':'停止中'} :
              STATUS_META[job.status] || STATUS_META.queued;
            const linkedNode = (!job.projectId||job.projectId===projectId) && (!job.canvasId||job.canvasId===canvasId)
              ? nodes.find(n=>n.id===job.nodeId && ((job.canvasId && job.projectId)||n.activeJobId===job.id))
              : undefined;
            const isActive = job.status === 'running' || job.status === 'queued';
            const url=job.status==='completed'?job.result?.url:null;
            const title = job.title || linkedNode?.title || `${job.kind === 'video' ? '视频' : '图片'}任务 (${job.id.slice(-5)})`;
            const pct = Math.max(0, Math.min(100,job.progress || 0));

            return (
              <div
                key={job.id}
                draggable={job.status==='queued'}
                onDragStart={e=>{e.stopPropagation();e.dataTransfer.setData('application/x-qiyu-job',job.id)}}
                onDragOver={e=>{e.stopPropagation();if(job.status==='queued')e.preventDefault()}}
                onDrop={e=>{e.preventDefault();e.stopPropagation();const from=e.dataTransfer.getData('application/x-qiyu-job');if(from&&job.status==='queued')queueAction('move',from,job.id)}}
                className="rounded-xl border border-white/10 bg-[#1a1a20]/90 p-3 hover:border-white/[0.18] transition"
              >
                <div className="flex items-start justify-between gap-2">
                  {url&&<OutputThumb key={url} url={url} video={job.kind==='video'}/>}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {job.status === 'running' && <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />}
                      {job.status === 'queued' && <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      {job.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      {job.status === 'failed' && <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      {job.status === 'cancelled' && <Ban className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      <button disabled={!linkedNode} title="定位到画布节点" className="text-[12px] font-medium text-zinc-100 truncate hover:text-sky-300" onClick={()=>{if(linkedNode){const state=useStudioStore.getState();state.focusNode(linkedNode.id);state.setQueueDrawerOpen(false)}}}>{title}</button>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-zinc-400">
                      <span
                        className="px-1.5 py-0.5 rounded font-medium"
                        style={{ color: meta.color, background: meta.bg }}
                      >
                        {meta.label}
                      </span>
                      {!url&&job.kind && <span className="uppercase">{job.kind}</span>}
                      {job.engineType === 'external_api' && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200">
                          <Zap className="w-2.5 h-2.5" />商业 API
                        </span>
                      )}
                      {job.chainId && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                          长视频串行链
                        </span>
                      )}
                      {job.status === 'running' && (
                        <span className="ml-auto font-mono tabular-nums text-sky-300">
                          {taskPercent(job)}
                          {job.startedAt
                            ? ` · ${formatElapsedClock(Math.max(0, Math.floor((nowMs - Date.parse(job.startedAt)) / 1000)))}`
                            : ''}
                        </span>
                      )}
                      {job.status === 'completed' && job.elapsedSec && (
                        <span className="ml-auto font-mono tabular-nums text-emerald-300/90">
                          {job.peakMB?<span title='任务期间第一张 NVIDIA 显卡总占用，每 2.5 秒采样'>峰值 {(job.peakMB/1024).toFixed(1)}G · </span>:null}耗时 {formatElapsedZh(job.elapsedSec)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {linkedNode && (
                      <button
                        onClick={() => focusNode(linkedNode.id)}
                        title="定位到画布节点"
                        className="w-6 h-6 rounded-md bg-white/5 hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center transition"
                      >
                        <Crosshair className="w-3 h-3" />
                      </button>
                    )}
                    <button className="text-xs text-zinc-400 hover:text-rose-300" onClick={async e=>{
                      e.stopPropagation();
                      if((job.resumeOnly||job.savedParts||job.uncertainOrder)&&job.status!=='running'&&!confirm('删除后无法核对该订单或恢复超分进度，确定删除？'))return;
                      if(job.status==='running'&&!confirm('停止并删除正在运行的任务？'))return;
                      try {
                        const r=await fetch('/api/queue/'+encodeURIComponent(job.id),{method:'DELETE'});
                        if(!r.ok)throw Error((await r.json().catch(()=>null))?.error||'任务删除失败');
                        await refreshQueue();
                      } catch (error) {pushToast((error as Error).message,'error')}
                    }}>删除</button>
                    {isActive && (
                      <button
                        onClick={() => handleCancelJob(job.id)}
                        title="取消此任务"
                        className="px-2 h-6 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] font-medium transition"
                      >
                        终止
                      </button>
                    )}
                  </div>
                </div>

                {job.status === 'running' && (
                  <div className="mt-2.5">
                    {job.message && <p className="mb-1.5 text-[11px] leading-4 text-sky-200 break-words">{job.message}</p>}
                    <RenderDetails job={job} now={nowMs}/>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-all duration-300"
                        style={{ opacity:job.indeterminate?0:1,width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )}

                {job.status==='running'&&job.engineType!=='external_api'&&nowMs-Date.parse(job.stageAt||job.startedAt||'')>300000&&
                  <div className="mt-2 text-xs leading-5 text-amber-300">
                    {(!job.live && job.kind==='video' && job.renderMode?.startsWith('upscale_')) && '超过 5 分钟未收到新的进度。'}{comfy.mode!=='cloud'&&hardware?.gpu&&'整卡利用率 '+hardware.gpu.utilizationPct+'% · 可用显存 '+(hardware.gpu.vramFreeMB/1024).toFixed(1)+' GB。'}
                    请核对引擎队列，勿重复提交。
                    {/^https?:\/\//i.test(comfy.baseUrl)&&<a className="underline ml-2" href={comfy.baseUrl} target="_blank" rel="noreferrer">查看 ComfyUI</a>}
                  </div>}
                {stopping && <div className="mt-2 text-[11px] leading-4 text-amber-300">
                  {job.stopState==='draining' ? '已请求停止，ComfyUI 队列中仍有该任务，显卡可能继续工作。' :
                    job.stopState==='unknown' ? '暂时无法确认是否已退出，请核对引擎队列。' : '正在核对引擎停止状态…'}
                </div>}
                {job.status==='cancelled' && job.stopState==='released' &&
                  <div className="mt-2 text-[11px] text-zinc-400">该任务已离开 ComfyUI 队列</div>}
                {job.status==='queued'&&<button className="mt-2 text-xs text-sky-300" onClick={()=>queueAction('move',job.id)}>移到队首 · 可拖动任务排序</button>}
                {job.status==='cancelled'&&job.engineType==='external_api'&&job.message&&<div className="mt-2 text-xs text-amber-300">{job.message}</div>}
                {(job.status==='failed'||job.status==='cancelled'&&(job.resumeOnly||job.uncertainOrder||!!job.savedParts))&&job.retryable&&<button className="mt-2 text-xs text-sky-300" onClick={()=>{
                  if(!job.resumeOnly&&job.engineType==='external_api'&&!window.confirm((job.needsImageHost?qutuNotice+'\n':'')+
                    (job.uncertainOrder?'原订单是否已受理尚未确认。请先检查渠道订单与扣费记录。已核对并同意重新下单，可能再次收费？':'仅重试当前失败任务。若渠道已接单，重复提交可能再次收费，请核对渠道记录。继续？')))return;
                  void queueAction('retry',job.id,undefined,job.needsImageHost?'tmp0.cc':undefined,!!job.uncertainOrder&&!job.resumeOnly&&job.engineType==='external_api')
                }}>{job.savedParts?'断点续跑 · 已保存 '+job.savedParts+' 段':job.resumeOnly?(job.downloadReady?'重新下载原订单':'继续查询原任务'):job.engineType==='external_api'?'重新生成（可能收费）':'重试任务'}</button>}
                {job.result?.outputs&&job.result.outputs.length>1&&<div className="mt-2 flex flex-wrap gap-2">{job.result.outputs.map((f,i)=>f.url===url?null:f.mediaType==='audio'?<a key={i} href={f.url} target="_blank" rel="noreferrer">音频 {i+1}</a>:<OutputThumb key={f.url} url={f.url} video={f.mediaType==='video'}/>)}</div>}
                {job.status === 'failed' && job.error && (
                  <div className="mt-2 text-[10px] text-rose-300/90 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2 py-1.5 break-words">
                    {job.error}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
