import { ArrowUpRight, Github, Star } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

const REPO = 'qiyu2040-glitch/qiyu-studio';
const REFRESH_MS = 60_000;

export function GitHubStar() {
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number>();
  const [failed, setFailed] = useState(false);
  const nextRead = useRef(0);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    let timer: number;
    let request: AbortController | undefined;

    async function refresh() {
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch('https://api.github.com/repos/' + REPO, {
          signal: controller.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          cache: 'no-store',
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!Number.isSafeInteger(data.stargazers_count) || data.stargazers_count < 0) throw Error();
        if (disposed) return;
        setCount(data.stargazers_count);
        setFailed(false);
      } catch {
        if (disposed) return;
        setFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
      nextRead.current = Date.now() + REFRESH_MS;
      timer = window.setTimeout(refresh, REFRESH_MS);
    }

    // Ignore a passing cursor and reuse recent results across repeated hovers.
    timer = window.setTimeout(refresh, Math.max(160, nextRead.current - Date.now()));
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      request?.abort();
    };
  }, [open]);

  return (
    <a
      href={'https://github.com/' + REPO}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="前往 GitHub 给弃淤画布加星（新窗口）"
      aria-describedby={open ? tipId : undefined}
      className="relative grid h-8 w-8 place-items-center rounded-lg text-rose-300/80 transition-colors hover:bg-rose-400/10 hover:text-rose-200 focus-visible:bg-rose-400/10 focus-visible:text-rose-200"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setOpen(true); }}
      onBlur={() => setOpen(false)}
      onKeyDown={e => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
        }
      }}
      onClick={() => {
        nextRead.current = 0;
        setOpen(false);
      }}
    >
      <Star size={17} aria-hidden="true" />
      {open && (
        <span id={tipId} role="tooltip" className="absolute left-full top-1/2 z-10 -translate-y-1/2 pl-5">
          <span className="block whitespace-nowrap rounded-xl border border-white/10 bg-[#1c1c20]/95 px-3.5 py-2.5 text-left shadow-xl backdrop-blur-xl">
            <span className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <Github size={14} aria-hidden="true" />
              GitHub
              <span aria-live="polite" className="ml-auto inline-flex items-center gap-1 font-medium tabular-nums text-rose-300">
                <Star size={12} className="fill-current" aria-hidden="true" />
                {count === undefined
                  ? failed ? '星数暂不可用' : '正在获取星数…'
                  : (failed ? '上次获取 ' : '') + count.toLocaleString('zh-CN')}
              </span>
              <ArrowUpRight size={13} className="text-zinc-400" aria-hidden="true" />
            </span>
            <span className="mt-1.5 block text-xs text-zinc-300">喜欢弃淤画布？给作者一颗 Star 吧！</span>
          </span>
        </span>
      )}
    </a>
  );
}
