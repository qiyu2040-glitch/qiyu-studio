import React, { useEffect, useRef, useState } from 'react';
import {
  Type,
  Image as ImageIcon,
  Film,
  AudioLines,
  Link2,
  FileText,
  Clapperboard,
  Scissors,
  ChevronRight,
  ScrollText,
  Sliders,
} from 'lucide-react';
import type { CanvasNode, NodeKind } from '../types/canvas';
import { CONTEXT_MENU_ITEMS, getAllowedContextTypes } from '../data/presets';
import { NewBadge } from './NewBadge';

interface Props {
  x: number;
  y: number;
  anchorNode: CanvasNode;
  direction: 'upstream' | 'downstream';
  existingNodes: CanvasNode[];
  onCreateAndConnect: (kind: NodeKind) => void;
  onConnectExisting: (existingNodeId: string) => void;
  onClose: () => void;
}

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  text: Type,
  image: ImageIcon,
  video: Film,
  audio: AudioLines,
  skill: ScrollText,
  lora: Sliders,
  reference: Link2,
  script: FileText,
  director: Clapperboard,
  editor: Scissors,
};

export const AddContextMenu: React.FC<Props> = ({
  x,
  y,
  anchorNode,
  direction,
  existingNodes,
  onCreateAndConnect,
  onConnectExisting,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [showRefSub, setShowRefSub] = useState(false);
  const refCloseTimer = useRef<number | null>(null);

  const openRefSub = () => {
    if (refCloseTimer.current) {
      window.clearTimeout(refCloseTimer.current);
      refCloseTimer.current = null;
    }
    setShowRefSub(true);
  };
  const scheduleCloseRefSub = () => {
    if (refCloseTimer.current) window.clearTimeout(refCloseTimer.current);
    refCloseTimer.current = window.setTimeout(() => setShowRefSub(false), 180);
  };

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const allowed = getAllowedContextTypes(anchorNode.kind, direction);
  const compatibleExisting = existingNodes.filter(
    (n) => n.id !== anchorNode.id && allowed.has(n.kind)
  );

  const clampedX = Math.max(12, Math.min(x, window.innerWidth - 240));
  const clampedY = Math.max(12, Math.min(y, window.innerHeight - 380));
  const flyoutLeft = clampedX + 232 + 210 > window.innerWidth;

  return (
    <div
      ref={ref}
      style={{ left: clampedX, top: clampedY }}
      className="fixed z-50 w-[228px] rounded-[16px] libtv-glass py-2.5 text-[13px] text-zinc-200 notranslate"
      translate="no"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="mb-1.5 flex items-center justify-between px-3.5 py-0.5">
        <span className="text-[12px] font-medium text-zinc-400">
          {direction === 'upstream' ? '添加上下文' : '连接到下游节点'}
        </span>
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
          {anchorNode.title.slice(0, 8)}
        </span>
      </div>

      <div className="px-1.5 space-y-0.5">
        {CONTEXT_MENU_ITEMS.map((item) => {
          const enabled = allowed.has(item.id);
          const Icon = ICONS[item.id] || Link2;

          if (item.id === 'reference') {
            return (
              <div
                key={item.id}
                className="relative"
                onMouseEnter={() => enabled && openRefSub()}
                onMouseLeave={scheduleCloseRefSub}
              >
                <button
                  type="button"
                  disabled={!enabled}
                  onClick={() => enabled && setShowRefSub((v) => !v)}
                  className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left transition-colors ${
                    enabled
                      ? showRefSub
                        ? 'bg-white/[0.08] text-white'
                        : 'text-zinc-200 hover:bg-white/[0.08] hover:text-white'
                      : 'cursor-not-allowed text-zinc-600 opacity-45'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 stroke-[1.6]" />
                    <span>{item.label}</span>
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
                </button>

                {/* Seamless zero-gap hover-bridge wrapper so sliding sideways NEVER drops the submenu */}
                {enabled && showRefSub && (
                  <div
                    onMouseEnter={openRefSub}
                    onMouseLeave={scheduleCloseRefSub}
                    className={`absolute top-0 z-50 ${flyoutLeft ? 'right-full pr-2' : 'left-full pl-2'}`}
                  >
                    <div className="max-h-[240px] w-[204px] overflow-y-auto rounded-[14px] libtv-glass p-1.5">
                      <div className="px-2 py-1 text-[11px] text-zinc-500">选择画布已有节点</div>
                      {compatibleExisting.length === 0 ? (
                        <div className="px-2 py-3 text-center text-[11.5px] text-zinc-500">
                          画布暂无可兼容引用节点
                        </div>
                      ) : (
                        compatibleExisting.map((en) => (
                          <button
                            key={en.id}
                            type="button"
                            onClick={() => { onConnectExisting(en.id); onClose(); }}
                            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[12px] text-zinc-200 hover:bg-white/[0.08]"
                          >
                            <span className="truncate">{en.title}</span>
                            <span className="ml-1 shrink-0 text-[10px] text-sky-400">引用</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              disabled={!enabled}
              onClick={() => {
                if (!enabled) return;
                onCreateAndConnect(item.id as NodeKind);
                onClose();
              }}
              title={enabled ? item.description : '当前节点类型不兼容此连接'}
              className={`flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left transition-colors ${
                enabled
                  ? 'text-zinc-200 hover:bg-white/[0.08] hover:text-white cursor-pointer'
                  : 'cursor-not-allowed text-zinc-500/80 opacity-60'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 stroke-[1.6]" />
                <span>{item.label}</span>
              </span>
              {!enabled ? (
                <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-500">不兼容</span>
              ) : item.badge === 'NEW' ? (
                <NewBadge />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
};
