import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Menu, X } from 'lucide-react';
import { api } from '../services/api';
import { useStudioStore, requireSavedProject, reloadChangedProject } from '../store/studioStore';

type View = 'delete' | 'refresh';
const row = 'block w-full rounded-lg px-3 py-2.5 text-left hover:bg-white/10 focus-visible:bg-white/10';
const titles = { delete: '删除当前项目', refresh: '刷新当前项目' };

export function ProjectMenu() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const projectName = useStudioStore((s) => s.projectName);
  const count = useStudioStore((s) => s.canvases.length);
  function close() {
    if (busy) return;
    setOpen(false);
    setView(undefined);
    trigger.current?.focus();
  }
  async function run(action: View) {
    setBusy(true);
    setError('');
    try {
      const s=await requireSavedProject();
      if (action !== 'refresh') await api.changeProject({ action, currentId: s.projectId,expectedRevision:s.saveRevision });
      await reloadChangedProject(s);
      setView(undefined);
      s.pushToast(
        action === 'delete'
          ? '已删除项目，保留了素材和自动保存快照'
          : '已加载「' + useStudioStore.getState().projectName + '」',
        'success',
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function show(next: View | 'list' | 'create') {
    setOpen(false);
    setError('');
    if (next === 'list' || next === 'create') {
      window.dispatchEvent(new CustomEvent('studio-home', { detail: next === 'list' ? 'projects' : 'create' }));
      return;
    }
    setView(next);
    if (next === 'refresh') run('refresh');
  }
  return (
    <div
      className="relative shrink-0"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        title="项目菜单"
        aria-label="项目菜单"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={
          'group grid h-8 w-8 place-items-center rounded-lg hover:bg-white/[.07] ' + (open ? 'bg-white/[.07]' : '')
        }
      >
        <img
          alt=""
          src="/app-icon-512.png?v=4"
          className={'h-7 w-7 rounded-lg ' + (open ? 'hidden' : 'group-hover:hidden')}
        />
        <Menu size={17} className={open ? '' : 'hidden group-hover:block'} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 top-12" onPointerDown={close} />
          <nav
            aria-label="项目操作"
            className="absolute -left-1 top-10 z-10 w-[216px] rounded-2xl border border-white/10 bg-[#202022] p-1.5 text-[13px] font-medium text-zinc-100 shadow-2xl"
          >
            <button
              className={row}
              onClick={() => {
                close();
                window.dispatchEvent(new Event('studio-home'));
              }}
            >
              回到主页
            </button>
            <button className={row} onClick={() => show('list')}>
              全部项目
            </button>
            <div className="my-1 border-t border-white/10" />
            <button className={row} onClick={() => show('create')}>
              创建新项目
            </button>
            <div className="my-1 border-t border-white/10" />
            <button className={row} onClick={() => show('refresh')}>
              刷新当前项目
            </button>
            <button className={row + ' text-red-400'} onClick={() => show('delete')}>
              删除当前项目
            </button>
          </nav>
        </>
      )}
      {view &&
        createPortal(
          <div
            className="fixed inset-0 z-[310] grid place-items-center bg-black/60"
            onMouseDown={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) close();
            }}
            onWheel={(e) => e.stopPropagation()}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-label={titles[view]}
              className="max-h-[80vh] w-[410px] max-w-[92vw] overflow-auto rounded-2xl border border-white/10 bg-[#1e1e21] p-5 text-sm text-zinc-100 shadow-2xl"
            >
              <header className="mb-4 flex items-center justify-between font-semibold">
                {titles[view]}
                <button autoFocus disabled={busy} aria-label="关闭" onClick={close}>
                  <X size={17} />
                </button>
              </header>
              {view === 'delete' && (
                <>
                  <p className="break-words leading-6 text-zinc-300">
                    将删除「{projectName}」和其中的 {count}{' '}
                    张画布。素材、生成记录和已有快照会保留。可从「全部项目」的回收站恢复。
                  </p>
                  <div className="mt-5 flex justify-end gap-3">
                    <button disabled={busy} onClick={close}>
                      取消
                    </button>
                    <button
                      disabled={busy}
                      className="rounded-lg bg-red-600 px-4 py-2"
                      onClick={() => run('delete')}
                    >
                      确认删除
                    </button>
                  </div>
                </>
              )}
              {busy && <p className="mt-3 text-zinc-400">正在加载项目…</p>}
              {error && (
                <p role="alert" className="mt-3 text-rose-300">
                  {error}
                </p>
              )}
            </section>
          </div>,
          document.body,
        )}
    </div>
  );
}
