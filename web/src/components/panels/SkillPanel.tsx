import React, { useRef, useState } from 'react';
import {
  X,
  Upload,
  Save,
  Sparkles,
  ScrollText,
  RefreshCw,
  FolderOpen,
  Trash2,
  Check,
  Sliders,
} from 'lucide-react';
import type { CanvasNode, PromptSkillItem } from '../../types/canvas';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

const SAMPLE_SKILL_TEMPLATE = `---
name: 我的专属电影质感 Skill
description: 自定义画面风格、构图光影、镜头语言与可选 LoRA/CFG 参数
targets: t2i, edit, t2v, i2v, flf2v, ref2va
prompt_prefix: Masterpiece cinematic photography, dramatic lighting,
prompt_suffix: ultra-detailed textures, natural motion, film color grading, zero artifacts
negative_prompt: blurry, plastic skin, watermark, text, deformed anatomy
---
# 我的 Skill 创作规范

- 请保持角色面部与服饰细节绝对一致，避免闪烁与畸变。
- 光影注重层次对比与空气透视，运镜平稳自然。
`;

export const SkillPanel: React.FC<Props> = ({ node, onClose }) => {
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const skillsDir = useStudioStore((s) => s.skillsDir);
  const updateNode = useStudioStore((s) => s.updateNode);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const pushToast = useStudioStore((s) => s.pushToast);

  const sd = node.skillData || {
    name: node.title,
    rawContent: SAMPLE_SKILL_TEMPLATE,
    strength: 1.0,
    enabled: true,
    useLlmRewrite: true,
  };

  const [nameDraft, setNameDraft] = useState(sd.name || node.title);
  const [filenameDraft, setFilenameDraft] = useState(sd.filename || `${(sd.name || 'my_skill').replace(/\s+/g, '_')}.md`);
  const [contentDraft, setContentDraft] = useState(sd.rawContent || SAMPLE_SKILL_TEMPLATE);
  const [strength, setStrength] = useState(sd.strength ?? 1.0);
  const [useLlmRewrite, setUseLlmRewrite] = useState(sd.useLlmRewrite !== false);
  const [saving, setSaving] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);

  const applySkillItem = (sk: PromptSkillItem) => {
    setNameDraft(sk.name);
    setFilenameDraft(sk.filename);
    setContentDraft(sk.raw);
    updateNode(node.id, {
      title: `Skill · ${sk.name.slice(0, 14)}`,
      skillData: {
        skillId: sk.id,
        filename: sk.filename,
        name: sk.name,
        description: sk.description,
        promptPrefix: sk.promptPrefix,
        promptSuffix: sk.promptSuffix,
        negativePrompt: sk.negativePrompt,
        lora: sk.lora,
        loraStrength: sk.loraStrength,
        cfg: sk.cfg,
        steps: sk.steps,
        rawContent: sk.raw,
        strength,
        enabled: true,
        useLlmRewrite,
      },
    });
    pushToast(`已加载 Skill「${sk.name}」`, 'success');
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const { skill } = await api.uploadPromptSkill(f);
      await refreshPromptSkills();
      applySkillItem(skill);
      pushToast(`已上传并热加载 Skill「${skill.name}」到 skills/ 目录`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
    e.target.value = '';
  };

  const handleSaveToDisk = async () => {
    setSaving(true);
    try {
      const { skill } = await api.savePromptSkill({
        filename: filenameDraft.trim() || `${nameDraft.trim() || 'custom_skill'}.md`,
        name: nameDraft.trim() || '自定义 Skill',
        content: contentDraft,
      });
      await refreshPromptSkills();
      applySkillItem(skill);
      pushToast(`已保存并热加载到 skills/${skill.filename}`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApplyNodeOnly = () => {
    updateNode(node.id, {
      title: `Skill · ${(nameDraft.trim() || '自定义技能').slice(0, 14)}`,
      skillData: {
        ...sd,
        name: nameDraft.trim() || '自定义 Skill',
        filename: filenameDraft.trim(),
        rawContent: contentDraft,
        strength,
        enabled: true,
        useLlmRewrite,
      },
    });
    pushToast('已更新当前 Skill 节点规则并作用于下游连线节点', 'success');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-5 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".md,.txt,.json,text/markdown,text/plain,application/json"
        className="hidden"
        onChange={handleUploadFile}
      />

      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[82vh] w-full max-w-[1040px] flex-col overflow-hidden rounded-[22px] border border-white/[0.11] bg-[#161618] shadow-[0_32px_90px_rgba(0,0,0,0.85)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <ScrollText className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
                <span>Skill 技能节点工作区</span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  支持 .md / SKILL.md / .txt / .json 热加载
                </span>
              </div>
              <div className="text-[11px] text-zinc-400">
                连线至文生图 / 图生图 / 文生视频 / 图生视频节点，在提交 ComfyUI 前自动注入提示词规则、LoRA 与采样参数
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-[12px] font-medium text-emerald-200 hover:bg-emerald-500/25"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" /> 上传本地 Skill 文件
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body Split */}
        <div className="flex min-h-0 flex-1">
          {/* Left Library Column: skills/ folder */}
          <div className="flex w-[280px] shrink-0 flex-col border-r border-white/[0.07] bg-[#131315]">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2.5">
              <span className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-200">
                <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
                本地 skills/ 库 ({promptSkills.length})
              </span>
              <button
                type="button"
                onClick={async () => {
                  await refreshPromptSkills();
                  pushToast('已热重载本地 skills/ 文件夹', 'success');
                }}
                title="热重载 skills/ 文件夹"
                className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>

            {skillsDir && (
              <div className="border-b border-white/[0.05] px-3.5 py-1.5 text-[10px] text-zinc-500 break-all select-text">
                热加载目录：{skillsDir}
              </div>
            )}

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {promptSkills.map((sk) => {
                const active = sd.skillId === sk.id || filenameDraft === sk.filename;
                return (
                  <div
                    key={sk.id}
                    onClick={() => applySkillItem(sk)}
                    className={`group cursor-pointer rounded-xl border p-2.5 transition-all ${
                      active
                        ? 'border-emerald-400/55 bg-emerald-500/[0.12]'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15] hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium text-zinc-100">{sk.name}</div>
                        <div className="mt-0.5 truncate text-[10px] text-zinc-500">{sk.filename}</div>
                      </div>
                      <button
                        type="button"
                        title="删除 Skill 文件"
                        onClick={async (e) => {
                          e.stopPropagation();
                          await api.deletePromptSkill(sk.id);
                          await refreshPromptSkills();
                          pushToast(`已删除 ${sk.filename}`, 'info');
                        }}
                        className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="mt-1 line-clamp-2 text-[10.5px] text-zinc-400">{sk.description}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {sk.lora && (
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9.5px] text-sky-300">LoRA</span>
                      )}
                      {sk.promptPrefix && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] text-emerald-300">提示词注入</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Markdown / Parameter Editor */}
          <div className="flex min-w-0 flex-1 flex-col p-4">
            <div className="mb-3 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Skill 名称</label>
                <input
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-black/35 px-3 py-1.5 text-[12.5px] text-white outline-none focus:border-emerald-400/60 select-text"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">本地文件名（自动热加载保存）</label>
                <input
                  value={filenameDraft}
                  onChange={(e) => setFilenameDraft(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.09] bg-black/35 px-3 py-1.5 text-[12.5px] text-zinc-200 outline-none focus:border-emerald-400/60 select-text"
                />
              </div>
            </div>

            {/* Injection Settings Bar */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2 text-[12px]">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1 text-zinc-300">
                  <Sliders className="h-3.5 w-3.5 text-emerald-400" />
                  注入强度：{strength.toFixed(1)}x
                </span>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.1}
                  value={strength}
                  onChange={(e) => setStrength(Number(e.target.value))}
                  className="w-28 accent-emerald-400"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-zinc-200">
                <input
                  type="checkbox"
                  checked={useLlmRewrite}
                  onChange={(e) => setUseLlmRewrite(e.target.checked)}
                  className="accent-emerald-400"
                />
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                <span>已配大模型 API / Ollama 时自动按 Skill 智能改写提示词</span>
              </label>
            </div>

            <div className="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
              <span>Skill 内容（支持 YAML frontmatter：`prompt_prefix` / `prompt_suffix` / `negative_prompt` / `lora` / `lora_strength` / `cfg` / `steps` + Markdown 规则正文）</span>
            </div>

            <textarea
              value={contentDraft}
              onChange={(e) => setContentDraft(e.target.value)}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none rounded-2xl border border-white/[0.09] bg-black/45 p-3.5 font-mono text-[12px] leading-relaxed text-zinc-100 outline-none focus:border-emerald-400/50 select-text"
            />

            <div className="mt-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 text-[11px] text-zinc-500">
                提示：直接将任意 `.md` / `SKILL.md` / `.json` 文件拖入上方文件夹或点击「上传本地 Skill 文件」即可立即使用
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveToDisk}
                  className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/[0.12] bg-white/[0.06] px-3.5 py-2 text-[12px] text-zinc-100 hover:bg-white/[0.12]"
                >
                  <Save className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{saving ? '保存中…' : '保存到 skills/ 文件夹'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleApplyNodeOnly}
                  className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-emerald-400 px-4 py-2 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-300"
                >
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>应用到当前节点</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
