import React, { useEffect, useRef } from 'react';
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
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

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
  const refreshQueue = useStudioStore((s) => s.refreshQueue);
  const nodes = useStudioStore((s) => s.nodes);
  const hardware = useStudioStore((s) => s.hardware);
  const comfy = useStudioStore((s) => s.comfy);
  const focusNode = useStudioStore((s) => s.focusNode);
  const pushToast = useStudioStore((s) => s.pushToast);
  const drawerRef = useRef<HTMLDivElement>(null);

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

  if (!queueDrawerOpen) return null;

  const activeJobs = queueJobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const recoveredJobs = queueJobs.filter((j) => j.status === 'paused_recovery');
  const finishedCount = queueJobs.filter((j) => ['completed', 'failed', 'cancelled'].includes(j.status)).length;
  const sortedJobs = [...queueJobs].sort((a, b) => {
    const rank = (s: string) => (s === 'running' ? 0 : s === 'queued' ? 1 : s === 'paused_recovery' ? 2 : 3);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    return (b.createdAt || '').localeCompare(a.createdAt || '');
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
    try {
      const res = await api.clearFinishedQueue();
      await refreshQueue();
      pushToast(`已清理 ${res.removed} 条历史记录`, 'info');
    } catch (err: any) {
      pushToast(`清理失败: ${err?.message || err}`, 'error');
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      await api.interruptComfy({ jobId });
      await refreshQueue();
      pushToast('已发送取消指令', 'info');
    } catch (err: any) {
      pushToast(`取消失败: ${err?.message || err}`, 'error');
    }
  };

  const handleCancelAll = async () => {
    try {
      await api.interruptComfy({ cancelAll: true });
      await refreshQueue();
      pushToast('已终止当前任务并清空所有排队队列', 'info');
    } catch (err: any) {
      pushToast(`清空队列失败: ${err?.message || err}`, 'error');
    }
  };

  const handleFreeVram = async () => {
    try {
      await api.freeVram();
      pushToast('已通知 ComfyUI 释放显存与模型缓存', 'success');
    } catch (err: any) {
      pushToast(`释放显存失败: ${err?.message || err}`, 'error');
    }
  };

  return (
    <div
      ref={drawerRef}
      className="fixed top-[56px] right-4 bottom-4 z-[85] w-[380px] rounded-2xl border border-white/12 bg-[#141418]/95 backdrop-blur-xl shadow-[0_24px_70px_rgba(0,0,0,0.72)] flex flex-col overflow-hidden"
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
              本地渲染队列
              {activeJobs.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/20 text-sky-300 border border-sky-400/25">
                  {activeJobs.length} 进行中
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-400">
              {comfy.mode === 'cloud'
                ? `云端 ${comfy.remoteGpu ? comfy.remoteGpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '') : comfy.activeProfileName || '算力'} 串行调度 · 支持长视频自动接续`
                : `${hardware?.gpu?.name && !/unknown/i.test(hardware.gpu.name) ? hardware.gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '') : '本机单卡'} 严格串行调度 · 支持长视频自动接续`}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => refreshQueue()}
            title="刷新队列"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/8 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setQueueDrawerOpen(false)}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/8 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Crash-Recovery Resume Banner */}
      {recoveredJobs.length > 0 && (
        <div className="px-4 py-2.5 border-b border-amber-400/25 bg-amber-500/12 flex items-center justify-between gap-2">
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
      <div className="px-4 py-2.5 border-b border-white/8 bg-white/[0.02] flex items-center gap-1.5">
        <button
          onClick={handleFreeVram}
          className="flex-1 h-8 rounded-lg bg-white/6 hover:bg-white/10 border border-white/10 text-zinc-200 text-[11px] font-medium flex items-center justify-center gap-1 transition"
        >
          <Cpu className="w-3.5 h-3.5 text-emerald-400" />
          释放显存
        </button>
        <button
          onClick={handleCancelAll}
          disabled={activeJobs.length === 0}
          className="flex-1 h-8 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 disabled:opacity-40 disabled:pointer-events-none border border-rose-500/25 text-rose-300 text-[11px] font-medium flex items-center justify-center gap-1 transition"
        >
          <Square className="w-3 h-3 fill-current" />
          全停 ({activeJobs.length})
        </button>
        <button
          onClick={handleClearFinished}
          disabled={finishedCount === 0}
          title="清理已完成/已取消的历史队列记录"
          className="h-8 px-2.5 rounded-lg bg-white/6 hover:bg-white/10 disabled:opacity-35 disabled:pointer-events-none border border-white/10 text-zinc-300 text-[11px] flex items-center justify-center"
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
            const meta = STATUS_META[job.status] || STATUS_META.queued;
            const linkedNode = nodes.find((n) => n.id === job.nodeId);
            const isActive = job.status === 'running' || job.status === 'queued';
            const title = linkedNode?.title || `${job.kind === 'video' ? '视频' : '图片'}任务 (${job.id.slice(-5)})`;
            const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)));

            return (
              <div
                key={job.id}
                className="rounded-xl border border-white/10 bg-[#1a1a20]/90 p-3 hover:border-white/18 transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {job.status === 'running' && <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />}
                      {job.status === 'queued' && <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      {job.status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      {job.status === 'failed' && <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                      {job.status === 'cancelled' && <Ban className="w-3.5 h-3.5 text-zinc-400 shrink-0" />}
                      <span className="text-[12px] font-medium text-zinc-100 truncate">{title}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-zinc-400">
                      <span
                        className="px-1.5 py-0.5 rounded font-medium"
                        style={{ color: meta.color, background: meta.bg }}
                      >
                        {meta.label}
                      </span>
                      {job.kind && <span className="uppercase">{job.kind}</span>}
                      {job.chainId && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300">
                          长视频串行链
                        </span>
                      )}
                      {job.status === 'running' && <span className="ml-auto font-mono text-sky-300">{pct}%</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {linkedNode && (
                      <button
                        onClick={() => focusNode(linkedNode.id)}
                        title="定位到画布节点"
                        className="w-6 h-6 rounded-md bg-white/5 hover:bg-white/12 text-zinc-300 flex items-center justify-center transition"
                      >
                        <Crosshair className="w-3 h-3" />
                      </button>
                    )}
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
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 transition-all duration-300"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                )}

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
