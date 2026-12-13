import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Folder,
  FolderOpen,
  FolderPlus,
  ArrowUp,
  HardDrive,
  Check,
  Loader2,
  RefreshCw,
  ChevronRight,
} from 'lucide-react';
import { api } from '../services/api';

interface FolderPickerModalProps {
  open: boolean;
  initialDir?: string;
  title?: string;
  onClose: () => void;
  onSelect: (selectedPath: string) => void;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  open,
  initialDir,
  title = '选择本地保存目录',
  onClose,
  onSelect,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [currentDir, setCurrentDir] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [parentDir, setParentDir] = useState('');
  const [drives, setDrives] = useState<string[]>([]);
  const [shortcuts, setShortcuts] = useState<Array<{ label: string; path: string }>>([]);
  const [dirs, setDirs] = useState<Array<{ name: string; path: string }>>([]);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [mkdirBusy, setMkdirBusy] = useState(false);

  const loadDir = useCallback(async (target?: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.browseDirs(target);
      setCurrentDir(res.currentDir);
      setPathInput(res.currentDir);
      setParentDir(res.parentDir || '');
      setDrives(res.drives || []);
      setShortcuts(res.shortcuts || []);
      setDirs(res.dirs || []);
    } catch (err) {
      setError((err as Error).message || '读取目录失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCreatingFolder(false);
    setNewFolderName('');
    loadDir(initialDir);
  }, [open, initialDir, loadDir]);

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

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !currentDir) return;
    setMkdirBusy(true);
    setError('');
    try {
      const res = await api.createDirectory(currentDir, clean);
      setCreatingFolder(false);
      setNewFolderName('');
      await loadDir(res.path);
    } catch (err) {
      setError((err as Error).message || '新建文件夹失败');
    } finally {
      setMkdirBusy(false);
    }
  };

  return (
    <div
      data-folder-picker="true"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[96] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex h-[520px] max-h-[86vh] w-[680px] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#16171b]/[0.96] shadow-[0_28px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2 text-[13.5px] font-medium text-white">
            <FolderOpen className="h-4 w-4 text-sky-400" />
            <span>{title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Bar */}
        <div className="flex items-center gap-1.5 border-b border-white/[0.07] bg-black/25 px-3 py-2">
          <button
            type="button"
            disabled={!parentDir || loading}
            onClick={() => parentDir && loadDir(parentDir)}
            title="返回上一级目录"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10 disabled:opacity-35"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pathInput.trim()) {
                loadDir(pathInput.trim());
              }
            }}
            placeholder="输入完整目录路径后按回车跳转，如 D:\QiyuBackups"
            className="h-7 min-w-0 flex-1 rounded-lg border border-white/[0.11] bg-black/45 px-2.5 font-mono text-[11.5px] text-zinc-100 placeholder-zinc-500 outline-none focus:border-sky-400/60 select-text"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => loadDir(pathInput.trim() || currentDir)}
            title="跳转到该路径 / 刷新"
            className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2 text-[11px] text-zinc-200 hover:bg-white/10 disabled:opacity-40"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>跳转</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingFolder((v) => !v);
              setNewFolderName('');
            }}
            title="在当前位置新建文件夹"
            className={`flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] transition-colors ${
              creatingFolder
                ? 'border-sky-400/50 bg-sky-500/20 text-sky-100'
                : 'border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/10'
            }`}
          >
            <FolderPlus className="h-3.5 w-3.5 text-sky-300" />
            <span>新建</span>
          </button>
        </div>

        {/* Inline New Folder Row */}
        {creatingFolder && (
          <div className="flex items-center gap-2 border-b border-white/[0.07] bg-sky-500/[0.08] px-3 py-2 text-[11.5px]">
            <FolderPlus className="h-3.5 w-3.5 shrink-0 text-sky-300" />
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateFolder();
                if (e.key === 'Escape') setCreatingFolder(false);
              }}
              placeholder="输入新文件夹名称，例如 QiyuStudio_Autosave"
              className="h-7 min-w-0 flex-1 rounded-lg border border-sky-400/40 bg-black/50 px-2.5 text-[11.5px] text-white outline-none select-text"
            />
            <button
              type="button"
              disabled={mkdirBusy || !newFolderName.trim()}
              onClick={handleCreateFolder}
              className="flex h-7 items-center gap-1 rounded-lg bg-sky-500 px-2.5 text-[11px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-45"
            >
              {mkdirBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              <span>创建并进入</span>
            </button>
          </div>
        )}

        {error && (
          <div className="border-b border-rose-500/30 bg-rose-500/15 px-3.5 py-1.5 text-[11px] text-rose-200">
            {error}
          </div>
        )}

        {/* Body: Left Shortcuts/Drives + Right Directory List */}
        <div className="flex min-h-0 flex-1">
          {/* Left Rail */}
          <div className="w-[168px] shrink-0 overflow-y-auto border-r border-white/[0.07] bg-black/25 p-2 space-y-3">
            {shortcuts.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-medium text-zinc-500">常用位置</div>
                {shortcuts.map((sc) => {
                  const active = currentDir.toLowerCase() === sc.path.toLowerCase();
                  return (
                    <button
                      key={sc.path}
                      type="button"
                      onClick={() => loadDir(sc.path)}
                      className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        active
                          ? 'bg-sky-500/20 text-sky-100 font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400/85" />
                      <span className="truncate">{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {drives.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 pb-1 text-[10px] font-medium text-zinc-500">本地磁盘</div>
                {drives.map((drv) => {
                  const active = currentDir.toLowerCase().startsWith(drv.toLowerCase());
                  return (
                    <button
                      key={drv}
                      type="button"
                      onClick={() => loadDir(drv)}
                      className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        active
                          ? 'bg-white/[0.11] text-white font-medium'
                          : 'text-zinc-300 hover:bg-white/[0.07] hover:text-white'
                      }`}
                    >
                      <HardDrive className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                      <span className="font-mono">{drv}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Folder Grid/List */}
          <div className="flex-1 overflow-y-auto p-2.5">
            {loading ? (
              <div className="flex h-full items-center justify-center gap-2 text-[12px] text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                <span>读取目录中…</span>
              </div>
            ) : dirs.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center text-[11.5px] text-zinc-500">
                <FolderOpen className="h-7 w-7 opacity-40" />
                <span>此目录下暂无子文件夹</span>
                <span className="text-[10.5px] text-zinc-500">可直接点击右下角「选择当前目录」或点击上方「新建」</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {dirs.map((d) => (
                  <button
                    key={d.path}
                    type="button"
                    onClick={() => loadDir(d.path)}
                    title={d.path}
                    className="group flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.03] px-2.5 py-2 text-left text-[11.5px] text-zinc-200 transition-colors hover:border-sky-400/40 hover:bg-sky-500/[0.12] hover:text-white"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder className="h-3.5 w-3.5 shrink-0 text-amber-300/85" />
                      <span className="truncate">{d.name}</span>
                    </span>
                    <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600 group-hover:text-sky-300" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] bg-black/30 px-4 py-2.5">
          <div className="min-w-0 flex-1 text-[10.5px] text-zinc-400">
            <span>将保存至：</span>
            <span className="font-mono text-zinc-200 break-all">{currentDir || '—'}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-300 hover:bg-white/10 hover:text-white"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!currentDir}
              onClick={() => {
                if (currentDir) onSelect(currentDir);
              }}
              className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-[12px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-45"
            >
              <Check className="h-3.5 w-3.5" />
              <span>选择当前目录</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
