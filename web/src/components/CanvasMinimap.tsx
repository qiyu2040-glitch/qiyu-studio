import React, { useMemo, useRef } from 'react';
import { Map as MapIcon, X } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';

const KIND_COLOR: Record<string, string> = {
  video: '#38bdf8',
  image: '#34d399',
  skill: '#4ade80',
  script: '#818cf8',
  script_legacy: '#818cf8',
  director: '#fbbf24',
  editor: '#fb7185',
  audio: '#a78bfa',
  text: '#94a3b8',
};

export const CanvasMinimap: React.FC = () => {
  const minimapOpen = useStudioStore((s) => s.minimapOpen);
  const toggleMinimap = useStudioStore((s) => s.toggleMinimap);
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);
  const setViewport = useStudioStore((s) => s.setViewport);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingRef = useRef(false);

  const W = 216;
  const H = 132;

  const bounds = useMemo(() => {
    const viewLeft = -panX / zoom;
    const viewTop = -panY / zoom;
    const viewRight = (window.innerWidth - panX) / zoom;
    const viewBottom = (window.innerHeight - panY) / zoom;

    let minX = viewLeft;
    let minY = viewTop;
    let maxX = viewRight;
    let maxY = viewBottom;

    for (const n of nodes) {
      minX = Math.min(minX, n.x - 80);
      minY = Math.min(minY, n.y - 80);
      maxX = Math.max(maxX, n.x + n.width + 80);
      maxY = Math.max(maxY, n.y + n.height + 80);
    }

    const spanW = Math.max(600, maxX - minX);
    const spanH = Math.max(400, maxY - minY);
    const scale = Math.min((W - 16) / spanW, (H - 16) / spanH);
    const offsetX = (W - spanW * scale) / 2 - minX * scale;
    const offsetY = (H - spanH * scale) / 2 - minY * scale;

    return { scale, offsetX, offsetY, viewLeft, viewTop, viewRight, viewBottom };
  }, [nodes, panX, panY, zoom]);

  if (!minimapOpen || nodes.length === 0) return null;

  const jumpToClient = (clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const worldX = (mx - bounds.offsetX) / bounds.scale;
    const worldY = (my - bounds.offsetY) / bounds.scale;
    setViewport(window.innerWidth / 2 - worldX * zoom, window.innerHeight / 2 - worldY * zoom, zoom);
  };

  const vx = bounds.viewLeft * bounds.scale + bounds.offsetX;
  const vy = bounds.viewTop * bounds.scale + bounds.offsetY;
  const vw = (bounds.viewRight - bounds.viewLeft) * bounds.scale;
  const vh = (bounds.viewBottom - bounds.viewTop) * bounds.scale;

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="fixed bottom-[76px] right-5 z-[34] overflow-hidden rounded-2xl border border-white/12 bg-[#141418]/92 shadow-[0_18px_48px_rgba(0,0,0,0.68)] backdrop-blur-xl"
    >
      <div className="flex items-center justify-between border-b border-white/[0.07] px-2.5 py-1.5 text-[10.5px] text-zinc-400">
        <span className="flex items-center gap-1.5 text-zinc-200">
          <MapIcon className="h-3 w-3 text-sky-400" />
          画布小地图 ({nodes.length})
        </span>
        <button
          type="button"
          onClick={toggleMinimap}
          title="关闭小地图 (M)"
          className="rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <svg
        ref={svgRef}
        width={W}
        height={H}
        className="block cursor-crosshair bg-[#0d0e11]"
        onPointerDown={(e) => {
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          jumpToClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current) return;
          jumpToClient(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      >
        {edges.map((e) => {
          const s = nodes.find((n) => n.id === e.sourceId);
          const t = nodes.find((n) => n.id === e.targetId);
          if (!s || !t) return null;
          return (
            <line
              key={e.id}
              x1={(s.x + s.width) * bounds.scale + bounds.offsetX}
              y1={(s.y + s.height / 2) * bounds.scale + bounds.offsetY}
              x2={t.x * bounds.scale + bounds.offsetX}
              y2={(t.y + t.height / 2) * bounds.scale + bounds.offsetY}
              stroke="rgba(56,189,248,0.38)"
              strokeWidth={1}
            />
          );
        })}

        {nodes.map((n) => {
          const isSel = selectedNodeIds.includes(n.id);
          return (
            <rect
              key={n.id}
              x={n.x * bounds.scale + bounds.offsetX}
              y={n.y * bounds.scale + bounds.offsetY}
              width={Math.max(4, n.width * bounds.scale)}
              height={Math.max(3, n.height * bounds.scale)}
              rx={1.5}
              fill={KIND_COLOR[n.kind] || '#94a3b8'}
              fillOpacity={isSel ? 1 : 0.72}
              stroke={isSel ? '#ffffff' : 'none'}
              strokeWidth={isSel ? 1 : 0}
            />
          );
        })}

        <rect
          x={vx}
          y={vy}
          width={Math.max(8, vw)}
          height={Math.max(8, vh)}
          fill="rgba(56,189,248,0.08)"
          stroke="rgba(186,230,253,0.75)"
          strokeWidth={1.2}
          rx={2}
        />
      </svg>
    </div>
  );
};
