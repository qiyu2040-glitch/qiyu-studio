import React, { useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  Spline,
  Grid,
  LayoutGrid,
  ChevronDown,
  Maximize2,
  Group,
  Map as MapIcon,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';

interface Props {
  onFitView: () => void;
}

export const BottomToolbar: React.FC<Props> = ({ onFitView }) => {
  const toolMode = useStudioStore((s) => s.toolMode);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const toggleSnapGrid = useStudioStore((s) => s.toggleSnapGrid);
  const autoLayout = useStudioStore((s) => s.autoLayout);
  const groupSelected = useStudioStore((s) => s.groupSelected);
  const zoom = useStudioStore((s) => s.zoom);
  const setZoom = useStudioStore((s) => s.setZoom);
  const agentOpen = useStudioStore((s) => s.agentOpen);
  const agentRunning = useStudioStore((s) => s.agentRunning);
  const setAgentOpen = useStudioStore((s) => s.setAgentOpen);
  const activeSidebarTab = useStudioStore((s) => s.activeSidebarTab);
  const sidebarExpanded = useStudioStore((s) => s.sidebarExpanded);
  const editorDockOpen = useStudioStore((s) => s.editorDockOpen);
  const minimapOpen = useStudioStore((s) => s.minimapOpen);
  const toggleMinimap = useStudioStore((s) => s.toggleMinimap);

  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (zoomWrapRef.current && !zoomWrapRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomMenuOpen(false);
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [zoomMenuOpen]);

  const zoomPresets = [0.25, 0.38, 0.5, 0.75, 1.0, 1.25, 1.5];
  const isWideDrawer = activeSidebarTab === 'assets' && sidebarExpanded;

  return (
    <>
      {/* Bottom-left minimal LibTV floating toolbar (smoothly clears left drawer & bottom editor dock) */}
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`fixed z-30 flex items-center gap-1 rounded-[14px] libtv-glass px-1.5 py-1.5 text-[12px] text-zinc-300 transition-all duration-200 ${
          activeSidebarTab
            ? editorDockOpen
              ? isWideDrawer
                ? 'bottom-[178px] left-[736px]'
                : 'bottom-[178px] left-[390px]'
              : isWideDrawer
                ? 'bottom-5 left-[736px]'
                : 'bottom-5 left-[390px]'
            : 'bottom-5 left-[74px]'
        }`}
      >
        <button title="创作台 · 全局搜索 Ctrl + K" className="rounded-lg px-2 py-2 text-xs text-zinc-300 hover:bg-white/10" onClick={()=>window.dispatchEvent(new CustomEvent('desk',{detail:'搜索'}))}>创作台 <span className="text-zinc-500">⌕</span></button>
        <button
          type="button"
          onClick={() => setToolMode('select')}
          title="选择工具 (V)"
          className={`flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
            toolMode === 'select' ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
          }`}
        >
          <MousePointer2 className="h-4 w-4 stroke-[1.7]" />
        </button>

        <button
          type="button"
          onClick={() => setToolMode(toolMode === 'connect' ? 'select' : 'connect')}
          title="连线模式 (C)"
          className={`flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
            toolMode === 'connect' ? 'bg-sky-500/25 text-sky-300' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
          }`}
        >
          <Spline className="h-4 w-4 stroke-[1.7]" />
        </button>

        <div className="mx-0.5 h-4 w-px bg-white/[0.09]" />

        <button
          type="button"
          onClick={toggleSnapGrid}
          title={snapToGrid ? '网格吸附：已开启' : '网格吸附：已关闭'}
          className={`flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
            snapToGrid ? 'bg-white/[0.1] text-zinc-100' : 'text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200'
          }`}
        >
          <Grid className="h-4 w-4 stroke-[1.7]" />
        </button>

        <button
          type="button"
          onClick={autoLayout}
          title="自动排版"
          className="flex h-8 w-8 items-center justify-center rounded-[10px] text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100"
        >
          <LayoutGrid className="h-4 w-4 stroke-[1.7]" />
        </button>

        <button
          type="button"
          onClick={() => groupSelected(true)}
          title="节点打组 (Ctrl+G)"
          className="flex h-8 w-8 items-center justify-center rounded-[10px] text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100"
        >
          <Group className="h-4 w-4 stroke-[1.7]" />
        </button>

        <button
          type="button"
          onClick={toggleMinimap}
          title="画布导航小地图 (M)"
          className={`flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
            minimapOpen ? 'bg-sky-500/[0.22] text-sky-300' : 'text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100'
          }`}
        >
          <MapIcon className="h-4 w-4 stroke-[1.7]" />
        </button>

        <div className="mx-0.5 h-4 w-px bg-white/[0.09]" />

        {/* Zoom Percentage Dropdown */}
        <div className="relative" ref={zoomWrapRef}>
          <button
            type="button"
            onClick={() => setZoomMenuOpen((v) => !v)}
            className="flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-[12px] font-medium tabular-nums text-zinc-200 transition-colors hover:bg-white/[0.08]"
          >
            <span>{Math.round(zoom * 100)}%</span>
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          </button>

          {zoomMenuOpen && (
            <div className="absolute bottom-[calc(100%+10px)] left-0 w-[124px] rounded-[14px] libtv-glass p-1.5">
              <button
                type="button"
                onClick={() => { onFitView(); setZoomMenuOpen(false); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-sky-300 hover:bg-white/[0.08]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>适应画布</span>
              </button>
              <div className="my-1 border-t border-white/[0.07]" />
              {zoomPresets.map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => { setZoom(z); setZoomMenuOpen(false); }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] tabular-nums transition-colors ${
                    Math.abs(zoom - z) < 0.02 ? 'bg-white/[0.12] text-white' : 'text-zinc-300 hover:bg-white/[0.07]'
                  }`}
                >
                  <span>{Math.round(z * 100)}%</span>
                  {z === 0.38 && <span className="text-[10px] text-zinc-500">全景</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom-right LibTV 创作Agent dark capsule button */}
      <button
        type="button"
        data-agent-toggle="true"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setAgentOpen(!agentOpen)}
        className={`fixed bottom-5 right-5 z-30 flex items-center gap-2.5 rounded-full border px-4 py-2.5 text-[13px] font-medium transition-all duration-200 ${
          agentOpen
            ? 'border-sky-400/50 bg-[#1D242E]/95 text-white shadow-[0_14px_40px_rgba(14,165,233,0.28)]'
            : agentRunning
              ? 'border-emerald-400/45 bg-[#192329]/95 text-white shadow-[0_14px_40px_rgba(16,185,129,0.25)]'
              : 'border-white/[0.11] bg-[#1E1E20]/95 text-zinc-100 shadow-[0_14px_38px_rgba(0,0,0,0.58)] hover:border-white/[0.2] hover:bg-[#242427]'
        }`}
      >
        <span className={`agent-orb h-5 w-5 ${agentRunning ? 'animate-pulse' : ''}`} />
        <span>创作Agent</span>
        {agentRunning && (
          <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-ping" />
            推演中
          </span>
        )}
      </button>
    </>
  );
};
