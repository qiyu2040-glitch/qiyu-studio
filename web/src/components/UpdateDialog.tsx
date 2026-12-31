import React from 'react';
import { Download, ExternalLink, X } from 'lucide-react';
import type { UpdateInfo } from '../services/update';

type Props = {
  update: UpdateInfo;
  onClose: () => void;
  onDismissVersion: () => void;
};

export function UpdateDialog({ update, onClose, onDismissVersion }: Props) {
  const notes = Array.isArray(update.notes) ? update.notes : [];
  const download = () => window.open(update.downloadUrl, '_blank', 'noopener,noreferrer');
  const openRelease = () => window.open(update.releaseUrl || update.downloadUrl, '_blank', 'noopener,noreferrer');
  return (
    <div className="fixed inset-0 z-[600] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="presentation">
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-sky-400/30 bg-zinc-950 shadow-2xl shadow-sky-950/40"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qiyu-update-title"
      >
        <div className="flex items-start justify-between border-b border-white/10 px-5 py-4">
          <div>
            <p className="mb-1 text-xs font-medium uppercase tracking-[0.22em] text-sky-300/80">Qiyu Studio</p>
            <h2 id="qiyu-update-title" className="text-lg font-semibold text-white">发现新版本 {update.version}</h2>
            <p className="mt-1 text-xs text-zinc-500">当前版本 {update.currentVersion}</p>
          </div>
          {!update.mandatory && (
            <button onClick={onClose} className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-white" aria-label="稍后提醒">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="space-y-4 px-5 py-5">
          <p className="text-sm leading-6 text-zinc-300">
            新版本包含稳定性修复和功能改进。下载完成后退出当前工作台，将整合包解压到原目录并替换同名文件即可升级。
          </p>
          {notes.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <p className="mb-2 text-xs font-medium text-zinc-400">本次更新</p>
              <ul className="space-y-1.5 text-sm leading-5 text-zinc-300">
                {notes.map((note, index) => <li key={`${note}-${index}`} className="flex gap-2"><span className="text-sky-300">•</span><span>{note}</span></li>)}
              </ul>
            </div>
          )}
          {update.sha256 && <p className="break-all text-[11px] leading-4 text-zinc-600">SHA-256 · {update.sha256}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {!update.mandatory && <button onClick={onDismissVersion} className="mr-auto text-xs text-zinc-500 hover:text-zinc-300">不再提示此版本</button>}
            {!update.mandatory && <button onClick={onClose} className="rounded-lg px-3 py-2 text-sm text-zinc-400 hover:bg-white/10 hover:text-white">稍后</button>}
            <button onClick={openRelease} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-sm text-zinc-300 hover:bg-white/10 hover:text-white">
              <ExternalLink size={15} />查看说明
            </button>
            <button onClick={download} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-sky-300">
              <Download size={15} />下载更新
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
