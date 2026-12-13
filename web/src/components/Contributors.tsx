import { Heart, X } from 'lucide-react';
import { useRef, useState } from 'react';

type ContributorItem = {
  name: string;
  tag?: string;
  contribution?: string;
};

export function Contributors() {
  const modal = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<ContributorItem[]>([]);
  const [error, setError] = useState(false);

  async function show() {
    modal.current?.showModal();
    setError(false);
    try {
      const res = await fetch('/contributors.json', { cache: 'no-store' });
      const data = await res.json();
      if (!Array.isArray(data)) throw Error();
      setList(
        data
          .filter((c) => typeof c?.name === 'string' && c.name.trim())
          .map((c) => ({
            name: c.name.trim(),
            tag: typeof c.tag === 'string' ? c.tag.trim() : '',
            contribution: typeof c.contribution === 'string' ? c.contribution.trim() : '',
          }))
      );
    } catch {
      setError(true);
    }
  }

  return (
    <>
      <button
        type="button"
        title="特别鸣谢"
        aria-label="特别鸣谢"
        onClick={show}
        className="grid h-8 w-8 place-items-center rounded-lg text-rose-300/80 hover:bg-rose-400/10 hover:text-rose-200"
      >
        <Heart size={17} />
      </button>
      <dialog
        ref={modal}
        aria-label="特别鸣谢"
        onKeyDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onClick={(e) => {
          if (e.target === modal.current) modal.current.close();
        }}
        className="fixed inset-0 m-auto max-h-[80vh] w-[420px] max-w-[90vw] overflow-auto rounded-2xl border border-white/10 bg-[#1c1c20]/95 p-0 text-left text-zinc-100 shadow-2xl backdrop-blur-xl backdrop:bg-black/65"
      >
        <section className="relative bg-gradient-to-br from-sky-400/10 via-transparent to-transparent p-6">
          <button
            autoFocus
            className="absolute right-4 top-4 rounded p-1 text-zinc-400 hover:bg-white/10"
            aria-label="关闭鸣谢"
            onClick={() => modal.current?.close()}
          >
            <X size={17} />
          </button>
          <Heart className="mb-4 text-rose-300" size={24} />
          <h2 className="text-lg font-semibold">特别鸣谢</h2>
          <p className="mt-2 text-sm leading-6 text-zinc-300">
            感谢每一位分享素材、测试功能和提出建议的朋友。你们的反馈让弃淤画布更好用。
          </p>
          {error ? (
            <p className="mt-4 text-xs text-amber-300">名单读取失败，请检查 contributors.json</p>
          ) : list.length > 0 ? (
            <ol className="mt-5 divide-y divide-white/10 border-t border-white/10">
              {list.map((c, i) => (
                <li className="py-2.5" key={`${c.name}-${i}`}>
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 tabular-nums text-xs text-zinc-500">{i + 1}.</span>
                      <b className="truncate text-sm font-medium text-sky-200">{c.name}</b>
                    </span>
                    {c.tag ? (
                      <span className="shrink-0 text-right tabular-nums text-xs text-zinc-400">
                        {c.tag}
                      </span>
                    ) : null}
                  </div>
                  {c.contribution ? (
                    <p className="mt-1 pl-4 whitespace-pre-wrap break-words text-xs text-zinc-400">
                      {c.contribution}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
        </section>
      </dialog>
    </>
  );
}
