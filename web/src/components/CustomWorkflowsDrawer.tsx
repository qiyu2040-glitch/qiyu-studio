import {Health,ModelIndex} from './LocalStudio';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanelLeftClose,
  Upload,
  Download,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Image as ImageIcon,
  Play,
  HelpCircle,
  Sparkles,
  FileJson,
  PackageOpen,
  ChevronDown,
  ChevronUp,
  Wrench,
  Loader2,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Link2,
  FolderInput,
  ScanSearch,
  RefreshCw,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import type {
  CustomWorkflowFieldMap,
  CustomWorkflowItem,
  CustomWorkflowMappings,
  CustomWorkflowNodeSummary,
  RemoteComfyWorkflowItem,
  WorkflowDepsReport,
} from '../types/canvas';

interface DraftState {
  id?: string;
  kind: 'image' | 'video';
  label: string;
  tag: string;
  desc: string;
  defaultSteps: number;
  promptGraph?: unknown;
  nodes: CustomWorkflowNodeSummary[];
  mappings: CustomWorkflowMappings;
}

const MAPPING_FIELDS: Array<{
  key: keyof CustomWorkflowMappings;
  label: string;
  hint: string;
  preferType?: 'string' | 'number';
}> = [
  { key: 'prompt', label: '正向提示词', hint: '画布文本 / Skill 润色将注入此字段', preferType: 'string' },
  { key: 'negativePrompt', label: '负向提示词 (可选)', hint: '留空则保持原 JSON 内置负向词', preferType: 'string' },
  { key: 'firstFrame', label: '首帧 / 主参考图 (可选)', hint: '对应 LoadImage.image，自动上传连线图', preferType: 'string' },
  { key: 'lastFrame', label: '尾帧 / 参考图2 (可选)', hint: '第二张 LoadImage.image', preferType: 'string' },
  { key: 'seed', label: '随机种子 (可选)', hint: '抽卡/批量生图时自动分配不同种子', preferType: 'number' },
  { key: 'steps', label: '采样步数 (可选)', hint: '与节点高级参数 steps 同步', preferType: 'number' },
  { key: 'width', label: '画面宽度 (可选)', hint: '不映射则沿用 JSON 原固定分辨率', preferType: 'number' },
  { key: 'height', label: '画面高度 (可选)', hint: '不映射则沿用 JSON 原固定分辨率', preferType: 'number' },
  { key: 'refAudio', label: '参考音频 (可选)', hint: '对应 LoadAudio.audio', preferType: 'string' },
];

function encodeMapValue(m?: CustomWorkflowFieldMap | null): string {
  if (!m || !m.nodeId || !m.field) return '';
  return `${m.nodeId}::${m.field}`;
}

function decodeMapValue(val: string): CustomWorkflowFieldMap | null {
  if (!val) return null;
  const idx = val.indexOf('::');
  if (idx <= 0) return null;
  return { nodeId: val.slice(0, idx), field: val.slice(idx + 2) };
}

export const CustomWorkflowsDrawer: React.FC = () => {
  const customWorkflows = useStudioStore((s) => s.customWorkflows);
  const refreshCustomWorkflows = useStudioStore((s) => s.refreshCustomWorkflows);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const nodes = useStudioStore((s) => s.nodes);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);
  const addNode = useStudioStore((s) => s.addNode);
  const updateNode = useStudioStore((s) => s.updateNode);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video'>('all');
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [detectOpen, setDetectOpen] = useState(false);
  const [detectLoading, setDetectLoading] = useState(false);
  const [detectedWorkflows, setDetectedWorkflows] = useState<RemoteComfyWorkflowItem[]>([]);
  const [detectSourceLabel, setDetectSourceLabel] = useState('');
  const [importingRemotePath, setImportingRemotePath] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [showAdvancedMap, setShowAdvancedMap] = useState(false);
  const [saving, setSaving] = useState(false);
  const [depsById, setDepsById] = useState<Record<string, WorkflowDepsReport>>({});
  const [checkingDepsId, setCheckingDepsId] = useState<string | null>(null);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [downloadingModelKey, setDownloadingModelKey] = useState<string | null>(null);
  const [uploadingModelKey, setUploadingModelKey] = useState<string | null>(null);
  const [urlInputKey, setUrlInputKey] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState('');
  const [probedUrlSize, setProbedUrlSize] = useState<{
    url: string;
    loading: boolean;
    sizeLabel: string | null;
  } | null>(null);

  useEffect(() => {
    const clean = urlDraft.trim();
    if (!urlInputKey || !/^https:\/\/.+\..+/i.test(clean)) {
      setProbedUrlSize(null);
      return;
    }
    let cancelled = false;
    setProbedUrlSize({ url: clean, loading: true, sizeLabel: null });
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.probeCustomWorkflowModelSize(clean);
        if (!cancelled) {
          setProbedUrlSize({ url: clean, loading: false, sizeLabel: res.sizeLabel || null });
        }
      } catch {
        if (!cancelled) setProbedUrlSize({ url: clean, loading: false, sizeLabel: null });
      }
    }, 420);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [urlDraft, urlInputKey]);

  const apiFileRef = useRef<HTMLInputElement>(null);
  const packFileRef = useRef<HTMLInputElement>(null);
  const modelFileRef = useRef<HTMLInputElement>(null);
  const pendingModelTargetRef = useRef<{
    wf: CustomWorkflowItem;
    model: WorkflowDepsReport['missingModels'][number];
  } | null>(null);

  const selectedNode = useMemo(() => {
    if (selectedNodeIds.length !== 1) return null;
    return nodes.find((n) => n.id === selectedNodeIds[0]) || null;
  }, [nodes, selectedNodeIds]);

  const filteredWorkflows = useMemo(() => {
    if (kindFilter === 'all') return customWorkflows;
    return customWorkflows.filter((w) => w.kind === kindFilter);
  }, [customWorkflows, kindFilter]);

  const analyzeAndOpenDraft = async (rawObj: unknown, suggestedName?: string) => {
    try {
      const res = await api.analyzeCustomWorkflow(rawObj);
      const a = res.analysis;
      const effectiveGraph = res.promptGraph ?? rawObj;
      setDraft({
        kind: a.kind,
        label: (suggestedName || '').replace(/\.json$/i, '').slice(0, 40) || (a.kind === 'video' ? '我的视频工作流' : '我的生图工作流'),
        tag: '自定义',
        desc: res.convertedFromUi
          ? `自动转换自 ComfyUI 画布 JSON（${a.nodeCount} 个节点）`
          : `导入自 ComfyUI API JSON（${a.nodeCount} 个节点）`,
        defaultSteps: a.defaultSteps || 20,
        promptGraph: effectiveGraph,
        nodes: a.nodes,
        mappings: a.mappings,
      });
      setPasteMode(false);
      setPasteText('');
      setShowAdvancedMap(false);
      if (res.missingNodes && res.missingNodes.length > 0) {
        pushToast(
          `已自动转换并解析 ${a.nodeCount} 个节点（注意：当前 ComfyUI 缺少 ${res.missingNodes.length} 个插件节点：${res.missingNodes.slice(0, 3).join(', ')}）`,
          'info'
        );
      } else {
        pushToast(
          res.convertedFromUi
            ? `已自动将普通 ComfyUI 画布 JSON 转为 API 格式并识别 ${a.nodeCount} 个节点！`
            : `解析成功！已自动识别 ${a.nodeCount} 个节点并智能匹配输入端口`,
          'success'
        );
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleScanComfyWorkflows = async (openPanel = true) => {
    if (openPanel) setDetectOpen(true);
    setDetectLoading(true);
    try {
      const res = await api.listRemoteComfyWorkflows();
      setDetectedWorkflows(res.workflows || []);
      setDetectSourceLabel(
        res.connected
          ? `${res.mode === 'cloud' ? '云端' : '本地'} · ${res.activeProfileName || res.baseUrl}`
          : 'ComfyUI 未连接'
      );
      if (!res.connected) {
        pushToast('当前未连接本地或云端 ComfyUI，请先启动或连接算力节点', 'info');
      } else if (res.workflows.length === 0) {
        pushToast('未在当前 ComfyUI 的 workflows 目录检测到已保存工作流，可点上方导入 JSON / PNG', 'info');
      } else {
        pushToast(`已自动检测到 ${res.workflows.length} 个 ComfyUI 工作流`, 'success');
      }
    } catch (err) {
      pushToast(`扫描失败: ${(err as Error).message}`, 'error');
    } finally {
      setDetectLoading(false);
    }
  };

  const handleImportDetectedWorkflow = async (item: RemoteComfyWorkflowItem, mode: 'save' | 'analyze') => {
    setImportingRemotePath(item.path);
    try {
      const res = await api.importRemoteComfyWorkflow({ path: item.path, mode });
      if (mode === 'analyze' && res.analysis) {
        const a = res.analysis;
        setDraft({
          kind: a.kind,
          label: res.suggestedLabel || item.name,
          tag: 'ComfyUI检测',
          desc: `自动检测自 ComfyUI：${item.path}（${a.nodeCount} 个节点）`,
          defaultSteps: a.defaultSteps || 20,
          promptGraph: res.promptGraph,
          nodes: a.nodes,
          mappings: a.mappings,
        });
        setDetectOpen(false);
        setShowAdvancedMap(true);
        pushToast(`已读取「${item.name}」，确认端口映射后点保存即可`, 'success');
      } else {
        await refreshCustomWorkflows();
        await handleScanComfyWorkflows(false);
        pushToast(`已一键导入「${res.workflow?.label || item.name}」！`, 'success');
      }
    } catch (err) {
      pushToast(`导入失败: ${(err as Error).message}`, 'error');
    } finally {
      setImportingRemotePath(null);
    }
  };

  const handleApiJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = /[.]png$/i.test(f.name)?await pngGraph(f):await f.text();
      const parsed = JSON.parse(text);
      // If user accidentally picked a share pack here, import it seamlessly!
      if (parsed?.format === 'qiyu-studio-workflow-pack' && Array.isArray(parsed.workflows)) {
        const res = await api.importCustomWorkflowPack(parsed);
        await refreshCustomWorkflows();
        pushToast(`检测到工作流分享包，已一键导入 ${res.count} 套自定义工作流！`, 'success');
      } else {
        await analyzeAndOpenDraft(parsed, f.name);
      }
    } catch (err) {
      pushToast(`读取工作流失败: ${(err as Error).message}`, 'error');
    }
    e.target.value = '';
  };

  const handlePackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const text = await f.text();
      const parsed = JSON.parse(text);
      const res = await api.importCustomWorkflowPack(parsed);
      await refreshCustomWorkflows();
      pushToast(`已导入分享包中的 ${res.count} 套工作流，展开节点模型菜单即可切换！`, 'success');
    } catch (err) {
      pushToast(`导入分享包失败: ${(err as Error).message}`, 'error');
    }
    e.target.value = '';
  };

  const handleSaveDraft = async () => {
    if (!draft) return;
    if (!draft.label.trim()) {
      pushToast('请填写工作流名称', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.saveCustomWorkflow({
        id: draft.id,
        kind: draft.kind,
        label: draft.label.trim(),
        tag: draft.tag.trim() || '自定义',
        desc: draft.desc.trim(),
        defaultSteps: draft.defaultSteps,
        mappings: draft.mappings,
        promptGraph: draft.promptGraph,
      });
      await refreshCustomWorkflows();
      setDraft(null);
      pushToast(`已保存「${draft.label.trim()}」，在画布节点模型下拉框中即可一键切换！`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditWorkflow = (wf: CustomWorkflowItem) => {
    setDraft({
      id: wf.id,
      kind: wf.kind,
      label: wf.label,
      tag: wf.tag,
      desc: wf.desc,
      defaultSteps: wf.defaultSteps,
      nodes: wf.nodes || [],
      mappings: { ...(wf.mappings || {}) },
    });
    setShowAdvancedMap(true);
  };

  const handleDeleteWorkflow = async (wf: CustomWorkflowItem) => {
    try {
      await api.deleteCustomWorkflow(wf.id);
      await refreshCustomWorkflows();
      pushToast(`已删除自定义工作流「${wf.label}」`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleCheckDeps = async (wf: CustomWorkflowItem) => {
    setCheckingDepsId(wf.id);
    try {
      const res = await api.inspectCustomWorkflowDeps(wf.id);
      setDepsById((prev) => ({ ...prev, [wf.id]: res.report }));
      const pCnt = res.report.missingPlugins.length;
      const mCnt = res.report.missingModels.length;
      if (pCnt === 0 && res.report.unmappedNodes.length === 0 && mCnt === 0) {
        pushToast(`「${wf.label}」环境完整，插件与模型均已就绪！`, 'success');
      } else {
        pushToast(`检测到缺少 ${pCnt} 个插件、${mCnt} 个模型，可在卡片下方一键安装或下载`, 'info');
      }
    } catch (err) {
      pushToast(`检测失败: ${(err as Error).message}`, 'error');
    } finally {
      setCheckingDepsId(null);
    }
  };

  const handleInstallPlugins = async (wf: CustomWorkflowItem, repoUrls: string[]) => {
    if (!repoUrls.length) return;
    setInstallingId(wf.id);
    pushToast(`正在后台克隆并安装 ${repoUrls.length} 个缺失插件及 Python 依赖，请稍候…`, 'info');
    try {
      const res = await api.installCustomWorkflowPlugins(repoUrls);
      const okCount = res.results.filter((r) => r.status === 'installed' || r.status === 'already_exists').length;
      const failCount = res.results.length - okCount;
      pushToast(
        failCount === 0
          ? `已安装 ${okCount} 个插件到 ComfyUI/custom_nodes！请重启一次 ComfyUI 即可生效`
          : `完成 ${okCount} 个，失败 ${failCount} 个（请检查网络/Git 代理后重试）`,
        failCount === 0 ? 'success' : 'info'
      );
      await handleCheckDeps(wf);
    } catch (err) {
      pushToast(`安装失败: ${(err as Error).message}`, 'error');
    } finally {
      setInstallingId(null);
    }
  };

  const handleDownloadModel = async (
    wf: CustomWorkflowItem,
    m: WorkflowDepsReport['missingModels'][number],
    overrideUrl?: string
  ) => {
    const targetUrl = (overrideUrl || m.url || '').trim();
    if (!targetUrl) return;
    const key = `${wf.id}:${m.filename}`;
    setDownloadingModelKey(key);
    pushToast(`开始下载权重「${m.filename}」到 models/${m.targetDir}/…`, 'info');
    try {
      const res = await api.downloadCustomWorkflowModel({
        url: targetUrl,
        filename: m.filename,
        targetDir: m.targetDir,
      });
      setUrlInputKey(null);
      setUrlDraft('');
      pushToast(`权重「${res.filename}」(${res.sizeMB}MB) 已下载并归位！`, 'success');
      await handleCheckDeps(wf);
    } catch (err) {
      pushToast(`下载失败: ${(err as Error).message}`, 'error');
    } finally {
      setDownloadingModelKey(null);
    }
  };

  const triggerModelFileUpload = (
    wf: CustomWorkflowItem,
    model: WorkflowDepsReport['missingModels'][number]
  ) => {
    pendingModelTargetRef.current = { wf, model };
    modelFileRef.current?.click();
  };

  const handleModelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = pendingModelTargetRef.current;
    e.target.value = '';
    if (!file || !target) return;
    const { wf, model } = target;
    const key = `${wf.id}:${model.filename}`;
    setUploadingModelKey(key);
    pushToast(`正在将「${file.name}」归位到 models/${model.targetDir}/${model.filename}…`, 'info');
    try {
      const res = await api.uploadCustomWorkflowModel(file, model.targetDir, model.filename);
      pushToast(`权重已自动归位（${res.sizeMB}MB → models/${model.targetDir}/${res.filename}）`, 'success');
      await handleCheckDeps(wf);
    } catch (err) {
      pushToast(`归位失败: ${(err as Error).message}`, 'error');
    } finally {
      setUploadingModelKey(null);
      pendingModelTargetRef.current = null;
    }
  };

  const handleApplyOrSpawn = (wf: CustomWorkflowItem) => {
    if (selectedNode && selectedNode.kind === wf.kind) {
      updateNode(selectedNode.id, {
        modelPreset: wf.presetId,
        advanced: selectedNode.advanced
          ? { ...selectedNode.advanced, steps: wf.defaultSteps }
          : undefined,
      });
      pushToast(`已将当前节点切换为「${wf.label}」`, 'success');
      return;
    }

    const cx = (window.innerWidth / 2 - panX) / zoom - 150 + (nodes.length % 4) * 28;
    const cy = (window.innerHeight / 2 - panY) / zoom - 110 + (nodes.length % 4) * 24;
    const created = addNode(wf.kind, cx, cy, {
      title: wf.label,
      modelPreset: wf.presetId,
    });
    if (created.advanced) {
      updateNode(created.id, {
        advanced: { ...created.advanced, steps: wf.defaultSteps },
      });
    }
    pushToast(`已在画布新建「${wf.label}」${wf.kind === 'video' ? '视频' : '图片'}节点`, 'success');
    setSidebarTab(null);
  };

  const buildFieldOptions = (wfNodes: CustomWorkflowNodeSummary[], preferType?: 'string' | 'number') => {
    const list: Array<{ value: string; text: string }> = [];
    for (const n of wfNodes) {
      for (const inp of n.inputs) {
        if (preferType && inp.valueType !== preferType) continue;
        const preview =
          typeof inp.sample === 'string' && inp.sample.length > 0
            ? ` = "${inp.sample.slice(0, 18)}${inp.sample.length > 18 ? '…' : ''}"`
            : typeof inp.sample === 'number'
              ? ` = ${inp.sample}`
              : '';
        list.push({
          value: `${n.id}::${inp.field}`,
          text: `#${n.id} ${n.title} · ${inp.field}${preview}`,
        });
      }
    }
    return list;
  };

  return (
    <>
      <input
        ref={apiFileRef}
        type="file"
        accept=".json,.png,image/png,application/json"
        className="hidden"
        onChange={handleApiJsonFile}
      />
      <input
        ref={packFileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handlePackFile}
      />
      <input
        ref={modelFileRef}
        type="file"
        accept=".safetensors,.gguf,.ckpt,.pt,.pth,.bin,.onnx"
        className="hidden"
        onChange={handleModelFileSelected}
      />

      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="text-[13.5px] font-medium text-white">自定义工作流</span>
          <span className="rounded-full bg-sky-500/[0.18] px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
            {customWorkflows.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            title="如何从 ComfyUI 导出 API JSON"
            className={`rounded-lg p-1 transition-colors ${
              showGuide ? 'bg-sky-500/20 text-sky-300' : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <HelpCircle className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab(null)}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ModelIndex/>
      {/* Collapsible Fan Export Guide */}
      {showGuide && (
        <div className="mx-3 mt-2.5 rounded-xl border border-sky-400/25 bg-sky-500/10 p-2.5 text-[11px] leading-relaxed text-sky-100/90">
          <div className="mb-1 font-medium text-sky-200">如何导入你自己的 ComfyUI 工作流？</div>
          <div>1. <span className="text-white font-medium">普通画布 JSON & API JSON 均支持</span>！微信/网上拿到的 `.json` 直接点下方「导入工作流」或拖到画布里即可。</div>
          <div>2. 如导入普通画布 JSON，系统会自动向当前已连接的本地/云端 ComfyUI 读取节点定义并转为可执行 API 格式。</div>
          <div>3. 确认自动识别的提示词、首尾帧、种子端口后点保存，即可在画布节点模型下拉框一键切换！</div>
        </div>
      )}

      {/* Primary Action Toolbar */}
      {!draft && (
        <div className="space-y-2 border-b border-white/[0.06] px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => apiFileRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500/[0.22] border border-sky-400/35 px-2.5 py-2 text-[12px] font-medium text-sky-100 hover:bg-sky-500/[0.32] transition-colors"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>手动导入 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => setPasteMode((v) => !v)}
              title="直接粘贴 ComfyUI API JSON 文本"
              className={`flex items-center justify-center gap-1 rounded-xl border px-2.5 py-2 text-[11.5px] transition-colors ${
                pasteMode
                  ? 'border-sky-400/50 bg-sky-500/[0.18] text-sky-200'
                  : 'border-white/[0.09] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
              }`}
            >
              <FileJson className="h-3.5 w-3.5" />
              <span>粘贴</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              if (detectOpen) {
                setDetectOpen(false);
              } else {
                handleScanComfyWorkflows(true);
              }
            }}
            className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
              detectOpen
                ? 'border-violet-400/50 bg-violet-500/20 text-violet-100'
                : 'border-violet-400/30 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20'
            }`}
          >
            {detectLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
            <span>自动检测当前 ComfyUI 工作流（本地 / 云端）</span>
          </button>

          {detectOpen && (
            <div className="rounded-xl border border-violet-400/25 bg-black/40 p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-1 text-[10px] text-zinc-400">
                <span className="truncate">{detectSourceLabel || '扫描 ComfyUI workflows 目录'}</span>
                <button
                  type="button"
                  disabled={detectLoading}
                  onClick={() => handleScanComfyWorkflows(true)}
                  className="flex shrink-0 items-center gap-0.5 text-sky-300 hover:text-sky-200 disabled:opacity-50"
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${detectLoading ? 'animate-spin' : ''}`} />
                  <span>刷新</span>
                </button>
              </div>
              {detectLoading ? (
                <div className="py-2 text-center text-[10.5px] text-zinc-400">正在探测工作流…</div>
              ) : detectedWorkflows.length === 0 ? (
                <div className="py-1.5 text-[10.5px] text-zinc-400">
                  暂未检测到已保存的 `.json` 工作流，可点上方「手动导入 JSON」或先在 ComfyUI 中保存工作流。
                </div>
              ) : (
                <div className="max-h-[164px] space-y-1 overflow-y-auto pr-0.5">
                  {detectedWorkflows.map((item) => {
                    const busy = importingRemotePath === item.path;
                    return (
                      <div
                        key={item.path}
                        className="flex items-center justify-between gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.03] px-2 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[11px] text-zinc-100" title={item.path}>
                            {item.name}
                          </div>
                          <div className="text-[9.5px] text-zinc-500">
                            {item.folder ? `${item.folder} · ` : ''}
                            {item.size > 0 ? `${(item.size / 1024).toFixed(1)} KB` : 'ComfyUI 工作流'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleImportDetectedWorkflow(item, 'analyze')}
                            title="读取后先手动微调输入映射再保存"
                            className="rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
                          >
                            配映射
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleImportDetectedWorkflow(item, 'save')}
                            className="rounded-md border border-sky-400/35 bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-50"
                          >
                            {busy ? '导入中…' : item.importedWorkflowId ? '重导' : '一键导入'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => packFileRef.current?.click()}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.08] hover:text-white"
            >
              <PackageOpen className="h-3 w-3 text-emerald-400" />
              <span>导入分享包</span>
            </button>
            <a
              href="/api/custom-workflows/export"
              download
              className={`flex flex-1 items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.08] hover:text-white ${
                customWorkflows.length === 0 ? 'pointer-events-none opacity-40' : ''
              }`}
            >
              <Download className="h-3 w-3 text-sky-400" />
              <span>导出分享包</span>
            </a>
          </div>

          {pasteMode && (
            <div className="rounded-xl border border-white/[0.09] bg-black/35 p-2 space-y-2">
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder='在此粘贴 ComfyUI "Export (API)" JSON 内容...'
                className="w-full resize-none bg-transparent font-mono text-[11px] text-zinc-200 placeholder-zinc-500 outline-none select-text"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPasteMode(false);
                    setPasteText('');
                  }}
                  className="rounded-lg px-2.5 py-1 text-[11px] text-zinc-400 hover:text-white"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(pasteText);
                      analyzeAndOpenDraft(parsed);
                    } catch {
                      pushToast('粘贴内容不是合法的 JSON 格式', 'error');
                    }
                  }}
                  className="rounded-lg bg-sky-500/25 border border-sky-400/40 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/35"
                >
                  解析并配置映射
                </button>
              </div>
            </div>
          )}

          {/* Filter Pills */}
          <div className="flex items-center gap-1 pt-0.5">
            {([
              ['all', '全部'],
              ['image', '生图'],
              ['video', '生视频'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`flex-1 rounded-lg py-1 text-[11px] transition-colors ${
                  kindFilter === k
                    ? 'bg-white/[0.12] font-medium text-white'
                    : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Scroll Area: Either Draft Mapping Editor OR Saved Workflows List */}
      <div className="flex-1 overflow-y-auto p-3">
        {draft ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-white">
                <Sparkles className="h-3.5 w-3.5 text-sky-400" />
                <span>{draft.id ? '编辑自定义工作流' : '配置工作流映射'}</span>
              </div>
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Kind Switcher */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setDraft({ ...draft, kind: 'image' })}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[11.5px] transition-colors ${
                  draft.kind === 'image'
                    ? 'border-sky-400/50 bg-sky-500/20 text-white font-medium'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5" /> 图片节点工作流
              </button>
              <button
                type="button"
                onClick={() => setDraft({ ...draft, kind: 'video' })}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[11.5px] transition-colors ${
                  draft.kind === 'video'
                    ? 'border-sky-400/50 bg-sky-500/20 text-white font-medium'
                    : 'border-white/[0.08] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Play className="h-3.5 w-3.5" /> 视频节点工作流
              </button>
            </div>

            {/* Basic Metadata */}
            <div className="space-y-2 rounded-xl border border-white/[0.08] bg-black/25 p-2.5">
              <div>
                <label className="mb-1 block text-[10.5px] text-zinc-400">显示名称（出现在模型下拉菜单中）</label>
                <input
                  value={draft.label}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  placeholder="例如：Flux.2 电影写实 / Wan2.2 图生视频"
                  className="w-full rounded-lg border border-white/[0.09] bg-black/40 px-2.5 py-1.5 text-[12px] text-white outline-none select-text focus:border-sky-400/50"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[10.5px] text-zinc-400">右侧角标</label>
                  <input
                    value={draft.tag}
                    onChange={(e) => setDraft({ ...draft, tag: e.target.value })}
                    placeholder="如：我的Flux"
                    className="w-full rounded-lg border border-white/[0.09] bg-black/40 px-2 py-1 text-[11.5px] text-white outline-none select-text focus:border-sky-400/50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] text-zinc-400">默认步数 (Steps)</label>
                  <input
                    type="number"
                    min={1}
                    max={150}
                    value={draft.defaultSteps}
                    onChange={(e) => setDraft({ ...draft, defaultSteps: Math.max(1, Number(e.target.value) || 20) })}
                    className="w-full rounded-lg border border-white/[0.09] bg-black/40 px-2 py-1 text-[11.5px] text-white outline-none select-text focus:border-sky-400/50"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] text-zinc-400">简介说明（可选）</label>
                <input
                  value={draft.desc}
                  onChange={(e) => setDraft({ ...draft, desc: e.target.value })}
                  placeholder="例如：支持连线参考图与中文提示词"
                  className="w-full rounded-lg border border-white/[0.09] bg-black/40 px-2.5 py-1 text-[11.5px] text-zinc-200 outline-none select-text focus:border-sky-400/50"
                />
              </div>
            </div>

            {/* Smart Node Input Mappings */}
            <div className="rounded-xl border border-white/[0.08] bg-black/25 p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-200">
                  节点端口智能映射（共扫描 {draft.nodes.length} 节点）
                </span>
                <button
                  type="button"
                  onClick={() => setShowAdvancedMap((v) => !v)}
                  className="flex items-center gap-0.5 text-[10.5px] text-sky-300 hover:text-sky-200"
                >
                  <span>{showAdvancedMap ? '收起高级项' : '展开全部'}</span>
                  {showAdvancedMap ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              {(showAdvancedMap ? MAPPING_FIELDS : MAPPING_FIELDS.slice(0, 5)).map((mf) => {
                const options = buildFieldOptions(draft.nodes, mf.preferType);
                const curVal = encodeMapValue(draft.mappings[mf.key]);
                return (
                  <div key={mf.key}>
                    <div className="mb-0.5 flex items-center justify-between">
                      <span className="text-[10.5px] text-zinc-300">{mf.label}</span>
                      {curVal && <span className="text-[9.5px] text-emerald-400">已绑定</span>}
                    </div>
                    <select
                      value={curVal}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          mappings: {
                            ...draft.mappings,
                            [mf.key]: decodeMapValue(e.target.value),
                          },
                        })
                      }
                      className="w-full rounded-lg border border-white/[0.09] bg-[#141418] px-2 py-1.5 text-[11px] text-zinc-200 outline-none focus:border-sky-400/50"
                    >
                      <option value="">— 不绑定（保持 JSON 原值）—</option>
                      {options.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.text}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>

            {/* Save / Cancel */}
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="flex-1 rounded-xl border border-white/[0.09] bg-white/[0.04] py-2 text-[12px] text-zinc-300 hover:bg-white/[0.08]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                className="flex flex-[2] items-center justify-center gap-1.5 rounded-xl bg-sky-500 py-2 text-[12px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{saving ? '保存中…' : '保存到工作流列表'}</span>
              </button>
            </div>
          </div>
        ) : filteredWorkflows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-zinc-400">
              <FileJson className="h-5 w-5" />
            </div>
            <div className="text-[12.5px] font-medium text-zinc-200">还没有自定义工作流</div>
            <div className="mt-1.5 max-w-[240px] text-[11px] leading-relaxed text-zinc-500">
              导入 ComfyUI 导出的 API JSON（如 Flux / Wan / SDXL / LTX）或粉丝分享包，保存后展开画布节点模型菜单即可直接切换。
            </div>
            <button
              type="button"
              onClick={() => apiFileRef.current?.click()}
              className="mt-4 flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/[0.18] px-3.5 py-2 text-[11.5px] font-medium text-sky-200 hover:bg-sky-500/[0.28]"
            >
              <Plus className="h-3.5 w-3.5" /> 导入第一个 ComfyUI 工作流
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredWorkflows.map((wf) => {
              const mappedChips: string[] = [];
              if (wf.mappings?.prompt) mappedChips.push('提示词');
              if (wf.mappings?.firstFrame) mappedChips.push('首帧/参考图');
              if (wf.mappings?.lastFrame) mappedChips.push('尾帧');
              if (wf.mappings?.seed) mappedChips.push('种子');
              if (wf.mappings?.steps) mappedChips.push('步数');
              if (wf.mappings?.width || wf.mappings?.height) mappedChips.push('分辨率');
              if (wf.mappings?.refAudio) mappedChips.push('音频');

              const canApplyToSelected = Boolean(selectedNode && selectedNode.kind === wf.kind);

              return (
                <div
                  key={wf.id+wf.updatedAt}
                  className="group rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5 transition-colors hover:border-sky-400/35 hover:bg-white/[0.05]"
                >
                  <Health id={wf.id}/>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-medium shrink-0 ${
                            wf.kind === 'video'
                              ? 'bg-violet-500/20 text-violet-200'
                              : 'bg-emerald-500/20 text-emerald-200'
                          }`}
                        >
                          {wf.kind === 'video' ? <Play className="h-2.5 w-2.5" /> : <ImageIcon className="h-2.5 w-2.5" />}
                          {wf.kind === 'video' ? '视频' : '图片'}
                        </span>
                        <span className="truncate text-[12.5px] font-medium text-zinc-100">{wf.label}</span>
                      </div>
                      {wf.desc && <div className="mt-1 line-clamp-2 text-[10.5px] text-zinc-400">{wf.desc}</div>}
                    </div>
                    <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-sky-300">
                      {wf.tag || '自定义'}
                    </span>
                  </div>

                  {/* Mapped port chips */}
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    <span className="rounded bg-black/35 px-1.5 py-0.5 text-[9.5px] text-zinc-400">
                      {wf.nodeCount} 节点 · {wf.defaultSteps}步
                    </span>
                    {mappedChips.map((chip) => (
                      <span
                        key={chip}
                        className="rounded bg-sky-500/[0.12] px-1.5 py-0.5 text-[9.5px] text-sky-300/90"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>

                  {/* Card Actions */}
                  <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2">
                    <button
                      type="button"
                      onClick={() => handleApplyOrSpawn(wf)}
                      className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-sky-500/[0.18] px-2 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/30"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{canApplyToSelected ? '应用到节点' : '新建节点'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={checkingDepsId === wf.id}
                      onClick={() => handleCheckDeps(wf)}
                      title="检测缺失插件与模型，支持一键自动安装"
                      className="flex items-center gap-1 rounded-lg border border-amber-400/25 bg-amber-500/10 px-2 py-1 text-[10.5px] font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      {checkingDepsId === wf.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wrench className="h-3 w-3" />
                      )}
                      <span>查缺</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditWorkflow(wf)}
                      title="编辑名称与节点映射"
                      className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <a
                      href={`/api/custom-workflows/export?id=${encodeURIComponent(wf.id)}`}
                      download
                      title="导出单个工作流分享包"
                      className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-sky-300"
                    >
                      <Download className="h-3 w-3" />
                    </a>
                    <button
                      type="button"
                      onClick={() => handleDeleteWorkflow(wf)}
                      title="删除工作流"
                      className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Inline Dependency Report & 1-Click Installer */}
                  {depsById[wf.id] && (() => {
                    const rep = depsById[wf.id];
                    const needPlugins = rep.missingPlugins.filter((p) => !p.installedOnDisk);
                    const allReady =
                      rep.missingPlugins.length === 0 &&
                      rep.unmappedNodes.length === 0 &&
                      rep.missingModels.length === 0;
                    return (
                      <div className="mt-2 rounded-xl border border-white/[0.08] bg-black/35 p-2 text-[10.5px] space-y-2">
                        {allReady ? (
                          <div className="flex items-center gap-1.5 text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>插件与模型全部就绪，可直接运行！</span>
                          </div>
                        ) : (
                          <>
                            {/* Missing Plugins */}
                            {rep.missingPlugins.length > 0 && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-1 font-medium text-amber-200">
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    缺少 {rep.missingPlugins.length} 个插件（{rep.missingNodes.length} 节点）
                                  </span>
                                  {rep.canInstallLocally && needPlugins.length > 0 && (
                                    <button
                                      type="button"
                                      disabled={installingId === wf.id}
                                      onClick={() =>
                                        handleInstallPlugins(
                                          wf,
                                          needPlugins.map((p) => p.repoUrl)
                                        )
                                      }
                                      className="flex items-center gap-1 rounded-md bg-amber-400 px-2 py-0.5 text-[10px] font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-50"
                                    >
                                      {installingId === wf.id ? (
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                      ) : (
                                        <Download className="h-2.5 w-2.5" />
                                      )}
                                      <span>{installingId === wf.id ? '安装中…' : '一键安装全部'}</span>
                                    </button>
                                  )}
                                </div>
                                <div className="space-y-1">
                                  {rep.missingPlugins.map((p) => (
                                    <div
                                      key={p.repoUrl}
                                      className="flex items-center justify-between gap-1.5 rounded-lg bg-white/[0.04] px-2 py-1"
                                    >
                                      <div className="min-w-0 flex-1">
                                        <div className="truncate font-medium text-zinc-200">{p.repoName}</div>
                                        <div className="truncate text-[9.5px] text-zinc-500">
                                          {p.nodes.join(', ')}
                                        </div>
                                      </div>
                                      {p.installedOnDisk ? (
                                        <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                                          已装待重启
                                        </span>
                                      ) : rep.canInstallLocally ? (
                                        <button
                                          type="button"
                                          disabled={installingId === wf.id}
                                          onClick={() => handleInstallPlugins(wf, [p.repoUrl])}
                                          className="shrink-0 rounded bg-sky-500/20 px-1.5 py-0.5 text-[9.5px] text-sky-200 hover:bg-sky-500/35 disabled:opacity-50"
                                        >
                                          安装
                                        </button>
                                      ) : (
                                        <a
                                          href={p.repoUrl.replace(/\.git$/i, '')}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="shrink-0 text-sky-300 hover:underline"
                                        >
                                          GitHub
                                        </a>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Unmapped Nodes */}
                            {rep.unmappedNodes.length > 0 && (
                              <div className="rounded-lg bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200">
                                未知来源节点：{rep.unmappedNodes.join(', ')}（请在 ComfyUI Manager 中手动搜索）
                              </div>
                            )}

                            {/* Missing Models */}
                            {rep.missingModels.length > 0 && (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="font-medium text-sky-200">
                                    缺少 {rep.missingModels.length} 个模型权重
                                  </span>
                                  {rep.totalMissingModelSizeLabel && (
                                    <span
                                      className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-[9.5px] font-medium text-sky-200"
                                      title="下载前请确认对应磁盘分区剩余空间充足"
                                    >
                                      {rep.hasEstimatedModelSizes ? '预计共需约 ' : '共需 '}
                                      {rep.totalMissingModelSizeLabel}
                                      {(rep.unknownModelSizeCount || 0) > 0
                                        ? ` (+${rep.unknownModelSizeCount}项未知)`
                                        : ''}
                                    </span>
                                  )}
                                </div>
                                {rep.missingModels.map((m) => {
                                  const dlKey = `${wf.id}:${m.filename}`;
                                  const isBusy = downloadingModelKey === dlKey || uploadingModelKey === dlKey;
                                  const isUrlOpen = urlInputKey === dlKey;
                                  const sizeBadgeCls =
                                    m.sizeSource === 'exact'
                                      ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                                      : m.sizeSource === 'catalog'
                                        ? 'border-sky-400/35 bg-sky-500/15 text-sky-200'
                                        : m.sizeSource === 'estimated'
                                          ? 'border-amber-400/30 bg-amber-500/[0.12] text-amber-200'
                                          : 'border-white/10 bg-white/[0.04] text-zinc-500';
                                  const sizeTooltip =
                                    m.sizeSource === 'exact'
                                      ? '已通过远程直链实测真实文件体积'
                                      : m.sizeSource === 'catalog'
                                        ? '来自 ComfyUI 官方模型目录标注体积'
                                        : m.sizeSource === 'estimated'
                                          ? '按文件名参数量与精度估算，实际以源站为准'
                                          : '未附带直链且无法从文件名推断，粘贴下载直链后可自动探测';
                                  return (
                                    <div
                                      key={m.filename}
                                      className="rounded-lg bg-white/[0.04] px-2 py-1.5 space-y-1.5"
                                    >
                                      <div className="flex gap-3 text-[11px] text-sky-300">
                                        <button onClick={()=>window.dispatchEvent(new Event('studio-api-settings'))}>连接大模型 API</button>
                                        <button disabled={isBusy} onClick={async()=>{
                                          setDownloadingModelKey(dlKey);
                                          try {
                                            const r=await fetch('/api/custom-workflows/ai-model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filename:m.filename})});
                                            const data=await r.json();
                                            if(!r.ok)throw Error(data.error);
                                            if(confirm('下载以下模型到 models/'+m.targetDir+'？\n'+data.url))await handleDownloadModel(wf,m,data.url);
                                          }catch(e){pushToast((e as Error).message,'error')}
                                          finally{setDownloadingModelKey(null)}
                                        }}>AI 查找并下载</button>
                                      </div>
                                      <div className="flex items-center justify-between gap-1.5">
                                        <div className="min-w-0 flex-1 truncate font-mono text-[10px] text-zinc-200" title={m.filename}>
                                          {m.filename}
                                        </div>
                                        <span
                                          title={sizeTooltip}
                                          className={`shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-medium ${sizeBadgeCls}`}
                                        >
                                          {m.sizeLabel
                                            ? m.sizeSource === 'estimated'
                                              ? `${m.sizeLabel} · 估算`
                                              : m.sizeLabel
                                            : '大小未知'}
                                        </span>
                                      </div>
                                      <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px]">
                                        <span className="text-zinc-500">放入 models/{m.targetDir}/</span>
                                        <div className="flex items-center gap-1.5">
                                          <a
                                            href={m.modelScopeSearchUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-0.5 text-sky-300 hover:underline"
                                          >
                                            魔搭 <ExternalLink className="h-2.5 w-2.5" />
                                          </a>
                                          <a
                                            href={m.huggingFaceSearchUrl}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-0.5 text-amber-300 hover:underline"
                                          >
                                            HF <ExternalLink className="h-2.5 w-2.5" />
                                          </a>
                                        </div>
                                      </div>

                                      {rep.canInstallLocally && (
                                        <div className="flex items-center gap-1 pt-0.5">
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => triggerModelFileUpload(wf, m)}
                                            title="选择已下载到本地的权重文件，自动重命名并归位到正确目录"
                                            className="flex flex-1 items-center justify-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-500/15 px-1.5 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                                          >
                                            {uploadingModelKey === dlKey ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : (
                                              <FolderInput className="h-2.5 w-2.5" />
                                            )}
                                            <span>{uploadingModelKey === dlKey ? '归位中…' : '导入文件归位'}</span>
                                          </button>

                                          {m.url ? (
                                            <button
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => handleDownloadModel(wf, m)}
                                              className="flex flex-1 items-center justify-center gap-1 rounded-md bg-sky-500/25 px-1.5 py-1 text-[10px] font-medium text-sky-100 hover:bg-sky-500/35 disabled:opacity-50"
                                            >
                                              {downloadingModelKey === dlKey ? (
                                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                              ) : (
                                                <Download className="h-2.5 w-2.5" />
                                              )}
                                              <span>{downloadingModelKey === dlKey ? '下载中…' : '一键下载'}</span>
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() => {
                                                setUrlInputKey(isUrlOpen ? null : dlKey);
                                                setUrlDraft('');
                                              }}
                                              title="粘贴魔搭 / HF / 镜像站 HTTPS 下载直链，自动下载到正确目录"
                                              className={`flex flex-1 items-center justify-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-medium transition-colors disabled:opacity-50 ${
                                                isUrlOpen
                                                  ? 'border-sky-400/50 bg-sky-500/25 text-white'
                                                  : 'border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10'
                                              }`}
                                            >
                                              <Link2 className="h-2.5 w-2.5 text-sky-300" />
                                              <span>粘贴直链下载</span>
                                            </button>
                                          )}
                                        </div>
                                      )}

                                      {isUrlOpen && (
                                        <div className="space-y-1 pt-0.5">
                                          <div className="flex items-center gap-1">
                                            <input
                                              value={urlDraft}
                                              onChange={(e) => setUrlDraft(e.target.value)}
                                              placeholder="粘贴 https://... 模型直链"
                                              className="min-w-0 flex-1 rounded-md border border-white/[0.12] bg-black/50 px-2 py-1 font-mono text-[10px] text-white placeholder-zinc-500 outline-none select-text focus:border-sky-400/60"
                                            />
                                            <button
                                              type="button"
                                              disabled={!urlDraft.trim() || isBusy}
                                              onClick={() => handleDownloadModel(wf, m, urlDraft)}
                                              className="shrink-0 rounded-md bg-sky-500 px-2 py-1 text-[10px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-40"
                                            >
                                              {downloadingModelKey === dlKey ? '下载中' : '下载'}
                                            </button>
                                          </div>
                                          {probedUrlSize && probedUrlSize.url === urlDraft.trim() && (
                                            <div className="text-[9.5px] text-zinc-400">
                                              {probedUrlSize.loading ? (
                                                <span className="inline-flex items-center gap-1">
                                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                                  正在读取远程文件体积…
                                                </span>
                                              ) : probedUrlSize.sizeLabel ? (
                                                <span className="text-emerald-300">
                                                  直链实测大小：{probedUrlSize.sizeLabel}
                                                </span>
                                              ) : (
                                                <span>未能提前读取大小（目标服务器未返回文件长度）</span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};

async function pngGraph(file:File){
 const bytes=new Uint8Array(await file.slice(0,32*1024*1024).arrayBuffer());
 const view=new DataView(bytes.buffer),decode=new TextDecoder();
 if(bytes.length<8||view.getUint32(0)!==0x89504e47||view.getUint32(4)!==0x0d0a1a0a)throw Error('PNG 格式错误');
 let fallback='';
 for(let pos=8;pos+12<=bytes.length;){
   const length=view.getUint32(pos),end=pos+8+length;
   if(end+4>bytes.length)break;
   const tag=decode.decode(bytes.subarray(pos+4,pos+8));
   const chunk=bytes.subarray(pos+8,end);
   pos=end+4;
   if(tag!=='tEXt'&&tag!=='iTXt')continue;
   let start=chunk.indexOf(0)+1;
   if(!start)continue;
   const key=decode.decode(chunk.subarray(0,start-1));
   if(key!=='workflow'&&key!=='prompt')continue;
   if(tag==='iTXt'){
     if(chunk[start]!==0)continue;
     start=chunk.indexOf(0,start+2)+1;
     if(!start)continue;
     start=chunk.indexOf(0,start)+1;
     if(!start)continue;
   }
   const text=decode.decode(chunk.subarray(start));
   if(key==='prompt')return text;
   fallback=text;
 }
 if(!fallback)throw Error('PNG 前 32 MB 未找到未压缩的 ComfyUI 工作流');
 return fallback;
}
