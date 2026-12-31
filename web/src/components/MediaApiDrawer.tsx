import { AdvancedOptions } from './AdvancedOptions';
import { qutuVideo, videoPolicy, knownQutu } from '../data/videoDuration';
import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Plus,
  Zap,
  CheckCircle2,
  XCircle,
  Loader2,
  Trash2,
  Pencil,
  RefreshCw,
  Plug,
  Sparkles,
  Image as ImageIcon,
  Film,
  Minus,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api, relayBaseSuggestion } from '../services/api';
import type {
  MediaApiModelEntry,
  MediaApiPreset,
  MediaApiProtocol,
  MediaApiProvider,
  MediaApiRelayStyle,
  MediaApiVideoFormat,
} from '../types/canvas';

function serializeModels(list: MediaApiModelEntry[]): string {
  return (list || [])
    .map((m) => (m.label && m.label !== m.id ? `${m.id} | ${m.label}` : m.id))
    .join('\n');
}

function parseModelsText(raw: string): MediaApiModelEntry[] {
  return String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf('|');
      if (idx > 0) {
        const id = line.slice(0, idx).trim();
        const label = line.slice(idx + 1).trim() || id;
        return { id, label };
      }
      return { id: line, label: line };
    })
    .filter((m) => m.id);
}

interface DraftState {
  id?: string;
  name: string;
  protocol: MediaApiProtocol;
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  secretKey: string;
  hasApiKey?: boolean;
  apiKeyPreview?: string;
  hasSecretKey?: boolean;
  secretKeyPreview?: string;
  imageModelsText: string;
  videoModelsText: string;
  discoveredImages?: MediaApiModelEntry[];
  discovered?: MediaApiModelEntry[];
  otherModels?: MediaApiModelEntry[];
  happyWanFormat?: MediaApiProvider['happyWanFormat'];
  videoFormat?: MediaApiVideoFormat;
  relayStyle?: MediaApiRelayStyle;
  keyHint?: string;
}

function supportsModelDiscovery(protocol: MediaApiProtocol): boolean {
  return protocol === 'openai_compat' || protocol === 'gemini' || protocol === 'volcengine_ark' || protocol === 'tela';
}

function looksLikeApiBaseUrl(raw: string): boolean {
  const text = raw.trim();
  if (!/^https?:\/\//i.test(text)) return false;
  try {
    const u = new URL(text);
    const host = u.hostname.toLowerCase();
    if (!host) return false;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return true;
    const parts = host.split('.').filter(Boolean);
    return parts.length >= 2 && parts[parts.length - 1].length >= 2;
  } catch {
    return false;
  }
}

const EMPTY_DRAFT: DraftState = {
  name: '',
  protocol: 'openai_compat',
  enabled: true,
  baseUrl: '',
  apiKey: '',
  secretKey: '',
  imageModelsText: '',
  videoModelsText: '',
  videoFormat: 'auto',
};

export const MediaApiDrawer: React.FC = () => {
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const jobs=useStudioStore(s=>s.queueJobs);
  const recentStatus = (preset:string, kind:'image'|'video') => {
    const state=jobs.filter(j=>j.modelPreset===preset && j.kind===kind).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0]?.status;
    return state==='failed'?'失败，请查队列':state==='completed'?'已成功':state==='cancelled'?'已停止等待':state?'任务未完成':'暂无记录';
  };
  const mediaApiConfig = useStudioStore((s) => s.mediaApiConfig);
  const mediaApiPresets = useStudioStore((s) => s.mediaApiPresets);
  const mediaApiProtocols = useStudioStore((s) => s.mediaApiProtocols);
  const queueConcurrency = useStudioStore((s) => s.queueConcurrency);
  const refreshMediaApiConfig = useStudioStore((s) => s.refreshMediaApiConfig);
  const setMediaApiConcurrency = useStudioStore((s) => s.setMediaApiConcurrency);
  const saveMediaApiProvider = useStudioStore((s) => s.saveMediaApiProvider);
  const deleteMediaApiProvider = useStudioStore((s) => s.deleteMediaApiProvider);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DraftState>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [autoFetchStatus, setAutoFetchStatus] = useState<{ kind: 'loading' | 'done' | 'error'; text: string } | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});
  const fetchSeqRef = useRef(0);
  const lastAutoFetchSigRef = useRef('');
  const modelsManualEditRef = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const invalidateDiscovery = () => {
    fetchSeqRef.current += 1;
    lastAutoFetchSigRef.current = '';
    setFetchingModels(false);
    setAutoFetchStatus(null);
  };
  const resetAutoFetch = () => {
    invalidateDiscovery();
    modelsManualEditRef.current = false;
  };

  const editConnection = (next: DraftState) => {
    invalidateDiscovery();
    setDraft(next);
  };

  useEffect(() => {
    void refreshMediaApiConfig();
  }, [refreshMediaApiConfig]);

  const providers = mediaApiConfig?.providers || [];
  const enabledCount = providers.filter((p) => p.enabled).length;
  const suggestedBase = relayBaseSuggestion(draft.baseUrl);

  const openPreset = (preset: MediaApiPreset) => {
    resetAutoFetch();
    setDraft({
      name: preset.name,
      protocol: preset.protocol,
      enabled: true,
      baseUrl: preset.key === 'openai_relay' ? '' : preset.baseUrl,
      apiKey: '',
      secretKey: '',
      imageModelsText: preset.key === 'openai_relay' ? '' : serializeModels(preset.imageModels),
      videoModelsText: preset.key === 'openai_relay' ? '' : serializeModels(preset.videoModels),
      videoFormat: 'auto',
      keyHint: preset.keyHint,
    });
    setEditing(true);
  };

  const openEdit = (p: MediaApiProvider) => {
    resetAutoFetch();
    setDraft({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      enabled: p.enabled,
      baseUrl: p.baseUrl,
      apiKey: '',
      secretKey: '',
      hasApiKey: p.hasApiKey,
      apiKeyPreview: p.apiKeyPreview,
      hasSecretKey: p.hasSecretKey,
      secretKeyPreview: p.secretKeyPreview,
      imageModelsText: serializeModels(p.imageModels),
      videoModelsText: serializeModels(p.videoModels),
      discoveredImages: p.imageModels,
      discovered: p.videoModels,
      happyWanFormat: p.happyWanFormat,
      videoFormat: p.videoFormat || 'auto',
      relayStyle: p.relayStyle,
    });
    setEditing(true);
  };

  const appendModelLine = (kind: 'image' | 'video', entry: MediaApiModelEntry) => {
    const field = kind === 'image' ? 'imageModelsText' : 'videoModelsText';
    const existing = parseModelsText(draft[field]);
    if (existing.some((m) => m.id === entry.id)) return;
    const line = entry.label && entry.label !== entry.id ? `${entry.id} | ${entry.label}` : entry.id;
    invalidateDiscovery();
    modelsManualEditRef.current = true;
    setDraft((d) => ({
      ...d,
      [field]: [d[field].trim(), line].filter(Boolean).join('\n'),
    }));
  };

  const handleSave = async () => {
    const keyOptional = draft.protocol === 'tela';
    if (!draft.name.trim()) return pushToast('请填写渠道名称', 'error');
    if (!draft.baseUrl.trim()) return pushToast('请填写 API Base URL', 'error');
    if (!keyOptional && !draft.apiKey.trim() && !draft.hasApiKey) return pushToast('请填写 API Key', 'error');

    const imageInfo = new Map(draft.discoveredImages?.map(m => [m.id, m]));
    const videoInfo = new Map(draft.discovered?.map(m => [m.id, m]));
    let imageModels = parseModelsText(draft.imageModelsText).map((m) => ({
      ...imageInfo.get(m.id),
      ...m,
    }));
    let videoModels = parseModelsText(draft.videoModelsText).map((m) => ({
      ...videoInfo.get(m.id),
      ...m,
    }));
    let nextBaseUrl = draft.baseUrl.trim();
    let nextRelayStyle = draft.relayStyle;

    const example = mediaApiPresets.find((p) => p.key === 'openai_relay' && p.protocol === draft.protocol);
    const usingTemplateImages = Boolean(example && draft.imageModelsText.trim() === serializeModels(example.imageModels).trim());
    const usingTemplateVideos = Boolean(example && draft.videoModelsText.trim() === serializeModels(example.videoModels).trim());
    const noModelsTyped = !imageModels.length && !videoModels.length;

    setSaving(true);
    try {
      const known = knownQutu(nextBaseUrl);
      if ((draft.enabled || draft.apiKey.trim()) && (draft.protocol === 'openai_compat' || (noModelsTyped && (draft.protocol === 'gemini' || draft.protocol === 'tela')))) {
        const list = await api.fetchMediaApiModels({
          id: draft.id,
          protocol: draft.protocol,
          baseUrl: nextBaseUrl,
          ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
          ...(draft.secretKey.trim() ? { secretKey: draft.secretKey.trim() } : {}),
        }).catch((err) => {
          if (!known && !noModelsTyped && /^HTTP (404|405|501)\b/.test(err.message)) return null;
          throw err;
        });
        if (draftRef.current !== draft) return pushToast('渠道信息已改变，请核对后重新保存。原配置未改动', 'info');

        if (list && (!list.ok || !list.total)) throw Error(list.error || '未读取到可用模型，请核对地址、密钥与分组。未覆盖原配置');
        if (list && list.ok && list.total) {
          if (list.normalizedBaseUrl) nextBaseUrl = list.normalizedBaseUrl;
          if (list.relayStyle) nextRelayStyle = list.relayStyle;
          const availImages = list.imageModels || [];
          const availVideos = list.videoModels || [];
          const availOthers = list.otherModels || [];

          // Automatically populate real authorized models if left blank or still holding template examples!
          if (noModelsTyped || (usingTemplateImages && usingTemplateVideos)) {
            imageModels = availImages;
            videoModels = availVideos;
          } else {
            if (usingTemplateImages && (availImages.length || availVideos.length)) imageModels = availImages;
            if (usingTemplateVideos && (availImages.length || availVideos.length)) videoModels = availVideos;
          }

          const listed = new Set([...availVideos, ...availOthers, ...availImages].map((m) => m.id));
          const missing = [...videoModels, ...imageModels].filter((m) => !listed.has(m.id));
          if (missing.length) {
            const warning = '当前模型列表未列出「' + missing[0].id + '」等 ' + missing.length + ' 项。';
            if (known || list.relayStyle) throw Error(warning + '请拉取模型并核对分组，未覆盖原配置。');
            if (!window.confirm(warning + '若本站不公开完整列表，是否仍保留手动填写的型号？')) return;
          }

          const mergeListed = (selected: MediaApiModelEntry[], available: MediaApiModelEntry[]) => {
            const byId = new Map(available.map(m => [m.id, m]));
            return selected.map(m => ({ ...m, ...byId.get(m.id), label:m.label || byId.get(m.id)?.label || m.id }));
          };
          if (draft.protocol === 'openai_compat') {
            videoModels = mergeListed(videoModels, availVideos);
            imageModels = mergeListed(imageModels, availImages);
          }
        }
      }

      if (!imageModels.length && !videoModels.length) {
        return pushToast('未自动识别到生图/生视频模型，请点「拉取模型」或手动填写至少 1 个模型 ID', 'error');
      }

      const chosenFormat = draft.protocol !== 'openai_compat' ? 'auto' : (draft.videoFormat || 'auto');
      await saveMediaApiProvider({
        happyWanFormat: chosenFormat === 'images' || (chosenFormat === 'auto' && draft.happyWanFormat === 'images') ? 'images' : 'auto',
        videoFormat: chosenFormat,
        ...(nextRelayStyle ? { relayStyle: nextRelayStyle } : {}),
        id: draft.id,
        name: draft.name.trim(),
        protocol: draft.protocol,
        enabled: draft.enabled,
        baseUrl: nextBaseUrl,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
        ...(draft.secretKey.trim() ? { secretKey: draft.secretKey.trim() } : {}),
        imageModels,
        videoModels,
      });
      pushToast(`已保存商业 API 渠道「${draft.name.trim()}」（生图 ${imageModels.length} · 视频 ${videoModels.length}），可在节点直接选用`, 'success');
      if (draft.id) setTestFeedback((prev) => {
        const next = { ...prev };
        delete next[draft.id!];
        return next;
      });
      resetAutoFetch();
      setEditing(false);
      setDraft(EMPTY_DRAFT);
    } catch (err: any) {
      pushToast(err?.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (target: { id?: string; protocol: MediaApiProtocol; baseUrl: string; apiKey?: string; secretKey?: string; videoModels?: MediaApiModelEntry[]; imageModels?: MediaApiModelEntry[] }, isDraft = false) => {
    // Testing unsaved input must never change the saved provider's status.
    const key = isDraft || !target.id ? '__draft__' : target.id;
    setTestingId(key);
    try {
      const res = await api.testMediaApiProvider(target);
      if (isDraft && draftRef.current !== draft) return;
      const text = res.ok ? res.message || '连接成功' : res.error || '连接失败';
      if (isDraft) setAutoFetchStatus({ kind: res.ok ? 'done' : 'error', text });
      else setTestFeedback((prev) => ({ ...prev, [key]: { ok: res.ok, text } }));
      pushToast(text, res.ok ? 'success' : 'error');
    } catch (err: any) {
      if (isDraft && draftRef.current !== draft) return;
      const text = err?.message || '测试失败';
      if (isDraft) setAutoFetchStatus({ kind: 'error', text });
      else setTestFeedback((prev) => ({ ...prev, [key]: { ok: false, text } }));
      pushToast(text, 'error');
    } finally {
      setTestingId(null);
    }
  };

  const runFetchModels = async (
    mode: 'auto' | 'manual',
    snapshot: { id?: string; protocol: MediaApiProtocol; baseUrl: string; apiKey: string; secretKey: string; hasApiKey?: boolean }
  ) => {
    const keyOptional = snapshot.protocol === 'tela';
    const trimmedBase = snapshot.baseUrl.trim();
    const trimmedKey = snapshot.apiKey.trim();
    if (!trimmedBase) {
      if (mode === 'manual') pushToast('请先填写 Base URL', 'info');
      return;
    }
    if (!keyOptional && !trimmedKey && !snapshot.hasApiKey) {
      if (mode === 'manual') pushToast('请先填写 API Key', 'info');
      return;
    }
    const reqSeq = ++fetchSeqRef.current;
    if (mode === 'manual') modelsManualEditRef.current = false;
    setFetchingModels(true);
    setAutoFetchStatus({ kind: 'loading', text: mode === 'auto' ? '已检测到地址和密钥，正在自动拉取可用模型…' : '正在拉取模型列表…' });
    try {
      const res = await api.fetchMediaApiModels({
        id: snapshot.id,
        protocol: snapshot.protocol,
        baseUrl: trimmedBase,
        ...(trimmedKey ? { apiKey: trimmedKey } : {}),
        ...(snapshot.secretKey.trim() ? { secretKey: snapshot.secretKey.trim() } : {}),
      });
      if (reqSeq !== fetchSeqRef.current) return;
      if (!res.ok) throw new Error(res.error || '拉取模型失败');
      if (!res.total) throw new Error('接口没有返回模型。请检查 Base URL，或手动填写模型 ID。');
      const example = mediaApiPresets.find((p) => p.key === 'openai_relay' && p.protocol === snapshot.protocol);
      const savedProvider = providers.find((p) => p.id === snapshot.id);
      const refreshKey = !!trimmedKey || !snapshot.id || savedProvider?.baseUrl !== trimmedBase;
      const resolvedVideos = res.videoModels;
      const resolvedOthers = res.otherModels || [];
      const synced = (models: MediaApiModelEntry[] | undefined, old: string, defaults?: MediaApiModelEntry[]) => {
        if (models?.length) return serializeModels(models);
        if (refreshKey && (res.imageModels?.length || resolvedVideos?.length)) return '';
        if (defaults && old === serializeModels(defaults) && (res.imageModels?.length || resolvedVideos?.length)) return '';
        return old;
      };
      const latest = draftRef.current;
      const stillMatches =
        latest.id === snapshot.id &&
        latest.protocol === snapshot.protocol &&
        latest.baseUrl.trim() === trimmedBase &&
        latest.apiKey.trim() === trimmedKey;
      const blockedByManualEdit =
        mode === 'auto' &&
        modelsManualEditRef.current &&
        Boolean(latest.imageModelsText.trim() || latest.videoModelsText.trim());
      if (!stillMatches || blockedByManualEdit) return;
      setDraft((d) => {
        if (d.id !== snapshot.id || d.protocol !== snapshot.protocol || d.baseUrl.trim() !== trimmedBase || d.apiKey.trim() !== trimmedKey) return d;
        if (mode === 'auto' && modelsManualEditRef.current && (d.imageModelsText.trim() || d.videoModelsText.trim())) return d;
        return {
          ...d,
          ...(mode === 'manual' && res.normalizedBaseUrl ? { baseUrl: res.normalizedBaseUrl } : {}),
          relayStyle: res.relayStyle || d.relayStyle,
          discoveredImages: res.imageModels?.length ? res.imageModels : refreshKey ? undefined : d.discoveredImages,
          imageModelsText: synced(res.imageModels, d.imageModelsText, example?.imageModels),
          discovered: resolvedVideos?.length ? resolvedVideos : refreshKey ? undefined : d.discovered,
          videoModelsText: synced(resolvedVideos, d.videoModelsText, example?.videoModels),
          otherModels: resolvedOthers,
        };
      });
      if (mode === 'manual' && res.normalizedBaseUrl) {
        lastAutoFetchSigRef.current = `${snapshot.id || 'new'}|${snapshot.protocol}|${res.normalizedBaseUrl.trim()}|${trimmedKey}|${snapshot.secretKey.trim()}`;
      }
      const imgCount = res.imageModels?.length || 0;
      const vidCount = resolvedVideos?.length || 0;
      const extraNote = resolvedOthers.length ? ` · 另有 ${resolvedOthers.length} 个其他模型可选` : '';
      const summary = imgCount || vidCount
        ? `已${mode === 'auto' ? '自动' : ''}填入生图 ${imgCount} 个、生视频 ${vidCount} 个${extraNote}`
        : `拉取到 ${res.total || 0} 个模型（均在其他模型列表，可展开点选加入）`;
      setAutoFetchStatus({ kind: 'done', text: summary });
      if (mode === 'manual') {
        pushToast(`共拉取 ${res.total || 0} 个模型：识别生图 ${imgCount} 个、生视频 ${vidCount} 个`, 'success');
      }
    } catch (err: any) {
      if (reqSeq !== fetchSeqRef.current) return;
      const msg = err?.message || '该渠道暂不支持自动拉取模型列表，请手动填写模型 ID';
      setAutoFetchStatus({
        kind: 'error',
        text: mode === 'auto' && !/401|403|拒绝|密钥/.test(msg) ? `暂未能自动拉取模型（${msg}），可核对后点「拉取模型」或手动填写` : msg,
      });
      if (mode === 'manual') {
        pushToast(msg, 'error');
      }
    } finally {
      if (reqSeq === fetchSeqRef.current) setFetchingModels(false);
    }
  };

  const handleFetchModels = () =>
    runFetchModels('manual', {
      id: draft.id,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      secretKey: draft.secretKey,
      hasApiKey: draft.hasApiKey,
    });

  useEffect(() => {
    if (!editing || saving) return;
    if (!supportsModelDiscovery(draft.protocol)) return;
    if (suggestedBase) return;
    const trimmedBase = draft.baseUrl.trim();
    const trimmedKey = draft.apiKey.trim();
    if (!looksLikeApiBaseUrl(trimmedBase)) return;

    const keyOptional = draft.protocol === 'tela';
    const savedProvider = draft.id ? providers.find((p) => p.id === draft.id) : undefined;
    const baseChanged = Boolean(savedProvider && savedProvider.baseUrl.trim() !== trimmedBase);
    const hasExistingModels = Boolean(draft.imageModelsText.trim() || draft.videoModelsText.trim());
    if (draft.id && !trimmedKey && !baseChanged && hasExistingModels) return;
    if (!keyOptional) {
      const canUseSavedKey = Boolean(draft.hasApiKey && (baseChanged || !hasExistingModels));
      if (!canUseSavedKey && trimmedKey.length < 8) return;
    }
    if (modelsManualEditRef.current && hasExistingModels) return;

    const sig = `${draft.id || 'new'}|${draft.protocol}|${trimmedBase}|${trimmedKey}|${draft.secretKey.trim()}`;
    if (sig === lastAutoFetchSigRef.current) return;

    const timer = window.setTimeout(() => {
      lastAutoFetchSigRef.current = sig;
      void runFetchModels('auto', {
        id: draft.id,
        protocol: draft.protocol,
        baseUrl: trimmedBase,
        apiKey: trimmedKey,
        secretKey: draft.secretKey,
        hasApiKey: draft.hasApiKey,
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [editing, saving, draft.id, draft.protocol, draft.baseUrl, draft.apiKey, draft.secretKey, draft.hasApiKey, draft.imageModelsText, draft.videoModelsText, suggestedBase, providers]);

  const handleToggleEnabled = async (p: MediaApiProvider) => {
    try {
      await saveMediaApiProvider({ id: p.id, enabled: !p.enabled });
      pushToast(`${p.name} 已${!p.enabled ? '启用' : '停用'}`, 'info');
    } catch (err: any) {
      pushToast(err?.message || '切换失败', 'error');
    }
  };

  const handleDelete = async (p: MediaApiProvider) => {
    if (!window.confirm(`确定删除商业 API 渠道「${p.name}」？`)) return;
    try {
      await deleteMediaApiProvider(p.id);
      pushToast(`已删除「${p.name}」`, 'info');
    } catch (err: any) {
      pushToast(err?.message || '删除失败', 'error');
    }
  };

  const changeConcurrency = async (next: number) => {
    const clamped = Math.max(1, Math.min(8, next));
    try {
      await setMediaApiConcurrency(clamped);
      pushToast(`商业 API 并发数已设为 ${clamped}`, 'success');
    } catch (err: any) {
      pushToast(err?.message || '更新并发数失败', 'error');
    }
  };

  const protocolLabel = (id: string) => mediaApiProtocols.find((p) => p.id === id)?.label || id;

  return (
    <div className="flex h-full flex-col overflow-hidden text-zinc-100">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/15 border border-amber-400/25 text-amber-300">
            <Zap className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="text-[13px] font-semibold text-white">商业 API · 生图与视频</div>
            <button type="button" onClick={() => window.dispatchEvent(new Event('studio-api-settings'))}
              className="text-[11px] text-sky-300 hover:text-sky-200">
              配置对话与提示词 API →
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSidebarTab(null)}
          className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

<div className="shrink-0 border-b border-white/[.07] px-4 py-2">
<AdvancedOptions area="api-capacity" label="商业并发" summary={`同时运行 ${queueConcurrency.apiRunning} / ${queueConcurrency.apiMax} 个商业任务`}>
      {/* Global Concurrency Control */}
      <div className="rounded-lg bg-white/[0.02] p-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-zinc-100">
              <span>API 并发数</span>
              <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200 tabular-nums">
                运行 {queueConcurrency.apiRunning} / {queueConcurrency.apiMax}
              </span>
            </div>
            <div className="text-[10.5px] text-zinc-500">本地 ComfyUI 保持单卡串行，商业 API 独立多并发</div>
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/30 p-0.5">
            <button
              type="button"
              disabled={queueConcurrency.apiMax <= 1}
              onClick={() => changeConcurrency(queueConcurrency.apiMax - 1)}
              className="grid h-6 w-6 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              title="减少并发"
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-6 text-center text-[12px] font-semibold tabular-nums text-amber-300">
              {queueConcurrency.apiMax}
            </span>
            <button
              type="button"
              disabled={queueConcurrency.apiMax >= 8}
              onClick={() => changeConcurrency(queueConcurrency.apiMax + 1)}
              className="grid h-6 w-6 place-items-center rounded-lg text-zinc-300 hover:bg-white/10 disabled:opacity-30"
              title="增加并发（最高 8）"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
</AdvancedOptions>
</div>

      {/* Scroll Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {/* Quick Add Preset Grid */}
        {!editing && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>选择服务商，或自定义添加中转站</span>
              <button
                type="button"
                onClick={() => {
                  resetAutoFetch();
                  setDraft(EMPTY_DRAFT);
                  setEditing(true);
                }}
                className="flex items-center gap-1 text-amber-300 hover:text-amber-200"
              >
                <Plus className="h-3 w-3" /> 自定义添加
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {mediaApiPresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => openPreset(preset)}
                  className="flex flex-col items-start rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 text-left transition hover:border-amber-400/40 hover:bg-amber-500/[0.08]"
                >
                  <span className="truncate w-full text-[11.5px] font-medium text-zinc-100">{preset.name}</span>
                  <span className="mt-0.5 text-[10px] text-zinc-500">
                    图 {preset.imageModels.length} · 视 {preset.videoModels.length}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Add / Edit Provider Form */}
        {editing && (
          <div className="rounded-2xl border border-amber-400/25 bg-[#121216]/95 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-amber-200">
                {draft.id ? '编辑商业 API 渠道' : '添加商业 API 渠道'}
              </span>
              <button
                type="button"
                onClick={() => {
                  resetAutoFetch();
                  setEditing(false);
                  setDraft(EMPTY_DRAFT);
                }}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                取消
              </button>
            </div>

<p className="text-xs leading-5 text-zinc-400">{draft.protocol === 'tela' ? '填写本地服务地址，确认模型后保存。' : '填写接口地址和密钥，核对下方的模型列表后保存。'}</p>
            <div className="space-y-1">
              <label className="text-[11px] text-zinc-400">渠道名称</label>
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="例如：我的可灵 / 火山即梦 / 常用中转站"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/60"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-zinc-400">接口协议</label>
              <select
                value={draft.protocol}
                onChange={(e) => editConnection({ ...draft, protocol: e.target.value as MediaApiProtocol,
                  discovered: undefined, discoveredImages: undefined, otherModels: undefined,
                  relayStyle: undefined, videoFormat: 'auto', happyWanFormat: 'auto' })}
                className="w-full rounded-lg border border-white/10 bg-[#1a1a20] px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/60"
              >
                {mediaApiProtocols.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-zinc-500">
                {mediaApiProtocols.find((p) => p.id === draft.protocol)?.desc}
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-zinc-400">Base URL（接口地址）</label>
              <input
                value={draft.baseUrl}
                onChange={(e) => editConnection({ ...draft, baseUrl: e.target.value, discovered: undefined, discoveredImages: undefined, otherModels: undefined, relayStyle: undefined, happyWanFormat: 'auto', videoFormat: 'auto' })}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="https://中转站域名/v1（直接填域名也会自动补齐 /v1）"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/60"
              />
              {suggestedBase ? (
                <div role="alert" className="text-[11px] text-amber-300">
                  这是密钥管理页，请核对站内的 API 地址。
                  <button type="button" className="break-all text-sky-300 hover:underline"
                    onClick={() => editConnection({ ...draft, baseUrl: suggestedBase, discovered: undefined, discoveredImages: undefined, otherModels: undefined, relayStyle: undefined, happyWanFormat: 'auto', videoFormat: 'auto' })}>
                    改为 {suggestedBase}
                  </button>
                </div>
              ) : draft.protocol === 'openai_compat' && (
                <p className="text-[10.5px] text-zinc-400">中转站请填写它提供的 API 地址，再用「拉取模型」核对分组权限。</p>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>
                  {draft.protocol === 'tela'
                    ? 'API Key（本地 tela serve 可留空）'
                    : draft.protocol === 'kling'
                      ? 'API Key / AccessKey'
                      : 'API Key（仅存本机，不回传明文）'}
                </span>
                {draft.hasApiKey && <span className="text-emerald-300">已存 {draft.apiKeyPreview}</span>}
              </div>
              <input
                type="password"
                value={draft.apiKey}
                onChange={(e) => editConnection({ ...draft, apiKey: e.target.value, discovered: undefined, discoveredImages: undefined, otherModels: undefined })}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={
                  draft.hasApiKey
                    ? '留空保持已保存密钥不变'
                    : draft.protocol === 'tela'
                      ? '本地免 Key 可留空；若启动带 --api-key 再填'
                      : draft.keyHint || '粘贴 API Key'
                }
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/60"
              />
            </div>

            {draft.protocol === 'tela' && (
              <div className="rounded-xl border border-sky-400/20 bg-sky-500/[0.07] px-2.5 py-2 text-[10.5px] leading-relaxed text-sky-100/90 space-y-1">
                <div className="font-medium text-sky-200">Tela 本地启动命令参考（无需启动 ComfyUI）</div>
                <code className="block break-all rounded bg-black/40 px-2 py-1 font-mono text-[10px] text-sky-200 select-text">
                  tela serve --checkpoint 模型.safetensors --quant dit=int8 --listen 127.0.0.1:8765
                </code>
                <div className="text-[10px] text-zinc-400">
                  指向 127.0.0.1 时自动与本地 ComfyUI 共享单卡显存互斥锁，切换引擎自动调 <code className="text-zinc-300">/free</code> 释放显存；填远程云端地址则自动进入多并发池。
                </div>
              </div>
            )}

            {draft.protocol === 'kling' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span>SecretKey（官方 AK/SK 自动签 JWT；中转站留空）</span>
                  {draft.hasSecretKey && <span className="text-emerald-300">已存 {draft.secretKeyPreview}</span>}
                </div>
                <input
                  type="password"
                  value={draft.secretKey}
                  onChange={(e) => editConnection({ ...draft, secretKey: e.target.value })}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder={draft.hasSecretKey ? '留空保持已存 SecretKey' : '可灵官方 SecretKey（可选）'}
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-[12px] text-white outline-none focus:border-amber-400/60"
                />
              </div>
            )}

            {draft.protocol === 'openai_compat' && (
<AdvancedOptions area="api-upload" label="视频传图" summary={'视频传图 · ' + (draft.videoFormat && draft.videoFormat !== 'auto' ? ({multipart:'文件直传',json_images:'多图内联',images:'公网临时链接',legacy_frames:'传统首尾帧'})[draft.videoFormat] : draft.happyWanFormat === 'images' ? '已指定公网链接' : '自动适配')} active={!!(draft.videoFormat && draft.videoFormat !== 'auto') || draft.happyWanFormat === 'images'}>
              <div className="space-y-1 text-[11px] text-zinc-400">
                <label className="flex items-center justify-between gap-2">
                  <span>视频传图兼容模式</span>
                  <select
                    value={draft.videoFormat || 'auto'}
                    onChange={(e) => setDraft({ ...draft, videoFormat: e.target.value as MediaApiVideoFormat, happyWanFormat: 'auto' })}
                    className="rounded-lg border border-white/10 bg-zinc-900 px-2 py-1.5 text-zinc-200"
                  >
                    <option value="auto">自动适配（推荐 · 自动识别中转站）</option>
                    <option value="multipart">标准文件直传（New-API / OpenAI 通用）</option>
                    <option value="json_images">多图内联直传（Seedance / 聚合扁平接口）</option>
                    <option value="images">公网临时链接（HappyWan 等仅收图片链接）</option>
                    <option value="legacy_frames">传统首尾帧（旧版单图/双图中转）</option>
                  </select>
                </label>
                <p className="text-[10.5px] text-zinc-500">
                  自动识别仅供参考。请按渠道文档选择格式，未分类的模型可手动加入。趣途可灵 4.5 480P 30 秒优先直传，不使用第三方图床。
                </p>
              </div>
</AdvancedOptions>
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-zinc-400">模型列表 · 每行一个模型 ID</span>
              {(draft.protocol === 'tela' || draft.protocol === 'openai_compat' || draft.protocol === 'gemini' || draft.protocol === 'volcengine_ark') && (
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={handleFetchModels}
                  className="flex items-center gap-1 rounded-md border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 text-[10.5px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  {fetchingModels ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  拉取模型
                </button>
              )}
            </div>

            {autoFetchStatus && (
              <div
                role="status"
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10.5px] ${
                  autoFetchStatus.kind === 'loading'
                    ? 'border-sky-400/25 bg-sky-500/[0.08] text-sky-200'
                    : autoFetchStatus.kind === 'done'
                      ? 'border-emerald-400/25 bg-emerald-500/[0.08] text-emerald-200'
                      : 'border-amber-400/25 bg-amber-500/[0.08] text-amber-200'
                }`}
              >
                {autoFetchStatus.kind === 'loading' ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                ) : autoFetchStatus.kind === 'done' ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                ) : (
                  <XCircle className="h-3 w-3 shrink-0" />
                )}
                <span className="min-w-0 break-words">{autoFetchStatus.text}</span>
              </div>
            )}

<p className="text-[11px] leading-4 text-zinc-400">可直接填写模型 ID。需要改显示名时，写成「模型 ID | 显示名」。</p>
            <div className="space-y-1">
              <label className="flex items-center gap-1 text-[11px] text-sky-300">
                <ImageIcon className="h-3 w-3" /> 生图模型
              </label>
              <textarea
                rows={3}
                value={draft.imageModelsText}
                onChange={(e) => {
                  const val = e.target.value;
                  invalidateDiscovery();
                  modelsManualEditRef.current = Boolean(val.trim() || draft.videoModelsText.trim());
                  setDraft({ ...draft, imageModelsText: val });
                }}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={'gpt-image-1 | GPT-Image-1\ngemini-2.5-flash-image | Nano Banana'}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 outline-none focus:border-sky-400/60"
              />
            </div>

            <div className="space-y-1">
              <label className="flex items-center gap-1 text-[11px] text-violet-300">
                <Film className="h-3 w-3" /> 生视频模型
              </label>
              <textarea
                rows={3}
                value={draft.videoModelsText}
                onChange={(e) => {
                  const val = e.target.value;
                  invalidateDiscovery();
                  modelsManualEditRef.current = Boolean(val.trim() || draft.imageModelsText.trim());
                  setDraft({ ...draft, videoModelsText: val });
                }}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={'kling-v2-master | 可灵 2.0 Master\nveo-3.0-generate-001 | Google Veo 3'}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-[11px] text-zinc-100 outline-none focus:border-violet-400/60"
              />
            </div>

            {!!draft.otherModels?.length && (
              <details className="rounded-xl border border-white/10 bg-black/30 px-2.5 py-1.5 text-[11px] text-zinc-400">
                <summary className="cursor-pointer text-amber-200">
                  其他已拉取模型 ({draft.otherModels.length}) · 点选加入生图或视频
                </summary>
                <div className="mt-1.5 max-h-36 overflow-y-auto space-y-1">
                  {draft.otherModels.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-1.5 rounded bg-white/[0.03] px-2 py-1">
                      <span className="truncate font-mono text-[10.5px] text-zinc-200" title={m.id}>{m.id}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => appendModelLine('image', m)}
                          className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/25"
                        >
                          +生图
                        </button>
                        <button
                          type="button"
                          onClick={() => appendModelLine('video', m)}
                          className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300 hover:bg-violet-500/25"
                        >
                          +视频
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!!suggestedBase || !!testingId || fetchingModels || saving}
                onClick={() =>
                  handleTest({
                    id: draft.id,
                    protocol: draft.protocol,
                    baseUrl: draft.baseUrl,
                    videoModels: parseModelsText(draft.videoModelsText),
                    imageModels: parseModelsText(draft.imageModelsText),
                    ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
                    ...(draft.secretKey.trim() ? { secretKey: draft.secretKey.trim() } : {}),
                  }, true)
                }
                className="flex h-8 items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-[11.5px] text-zinc-200 hover:bg-white/10 disabled:opacity-50"
              >
                {testingId === '__draft__' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
                测连通
              </button>
              <button
                type="button"
                disabled={saving || !!suggestedBase || fetchingModels}
                onClick={handleSave}
                className="flex h-8 flex-1 items-center justify-center gap-1 rounded-xl bg-amber-400 text-[12px] font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                保存渠道
              </button>
            </div>
          </div>
        )}

        {/* Saved Providers List */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>已配置渠道 ({enabledCount}/{providers.length} 启用)</span>
          </div>

          {providers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-6 text-center text-[11.5px] text-zinc-400">
              <p className="text-zinc-200 font-medium">还没有配置商业 API 渠道</p>
              <p className="mt-1 leading-relaxed text-[11px] text-zinc-500">
                点上方任一模板填入 API Key，图片和视频节点的模型菜单就会自动多出「商业闭源 API」分组，无需开 ComfyUI 也能直接多并发出图出片。
              </p>
            </div>
          ) : (
            providers.map((p) => {
              const fb = editing && draft.id === p.id ? undefined : testFeedback[p.id];
              return (
                <div
                  key={p.id}
                  className={`rounded-2xl border p-3 transition ${
                    p.enabled
                      ? 'border-white/[0.1] bg-white/[0.04]'
                      : 'border-white/[0.05] bg-white/[0.015] opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${p.enabled ? 'bg-amber-400' : 'bg-zinc-600'}`} />
                        <span className="truncate text-[12.5px] font-semibold text-white">{p.name}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-zinc-400">{protocolLabel(p.protocol)}</div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">{p.baseUrl}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleEnabled(p)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        p.enabled ? 'bg-amber-400' : 'bg-white/15'
                      }`}
                      title={p.enabled ? '点击停用' : '点击启用'}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-zinc-950 shadow transition-transform ${
                          p.enabled ? 'translate-x-4' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
                      生图 {p.imageModels?.length || 0}
                    </span>
                    <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300">
                      视频 {p.videoModels?.length || 0}
                    </span>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-zinc-400">
                      {p.hasApiKey ? `Key ${p.apiKeyPreview}` : p.protocol === 'tela' ? '本地免 Key' : '未填 Key'}
                    </span>
                    {p.protocol === 'tela' && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                        {/\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(p.baseUrl || '') ? '本机 GPU 串行' : '远程多并发'}
                      </span>
                    )}
                  </div>

                  {(!!p.videoModels?.length||!!p.imageModels?.length)&&<details className="mt-2 text-xs text-zinc-400">
                    <summary className="cursor-pointer text-sky-300">模型能力与最近调用</summary>
                    <div className="max-h-60 overflow-y-auto">
                    {p.imageModels?.map(model=>{
                      const cap = {openai_compat:8,volcengine_ark:1,kling:1,dashscope_wan:0,minimax_hailuo:0,
                        gemini:/^imagen/i.test(model.id)?0:6,tela:6}[p.protocol];
                      const limit = p.protocol === 'openai_compat' ? (model.maxReferences ?? cap) : Math.min(cap,model.maxReferences??cap);
                      return <section key={'img:'+model.id} className="py-2 border-b border-white/5 leading-5 break-words">
                        <b className="text-zinc-200">图片 · {model.label||model.id}</b>
                        <div>{limit?'画布最多发送 '+limit+' 张参考图':'画布仅发送文字'} · {model.resolutions?.join('/')||'分辨率未声明'}</div>
                        <div>最近调用 · {recentStatus('api:'+p.id+':'+model.id,'image')}</div>
                      </section>
                    })}
                    {p.videoModels?.map(model=>{
                      const preset='api:'+p.id+':'+model.id;
                      const hosted=qutuVideo(preset,mediaApiConfig);
                      const rule=videoPolicy(preset,mediaApiConfig,model.resolutions?.[0]);
                      const limits=model.maxDurationByResolution;
                      return <section key={model.id} className="py-2 border-b border-white/5 leading-5 break-words">
                        <b className="text-zinc-200">视频 · {model.label||model.id}</b>
                        <div>{limits?Object.entries(limits).map(([k,v])=>(k==='default'?'其他':k)+' '+v+'秒').join(' / '):
                          (rule.detected||rule.local?'上限 ':'未声明，画布上限 ')+rule.limit+' 秒'} · {model.resolutions?.join('/')||'分辨率未声明'}</div>
                        <div>{model.modes?.join(' / ')||'模式未声明'} · {model.maxReferences!=null?'最多 '+model.maxReferences+' 张':hosted?'多图参考':p.protocol==='tela'?'最多 6 张':'按首尾帧发送'}</div>
                        <div>{hosted?'需公网链接 · 临时托管须确认':p.protocol==='tela'?'本地路径或上传':'画布发送图片数据'} · {model.pricePerSecond?'¥'+model.pricePerSecond+'/秒':rule.local?'本机算力':'单价未声明'}</div>
                        <div>有订单号可续查 · {p.protocol==='tela'?'支持请求停止':'停止等待不代表云端取消'}</div>
                        <div>最近调用 · {recentStatus(preset,'video')}</div>
                      </section>
                    })}</div>
                    <p>拉取模型后更新。连通测试不代表有生成权限。</p>
                  </details>}
                  {fb && (
                    <div
                      className={`mt-2 flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] ${
                        fb.ok ? 'bg-emerald-500/12 text-emerald-300' : 'bg-rose-500/12 text-rose-300'
                      }`}
                    >
                      {fb.ok ? <CheckCircle2 className="h-3 w-3 shrink-0" /> : <XCircle className="h-3 w-3 shrink-0" />}
                      <span className="truncate">{fb.text}</span>
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!!testingId || saving}
                      onClick={() => handleTest({ id: p.id, protocol: p.protocol, baseUrl: p.baseUrl })}
                      className="flex h-7 flex-1 items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                    >
                      {testingId === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plug className="h-3 w-3" />}
                      测连通
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="flex h-7 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 text-[11px] text-zinc-200 hover:bg-white/10"
                    >
                      <Pencil className="h-3 w-3" /> 编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p)}
                      className="grid h-7 w-7 place-items-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-400 hover:border-rose-400/30 hover:bg-rose-500/15 hover:text-rose-300"
                      title="删除渠道"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
