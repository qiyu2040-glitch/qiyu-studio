import React, { useMemo, useState } from 'react';
import {
  Play,
  Pause,
  Maximize2,
  Volume2,
  VolumeX,
  X,
  Scissors,
  Sparkles,
  Download,
  Loader2,
  Film,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

/**
 * Sleek LibTV Bottom Editor Preview Dock (matches 00:28-00:32 of user's reference video)
 */
export const BottomEditorDock: React.FC = () => {
  const editorDockOpen = useStudioStore((s) => s.editorDockOpen);
  const setEditorDockOpen = useStudioStore((s) => s.setEditorDockOpen);
  const activeSidebarTab = useStudioStore((s) => s.activeSidebarTab);
  const sidebarExpanded = useStudioStore((s) => s.sidebarExpanded);
  const nodes = useStudioStore((s) => s.nodes);
  const addNode = useStudioStore((s) => s.addNode);
  const updateNode = useStudioStore((s) => s.updateNode);
  const setExpandedPanelNode = useStudioStore((s) => s.setExpandedPanelNode);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [exporting, setExporting] = useState(false);

  const editorNode = useMemo(() => nodes.find((n) => n.kind === 'editor') || null, [nodes]);
  const clips = editorNode?.editorData?.clips || [];
  const totalSec = clips.reduce((acc, c) => acc + Math.max(0.5, (c.trimEnd || c.duration) - (c.trimStart || 0)), 0);

  if (!editorDockOpen) return null;

  const ensureEditorNode = () => {
    if (editorNode) return editorNode;
    return addNode('editor', 520, 260, { title: '剪辑预览' });
  };

  const handleSmartCollect = () => {
    const ed = ensureEditorNode();
    const videos = nodes.filter((n) => n.kind === 'video' && n.mediaUrl);
    if (!videos.length) {
      pushToast('画布上暂无已生成的视频镜头，请先生成或上传视频素材', 'info');
      return;
    }
    const existing = ed.editorData?.clips || [];
    const additions = videos
      .filter((v) => !existing.some((c) => c.sourceNodeId === v.id))
      .map((v, i) => ({
        id: `clip-${Date.now()}-${i}`,
        sourceNodeId: v.id,
        title: v.title,
        url: v.mediaUrl!,
        duration: v.duration || v.clipDuration || 5,
        trimStart: 0,
        trimEnd: v.duration || v.clipDuration || 5,
        speed: 1,
        fadeIn: 0.25,
        fadeOut: 0.25,
        nativeVolume: 1,
        muteNative: false,
      }));
    updateNode(ed.id, {
      editorData: {
        projectTitle: ed.editorData?.projectTitle || 'MiniMax_H3_长视频成片',
        exportResolution: ed.editorData?.exportResolution || '1280x720',
        fps: ed.editorData?.fps || 24,
        clips: [...existing, ...additions],
        audioTracks: ed.editorData?.audioTracks || [],
      },
    });
    pushToast(`已智能汇入 ${additions.length || videos.length} 条画布视频镜头至轨道`, 'success');
  };

  const handleQuickExport = async () => {
    const ed = ensureEditorNode();
    const curClips = ed.editorData?.clips || [];
    if (!curClips.length) {
      pushToast('请先点击「智能汇入」将画布视频镜头加入轨道', 'info');
      return;
    }
    setExporting(true);
    try {
      const [w, h] = (ed.editorData?.exportResolution || '1280x720').split('x').map(Number);
      const res = await api.exportEditor({
        clips: curClips,
        audioTracks: ed.editorData?.audioTracks || [],
        subtitles: ed.editorData?.burnSubtitles !== false ? ed.editorData?.subtitles || [] : [],
        width: w || 1280,
        height: h || 720,
        fps: ed.editorData?.fps || 24,
        title: ed.editorData?.projectTitle || 'libtv_long_film',
      });
      updateNode(ed.id, {
        editorData: {
          ...ed.editorData!,
          exportedUrl: res.url,
          exportedDuration: res.meta.duration,
        },
      });
      await refreshAssets();
      pushToast(`成片已导出 (${Math.round(res.meta.duration)}s MP4)，已保存至资产库`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`fixed bottom-4 right-[148px] z-[42] rounded-[18px] border border-white/[0.1] bg-[#18181A]/95 shadow-[0_20px_56px_rgba(0,0,0,0.72)] backdrop-blur-2xl transition-all duration-200 ${
        activeSidebarTab
          ? activeSidebarTab === 'assets' && sidebarExpanded
            ? 'left-[736px]'
            : 'left-[412px]'
          : 'left-[404px]'
      }`}
    >
      {/* Top Transport Row */}
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2 text-[12px]">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 font-medium text-zinc-100">
            <Scissors className="h-3.5 w-3.5 text-sky-400" />
            {editorNode?.title || '剪辑预览'}
          </span>
          <span className="h-3.5 w-px bg-white/10" />
          <button
            type="button"
            onClick={handleSmartCollect}
            className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
          >
            <Sparkles className="h-3 w-3 text-sky-400" /> 智能汇入镜头
          </button>
          {clips.length > 0 && (
            <button
              type="button"
              disabled={exporting}
              onClick={handleQuickExport}
              className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11.5px] text-sky-200 hover:bg-sky-500/30"
            >
              {exporting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
              导出 MP4
            </button>
          )}
        </div>

        {/* Center Playhead Clock */}
        <div className="flex items-center gap-3 tabular-nums text-zinc-300">
          <span className="text-[11.5px] text-zinc-400">00:00</span>
          <button
            type="button"
            onClick={() => setPlaying((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.1] text-white hover:bg-white/[0.18]"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 translate-x-[0.5px]" />}
          </button>
          <span className="text-[11.5px] text-zinc-400">{fmt(totalSec)}</span>
        </div>

        {/* Right Actions: 更多剪辑功能 | Volume | Close */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const ed = ensureEditorNode();
              setEditorDockOpen(false);
              setExpandedPanelNode(ed.id);
            }}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/[0.08]"
          >
            <Maximize2 className="h-3 w-3 text-zinc-400" />
            <span>更多剪辑功能</span>
          </button>
          <button
            type="button"
            onClick={() => setMuted((v) => !v)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setEditorDockOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Track Ruler + Video Clip Lane */}
      <div className="px-4 py-2.5">
        <div className="mb-1.5 flex items-center justify-between text-[10px] tabular-nums text-zinc-500">
          <span className="rounded bg-white px-1.5 py-0.5 font-semibold text-zinc-950">0:00</span>
          <span>{fmt(totalSec / 2)}</span>
          <span>{fmt(Math.max(1, totalSec))}</span>
        </div>

        <div className="relative flex h-12 items-center gap-1.5 overflow-x-auto rounded-xl border border-white/[0.06] bg-black/35 px-2.5">
          {clips.length === 0 ? (
            <div className="flex w-full items-center justify-center gap-2 text-[11.5px] text-zinc-500">
              <Film className="h-3.5 w-3.5" />
              <span>框选画布镜头点击「去剪辑」，或点击上方「智能汇入镜头」加入轨道</span>
            </div>
          ) : (
            clips.map((c, idx) => (
              <div
                key={c.id}
                className="flex h-8 min-w-[110px] flex-1 items-center justify-between rounded-lg border border-sky-400/35 bg-gradient-to-r from-sky-500/25 to-blue-500/15 px-2.5 text-[11px] text-sky-100"
              >
                <span className="truncate">
                  #{idx + 1} {c.title}
                </span>
                <span className="ml-2 shrink-0 text-[10px] text-sky-300/90 tabular-nums">
                  {(c.trimEnd - c.trimStart).toFixed(1)}s
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
