import React, { useState } from 'react';
import { ArrowUp, FileText, Image as ImageIcon, Film, AudioLines, Loader2 } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import { guideToStoryboard } from './StoryGuide';
import type { ScriptShot } from '../types/canvas';

interface Props {
  onQuickCreate: (kind: 'script' | 'image' | 'video' | 'audio') => void;
}

export const EmptyCanvasGuide: React.FC<Props> = ({ onQuickCreate }) => {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const addNode = useStudioStore((s) => s.addNode);
  const pushToast = useStudioStore((s) => s.pushToast);
  const editorDockOpen = useStudioStore((s) => s.editorDockOpen);

  const cards = [
    {
      kind: 'script' as const,
      title: '写剧本与分镜',
      sub: '把故事拆成镜头',
      icon: FileText,
      accent: 'group-hover:text-sky-400',
    },
    {
      kind: 'image' as const,
      title: '生成图片',
      sub: '写描述或上传参考图',
      icon: ImageIcon,
      accent: 'group-hover:text-emerald-400',
    },
    {
      kind: 'video' as const,
      title: '生成视频',
      sub: '用文字或图片做视频',
      icon: Film,
      accent: 'group-hover:text-cyan-400',
    },
    {
      kind: 'audio' as const,
      title: '生成音频',
      sub: '配音、提取或剪音频',
      icon: AudioLines,
      accent: 'group-hover:text-violet-400',
    },
  ];

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const res = await api.agentChat(text, { nodeCount: 0 });
      const firstAction = res.actions?.[0];
      if (firstAction?.type === 'spawn_pipeline') {
        const bd = firstAction.payload.breakdown as { shots: ScriptShot[]; bible?: import('../types/canvas').ScriptBible | null };
        const sid = spawnStoryboardPipeline(text, bd.shots || [], undefined, bd.bible || null);
        if (sid) requestAnimationFrame(() => guideToStoryboard(sid));
      } else if (firstAction?.type === 'spawn_node') {
        const nodeType = (firstAction.payload.nodeType as 'video' | 'image' | 'audio') || 'video';
        addNode(nodeType, 260, 180, { prompt: String(firstAction.payload.prompt || text) });
        pushToast('创作Agent 已在画布创建节点并填入提示词', 'success');
      } else {
        addNode('video', 260, 180, { prompt: text });
      }
      setPrompt('');
    } catch (err) {
      pushToast((err as Error).message || 'Agent 执行失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-10 flex flex-col items-center justify-center overflow-y-auto pl-16 pr-4 pt-16 sm:px-6 ${
        editorDockOpen ? 'pb-44' : 'pb-16'
      }`}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div className="pointer-events-auto flex w-full max-w-[740px] flex-col items-center">
        {/* Whisper-clean centered hint */}
        <div className="mb-6 flex items-center gap-2.5 text-[14px] sm:text-[15px] font-normal tracking-wide text-zinc-400">
          <span className="text-zinc-200 font-medium">选择一种创作方式</span>
          <span className="h-3.5 w-px bg-white/15" />
          <span>也可双击空白处添加节点</span>
        </div>

        {/* 4 Responsive Rounded Dark Shortcut Cards */}
        <div className="mb-7 grid w-full grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4 sm:gap-3.5">
          {cards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.kind}
                type="button"
                onClick={() => onQuickCreate(card.kind)}
                className="group flex flex-col items-start justify-between rounded-2xl border border-white/[0.07] bg-[#1B1B1D]/90 px-4 py-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16] hover:bg-[#222225] hover:shadow-[0_14px_34px_rgba(0,0,0,0.45)]"
              >
                <div className="mb-5 flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.06] bg-white/[0.03] text-zinc-300 transition-colors group-hover:border-white/[0.12] group-hover:bg-white/[0.06]">
                  <Icon className={`h-[18px] w-[18px] stroke-[1.6] transition-colors ${card.accent}`} />
                </div>
                <div>
                  <div className="text-[13.5px] font-medium text-zinc-100">{card.title}</div>
                  <div className="mt-1 text-[11.5px] text-zinc-400">{card.sub}</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Centered Rounded Pill Creation Input */}
        <form
          onSubmit={handleSubmit}
          className="flex w-full max-w-[640px] items-center gap-3 rounded-full border border-white/[0.1] bg-[#1C1C1E]/95 py-2.5 pl-4 pr-2.5 shadow-[0_18px_48px_rgba(0,0,0,0.58)] backdrop-blur-xl transition-all focus-within:border-sky-400/45 focus-within:shadow-[0_18px_48px_rgba(0,0,0,0.62),0_0_0_1px_rgba(56,189,248,0.2)]"
        >
          <div className="agent-orb h-7 w-7 shrink-0" />
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="告诉我你的创作诉求，我来帮你做"
            className="w-full bg-transparent text-[13.5px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
          />
          <button
            type="submit"
            disabled={!prompt.trim() || busy}
            title="发送给创作Agent"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 transition-all hover:bg-white disabled:bg-white/10 disabled:text-zinc-500"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4 stroke-[2.2]" />}
          </button>
        </form>
      </div>
    </div>
  );
};
