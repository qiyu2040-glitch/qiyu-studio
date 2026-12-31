import {RenderDetails,taskPercent} from './RenderDetails';
import { openHub } from '../services/workflowHub';
import {previewUrl} from './PreviewTile'
import { PreviewFrame } from './LocalStudio';
import React, { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Image as ImageIcon,
  FileText,
  Clapperboard,
  Scissors,
  AudioLines,
  Type,
  Plus,
  Loader2,
  Volume2,
  VolumeX,
  Maximize2,
  ZoomIn,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  ScrollText,
  Upload,
  AlignLeft,
  User,
  Columns2,
  Wand2,
  Download,
  Sliders,
  RefreshCw,
} from 'lucide-react';
import type { CanvasNode } from '../types/canvas';
import { useStudioStore,assertSameNode } from '../store/studioStore';
import { audioFormat,previewPeaks } from '../utils/audioInfo';
import { NewBadge } from './NewBadge';
import { api } from '../services/api';
import { formatElapsedClock, formatElapsedZh } from '../utils/timeFormat';

export interface NodeCardProps {
  node: CanvasNode;
  zoom: number;
  selected: boolean;
  isConnectSource: boolean;
  isWireDragging?: boolean;
  onMouseDownCard: (e: React.MouseEvent, node: CanvasNode) => void;
  onClickPort: (e: React.MouseEvent, node: CanvasNode, side: 'left' | 'right') => void;
  onStartDragPort: (e: React.MouseEvent, node: CanvasNode, side: 'left' | 'right') => void;
  onDropOnPort: (e: React.MouseEvent, node: CanvasNode) => void;
}

const TITLE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  video: Play,
  image: ImageIcon,
  text: Type,
  script: FileText,
  script_legacy: FileText,
  director: Clapperboard,
  editor: Scissors,
  audio: AudioLines,
  skill: ScrollText,
  lora: Sliders,
};

export const NodeCard: React.FC<NodeCardProps> = ({
  node,
  zoom,
  selected,
  isConnectSource,
  isWireDragging = false,
  onMouseDownCard,
  onClickPort,
  onStartDragPort,
  onDropOnPort,
}) => {
  const updateNode = useStudioStore((s) => s.updateNode);
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const addNode = useStudioStore((s) => s.addNode);
  const addEdge = useStudioStore((s) => s.addEdge);
  const selectNodes = useStudioStore((s) => s.selectNodes);
  const characters = useStudioStore((s) => s.characters);
  const setExpandedPanelNode = useStudioStore((s) => s.setExpandedPanelNode);
  const openCompareModal = useStudioStore((s) => s.openCompareModal);
  const openImagePreviewModal = useStudioStore((s) => s.openImagePreviewModal);
  const openVideoToolsModal = useStudioStore((s) => s.openVideoToolsModal);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const comfy = useStudioStore((s) => s.comfy);
  const forceStopJobs = useStudioStore((s) => s.forceStopJobs);
  const agentPickMode = useStudioStore((s) => s.agentPickMode);
  const isPickedForAgent = useStudioStore((s) => s.agentAttachedNodeIds.includes(node.id));
  const hardware = useStudioStore((s) => s.hardware);
  const customWorkflows = useStudioStore((s) => s.customWorkflows);
  const mediaApiConfig = useStudioStore((s) => s.mediaApiConfig);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const pushToast = useStudioStore((s) => s.pushToast);
  const [reversingPrompt, setReversingPrompt] = useState(false);

  const customWf = node.modelPreset?.startsWith('custom:')
    ? customWorkflows.find((w) => w.presetId === node.modelPreset)
    : undefined;
  const apiModelLabel = React.useMemo(() => {
    if (!node.modelPreset?.startsWith('api:')) return '';
    const [, providerId, ...rest] = node.modelPreset.split(':');
    const modelId = rest.join(':');
    const prov = mediaApiConfig?.providers?.find((p) => p.id === providerId);
    const list = node.kind === 'video' ? prov?.videoModels : prov?.imageModels;
    return list?.find((m) => m.id === modelId)?.label || modelId || '商业 API 模型';
  }, [node.modelPreset, node.kind, mediaApiConfig]);
  const [uploadingLora, setUploadingLora] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [textEditActive, setTextEditActive] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoFullscreen, setVideoFullscreen] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(node.duration || 0);
  const progressJob = useStudioStore(s=>node.status==='running' && node.activeJobId ?
    s.queueJobs.find(j=>j.id===node.activeJobId && j.status==='running' &&
      (!j.projectId||j.projectId===s.projectId)&&(!j.canvasId||j.canvasId===s.activeCanvasId)&&(!j.nodeId||j.nodeId===node.id)) : undefined);
  const percentLabel = taskPercent(progressJob,node.progress,node.indeterminate);
  const [runElapsedSec, setRunElapsedSec] = useState(0);
  const runStartFallbackRef = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const skillFileRef = useRef<HTMLInputElement>(null);
  const loraFileRef = useRef<HTMLInputElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const imgPointerDownRef = useRef<{ x: number; y: number; wasSelected: boolean } | null>(null);

  useEffect(() => {
    if (node.status !== 'running') {
      runStartFallbackRef.current = null;
      setRunElapsedSec(0);
      return;
    }
    const parsed = node.renderStartedAt ? Date.parse(node.renderStartedAt) : NaN;
    if (Number.isFinite(parsed)) {
      runStartFallbackRef.current = parsed;
    } else if (!runStartFallbackRef.current) {
      runStartFallbackRef.current = Date.now();
    }
    const tick = () => {
      const base = runStartFallbackRef.current || Date.now();
      setRunElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [node.status, node.renderStartedAt]);

  useEffect(() => {
    if (node.kind!=='video'||!node.mediaUrl)return;
    const syncFullscreen = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ||
        null;
      const v = videoRef.current;
      const isFs = Boolean(v && fsEl === v);
      setVideoFullscreen(isFs);
      if (v) {
        v.controls = isFs;
        if (isFs) {
          v.focus();
        }
      }
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, [node.kind,node.mediaUrl]);

  useEffect(()=>()=>{if(hoverTimerRef.current!==null)window.clearTimeout(hoverTimerRef.current)},[]);

  const enterHover = () => {
    if (hoverTimerRef.current) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHovered(true);
  };
  const leaveHover = () => {
    if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => setHovered(false), 180);
  };

  const pauseOtherCanvasMedia = (currentEl: HTMLVideoElement) => {
    document.querySelectorAll<HTMLVideoElement>('video[data-canvas-video="true"]').forEach((el) => {
      if (el !== currentEl && !el.paused) {
        el.pause();
      }
    });
    document.querySelectorAll<HTMLAudioElement>('audio').forEach((el) => {
      if (!el.paused) el.pause();
    });
  };

  const toggleVideoPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      pauseOtherCanvasMedia(v);
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const fmtTime = (sec: number) => {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const TitleIcon = TITLE_ICONS[node.kind] || Play;
  const showPorts = hovered || selected || isConnectSource || isWireDragging;

  const commitTitle = () => {
    setEditingTitle(false);
    if (titleDraft.trim()) updateNode(node.id, { title: titleDraft.trim() });
  };

  const upstreamImageWithMedia = edges
    .filter((e) => e.targetId === node.id)
    .map((e) => nodes.find((n) => n.id === e.sourceId))
    .find((n): n is CanvasNode => Boolean(n && n.kind === 'image' && n.mediaUrl));

  const runReversePromptForImage = async (imageUrl: string, targetTextNodeId?: string) => {
    setReversingPrompt(true);
    try {
      const res = await api.reversePromptImage(imageUrl);
      assertSameNode(node);
      const textOut = res.prompt || '';
      if (targetTextNodeId) {
        updateNode(targetTextNodeId, { text: textOut });
        setTextEditActive(true);
      } else {
        const dst = addNode('text', node.x + node.width + 100, node.y, {
          title: `反推提示词 · ${node.title.slice(0, 10)}`,
          text: textOut,
        });
        addEdge(node.id, dst.id, 'context', '反推提示词');
      }
      pushToast(`图片反推完成（引擎：${res.provider}）`, 'success');
    } catch (err) {
      pushToast(`图片反推失败: ${(err as Error).message}`, 'error');
    } finally {
      setReversingPrompt(false);
    }
  };

  return (
    <div
      style={{ left: node.x, top: node.y, width: node.width }}
      className="absolute select-none"
      onMouseEnter={enterHover}
      onMouseLeave={leaveHover}
      onMouseUp={(e) => onDropOnPort(e, node)}
    >
      {/* External top-left title (Signature LibTV look — also acts as drag handle for every node) */}
      <div
        onMouseDown={(e) => {
          if (!editingTitle) onMouseDownCard(e, node);
        }}
        className="mb-1.5 flex cursor-grab items-center justify-between px-0.5 active:cursor-grabbing"
      >
        <div
          className={`flex items-center gap-1.5 text-[12px] transition-colors ${
            selected ? 'text-zinc-100 font-medium' : 'text-zinc-400'
          }`}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setTitleDraft(node.title);
            setEditingTitle(true);
          }}
        >
          <TitleIcon className="h-3 w-3 shrink-0 opacity-85" />
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => e.key === 'Enter' && commitTitle()}
              className="w-40 rounded bg-white/10 px-1.5 py-0.5 text-[12px] text-white outline-none select-text"
            />
          ) : (
            <span className="truncate max-w-[230px]">{node.title}</span>
          )}
          {(node.kind === 'script' || node.kind === 'director' || node.kind === 'skill' || node.kind === 'lora') && <NewBadge />}
          {node.kind === 'script_legacy' && (
            <span className="rounded px-1 py-0.2 text-[9px] bg-white/10 text-zinc-400">Beta</span>
          )}
        </div>

        {/* Status tiny pill outside top-right */}
        {node.status === 'running' && (
          <span className="flex items-center gap-1 text-[10.5px] tabular-nums text-sky-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {percentLabel} · {formatElapsedClock(runElapsedSec)}
          </span>
        )}
        {node.status === 'completed' && (
          <span
            className="flex items-center gap-1 text-[10px] text-emerald-300/85 tabular-nums"
            title={node.statusMessage || (node.lastElapsedSec ? `生成完成 · 耗时 ${formatElapsedZh(node.lastElapsedSec)}` : '生成完成')}
          >
            {node.lastElapsedSec ? <span>耗时 {formatElapsedZh(node.lastElapsedSec)}</span> : null}
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400/90" />
          </span>
        )}
        {node.status === 'failed' && (
          <span title={node.statusMessage}>
            <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
          </span>
        )}
      </div>

      {/* Main Card Surface */}
      <div
        style={{ height: node.height }}
        onMouseDown={(e) => onMouseDownCard(e, node)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (['script', 'script_legacy', 'director', 'editor', 'audio', 'skill'].includes(node.kind)) {
            setExpandedPanelNode(node.id);
          }
        }}
        className={`relative w-full overflow-hidden rounded-[16px] bg-[#19191B] transition-all duration-150 ${
          agentPickMode && isPickedForAgent
            ? 'cursor-pointer border-2 border-sky-400 shadow-[0_0_28px_rgba(56,189,248,0.35)]'
            : agentPickMode
              ? 'cursor-pointer border border-sky-400/35 hover:border-sky-400 hover:shadow-[0_0_22px_rgba(56,189,248,0.25)]'
              : selected
                ? 'border-[1.5px] border-white/80 shadow-[0_18px_46px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.18)]'
                : 'border border-white/[0.08] shadow-[0_10px_28px_rgba(0,0,0,0.45)] hover:border-white/[0.18]'
        }`}
      >
        {agentPickMode && isPickedForAgent && (
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-30 rounded-full border border-sky-300/60 bg-sky-500/85 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 shadow">
            ✓ 已拾取到 Agent
          </div>
        )}
        {/* VIDEO NODE CONTENT */}
        {node.kind === 'video' && (
          <div
            className="relative flex h-full w-full cursor-grab flex-col items-center justify-center bg-[#171719] active:cursor-grabbing"
            onDoubleClick={(e) => {
              if (node.mediaUrl) toggleVideoPlay(e);
            }}
          >
            {node.mediaUrl ? (
              <>
                <video
                  ref={videoRef}
                  data-canvas-video="true"
                  data-node-id={node.id}
                  poster={previewUrl(node.mediaUrl,true)}
                  preload={hovered||videoPlaying||videoFullscreen?"auto":previewUrl(node.mediaUrl)?"none":"metadata"}
                  src={node.mediaUrl}
                  loop
                  playsInline
                  controls={videoFullscreen}
                  tabIndex={videoFullscreen ? 0 : -1}
                  muted={videoMuted}
                  onPlay={(e) => {
                    pauseOtherCanvasMedia(e.currentTarget);
                    setVideoPlaying(true);
                  }}
                  onPause={() => setVideoPlaying(false)}
                  onVolumeChange={(e) => setVideoMuted(e.currentTarget.muted)}
                  onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration || node.duration || 0)}
                  onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime)}
                  className={
                    videoFullscreen
                      ? 'pointer-events-auto h-full w-full bg-black object-contain outline-none'
                      : 'pointer-events-none h-full w-full object-cover'
                  }
                />

                {/* Top-left resolution & 32kHz badges */}
                <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5">
                  <span className="rounded-md bg-black/65 px-2 py-0.5 text-[10.5px] text-zinc-200 backdrop-blur">
                    {node.resolution || node.resolutionTier || '544P'}
                  </span>
                  {node.nativeAudio !== false && (
                    <span className="flex items-center gap-1 rounded-md bg-sky-500/25 px-1.5 py-0.5 text-[10px] text-sky-200 backdrop-blur">
                      <Volume2 className="h-2.5 w-2.5" /> 32kHz
                    </span>
                  )}
                </div>

                {/* Top-right hover video tools, sync video compare & direct download */}
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`absolute right-2.5 top-2.5 flex items-center gap-1 transition-opacity ${
                    hovered || selected ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  {node.sourceMediaUrl && node.sourceMediaUrl !== node.mediaUrl && /\.(mp4|webm|mov)(\?|$)/i.test(node.sourceMediaUrl) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openCompareModal({
                          beforeUrl: node.sourceMediaUrl!,
                          afterUrl: node.mediaUrl!,
                          title: `${node.title} · 视频超分同步卷帘对比`,
                          mediaType: 'video',
                        });
                      }}
                      title="打开双视频同步帧级卷帘对比（原片 vs 超分）"
                      className="flex items-center gap-1 rounded-md border border-sky-400/40 bg-black/75 px-2 py-0.5 text-[10px] text-sky-200 backdrop-blur hover:bg-sky-500/25"
                    >
                      <Columns2 className="h-2.5 w-2.5" /> 对比原片
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openVideoToolsModal('keyframes', node.mediaUrl);
                    }}
                    title="打开 FFmpeg 逐帧拉片 / 截取 / 9:16 裁切工具箱"
                    className="flex items-center gap-1 rounded-md border border-white/15 bg-black/65 px-2 py-0.5 text-[10px] text-zinc-200 backdrop-blur hover:border-sky-400/50 hover:text-sky-200"
                  >
                    <Scissors className="h-2.5 w-2.5" /> 拉片/裁切
                  </button>
                  <a
                    href={node.mediaUrl}
                    download
                    onClick={(e) => e.stopPropagation()}
                    title="直接下载该视频 MP4"
                    className="flex h-5 w-5 items-center justify-center rounded-md border border-white/15 bg-black/65 text-zinc-200 backdrop-blur hover:border-sky-400/50 hover:text-sky-200"
                  >
                    <Download className="h-2.5 w-2.5" />
                  </a>
                </div>

                {/* Subtle center play indicator when paused & hovered */}
                {!videoPlaying && (
                  <button
                    type="button"
                    title="播放预览（拖动画面任意处可移动节点）"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={toggleVideoPlay}
                    className={`absolute flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-xl backdrop-blur-md transition-all hover:scale-105 hover:bg-black/75 ${
                      hovered || selected ? 'opacity-100' : 'opacity-70'
                    }`}
                  >
                    <Play className="h-5 w-5 translate-x-[1px] fill-current" />
                  </button>
                )}

                {/* Sleek bottom transport bar (only buttons stop drag; dragging video body moves node!) */}
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`absolute inset-x-0 bottom-0 flex items-center gap-2 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-2.5 pb-2 pt-5 transition-opacity duration-150 ${
                    hovered || selected || videoPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <button
                    type="button"
                    onClick={toggleVideoPlay}
                    title={videoPlaying ? '暂停' : '播放'}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
                  >
                    {videoPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3 translate-x-[0.5px]" />}
                  </button>

                  <input
                    type="range"
                    min={0}
                    max={Math.max(0.1, videoDuration || 1)}
                    step={0.05}
                    value={Math.min(videoTime, videoDuration || 1)}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      setVideoTime(t);
                      if (videoRef.current) videoRef.current.currentTime = t;
                    }}
                    className="h-1 flex-1 cursor-pointer accent-sky-400"
                  />

                  <span className="shrink-0 text-[10px] tabular-nums text-zinc-200/90">
                    {fmtTime(videoTime)}/{fmtTime(videoDuration)}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setVideoMuted((m) => !m);
                    }}
                    title={videoMuted ? '取消静音' : '静音'}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-200 hover:bg-white/15"
                  >
                    {videoMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const v = videoRef.current;
                      if (!v) return;
                      v.controls = true;
                      setVideoFullscreen(true);
                      const req =
                        v.requestFullscreen?.() ||
                        (v as HTMLVideoElement & { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen?.();
                      Promise.resolve(req).catch(() => {
                        v.controls = false;
                        setVideoFullscreen(false);
                      });
                    }}
                    title="全屏预览（全屏支持 空格播放/暂停 · ←/→快进快退 · ↑/↓音量 · M静音 · F/Esc退出）"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-zinc-200 hover:bg-white/15"
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center px-5 text-center">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.03] text-zinc-500">
                  <Play className="h-4 w-4" />
                </div>
                {node.videoMode?.startsWith('upscale_') ? (
                  <div className="space-y-1">
                    <div className="text-sm text-zinc-200">视频超分 · {node.videoMode==='upscale_relayvsr'?2:node.advanced?.upscaleScale||2}×</div>
                    <div className="text-xs text-zinc-400">处理完整原片，自动分段合并</div>
                  </div>
                ) : <>
                {customWf && (
                  <div className="mb-1.5 rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 text-[11px] text-sky-200">
                    自定义工作流 · {customWf.label}
                  </div>
                )}
                <div className="text-[11.5px] text-zinc-500">试试：</div>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => updateNode(node.id, { videoMode: 'flf2v' })}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      node.videoMode === 'flf2v'
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    首尾帧生成视频
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => updateNode(node.id, { videoMode: 'i2v' })}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      node.videoMode === 'i2v'
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    首帧生成视频
                  </button>
                </div>
                {node.prompt && (
                  <div className="mt-3 line-clamp-2 max-w-[270px] text-[11px] text-zinc-400/90">
                    {node.prompt}
                  </div>
                )}
                </>}
              </div>
            )}
          </div>
        )}

        {/* IMAGE NODE CONTENT */}
        {node.kind === 'image' && (
          <div
            className={`relative flex h-full w-full flex-col items-center justify-center bg-[#171719] ${
              node.mediaUrl && selected && !agentPickMode ? 'cursor-zoom-in' : ''
            }`}
            onMouseDown={(e) => {
              if (e.button === 0 && node.mediaUrl) {
                imgPointerDownRef.current = { x: e.clientX, y: e.clientY, wasSelected: selected };
              }
            }}
            onClick={(e) => {
              if (!node.mediaUrl || agentPickMode || !imgPointerDownRef.current) return;
              const { x, y, wasSelected } = imgPointerDownRef.current;
              imgPointerDownRef.current = null;
              if (wasSelected && Math.hypot(e.clientX - x, e.clientY - y) < 4) {
                e.stopPropagation();
                openImagePreviewModal({
                  url: node.mediaUrl,
                  title: node.title,
                  resolution: node.resolution || node.resolutionTier,
                });
              }
            }}
            onDoubleClick={(e) => {
              if (!node.mediaUrl) return;
              e.stopPropagation();
              openImagePreviewModal({
                url: node.mediaUrl,
                title: node.title,
                resolution: node.resolution || node.resolutionTier,
              });
            }}
          >
            {node.mediaUrl ? (
              <>
                <img loading="lazy" decoding="async" src={previewUrl(node.mediaUrl,true)||node.mediaUrl} onError={e=>{if(e.currentTarget.getAttribute("src")!==node.mediaUrl)e.currentTarget.src=node.mediaUrl!}} alt={node.title} className="h-full w-full object-contain" draggable={false}
                  onLoad={e=>{
                    const {naturalWidth:w,naturalHeight:h}=e.currentTarget;
                    if(!w || !h) return;
                    const height=Math.max(1,Math.round(node.width*h/w));
                    if(height!==node.height) updateNode(node.id,{height});
                  }} />
                <div className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-zinc-200 backdrop-blur">
                  {node.resolution || node.resolutionTier || '1K'}
                </div>
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`absolute right-2.5 top-2.5 flex items-center gap-1 transition-opacity ${
                    hovered || selected ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <button className="rounded-md border border-sky-400/30 bg-black/70 px-2 py-0.5 text-[10px] text-sky-200" title="创建超分节点，保留原图" onClick={e=>{
                    e.stopPropagation();
                    const dst=addNode('image',node.x+node.width+100,node.y,{title:'图片超分',imageMode:'upscale_seedvr2',height:node.height,width:node.width});
                    addEdge(node.id,dst.id,'ref_image','超分源');
                    useStudioStore.getState().focusNode(dst.id);
                  }}>超分</button>
                  {node.sourceMediaUrl && node.sourceMediaUrl !== node.mediaUrl && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openCompareModal({
                          beforeUrl: node.sourceMediaUrl!,
                          afterUrl: node.mediaUrl!,
                          title: `${node.title} · 超分前后对比`,
                        });
                      }}
                      title="打开卷帘对比原图与超分结果"
                      className="flex items-center gap-1 rounded-md border border-sky-400/40 bg-black/75 px-2 py-0.5 text-[10px] text-sky-200 backdrop-blur hover:bg-sky-500/25"
                    >
                      <Columns2 className="h-2.5 w-2.5" /> 对比原图
                    </button>
                  )}
                  {/\.png(?:$|[?#])/i.test(node.mediaUrl)&&<button type="button" title="提取 PNG 工作流并创建新节点" onClick={e=>{e.stopPropagation();openHub({url:node.mediaUrl,label:node.title})}} className="rounded-md border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] text-zinc-200 hover:text-sky-300">工作流</button>}
                  <button
                    type="button"
                    disabled={reversingPrompt}
                    onClick={(e) => {
                      e.stopPropagation();
                      runReversePromptForImage(node.mediaUrl!);
                    }}
                    title="反推该图片的视觉与运镜提示词"
                    className="flex items-center gap-1 rounded-md border border-white/15 bg-black/70 px-2 py-0.5 text-[10px] text-zinc-200 backdrop-blur hover:border-sky-400/45 hover:text-sky-200 disabled:opacity-50"
                  >
                    {reversingPrompt ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Wand2 className="h-2.5 w-2.5" />}
                    反推词
                  </button>
                  <a
                    href={node.mediaUrl}
                    download
                    onClick={(e) => e.stopPropagation()}
                    title="直接下载高清图片"
                    className="flex h-5 w-5 items-center justify-center rounded-md border border-white/15 bg-black/70 text-zinc-200 backdrop-blur hover:border-sky-400/45 hover:text-sky-200"
                  >
                    <Download className="h-2.5 w-2.5" />
                  </a>
                </div>

                {/* Always-Accessible Click-to-Zoom Pill (1-click zoom anytime without interfering with drag/select!) */}
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openImagePreviewModal({
                      url: node.mediaUrl!,
                      title: node.title,
                      resolution: node.resolution || node.resolutionTier,
                    });
                  }}
                  title="点击放大高清原图（选中后单击图片或双击图片也可直接放大）"
                  className={`absolute bottom-2.5 right-2.5 flex items-center gap-1 rounded-full border border-white/20 bg-black/70 px-2.5 py-1 text-[10.5px] font-medium text-zinc-100 shadow-lg backdrop-blur-md transition-all hover:scale-105 hover:border-sky-400/60 hover:bg-sky-500/30 hover:text-white ${
                    hovered || selected ? 'opacity-100' : 'opacity-75'
                  }`}
                >
                  <ZoomIn className="h-3 w-3 text-sky-300" />
                  <span>放大</span>
                </button>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center px-5 text-center">
                <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.03] text-zinc-500">
                  <ImageIcon className="h-4 w-4" />
                </div>
                <div className="text-[12px] text-zinc-300">
                  {node.imageMode?.startsWith('upscale_')
                    ? '图片超分'
                    : customWf
                      ? customWf.label
                      : node.modelPreset?.startsWith('custom:')
                        ? node.title || '自定义图片工作流'
                        : node.modelPreset?.startsWith('api:')
                          ? apiModelLabel
                          : node.modelPreset === 'qwen-image'
                            ? 'Qwen-Image 官方生图'
                            : node.modelPreset === 'z-image'
                              ? 'Z-Image 官方极速生图'
                              : node.modelPreset === 'anima'
                                ? 'Anima 官方动漫生图'
                                : node.modelPreset?.startsWith('moss')
                                  ? 'MOSS Image 官方生图'
                                  : 'MiniMax H3 Image 官方生图'}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px] text-zinc-500">
                  {node.imageMode?.startsWith('upscale_')
                    ? '连接源图，选择 2× 或 4× 后开始超分'
                    : node.prompt ||
                      (customWf || node.modelPreset?.startsWith('custom:')
                        ? customWf?.desc || '自定义 ComfyUI 生图工作流 · 在下方输入提示词生成'
                        : node.modelPreset?.startsWith('api:')
                          ? '商业 API 生图节点 · 在下方输入提示词或连接参考图'
                          : node.modelPreset === 'qwen-image'
                            ? '官方 Qwen-Image 2512 · 精准中文文字渲染与高写实构图'
                            : node.modelPreset === 'z-image'
                              ? '官方 Z-Image Turbo · 8 步极速高画质出图'
                              : node.modelPreset === 'anima'
                                ? '官方 Anima Base v1.0 · 二次元动漫与插画生图'
                                : '支持 MOSS / H3 / Qwen-Image / Z-Image / Anima 官方生图')}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TEXT NODE CONTENT (Exact LibTV minimal card + inline editor, always selectable & connectable) */}
        {node.kind === 'text' && (
          <div className="flex h-full w-full flex-col justify-between p-4">
            {textEditActive || Boolean(node.text && node.text.trim()) ? (
              <>
                <textarea
                  autoFocus={textEditActive && !node.text}
                  value={node.text || ''}
                  onChange={(e) => updateNode(node.id, { text: e.target.value })}
                  onFocus={() => selectNodes([node.id])}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    selectNodes([node.id]);
                  }}
                  placeholder="输入剧情、镜头描述、对白或风格提示词，连线右侧 + 到图片/视频节点自动注入上下文..."
                  className="h-full w-full resize-none bg-transparent text-[12.5px] leading-relaxed text-zinc-200 placeholder-zinc-600 outline-none select-text"
                />
                <div className="mt-2 flex items-center justify-between border-t border-white/[0.06] pt-2 text-[10.5px] text-zinc-500">
                  <span>{node.text?.length || 0} 字 · 右侧 + 连线注入</span>
                  <div className="flex items-center gap-1">
                    {upstreamImageWithMedia && (
                      <button
                        type="button"
                        disabled={reversingPrompt}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => runReversePromptForImage(upstreamImageWithMedia.mediaUrl!, node.id)}
                        className="rounded-md bg-sky-500/20 px-2 py-0.5 text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
                      >
                        {reversingPrompt ? '反推中…' : '反推上游图'}
                      </button>
                    )}
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        const dst = addNode('video', node.x + node.width + 110, node.y, { prompt: node.text || '' });
                        addEdge(node.id, dst.id, 'context', '提示词');
                        pushToast('已从文本节点连线创建视频节点', 'success');
                      }}
                      className="rounded-md bg-white/[0.07] px-2 py-0.5 text-zinc-200 hover:bg-white/[0.15]"
                    >
                      文生视频 →
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => {
                        const dst = addNode('image', node.x + node.width + 110, node.y, { prompt: node.text || '' });
                        addEdge(node.id, dst.id, 'context', '提示词');
                        pushToast('已从文本节点连线创建图片节点', 'success');
                      }}
                      className="rounded-md bg-white/[0.07] px-2 py-0.5 text-zinc-200 hover:bg-white/[0.15]"
                    >
                      文生图 →
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col justify-between px-1">
                <div className="flex flex-1 items-center justify-center">
                  <AlignLeft className="h-9 w-9 text-zinc-600/80 stroke-[1.7]" />
                </div>
                <div className="space-y-1">
                  <div className="mb-1.5 text-[11px] text-zinc-500">尝试：</div>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      selectNodes([node.id]);
                      setTextEditActive(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <FileText className="h-3.5 w-3.5 text-zinc-400" />
                    <span>自己编写内容</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const dst = addNode('video', node.x + node.width + 110, node.y, { prompt: node.text || '' });
                      addEdge(node.id, dst.id, 'context', '提示词');
                      selectNodes([node.id]);
                      setTextEditActive(true);
                      pushToast('已连线创建下游「视频节点」，请输入画面描述', 'success');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <Play className="h-3.5 w-3.5 text-zinc-400" />
                    <span>文生视频</span>
                  </button>
                  <button
                    type="button"
                    disabled={reversingPrompt}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      if (upstreamImageWithMedia?.mediaUrl) {
                        runReversePromptForImage(upstreamImageWithMedia.mediaUrl, node.id);
                      } else {
                        const src = addNode('image', Math.max(40, node.x - 390), node.y, { title: '参考图片' });
                        addEdge(src.id, node.id, 'ref_image', '反推源');
                        pushToast('已创建上游图片节点，上传或生成图片后再点此即可自动反推提示词', 'info');
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-50"
                  >
                    {reversingPrompt ? <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" /> : <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />}
                    <span>{reversingPrompt ? '正在反推提示词…' : '图片反推提示词'}</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const dst = addNode('audio', node.x + node.width + 110, node.y);
                      addEdge(node.id, dst.id, 'context', '音频提示');
                      pushToast('已连线创建下游「音频节点」', 'success');
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-zinc-400" />
                    <span>文字生音频</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SCRIPT GENERATOR CARD PREVIEW (Unified single Script Generator matching reference Image 3) */}
        {(node.kind === 'script' || node.kind === 'script_legacy') && (
          <div className="flex h-full w-full flex-col justify-between p-4">
            {(node.scriptData?.shots || []).length > 0 ? (
              <>
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-zinc-100">多镜头结构化分镜表</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => setExpandedPanelNode(node.id)}
                      className="flex items-center gap-1 rounded-lg bg-sky-500/[0.18] px-2 py-1 text-[11px] text-sky-300 hover:bg-sky-500/30"
                    >
                      <Maximize2 className="h-3 w-3" /> 打开工作区
                    </button>
                  </div>
                  <div className="mt-2.5 space-y-1.5">
                    {(node.scriptData?.shots || []).slice(0, 3).map((shot) => (
                      <div
                        key={shot.id}
                        className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="truncate text-zinc-200">
                          <span className="mr-1.5 text-sky-400">#{shot.shotNumber}</span>
                          {shot.arc} · {String(shot.scale || '未设景别').split(' ')[0]}
                        </span>
                        <span className="shrink-0 text-zinc-500">{shot.duration}s</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] text-zinc-500">
                  <span>
                    已拆解 {node.scriptData?.shots?.length || 0} 镜头 · 目标 {node.scriptData?.targetDurationSec || 30}s
                  </span>
                  <span className="text-sky-400/90">双击展开 →</span>
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col justify-between px-1">
                <div className="flex flex-1 items-center justify-center">
                  <AlignLeft className="h-9 w-9 text-zinc-600/80 stroke-[1.7]" />
                </div>
                <div className="space-y-1">
                  <div className="mb-1.5 text-[11px] text-zinc-500">尝试：</div>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      updateNode(node.id, {
                        scriptData: {
                          ...(node.scriptData || { story: '', targetDurationSec: 30, shotCount: 6, shots: [] }),
                          activeView: 'script',
                        },
                      });
                      setExpandedPanelNode(node.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <AlignLeft className="h-3.5 w-3.5 text-zinc-400" />
                    <span>剧本生成分镜脚本</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const existing = node.scriptData;
                      const heroNames = characters.map((c) => c.name).join('、') || '主角林夏、陈默';
                      const seededBible = existing?.bible || {
                        visualStyle: '35mm 变形宽银幕电影实拍质感，自然浅景深与柔和胶片颗粒',
                        colorPalette: '电影青橙冷暖反差，层次分明',
                        audioTone: '32kHz 立体声真实空间底噪、材质拟音与克制电影配乐',
                        characters: characters.length
                          ? characters.slice(0, 4).map((c, idx) => ({
                              slot: idx + 1,
                              name: c.name,
                              appearanceLock: c.description || '固定发型、面容与标志性服装',
                              anchorPrompt: c.prompt || `${c.name}，电影级角色定妆剧照，35mm 人像中近景，自然方向性主光`,
                              voiceHint: c.voiceHint || '自然沉稳',
                            }))
                          : [
                              {
                                slot: 1,
                                name: '主角',
                                appearanceLock: '固定发型、面容与唯一标志性外衣',
                                anchorPrompt: '电影级主角定妆剧照，35mm 镜头清晰面部细节，自然主光与柔和轮廓光',
                                voiceHint: '自然沉稳',
                              },
                            ],
                        locations: [
                          {
                            name: '核心主场景',
                            lighting: '自然主光叠加环境轮廓反光',
                            atmosphere: '真实空间纵深与空气微粒质感',
                          },
                        ],
                      };
                      updateNode(node.id, {
                        scriptData: {
                          ...(existing || { targetDurationSec: 30, shotCount: 6, shots: [] }),
                          story:
                            existing?.story ||
                            `围绕角色「${heroNames}」展开的电影短片：从静谧开场到情绪对峙与高潮转折，全程锁定角色造型一致性。`,
                          targetDurationSec: existing?.targetDurationSec || 30,
                          shotCount: existing?.shotCount || 6,
                          shots: existing?.shots || [],
                          bible: seededBible,
                          activeView: 'cast',
                        },
                      });
                      setExpandedPanelNode(node.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <User className="h-3.5 w-3.5 text-zinc-400" />
                    <span>角色生成分镜脚本</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const primaryName = characters[0]?.name || '主角';
                      const existing = node.scriptData;
                      updateNode(node.id, {
                        scriptData: {
                          ...(existing || { targetDurationSec: 15, shotCount: 3, shots: [] }),
                          story: existing?.story || '自定义原创分镜剧本',
                          targetDurationSec: existing?.targetDurationSec || 15,
                          shotCount: existing?.shots?.length ? existing.shots.length : 1,
                          activeView: 'table',
                          shots: existing?.shots?.length
                            ? existing.shots
                            : [
                                {
                                  id: `shot-manual-${Date.now()}`,
                                  shotNumber: 1,
                                  arc: '开场镜头',
                                  location: '核心主场景',
                                  scale: '全景 Wide',
                                  camera: '缓慢推镜 Slow Push-In',
                                  duration: 5,
                                  character: primaryName,
                                  recommendedMode: 'ref2va',
                                  transitionNote: '开场建立环境与主角站位',
                                  visual: '在这里编写你的第一个镜头画面描述…',
                                  dialogueAudio: '真实空间环境底噪与自然对白',
                                  h3Prompt: [
                                    'integrated_multimodal_description:',
                                    `[Shot 1] 35mm live-action wide establishing shot, natural volumetric lighting, <Picture 1> (${primaryName}) in clear optical focus, slow camera push-in.`,
                                    'overall_soundscape: Natural spatial ambience and crisp footsteps.',
                                    'non_diegetic_music: Subtle atmospheric cinematic score.',
                                  ].join('\n'),
                                },
                              ],
                        },
                      });
                      setExpandedPanelNode(node.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <FileText className="h-3.5 w-3.5 text-zinc-400" />
                    <span>自己编写分镜脚本</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* DIRECTOR 3D CARD PREVIEW */}
        {node.kind === 'director' && (
          <div className="relative flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#161820] via-[#19191B] to-[#12161E] p-3.5">
            {node.directorData?.snapshotUrl ? (
              <img
                src={node.directorData.snapshotUrl}
                alt="3D机位快照"
                className="absolute inset-0 h-full w-full object-cover opacity-85"
                draggable={false}
              />
            ) : (
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_60%,rgba(56,189,248,0.12),transparent_65%)]" />
            )}
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="truncate rounded-md bg-black/65 px-2 py-0.5 text-[10.5px] text-sky-300 backdrop-blur">
                3D · {node.directorData?.fov || 38}mm
              </span>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setExpandedPanelNode(node.id)}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-black/70 px-2.5 py-1 text-[11px] text-white backdrop-blur hover:bg-sky-500/35"
              >
                <Clapperboard className="h-3 w-3" /> 进入3D导演台
              </button>
            </div>
            <div className="relative z-10 flex items-center justify-between rounded-xl bg-black/55 px-3 py-2 text-[11px] text-zinc-300 backdrop-blur">
              <span>角色站位：{node.directorData?.actors.length || 2} 人</span>
              <span>{node.directorData?.snapshotUrl ? '已锁定构图参考' : '点击导出机位参考图'}</span>
            </div>
          </div>
        )}

        {/* EDITOR MULTI-TRACK CARD PREVIEW */}
        {node.kind === 'editor' && (
          <div className="flex h-full w-full flex-col justify-between p-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12.5px] font-medium text-zinc-100">多轨音画剪辑器</div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  FFmpeg 本地合成 · 支持多分钟完整成片导出
                </div>
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setExpandedPanelNode(node.id)}
                className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/30"
              >
                <Scissors className="h-3 w-3" /> 打开时间线
              </button>
            </div>

            {/* Mini visual tracks preview */}
            <div className="space-y-1.5 py-2">
              <div className="flex h-7 items-center gap-1 overflow-hidden rounded-lg border border-white/[0.06] bg-black/30 px-1.5">
                <span className="shrink-0 text-[9.5px] text-zinc-500 w-7">V1</span>
                {(node.editorData?.clips || []).length > 0 ? (
                  (node.editorData?.clips || []).slice(0, 6).map((c) => (
                    <div key={c.id} className="h-4 flex-1 truncate rounded bg-sky-500/30 px-1.5 text-[9.5px] leading-4 text-sky-200">
                      {c.title}
                    </div>
                  ))
                ) : (
                  <span className="text-[10.5px] text-zinc-600">一键汇总画布视频镜头入轨…</span>
                )}
              </div>
              <div className="flex h-6 items-center gap-1 rounded-lg border border-white/[0.05] bg-black/25 px-1.5">
                <span className="shrink-0 text-[9.5px] text-zinc-500 w-7">A1</span>
                <div className="h-3 flex-1 rounded bg-emerald-500/20" />
              </div>
              <div className="flex h-6 items-center gap-1 rounded-lg border border-white/[0.05] bg-black/25 px-1.5">
                <span className="shrink-0 text-[9.5px] text-zinc-500 w-7">BGM</span>
                <div className="h-3 w-2/3 rounded bg-violet-500/20" />
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {node.editorData?.clips.length || 0} 镜头 · {node.editorData?.exportResolution || '1280x720'}
              </span>
              {node.editorData?.exportedUrl ? (
                <span className="text-emerald-400">
                  已导出 ({Math.round(node.editorData.exportedDuration || 0)}s MP4)
                </span>
              ) : (
                <span className="text-zinc-500">双击进入多轨剪辑</span>
              )}
            </div>
          </div>
        )}

        {/* AUDIO NODE CARD PREVIEW */}
        {node.kind === 'audio' && (
          <div className="flex h-full w-full flex-col justify-between p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12px] text-zinc-200 truncate">
                <AudioLines className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span className="truncate">{node.audioData?.name || '原生 32kHz 立体声音轨'}</span>
              </div>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setExpandedPanelNode(node.id)}
                className="shrink-0 rounded-md bg-white/[0.07] px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/[0.14]"
              >
                配音与裁剪
              </button>
            </div>

            {/* Mini waveform */}
            <div className="my-2 flex h-12 items-end gap-[2px] rounded-lg bg-black/30 px-2 py-1.5">
              {!node.audioData?.peaks?.length&&<span className="m-auto text-[11px] text-zinc-500">{node.audioData?.url?'波形暂不可用':'等待音频'}</span>}
              {previewPeaks(node.audioData?.peaks).map((p, idx) => (
                <div
                  key={idx}
                  style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                  className={`flex-1 rounded-full ${node.audioData?.url ? 'bg-sky-400/80' : 'bg-zinc-700/70'}`}
                />
              ))}
            </div>

            <div className="flex items-center justify-between text-[10.5px] text-zinc-500">
              <span>{audioFormat(node.audioData)}</span>
              <span>{node.audioData?.duration ? `${node.audioData.duration.toFixed(1)}s` : '支持 H3 提取 / 上传'}</span>
            </div>
          </div>
        )}

        {/* SKILL INJECTION NODE CONTENT */}
        {node.kind === 'skill' && (
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#131d1a] via-[#18191c] to-[#14171f] p-3.5">
            <input
              ref={skillFileRef}
              type="file"
              accept=".md,.txt,.json,text/markdown,text/plain,application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const { skill } = await api.uploadPromptSkill(f);
                  await refreshPromptSkills();
                  assertSameNode(node);
                  updateNode(node.id, {
                    title: `Skill · ${skill.name.slice(0, 14)}`,
                    skillData: {
                      skillId: skill.id,
                      filename: skill.filename,
                      name: skill.name,
                      description: skill.description,
                      promptPrefix: skill.promptPrefix,
                      promptSuffix: skill.promptSuffix,
                      negativePrompt: skill.negativePrompt,
                      lora: skill.lora,
                      loraStrength: skill.loraStrength,
                      cfg: skill.cfg,
                      steps: skill.steps,
                      rawContent: skill.raw,
                      strength: node.skillData?.strength ?? 1.0,
                      enabled: true,
                      useLlmRewrite: node.skillData?.useLlmRewrite !== false,
                    },
                  });
                  pushToast(`已上传并挂载 Skill「${skill.name}」`, 'success');
                } catch (err) {
                  pushToast((err as Error).message, 'error');
                }
                e.target.value = '';
              }}
            />

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() =>
                    updateNode(node.id, {
                      skillData: {
                        ...(node.skillData || { name: node.title, rawContent: '', strength: 1.0, enabled: true, useLlmRewrite: true }),
                        enabled: node.skillData?.enabled === false,
                      },
                    })
                  }
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    node.skillData?.enabled !== false
                      ? 'border border-emerald-400/40 bg-emerald-500/[0.18] text-emerald-200'
                      : 'border border-white/10 bg-white/[0.05] text-zinc-500'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${node.skillData?.enabled !== false ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
                  {node.skillData?.enabled !== false ? '已生效' : '已暂停'}
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => skillFileRef.current?.click()}
                    className="flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Upload className="h-3 w-3" /> 上传 Skill
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => setExpandedPanelNode(node.id)}
                    className="rounded-lg bg-white/[0.07] px-2 py-1 text-[10.5px] text-zinc-200 hover:bg-white/[0.14]"
                  >
                    编辑
                  </button>
                </div>
              </div>

              {/* Hot-loaded local skills/ dropdown */}
              <select
                value={node.skillData?.skillId || ''}
                onMouseDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const chosen = promptSkills.find((s) => s.id === e.target.value);
                  if (!chosen) return;
                  updateNode(node.id, {
                    title: `Skill · ${chosen.name.slice(0, 14)}`,
                    skillData: {
                      skillId: chosen.id,
                      filename: chosen.filename,
                      name: chosen.name,
                      description: chosen.description,
                      promptPrefix: chosen.promptPrefix,
                      promptSuffix: chosen.promptSuffix,
                      negativePrompt: chosen.negativePrompt,
                      lora: chosen.lora,
                      loraStrength: chosen.loraStrength,
                      cfg: chosen.cfg,
                      steps: chosen.steps,
                      rawContent: chosen.raw,
                      strength: node.skillData?.strength ?? 1.0,
                      enabled: true,
                      useLlmRewrite: node.skillData?.useLlmRewrite !== false,
                    },
                  });
                }}
                className="w-full rounded-xl border border-white/[0.09] bg-black/45 px-2.5 py-1.5 text-[11.5px] text-zinc-100 outline-none focus:border-emerald-400/50"
              >
                <option value="">— 选择本地 skills/ 技能或点击上方上传 —</option>
                {promptSkills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.filename})
                  </option>
                ))}
              </select>

              <div className="line-clamp-2 text-[11px] leading-relaxed text-zinc-400">
                {node.skillData?.description || node.skillData?.promptPrefix || '支持 .md / SKILL.md / .txt / .json，连线至图片或视频节点自动改写提示词与参数'}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 text-[10.5px]">
              <div className="flex items-center gap-1.5 text-emerald-300/90">
                <span>强度 {(node.skillData?.strength ?? 1).toFixed(1)}x</span>
                {node.skillData?.lora && <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9.5px] text-sky-200">+LoRA</span>}
                {node.skillData?.useLlmRewrite !== false && <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-200">AI改写</span>}
              </div>
              <span className="text-zinc-500">右侧 + 连线注入 →</span>
            </div>
          </div>
        )}

        {/* REAL FUNCTIONAL LORA WEIGHT NODE CONTENT */}
        {node.kind === 'lora' && (() => {
          const availableLoras: string[] = comfy.availableModels?.loras?.length
            ? comfy.availableModels.loras
            : (hardware?.localModels?.loras || []).map((l) => l.name);
          const h3Loras = availableLoras.filter((l) => /minimax|h3|pika/i.test(l));
          const mossLoras = availableLoras.filter((l) => /moss|观澜/i.test(l) && !h3Loras.includes(l));
          const otherLoras = availableLoras.filter((l) => !h3Loras.includes(l) && !mossLoras.includes(l));
          const curLora = node.loraData?.loraName || '';
          const curStrength = node.loraData?.strength ?? 0.85;
          const isEnabled = node.loraData?.enabled !== false;
          const fmtLabel = (p: string) => p.replace(/\\/g, '/').split('/').pop()?.replace(/\.safetensors$/i, '') || p;

          return (
            <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#1d1425] via-[#18171d] to-[#14151e] p-3.5">
              <input
                ref={loraFileRef}
                type="file"
                accept=".safetensors"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setUploadingLora(true);
                  try {
                    pushToast(`正在导入 LoRA「${f.name}」至本地 ComfyUI LoRA 目录…`, 'info');
                    const res = await api.uploadLora(f);
                    await refreshComfy();
                    assertSameNode(node);
                    const shortName = fmtLabel(res.loraName).slice(0, 16);
                    updateNode(node.id, {
                      title: `LoRA · ${shortName}`,
                      loraData: {
                        loraName: res.loraName,
                        strength: curStrength,
                        triggerWord: node.loraData?.triggerWord || '',
                        enabled: true,
                      },
                    });
                    pushToast(`已导入并挂载 LoRA「${shortName}」(${res.sizeGB} GB)`, 'success');
                  } catch (err) {
                    pushToast((err as Error).message, 'error');
                  } finally {
                    setUploadingLora(false);
                    e.target.value = '';
                  }
                }}
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      updateNode(node.id, {
                        loraData: {
                          loraName: curLora,
                          strength: curStrength,
                          triggerWord: node.loraData?.triggerWord || '',
                          enabled: !isEnabled,
                        },
                      })
                    }
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      isEnabled
                        ? 'border border-fuchsia-400/45 bg-fuchsia-500/20 text-fuchsia-200'
                        : 'border border-white/10 bg-white/[0.05] text-zinc-500'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${isEnabled ? 'bg-fuchsia-400' : 'bg-zinc-600'}`} />
                    {isEnabled ? '已挂载' : '已旁路'}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={uploadingLora}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => loraFileRef.current?.click()}
                      className="flex items-center gap-1 rounded-lg border border-fuchsia-400/35 bg-fuchsia-500/15 px-2 py-1 text-[10.5px] text-fuchsia-200 hover:bg-fuchsia-500/25 disabled:opacity-50"
                      title="导入本机 .safetensors LoRA 文件到 ComfyUI 权重目录"
                    >
                      {uploadingLora ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                      导入 LoRA
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={async () => {
                        await refreshComfy();
                        pushToast(`已刷新本地 LoRA 列表（共 ${availableLoras.length} 个）`, 'info');
                      }}
                      title="重新扫描 ComfyUI 本地 LoRA 列表"
                      className="rounded-lg bg-white/[0.07] p-1 text-zinc-300 hover:bg-white/[0.15] hover:text-white"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Live ComfyUI LoRA Selector */}
                <select
                  value={curLora}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateNode(node.id, {
                      title: val ? `LoRA · ${fmtLabel(val).slice(0, 16)}` : 'LoRA 权重',
                      loraData: {
                        loraName: val,
                        strength: curStrength,
                        triggerWord: node.loraData?.triggerWord || '',
                        enabled: true,
                      },
                    });
                  }}
                  className="w-full rounded-xl border border-white/[0.1] bg-black/45 px-2.5 py-1.5 text-[11.5px] text-zinc-100 outline-none focus:border-fuchsia-400/55"
                >
                  <option value="">— 选择本地 ComfyUI LoRA ({availableLoras.length} 可用) —</option>
                  {h3Loras.length > 0 && (
                    <optgroup label="MiniMax H3 视频 LoRA">
                      {h3Loras.map((l) => (
                        <option key={l} value={l}>{fmtLabel(l)}</option>
                      ))}
                    </optgroup>
                  )}
                  {mossLoras.length > 0 && (
                    <optgroup label="MOSS Image 生图 LoRA">
                      {mossLoras.map((l) => (
                        <option key={l} value={l}>{fmtLabel(l)}</option>
                      ))}
                    </optgroup>
                  )}
                  {otherLoras.length > 0 && (
                    <optgroup label="其他本地 LoRA">
                      {otherLoras.map((l) => (
                        <option key={l} value={l}>{fmtLabel(l)}</option>
                      ))}
                    </optgroup>
                  )}
                </select>

                {/* Strength Slider */}
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="shrink-0 text-[10.5px] text-zinc-400">权重强度</span>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={curStrength}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      updateNode(node.id, {
                        loraData: {
                          loraName: curLora,
                          strength: Number(e.target.value),
                          triggerWord: node.loraData?.triggerWord || '',
                          enabled: isEnabled,
                        },
                      })
                    }
                    className="h-1.5 flex-1 cursor-pointer accent-fuchsia-400"
                  />
                  <span className="w-10 shrink-0 rounded bg-fuchsia-500/20 px-1.5 py-0.5 text-center font-mono text-[10.5px] text-fuchsia-200 tabular-nums">
                    {curStrength.toFixed(2)}
                  </span>
                </div>

                {/* Optional Trigger Word */}
                <input
                  value={node.loraData?.triggerWord || ''}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    updateNode(node.id, {
                      loraData: {
                        loraName: curLora,
                        strength: curStrength,
                        triggerWord: e.target.value,
                        enabled: isEnabled,
                      },
                    })
                  }
                  placeholder="可选触发词（自动注入连线节点提示词）"
                  className="w-full rounded-lg border border-white/[0.07] bg-black/35 px-2.5 py-1 text-[11px] text-zinc-200 placeholder-zinc-500 outline-none select-text focus:border-fuchsia-400/45"
                />
              </div>

              <div className="flex items-center justify-between border-t border-white/[0.06] pt-1.5 text-[10px]">
                <span className="text-fuchsia-300/85">支持多 LoRA 串联叠加</span>
                <span className="text-zinc-500">右侧 + 连线至图/视频 →</span>
              </div>
            </div>
          );
        })()}

        {/* Live Running Overlay with Stage Status & Interrupt Button */}
        {(node.status === 'running' || node.status === 'queued') && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/[0.68] px-4 text-center backdrop-blur-[3px]">
            {progressJob?.engineType==='comfy'&&<PreviewFrame key={progressJob.id} id={node.id} jobId={progressJob.id}/>}
            {node.height>=190 && <Sparkles className="mb-2 h-5 w-5 animate-pulse text-sky-400" />}
            <div className="max-w-full truncate text-[12px] font-medium text-white" title={node.statusMessage}>{node.statusMessage || (node.status==='queued'?'排队中…':'等待引擎回报…')}</div>
            {node.status === 'running' && (
              <div className="mt-1 text-[11px] font-mono tabular-nums text-sky-300/95">
                {percentLabel} · 已耗时 {formatElapsedClock(runElapsedSec)}
              </div>
            )}
            {node.height>=145 && <RenderDetails job={progressJob}/>}
            <div className="mt-2 h-1.5 w-44 max-w-full shrink-0 overflow-hidden rounded-full bg-white/15">
              <div
                style={{ opacity:node.indeterminate || node.status==='queued' ? 0 : 1, width: `${node.progress || 0}%` }}
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-white transition-all duration-300"
              />
            </div>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={async (e) => {
                e.stopPropagation();
                await forceStopJobs({ nodeId: node.id });
              }}
              className="mt-3 rounded-full border border-rose-400/40 bg-rose-500/20 px-3.5 py-1 text-[11px] font-medium text-rose-100 hover:border-rose-400 hover:bg-rose-500 hover:text-white"
            >
              ■ 停止生成
            </button>
          </div>
        )}
      </div>

      <NodePorts node={node} zoom={zoom} visible={showPorts} isWireDragging={isWireDragging}
        onStartDragPort={onStartDragPort} onClickPort={onClickPort} />
    </div>
  );
};

type PortProps = Pick<NodeCardProps, 'node' | 'zoom' | 'isWireDragging' | 'onStartDragPort' | 'onClickPort'> & { visible: boolean };

export function NodePorts({ node, zoom, visible, isWireDragging, onStartDragPort, onClickPort }: PortProps) {
  // Preserve a usable screen-space target even in the zoomed-out overview.
  const size = Math.max(28, 24 / zoom);
  const gap = Math.max(10, 5 / zoom);
  return <>{(['left', 'right'] as const).map(side => (
    <div
      key={side}
      className={`absolute z-10 flex items-center ${side === 'left' ? 'justify-start' : 'justify-end'} ${visible ? '' : 'pointer-events-none'}`}
      style={{
        // Include the gap in the hover area. Align the button with the wire, not the thumbnail title.
        top: 24 + node.height / 2, transform: 'translateY(-50%)',
        height: Math.max(size, node.height - 48), width: size + gap + 1,
        [side === 'left' ? 'right' : 'left']: 'calc(100% - 1px)',
      }}
    >
      <button
        type="button"
        title={side === 'left' ? '点击添加上游上下文，或拖拽连线' : '点击创建下游节点，或拖拽连线至目标节点'}
        aria-label={side === 'left' ? '添加上游节点' : '添加下游节点'}
        style={{ width: size, height: size }}
        onMouseDown={e => {
          e.stopPropagation();
          if (e.button === 0) onStartDragPort(e, node, side);
        }}
        onClick={e => {
          e.stopPropagation();
          onClickPort(e, node, side);
        }}
        onDoubleClick={e => e.stopPropagation()}
        className={`flex shrink-0 items-center justify-center rounded-full border shadow-lg transition-all hover:scale-110 hover:border-sky-400/80 hover:bg-[#2a2d36] hover:text-white ${
          isWireDragging
            ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 scale-105'
            : visible
              ? 'border-white/[0.18] bg-[#222225] text-zinc-300'
              : 'border-white/[0.16] bg-[#222225] text-zinc-300 opacity-0 scale-90 pointer-events-none focus-visible:opacity-100'
        }`}
      >
        <Plus size={size / 2} />
      </button>
    </div>
  ))}</>;
}
