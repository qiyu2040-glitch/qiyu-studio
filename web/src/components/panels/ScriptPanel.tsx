import React, { useRef, useState } from 'react';
import { X, Sparkles, Wand2, Plus, Trash2, Loader2, Film, Users, FileUp, FileSpreadsheet, FileText, Download } from 'lucide-react';
import type { CanvasNode, ScriptShot, VideoGenMode } from '../../types/canvas';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { NewBadge } from '../NewBadge';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

/**
 * UI-Decoupled Script Panel (`脚本 NEW` & `脚本（旧版） Beta`)
 * Reads/writes strictly via `node.scriptData` / `node.text` so skin upgrades require zero data migration.
 */
export const ScriptPanel: React.FC<Props> = ({ node, onClose }) => {
  const updateNode = useStudioStore((s) => s.updateNode);
  const characters = useStudioStore((s) => s.characters);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const pushToast = useStudioStore((s) => s.pushToast);

  const isLegacy = node.kind === 'script_legacy';
  const scriptData = node.scriptData || { story: '', targetDurationSec: 60, shotCount: 6, shots: [] };

  const [story, setStory] = useState(scriptData.story || '');
  const [targetSec, setTargetSec] = useState(scriptData.targetDurationSec || 60);
  const [shotCount, setShotCount] = useState(scriptData.shotCount || 6);
  const [shots, setShots] = useState<ScriptShot[]>(scriptData.shots || []);
  const [breaking, setBreaking] = useState(false);
  const [importingDoc, setImportingDoc] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<null | 'xlsx' | 'docx' | 'pdf'>(null);
  const [importedBadge, setImportedBadge] = useState<string>('');
  const [dragOverDoc, setDragOverDoc] = useState(false);
  const docFileInputRef = useRef<HTMLInputElement>(null);

  const handleImportDocFile = async (file: File) => {
    setImportingDoc(true);
    try {
      const res = await api.importScriptDoc(file);
      if (res.mode === 'storyboard_table' && res.shots.length > 0) {
        const parsedShots = res.shots as unknown as ScriptShot[];
        const totalDur = res.totalDurationSec || parsedShots.reduce((a, b) => a + Number(b.duration || 5), 0);
        setStory(res.story);
        setTargetSec(totalDur);
        setShotCount(parsedShots.length);
        syncData(parsedShots, res.story, totalDur, parsedShots.length);
        setImportedBadge(`${res.filename} · 直接导入 ${parsedShots.length} 镜头`);
      } else {
        const nextCount = res.recommendedShotCount || shotCount;
        const nextDur = res.recommendedDurationSec || targetSec;
        setStory(res.story);
        setShotCount(nextCount);
        setTargetSec(nextDur);
        syncData(shots, res.story, nextDur, nextCount);
        setImportedBadge(`${res.filename} · 已提取全文 (${res.pageCount}页)`);
      }
      pushToast(res.summary, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setImportingDoc(false);
    }
  };

  const handleExportDoc = async (fmt: 'xlsx' | 'docx' | 'pdf') => {
    if (!shots.length && !story.trim()) {
      pushToast('请先输入剧本或生成分镜后再导出', 'info');
      return;
    }
    setExportingFmt(fmt);
    try {
      await api.exportScriptDoc(fmt, {
        title: node.title || 'Qiyu_Studio_分镜表',
        story,
        shots: shots as unknown as Array<Record<string, unknown>>,
      });
      pushToast(`已导出 ${fmt.toUpperCase()} 分镜文档`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExportingFmt(null);
    }
  };

  const syncData = (nextShots: ScriptShot[], nextStory = story, nextTarget = targetSec, nextCount = shotCount) => {
    setShots(nextShots);
    updateNode(node.id, {
      scriptData: { story: nextStory, targetDurationSec: nextTarget, shotCount: nextCount, shots: nextShots },
    });
  };

  const handleBreakdown = async () => {
    setBreaking(true);
    try {
      const res = await api.breakdownScript({
        story: story || '雨夜霓虹的赛博都市，信使林夏携带胶片记忆核心穿过高架与旧巷，在黎明前将真相交到档案修复师陈默手中。',
        targetDurationSec: targetSec,
        shotCount,
      });
      const parsed = (res.shots || []) as unknown as ScriptShot[];
      syncData(parsed, story || res.title, res.totalDurationSec, parsed.length);
      pushToast(`已拆解 ${parsed.length} 个分镜（总时长 ${res.totalDurationSec}s · ${res.provider}）`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBreaking(false);
    }
  };

  const updateShot = (idx: number, patch: Partial<ScriptShot>) => {
    const next = shots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    syncData(next);
  };

  const addManualShot = () => {
    const num = shots.length + 1;
    const item: ScriptShot = {
      id: `shot-${Date.now()}`,
      shotNumber: num,
      arc: '推进镜头',
      scale: '中景 Medium',
      camera: '缓慢推镜 Slow Push-In',
      duration: 5,
      character: characters[0]?.name || '主角',
      recommendedMode: num === 1 ? 'ref2va' : 'flf2v',
      visual: `镜头 ${num} 画面描述...`,
      dialogueAudio: '环境氛围音与自然对白',
      h3Prompt: 'Cinematic medium tracking shot, natural lighting, native 32kHz stereo ambience.',
    };
    syncData([...shots, item]);
  };

  const handleSpawnCanvas = () => {
    if (!shots.length) {
      pushToast('请先点击「自动拆解分镜」生成镜头表', 'info');
      return;
    }
    spawnStoryboardPipeline(story, shots, node.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/72 p-6 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className={`relative flex h-[84vh] w-full max-w-[1120px] flex-col rounded-[20px] libtv-glass overflow-hidden ${
          dragOverDoc ? 'ring-2 ring-sky-400/70' : ''
        }`}
        onMouseDown={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOverDoc(true);
          }
        }}
        onDragLeave={() => setDragOverDoc(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverDoc(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleImportDocFile(f);
        }}
      >
        <input
          ref={docFileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,.docx,.pdf,.txt,.md"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportDocFile(f);
            e.target.value = '';
          }}
        />
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="text-[14px] font-medium text-white">{node.title}</span>
            {isLegacy ? (
              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-white/10 text-zinc-400">旧版 Beta</span>
            ) : (
              <NewBadge />
            )}
            <span className="text-[11.5px] text-zinc-400">支持导入 Excel / Word / PDF 分镜剧本 · 自动绑定角色库与 H3 节点</span>
            {importedBadge && (
              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-200">
                {importedBadge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!isLegacy && (
              <button
                type="button"
                disabled={importingDoc}
                onClick={() => docFileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11.5px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                title="支持导入 .xlsx / .xls / .csv 分镜表直接解析，以及 .docx Word / .pdf 剧本提取（也支持直接拖入窗口）"
              >
                {importingDoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                <span>{importingDoc ? '解析文档中…' : '导入 Excel / Word / PDF'}</span>
              </button>
            )}
            <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {isLegacy ? (
          <div className="flex flex-1 flex-col gap-3 p-5">
            <div className="flex items-center justify-between text-[12px] text-zinc-400">
              <span>自由文本剧本模式（旧版兼容）— 可直接作为上游文本输入给图片/视频节点</span>
              <button
                type="button"
                onClick={() => updateNode(node.id, { kind: 'script', scriptData: { story: node.text || '', targetDurationSec: 60, shotCount: 6, shots: [] } })}
                className="rounded-lg bg-sky-500/20 px-3 py-1 text-sky-300 hover:bg-sky-500/30"
              >
                升级为「脚本 NEW」结构化分镜
              </button>
            </div>
            <textarea
              value={node.text || ''}
              onChange={(e) => updateNode(node.id, { text: e.target.value })}
              placeholder="在此自由撰写剧本、对白与场次说明..."
              className="flex-1 resize-none rounded-2xl border border-white/[0.08] bg-[#161618] p-4 text-[13.5px] leading-relaxed text-zinc-100 outline-none select-text"
            />
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden p-5 gap-4">
            {/* Story Input + Controls */}
            <div className="grid grid-cols-12 gap-3.5 rounded-2xl border border-white/[0.07] bg-[#171719] p-4">
              <div className="col-span-8">
                <div className="mb-1.5 text-[11.5px] text-zinc-400">故事大纲 / 完整剧本输入</div>
                <textarea
                  rows={3}
                  value={story}
                  onChange={(e) => {
                    setStory(e.target.value);
                    updateNode(node.id, { scriptData: { ...scriptData, story: e.target.value } });
                  }}
                  placeholder="输入你的长视频故事梗概或完整台本，系统将自动拆解为多镜头分镜（景别 / 运镜 / 画面 / 对白与32kHz音效 / 角色绑定）..."
                  className="w-full resize-none rounded-xl border border-white/[0.07] bg-black/35 p-3 text-[12.5px] leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none select-text focus:border-sky-400/50"
                />
              </div>

              <div className="col-span-4 flex flex-col justify-between">
                <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
                  <label className="block">
                    <span className="text-zinc-400">目标成片时长</span>
                    <select
                      value={targetSec}
                      onChange={(e) => {
                        const sec = Number(e.target.value);
                        setTargetSec(sec);
                        setShotCount(Math.min(24, Math.max(4, Math.round(sec / 5))));
                      }}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-2 text-zinc-100 outline-none"
                    >
                      {![20, 30, 60, 120, 180].includes(targetSec) && (
                        <option value={targetSec}>{targetSec} 秒 (当前分镜总计)</option>
                      )}
                      <option value={20}>20 秒 (4 镜头快速样片)</option>
                      <option value={30}>30 秒 (6 镜头标准短片)</option>
                      <option value={60}>1 分钟 (12 镜头完整短片)</option>
                      <option value={120}>2 分钟 (16 镜头长剧情)</option>
                      <option value={180}>3 分钟 (24 镜头完整微电影)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-zinc-400">拆解镜头数</span>
                    <input
                      type="number"
                      min={3}
                      max={24}
                      value={shotCount}
                      onChange={(e) => setShotCount(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-2 text-zinc-100 outline-none select-text"
                    />
                  </label>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={breaking}
                    onClick={handleBreakdown}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/20 border border-sky-400/40 py-2 text-[12.5px] font-medium text-sky-200 hover:bg-sky-500/30 hover:text-white"
                  >
                    {breaking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    <span>AI 自动拆解分镜</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSpawnCanvas}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-zinc-100 py-2 text-[12.5px] font-semibold text-zinc-950 hover:bg-white"
                  >
                    <Wand2 className="h-4 w-4" />
                    <span>一键批量建节点</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Structured Storyboard Table */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#161618]">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2.5 text-[12px]">
                <div className="flex items-center gap-3">
                  <span className="font-medium text-zinc-200">结构化分镜表 ({shots.length} 镜头)</span>
                  <span className="text-zinc-500">
                    合计预估：{shots.reduce((a, b) => a + Number(b.duration || 5), 0)} 秒 · 自动衔接 Ref2VA + FLF2V 保持人物一致
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('xlsx')}
                    className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/12 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-500/22 disabled:opacity-50"
                    title="导出带样式的专业 Excel 分镜表 (.xlsx)"
                  >
                    {exportingFmt === 'xlsx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileSpreadsheet className="h-3 w-3" />}
                    导出 Excel
                  </button>
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('docx')}
                    className="flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/12 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/22 disabled:opacity-50"
                    title="导出 Word 剧本与分镜表 (.docx)"
                  >
                    {exportingFmt === 'docx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
                    导出 Word
                  </button>
                  <button
                    type="button"
                    disabled={exportingFmt !== null}
                    onClick={() => handleExportDoc('pdf')}
                    className="flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/12 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/22 disabled:opacity-50"
                    title="导出高清中文 PDF 分镜单 (.pdf)"
                  >
                    {exportingFmt === 'pdf' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
                    导出 PDF
                  </button>
                  <button
                    type="button"
                    onClick={addManualShot}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/[0.14]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 新增镜头
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto">
                {shots.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-[13px] text-zinc-500">
                    <Film className="mb-2 h-8 w-8 text-zinc-700" />
                    输入故事大纲并点击「AI 自动拆解分镜」，即可生成可编辑分镜并一键铺设完整画布流水线
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead className="sticky top-0 bg-[#1B1B1D] text-[11px] text-zinc-400">
                      <tr className="border-b border-white/[0.07]">
                        <th className="w-10 px-3 py-2.5">#</th>
                        <th className="w-40 px-2 py-2.5">景别 / 运镜</th>
                        <th className="px-2 py-2.5">画面与 MiniMax H3 提示词</th>
                        <th className="w-48 px-2 py-2.5">对白 / 32kHz 音效</th>
                        <th className="w-44 px-2 py-2.5">绑定角色 / 模式</th>
                        <th className="w-18 px-2 py-2.5">时长</th>
                        <th className="w-10 px-2 py-2.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {shots.map((s, idx) => (
                        <tr key={s.id} className="hover:bg-white/[0.02]">
                          <td className="px-3 py-2.5 align-top font-semibold text-sky-400">#{s.shotNumber}</td>
                          <td className="px-2 py-2.5 align-top space-y-1.5">
                            <input
                              value={s.scale}
                              onChange={(e) => updateShot(idx, { scale: e.target.value })}
                              className="w-full rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200 outline-none select-text"
                            />
                            <input
                              value={s.camera}
                              onChange={(e) => updateShot(idx, { camera: e.target.value })}
                              className="w-full rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-400 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <textarea
                              rows={4}
                              value={s.h3Prompt}
                              onChange={(e) => updateShot(idx, { h3Prompt: e.target.value })}
                              className="w-full resize-none rounded-lg bg-white/[0.04] p-2 text-[11px] leading-snug text-zinc-200 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <textarea
                              rows={4}
                              value={s.dialogueAudio}
                              onChange={(e) => updateShot(idx, { dialogueAudio: e.target.value })}
                              className="w-full resize-none rounded-lg bg-white/[0.04] p-2 text-[11px] leading-snug text-zinc-300 outline-none select-text"
                            />
                          </td>
                          <td className="px-2 py-2.5 align-top space-y-1.5">
                            <div className="flex items-center gap-1 rounded-lg bg-white/[0.05] px-2 py-1 text-[11px] text-zinc-200">
                              <Users className="h-3 w-3 text-sky-400 shrink-0" />
                              <select
                                value={s.character}
                                onChange={(e) => updateShot(idx, { character: e.target.value })}
                                className="w-full truncate bg-transparent outline-none"
                              >
                                {characters.map((c) => (
                                  <option key={c.id} value={c.name} className="bg-[#1e1e1f]">
                                    {c.name}
                                  </option>
                                ))}
                                {!characters.some((c) => c.name === s.character) && (
                                  <option value={s.character} className="bg-[#1e1e1f]">
                                    {s.character}
                                  </option>
                                )}
                              </select>
                            </div>
                            <select
                              value={s.recommendedMode}
                              onChange={(e) => updateShot(idx, { recommendedMode: e.target.value as VideoGenMode })}
                              className="w-full rounded bg-sky-500/15 px-2 py-1 text-[11px] text-sky-300 outline-none"
                            >
                              <option value="ref2va" className="bg-[#1e1e1f]">Ref2VA 多图一致</option>
                              <option value="flf2v" className="bg-[#1e1e1f]">FLF2V 首尾帧续接</option>
                              <option value="i2v" className="bg-[#1e1e1f]">I2V 首帧驱动</option>
                              <option value="t2v" className="bg-[#1e1e1f]">T2V 文生视频</option>
                            </select>
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <select
                              value={s.duration}
                              onChange={(e) => updateShot(idx, { duration: Number(e.target.value) })}
                              className="w-full rounded bg-white/[0.06] px-1.5 py-1 text-[11.5px] text-zinc-100 outline-none"
                            >
                              {[5, 8, 10, 15].map((d) => (
                                <option key={d} value={d} className="bg-[#1e1e1f]">
                                  {d}s
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2.5 align-top">
                            <button
                              type="button"
                              onClick={() => syncData(shots.filter((_, i) => i !== idx))}
                              className="rounded p-1 text-zinc-500 hover:bg-white/[0.07] hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
