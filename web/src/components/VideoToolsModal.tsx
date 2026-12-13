import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Film,
  Scissors,
  Crop,
  Loader2,
  Plus,
  Sparkles,
  Check,
  Clock,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

type ToolTab = 'keyframes' | 'trim' | 'crop';

const ASPECT_OPTIONS: { id: '9:16' | '16:9' | '1:1' | '21:9'; label: string; desc: string }[] = [
  { id: '9:16', label: '9:16 抖音竖屏', desc: '短视频/快手/小红书 720×1280 竖版裁切' },
  { id: '16:9', label: '16:9 电影横屏', desc: 'B站/YouTube 标准宽屏裁切' },
  { id: '1:1', label: '1:1 社媒方图', desc: '朋友圈/封面居中方形裁切' },
  { id: '21:9', label: '21:9 电影宽银幕', desc: '2.35:1 变形宽银幕电影画幅' },
];

export const VideoToolsModal: React.FC = () => {
  const modal = useStudioStore((s) => s.videoToolsModal);
  const closeVideoToolsModal = useStudioStore((s) => s.closeVideoToolsModal);
  const nodes = useStudioStore((s) => s.nodes);
  const assets = useStudioStore((s) => s.assets);
  const addNode = useStudioStore((s) => s.addNode);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);

  const [tab, setTab] = useState<ToolTab>(modal.initialTab || 'keyframes');
  const [selectedUrl, setSelectedUrl] = useState<string>(modal.videoUrl || '');
  const [busy, setBusy] = useState(false);

  // Keyframes tab
  const [frameCount, setFrameCount] = useState(8);
  const [frames, setFrames] = useState<{ url: string; timeSec: number; index: number }[]>([]);

  // Trim tab
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(5);
  const [videoDuration, setVideoDuration] = useState(10);

  // Crop tab
  const [aspect, setAspect] = useState<'9:16' | '16:9' | '1:1' | '21:9'>('9:16');
  const [cropMode, setCropMode] = useState<'center' | 'left' | 'right'>('center');

  const videoRef = useRef<HTMLVideoElement | null>(null);

  const videoCandidates = useMemo(() => {
    const list: { label: string; url: string }[] = [];
    const seen = new Set<string>();
    nodes
      .filter((n) => n.kind === 'video' && n.mediaUrl)
      .forEach((n) => {
        if (!seen.has(n.mediaUrl!)) {
          seen.add(n.mediaUrl!);
          list.push({ label: `[画布] ${n.title}`, url: n.mediaUrl! });
        }
      });
    assets
      .filter((a) => a.type === 'video' && a.url)
      .forEach((a) => {
        if (!seen.has(a.url)) {
          seen.add(a.url);
          list.push({ label: `[资产库] ${a.name}`, url: a.url });
        }
      });
    return list;
  }, [nodes, assets]);

  useEffect(() => {
    if (modal.open) {
      setTab(modal.initialTab || 'keyframes');
      const fallback = modal.videoUrl || (videoCandidates.length===1 ? videoCandidates[0].url : '');
      setSelectedUrl(fallback);
      setFrames([]);
    }
  }, [modal.open, modal.initialTab, modal.videoUrl]);

  useEffect(() => {
    if (!modal.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeVideoToolsModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal.open, closeVideoToolsModal]);

  if (!modal.open) return null;

  const getSpawnCenter = () => ({
    x: Math.round((window.innerWidth / 2 - panX) / zoom - 150),
    y: Math.round((window.innerHeight / 2 - panY) / zoom - 100),
  });

  const handleExtractKeyframes = async () => {
    if (!selectedUrl) {
      pushToast('请先选择一个源视频', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await api.extractVideoKeyframes(selectedUrl, frameCount);
      setFrames(res.frames || []);
      pushToast(`成功拉片抽取 ${res.frames?.length || 0} 张高清关键帧锚点`, 'success');
    } catch (err: any) {
      pushToast(`逐帧拉片失败: ${err?.message || err}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddFrameToCanvas = (frame: { url: string; timeSec: number; index: number }, offsetIdx = 0) => {
    const center = getSpawnCenter();
    addNode('image', center.x + (offsetIdx % 4) * 330, center.y + Math.floor(offsetIdx / 4) * 240, {
      title: `拉片锚点 #${frame.index + 1} (${frame.timeSec.toFixed(1)}s)`,
      mediaUrl: frame.url,
      status: 'completed',
      progress: 100,
    });
    if (offsetIdx === 0) {
      pushToast(`已将 ${frame.timeSec.toFixed(1)}s 关键帧添加到画布，可直接连线到 H3 做首尾帧/参考图`, 'success');
    }
  };

  const handleAddAllFrames = () => {
    frames.forEach((f, i) => handleAddFrameToCanvas(f, i));
    pushToast(`已将全部 ${frames.length} 张关键帧锚点批量铺入画布`, 'success');
    closeVideoToolsModal();
  };

  const handleTrim = async () => {
    if (!selectedUrl) return pushToast('请先选择一个源视频', 'error');
    if (endSec <= startSec) return pushToast('结束时间必须大于开始时间', 'error');
    setBusy(true);
    try {
      const res = await api.trimVideo(selectedUrl, startSec, endSec);
      const center = getSpawnCenter();
      const dur = res.meta?.duration || endSec - startSec;
      addNode('video', center.x, center.y, {
        title: `截取片段 (${startSec.toFixed(1)}s-${endSec.toFixed(1)}s)`,
        mediaUrl: res.asset.url,
        resolution: res.meta ? `${res.meta.width}×${res.meta.height}` : undefined,
        duration: dur,
        clipDuration: Math.max(1, Math.round(dur)),
        status: 'completed',
        progress: 100,
      });
      await refreshAssets();
      pushToast(`片段精确截取完成 (${dur.toFixed(1)}s)，已添加到画布与资产库`, 'success');
      closeVideoToolsModal();
    } catch (err: any) {
      pushToast(`片段截取失败: ${err?.message || err}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCrop = async () => {
    if (!selectedUrl) return pushToast('请先选择一个源视频', 'error');
    setBusy(true);
    try {
      const res = await api.cropVideo(selectedUrl, aspect, `裁切_${aspect}_${cropMode}`, cropMode);
      const center = getSpawnCenter();
      addNode('video', center.x, center.y, {
        title: `裁切视频 · ${aspect}`,
        mediaUrl: res.asset.url,
        resolution: res.meta ? `${res.meta.width}×${res.meta.height}` : undefined,
        duration: res.meta?.duration,
        aspect,
        status: 'completed',
        progress: 100,
      });
      await refreshAssets();
      pushToast(`已完成 ${aspect} 画面裁切 (${res.meta?.width}×${res.meta?.height})，已添加到画布与资产库`, 'success');
      closeVideoToolsModal();
    } catch (err: any) {
      pushToast(`画面裁切失败: ${err?.message || err}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeVideoToolsModal();
      }}
    >
      <div
        className="w-[780px] max-w-[95vw] max-h-[88vh] rounded-2xl border border-white/[0.12] bg-[#141418] shadow-[0_30px_90px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center text-indigo-300">
              <Film className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-zinc-100">本地 FFmpeg 视频精修工具箱</div>
              <div className="text-[11px] text-zinc-400">零显存本地处理 · 逐帧拉片抽锚点 / 精确截取 / 9:16 抖音竖屏无损重构</div>
            </div>
          </div>
          <button
            onClick={closeVideoToolsModal}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex items-center gap-2 border-b border-white/[0.08] pb-3">
          {[
            { id: 'keyframes' as ToolTab, label: '逐帧拉片抽锚点', icon: Sparkles },
            { id: 'trim' as ToolTab, label: '片段精确截取', icon: Scissors },
            { id: 'crop' as ToolTab, label: '画面裁切 (9:16/16:9)', icon: Crop },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3.5 h-8 rounded-lg text-[12px] font-medium flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-white text-zinc-950 shadow-sm'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Source Selector + Preview */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <label className="text-[11px] font-medium text-zinc-400 block">选择源视频（支持画布节点或本地资产库）</label>
              <select
                value={selectedUrl}
                onChange={(e) => {setSelectedUrl(e.target.value);setFrames([]);setStartSec(0)}}
                className="w-full h-9 rounded-xl bg-black/40 border border-white/[0.12] px-3 text-[12px] text-zinc-100 focus:outline-none focus:border-sky-400/50"
              >
                <option value="">{videoCandidates.length ? "请选择源视频" : "当前画布和资产库暂无视频"}</option>
                {videoCandidates.map((c) => (
                  <option key={c.url} value={c.url}>
                    {c.label}
                  </option>
                ))}
              </select>
              {tab === 'keyframes' && (
                <div className="pt-2 space-y-2">
                  <label className="text-[11px] text-zinc-400 flex items-center justify-between">
                    <span>等距抽取帧数</span>
                    <span className="text-zinc-200 font-mono">{frameCount} 帧</span>
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[4, 6, 8, 12].map((n) => (
                      <button
                        key={n}
                        onClick={() => setFrameCount(n)}
                        className={`h-8 rounded-lg text-[12px] font-medium border transition ${
                          frameCount === n
                            ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                            : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        {n} 帧
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={handleExtractKeyframes}
                    disabled={busy || !selectedUrl}
                    className="w-full mt-2 h-9 rounded-xl bg-white text-zinc-950 font-semibold text-[12px] hover:bg-zinc-200 disabled:opacity-40 flex items-center justify-center gap-1.5 transition"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    开始逐帧拉片提取
                  </button>
                </div>
              )}

              {tab === 'trim' && (
                <div className="pt-2 space-y-3">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1">开始时间 (秒)</label>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={0}
                          max={videoDuration}
                          step={0.1}
                          value={startSec}
                          onChange={(e) => setStartSec(Math.max(0, Number(e.target.value)))}
                          className="w-full h-8 rounded-lg bg-black/40 border border-white/[0.12] px-2.5 text-[12px] text-zinc-100"
                        />
                        <button
                          onClick={() => videoRef.current && setStartSec(Number(videoRef.current.currentTime.toFixed(1)))}
                          title="读取当前播放位置"
                          className="px-2 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[10px] text-zinc-200 shrink-0"
                        >
                          当前
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1">结束时间 (秒)</label>
                      <div className="flex gap-1">
                        <input
                          type="number"
                          min={0.5}
                          max={Math.max(1, videoDuration)}
                          step={0.1}
                          value={endSec}
                          onChange={(e) => setEndSec(Math.max(0.5, Number(e.target.value)))}
                          className="w-full h-8 rounded-lg bg-black/40 border border-white/[0.12] px-2.5 text-[12px] text-zinc-100"
                        />
                        <button
                          onClick={() => videoRef.current && setEndSec(Number(videoRef.current.currentTime.toFixed(1)))}
                          title="读取当前播放位置"
                          className="px-2 h-8 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-[10px] text-zinc-200 shrink-0"
                        >
                          当前
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-400" />
                    总时长 {videoDuration.toFixed(1)}s · 截取后时长 <span className="text-zinc-100 font-medium">{Math.max(0, endSec - startSec).toFixed(1)}s</span>
                  </div>
                  <button
                    onClick={handleTrim}
                    disabled={busy || !selectedUrl}
                    className="w-full h-9 rounded-xl bg-white text-zinc-950 font-semibold text-[12px] hover:bg-zinc-200 disabled:opacity-40 flex items-center justify-center gap-1.5 transition"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
                    截取片段并添加到画布
                  </button>
                </div>
              )}

              {tab === 'crop' && (
                <div className="pt-2 space-y-2.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    {ASPECT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        onClick={() => setAspect(opt.id)}
                        className={`p-2 rounded-xl border text-left transition ${
                          aspect === opt.id
                            ? 'bg-sky-500/[0.18] border-sky-400/50 text-sky-100'
                            : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
                        }`}
                      >
                        <div className="text-[12px] font-semibold flex items-center justify-between">
                          {opt.label}
                          {aspect === opt.id && <Check className="w-3.5 h-3.5 text-sky-300" />}
                        </div>
                        <div className="text-[10px] text-zinc-400 mt-0.5 line-clamp-1">{opt.desc}</div>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-zinc-400 mr-1">主体构图位置:</span>
                    {(['left', 'center', 'right'] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setCropMode(m)}
                        className={`px-2.5 h-7 rounded-lg border transition ${
                          cropMode === m
                            ? 'bg-white/15 border-white/30 text-white'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {m === 'center' ? '居中' : m === 'left' ? '偏左/偏上' : '偏右/偏下'}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={handleCrop}
                    disabled={busy || !selectedUrl}
                    className="w-full h-9 rounded-xl bg-white text-zinc-950 font-semibold text-[12px] hover:bg-zinc-200 disabled:opacity-40 flex items-center justify-center gap-1.5 transition"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Crop className="w-3.5 h-3.5" />}
                    执行 {aspect} 画面裁切并入画布
                  </button>
                </div>
              )}
            </div>

            {/* Video Preview */}
            <div className="rounded-xl overflow-hidden bg-black/60 border border-white/10 aspect-video flex items-center justify-center">
              {selectedUrl ? (
                <video
                  ref={videoRef}
                  src={selectedUrl}
                  controls
                  className="w-full h-full object-contain"
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration || 5;
                    setVideoDuration(dur);
                    setStartSec(0);
                    setEndSec(Number(Math.min(dur, Math.max(1, dur)).toFixed(1)));
                  }}
                />
              ) : (
                <div className="text-[12px] text-zinc-500">请先在画布生成或上传视频</div>
              )}
            </div>
          </div>

          {/* Keyframe Filmstrip Results */}
          {tab === 'keyframes' && frames.length > 0 && (
            <div className="pt-3 border-t border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-[12px] font-medium text-zinc-200">
                  已提取 {frames.length} 张拉片锚点（点击任意帧直接添加为画布图片节点）
                </div>
                <button
                  onClick={handleAddAllFrames}
                  className="px-3 h-7 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-[11px] font-medium flex items-center gap-1 transition"
                >
                  <Plus className="w-3 h-3" />
                  全部铺入画布
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {frames.map((frame) => (
                  <div
                    key={frame.url}
                    className="group relative rounded-xl overflow-hidden border border-white/10 bg-black/50 hover:border-sky-400/50 transition cursor-pointer"
                    onClick={() => handleAddFrameToCanvas(frame)}
                  >
                    <img src={frame.url} alt={`frame-${frame.index}`} className="w-full aspect-video object-cover" />
                    <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-mono text-zinc-200">
                      #{frame.index + 1} · {frame.timeSec.toFixed(1)}s
                    </div>
                    <div className="absolute inset-0 bg-sky-500/15 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                      <span className="px-2.5 py-1 rounded-full bg-black/80 text-white text-[11px] font-medium flex items-center gap-1">
                        <Plus className="w-3 h-3" />
                        加入画布
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
