import {BatchSettings} from './BatchSettings';
import React, { useEffect, useState } from 'react';
import {
  LayoutGrid,
  ChevronDown,
  FolderPlus,
  Copy,
  Group,
  Download,
  MessageSquarePlus,
  ScrollText,
  Clapperboard,
  Plus,
  AlignStartVertical,
  AlignStartHorizontal,
  AlignCenterVertical,
  Columns,
  Grid2x2,
  Ungroup,
  Pencil,
  Check,
  X,
  Play,
} from 'lucide-react';
import type { CanvasNode } from '../types/canvas';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import { downloadJSON } from '../services/downloads';

interface Props {
  selectedNodes: CanvasNode[];
  panX: number;
  panY: number;
  zoom: number;
  onAddDownstreamFromSelection: (worldX: number, worldY: number, anchorNode: CanvasNode) => void;
}

/**
 * Exact LibTV Multi-Selection Dashed Bounding Box + Floating Action Pill Bar
 * Matches user reference: 排列下拉 | 保存到资产 | 创建副本 | 打组 v | 下载 | 添加到Chat | 创建为Skill | [去剪辑]
 */
export const MultiSelectToolbar: React.FC<Props> = ({
  selectedNodes,
  panX,
  panY,
  zoom,
  onAddDownstreamFromSelection,
}) => {
  const alignSelected = useStudioStore((s) => s.alignSelected);
  const duplicateNodes = useStudioStore((s) => s.duplicateNodes);
  const groupSelected = useStudioStore((s) => s.groupSelected);
  const ungroupSelected = useStudioStore((s) => s.ungroupSelected);
  const attachNodesToAgent = useStudioStore((s) => s.attachNodesToAgent);
  const sendSelectedToEditor = useStudioStore((s) => s.sendSelectedToEditor);
  const runSelectedChain = useStudioStore((s) => s.runSelectedChain);
  const saveSelectionAsSkill = useStudioStore((s) => s.saveSelectionAsSkill);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);
  const edges = useStudioStore((s) => s.edges);
  const activeSidebarTab = useStudioStore((s) => s.activeSidebarTab);

  const [openDrop, setOpenDrop] = useState<null | 'align' | 'group' | 'skill'>(null);
  const [skillName, setSkillName] = useState('');

  useEffect(() => {
    if (!openDrop) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(`[data-ms-drop="${openDrop}"]`)) {
        setOpenDrop(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDrop(null);
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [openDrop]);

  const groups = useStudioStore(s => s.groups);
  if (selectedNodes.length < 2) return null;

  const ids = selectedNodes.map((n) => n.id);
  const wholeGroup = groups.find(g => g.nodeIds.length === ids.length && ids.every(id => g.nodeIds.includes(id)));
  const minX = Math.min(...selectedNodes.map((n) => n.x)) - 22;
  const minY = Math.min(...selectedNodes.map((n) => n.y)) - (wholeGroup ? 38 : 24);
  const maxX = Math.max(...selectedNodes.map((n) => n.x + n.width)) + 22;
  const maxY = Math.max(...selectedNodes.map((n) => n.y + n.height + 28)) + 16;

  const boxLeft = panX + minX * zoom;
  const boxTop = panY + minY * zoom;
  const boxW = (maxX - minX) * zoom;
  const boxH = (maxY - minY) * zoom;

  const minSafeLeft = activeSidebarTab ? 392 : 74;
  const estimatedBarW = Math.min(835, window.innerWidth - minSafeLeft - 16);
  const idealBarLeft = boxLeft + boxW / 2 - estimatedBarW / 2;
  const barLeft = Math.max(minSafeLeft, Math.min(idealBarLeft, window.innerWidth - estimatedBarW - 16));
  const barTop = Math.max(58, Math.min(boxTop - 56, window.innerHeight - 104));

  const hasGrouped = selectedNodes.some((n) => Boolean(n.groupId));
  const chainableCount = selectedNodes.filter((n) => n.kind === 'video' || n.kind === 'image').length;
  const rightmostNode = [...selectedNodes].sort((a, b) => b.x + b.width - (a.x + a.width))[0];

  const handleSaveToAssets = async () => {
    const withMedia = selectedNodes.filter((n) => n.mediaUrl || n.audioData?.url || n.directorData?.snapshotUrl);
    if (withMedia.length === 0) {
      pushToast('选中节点暂无已生成的图片/视频/音频，请先生成后再保存到资产库', 'info');
      return;
    }
    let count = 0;
    for (const n of withMedia) {
      const url = n.mediaUrl || n.audioData?.url || n.directorData?.snapshotUrl;
      if (!url) continue;
      const type = n.kind === 'video' ? 'video' : n.kind === 'audio' ? 'audio' : 'image';
      await api
        .bookmarkAsset({
          name: n.title,
          type,
          url,
          resolution: n.resolution,
          duration: n.duration,
          prompt: n.prompt,
        })
        .catch(() => {});
      count += 1;
    }
    await refreshAssets();
    pushToast(`已将 ${count} 个节点素材保存到「资产库 → 我保存的」`, 'success');
  };

  const handleDownloadSelected = () => {
    const withMedia = selectedNodes.filter((n) => n.mediaUrl || n.audioData?.url);
    if (withMedia.length > 0) {
      withMedia.forEach((n) => {
        const url = n.mediaUrl || n.audioData?.url;
        if (!url) return;
        const a = document.createElement('a');
        a.href = url;
        a.download = `${n.title.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      });
      return;
    }
    // Otherwise export selected subgraph JSON
    const idSet = new Set(ids);
    const bundle = {
      exportedAt: new Date().toISOString(),
      nodes: selectedNodes,
      edges: edges.filter((e) => idSet.has(e.sourceId) && idSet.has(e.targetId)),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    downloadJSON(`libtv_subgraph_${selectedNodes.length}nodes.json`, blob);
  };

  const handleCreateSkill = async () => {
    const finalName = skillName.trim() || `多镜头 Skill (${selectedNodes.length}节点)`;
    await saveSelectionAsSkill(finalName, ids);
    setSkillName('');
    setOpenDrop(null);
  };

  return (
    <>
      {/* Dashed Selection Bounding Frame (Screen Space overlay synced to World) */}
      <div
        style={{ left: boxLeft, top: boxTop, width: boxW, height: boxH }}
        className="pointer-events-none fixed z-20 rounded-[18px] border border-dashed border-white/30 bg-white/[0.02]"
      >
        {/* External Right `+` Port on selection frame */}
        <button
          type="button"
          title="从选区向右扩展下游节点"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onAddDownstreamFromSelection(maxX + 80, (minY + maxY) / 2 - 90, rightmostNode);
          }}
          className="pointer-events-auto absolute -right-11 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-[#1D1D20] text-zinc-200 shadow-lg transition-all hover:scale-110 hover:border-sky-400/70 hover:text-white"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* LibTV Multi-Selection Floating Action Pill Bar */}
      <div
        data-multi-tools
        style={{ left: barLeft, top: barTop, maxWidth: `calc(100vw - ${minSafeLeft + 16}px)` }}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        className="fixed z-[38] flex flex-wrap items-center gap-1 rounded-[22px] border border-white/[0.11] bg-[#1C1C1E]/95 px-2 py-1.5 text-[12px] text-zinc-200 shadow-[0_18px_48px_rgba(0,0,0,0.68)] backdrop-blur-2xl"
      >
        {/* 1. Align / Arrange Dropdown (:::) */}
        <div className="relative" data-ms-drop="align">
          <button
            type="button"
            onClick={() => setOpenDrop(openDrop === 'align' ? null : 'align')}
            title="对齐与自动排列选中节点"
            className="flex h-8 items-center gap-1 rounded-full px-2.5 text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <ChevronDown className="h-3 w-3 text-zinc-500" />
          </button>
          {openDrop === 'align' && (
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[164px] rounded-[14px] libtv-glass p-1.5 text-[12px]">
              {[
                { k: 'left' as const, label: '左对齐', Icon: AlignStartVertical },
                { k: 'top' as const, label: '顶部对齐', Icon: AlignStartHorizontal },
                { k: 'centerX' as const, label: '水平居中', Icon: AlignCenterVertical },
                { k: 'row' as const, label: '横向整齐排列', Icon: Columns },
                { k: 'grid' as const, label: '网格整齐排列', Icon: Grid2x2 },
              ].map(({ k, label, Icon }) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => { alignSelected(k); setOpenDrop(null); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.08]"
                >
                  <Icon className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-white/[0.09]" />

        {/* 2. 保存到资产 */}
        <button
          type="button"
          onClick={handleSaveToAssets}
          className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <FolderPlus className="h-3.5 w-3.5 text-zinc-400" />
          <span>保存到资产</span>
        </button>

        {/* 3. 创建副本 */}
        <button
          type="button"
          onClick={() => duplicateNodes(ids)}
          className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <Copy className="h-3.5 w-3.5 text-zinc-400" />
          <span>创建副本</span>
        </button>

        {/* 4. 打组 v (with sky-blue dot) */}
        <div className="relative" data-ms-drop="group">
          <button
            type="button"
            onClick={() => setOpenDrop(openDrop === 'group' ? null : 'group')}
            className="relative flex h-8 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <Group className="h-3.5 w-3.5 text-zinc-400" />
            <span>打组</span>
            <ChevronDown className="h-3 w-3 text-zinc-500" />
            <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-sky-400" />
          </button>
          {openDrop === 'group' && (
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[156px] rounded-[14px] libtv-glass p-1.5 text-[12px]">
              <button
                type="button"
                onClick={() => { groupSelected(true); setOpenDrop(null); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.08]"
              >
                {wholeGroup ? <Pencil className="h-3.5 w-3.5 text-sky-400" /> : <Group className="h-3.5 w-3.5 text-sky-400" />}
                <span>{wholeGroup ? '重命名组' : '打组 (Ctrl+G)'}</span>
              </button>
              <button
                type="button"
                disabled={!hasGrouped}
                onClick={() => { ungroupSelected(); setOpenDrop(null); }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
              >
                <Ungroup className="h-3.5 w-3.5 text-zinc-400" />
                <span>取消打组</span>
              </button>
            </div>
          )}
        </div>

        {/* 5. 下载 / 导出 */}
        <button
          type="button"
          onClick={handleDownloadSelected}
          title="下载选中素材或导出子图 JSON"
          className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <Download className="h-3.5 w-3.5" />
        </button>

        <div className="h-4 w-px bg-white/[0.09]" />

        {/* 6. 添加到Chat */}
        <button
          type="button"
          data-keep-agent="true"
          onClick={() => attachNodesToAgent(ids)}
          className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
        >
          <MessageSquarePlus className="h-3.5 w-3.5 text-zinc-400" />
          <span>添加到Chat</span>
        </button>

        {/* 7. 创建为Skill */}
        <div className="relative" data-ms-drop="skill">
          <button
            type="button"
            onClick={() => setOpenDrop(openDrop === 'skill' ? null : 'skill')}
            className="flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-zinc-200 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <ScrollText className="h-3.5 w-3.5 text-zinc-400" />
            <span>创建为Skill</span>
          </button>
          {openDrop === 'skill' && (
            <div className="absolute right-0 top-[calc(100%+10px)] z-50 w-[264px] rounded-[16px] libtv-glass p-3 text-[12px]">
              <div className="mb-1.5 font-medium text-zinc-100">保存选区为可复用 Skill</div>
              <div className="mb-2 text-[11px] text-zinc-400">
                将当前 {selectedNodes.length} 个节点与连线保存，随时在「素材广场 → 我的Skill」一键生成。
              </div>
              <input
                autoFocus
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateSkill()}
                placeholder={`如：H3 双镜头接续模板 (${selectedNodes.length}节点)`}
                className="w-full rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-sky-400/60 select-text"
              />
              <div className="mt-2.5 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setOpenDrop(null)}
                  className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.12]"
                >
                  <X className="h-3 w-3" /> 取消
                </button>
                <button
                  type="button"
                  onClick={handleCreateSkill}
                  className="flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 text-[11px] font-medium text-zinc-950 hover:bg-sky-400"
                >
                  <Check className="h-3 w-3" /> 保存 Skill
                </button>
              </div>
            </div>
          )}
        </div>

        <BatchSettings nodes={selectedNodes}/>
        {/* 8. Cyan Primary Pill: 一键拓扑串行渲染 */}
        {chainableCount >= 2 && (
          <button
            type="button"
            onClick={() => runSelectedChain(ids)}
            title="按连线拓扑顺序逐段渲染，上段视频尾帧自动接续下段首帧"
            className="ml-1 flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 px-3.5 text-[12px] font-semibold text-zinc-950 shadow transition-opacity hover:opacity-95"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            <span>串行渲染 ({chainableCount})</span>
          </button>
        )}

        {/* 9. White Primary Pill: 去剪辑 */}
        <button
          type="button"
          onClick={() => sendSelectedToEditor(ids, false)}
          className="ml-1 flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-100 px-3.5 text-[12px] font-semibold text-zinc-950 shadow transition-colors hover:bg-white"
        >
          <Clapperboard className="h-3.5 w-3.5" />
          <span>去剪辑</span>
        </button>
      </div>
    </>
  );
};
