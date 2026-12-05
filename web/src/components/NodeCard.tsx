import React, { useRef, useState } from 'react';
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
import { useStudioStore } from '../store/studioStore';
import { NewBadge } from './NewBadge';
import { api } from '../services/api';

interface Props {
  node: CanvasNode;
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

export const NodeCard: React.FC<Props> = ({
  node,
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
  const openVideoToolsModal = useStudioStore((s) => s.openVideoToolsModal);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const comfy = useStudioStore((s) => s.comfy);
  const hardware = useStudioStore((s) => s.hardware);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const pushToast = useStudioStore((s) => s.pushToast);
  const [reversingPrompt, setReversingPrompt] = useState(false);
  const [uploadingLora, setUploadingLora] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(node.title);
  const [textEditActive, setTextEditActive] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(node.duration || 0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const skillFileRef = useRef<HTMLInputElement>(null);
  const loraFileRef = useRef<HTMLInputElement>(null);
  const hoverTimerRef = useRef<number | null>(null);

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

  const toggleVideoPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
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
          <span className="flex items-center gap-1 text-[10.5px] text-sky-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            {node.progress || 0}%
          </span>
        )}
        {node.status === 'completed' && (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400/90" />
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
          selected
            ? 'border-[1.5px] border-white/80 shadow-[0_18px_46px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.18)]'
            : 'border border-white/[0.08] shadow-[0_10px_28px_rgba(0,0,0,0.45)] hover:border-white/[0.18]'
        }`}
      >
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
                  src={node.mediaUrl}
                  loop
                  playsInline
                  muted={videoMuted}
                  onPlay={() => setVideoPlaying(true)}
                  onPause={() => setVideoPlaying(false)}
                  onLoadedMetadata={(e) => setVideoDuration(e.currentTarget.duration || node.duration || 0)}
                  onTimeUpdate={(e) => setVideoTime(e.currentTarget.currentTime)}
                  className="pointer-events-none h-full w-full object-cover"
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
                      videoRef.current?.requestFullscreen?.().catch(() => {});
                    }}
                    title="全屏预览"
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
              </div>
            )}
          </div>
        )}

        {/* IMAGE NODE CONTENT */}
        {node.kind === 'image' && (
          <div className="relative flex h-full w-full flex-col items-center justify-center bg-[#171719]">
            {node.mediaUrl ? (
              <>
                <img src={node.mediaUrl} alt={node.title} className="h-full w-full object-cover" draggable={false} />
                <div className="pointer-events-none absolute left-2.5 top-2.5 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-zinc-200 backdrop-blur">
                  {node.resolution || node.resolutionTier || '1K'}
                </div>
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className={`absolute right-2.5 top-2.5 flex items-center gap-1 transition-opacity ${
                    hovered || selected ? 'opacity-100' : 'opacity-0 pointer-events-none'
                  }`}
                >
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
              </>
            ) : (
              <div className="flex flex-col items-center justify-center px-5 text-center">
                <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.03] text-zinc-500">
                  <ImageIcon className="h-4 w-4" />
                </div>
                <div className="text-[12px] text-zinc-300">
                  {node.modelPreset?.startsWith('moss') ? 'MOSS Image 生图节点' : 'MiniMax H3 Image 锚点图'}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px] text-zinc-500">
                  {node.prompt || '支持 MOSS / H3 Image 文生图与图生图编辑'}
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
                      className="flex items-center gap-1 rounded-lg bg-sky-500/18 px-2 py-1 text-[11px] text-sky-300 hover:bg-sky-500/30"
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
                          {shot.arc} · {shot.scale.split(' ')[0]}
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
                    onClick={() => setExpandedPanelNode(node.id)}
                    className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[12px] text-zinc-200 transition-colors hover:bg-white/[0.07] hover:text-white"
                  >
                    <AlignLeft className="h-3.5 w-3.5 text-zinc-400" />
                    <span>剧本生成分镜脚本</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      const heroNames = characters.map((c) => c.name).join('、') || '主角林夏、陈默';
                      updateNode(node.id, {
                        scriptData: {
                          story: `围绕角色「${heroNames}」展开的一分钟电影短片：从静谧开场到情绪对峙与高潮转折，全程锁定角色造型一致性。`,
                          targetDurationSec: 30,
                          shotCount: 6,
                          shots: node.scriptData?.shots || [],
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
                      updateNode(node.id, {
                        scriptData: {
                          story: node.scriptData?.story || '自定义原创分镜剧本',
                          targetDurationSec: 15,
                          shotCount: 3,
                          shots: [
                            {
                              id: `shot-manual-${Date.now()}`,
                              shotNumber: 1,
                              arc: '开场镜头',
                              scale: '全景 Wide',
                              camera: '缓慢推镜 Slow Push-In',
                              duration: 5,
                              character: characters[0]?.name || '主角',
                              recommendedMode: 't2v',
                              visual: '在这里编写你的第一个镜头画面描述…',
                              dialogueAudio: '环境氛围音与自然对白',
                              h3Prompt: 'Cinematic wide shot, slow push-in, natural lighting, native 32kHz stereo ambience.',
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
                波形/裁剪
              </button>
            </div>

            {/* Mini waveform */}
            <div className="my-2 flex h-12 items-end gap-[2px] rounded-lg bg-black/30 px-2 py-1.5">
              {(node.audioData?.peaks?.length ? node.audioData.peaks.slice(0, 48) : Array.from({ length: 48 }, (_, i) => 0.16 + 0.45 * Math.abs(Math.sin(i * 0.35)))).map((p, idx) => (
                <div
                  key={idx}
                  style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                  className={`flex-1 rounded-full ${node.audioData?.url ? 'bg-sky-400/80' : 'bg-zinc-700/70'}`}
                />
              ))}
            </div>

            <div className="flex items-center justify-between text-[10.5px] text-zinc-500">
              <span>{node.audioData?.sampleRate || 32000} Hz · Stereo</span>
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
                      ? 'border border-emerald-400/40 bg-emerald-500/18 text-emerald-200'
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
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/68 px-4 text-center backdrop-blur-[3px]">
            <Sparkles className="mb-2 h-5 w-5 animate-pulse text-sky-400" />
            <div className="text-[12px] font-medium text-white">{node.statusMessage || '本地渲染中…'}</div>
            <div className="mt-2.5 h-1.5 w-44 overflow-hidden rounded-full bg-white/15">
              <div
                style={{ width: `${Math.max(8, node.progress || 10)}%` }}
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-white transition-all duration-300"
              />
            </div>
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={async (e) => {
                e.stopPropagation();
                await api.interruptComfy(node.id).catch(() => {});
                updateNode(node.id, { status: 'idle', progress: 0, statusMessage: '' });
              }}
              className="mt-3 rounded-full border border-rose-400/40 bg-rose-500/20 px-3.5 py-1 text-[11px] font-medium text-rose-100 hover:border-rose-400 hover:bg-rose-500 hover:text-white"
            >
              ■ 停止生成
            </button>
          </div>
        )}
      </div>

      {/* Seamless Hover-Bridge Corridor + External Left `+` Port (Zero Dead-Zone!) */}
      <div
        onMouseEnter={enterHover}
        onMouseLeave={leaveHover}
        style={{ top: 24, height: node.height }}
        className={`absolute -left-11 flex w-11 items-center justify-start pl-1.5 ${
          showPorts ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <button
          type="button"
          title="点击添加上游上下文，或拖拽连线"
          onMouseDown={(e) => {
            e.stopPropagation();
            onStartDragPort(e, node, 'left');
          }}
          onClick={(e) => {
            e.stopPropagation();
            onClickPort(e, node, 'left');
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-full border shadow-lg transition-all hover:scale-110 hover:border-sky-400/80 hover:bg-[#2a2d36] hover:text-white ${
            isWireDragging
              ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 scale-105 opacity-100'
              : showPorts
                ? 'border-white/[0.18] bg-[#222225] text-zinc-300 opacity-100 scale-100'
                : 'border-white/[0.16] bg-[#222225] text-zinc-300 opacity-0 scale-90 pointer-events-none'
          }`}
        >
          <Plus className="h-3.5 w-3.5 stroke-[2]" />
        </button>
      </div>

      {/* Seamless Hover-Bridge Corridor + External Right `+` Port (Zero Dead-Zone!) */}
      <div
        onMouseEnter={enterHover}
        onMouseLeave={leaveHover}
        style={{ top: 24, height: node.height }}
        className={`absolute -right-11 flex w-11 items-center justify-end pr-1.5 ${
          showPorts ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <button
          type="button"
          title="点击创建下游节点，或拖拽连线至目标节点"
          onMouseDown={(e) => {
            e.stopPropagation();
            onStartDragPort(e, node, 'right');
          }}
          onClick={(e) => {
            e.stopPropagation();
            onClickPort(e, node, 'right');
          }}
          className={`flex h-7 w-7 items-center justify-center rounded-full border shadow-lg transition-all hover:scale-110 hover:border-sky-400/80 hover:bg-[#2a2d36] hover:text-white ${
            isWireDragging
              ? 'border-sky-400/70 bg-sky-500/20 text-sky-200 scale-105 opacity-100'
              : showPorts
                ? 'border-white/[0.18] bg-[#222225] text-zinc-300 opacity-100 scale-100'
                : 'border-white/[0.16] bg-[#222225] text-zinc-300 opacity-0 scale-90 pointer-events-none'
          }`}
        >
          <Plus className="h-3.5 w-3.5 stroke-[2]" />
        </button>
      </div>
    </div>
  );
};
