import { AdvancedOptions } from './AdvancedOptions';
import { openHub } from '../services/workflowHub';
import {PreviewTile} from './PreviewTile';
import {CanvasControlSettings} from './CanvasControlSettings'
import {Maintenance} from './Maintenance';
import {Gallery} from './Gallery'
import {Locations,ExpressionSettings} from './StudioExtras';
import React, { useEffect, useState } from 'react';
import {
  X,
  Settings,
  Clock,
  Eraser,
  SlidersHorizontal,
  Cpu,
  FolderOpen,
  Save,
  RotateCcw,
  Trash2,
  Download,
  Archive,
  Loader2,
  Check,
  Cloud,
  KeyRound,
  Wifi,
  Power,
  Terminal,
  Grid,
  Map as MapIcon,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import type { CacheSettings } from '../types/canvas';

export type SettingsModalTab = 'expressions' | 'autosave' | 'vram' | 'canvas' | 'engine' | 'control' | 'maintenance';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsModalTab;
  cacheSettings: CacheSettings;
  onUpdateCacheSettings: (patch: Partial<CacheSettings>) => Promise<void>;
  onManualClearCache: (forceUnloadModels?: boolean) => Promise<void>;
  clearingCache: boolean;
  onOpenFolderPicker: (initialDir: string, onPicked: (dir: string) => void) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab = 'autosave',
  cacheSettings,
  onUpdateCacheSettings,
  onManualClearCache,
  clearingCache,
  onOpenFolderPicker,
  onClose,
}) => {
  const autosaveSettings = useStudioStore((s) => s.autosaveSettings);
  const autosaveSnapshots = useStudioStore((s) => s.autosaveSnapshots);
  const autosavesDir = useStudioStore((s) => s.autosavesDir);
  const refreshAutosave = useStudioStore((s) => s.refreshAutosave);
  const updateAutosaveSettings = useStudioStore((s) => s.updateAutosaveSettings);
  const triggerAutosaveSnapshot = useStudioStore((s) => s.triggerAutosaveSnapshot);
  const restoreAutosaveSnapshot = useStudioStore((s) => s.restoreAutosaveSnapshot);
  const deleteAutosaveSnapshot = useStudioStore((s) => s.deleteAutosaveSnapshot);
  const saveToServer = useStudioStore((s) => s.saveToServer);
  React.useEffect(() => {
    const sync = () => {
      setCompact(localStorage.getItem('qiyu.lowMemory') === '1');
      setLowSpecVideo(localStorage.getItem('qiyu.lowSpecVideo') === '1');
    };
    window.addEventListener('desk-display', sync);
    return () => window.removeEventListener('desk-display', sync);
  }, []);
  const [compact, setCompact] = React.useState(() => localStorage.getItem('qiyu.lowMemory') === '1');
  const [lowSpecVideo, setLowSpecVideo] = React.useState(() => localStorage.getItem('qiyu.lowSpecVideo') === '1');
  const hardware = useStudioStore((s) => s.hardware);
  const refreshHardware = useStudioStore((s) => s.refreshHardware);
  const comfy = useStudioStore((s) => s.comfy);
  const snapToGrid = useStudioStore((s) => s.snapToGrid);
  const toggleSnapGrid = useStudioStore((s) => s.toggleSnapGrid);
  const minimapOpen = useStudioStore((s) => s.minimapOpen);
  const toggleMinimap = useStudioStore((s) => s.toggleMinimap);
  const toolMode = useStudioStore((s) => s.toolMode);
  const setToolMode = useStudioStore((s) => s.setToolMode);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const setSidebarTab = useStudioStore((s) => s.setSidebarTab);
  const setHardwareModalOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [dirDraft, setDirDraft] = useState('');
  const [savingDir, setSavingDir] = useState(false);
  const [unloadingVlm, setUnloadingVlm] = useState(false);

  // LLM quick settings
  const [llmEnabled, setLlmEnabled] = useState(false);
  const [llmProvider, setLlmProvider] = useState('DeepSeek V4.1');
  const [llmBaseUrl, setLlmBaseUrl] = useState('https://api.deepseek.com/v1');
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmModel, setLlmModel] = useState('deepseek-flash');
  const [llmTesting, setLlmTesting] = useState(false);
  const [llmSaving, setLlmSaving] = useState(false);

  // Logs preview
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsText, setLogsText] = useState('');
  const [shuttingDown, setShuttingDown] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    refreshAutosave();
    refreshHardware();
  }, [open, initialTab, refreshAutosave, refreshHardware]);

  useEffect(() => {
    setDirDraft(autosaveSettings.customDir || autosavesDir || '');
  }, [autosaveSettings.customDir, autosavesDir]);

  useEffect(() => {
    if (!llmConfig) return;
    setLlmEnabled(Boolean(llmConfig.enabled));
    setLlmProvider(llmConfig.providerName || 'DeepSeek V4.1');
    setLlmBaseUrl(llmConfig.baseUrl || 'https://api.deepseek.com/v1');
    setLlmApiKey('');
    setLlmModel(llmConfig.model || 'deepseek-flash');
  }, [llmConfig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleApplyDir = async (nextDir: string) => {
    setSavingDir(true);
    try {
      await updateAutosaveSettings({ customDir: nextDir.trim() });
    } finally {
      setSavingDir(false);
    }
  };

  const handleUnloadVlm = async () => {
    setUnloadingVlm(true);
    try {
      await api.unloadVlm();
      await refreshHardware();
      pushToast('已卸载本地 Qwen2.5-VL 显存占用', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setUnloadingVlm(false);
    }
  };

  const handleTestLlm = async () => {
    setLlmTesting(true);
    try {
      const res = await api.testLlmConnection({
        enabled: true,
        providerName: llmProvider,
        baseUrl: llmBaseUrl.trim(),
        ...(llmApiKey.trim() ? { apiKey: llmApiKey.trim() } : {}),
        model: llmModel.trim(),
      });
      pushToast(
        res.ok
          ? `连接成功 (${res.latencyMs}ms · ${res.provider || llmModel})`
          : res.error || '大模型连接失败',
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLlmTesting(false);
    }
  };

  const handleSaveLlm = async () => {
    setLlmSaving(true);
    try {
      await saveLlmConfig({
        enabled: llmEnabled,
        providerName: llmProvider.trim() || 'Custom LLM',
        baseUrl: llmBaseUrl.trim(),
        ...(llmApiKey.trim() ? { apiKey: llmApiKey.trim() } : {}),
        model: llmModel.trim(),
      });
      setLlmApiKey('');
      pushToast('已保存大模型 API 设置', 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLlmSaving(false);
    }
  };

  const handleLoadLogs = async () => {
    setLogsOpen((v) => !v);
    if (!logsOpen) {
      try {
        const res = await api.getSystemLogs();
        setLogsText(res.studioLog || res.comfyLog || '暂无运行日志（使用一键启动脚本后会记录在 data/logs/）');
      } catch (err) {
        setLogsText(`读取日志失败: ${(err as Error).message}`);
      }
    }
  };

  const handleSafeShutdown = async () => {
    if (!window.confirm('确认卸载本地显存并安全关闭 弃淤画布 后台与 ComfyUI 服务吗？')) return;
    setShuttingDown(true);
    try {
      const res = await api.shutdownStudio();
      pushToast(res.message || '后台服务正在安全退出', 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setShuttingDown(false);
    }
  };

  const navItems: Array<{ id: SettingsModalTab; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id:'maintenance',label:'更新与修复',Icon:Download },
    { id:'expressions',label:'表情与图库',Icon:SlidersHorizontal },
    { id: 'autosave', label: '自动保存与目录', Icon: Clock },
    { id: 'vram', label: '显存与缓存', Icon: Eraser },
    { id: 'canvas', label: '画布与快捷键', Icon: SlidersHorizontal },
    { id: 'engine', label: '大模型与服务', Icon: Cpu },
    { id: 'control', label: 'MCP 与 CLI', Icon: Terminal },
  ];

  return (
    <div
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      data-studio-settings
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="flex h-[580px] max-h-[88vh] w-[780px] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#16171b]/[0.95] shadow-[0_28px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
            <Settings className="h-4 w-4 text-sky-400" />
            <span>系统设置 · 弃淤画布</span>
          </div>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1">
          {/* Left Tab Rail */}
          <div className="w-[178px] shrink-0 border-r border-white/[0.07] bg-black/25 p-2.5 space-y-1">
            {navItems.map(({ id, label, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[12px] transition-colors ${
                    active
                      ? 'bg-sky-500/[0.18] text-sky-100 font-medium border border-sky-400/30'
                      : 'border border-transparent text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sky-300' : 'text-zinc-500'}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Right Content Panel */}
          <div className="min-w-0 flex-1 overflow-y-auto p-5 text-[12px] space-y-4" key={tab}>
            {tab==='control' && <CanvasControlSettings/>}
            {/* TAB 1: AUTOSAVE & PATHS */}
            {tab==='maintenance'&&<Maintenance/>}
            {tab==='expressions'&&<><Gallery/><ExpressionSettings/></>}
            {tab === 'autosave' && (
              <>
                <Locations/>
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-white">定时自动保存工程</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {autosaveSettings.enabled
                          ? `已开启：每 ${autosaveSettings.intervalMinutes} 分钟自动留档备份，超过 ${autosaveSettings.maxFiles} 份自动清理最早第 1 份`
                          : '已关闭：仅在手动点击保存或按 Ctrl+S 时保存'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateAutosaveSettings({ enabled: !autosaveSettings.enabled })}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                        autosaveSettings.enabled ? 'bg-emerald-500' : 'bg-white/15'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                          autosaveSettings.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Interval */}
                  <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
                    <div className="text-[11px] text-zinc-400">自动保存间隔</div>
                    <div className="grid grid-cols-3 gap-2">
                      {([5, 10, 30] as const).map((mins) => {
                        const active = autosaveSettings.enabled && autosaveSettings.intervalMinutes === mins;
                        return (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => updateAutosaveSettings({ enabled: true, intervalMinutes: mins })}
                            className={`rounded-xl border py-2 text-[11.5px] font-medium transition-colors ${
                              active
                                ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                                : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white'
                            }`}
                          >
                            {mins} 分钟一次
                          </button>
                        );
                      })}
                    </div>
                  </div>

<AdvancedOptions area="backups" label="备份" summary={`保留 ${autosaveSettings.maxFiles} 份 · ${autosavesDir ? '查看或更改保存目录' : '默认目录'}`}>
                  {/* Rolling Retention Count */}
                  <div className="space-y-1.5 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>循环保留快照上限</span>
                      <span className="text-zinc-500">超出自动清理最早的第 1 份</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[3, 5, 10].map((cnt) => {
                        const active = autosaveSettings.maxFiles === cnt;
                        return (
                          <button
                            key={cnt}
                            type="button"
                            onClick={() => updateAutosaveSettings({ maxFiles: cnt })}
                            className={`rounded-xl border py-1.5 text-[11.5px] font-medium transition-colors ${
                              active
                                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
                                : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white'
                            }`}
                          >
                            最多保留 {cnt} 份
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Custom Save Directory (Uses Instant Zero-Hang In-App Folder Browser!) */}
                  <div className="space-y-2 border-t border-white/[0.06] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11.5px] font-medium text-zinc-200">自动保存目录（支持自定义路径）</span>
                      {autosaveSettings.customDir && (
                        <button
                          type="button"
                          onClick={() => handleApplyDir('')}
                          className="text-[11px] text-sky-300 hover:text-sky-200 hover:underline"
                        >
                          恢复默认目录
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        value={dirDraft}
                        onChange={(e) => setDirDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && dirDraft.trim()) {
                            handleApplyDir(dirDraft);
                          }
                        }}
                        placeholder="输入或浏览选择本地文件夹，如 D:\QiyuBackups"
                        className="min-w-0 flex-1 rounded-xl border border-white/[0.12] bg-black/50 px-3 py-2 font-mono text-[11px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-400/60 select-text"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onOpenFolderPicker(dirDraft || autosavesDir || '', async (pickedPath) => {
                            setDirDraft(pickedPath);
                            await handleApplyDir(pickedPath);
                          })
                        }
                        className="flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/[0.18] px-3 py-2 text-[11.5px] font-medium text-sky-100 hover:bg-sky-500/[0.28]"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-sky-300" />
                        <span>浏览目录</span>
                      </button>
                      {dirDraft.trim() !== (autosavesDir || '').trim() && (
                        <button
                          type="button"
                          disabled={savingDir}
                          onClick={() => handleApplyDir(dirDraft)}
                          className="flex shrink-0 items-center gap-1 rounded-xl bg-sky-500 px-3 py-2 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
                        >
                          {savingDir ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          <span>应用</span>
                        </button>
                      )}
                    </div>
                    <div className="text-[10.5px] text-zinc-500">
                      当前生效目录：<span className="font-mono text-zinc-300 break-all">{autosavesDir || '默认目录'}</span>
                    </div>
                  </div>
</AdvancedOptions>
                </div>

                {/* Quick Actions + Snapshots History */}
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-medium text-white">
                      自动保存快照历史 ({autosaveSnapshots.length}/{autosaveSettings.maxFiles})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => saveToServer()}
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10"
                      >
                        <Save className="h-3 w-3" /> 立即保存
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerAutosaveSnapshot('manual')}
                        className="flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30"
                      >
                        <Clock className="h-3 w-3" /> 立即备份快照
                      </button>
                      <a
                        href="/api/backup/export"
                        download
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10"
                      >
                        <Download className="h-3 w-3" /> 导出 JSON
                      </a>
                      <a
                        href="/api/backup/export-zip"
                        download
                        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] text-sky-300 hover:bg-white/10"
                      >
                        <Archive className="h-3 w-3" /> 导出完整包
                      </a>
                    </div>
                  </div>

                  {autosaveSnapshots.length === 0 ? (
                    <div className="rounded-xl bg-white/[0.02] py-4 text-center text-[11px] text-zinc-500">
                      当前目录暂无备份快照，点击上方「立即备份快照」或等待定时保存生成
                    </div>
                  ) : (
                    <div className="max-h-[180px] space-y-1.5 overflow-y-auto pr-0.5">
                      {autosaveSnapshots.map((snap, idx) => {
                        const d = new Date(snap.createdAt);
                        const labelTime = Number.isFinite(d.getTime())
                          ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
                          : snap.filename;
                        return (
                          <div
                            key={snap.filename}
                            className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[11.5px] text-zinc-100">
                                <span className="font-mono">{labelTime}</span>
                                {idx === 0 && (
                                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] text-emerald-300">最新</span>
                                )}
                                <span className="text-[10.5px] text-zinc-400 truncate">{snap.projectName}</span>
                              </div>
                              <div className="text-[10px] text-zinc-500">
                                {snap.canvasCount} 画布 · {snap.nodeCount} 节点 · {snap.sizeKB} KB · {snap.reason === 'manual' ? '手动快照' : '定时自动'}
                              </div>
                            </div>
                            {!!snap.pages?.length&&<details className="shrink-0 text-xs text-zinc-400 relative">
                              <summary className="cursor-pointer text-sky-300">预览</summary>
                              <div className="max-h-32 overflow-y-auto">{snap.pages.map((page,i)=><div key={i} className="flex items-center gap-2 my-1">
                                {page.cover&&<div className="w-14 h-9 overflow-hidden rounded"><PreviewTile url={page.cover} video={page.video}/></div>}
                                <span className="max-w-32 truncate">{page.name} · {page.count} 节点</span>
                              </div>)}</div>
                            </details>}
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  restoreAutosaveSnapshot(snap.filename);
                                  onClose();
                                }}
                                className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/35"
                              >
                                <RotateCcw className="h-3 w-3" /> 恢复
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteAutosaveSnapshot(snap.filename)}
                                className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* TAB 2: VRAM & CACHE */}
            {tab === 'vram' && (
              <>
                <button onClick={()=>{onClose();openHub({page:'engine'});}} className="flex w-full justify-between rounded-xl border border-sky-400/20 bg-sky-400/[.06] p-4 text-[13px] text-sky-200 hover:bg-sky-400/10"><span>打开本地工作台 · 环境设置</span><span>整合包接入 · 共享模型 · 环境快照 · 镜像测速 →</span></button>
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="text-[13px] font-medium text-white">画布显示与新建节点起始规格（独立开关）</div>
                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                    <div>
                      <div className="font-medium text-zinc-100">画布轻量显示模式</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        减少超大分镜画布的屏外预加载边距与连线动态光效，仅优化浏览器界面流畅度，绝不改变任何节点的分辨率与秒数
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={compact}
                      onChange={(e) => {
                        localStorage.setItem('qiyu.lowMemory', e.target.checked ? '1' : '0');
                        setCompact(e.target.checked);
                        window.dispatchEvent(new Event('desk-display'));
                      }}
                      className="mt-1 h-4 w-4 accent-sky-400"
                    />
                  </label>
                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                    <div>
                      <div className="font-medium text-zinc-100">新建本地视频采用低显存保守规格</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        开启后新建本地视频默认设为 {hardware?.gpu?.vramTotalMB && hardware.gpu.vramTotalMB <= 8192 ? '384P / 3 秒' : '480P / 3 秒'}；关闭时保持标准 544P / 5 秒（不影响已有节点和自定义预设）
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={lowSpecVideo}
                      onChange={(e) => {
                        localStorage.setItem('qiyu.lowSpecVideo', e.target.checked ? '1' : '0');
                        setLowSpecVideo(e.target.checked);
                        window.dispatchEvent(new Event('desk-display'));
                      }}
                      className="mt-1 h-4 w-4 accent-sky-400"
                    />
                  </label>
                  <p className="text-xs text-zinc-400 leading-5">
                    显存参考：≤8 GB 建议 384P / 3 秒，12 GB 建议 480P / 3 秒，≥16 GB 建议 544P / 5 秒起步。
                    {hardware?.gpu?.vramTotalMB?(' 当前空闲 '+(hardware.gpu.vramFreeMB/1024).toFixed(1)+' GB。'+
                      (hardware.gpu.vramFreeMB<4096?'建议关闭采样预览，先短片试跑。':'建议先单任务测试。')):''}
                  </p>
                  <div className="text-[13px] font-medium text-white">生成后显存与缓存清理策略</div>
                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                    <div>
                      <div className="font-medium text-zinc-100">生成视频后自动清缓存</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
每条视频完成后释放临时缓存，减少连续生成时的显存压力。
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={cacheSettings.autoClearAfterVideo}
                      onChange={(e) => onUpdateCacheSettings({ autoClearAfterVideo: e.target.checked })}
                      className="mt-1 h-4 w-4 accent-emerald-400"
                    />
                  </label>
<AdvancedOptions area="vram" label="显存清理" summary={cacheSettings.unloadModelsOnClear ? '清缓存时同时卸载模型' : '卸载模型与手动清理'} active={cacheSettings.unloadModelsOnClear}>
                  <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
                    <div>
                      <div className="font-medium text-zinc-100">清缓存时同时卸载模型</div>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        开启后释放最彻底（适合 12G/16G 显存切换不同大模型）；关闭则保留权重驻留显存，下次同模型出片更快
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={cacheSettings.unloadModelsOnClear}
                      onChange={(e) => onUpdateCacheSettings({ unloadModelsOnClear: e.target.checked })}
                      className="mt-1 h-4 w-4 accent-sky-400"
                    />
                  </label>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      disabled={clearingCache}
                      onClick={() => onManualClearCache(false)}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.05] py-2 text-[11.5px] text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                    >
                      {clearingCache ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eraser className="h-3.5 w-3.5 text-sky-300" />}
                      <span>仅清缓存</span>
                    </button>
                    <button
                      type="button"
                      disabled={clearingCache}
                      onClick={() => onManualClearCache(true)}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/20 py-2 text-[11.5px] font-medium text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-50"
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      <span>清缓存并卸载模型</span>
                    </button>
                    <button
                      type="button"
                      disabled={unloadingVlm}
                      onClick={handleUnloadVlm}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/20 py-2 text-[11.5px] font-medium text-violet-100 hover:bg-violet-500/30 disabled:opacity-50"
                    >
                      {unloadingVlm ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cpu className="h-3.5 w-3.5" />}
                      <span>卸载视觉模型</span>
                    </button>
                  </div>
</AdvancedOptions>
                </div>

                {hardware && (
                  <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-2 text-[11.5px]">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-white">当前本机硬件与 VLM 实时状态</span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          setHardwareModalOpen(true);
                        }}
                        className="text-[11px] text-sky-300 hover:underline"
                      >
                        打开硬件检测与重复模型清理 →
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-zinc-300">
                      <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                        <div className="text-[10.5px] text-zinc-500">显卡与显存</div>
                        <div className="mt-0.5 truncate font-medium">{hardware.gpu.name || '未检测到独立 GPU'}</div>
                        {hardware.gpu.vramTotalMB > 0 && (
                          <div className="text-[11px] text-emerald-300 tabular-nums">
                            已用 {(hardware.gpu.vramUsedMB / 1024).toFixed(1)}G / {(hardware.gpu.vramTotalMB / 1024).toFixed(1)}G（{hardware.gpu.utilizationPct}%）
                          </div>
                        )}
                      </div>
                      <div className="rounded-xl bg-white/[0.03] px-3 py-2">
                        <div className="text-[10.5px] text-zinc-500">本地视觉反推模型 (Qwen2.5-VL)</div>
                        <div className="mt-0.5 font-medium">
                          {hardware.localVlm?.loadedInVram ? '当前已加载至显存' : '当前已卸载（零显存占用）'}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          CPU {hardware.cpu.usagePct ?? 0}% · 内存 {(hardware.ram.usedGB ?? 0).toFixed(1)}/{hardware.ram.totalGB}G
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 3: CANVAS & SHORTCUTS */}
            {tab === 'canvas' && (
              <>
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="text-[13px] font-medium text-white">画布操作偏好</div>
                  <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <Grid className="h-4 w-4 text-sky-400" />
                      <div>
                        <div className="font-medium text-zinc-100">节点网格自动吸附</div>
                        <div className="text-[10.5px] text-zinc-400">新节点对齐网格，拖动时吸附边缘或中心。按住 Alt 暂停吸附</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSnapGrid()}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        snapToGrid ? 'bg-sky-500' : 'bg-white/15'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${snapToGrid ? 'translate-x-4' : 'translate-x-1'}`} />
                    </button>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <MapIcon className="h-4 w-4 text-emerald-400" />
                      <div>
                        <div className="font-medium text-zinc-100">显示画布缩略小地图</div>
                        <div className="text-[10.5px] text-zinc-400">在画布左下角显示全局鸟瞰导航图（快捷键 M）</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleMinimap()}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                        minimapOpen ? 'bg-emerald-500' : 'bg-white/15'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${minimapOpen ? 'translate-x-4' : 'translate-x-1'}`} />
                    </button>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                    <div>
                      <div className="font-medium text-zinc-100">默认鼠标工具模式</div>
                      <div className="text-[10.5px] text-zinc-400">随时可用 V（选择框选）或 C（快捷连线）切换</div>
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-black/40 p-1">
                      <button
                        type="button"
                        onClick={() => setToolMode('select')}
                        className={`rounded-md px-2.5 py-1 text-[11px] ${toolMode === 'select' ? 'bg-sky-500/25 text-sky-200 font-medium' : 'text-zinc-400 hover:text-white'}`}
                      >
                        选择 (V)
                      </button>
                      <button
                        type="button"
                        onClick={() => setToolMode('connect')}
                        className={`rounded-md px-2.5 py-1 text-[11px] ${toolMode === 'connect' ? 'bg-sky-500/25 text-sky-200 font-medium' : 'text-zinc-400 hover:text-white'}`}
                      >
                        连线 (C)
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-2">
                  <div className="text-[13px] font-medium text-white">常用画布 & 视频全屏快捷键</div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] text-zinc-400">
                    <div><span className="font-mono text-zinc-200">Ctrl + S</span> · 立即保存工程</div>
                    <div><span className="font-mono text-zinc-200">Ctrl + Z / Y</span> · 撤销 / 重做</div>
                    <div><span className="font-mono text-zinc-200">空格 + 拖动</span> · 平移无限画布</div>
                    <div><span className="font-mono text-zinc-200">单选视频按 F</span> · 一键全屏看片</div>
                    <div><span className="font-mono text-zinc-200">全屏 · 空格 / K</span> · 播放 / 暂停</div>
                    <div><span className="font-mono text-zinc-200">全屏 · ← / →</span> · 快退 / 快进 2s（Shift 5s）</div>
                    <div><span className="font-mono text-zinc-200">全屏 · , / .</span> · 暂停时逐帧前后步进</div>
                    <div><span className="font-mono text-zinc-200">全屏 · ↑ / ↓ / M</span> · 音量调节 / 静音</div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: LLM API & ENGINE */}
            {tab === 'engine' && (
              <>
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-white">
                      <KeyRound className="h-3.5 w-3.5 text-sky-400" />
                      <span>对话大模型 API（OpenAI 兼容）</span>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-zinc-300">
                      <input
                        type="checkbox"
                        checked={llmEnabled}
                        onChange={(e) => setLlmEnabled(e.target.checked)}
                        className="accent-sky-400"
                      />
                      <span>启用</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-zinc-400">
                    <span>用于创作 Agent、剧本拆分和提示词优化，需要支持对话的密钥。</span>
                    <button
                      type="button"
                      className="text-sky-300 hover:text-sky-200"
                      onClick={() => {
                        if (useStudioStore.getState().activeSidebarTab !== 'apis') setSidebarTab('apis');
                        onClose();
                      }}
                    >
                      配置生图与视频 API →
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <div className="mb-1 text-[10.5px] text-zinc-400">服务商名称</div>
                      <input
                        value={llmProvider}
                        onChange={(e) => setLlmProvider(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-[10.5px] text-zinc-400">模型 ID</div>
                      <input
                        value={llmModel}
                        onChange={(e) => setLlmModel(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                    <div className="col-span-2">
                      <div className="mb-1 text-[10.5px] text-zinc-400">接口地址（Base URL）</div>
                      <input
                        value={llmBaseUrl}
                        onChange={(e) => setLlmBaseUrl(e.target.value)}
                        className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                    <div className="col-span-2">
                      <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-400">
                        <span>API Key（留空则保持已保存密钥）</span>
                        {llmConfig?.hasApiKey && <span className="text-emerald-300">已保存密钥</span>}
                      </div>
                      <input
                        type="password"
                        value={llmApiKey}
                        onChange={(e) => setLlmApiKey(e.target.value)}
                        placeholder={llmConfig?.hasApiKey ? '已配置，如需更换请重新输入' : 'sk-...'}
                        className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 font-mono text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={llmTesting}
                      onClick={handleTestLlm}
                      className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                    >
                      {llmTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5 text-sky-400" />}
                      <span>测试连通</span>
                    </button>
                    <button
                      type="button"
                      disabled={llmSaving}
                      onClick={handleSaveLlm}
                      className="flex items-center gap-1 rounded-xl bg-sky-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      {llmSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      <span>保存 API 配置</span>
                    </button>
                  </div>
                </div>

                {/* ComfyUI Endpoint + Logs + Shutdown */}
                <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Cloud className="h-4 w-4 text-violet-300" />
                      <div>
                        <div className="font-medium text-white">
                          当前算力：{comfy.activeProfileName || (comfy.mode === 'cloud' ? '云端 ComfyUI' : '本地 ComfyUI')}
                        </div>
                        <div className="font-mono text-[10.5px] text-zinc-400">{comfy.baseUrl}</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        setSidebarTab('cloud');
                      }}
                      className="rounded-lg border border-violet-400/35 bg-violet-500/20 px-2.5 py-1 text-[11px] text-violet-100 hover:bg-violet-500/30"
                    >
                      切换本地 / 云端算力
                    </button>
                  </div>

                  <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
                    <button
                      type="button"
                      onClick={handleLoadLogs}
                      className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/10"
                    >
                      <Terminal className="h-3.5 w-3.5 text-zinc-400" />
                      <span>{logsOpen ? '收起运行日志' : '查看运行日志'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={shuttingDown}
                      onClick={handleSafeShutdown}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" />
                      <span>安全退出工作台</span>
                    </button>
                  </div>

                  {logsOpen && (
                    <pre className="max-h-[140px] overflow-auto rounded-xl border border-white/[0.07] bg-black/60 p-2.5 font-mono text-[10px] leading-relaxed text-zinc-300 whitespace-pre-wrap select-text">
                      {logsText}
                    </pre>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
