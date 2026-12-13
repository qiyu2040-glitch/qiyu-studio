import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Download,
  MoveHorizontal,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';

/**
 * Dual-Mode Cinema Curtain Compare Modal:
 * Supports BOTH Upscaled Images AND Synchronized Dual-Video Before/After Comparison
 * (unified Play/Pause, timeline scrubber, 24fps frame-stepping, 0.5x/1x speed, 2x zoom inspect).
 */
export const CompareModal: React.FC = () => {
  const compareModal = useStudioStore((s) => s.compareModal);
  const closeCompareModal = useStudioStore((s) => s.closeCompareModal);

  const [splitPct, setSplitPct] = useState(50);
  const [zoomed, setZoomed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [slowMo, setSlowMo] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const draggingRef = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const beforeVidRef = useRef<HTMLVideoElement | null>(null);
  const afterVidRef = useRef<HTMLVideoElement | null>(null);

  const isVideo =
    compareModal?.mediaType === 'video' ||
    Boolean(compareModal?.afterUrl && /\.(mp4|webm|mov)(\?|$)/i.test(compareModal.afterUrl));

  useEffect(() => {
    if (compareModal) {
      setSplitPct(50);
      setZoomed(false);
      setPlaying(false);
      setSlowMo(false);
      setCurTime(0);
      setDuration(0);
    }
  }, [compareModal]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!compareModal) return;
      if (e.key === 'Escape') closeCompareModal();
      if (isVideo && e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!compareModal) return null;

  const updateFromClientX = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(2, Math.min(98, pct)));
  };

  const syncSeek = (t: number) => {
    const clamped = Math.max(0, Math.min(duration || 10, t));
    setCurTime(clamped);
    if (afterVidRef.current) afterVidRef.current.currentTime = clamped;
    if (beforeVidRef.current) beforeVidRef.current.currentTime = clamped;
  };

  const togglePlay = () => {
    const a = afterVidRef.current;
    const b = beforeVidRef.current;
    if (!a || !b) return;
    if (a.paused) {
      b.currentTime = a.currentTime;
      a.playbackRate = slowMo ? 0.5 : 1.0;
      b.playbackRate = slowMo ? 0.5 : 1.0;
      a.play().catch(() => {});
      b.play().catch(() => {});
      setPlaying(true);
    } else {
      a.pause();
      b.pause();
      setPlaying(false);
    }
  };

  const stepFrame = (dir: -1 | 1) => {
    const a = afterVidRef.current;
    const b = beforeVidRef.current;
    if (a) a.pause();
    if (b) b.pause();
    setPlaying(false);
    syncSeek(curTime + dir * (1 / 24));
  };

  const toggleSlowMo = () => {
    const next = !slowMo;
    setSlowMo(next);
    if (afterVidRef.current) afterVidRef.current.playbackRate = next ? 0.5 : 1.0;
    if (beforeVidRef.current) beforeVidRef.current.playbackRate = next ? 0.5 : 1.0;
  };

  return (
    <div
      className="fixed inset-0 z-[98] bg-black/[0.84] backdrop-blur-md flex items-center justify-center p-5"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeCompareModal();
      }}
    >
      <div
        className="w-[1000px] max-w-[95vw] rounded-2xl border border-white/[0.14] bg-[#141418] shadow-[0_32px_100px_rgba(0,0,0,0.9)] overflow-hidden flex flex-col"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[14px] font-semibold text-zinc-100">
              {compareModal.title || (isVideo ? '视频超分同步卷帘对比' : '图片超分前后对比')}
            </div>
            <div className="text-[11px] text-zinc-400">
              {isVideo
                ? '双视频帧级同步播放 · 左右拖动中轴卷帘对比原片与 Kandinsky VSR 2.0 / SeedVR2 超分画质'
                : '左右拖动中轴卷帘，实时对比原图与 SeedVR2 / Kandinsky SR 2.0 精修细节'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {[25, 50, 75].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSplitPct(p)}
                className="px-2.5 h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-zinc-200 transition"
              >
                {p}%
              </button>
            ))}
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              title="2x 局部细节放大检视"
              className={`px-2.5 h-7 rounded-lg border text-[11px] flex items-center gap-1 transition ${
                zoomed
                  ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                  : 'bg-white/[0.06] border-white/10 text-zinc-200 hover:bg-white/[0.12]'
              }`}
            >
              {zoomed ? <ZoomOut className="w-3 h-3" /> : <ZoomIn className="w-3 h-3" />}
              {zoomed ? '1x 还原' : '2x 检视'}
            </button>
            <a
              href={compareModal.afterUrl}
              download
              className="px-3 h-7 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-sky-200 text-[11px] font-medium flex items-center gap-1 transition"
            >
              <Download className="w-3 h-3" />
              下载高清{isVideo ? '成片' : '图'}
            </a>
            <button
              type="button"
              onClick={closeCompareModal}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/10 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Curtain Stage */}
        <div
          ref={containerRef}
          className="relative w-full aspect-video max-h-[68vh] bg-black select-none cursor-ew-resize overflow-hidden"
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateFromClientX(e.clientX);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
        >
          {isVideo ? (
            <>
              <video
                ref={afterVidRef}
                src={compareModal.afterUrl}
                loop
                playsInline
                onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                onTimeUpdate={(e) => {
                  const t = e.currentTarget.currentTime;
                  setCurTime(t);
                  if (beforeVidRef.current && Math.abs(beforeVidRef.current.currentTime - t) > 0.08) {
                    beforeVidRef.current.currentTime = t;
                  }
                }}
                className={`absolute inset-0 w-full h-full object-contain pointer-events-none transition-transform duration-200 ${
                  zoomed ? 'scale-150' : 'scale-100'
                }`}
              />
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <video
                  ref={beforeVidRef}
                  src={compareModal.beforeUrl}
                  loop
                  muted
                  playsInline
                  className={`w-full h-full object-contain transition-transform duration-200 ${
                    zoomed ? 'scale-150' : 'scale-100'
                  }`}
                />
              </div>
            </>
          ) : (
            <>
              <img
                src={compareModal.afterUrl}
                alt="After Upscale"
                draggable={false}
                className={`absolute inset-0 w-full h-full object-contain pointer-events-none transition-transform duration-200 ${
                  zoomed ? 'scale-150' : 'scale-100'
                }`}
              />
              <div
                className="absolute inset-0 overflow-hidden pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              >
                <img
                  src={compareModal.beforeUrl}
                  alt="Original Before"
                  draggable={false}
                  className={`w-full h-full object-contain transition-transform duration-200 ${
                    zoomed ? 'scale-150' : 'scale-100'
                  }`}
                />
              </div>
            </>
          )}

          {/* Badges */}
          <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-[11px] font-medium text-zinc-200 pointer-events-none">
            原{isVideo ? '片' : '图'} Before
          </div>
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-sky-500/80 border border-sky-300/40 text-[11px] font-medium text-white pointer-events-none">
            超分精修 After
          </div>

          {/* Divider Line + Handle */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_16px_rgba(56,189,248,0.9)] pointer-events-none"
            style={{ left: `${splitPct}%` }}
          >
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-9 h-9 rounded-full bg-white text-zinc-950 shadow-xl flex items-center justify-center">
              <MoveHorizontal className="w-4 h-4" />
            </div>
          </div>
        </div>

        {/* Synchronized Video Frame-Stepping & Scrub Bar */}
        {isVideo && (
          <div className="px-5 py-3 border-t border-white/10 bg-[#111216] flex items-center gap-3 text-[11.5px]">
            <button
              type="button"
              onClick={togglePlay}
              className="h-8 w-8 rounded-full bg-white text-zinc-950 flex items-center justify-center hover:bg-zinc-200 shrink-0"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 translate-x-[0.5px]" />}
            </button>
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              title="上一帧 (-1f)"
              className="px-2 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 flex items-center gap-1"
            >
              <SkipBack className="w-3 h-3" /> -1帧
            </button>
            <button
              type="button"
              onClick={() => stepFrame(1)}
              title="下一帧 (+1f)"
              className="px-2 h-7 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 flex items-center gap-1"
            >
              +1帧 <SkipForward className="w-3 h-3" />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0.1, duration || 1)}
              step={0.02}
              value={Math.min(curTime, duration || 1)}
              onChange={(e) => syncSeek(Number(e.target.value))}
              className="flex-1 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-zinc-300 tabular-nums shrink-0">
              {curTime.toFixed(2)}s / {duration.toFixed(2)}s
            </span>
            <button
              type="button"
              onClick={toggleSlowMo}
              className={`px-2.5 h-7 rounded-lg border text-[11px] shrink-0 ${
                slowMo ? 'bg-amber-500/20 border-amber-400/50 text-amber-200' : 'bg-white/[0.06] border-white/10 text-zinc-300'
              }`}
            >
              {slowMo ? '0.5x 慢放' : '1.0x 原速'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
