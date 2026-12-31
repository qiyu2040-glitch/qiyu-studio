import { openHub } from '../services/workflowHub';
import React, { useEffect, useState } from 'react';
import { X, Cpu, CheckCircle2, AlertTriangle, Download, Play, Trash2, RefreshCw, Loader2, Power, Terminal, ChevronDown } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';

export const HardwareWorkflowModal: React.FC = () => {
  const open = useStudioStore((s) => s.hardwareModalOpen);
  const setOpen = useStudioStore((s) => s.setHardwareModalOpen);
  const hardware = useStudioStore((s) => s.hardware);
  const comfy = useStudioStore((s) => s.comfy);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [workflows, setWorkflows] = useState<Array<{ filename: string; nodeCount: number; linkCount: number; groups: string[]; error?:string }>>([]);
  const [validation, setValidation] = useState<Record<string, { missingNodes: string[];error?:string;connected?:boolean }>>({});
  const [starting, setStarting] = useState(false);
  const [validating, setValidating] = useState(false);
  const [dupAudit, setDupAudit] = useState<{
    root: string;
    totalReclaimableGB: number;
    groups: Array<{
      fingerprint: string;
      basename: string;
      category: string;
      sizeGB: number;
      keep: { rel: string; sizeGB: number };
      duplicates: Array<{ rel: string; sizeGB: number }>;
    }>;
  } | null>(null);
  const [scanningDups, setScanningDups] = useState(false);
  const [cleaningDups, setCleaningDups] = useState(false);
  const [selectedDups, setSelectedDups] = useState<string[]>([]);
  const [confirmExit, setConfirmExit] = useState(false);
  const [shuttingDown, setShuttingDown] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logsData, setLogsData] = useState<{ logsDir: string; comfyLog: string; studioLog: string } | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [showAllWorkflows, setShowAllWorkflows] = useState(false);
  const refreshHardware = useStudioStore((s) => s.refreshHardware);

  const handleLoadLogs = async () => {
    setLogsOpen(true);
    setLoadingLogs(true);
    try {
      const res = await api.getSystemLogs();
      setLogsData(res);
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleSafeShutdown = async () => {
    if (!confirmExit) {
      setConfirmExit(true);
      setTimeout(() => setConfirmExit(false), 5000);
      return;
    }
    setShuttingDown(true);
    try {
      const result = await api.shutdownStudio();
      pushToast(result.message, 'success');
      setTimeout(() => {
        try { window.close(); } catch {}
      }, 900);
    } catch (err) {
      pushToast((err as Error).message, 'error');
      setShuttingDown(false);
      setConfirmExit(false);
    }
  };

  const handleScanDuplicates = async () => {
    setScanningDups(true);
    try {
      const r = await api.getDuplicateModels();
      setDupAudit(r);
      setSelectedDups(r.groups.flatMap((g) => g.duplicates.map((d) => d.rel)));
      pushToast(
        r.groups.length > 0
          ? `检测到 ${r.groups.length} 组 SHA-256 完全一致的重复权重，可安全释放 ${r.totalReclaimableGB} GB`
          : '模型目录非常干净，未发现重复权重',
        'info'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setScanningDups(false);
    }
  };

  const handleCleanSelectedDuplicates = async () => {
    if (!selectedDups.length) return;
    setCleaningDups(true);
    try {
      const r = await api.cleanDuplicateModels(selectedDups);
      pushToast(`已安全清理 ${r.deleted.length} 个重复副本，释放 ${r.freedGB} GB 磁盘空间`, 'success');
      await handleScanDuplicates();
      await refreshHardware();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setCleaningDups(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    api.getWorkflows().then((r) => setWorkflows(r.workflows || [])).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const handleStartComfy = async () => {
    setStarting(true);
    try {
      const r = await api.startComfy();
      await refreshComfy();
      pushToast(r.alreadyRunning ? `已连接本地 ComfyUI (${r.baseUrl})` : `本地 ComfyUI v0.45.0 已启动 (${r.baseUrl})`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleValidateAll = async () => {
    setValidating(true);
    try {
      const r = await api.validateWorkflows();
      const map: Record<string, { missingNodes: string[];error?:string;connected?:boolean }> = {};
      r.reports.forEach((rep) => {
        map[rep.filename] = rep;
      });
      setValidation(map);
      pushToast(r.connected ? `已完成 ${r.reports.length} 套 ComfyUI 工作流节点在线校验` : 'ComfyUI 未运行，仅完成本地结构检查', r.connected ? 'success' : 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
      onMouseDown={() => setOpen(false)}
    >
      <div
        className="flex max-h-[84vh] w-full max-w-[820px] flex-col rounded-[20px] libtv-glass overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Cpu className="h-4 w-4 text-sky-400" />
            <span className="text-[14px] font-medium text-white">本机硬件监控 & ComfyUI 运行环境</span>
          </div>
          <div className="flex items-center gap-2">
            <button className="rounded-lg border border-sky-400/30 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/25" onClick={()=>{setOpen(false);openHub({page:'workflow'});}}>打开本地工作台 →</button>
            <button
              type="button"
              onClick={() => (logsOpen ? setLogsOpen(false) : handleLoadLogs())}
              className="flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[11.5px] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
              title="查看静默后台运行的 ComfyUI 与工作台日志"
            >
              <Terminal className="h-3.5 w-3.5 text-sky-400" />
              <span>{logsOpen ? '收起日志' : '运行日志'}</span>
            </button>
            <button
              type="button"
              disabled={shuttingDown}
              onClick={handleSafeShutdown}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                confirmExit
                  ? 'border-rose-400/60 bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              }`}
              title="关闭工作台及其启动的引擎，保留外部 ComfyUI"
            >
              {shuttingDown ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Power className="h-3.5 w-3.5" />}
              <span>{shuttingDown ? '正在释放退出…' : confirmExit ? '再次点击确认彻底退出' : '安全退出工作台'}</span>
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-[12.5px]">
          {logsOpen && (
            <div className="rounded-2xl border border-sky-500/25 bg-[#121318] p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-sky-200">
                  <Terminal className="h-3.5 w-3.5 text-sky-400" />
                  <span>静默后台运行日志</span>
                  {logsData?.logsDir && <span className="text-[10.5px] font-normal text-zinc-500">({logsData.logsDir})</span>}
                </div>
                <button
                  type="button"
                  onClick={handleLoadLogs}
                  disabled={loadingLogs}
                  className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.12]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingLogs ? 'animate-spin' : ''}`} /> 刷新
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="mb-1 text-[10.5px] text-zinc-400">ComfyUI (8189) 日志</div>
                  <pre className="max-h-40 overflow-auto rounded-xl bg-black/50 p-2.5 font-mono text-[10.5px] leading-relaxed text-zinc-300 whitespace-pre-wrap">
                    {logsData?.comfyLog || '（暂无静默日志文件，使用桌面图标启动后将自动记录）'}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-[10.5px] text-zinc-400">Studio 后端 (3090) 日志</div>
                  <pre className="max-h-40 overflow-auto rounded-xl bg-black/50 p-2.5 font-mono text-[10.5px] leading-relaxed text-zinc-300 whitespace-pre-wrap">
                    {logsData?.studioLog || '（暂无静默日志文件，使用桌面图标启动后将自动记录）'}
                  </pre>
                </div>
              </div>
            </div>
          )}
          {/* Hardware + ComfyUI Live Status */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3.5">
              <div className="text-[11px] text-zinc-500">GPU & 显存</div>
              {hardware && hardware.gpu.vramTotalMB > 0 && hardware.gpu.detected !== false ? (
                <>
                  <div className="mt-1 text-[13px] font-semibold text-white">{hardware.gpu.name}</div>
                  <div className="mt-1 text-[11.5px] text-sky-300">
                    {(hardware.gpu.vramTotalMB / 1024).toFixed(1)} GB VRAM · 可用 {(hardware.gpu.vramFreeMB / 1024).toFixed(1)} GB
                  </div>
                  {comfy.mode==='local' && hardware.gpu.comfyMemory && <div className="mt-1 text-[11px] text-sky-200">
                    ComfyUI 专用 {(hardware.gpu.comfyMemory.dedicatedMB/1024).toFixed(1)} GB · 共享 {(hardware.gpu.comfyMemory.sharedMB/1024).toFixed(1)} GB
                    <div className="text-zinc-400">共享部分使用系统内存，可能包含模型暂存。</div>
                  </div>}
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    CUDA sm_{hardware.gpu.computeCap || '-'} · Driver {hardware.gpu.driver || '-'}
                  </div>
                </>
              ) : comfy.connected && comfy.remoteGpu && comfy.remoteGpu.vramTotalMB > 0 ? (
                <>
                  <div className="mt-1 text-[13px] font-semibold text-white">{comfy.remoteGpu.name}</div>
                  <div className="mt-1 text-[11.5px] text-sky-300">
                    {(comfy.remoteGpu.vramTotalMB / 1024).toFixed(1)} GB VRAM · 可用 {(comfy.remoteGpu.vramFreeMB / 1024).toFixed(1)} GB
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    来自当前已连接的 ComfyUI 节点
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1 text-[13px] font-semibold text-amber-300">
                    {hardware ? '未检测到本地 NVIDIA GPU' : '检测本机 GPU 中…'}
                  </div>
                  <div className="mt-1 text-[11.5px] text-zinc-400">
                    {hardware ? 'nvidia-smi 不可用或无独立 N 卡' : '检测中…'}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    建议在左侧「云端算力」接入仙宫云 / AutoDL
                  </div>
                </>
              )}
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3.5">
              <div className="text-[11px] text-zinc-500">CPU & 内存实时负载</div>
              <div className="mt-1 truncate text-[13px] font-semibold text-white">
                {hardware?.cpu.model
                  ? `${hardware.cpu.model.replace(/\s+\d+-Core Processor/i, '').trim()} (${hardware.cpu.threads}T)`
                  : '检测本机 CPU 中…'}
              </div>
              <div className="mt-1 text-[11.5px] text-emerald-300">
                {hardware
                  ? `CPU ${hardware.cpu.usagePct ?? 0}% · 内存 ${hardware.ram.usedGB ?? Number((hardware.ram.totalGB - hardware.ram.freeGB).toFixed(1))}/${hardware.ram.totalGB} GB (${hardware.ram.usagePct ?? 0}%)`
                  : '检测中…'}
              </div>
              <div className="mt-0.5 text-[10.5px] text-zinc-400">{hardware?.tier || '正在识别硬件档位…'}</div>
            </div>

            <div className="flex flex-col justify-between rounded-2xl border border-white/[0.07] bg-[#18181A] p-3.5">
              <div>
                <div className="text-[11px] text-zinc-500">本地 ComfyUI 引擎</div>
                <div className="mt-1 flex items-center gap-1.5 text-[13px] font-semibold text-white">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${comfy.connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  <span className="truncate">
                    {comfy.connected ? `已连接 (${comfy.baseUrl.replace(/^https?:\/\//, '')})` : '未启动'}
                  </span>
                </div>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                {!comfy.connected ? (
                  <button
                    type="button"
                    disabled={starting}
                    onClick={handleStartComfy}
                    className="flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/35"
                  >
                    {starting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />} 启动 ComfyUI
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.freeVram(true);
                        pushToast('已请求 ComfyUI 清理显存与模型缓存', 'success');
                      } catch(error) {
                        pushToast('清理缓存失败：'+(error as Error).message,'error');
                      }
                    }}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.14]"
                  >
                    <Trash2 className="h-3 w-3" /> 释放显存
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => refreshComfy()}
                  className="rounded-lg bg-white/[0.06] p-1.5 text-zinc-400 hover:text-white"
                  title="重新探测"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Native ComfyUI JSON Workflow Suite (Show 2 Core Defaults, fold the rest) */}
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-white">内置参考 ComfyUI 工作流模板（默认展示 2 套通用基础模板）</div>
                <div className="text-[11px] text-zinc-400">建议在左侧「自定义工作流」导入并管理你自己机器适用的 ComfyUI API JSON</div>
              </div>
              <button
                type="button"
                disabled={validating}
                onClick={handleValidateAll}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 py-1.5 text-[11.5px] text-sky-300 hover:bg-sky-500/25"
              >
                {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                节点在线校验
              </button>
            </div>

            {(() => {
              const visibleWfs = showAllWorkflows ? workflows : workflows.slice(0, 2);
              const hiddenCount = Math.max(0, workflows.length - 2);
              return (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    {visibleWfs.map((wf) => {
                      const v = validation[wf.filename];
                      const ok = v?.connected && !v.error && v.missingNodes.length === 0;
                      return (
                        <div
                          key={wf.filename}
                          className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#18181A] px-3.5 py-2.5"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate text-[12px] font-medium text-zinc-100">{wf.filename}</div>
                            <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-zinc-500">
                              <span>{wf.nodeCount} 节点 · {wf.linkCount} 连线</span>
                              {(wf.error||v?.error)?<span className="text-rose-300" title={wf.error||v.error}>读取或校验失败</span>:v&&!v.connected?<span className="text-amber-300">离线，未验证依赖</span>:v && (
                                ok ? (
                                  <span className="flex items-center gap-0.5 text-emerald-400">
                                    <CheckCircle2 className="h-3 w-3" /> 节点可用
                                  </span>
                                ) : (
                                  <span className="flex items-center gap-0.5 text-amber-400">
                                    <AlertTriangle className="h-3 w-3" /> 缺: {v.missingNodes.join(', ')}
                                  </span>
                                )
                              )}
                            </div>
                          </div>
                          <a
                            href={`/api/workflows/${encodeURIComponent(wf.filename)}`}
                            download={wf.filename}
                            className="flex shrink-0 items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.15]"
                          >
                            <Download className="h-3 w-3" /> 导出
                          </a>
                        </div>
                      );
                    })}
                  </div>
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllWorkflows((v) => !v)}
                      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] py-1.5 text-[11px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 transition-colors"
                    >
                      <span>{showAllWorkflows ? '收起其余高级模板' : `展开其余 ${hiddenCount} 套内置参考模板`}</span>
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAllWorkflows ? 'rotate-180' : ''}`} />
                    </button>
                  )}
                </>
              );
            })()}
          </div>

          {/* Detected Local Weights Summary + Local VLM + Safe Duplicate Model Auditor */}
          {hardware && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-white/[0.07] bg-[#18181A] p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px] font-medium text-zinc-200">
                    本地 ComfyUI 统一权重库 & 本地多模态视觉大脑
                  </div>
                  <div className="flex items-center gap-1.5">
                    {hardware.localVlm && (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10.5px] border ${
                          hardware.localVlm.downloaded
                            ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
                            : hardware.localVlm.downloading
                              ? 'border-sky-400/35 bg-sky-500/15 text-sky-200'
                              : 'border-white/15 bg-white/[0.06] text-zinc-300'
                        }`}
                      >
                        {hardware.localVlm.downloaded
                          ? `Qwen2.5-VL-3B 已就绪${hardware.localVlm.loadedInVram ? ' (显存热态)' : ' (按需加载)'}`
                          : hardware.localVlm.downloading
                            ? 'Qwen2.5-VL-3B 后台加载中…'
                            : 'Qwen2.5-VL-3B 未安装（按需启用）'}
                      </span>
                    )}
                    {hardware.localVlm?.loadedInVram && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.unloadVlm();
                          await refreshHardware();
                          pushToast('已卸载本地 Qwen2.5-VL 显存占用', 'success');
                        }}
                        className="rounded-lg bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-white/15"
                      >
                        释放视觉大脑显存
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={scanningDups}
                      onClick={handleScanDuplicates}
                      className="flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/[0.12] px-2.5 py-1 text-[11px] text-amber-200 hover:bg-amber-500/[0.22]"
                    >
                      {scanningDups ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      扫描重复模型释放空间
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] text-zinc-400">
                  <div>扩散与超分模型：{hardware.localModels.diffusion.length} 个（H3 / MOSS / SeedVR2 / Kandinsky SR）</div>
                  <div>文本编码器：{hardware.localModels.textEncoders.length} 个（Qwen3-VL 32B / Qwen3.5-9B）</div>
                  <div>LoRA & 潜空间超分：{hardware.localModels.loras.length} 个 LoRA · {hardware.localModels.latentUpscalers.length} 个 3D/VSR 超分</div>
                </div>
              </div>

              {dupAudit && dupAudit.groups.length > 0 && (
                <div className="rounded-2xl border border-amber-400/25 bg-amber-500/[0.05] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[12px] font-medium text-amber-200">
                      发现 {dupAudit.groups.length} 组 SHA-256 完全相同的重复模型副本（可安全释放 {dupAudit.totalReclaimableGB} GB，保留标准主副本）
                    </div>
                    <button
                      type="button"
                      disabled={cleaningDups || selectedDups.length === 0}
                      onClick={handleCleanSelectedDuplicates}
                      className="flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-45"
                    >
                      {cleaningDups ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                      清理已勾选副本 ({selectedDups.length})
                    </button>
                  </div>
                  <div className="max-h-[180px] space-y-1.5 overflow-y-auto pr-1 text-[11px]">
                    {dupAudit.groups.map((g) => (
                      <div key={g.fingerprint} className="rounded-xl border border-white/10 bg-black/35 px-3 py-2">
                        <div className="flex items-center justify-between text-zinc-200">
                          <span className="truncate font-medium">{g.basename}</span>
                          <span className="shrink-0 font-mono text-amber-300">{g.sizeGB} GB</span>
                        </div>
                        <div className="mt-1 text-[10.5px] text-emerald-300/90">保留主本：{g.keep.rel}</div>
                        {g.duplicates.map((d) => {
                          const checked = selectedDups.includes(d.rel);
                          return (
                            <label key={d.rel} className="mt-1 flex cursor-pointer items-center gap-1.5 text-[10.5px] text-zinc-300">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedDups((prev) =>
                                    e.target.checked ? [...prev, d.rel] : prev.filter((x) => x !== d.rel)
                                  )
                                }
                                className="accent-amber-400"
                              />
                              <span className="truncate text-rose-300/90">冗余副本：{d.rel}</span>
                            </label>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
