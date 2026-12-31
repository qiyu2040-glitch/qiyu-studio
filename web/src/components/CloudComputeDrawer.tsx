import { AdvancedOptions } from './AdvancedOptions';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Cpu,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Check,
  Trash2,
  Pencil,
  HelpCircle,
  Loader2,
  Wifi,
  WifiOff,
  KeyRound,
  X,
  Server,
  Eraser,
  ScanSearch,
  Workflow,
  Download,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Layers,
  Play,
  Upload,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import type {
  ComfyEndpointProfile,
  CustomWorkflowItem,
  RemoteComfyWorkflowItem,
  RemoteGpuInfo,
} from '../types/canvas';

const PROVIDER_PRESETS: Array<{
  id: string;
  label: string;
  placeholder: string;
  defaultName: string;
}> = [
  {
    id: 'xiangongyun',
    label: '仙宫云',
    placeholder: 'https://xxxx-8188.container.x-gpu.com',
    defaultName: '仙宫云算力',
  },
  {
    id: 'autodl',
    label: 'AutoDL',
    placeholder: 'http://127.0.0.1:6006 或自定义公网地址',
    defaultName: 'AutoDL 云端',
  },
  {
    id: 'runpod',
    label: 'RunPod',
    placeholder: 'https://xxxx-8188.proxy.runpod.net',
    defaultName: 'RunPod GPU',
  },
  {
    id: 'custom',
    label: '其他云端',
    placeholder: 'https://your-comfyui-host:8188',
    defaultName: '远程 ComfyUI',
  },
];

interface FormState {
  id?: string;
  name: string;
  provider: string;
  url: string;
  authType: 'none' | 'bearer' | 'basic' | 'header';
  authToken: string;
  hasAuth?: boolean;
  customHeaderName: string;
}

function modelBasename(p: string): string {
  return String(p || '').replace(/\\/g, '/').split('/').pop() || p;
}

export const CloudComputeDrawer: React.FC = () => {
  const comfy = useStudioStore((s) => s.comfy);
  const customWorkflows = useStudioStore((s) => s.customWorkflows);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const refreshCustomWorkflows = useStudioStore((s) => s.refreshCustomWorkflows);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const pushToast = useStudioStore((s) => s.pushToast);
  const nodes = useStudioStore((s) => s.nodes);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);
  const zoom = useStudioStore((s) => s.zoom);
  const addNode = useStudioStore((s) => s.addNode);
  const updateNode = useStudioStore((s) => s.updateNode);

  const [showGuide, setShowGuide] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    remoteGpu?: RemoteGpuInfo | null;
    unetCount?: number;
    checkpointCount?: number;
    ggufCount?: number;
    totalPrimaryModels?: number;
    error?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [freeingVram, setFreeingVram] = useState(false);

  // Remote ComfyUI workflow auto-detection
  const [remoteWorkflows, setRemoteWorkflows] = useState<RemoteComfyWorkflowItem[]>([]);
  const [scanningWorkflows, setScanningWorkflows] = useState(false);
  const [scannedOnce, setScannedOnce] = useState(false);
  const [importingPath, setImportingPath] = useState<string | null>(null);

  // Installed models zero-upload adapter
  const [modelsExpanded, setModelsExpanded] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [generatingModelKey, setGeneratingModelKey] = useState<string | null>(null);

  useEffect(() => {
    refreshComfy();
  }, [refreshComfy]);

  const scanRemoteWorkflows = useCallback(
    async (silent = false) => {
      setScanningWorkflows(true);
      try {
        const res = await api.listRemoteComfyWorkflows();
        setRemoteWorkflows(res.workflows || []);
        setScannedOnce(true);
        if (!silent) {
          pushToast(
            res.workflows.length > 0
              ? `已从 ComfyUI 自动检测到 ${res.workflows.length} 个工作流`
              : '未在 ComfyUI 的 workflows 目录检测到已保存工作流，可点「手动添加」或用下方模型一键生成',
            res.workflows.length > 0 ? 'success' : 'info'
          );
        }
      } catch (err) {
        if (!silent) pushToast(`扫描工作流失败: ${(err as Error).message}`, 'error');
      } finally {
        setScanningWorkflows(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (comfy.connected) {
      scanRemoteWorkflows(true);
    } else {
      setRemoteWorkflows([]);
      setScannedOnce(false);
    }
  }, [comfy.connected, comfy.baseUrl, scanRemoteWorkflows]);

  const profiles: ComfyEndpointProfile[] =
    comfy.profiles && comfy.profiles.length > 0
      ? comfy.profiles
      : [
          {
            id: 'local-default',
            name: '本地 ComfyUI',
            mode: 'local',
            provider: 'local',
            url: comfy.baseUrl || 'http://127.0.0.1:8189',
          },
        ];

  const isCloudMode = comfy.mode === 'cloud';
  const gpu = comfy.remoteGpu;
  const avail = comfy.availableModels;
  const checkpoints = useMemo(() => avail?.checkpoints || [], [avail?.checkpoints]);
  const unets = useMemo(() => avail?.unets || [], [avail?.unets]);
  const ggufUnets = useMemo(() => avail?.ggufUnets || [], [avail?.ggufUnets]);
  const lorasCount = avail?.loras?.length || 0;
  const totalPrimaryModels = checkpoints.length + unets.length + ggufUnets.length;
  const hasMiniMaxVideo = Boolean(avail?.hasMiniMaxVideo);
  const hasMossOrH3Image = Boolean(avail?.hasMossImage || avail?.hasH3Image);

  // Auto-open installed models panel in cloud mode when built-in H3 weights are absent
  useEffect(() => {
    if (isCloudMode && comfy.connected && !hasMiniMaxVideo && totalPrimaryModels > 0) {
      setModelsExpanded(true);
    }
  }, [isCloudMode, comfy.connected, hasMiniMaxVideo, totalPrimaryModels]);

  const allPrimaryModels = useMemo(() => {
    const items: Array<{ type: 'checkpoint' | 'unet' | 'gguf'; name: string; tag: string; key: string }> = [
      ...checkpoints.map((name) => ({ type: 'checkpoint' as const, name, tag: 'Ckpt', key: `checkpoint:${name}` })),
      ...unets.map((name) => ({ type: 'unet' as const, name, tag: 'UNET', key: `unet:${name}` })),
      ...ggufUnets.map((name) => ({ type: 'gguf' as const, name, tag: 'GGUF', key: `gguf:${name}` })),
    ];
    const q = modelSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter((m) => m.name.toLowerCase().includes(q));
  }, [checkpoints, unets, ggufUnets, modelSearch]);

  const customByModelKey = useMemo(() => {
    const map = new Map<string, CustomWorkflowItem>();
    for (const cw of customWorkflows) {
      if (cw.sourceModelKey) {
        map.set(cw.sourceModelKey.toLowerCase(), cw);
      }
    }
    return map;
  }, [customWorkflows]);

  const customByRemotePath = useMemo(() => {
    const map = new Map<string, CustomWorkflowItem>();
    for (const cw of customWorkflows) {
      if (cw.sourceRemotePath) {
        map.set(cw.sourceRemotePath.replace(/\\/g, '/').toLowerCase(), cw);
      }
    }
    return map;
  }, [customWorkflows]);

  const applyWorkflowToCanvas = (wf: CustomWorkflowItem) => {
    const selectedNode =
      selectedNodeIds.length === 1 ? nodes.find((n) => n.id === selectedNodeIds[0]) || null : null;
    if (selectedNode && selectedNode.kind === wf.kind) {
      updateNode(selectedNode.id, {
        modelPreset: wf.presetId,
        advanced: selectedNode.advanced
          ? { ...selectedNode.advanced, steps: wf.defaultSteps }
          : undefined,
      });
      pushToast(`已将当前节点切换为「${wf.label}」`, 'success');
      setSidebarTab(null);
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

  const handleImportRemoteWorkflow = async (item: RemoteComfyWorkflowItem) => {
    setImportingPath(item.path);
    try {
      const res = await api.importRemoteComfyWorkflow({ path: item.path, mode: 'save' });
      await refreshCustomWorkflows();
      await scanRemoteWorkflows(true);
      const missingCount = res.missingNodes?.length || 0;
      pushToast(
        missingCount > 0
          ? `已导入「${res.workflow?.label || item.name}」（提示：当前 ComfyUI 缺少 ${missingCount} 个自定义节点）`
          : `已一键导入「${res.workflow?.label || item.name}」，可直接点「去画布用」或模型菜单切换！`,
        missingCount > 0 ? 'info' : 'success'
      );
    } catch (err) {
      pushToast(`导入失败: ${(err as Error).message}`, 'error');
    } finally {
      setImportingPath(null);
    }
  };

  const handleGenerateModelWorkflow = async (modelType: 'checkpoint' | 'unet' | 'gguf', modelName: string) => {
    const key = `${modelType}:${modelName}`;
    setGeneratingModelKey(key);
    try {
      const res = await api.generateModelWorkflow({ modelType, modelName });
      await refreshCustomWorkflows();
      pushToast(
        `已为「${modelBasename(modelName)}」生成可用工作流，无需上传本地权重，点「去画布用」即可直接出图！`,
        'success'
      );
      if (res.workflow) {
        // Keep drawer open so user sees "去画布用" immediately, or can generate another
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setGeneratingModelKey(null);
    }
  };

  const handleFreeRemoteVram = async () => {
    setFreeingVram(true);
    try {
      const res = await api.freeVram(true);
      if (res.comfy) {
        useStudioStore.setState({ comfy: res.comfy });
      } else {
        await refreshComfy();
      }
      const freeG = res.vramFreeMB ? (res.vramFreeMB / 1024).toFixed(1) : null;
      pushToast(
        `已请求${isCloudMode ? '云端' : '本地'}引擎释放显存与模型缓存${freeG ? `（当前可用 ${freeG}G）` : ''}`,
        'success'
      );
    } catch (err) {
      pushToast(`释放显存失败: ${(err as Error).message}`, 'error');
    } finally {
      setFreeingVram(false);
    }
  };

  const openNewCloudForm = (providerId = 'xiangongyun') => {
    const preset = PROVIDER_PRESETS.find((p) => p.id === providerId) || PROVIDER_PRESETS[0];
    setTestResult(null);
    setForm({
      name: preset.defaultName,
      provider: preset.id,
      url: '',
      authType: 'none',
      authToken: '',
      customHeaderName: 'X-API-Key',
    });
  };

  const openEditForm = (p: ComfyEndpointProfile) => {
    setTestResult(null);
    setForm({
      id: p.id,
      name: p.name,
      provider: p.provider || 'custom',
      url: p.url,
      authType: p.authType || 'none',
      authToken: '',
      hasAuth: p.hasAuth,
      customHeaderName: p.customHeaderName || 'X-API-Key',
    });
  };

  const handleTest = async () => {
    if (!form || !form.url.trim()) {
      pushToast('请先填写云端 ComfyUI 地址', 'error');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testComfyEndpoint({
        id: form.id,
        url: form.url.trim(),
        authType: form.authType,
        authToken: form.authToken,
        customHeaderName: form.customHeaderName,
      });
      setTestResult(res);
      if (res.ok) {
        pushToast(
          `连通成功 (${res.latencyMs}ms)${res.remoteGpu ? ` · ${res.remoteGpu.name}` : ''}`,
          'success'
        );
      } else {
        pushToast(res.error || '连接测试失败', 'error');
      }
    } catch (err) {
      const msg = (err as Error).message;
      setTestResult({ ok: false, error: msg });
      pushToast(msg, 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleSaveAndConnect = async (activate = true) => {
    if (!form || !form.url.trim()) {
      pushToast('请先填写 ComfyUI 地址', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await api.saveComfyProfile({
        id: form.id,
        name: form.name.trim() || '云端算力',
        mode: form.id === 'local-default' ? 'local' : 'cloud',
        provider: form.id === 'local-default' ? 'local' : form.provider,
        url: form.url.trim(),
        authType: form.authType,
        authToken: form.authToken,
        customHeaderName: form.customHeaderName,
        activate,
      });
      useStudioStore.setState({ comfy: res.state });
      setForm(null);
      setTestResult(null);
      if (activate) {
        pushToast(
          res.state.connected
            ? `已切换并连接至「${res.profile.name}」${res.state.remoteGpu ? ` (${res.state.remoteGpu.name})` : ''}`
            : `已保存「${res.profile.name}」，但当前暂未连通，请确认云端实例已开机`,
          res.state.connected ? 'success' : 'info'
        );
      } else {
        pushToast(`已保存算力配置「${res.profile.name}」`, 'success');
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (p: ComfyEndpointProfile) => {
    setSwitchingId(p.id);
    try {
      const res = await api.activateComfyProfile(p.id);
      useStudioStore.setState({ comfy: res.state });
      pushToast(
        res.state.connected
          ? `已切换至「${p.name}」(${res.state.remoteGpu?.name || res.state.baseUrl})`
          : `已切换至「${p.name}」，当前未检测到在线服务`,
        res.state.connected ? 'success' : 'info'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSwitchingId(null);
    }
  };

  const handleDelete = async (p: ComfyEndpointProfile) => {
    try {
      const res = await api.deleteComfyProfile(p.id);
      useStudioStore.setState({ comfy: res.state });
      pushToast(`已移除算力配置「${p.name}」`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleReprobe = async () => {
    setProbing(true);
    try {
      await refreshComfy();
      await scanRemoteWorkflows(true);
    } finally {
      setProbing(false);
    }
  };

  const selectedProviderMeta =
    PROVIDER_PRESETS.find((p) => p.id === form?.provider) || PROVIDER_PRESETS[0];

  const vramPct =
    gpu && gpu.vramTotalMB > 0
      ? gpu.vramUsagePct ?? Math.min(100, Math.round((gpu.vramUsedMB / gpu.vramTotalMB) * 100))
      : 0;
  const vramBarClass =
    vramPct >= 90
      ? 'from-rose-500 to-amber-400'
      : vramPct >= 75
        ? 'from-amber-400 to-orange-400'
        : 'from-sky-400 to-emerald-400';

  return (
    <>
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 text-sky-400" />
          <span className="text-[13.5px] font-medium text-white">云端算力 · ComfyUI</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            title="仙宫云 / AutoDL 接入教程"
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

      {/* Collapsible Cloud Setup Guide */}
      {showGuide && (
        <div className="mx-3 mt-2.5 rounded-xl border border-sky-400/25 bg-sky-500/10 p-2.5 text-[11px] leading-relaxed text-sky-100/90 space-y-1">
          <div className="font-medium text-sky-200">怎么无痛使用仙宫云 / AutoDL 等云端显卡？</div>
          <div>
            <span className="font-medium text-white">• 连接地址：</span>启动云端 ComfyUI 镜像后，粘贴控制台的访问链接（如 <code className="text-[10px]">https://xxx.container.x-gpu.com</code>）即可。
          </div>
          <div>
            <span className="font-medium text-white">• 无需传几十G模型：</span>连上云端后，直接点下方「自动检测 ComfyUI 工作流」一键同步云端自带工作流，或点「已安装模型」为云端已有权重自动生成工作流！
          </div>
          <div>
            <span className="font-medium text-white">• 跨平台路径适配：</span>本地导入的自定义工作流切到 Linux 云端运行时，系统会自动匹配同名模型权重路径。
          </div>
        </div>
      )}

      {/* Main Scroll Area (includes live card so tall cloud info never clips on small windows) */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Live Active Endpoint Status Card */}
        <div
          className={`rounded-2xl border p-3 ${
            isCloudMode
              ? 'border-violet-400/30 bg-gradient-to-br from-violet-500/15 via-sky-500/10 to-black/35'
              : 'border-white/[0.08] bg-black/30'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    comfy.connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400'
                  }`}
                />
                <span className="truncate text-[12.5px] font-semibold text-white">
                  {comfy.activeProfileName || (isCloudMode ? '云端 ComfyUI' : '本地 ComfyUI')}
                </span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-medium ${
                    isCloudMode ? 'bg-violet-500/25 text-violet-200' : 'bg-white/10 text-zinc-300'
                  }`}
                >
                  {isCloudMode ? '云端' : '本地'}
                </span>
              </div>
              <div className="mt-1 truncate font-mono text-[10.5px] text-zinc-400" title={comfy.baseUrl}>
                {comfy.baseUrl}
              </div>
            </div>
            <button
              type="button"
              onClick={handleReprobe}
              disabled={probing}
              title="重新探测连接与模型清单"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {comfy.connected && gpu ? (
            <div className="mt-2.5 rounded-xl border border-white/[0.06] bg-black/40 p-2.5 text-[10.5px] space-y-2">
              {/* Row 1: Full-width clean GPU name + ComfyUI version badge (zero overlap!) */}
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-[11.5px] font-semibold text-zinc-100" title={gpu.rawName || gpu.name}>
                  {gpu.name}
                </span>
                {gpu.comfyVersion && (
                  <span className="shrink-0 rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[9.5px] text-zinc-300">
                    v{gpu.comfyVersion}
                  </span>
                )}
              </div>

              {/* Row 2: Dedicated VRAM readout + 1-click Free VRAM button */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                  <span className="text-zinc-300">
                    显存 {(gpu.vramUsedMB / 1024).toFixed(1)}G / {(gpu.vramTotalMB / 1024).toFixed(1)}G
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      vramPct >= 90
                        ? 'bg-rose-500/20 text-rose-200'
                        : vramPct >= 75
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                    title={
                      gpu.torchVramFreeMB && gpu.torchVramFreeMB > 0
                        ? `系统剩余 ${((gpu.rawVramFreeMB || 0) / 1024).toFixed(1)}G + PyTorch 可复用池 ${(gpu.torchVramFreeMB / 1024).toFixed(1)}G`
                        : '当前可直接分配的空闲显存'
                    }
                  >
                    可用 {(gpu.vramFreeMB / 1024).toFixed(1)}G
                  </span>
                </div>
                <button
                  type="button"
                  disabled={freeingVram}
                  onClick={handleFreeRemoteVram}
                  title="卸载云端/本地缓存模型并释放显存"
                  className="flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-200 hover:bg-emerald-500/20 hover:border-emerald-400/35 hover:text-emerald-200 disabled:opacity-50"
                >
                  {freeingVram ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : (
                    <Eraser className="h-2.5 w-2.5 text-emerald-300" />
                  )}
                  <span>释放</span>
                </button>
              </div>

              {/* Row 3: Usage progress bar */}
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  style={{ width: `${vramPct}%` }}
                  className={`h-full rounded-full bg-gradient-to-r transition-all duration-300 ${vramBarClass}`}
                />
              </div>

              {/* Optional PyTorch cache explanation line when cudaMallocAsync holds reusable VRAM */}
              {(gpu.torchVramFreeMB || 0) >= 512 && (
                <div className="text-[9.5px] text-zinc-400 tabular-nums">
                  含 PyTorch 可复用缓存 {((gpu.torchVramFreeMB || 0) / 1024).toFixed(1)}G（系统直显剩余 {((gpu.rawVramFreeMB || 0) / 1024).toFixed(1)}G）
                </div>
              )}

              {/* Row 4: Model counts + Built-in engine readiness */}
              <div className="flex flex-wrap items-center justify-between gap-1 border-t border-white/[0.06] pt-1.5 text-[10px] text-zinc-400">
                <span>
                  主模型 {unets.length + ggufUnets.length} · 大模型 {checkpoints.length} · LoRA {lorasCount}
                </span>
                <div className="flex items-center gap-1">
                  <span
                    className={`rounded px-1 py-0.5 text-[9px] ${
                      hasMiniMaxVideo
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/[0.06] text-zinc-500'
                    }`}
                    title={hasMiniMaxVideo ? '已检测到 MiniMax H3 视频模型与节点' : '该端未安装内置 MiniMax H3 视频权重'}
                  >
                    H3视频:{hasMiniMaxVideo ? '就绪' : '缺模型'}
                  </span>
                  <span
                    className={`rounded px-1 py-0.5 text-[9px] ${
                      hasMossOrH3Image
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-white/[0.06] text-zinc-500'
                    }`}
                    title={hasMossOrH3Image ? '已检测到 MOSS / H3 生图模型' : '该端未安装内置 MOSS / H3 生图权重'}
                  >
                    生图:{hasMossOrH3Image ? '就绪' : '缺模型'}
                  </span>
                </div>
              </div>

              {/* Smart Zero-Upload Callout for cloud users without local H3/MOSS weights */}
              {isCloudMode && !hasMiniMaxVideo && !hasMossOrH3Image && (
                <div className="rounded-lg border border-sky-400/25 bg-sky-500/10 px-2 py-1.5 text-[10px] leading-relaxed text-sky-100/90">
                  无需上传几十 G 本地模型！直接在下方<span className="font-semibold text-white">「自动检测工作流」</span>导入云端自带工作流，或点<span className="font-semibold text-white">「已安装模型」</span>一键生成可用工作流。
                </div>
              )}
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300/90">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>{isCloudMode ? '云端实例未连通，请检查链接或是否已开机' : '本地 ComfyUI 未运行，可切换云端算力直接生图'}</span>
            </div>
          )}
        </div>

        {/* Add / Edit Node Form */}
        {form ? (
          <div className="space-y-2.5 rounded-2xl border border-white/[0.09] bg-black/30 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-white">
                {form.id ? '编辑算力节点' : '添加云端算力节点'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setForm(null);
                  setTestResult(null);
                }}
                className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {form.id !== 'local-default' && (
              <div>
                <div className="mb-1 text-[10.5px] text-zinc-400">云平台类型</div>
                <div className="grid grid-cols-4 gap-1">
                  {PROVIDER_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          provider: p.id,
                          name:
                            !form.id && PROVIDER_PRESETS.some((x) => x.defaultName === form.name)
                              ? p.defaultName
                              : form.name,
                        })
                      }
                      className={`rounded-lg py-1 text-[11px] transition-colors ${
                        form.provider === p.id
                          ? 'bg-violet-500/25 border border-violet-400/50 text-white font-medium'
                          : 'border border-white/[0.07] bg-white/[0.03] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[10.5px] text-zinc-400">节点备注名</label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="例如：仙宫云 4090 / 仙宫云 H20"
                className="w-full rounded-lg border border-white/[0.09] bg-black/45 px-2.5 py-1.5 text-[12px] text-white outline-none select-text focus:border-sky-400/50"
              />
            </div>

            <div>
              <label className="mb-1 block text-[10.5px] text-zinc-400">ComfyUI 服务地址 (HTTP / HTTPS)</label>
              <input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder={selectedProviderMeta.placeholder}
                className="w-full rounded-lg border border-white/[0.09] bg-black/45 px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none select-text focus:border-sky-400/50"
              />
            </div>

<AdvancedOptions area="cloud-auth" label="云端连接" summary={form.authType === 'none' ? '需要密码或密钥时，在这里设置' : '已选验证方式 · ' + ({header:'自定义请求头',basic:'用户名和密码',bearer:'Bearer Token'})[form.authType]} active={form.authType !== 'none'}>
            {/* Optional Auth */}
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[10.5px] text-zinc-300">
                  <KeyRound className="h-3 w-3 text-zinc-400" /> 连接验证
                </span>
                <select
                  value={form.authType}
                  onChange={(e) =>
                    setForm({ ...form, authType: e.target.value as FormState['authType'] })
                  }
                  className="rounded-md border border-white/10 bg-[#141418] px-1.5 py-0.5 text-[10.5px] text-zinc-200 outline-none"
                >
                  <option value="none">无需鉴权</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic (user:pass)</option>
                  <option value="header">自定义 Header</option>
                </select>
              </div>

              {form.authType === 'header' && (
                <input
                  value={form.customHeaderName}
                  onChange={(e) => setForm({ ...form, customHeaderName: e.target.value })}
                  placeholder="Header 名称，如 X-API-Key"
                  className="w-full rounded-lg border border-white/[0.08] bg-black/40 px-2 py-1 text-[11px] text-zinc-200 outline-none select-text"
                />
              )}

              {form.authType !== 'none' && (
                <input
                  type="password"
                  value={form.authToken}
                  onChange={(e) => setForm({ ...form, authToken: e.target.value })}
                  placeholder={
                    form.hasAuth ? '留空保留原验证信息，换地址需重新填写' :
                    form.authType === 'basic' ? '输入 用户名:密码' : '输入鉴权 Token / 密钥'
                  }
                  className="w-full rounded-lg border border-white/[0.08] bg-black/40 px-2 py-1 text-[11px] text-zinc-200 outline-none select-text"
                />
              )}
            </div>
</AdvancedOptions>

            {/* Live Test Result Banner */}
            {testResult && (
              <div
                className={`rounded-xl border p-2 text-[11px] ${
                  testResult.ok
                    ? 'border-emerald-400/35 bg-emerald-500/[0.12] text-emerald-200'
                    : 'border-rose-400/35 bg-rose-500/[0.12] text-rose-200'
                }`}
              >
                {testResult.ok ? (
                  <div>
                    <div className="font-medium">
                      ✓ 连通正常（延迟 {testResult.latencyMs}ms）
                    </div>
                    {testResult.remoteGpu && (
                      <div className="mt-0.5 text-[10.5px] text-emerald-100/90">
                        显卡：{testResult.remoteGpu.name} ·{' '}
                        {(testResult.remoteGpu.vramTotalMB / 1024).toFixed(1)}G 显存（可用{' '}
                        {(testResult.remoteGpu.vramFreeMB / 1024).toFixed(1)}G）· 共{' '}
                        {testResult.totalPrimaryModels ?? testResult.unetCount ?? 0} 个模型
                      </div>
                    )}
                  </div>
                ) : (
                  <div>{testResult.error}</div>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="flex items-center justify-center gap-1 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-[11.5px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50"
              >
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5 text-sky-400" />}
                <span>测试连接</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveAndConnect(true)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-500 py-2 text-[12px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>保存并立即切换</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Section 1: Auto-Detect Connected ComfyUI Workflows + Manual Add */}
            {comfy.connected && (
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-white">
                    <ScanSearch className="h-3.5 w-3.5 text-sky-400" />
                    <span>自动检测 ComfyUI 工作流</span>
                    {scannedOnce && (
                      <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9.5px] text-zinc-300">
                        {remoteWorkflows.length}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={scanningWorkflows}
                      onClick={() => scanRemoteWorkflows(false)}
                      title="重新扫描当前 ComfyUI 中保存的工作流"
                      className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 text-[10px] text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-2.5 w-2.5 ${scanningWorkflows ? 'animate-spin' : ''}`} />
                      <span>扫描</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarTab('workflows')}
                      title="手动上传 / 粘贴自定义工作流 JSON"
                      className="flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/15 px-2 py-1 text-[10px] text-sky-200 hover:bg-sky-500/25"
                    >
                      <Upload className="h-2.5 w-2.5" />
                      <span>手动添加</span>
                    </button>
                  </div>
                </div>

                {scanningWorkflows && !scannedOnce ? (
                  <div className="flex items-center justify-center gap-1.5 py-3 text-[11px] text-zinc-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    <span>正在扫描 ComfyUI 工作流目录…</span>
                  </div>
                ) : remoteWorkflows.length === 0 ? (
                  <div className="rounded-xl bg-black/30 px-2.5 py-2 text-[10.5px] leading-relaxed text-zinc-400">
                    未在当前 ComfyUI 的 <code className="text-zinc-300">workflows/</code> 目录下检测到已保存工作流。可在 ComfyUI 里点保存后再点「扫描」，或点右上角「手动添加」导入 `.json`。
                  </div>
                ) : (
                  <div className="max-h-[176px] space-y-1.5 overflow-y-auto pr-0.5">
                    {remoteWorkflows.map((item) => {
                      const importedWf = customByRemotePath.get(item.path.replace(/\\/g, '/').toLowerCase());
                      const isImporting = importingPath === item.path;
                      return (
                        <div
                          key={item.path}
                          className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/30 px-2.5 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <Workflow className="h-3 w-3 shrink-0 text-sky-300" />
                              <span className="truncate text-[11px] font-medium text-zinc-100" title={item.path}>
                                {item.name}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] text-zinc-500">
                              {item.folder && <span className="truncate max-w-[110px]">{item.folder}</span>}
                              {item.size > 0 && <span>{(item.size / 1024).toFixed(1)} KB</span>}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {importedWf ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => applyWorkflowToCanvas(importedWf)}
                                  className="flex items-center gap-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 px-2 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                                >
                                  <Play className="h-2.5 w-2.5" />
                                  <span>去画布用</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isImporting}
                                  onClick={() => handleImportRemoteWorkflow(item)}
                                  title="从 ComfyUI 重新同步更新"
                                  className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-50"
                                >
                                  {isImporting ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <RefreshCw className="h-3 w-3" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isImporting}
                                onClick={() => handleImportRemoteWorkflow(item)}
                                className="flex items-center gap-1 rounded-lg bg-sky-500/20 border border-sky-400/35 px-2 py-1 text-[10px] font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-50"
                              >
                                {isImporting ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <Download className="h-2.5 w-2.5" />
                                )}
                                <span>一键导入</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Section 2: Installed Models Zero-Upload Adapter */}
            {comfy.connected && totalPrimaryModels > 0 && (
              <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-2.5 space-y-2">
                <button
                  type="button"
                  onClick={() => setModelsExpanded((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-white">
                    <Layers className="h-3.5 w-3.5 text-violet-300" />
                    <span>{isCloudMode ? '云端已安装模型（零上传用）' : '已安装模型（一键建工作流）'}</span>
                    <span className="rounded-full bg-violet-500/20 px-1.5 py-0.5 text-[9.5px] text-violet-200">
                      {totalPrimaryModels}
                    </span>
                  </div>
                  {modelsExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                </button>

                {modelsExpanded && (
                  <div className="space-y-2">
                    <div className="text-[10px] leading-relaxed text-zinc-400">
                      点击任意已装模型即可自动组装标准 ComfyUI 生图工作流，无需上传几十 G 本地权重。
                    </div>
                    {totalPrimaryModels > 5 && (
                      <input
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder="筛选模型文件名 (如 flux / xl / qwen)..."
                        className="w-full rounded-lg border border-white/[0.08] bg-black/40 px-2 py-1 text-[10.5px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-violet-400/50 select-text"
                      />
                    )}
                    <div className="max-h-[188px] space-y-1.5 overflow-y-auto pr-0.5">
                      {allPrimaryModels.slice(0, 40).map((m) => {
                        const existingWf = customByModelKey.get(m.key.toLowerCase());
                        const isBusy = generatingModelKey === m.key;
                        return (
                          <div
                            key={m.key}
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-black/30 px-2 py-1.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-medium ${
                                    m.type === 'checkpoint'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : m.type === 'gguf'
                                        ? 'bg-amber-500/20 text-amber-200'
                                        : 'bg-violet-500/20 text-violet-200'
                                  }`}
                                >
                                  {m.tag}
                                </span>
                                <span className="truncate text-[10.5px] text-zinc-200" title={m.name}>
                                  {modelBasename(m.name)}
                                </span>
                              </div>
                            </div>
                            {existingWf ? (
                              <button
                                type="button"
                                onClick={() => applyWorkflowToCanvas(existingWf)}
                                className="flex shrink-0 items-center gap-0.5 rounded-lg border border-emerald-400/35 bg-emerald-500/20 px-2 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                              >
                                <Play className="h-2.5 w-2.5" />
                                <span>去画布用</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleGenerateModelWorkflow(m.type, m.name)}
                                className="flex shrink-0 items-center gap-1 rounded-lg border border-violet-400/35 bg-violet-500/20 px-2 py-1 text-[10px] font-medium text-violet-100 hover:bg-violet-500/30 disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-2.5 w-2.5" />
                                )}
                                <span>生成工作流</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {allPrimaryModels.length > 40 && (
                        <div className="py-1 text-center text-[10px] text-zinc-500">
                          共 {allPrimaryModels.length} 个模型，请输入关键字快速筛选
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Add New Cloud Node Button */}
            <button
              type="button"
              onClick={() => openNewCloudForm('xiangongyun')}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/[0.18] py-2 text-[12px] font-medium text-sky-100 hover:bg-sky-500/[0.28] transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加云端节点（仙宫云 / AutoDL / RunPod）</span>
            </button>

            {/* Configured Profiles List */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-zinc-400">
                已配置的算力节点 ({profiles.length})
              </div>
              {profiles.map((p) => {
                const isActive = (comfy.activeProfileId || 'local-default') === p.id;
                const isLocal = p.mode === 'local' || p.id === 'local-default';
                const providerLabel =
                  isLocal
                    ? '本地'
                    : PROVIDER_PRESETS.find((x) => x.id === p.provider)?.label || '云端';

                return (
                  <div
                    key={p.id}
                    className={`rounded-xl border p-2.5 transition-colors ${
                      isActive
                        ? 'border-sky-400/45 bg-sky-500/[0.12]'
                        : 'border-white/[0.08] bg-white/[0.03] hover:border-white/[0.16]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {isLocal ? (
                            <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                          ) : (
                            <Server className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                          )}
                          <span className="truncate text-[12.5px] font-medium text-zinc-100">
                            {p.name}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] ${
                              isLocal
                                ? 'bg-white/10 text-zinc-300'
                                : 'bg-violet-500/20 text-violet-200'
                            }`}
                          >
                            {providerLabel}
                          </span>
                        </div>
                        <div
                          className="mt-1 truncate font-mono text-[10.5px] text-zinc-400"
                          title={p.url}
                        >
                          {p.url}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2">
                      {isActive ? (
                        comfy.connected ? (
                          <span className="flex flex-1 items-center gap-1 text-[11px] font-medium text-emerald-300">
                            <Check className="h-3.5 w-3.5" /> 当前使用中
                          </span>
                        ) : (
                          <div className="flex flex-1 items-center justify-between gap-1.5">
                            <span className="flex items-center gap-1 text-[11px] font-medium text-amber-300">
                              <WifiOff className="h-3.5 w-3.5" /> 已选中 · 未连接
                            </span>
                            <button
                              type="button"
                              disabled={probing}
                              onClick={handleReprobe}
                              className="rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[10.5px] text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                            >
                              {probing ? '探测中…' : '重试连接'}
                            </button>
                          </div>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={switchingId === p.id}
                          onClick={() => handleActivate(p)}
                          className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-white/[0.08] py-1 text-[11px] font-medium text-zinc-100 hover:bg-sky-500/25 hover:text-sky-100 disabled:opacity-50"
                        >
                          {switchingId === p.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Wifi className="h-3 w-3" />
                          )}
                          <span>{switchingId === p.id ? '切换中…' : '切换连接'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditForm(p)}
                        title="编辑地址与鉴权"
                        className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>

                      {!isLocal && (
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          title="删除此云端配置"
                          className="flex h-6 w-6 items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
};
