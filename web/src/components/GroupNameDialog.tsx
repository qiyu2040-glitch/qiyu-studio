import { useLayoutEffect, useRef } from 'react';
import { Group } from 'lucide-react';
import { useStudioStore } from '../store/studioStore';

const dismiss = () => useStudioStore.setState({ groupNameEdit: null });

export function GroupNameDialog() {
  const request = useStudioStore(s => s.groupNameEdit);
  const group = useStudioStore(s => s.groupNameEdit && s.groups.find(g => g.id === s.groupNameEdit?.id));
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!request) return;
    if (!group?.id) {
      dismiss();
      return;
    }
    const el = dialog.current!;
    el.showModal();
    input.current?.focus();
    input.current?.select();
    return () => el.close();
  }, [request, group?.id]);

  if (!request || !group) return null;
  const save = () => {
    useStudioStore.getState().renameGroup(group.id, input.current?.value ?? '');
    dismiss();
  };

  return (
    <dialog ref={dialog} aria-labelledby="group-name-heading"
      className="m-auto w-[360px] max-w-[90vw] rounded-2xl border border-white/10 bg-[#1c1c1f] p-5 text-zinc-100 shadow-2xl backdrop:bg-black/40"
      onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); dismiss(); }}>
      <div className="mb-4 flex items-center gap-2">
        <Group size={17} className="text-sky-400" />
        <h2 id="group-name-heading" className="text-sm font-semibold">{request.fresh ? '给组命名' : '重命名组'}</h2>
        <span className="ml-auto text-xs text-zinc-400">{group.nodeIds.length} 个节点</span>
      </div>
      <input ref={input} aria-label="组名" defaultValue={group.title} placeholder={group.title}
        className="w-full rounded-lg border border-white/10 bg-black/25 px-3 py-2 text-sm outline-none focus:border-sky-400/70"
        onKeyDown={e => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          e.preventDefault();
          save();
        }} />
      <div className="mt-5 flex justify-end gap-2 text-sm">
        <button type="button" className="rounded-lg px-3 py-1.5 text-zinc-300 hover:bg-white/10" onClick={dismiss}>
          {request.fresh ? '保留默认名' : '取消'}
        </button>
        <button type="button" className="rounded-lg bg-sky-400 px-4 py-1.5 font-medium text-zinc-950 hover:bg-sky-300" onClick={save}>保存</button>
      </div>
    </dialog>
  );
}
