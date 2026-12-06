import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import type { ComfyEndpointProfile, RemoteGpuInfo } from '../types/canvas';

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
  customHeaderName: string;
}

export const CloudComputeDrawer: React.FC = () => {
  const comfy = useStudioStore((s) => s.comfy);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [showGuide, setShowGuide] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs?: number;
    remoteGpu?: RemoteGpuInfo | null;
    unetCount?: number;
    error?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  useEffect(() => {
    refreshComfy();
  }, [refreshComfy]);

  const profiles: ComfyEndpointProfile[] = comfy.profiles && comfy.profiles.length > 0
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
  const unetCount = comfy.availableModels?.unets?.length || 0;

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
      authToken: p.authToken || '',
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
    } finally {
      setProbing(false);
    }
  };

  const selectedProviderMeta =
    PROVIDER_PRESETS.find((p) => p.id === form?.provider) || PROVIDER_PRESETS[0];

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
          <div className="font-medium text-sky-200">怎么连接仙宫云 / AutoDL 等云端显卡？</div>
          <div>
            <span className="font-medium text-white">• 仙宫云：</span>开机启动 ComfyUI 镜像后，复制控制台里的 <span className="text-sky-200">ComfyUI 访问链接</span>（如 <code className="text-[10px]">https://xxx.container.x-gpu.com</code>）粘贴到下方即可。
          </div>
          <div>
            <span className="font-medium text-white">• AutoDL / 恒源云：</span>通过官方 SSH 隧道映射到本地端口（如 <code className="text-[10px]">http://127.0.0.1:6006</code>）或填入自定义服务域名。
          </div>
          <div>
            <span className="font-medium text-white">• 搭配工作流：</span>连上云端后，可在左侧「工作流」区导入云端镜像对应的 API JSON，即可直接调用云端 4090 / H20 跑图跑视频！
          </div>
        </div>
      )}

      {/* Live Active Endpoint Status Card */}
      <div className="border-b border-white/[0.06] p-3">
        <div
          className={`rounded-2xl border p-3 ${
            isCloudMode
              ? 'border-violet-400/30 bg-gradient-to-br from-violet-500/15 via-sky-500/10 to-black/30'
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
              title="重新探测连接状态"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {comfy.connected && gpu ? (
            <div className="mt-2.5 rounded-xl bg-black/35 p-2 text-[10.5px]">
              <div className="flex items-center justify-between text-zinc-200">
                <span className="truncate font-medium">{gpu.name}</span>
                <span className="shrink-0 text-emerald-300">
                  {(gpu.vramFreeMB / 1024).toFixed(1)}G / {(gpu.vramTotalMB / 1024).toFixed(0)}G 可用
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  style={{
                    width: `${gpu.vramTotalMB > 0 ? Math.min(100, Math.round((gpu.vramUsedMB / gpu.vramTotalMB) * 100)) : 0}%`,
                  }}
                  className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-400">
                <span>已扫描主模型：{unetCount} 个</span>
                {gpu.comfyVersion && <span>ComfyUI {gpu.comfyVersion}</span>}
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300/90">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>{isCloudMode ? '云端实例未连通，请检查链接或是否已开机' : '本地 ComfyUI 未运行，可切换云端算力直接生图'}</span>
            </div>
          )}
        </div>
      </div>

      {/* Main Scroll Area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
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

            {/* Optional Auth */}
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-2 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[10.5px] text-zinc-300">
                  <KeyRound className="h-3 w-3 text-zinc-400" /> 访问鉴权（多数平台留空即可）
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
                    form.authType === 'basic' ? '输入 用户名:密码' : '输入鉴权 Token / 密钥'
                  }
                  className="w-full rounded-lg border border-white/[0.08] bg-black/40 px-2 py-1 text-[11px] text-zinc-200 outline-none select-text"
                />
              )}
            </div>

            {/* Live Test Result Banner */}
            {testResult && (
              <div
                className={`rounded-xl border p-2 text-[11px] ${
                  testResult.ok
                    ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-200'
                    : 'border-rose-400/35 bg-rose-500/12 text-rose-200'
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
                        {(testResult.remoteGpu.vramTotalMB / 1024).toFixed(0)}GB 显存 ·{' '}
                        {testResult.unetCount || 0} 个主模型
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
                className="flex items-center justify-center gap-1 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2 text-[11.5px] text-zinc-200 hover:bg-white/12 disabled:opacity-50"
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
            <button
              type="button"
              onClick={() => openNewCloudForm('xiangongyun')}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/18 py-2 text-[12px] font-medium text-sky-100 hover:bg-sky-500/28 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加云端节点（仙宫云 / AutoDL / RunPod）</span>
            </button>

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
                        ? 'border-sky-400/45 bg-sky-500/12'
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
                        <span className="flex flex-1 items-center gap-1 text-[11px] font-medium text-emerald-300">
                          <Check className="h-3.5 w-3.5" /> 当前使用中
                        </span>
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
