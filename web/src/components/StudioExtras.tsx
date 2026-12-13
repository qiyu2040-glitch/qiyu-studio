import {PackButton} from './Maintenance';
import {recordDownload} from './DownloadHistory';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Smile } from 'lucide-react';
import { FolderPickerModal } from './FolderPickerModal';
import { useStudioStore } from '../store/studioStore';

const panel = 'rounded-2xl border border-white/10 bg-black/25 p-4 space-y-3 text-xs text-zinc-300';
const field = 'min-w-0 rounded-lg border border-white/10 bg-[#19191d] p-2 text-zinc-200';
const button = 'rounded-lg border border-white/10 bg-white/5 px-3 py-2 hover:bg-white/10';
async function request(url: string, body?: object) {
  const r = await fetch(
    url,
    !body
      ? {}
      : body instanceof FormData
        ? { method: 'POST', body }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.error || '请求失败');
  return data;
}

export function Locations() {
  const [paths, set] = useState({ library: '', downloads: '', original: '' });
  const [key, pick] = useState<'library' | 'downloads'>();
  const [msg, status] = useState('');
  useEffect(() => {
    request('/api/locations')
      .then(set)
      .catch((e) => status(e.message));
  }, []);
  return (
    <section className={panel}>
      <h3 className="text-sm font-medium text-white">资产与下载目录</h3>
      {(['library', 'downloads'] as const).map((k) => (
        <label key={k} className="block">
          {k === 'library' ? '资产库根目录' : '素材下载目录'}
          <span className="mt-2 flex gap-2">
            <input
              className={field + ' flex-1'}
              value={paths[k]}
              placeholder={k === 'library' ? paths.original : '留空使用浏览器默认目录'}
              onChange={(e) => set({ ...paths, [k]: e.target.value.trim() })}
            />
            <button className={button} onClick={() => pick(k)}>
              浏览
            </button>
          </span>
        </label>
      ))}
      <p>
        切换资产库时复制现有素材，保留原文件。实际位置为{' '}
        {paths.library ? paths.library + '/Qiyu-Media' : paths.original}
      </p>
      <button
        className={button}
        disabled={!paths.original || msg === '保存中…'}
        onClick={async () => {
          status('保存中…');
          try {
            await request('/api/locations', paths);
            status('目录已保存');
          } catch (e) {
            status((e as Error).message);
          }
        }}
      >
        保存目录
      </button>{' '}
      {msg}
      {key && (
        <FolderPickerModal
          open
          initialDir={paths[key]}
          onClose={() => pick(undefined)}
          onSelect={(v) => {
            set({ ...paths, [key]: v });
            pick(undefined);
          }}
        />
      )}
    </section>
  );
}

export function installDownloads() {
  document.addEventListener(
    'click',
    async (e) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[download]') : null;
      if (!a || a.dataset.native || a.origin !== location.origin || !/^\/(media|exports)\//.test(a.pathname))
        return;
      e.preventDefault();
      const toast = useStudioStore.getState().pushToast;
      try {
        const result = await request('/api/local-download', {
          url: decodeURIComponent(a.pathname),
          name: a.download,
        });
        if (result.browser) {
          const link = document.createElement('a');
          link.href = a.href;
          link.download = a.download;
          link.dataset.native = '1';
          document.body.append(link);
          link.click();
          link.remove();
        } else toast('已保存至 ' + result.dest, 'success');
        recordDownload(a,result.dest);
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    },
    true,
  );
}

type Group = {
  id: string;
  name: string;
  category: string;
  custom: boolean;
  items: { word: string; image?: string; index: number }[];
};
function Library({ insert }: { insert?: (v: string) => void }) {
  const [groups, set] = useState<Group[]>([]);
  const [id, choose] = useState('');
  const [cat, category] = useState('表情');
  const [name, title] = useState('');
  const [words, edit] = useState('');
  const [q, search] = useState('');
  const [msg, status] = useState('');
  const base = '/api/expressions';
  const refresh = () =>
    request(base)
      .then(set)
      .catch((e) => status(e.message));
  useEffect(() => {
    void refresh();
  }, []);
  const group = groups.find((g) => g.id === id);
  const cats = [...new Set(groups.map((g) => g.category))];
  const select = (
    <select className={field} value={id} onChange={(e) => choose(e.target.value)}>
      <option value="">全部组</option>
      {cats.map((c) => (
        <optgroup key={c} label={c}>
          {groups
            .filter((g) => g.category === c)
            .map((g) => (
              <option value={g.id} key={g.id}>
                {g.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
  async function run(fn: () => Promise<void>) {
    status('处理中…');
    try {
      await fn();
      await refresh();
    } catch (e) {
      status((e as Error).message);
    }
  }
  if (insert)
    return (
      <>
        <div className="flex gap-2">
          {select}
          <input
            className={field + ' flex-1'}
            placeholder="搜索词条或组名"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="h-[55vh] overflow-auto">
          {msg}
          {!msg && !groups.length && <p className="my-4 text-sm text-zinc-400">可在系统设置中导入表情包，或新建分组并添加自己的词条。</p>}
          {(group ? [group] : groups).map((g) => {
            const items = g.items.filter((i) => (g.name + i.word).includes(q));
            return items.length ? (
              <section key={g.id}>
                <h4 className="my-3 text-sky-300">
                  {g.category} / {g.name}
                </h4>
                <div className="grid grid-cols-5 gap-2">
                  {items.map((i) => (
                    <button
                      key={i.index}
                      className="rounded-lg bg-white/5 p-1 text-left hover:bg-sky-500/20"
                      onClick={() => insert(i.word)}
                    >
                      {i.image && (
                        <img
                          loading="lazy"
                          className="mb-1 aspect-square w-full rounded"
                          src={base + '/images/' + i.image}
                        />
                      )}
                      {i.word}
                    </button>
                  ))}
                </div>
              </section>
            ) : null;
          })}
        </div>
      </>
    );
  return (
    <>
      <section className={panel}>
        <h3 className="text-sm text-white">
          表情库素材包 · {groups.length} 组 · {groups.flatMap((g) => g.items).filter((i) => i.image).length}{' '}
          张
        </h3>
        <p>按清单中的组 ID 和序号合并。非方形图片会居中裁切至 160 × 160。</p>
        <div className="flex flex-wrap items-center gap-2">
          {select}
          <PackButton action="expressions" onDone={()=>void refresh()}/>
          <label className={button + ' cursor-pointer bg-sky-600 text-white'}>
            导入表情包
            <input
              hidden
              type="file"
              accept=".zip"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                void run(async () => {
                  const form = new FormData();
                  form.append('pack', f);
                  const info = await request(base + '/import', form);
                  if (
                    !confirm(
                      info.groups +
                        ' 组、' +
                        info.total +
                        ' 条、' +
                        info.images +
                        ' 张图。\n' +
                        info.names.slice(0, 8).join('、') +
                        (info.groups > 8 ? '…' : '') +
                        '\n替换相同组 ID 和序号的词图？',
                    )
                  )
                    return status('已取消');
                  await request(base + '/import?apply=1', form);
                  status('已导入');
                });
              }}
            />
          </label>
          <a className={button} href={base + '/export?id=' + encodeURIComponent(id)} download>
            导出 ZIP
          </a>
          <button
            className={button}
            onClick={() =>
              run(async () => status('已恢复 ' + (await request(base + '/repair', {})).count + ' 张内置图片'))
            }
          >
            补齐内置缺图
          </button>
          <button
            className="text-zinc-400"
            onClick={() => run(async () => status((await request(base + '/open', {})).path))}
          >
            打开导出目录
          </button>
        </div>
        <p className="text-sky-300">{msg}</p>
      </section>
      <section className={panel}>
        <h3 className="text-sm text-white">自定义词库 · {groups.filter((g) => g.custom).length} 组</h3>
        <p>选择或输入新类别。同类别、同名自定义组会追加词条。</p>
        <div className="flex gap-2">
          <input
            className={field + ' flex-1'}
            placeholder="组名"
            value={name}
            onChange={(e) => title(e.target.value)}
          />
          <input className={field} list="categories" value={cat} onChange={(e) => category(e.target.value)} />
          <datalist id="categories">
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </datalist>
        </div>
        <textarea
          className={field + ' w-full'}
          rows={5}
          value={words}
          placeholder="每行一个词条"
          onChange={(e) => edit(e.target.value)}
        />
        <button
          className={button}
          onClick={() =>
            run(async () => {
              const r = await request(base + '/custom', { name: name.trim(), category: cat.trim(), words });
              status('已添加 ' + r.count + ' 条');
              edit('');
            })
          }
        >
          新建组 / 追加词条
        </button>
      </section>
    </>
  );
}
export function ExpressionSettings() {
  return <Library />;
}
export function ExpressionPicker({ insert }: { insert: (word: string) => void }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        title="人物表情与神态提示词库"
        className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/20 bg-violet-500/[.09] px-2.5 py-1 text-[11.5px] font-medium leading-none text-violet-200 transition-colors hover:border-violet-400/45 hover:bg-violet-500/[.18] hover:text-white"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => show(true)}
      >
        <Smile size={13} className="shrink-0 text-violet-300" />
        <span>表情库</span>
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[200] grid place-items-center bg-black/60"
            onMouseDown={(e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) show(false);
            }}
            onWheel={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') show(false);
            }}
          >
            <div className={panel + ' w-[min(740px,94vw)] !bg-[#19191d]'}>
              <button className="float-right" onClick={() => show(false)}>
                关闭 ×
              </button>
              <h3 className="text-base text-white">表情库 · 点击插入提示词</h3>
              <Library
                insert={(w) => {
                  insert(w);
                  show(false);
                }}
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
