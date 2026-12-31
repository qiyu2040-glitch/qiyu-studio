import { AdvancedOptions } from '../AdvancedOptions';
import React, { useEffect, useRef, useState } from 'react';
import { X, AudioLines, Upload, Scissors, Film, Loader2, Mic, Sparkles } from 'lucide-react';
import type { AudioNodeState, CanvasNode } from '../../types/canvas';
import { useStudioStore,assertSameNode } from '../../store/studioStore';
import { audioFormat } from '../../utils/audioInfo';
import { api } from '../../services/api';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

/**
 * UI-Decoupled Audio Node Panel (`音频`)
 * Extracts native 32kHz stereo audio from MiniMax H3 videos, uploads external voiceover/BGM/SFX,
 * renders real FFmpeg waveform peaks, and trims/adjusts gain cleanly.
 */
export const AudioPanel: React.FC<Props> = ({ node, onClose }) => {
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const assets = useStudioStore((s) => s.assets);
  const updateNode = useStudioStore((s) => s.updateNode);
  const addNode = useStudioStore((s) => s.addNode);
  const addEdge = useStudioStore((s) => s.addEdge);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const pushToast = useStudioStore((s) => s.pushToast);

  const initial: AudioNodeState = node.audioData || {
    url: '',
    name: '未加载音轨',
    duration: 0,
    sampleRate: 0,
    channels: 0,
    peaks: [],
    trimStart: 0,
    trimEnd: 0,
    volumeDb: 0,
  };

  const upstreamText = edges
    .filter((e) => e.targetId === node.id)
    .map((e) => nodes.find((n) => n.id === e.sourceId))
    .find((n) => n && n.kind === 'text' && n.text?.trim())?.text;

  const [state, setState] = useState<AudioNodeState>(initial);
  const [busy, setBusy] = useState(false);
  const [ttsText, setTtsText] = useState(upstreamText || '');
  const [ttsVoice, setTtsVoice] = useState('zh-CN-YunxiNeural');
  const [ttsRate, setTtsRate] = useState('+0%');
  const [ttsPitch, setTtsPitch] = useState('+0Hz');
  const [ttsFx, setTtsFx] = useState<'none' | 'cinema_warm' | 'broadcast' | 'hall_reverb'>('cinema_warm');
  const [ttsVoices, setTtsVoices] = useState<Array<{ id: string; label: string; lang: string }>>([
    { id: 'zh-CN-YunxiNeural', label: '云希 · 影视旁白男声', lang: 'zh-CN' },
    { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温暖叙事女声', lang: 'zh-CN' },
    { id: 'zh-CN-YunjianNeural', label: '云健 · 预告片沉稳男声', lang: 'zh-CN' },
    { id: 'zh-CN-XiaoyiNeural', label: '晓伊 · 灵动解说女声', lang: 'zh-CN' },
  ]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .getTtsVoices()
      .then((res) => {
        if (res.voices?.length) setTtsVoices(res.voices);
      })
      .catch(() => {});
  }, []);

  const handleGenerateTts = async () => {
    if (!ttsText.trim()) {
      pushToast('请先输入旁白或对白文本', 'info');
      return;
    }
    setBusy(true);
    try {
      const res = await api.generateTts({
        text: ttsText.trim(),
        voice: ttsVoice,
        rate: ttsRate,
        pitch: ttsPitch,
        fx: ttsFx,
        name: `AI配音 · ${ttsText.trim().slice(0, 14)}`,
      });
      assertSameNode(node);
      commit({
        url: res.asset.url,
        name: res.asset.name,
        duration: res.meta.duration || 0,
        sampleRate: res.meta?.audioSampleRate || 0,
        channels: res.meta?.audioChannels || 0,
        peaks: res.peaks || [],
        trimStart: 0,
        trimEnd: Number((res.meta.duration || 0).toFixed(2)),
        volumeDb: 0,
        sourceLabel: `TTS (${res.provider})`,
      });
      await refreshAssets();
      pushToast(`AI 神经配音合成完成 (${res.meta.duration?.toFixed(1) || 0}s · ${res.provider})`, 'success');
    } catch (err) {
      pushToast(`配音合成失败: ${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const commit = (next: AudioNodeState) => {
    setState(next);
    updateNode(node.id, { audioData: next });
  };

  const videoSources = [
    ...nodes.filter((n) => n.kind === 'video' && n.mediaUrl).map((n) => ({ label: `画布 · ${n.title}`, url: n.mediaUrl! })),
    ...assets.filter((a) => a.type === 'video').map((a) => ({ label: `历史 · ${a.name}`, url: a.url })),
  ];

  const handleExtractFromVideo = async (videoUrl: string, label: string) => {
    setBusy(true);
    try {
      const res = await api.extractAudio32k(videoUrl, `32kHz原生音轨 · ${label}`);
      assertSameNode(node);
      commit({
        url: res.asset.url,
        name: res.asset.name,
        duration: res.meta.duration || 0,
        sampleRate: res.meta?.audioSampleRate || 0,
        channels: res.meta?.audioChannels || 0,
        peaks: res.peaks,
        trimStart: 0,
        trimEnd: Number((res.meta.duration || 0).toFixed(2)),
        volumeDb: 0,
        sourceLabel: label,
      });
      await refreshAssets();
      pushToast('已提取视频声音，输出为 32kHz 立体声', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const res = await api.uploadFile(file);
      assertSameNode(node);
      commit({
        url: res.asset.url,
        name: file.name,
        duration: res.asset.duration || 0,
        sampleRate: res.meta?.audioSampleRate || 0,
        channels: res.meta?.audioChannels || 0,
        peaks: res.peaks || [],
        trimStart: 0,
        trimEnd: Number((res.asset.duration || 0).toFixed(2)),
        volumeDb: 0,
      });
      await refreshAssets();
      pushToast(`已上传音频「${file.name}」`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
    e.target.value = '';
  };

  const handleApplyTrim = async () => {
    if (!state.url) return;
    setBusy(true);
    try {
      const res = await api.trimAudio(state.url, state.trimStart, state.trimEnd, state.volumeDb, `${state.name}_trimmed`);
      assertSameNode(node);
      commit({
        ...state,
        sampleRate: res.meta?.audioSampleRate || 0,
        channels: res.meta?.audioChannels || 0,
        url: res.asset.url,
        duration: res.meta.duration,
        peaks: res.peaks,
        trimStart: 0,
        trimEnd: Number(res.meta.duration.toFixed(2)),
        volumeDb: 0,
      });
      await refreshAssets();
      pushToast(`音频裁剪与增益已应用 (${res.meta.duration.toFixed(2)}s)`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/[0.72] p-6 backdrop-blur-sm" onMouseDown={onClose}>
      <input ref={fileRef} type="file" accept="audio/*" className="hidden" onChange={handleUpload} />
      <div
        className="flex w-full max-w-[780px] flex-col rounded-[20px] libtv-glass max-h-[calc(100dvh-48px)] overflow-y-auto"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <AudioLines className="h-4 w-4 text-sky-400" />
            <span className="text-[14px] font-medium text-white">{node.title} · 32kHz 立体声工作台</span>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-[12.5px]">
          {/* Source actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.07] bg-[#18181A] p-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center gap-1.5 rounded-xl bg-white/[0.08] px-3 py-1.5 text-[12px] text-zinc-100 hover:bg-white/[0.15]"
              >
                <Upload className="h-3.5 w-3.5" /> 上传配音 / BGM / 音效
              </button>
              {videoSources.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    if (!Number.isNaN(idx) && videoSources[idx]) {
                      handleExtractFromVideo(videoSources[idx].url, videoSources[idx].label);
                    }
                    e.target.value = '';
                  }}
                  className="rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-[12px] text-sky-200 outline-none"
                >
                  <option value="" className="bg-[#1e1e1f]">从视频提取声音…</option>
                  {videoSources.map((v, idx) => (
                    <option key={`${v.url}-${idx}`} value={idx} className="bg-[#1e1e1f]">
                      {v.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <span className="text-[11px] text-zinc-500">
              {audioFormat(state)} · {state.duration.toFixed(2)}s
            </span>
          </div>

          {/* Zero-VRAM Neural TTS Voiceover Generator */}
          <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/[0.04] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-200">
                <Mic className="h-3.5 w-3.5 text-emerald-400" />
                <span>旁白与角色配音</span>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value)}
                  className="rounded-lg border border-white/[0.12] bg-black/45 px-2.5 py-1 text-[11.5px] text-zinc-100 outline-none"
                >
                  {ttsVoices.map((v) => (
                    <option key={v.id} value={v.id} className="bg-[#18181b]">
                      {v.label}
                    </option>
                  ))}
                </select>
</div></div>
<AdvancedOptions area="voice" label="配音" summary={`语速 ${(1+parseInt(ttsRate)/100).toFixed(2)}× · ${ttsPitch === '+0Hz' ? '标准声调' : ttsPitch === '-6Hz' ? '低沉' : '明亮'} · ${({none:'原声',cinema_warm:'电影暖声',broadcast:'广播响度',hall_reverb:'影厅混响'})[ttsFx]}`}>
<div className="flex flex-wrap items-center gap-2">
                <select
                  value={ttsRate}
                  onChange={(e) => setTtsRate(e.target.value)}
                  className="rounded-lg border border-white/[0.12] bg-black/45 px-2 py-1 text-[11px] text-zinc-200 outline-none"
                >
                  <option value="-15%" className="bg-[#18181b]">语速 0.85x</option>
                  <option value="+0%" className="bg-[#18181b]">语速 1.0x</option>
                  <option value="+15%" className="bg-[#18181b]">语速 1.15x</option>
                  <option value="+25%" className="bg-[#18181b]">语速 1.25x</option>
                </select>
                <select
                  value={ttsPitch}
                  onChange={(e) => setTtsPitch(e.target.value)}
                  className="rounded-lg border border-white/[0.12] bg-black/45 px-2 py-1 text-[11px] text-zinc-200 outline-none"
                >
                  <option value="-6Hz" className="bg-[#18181b]">低沉声调</option>
                  <option value="+0Hz" className="bg-[#18181b]">标准声调</option>
                  <option value="+6Hz" className="bg-[#18181b]">明亮声调</option>
                </select>
                <select
                  value={ttsFx}
                  onChange={(e) => setTtsFx(e.target.value as 'none' | 'cinema_warm' | 'broadcast' | 'hall_reverb')}
                  className="rounded-lg border border-white/[0.12] bg-black/45 px-2 py-1 text-[11px] text-emerald-200 outline-none"
                >
                  <option value="none" className="bg-[#18181b]">原声直出</option>
                  <option value="cinema_warm" className="bg-[#18181b]">电影暖声 EQ</option>
                  <option value="broadcast" className="bg-[#18181b]">广播响度</option>
                  <option value="hall_reverb" className="bg-[#18181b]">影厅混响</option>
                </select>
              </div>
</AdvancedOptions>
            <div className="flex gap-2">
              <input
                value={ttsText}
                onChange={(e) => setTtsText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !busy && handleGenerateTts()}
                placeholder="输入中文/英文旁白或角色台词（可连接上游文本节点自动带入）..."
                className="flex-1 rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-[12px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-400/50 select-text"
              />
              <button
                type="button"
                disabled={busy || !ttsText.trim()}
                onClick={handleGenerateTts}
                className="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-45"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                生成配音
              </button>
            </div>
          </div>

          {/* Interactive Waveform Display */}
          <div className="rounded-2xl border border-white/[0.07] bg-[#141416] p-4">
            <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px] text-zinc-400">
              <div className="flex items-center gap-2 min-w-0">
                <span className="truncate text-zinc-200">{state.name}</span>
                {state.sourceLabel && (
                  <span className="shrink-0 rounded-full border border-emerald-400/25 bg-emerald-500/[0.12] px-2 py-0.5 text-[10px] text-emerald-200">
                    {state.sourceLabel}
                  </span>
                )}
              </div>
              {busy && <span className="flex shrink-0 items-center gap-1 text-sky-300"><Loader2 className="h-3 w-3 animate-spin" /> 处理中…</span>}
            </div>
            <div className="flex h-28 items-end gap-[2px] rounded-xl bg-black/40 px-3 py-3">
              {!state.peaks?.length&&<span className="m-auto text-xs text-zinc-500">{state.url?'波形暂不可用，仍可试听和裁剪':'等待音频'}</span>}
              {(state.peaks||[]).map((p, idx) => {
                const ratio = idx / Math.max(1, state.peaks.length - 1);
                const t = ratio * (state.duration || 1);
                const inRange = !state.duration || (t >= state.trimStart && t <= (state.trimEnd || state.duration));
                return (
                  <div
                    key={idx}
                    style={{ height: `${Math.max(8, Math.round(p * 100))}%` }}
                    className={`flex-1 rounded-full transition-colors ${
                      state.url ? (inRange ? 'bg-gradient-to-t from-sky-500 to-cyan-200' : 'bg-zinc-700/40') : 'bg-zinc-800'
                    }`}
                  />
                );
              })}
            </div>
            {state.url ? (
              <audio key={state.url} src={state.url} controls className="mt-3 w-full h-9" />
            ) : (
              <div className="mt-3 flex items-center justify-center gap-1.5 text-[11.5px] text-zinc-500">
                <Film className="h-3.5 w-3.5" /> 选择视频提取声音，或上传一段音频来试听和裁剪
              </div>
            )}
          </div>

          {/* Trim & Gain Controls */}
          <div className="grid grid-cols-3 gap-3 rounded-2xl border border-white/[0.07] bg-[#18181A] p-4">
            <label className="block">
              <span className="text-[11px] text-zinc-400">裁剪起点 (s)</span>
              <input
                type="number"
                step={0.1}
                min={0}
                value={state.trimStart}
                onChange={(e) => commit({ ...state, trimStart: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl bg-white/[0.06] px-3 py-1.5 text-zinc-100 outline-none select-text"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-zinc-400">裁剪终点 (s)</span>
              <input
                type="number"
                step={0.1}
                min={0}
                value={state.trimEnd}
                onChange={(e) => commit({ ...state, trimEnd: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl bg-white/[0.06] px-3 py-1.5 text-zinc-100 outline-none select-text"
              />
            </label>
            <label className="block">
              <span className="text-[11px] text-zinc-400">增益调节 ({state.volumeDb > 0 ? `+${state.volumeDb}` : state.volumeDb} dB)</span>
              <input
                type="range"
                min={-18}
                max={12}
                step={1}
                value={state.volumeDb}
                onChange={(e) => commit({ ...state, volumeDb: Number(e.target.value) })}
                className="mt-3 w-full accent-sky-400"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={!state.url || busy}
              onClick={() => {
                const dst = addNode('video', node.x + node.width + 110, node.y, {
                  title: 'H3 Ref2VA 音色克隆视频',
                  videoMode: 'ref2va',
                  modelPreset: 'h3-singularity-pika',
                  prompt: '主角面对镜头自然讲述台词，口型与情绪严格同步 <Audio 1> 参考声线与音色，35mm 电影浅景深特写。',
                });
                addEdge(node.id, dst.id, 'audio', '<Audio 1>');
                pushToast('已将本 32kHz 音轨绑定为 MiniMax H3 Ref2VA <Audio 1> 声线参考！', 'success');
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3.5 py-2 text-[12px] font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" /> 绑定为 H3 Ref2VA 音色克隆参考 (&lt;Audio 1&gt;)
            </button>
            <button
              type="button"
              disabled={!state.url || busy}
              onClick={handleApplyTrim}
              className="flex items-center gap-1.5 rounded-xl bg-zinc-100 px-4 py-2 text-[12.5px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-40"
            >
              <Scissors className="h-4 w-4" /> 应用裁剪与音量调整
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
