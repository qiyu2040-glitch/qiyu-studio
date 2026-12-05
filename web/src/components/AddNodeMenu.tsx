import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Type,
  FileText,
  Image as ImageIcon,
  Film,
  Clapperboard,
  Scissors,
  AudioLines,
  Upload,
  History,
  X,
  ScrollText,
  Sliders,
} from 'lucide-react';
import type { NodeKind } from '../types/canvas';
import { NewBadge } from './NewBadge';

interface Props {
  x: number;
  y: number;
  onSelectNode: (kind: NodeKind) => void;
  onUploadFile: () => void;
  onOpenHistory: () => void;
  onClose: () => void;
}

export const AddNodeMenu: React.FC<Props> = ({ x, y, onSelectNode, onUploadFile, onOpenHistory, onClose }) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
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

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const items = useMemo(
    () => [
      { id: 'text' as NodeKind, label: '文本', icon: Type, keywords: 'text wenben 提示词' },
      { id: 'script' as NodeKind, label: '脚本生成器', icon: FileText, badge: 'NEW' as const, keywords: 'script jiaoben 分镜 剧本' },
      { id: 'image' as NodeKind, label: '图片', icon: ImageIcon, keywords: 'image tupian 角色 锚点' },
      { id: 'video' as NodeKind, label: '视频', icon: Film, keywords: 'video shipin minimax h3' },
      { id: 'director' as NodeKind, label: '导演台', icon: Clapperboard, badge: 'NEW' as const, keywords: 'director daoyantai 3d 机位' },
      { id: 'editor' as NodeKind, label: '剪辑器', icon: Scissors, keywords: 'editor jianjiqi 时间线 导出' },
      { id: 'audio' as NodeKind, label: '音频', icon: AudioLines, keywords: 'audio yinpin 32khz 立体声 配音' },
      { id: 'skill' as NodeKind, label: 'Skill 技能', icon: ScrollText, badge: 'NEW' as const, keywords: 'skill 技能 提示词 lora 规则 增强' },
      { id: 'lora' as NodeKind, label: 'LoRA 权重', icon: Sliders, badge: 'NEW' as const, keywords: 'lora 权重 模型 风格 观澜 pika safetensors' },
    ],
    []
  );

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter((it) => it.label.toLowerCase().includes(q) || it.keywords.includes(q))
    : items;

  // Clamp position inside viewport cleanly
  const clampedX = Math.min(x, window.innerWidth - 250);
  const clampedY = Math.min(y, window.innerHeight - 430);

  return (
    <div
      ref={menuRef}
      style={{ left: Math.max(12, clampedX), top: Math.max(12, clampedY) }}
      className="fixed z-50 w-[214px] rounded-[16px] libtv-glass py-2.5 text-[13px] text-zinc-200 animate-in fade-in duration-100 notranslate"
      translate="no"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Header: 添加节点 + Magnifying glass */}
      <div className="mb-1.5 flex items-center justify-between px-3.5 py-1">
        {searchOpen ? (
          <div className="flex w-full items-center gap-1.5 rounded-lg bg-white/[0.06] px-2 py-1">
            <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索节点..."
              className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
            />
            <button
              type="button"
              onClick={() => { setQuery(''); setSearchOpen(false); }}
              className="text-zinc-500 hover:text-zinc-300"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <>
            <span className="text-[12px] font-medium tracking-wide text-zinc-400">添加节点</span>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="搜索节点"
              className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100"
            >
              <Search className="h-3.5 w-3.5 stroke-[1.75]" />
            </button>
          </>
        )}
      </div>

      {/* Node List */}
      <div className="px-1.5 space-y-0.5">
        {filtered.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => { onSelectNode(item.id); onClose(); }}
              className="flex w-full items-center justify-between rounded-[10px] px-2.5 py-2 text-left text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 stroke-[1.6] text-zinc-400" />
                <span>{item.label}</span>
              </span>
              {item.badge === 'NEW' && <NewBadge />}
            </button>
          );
        })}

        {filtered.length === 0 && (
          <div className="px-3 py-4 text-center text-[12px] text-zinc-500">无匹配节点</div>
        )}
      </div>

      {/* Divider + 添加资源 */}
      <div className="my-2 border-t border-white/[0.07]" />
      <div className="px-3.5 pb-1 text-[11px] font-medium tracking-wide text-zinc-500">添加资源</div>
      <div className="px-1.5 space-y-0.5">
        <button
          type="button"
          onClick={() => { onUploadFile(); onClose(); }}
          className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <Upload className="h-4 w-4 stroke-[1.6] text-zinc-400" />
          <span>上传</span>
        </button>
        <button
          type="button"
          onClick={() => { onOpenHistory(); onClose(); }}
          className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-zinc-200 transition-colors hover:bg-white/[0.08] hover:text-white"
        >
          <History className="h-4 w-4 stroke-[1.6] text-zinc-400" />
          <span>从生成历史选择</span>
        </button>
      </div>
    </div>
  );
};
