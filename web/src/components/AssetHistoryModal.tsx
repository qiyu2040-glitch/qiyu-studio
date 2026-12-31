import {PreviewTile} from './PreviewTile'
import React, { useState } from 'react';
import { X, Film, Image as ImageIcon, AudioLines, Plus, Users, Trash2, Upload } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import type { AssetItem } from '../types/canvas';

export const AssetHistoryModal: React.FC = () => {
  const open = useStudioStore((s) => s.assetModalOpen);
  const mode = useStudioStore((s) => s.assetModalMode);
  const targetNodeId = useStudioStore((s) => s.assetModalCallbackNodeId);
  const closeAssetModal = useStudioStore((s) => s.closeAssetModal);
  const assets = useStudioStore((s) => s.assets);
  const characters = useStudioStore((s) => s.characters);
  const addNode = useStudioStore((s) => s.addNode);
  const updateNode = useStudioStore((s) => s.updateNode);
  const nodes = useStudioStore((s) => s.nodes);
  const refreshCharacters = useStudioStore((s) => s.refreshCharacters);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [tab, setTab] = useState<'history' | 'characters'>(mode);
  const [filter, setFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all');

  const [charName, setCharName] = useState('');
  const [charTag, setCharTag] = useState('主角');
  const [charDesc, setCharDesc] = useState('');
  const [charPrompt, setCharPrompt] = useState('');
  const [charImg, setCharImg] = useState('');

  React.useEffect(() => {
    setTab(mode);
  }, [mode, open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAssetModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeAssetModal]);

  if (!open) return null;

  const filteredAssets = filter === 'all' ? assets : assets.filter((a) => a.type === filter);

  const applyAsset = (asset: AssetItem) => {
    if (targetNodeId) {
      const target = nodes.find((n) => n.id === targetNodeId);
      if (target) {
        if (asset.type === 'video' && target.kind === 'video') {
          updateNode(target.id, { mediaUrl: asset.url, duration: asset.duration, resolution: asset.resolution, status: 'completed' });
        } else if (asset.type === 'image' && target.kind === 'image') {
          updateNode(target.id, { mediaUrl: asset.url, status: 'completed' });
        } else {
          updateNode(target.id, {
            pinnedRefUrls: [...(target.pinnedRefUrls || []), { label: asset.name.slice(0, 14), url: asset.url, role: 'ref' }],
          });
        }
        pushToast(`已将「${asset.name}」填入节点`, 'success');
        closeAssetModal();
        return;
      }
    }

    const baseX = 180 + (nodes.length % 4) * 80;
    const baseY = 120 + (nodes.length % 3) * 70;
    if (asset.type === 'video') {
      addNode('video', baseX, baseY, {
        title: asset.name.slice(0, 22),
        mediaUrl: asset.url,
        lastFrameUrl: asset.lastFrameUrl,
        duration: asset.duration,
        resolution: asset.resolution,
        status: 'completed',
      });
    } else if (asset.type === 'image') {
      addNode('image', baseX, baseY, {
        title: asset.name.slice(0, 22),
        mediaUrl: asset.url,
        status: 'completed',
      });
    } else {
      addNode('audio', baseX, baseY, {
        title: asset.name.slice(0, 22),
        audioData: {
          url: asset.url,
          name: asset.name,
          duration: asset.duration || 0,
          sampleRate: asset.sampleRate || asset.audioSampleRate || 0,
          channels: asset.channels || asset.audioChannels || 0,
          peaks: asset.peaks || [],
          trimStart: 0,
          trimEnd: asset.duration || 0,
          volumeDb: 0,
        },
      });
    }
    pushToast(`已将「${asset.name}」加入画布`, 'success');
    closeAssetModal();
  };

  const handleCharImgUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadFile(file);
      setCharImg(res.asset.url);
      await refreshAssets();
    } catch(error){pushToast((error as Error).message,'error')}
  };

  const handleSaveChar = async () => {
    if (!charName.trim()) return;
    try {await api.saveCharacter({
      name: charName.trim(),
      tag: charTag,
      description: charDesc.trim(),
      prompt: charPrompt.trim() || charDesc.trim(),
      imageUrl: charImg,
    })}catch(error){pushToast((error as Error).message,'error');return}
    setCharName('');
    setCharDesc('');
    setCharPrompt('');
    setCharImg('');
    await refreshCharacters();
    pushToast('角色已保存至本地角色库', 'success');
  };

  return (
    <div
      className="fixed inset-0 z-[86] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
      onMouseDown={() => closeAssetModal()}
    >
      <div
        className="flex h-[620px] w-full max-w-[860px] flex-col rounded-[20px] libtv-glass overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`rounded-xl px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                tab === 'history' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              生成历史资产库 ({assets.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('characters')}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                tab === 'characters' ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Users className="h-3.5 w-3.5" /> 角色库 / Ref2VA 锚点 ({characters.length})
            </button>
          </div>
          <button type="button" onClick={closeAssetModal} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        {tab === 'history' ? (
          <div className="flex flex-1 flex-col overflow-hidden p-5">
            <div className="mb-4 flex items-center gap-2 text-[12px]">
              {(['all', 'video', 'image', 'audio'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setFilter(t)}
                  className={`rounded-full px-3 py-1 transition-colors ${
                    filter === t ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40' : 'bg-white/[0.05] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {t === 'all' ? '全部' : t === 'video' ? '视频' : t === 'image' ? '图片' : '音频'}
                </button>
              ))}
            </div>

            {filteredAssets.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-[13px] text-zinc-500">
                暂无该类型历史资产，可通过双击画布「上传」或本地 MiniMax H3 生成入库
              </div>
            ) : (
              <div className="grid flex-1 grid-cols-3 gap-3.5 overflow-y-auto pr-1">
                {filteredAssets.map((a) => (
                  <div
                    key={a.id}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#18181A] transition-all hover:border-white/[0.18]"
                  >
                    <div className="relative h-32 w-full bg-black/50 flex items-center justify-center overflow-hidden">
                      {a.type === "image"||a.type === "video" ? (
 <PreviewTile url={a.url} name={a.name} video={a.type==="video"}/>
 ) : (
                        <AudioLines className="h-8 w-8 text-sky-400" />
                      )}
                      <span className="absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-zinc-200">
                        {a.type === 'video' ? 'VIDEO' : a.type === 'image' ? 'IMAGE' : 'AUDIO'}
                      </span>
                      {a.duration ? (
                        <span className="absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-zinc-300">
                          {a.duration.toFixed(1)}s
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-3">
                      <div className="truncate text-[12px] font-medium text-zinc-200" title={a.name}>
                        {a.name}
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[10.5px] text-zinc-500">{a.resolution || a.source}</span>
                        <button
                          type="button"
                          onClick={() => applyAsset(a)}
                          className="rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/35 hover:text-white"
                        >
                          {targetNodeId ? '填入当前节点' : '加入画布'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="grid flex-1 grid-cols-5 gap-4 overflow-hidden p-5">
            {/* Existing characters */}
            <div className="col-span-3 space-y-2.5 overflow-y-auto pr-1">
              {characters.map((c) => (
                <div key={c.id} className="flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-[#18181A] p-3">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.04] border border-white/[0.08]">
                    {c.imageUrl ? (
                      <img src={c.imageUrl} alt={c.name} className="h-full w-full object-cover" />
                    ) : (
                      <ImageIcon className="h-6 w-6 text-zinc-600" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-zinc-100">{c.name}</span>
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">{c.tag}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11.5px] text-zinc-400">{c.description}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (targetNodeId) {
                            const t = nodes.find((n) => n.id === targetNodeId);
                            if (t) {
                              updateNode(t.id, {
                                prompt: `${t.prompt || ''} <Picture 1> (${c.name}): ${c.prompt}`.trim(),
                                pinnedRefUrls: c.imageUrl
                                  ? [...(t.pinnedRefUrls || []), { label: c.name, url: c.imageUrl, role: 'ref' }]
                                  : t.pinnedRefUrls,
                              });
                              pushToast(`已将角色「${c.name}」注入当前节点`, 'success');
                              closeAssetModal();
                              return;
                            }
                          }
                          addNode('image', 220, 140, {
                            title: `角色 · ${c.name}`,
                            prompt: c.prompt,
                            mediaUrl: c.imageUrl || undefined,
                          });
                          pushToast(`已在画布创建角色锚点「${c.name}」`, 'success');
                          closeAssetModal();
                        }}
                        className="rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-sky-500/35"
                      >
                        {targetNodeId ? '绑定到当前节点' : '生成画布角色节点'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteCharacter(c.id);
                          await refreshCharacters();
                        }}
                        className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Add character form */}
            <div className="col-span-2 flex flex-col justify-between rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4">
              <div className="space-y-3 text-[12px]">
                <div className="text-[13px] font-medium text-white">新增角色锚点</div>
                <input
                  value={charName}
                  onChange={(e) => setCharName(e.target.value)}
                  placeholder="角色名（如：白羽 · 剑客）"
                  className="w-full rounded-xl bg-white/[0.06] px-3 py-2 text-zinc-100 placeholder-zinc-500 outline-none select-text"
                />
                <input
                  value={charTag}
                  onChange={(e) => setCharTag(e.target.value)}
                  placeholder="身份标签（主角 / 配角 / 场景）"
                  className="w-full rounded-xl bg-white/[0.06] px-3 py-2 text-zinc-100 placeholder-zinc-500 outline-none select-text"
                />
                <textarea
                  rows={2}
                  value={charDesc}
                  onChange={(e) => setCharDesc(e.target.value)}
                  placeholder="中文外形与服装描述..."
                  className="w-full resize-none rounded-xl bg-white/[0.06] px-3 py-2 text-zinc-100 placeholder-zinc-500 outline-none select-text"
                />
                <textarea
                  rows={3}
                  value={charPrompt}
                  onChange={(e) => setCharPrompt(e.target.value)}
                  placeholder="MiniMax H3 Ref2VA 英文一致性提示词..."
                  className="w-full resize-none rounded-xl bg-white/[0.06] px-3 py-2 text-zinc-100 placeholder-zinc-500 outline-none select-text"
                />
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.15] py-2.5 text-zinc-300 hover:border-sky-400/50">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{charImg ? '已上传定妆照 ✓' : '上传角色参考图（可选）'}</span>
                  <input type="file" accept="image/*" className="hidden" onChange={handleCharImgUpload} />
                </label>
              </div>
              <button
                type="button"
                onClick={handleSaveChar}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-100 py-2 text-[12.5px] font-semibold text-zinc-950 hover:bg-white"
              >
                <Plus className="h-4 w-4" /> 保存至角色库
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
