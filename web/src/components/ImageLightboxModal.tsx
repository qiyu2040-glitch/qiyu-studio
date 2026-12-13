import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Download } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';

export const ImageLightboxModal: React.FC = () => {
  const modal = useStudioStore((s) => s.imagePreviewModal);
  const close = useStudioStore((s) => s.closeImagePreviewModal);

  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    if (!modal) return;
    setScale(1);
    setOffset({ x: 0, y: 0 });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === '+' || e.key === '=') setScale((s) => Math.min(5, Number((s * 1.2).toFixed(2))));
      else if (e.key === '-') setScale((s) => Math.max(0.25, Number((s / 1.2).toFixed(2))));
      else if (e.key === '0') {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, close]);

  if (!modal) return null;

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setScale((prev) => {
      const next = Math.max(0.25, Math.min(5, Number((prev * factor).toFixed(3))));
      if (next <= 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const handleMouseDownImg = (e: React.MouseEvent) => {
    if (e.button !== 0 || scale <= 1) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
    dragStartRef.current = { sx: e.clientX, sy: e.clientY, ox: offset.x, oy: offset.y };

    const onMove = (ev: MouseEvent) => {
      const st = dragStartRef.current;
      if (!st) return;
      setOffset({ x: st.ox + (ev.clientX - st.sx), y: st.oy + (ev.clientY - st.sy) });
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleDoubleClickZoom = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (scale > 1.05) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
    } else {
      setScale(2.2);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[96] flex flex-col bg-black/90 backdrop-blur-md select-none"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onWheel={handleWheel}
    >
      {/* Top Floating Bar */}
      <div
        className="flex items-center justify-between border-b border-white/[0.08] bg-[#141416]/85 px-5 py-3 backdrop-blur-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-[13.5px] font-medium text-white">{modal.title}</span>
          {modal.resolution && (
            <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-300">
              {modal.resolution}
            </span>
          )}
          <span className="hidden text-[11px] text-zinc-500 sm:inline">滚轮缩放 · 双击切换 2.2x · 放大后拖拽平移</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.25, Number((s / 1.25).toFixed(2))))}
            title="缩小 (-)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="w-12 text-center font-mono text-[11.5px] tabular-nums text-zinc-200">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(5, Number((s * 1.25).toFixed(2))))}
            title="放大 (+)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.12]"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setScale(1);
              setOffset({ x: 0, y: 0 });
            }}
            title="复位适应屏幕 (0)"
            className="flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>复位</span>
          </button>
          <a
            href={modal.url}
            download
            className="flex h-8 items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 text-[11.5px] text-sky-200 hover:bg-sky-500/25"
          >
            <Download className="h-3.5 w-3.5" />
            <span>下载原图</span>
          </a>
          <button
            type="button"
            onClick={close}
            title="关闭 (Esc)"
            className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.1] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Zoomable Image Viewport */}
      <div
        className="relative flex flex-1 items-center justify-center overflow-hidden p-6"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <img
          src={modal.url}
          alt={modal.title}
          draggable={false}
          onMouseDown={handleMouseDownImg}
          onDoubleClick={toggleDoubleClickZoom}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: dragging ? 'none' : 'transform 120ms ease-out',
          }}
          className={`max-h-[86vh] max-w-[92vw] rounded-xl object-contain shadow-[0_24px_80px_rgba(0,0,0,0.85)] ${
            scale > 1 ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
          }`}
        />
      </div>
    </div>
  );
};
