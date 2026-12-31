import {PackButton} from './Maintenance';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookImage, ChevronLeft, ChevronRight, Heart, Search, Upload, X, Copy } from 'lucide-react';
import type { CanvasNode, AssetItem } from '../types/canvas';
import { useStudioStore as store } from '../store/studioStore';
import { v2 } from './StudioV2';
import './gallery.css';

type View = { label: string; image: string; thumb: string };
type Row = {
  id: string;
  title: string;
  cn: string;
  en: string;
  angle: string;
  group: string;
  category: string;
  bucket: string;
  flags: string[];
  source: string;
  personal?: boolean;
  views: View[];
};
type Catalog = {
  summary?: { records: number; local: number; pictures: number };
  items: Row[];
  groups: string[];
  categories: string[];
  counts: Record<string, number>;
  total: number;
};
type Props = {
  node?: CanvasNode;
  add?: (a: AssetItem) => void;
  insert?: (text: string, ref?: { thumbUrl: string; title: string; picIdx: number }) => void;
  count?: number;
};
const src = (name: string) => '/api/gallery/file/' + name;
const empty = { bucket: '', group: '', category: '', filter: '', page: 1, search: '', sensitive: false };
function list(key: string): string[] {
  try {
    return JSON.parse(localStorage.getItem('gallery.' + key) || '[]');
  } catch {
    return [];
  }
}
function remember(key: string, ids: string[]) {
  localStorage.setItem('gallery.' + key, JSON.stringify(ids));
}
export function Gallery(props: Props) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className="qy-gallery-open"
        title="姿势、深度图、肖像、穿搭与历史服饰"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => show(true)}
      >
        <BookImage size={13} className="shrink-0" />
        <span>参考图库</span>
      </button>
      {open && createPortal(<Browser {...props} close={() => show(false)} />, document.body)}
    </>
  );
}
function Browser({ node, add, insert, count = 0, close }: Props & { close: () => void }) {
  const retain=useRef('');
  const importPackFile=useRef<HTMLInputElement>(null);
  const attachFile=useRef<HTMLInputElement>(null);
  const batchAttachFile=useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    grid = useRef<HTMLDivElement>(null);
  const [query, update] = useState(empty),
    [catalog, set] = useState<Catalog>(),
    [idx, select] = useState(0),
    [angle, view] = useState(0);
  const [fav, star] = useState(() => list('fav')),
    [busy, wait] = useState(false),
    [loading, load] = useState(true),
    [note, say] = useState(''),
    [english, toggle] = useState(false),
    [rev, refresh] = useState(0);
  const [failure, fail] = useState('');
  const { bucket, group, category, page, filter } = query;
  const item = catalog?.items[idx],
    image = item?.views[angle],
    word = english && item?.en ? item.en : item?.cn || '';
  const pages = Math.max(1, Math.ceil((catalog?.total || 0) / 36));
  const s = store.getState();
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    let active = true;
    load(true);
    fail("");
    const timer = setTimeout(
      () =>
        v2('gallery', { ...query, fav, recent: list('recent') })
          .then((r: Catalog) => {
            if (!active) return;
            if (page > 1 && r.total <= (page - 1) * 36) {
              update((q) => ({ ...q, page: page - 1 }));
              return;
            }
            set(r);
            select(Math.max(0,r.items.findIndex(row=>row.id===retain.current)));
            retain.current='';
            view(0);
            grid.current?.scrollTo(0, 0);
          })
          .catch((e) => { if (active) { set(undefined); fail(e.message); } })
          .finally(() => active && load(false)),
      100,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, rev]);
  function change(part: Partial<typeof empty>) {
    say('');
    update({ ...query, page: 1, ...part });
  }
  function pick(i: number) {
    select(i);
    view(0);
    say('');
    grid.current?.children[i]?.scrollIntoView({ block: 'nearest' });
  }
  function recent() {
    if (item) remember('recent', [item.id, ...list('recent').filter((id) => id !== item.id)].slice(0, 100));
  }
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    wait(true);
    say('');
    try {
      await fn();
    } catch (e) {
      say((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function associate(file?:File){
    if(!item||(!file&&!confirm('解除本地配图关联？已保存的资产和画布不受影响。')))return;
    void act(async()=>{
      const form=new FormData();
      form.append('id',item.id);
      if(file)form.append('file',file);
      else form.append('remove','yes');
      await v2('gallery/attach',form);
      retain.current=item.id;
      refresh(r=>r+1);
      say(file?'已添加本地配图':'已解除关联');
    });
  }
  function batchAssociate(files:FileList){
    const listFiles=Array.from(files).slice(0,50);
    if(!listFiles.length)return;
    const missingIds=(catalog?.items||[]).filter(r=>!r.views.length).map(r=>r.id);
    void act(async()=>{
      const form=new FormData();
      for(const f of listFiles)form.append('files',f);
      if(bucket)form.append('bucket',bucket);
      if(missingIds.length)form.append('ids',JSON.stringify(missingIds));
      say('正在批量补图 ('+listFiles.length+' 张)…');
      const r=await v2('gallery/attach-batch',form);
      if(item)retain.current=item.id;
      refresh(x=>x+1);
      const skipCount=Array.isArray(r.skipped)?r.skipped.length:0;
      say('批量补图完成：成功 '+(r.count||0)+' 张'+(skipCount?'，跳过 '+skipCount+' 张':''));
    });
  }
  function apply(mode: 'add' | 'ref' | 'first' | 'last' | 'depth' | 'save') {
    if (!image || !item) return;
    void act(async () => {
      const target = store.getState().nodes.find((x) => x.id === node?.id);
      if (!['save', 'add'].includes(mode) && (!target || target.lockedContent)) throw Error('请先解锁节点内容');
      if (mode === 'ref' && count >= 6) throw Error('已有 6 张参考，请先移除一张');
      if (
        (mode === 'first' || mode === 'last') &&
        target?.pinnedRefUrls?.some((p) => p.role === mode) &&
        !confirm('替换该位置原来的参考帧？')
      )
        return;
      if (mode === 'depth' && target?.depthMapUrl && !confirm('替换当前节点的深度图？')) return;
      const result = await v2('gallery/use', { id: item.id, image: image.image, projectId: s.projectId });
      const asset: AssetItem = result.asset;
      recent();
      void s.refreshAssets();
      if (mode === 'save') {
        say('已保存到资产库 / ' + asset.folder);
        return;
      }
      if (mode === 'add') {
        add?.(asset);
        close();
        return;
      }
      if (!target || !store.getState().nodes.some((n) => n.id === target.id && !n.lockedContent))
        throw Error('节点已变更，图片已存入资产库');
      const pins = target.pinnedRefUrls || [];
      if (mode === 'ref' && pins.some((x) => x.url === asset.url)) {
        say('此图片已在参考列表中');
        return;
      }
      s.pushHistory();
      if (mode === 'depth') s.updateNode(target.id, { depthMapUrl: asset.url, imageMode: 't2i' });
      else if (mode === 'first' || mode === 'last') {
        const next = pins.filter((p) => p.role !== mode);
        const videoMode =
          target.videoMode === 'flf2v' || mode === 'last' || next.some((p) => p.role === 'last') ? 'flf2v' : 'i2v';
        s.updateNode(target.id, {
          videoMode,
          pinnedRefUrls: [...next, { label: item.title, url: asset.url, role: mode }],
        });
      } else {
        s.updateNode(target.id, {
          pinnedRefUrls: [...pins, { label: item.title, url: asset.url, role: 'ref' }],
          ...(target.kind === 'image' ? { imageMode: 'edit' as const } : {}),
        });
      }
      close();
      if (mode === 'ref')
        requestAnimationFrame(() =>
          insert?.('<Picture ' + (count + 1) + '>', { thumbUrl: asset.url, title: item.title, picIdx: count + 1 }),
        );
      s.pushToast(mode === 'depth' ? '深度图已绑定，可在提示词上方移除' : '已添加 ' + item.title, 'success');
    });
  }
  const video = node?.kind === 'video',
    reference = video && node?.videoMode === 'ref2va';
  const canUse =
    node &&
    !node.lockedContent &&
    !node.imageMode?.startsWith('upscale') &&
    !node.videoMode?.startsWith('upscale');
  return (
    <dialog
      ref={dialog}
      className="qy-gallery"
      data-sidebar-drawer
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === dialog.current && !busy) close();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (busy || loading || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
        if (e.key === 'PageDown' || e.key === 'PageUp') {
          e.preventDefault();
          const next = page + (e.key === 'PageDown' ? 1 : -1);
          if (next >= 1 && next <= pages) change({ page: next });
        }
        if (e.key === 'ArrowRight' && idx + 1 < (catalog?.items.length || 0)) pick(idx + 1);
        if (e.key === 'ArrowLeft' && idx > 0) pick(idx - 1);
      }}
    >
      <div className="g-shell">
        <header>
          <BookImage size={19} />
          <strong>参考图库</strong>
          <small>{catalog?.summary && catalog.summary.pictures.toLocaleString() + ' 张参考图'}</small>
          <label className="g-search">
            <Search size={15} />
            <input
              autoFocus
              placeholder="搜索名称、角度、标签或英文词"
              value={query.search}
              onChange={(e) => change({ search: e.target.value, group: '', category: '' })}
            />
          </label>
          <label className="g-upload">
            {busy ? '处理中…' : '导入图库'}
            <input
              ref={importPackFile}
              hidden
              disabled={busy}
              type="file"
              accept=".zip"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f || !confirm('用 ' + f.name + ' 更新参考图库索引？已加入项目的图片和原表情库保持不变。'))
                  return;
                void act(async () => {
                  const form = new FormData();
                  form.append('file', f);
                  say('正在检查图片和清单，请勿关闭窗口…');
                  const r = await v2('gallery/install', form);
                  update(empty);
                  refresh((x) => x + 1);
                  say('已导入 ' + r.records + ' 项');
                });
              }}
            />
          </label>
          <button aria-label="关闭图库" disabled={busy} onClick={close}>
            <X size={17} />
          </button>
        </header>
        <nav>
          {['', '姿势', '肖像', '穿搭', '历史服饰', '二次元'].map((b) => (
            <button
              key={b}
              aria-pressed={bucket === b}
              onClick={() =>
                change({
                  bucket: b,
                  group: '',
                  category: '',
                  filter: filter === '精选' || filter === '热门' ? '' : filter,
                })
              }
            >
              {b || '全部'} {b ? catalog?.counts[b] || 0 : ''}
            </button>
          ))}
          <span className="g-grow" />
          {['收藏', '最近', '仅本地'].map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => change({ filter: filter === f ? '' : f, group: '', category: '' })}
            >
              {f}
            </button>
          ))}
        </nav>
        <div className={`g-body${!loading && !catalog?.summary && !failure ? ' g-body-empty' : ''}`}>
          <section>
            <div className="g-filters">
              <select
                aria-label="分组"
                value={group}
                onChange={(e) => change({ group: e.target.value, category: '' })}
              >
                <option value="">全部分组</option>
                {catalog?.groups.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              {(!group || catalog?.categories[0] !== group) && (
                <select aria-label="分类" value={category} onChange={(e) => change({ category: e.target.value })}>
                  <option value="">全部分类</option>
                  {catalog?.categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              )}
              {bucket === '肖像' &&
                ['精选', '热门'].map((f) => (
                  <button
                    key={f}
                    aria-pressed={filter === f}
                    onClick={() => change({ filter: filter === f ? '' : f, group: '', category: '' })}
                  >
                    {f}
                  </button>
                ))}
              <label>
                <input
                  type="checkbox"
                  checked={query.sensitive}
                  onChange={(e) => change({ sensitive: e.target.checked, group: '', category: '' })}
                />{' '}
                包含敏感分类
              </label>
              {(bucket === '二次元' || catalog?.items.some((x) => !x.views.length)) && (
                <>
                  <input
                    hidden
                    ref={batchAttachFile}
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      const files = e.target.files;
                      if (files && files.length) batchAssociate(files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy || loading}
                    title="按文件名匹配词条名称/ID，未命中则按当前页缺图顺序依次关联（单次最多 50 张）"
                    onClick={() => batchAttachFile.current?.click()}
                  >
                    批量补图
                  </button>
                </>
              )}
              <span className="g-grow" />
              <small>{loading ? '检索中…' : (catalog?.total || 0) + ' 项'}</small>
            </div>
            <div className="g-grid" ref={grid} aria-busy={loading}>
              {catalog?.items.map((x, i) => (
                <button key={x.id} title={x.title} aria-pressed={i === idx} onClick={() => pick(i)}>
                  {x.views.length ? (
                    <img src={src(x.views[0].thumb)} loading="lazy" decoding="async" alt="" />
                  ) : (
                    <span className="g-text">{x.cn}</span>
                  )}
                  <b>{x.title}</b>
                  <small>{x.angle || (x.views.length ? x.category : '仅词条')}</small>
                  {fav.includes(x.id) && <Heart size={15} fill="currentColor" />}
                </button>
              ))}
            </div>
            {!loading && !item && (
              <div className="g-empty">
                {failure ? (
                  <>
                    <p role="alert">{failure}</p>
                    <button onClick={() => refresh((r) => r + 1)}>重新加载</button>
                  </>
                ) : catalog?.summary ? (
                  <>
                    <p>没有匹配的素材</p>
                    <button onClick={() => update(empty)}>重置筛选</button>
                  </>
                ) : (
                  <div className="g-empty-card">
                    <div className="g-empty-icon">
                      <BookImage size={26} />
                    </div>
                    <h3>安装本地参考图库</h3>
                    <PackButton action="gallery" onDone={()=>refresh(r=>r+1)}/>
                    <p>
                      本地参考图库包含 6,162 条素材（姿势、深度图、肖像、穿搭、历史服饰与二次元词条，约 1.1 GB）。如使用精简版，请单独下载 <code>Qiyu-Gallery-Pack.zip</code> 后导入。完整版请确认 assets/gallery 已完整解压。
                    </p>
                    <button
                      type="button"
                      className="g-main g-empty-cta"
                      disabled={busy}
                      onClick={() => importPackFile.current?.click()}
                    >
                      <Upload size={15} />
                      <span>{busy ? '正在导入图库包…' : '选择 Qiyu-Gallery-Pack.zip 一键导入'}</span>
                    </button>
                    <small>
                      请从群文件或网盘下载图库压缩包后导入；内置的 54 组「表情库」无需导入，可直接点输入框上方「表情库」使用。
                    </small>
                    {note && <div role="status" className="g-empty-status">{note}</div>}
                  </div>
                )}
              </div>
            )}
            <footer>
              <button
                title="上一页 · PageUp" aria-label="上一页"
                disabled={page <= 1 || loading}
                onClick={() => change({ page: page - 1 })}
              >
                <ChevronLeft size={16} />
              </button>
              {page} / {pages}
              <button
                title="下一页 · PageDown" aria-label="下一页"
                disabled={page >= pages || loading}
                onClick={() => change({ page: page + 1 })}
              >
                <ChevronRight size={16} />
              </button>
            </footer>
          </section>
          <aside>
            {item && (
              <>
                <div className="g-title">
                  <strong>{item.title}</strong>
                  <button
                    aria-label="收藏此项"
                    aria-pressed={fav.includes(item.id)}
                    onClick={() => {
                      const ids = fav.includes(item.id) ? fav.filter((id) => id !== item.id) : [item.id, ...fav];
                      star(ids);
                      remember('fav', ids);
                      if (filter === '收藏') refresh((r) => r + 1);
                    }}
                  >
                    <Heart size={17} fill={fav.includes(item.id) ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <small>
                  {item.group} · {item.source}
                </small>
                {image ? (
                  <img className="g-full" src={src(image.image)} alt={item.title} />
                ) : (
                  <p className="g-missing">此词条没有本地图。可添加自己的配图，或将关键词用于生图。</p>
                )}
                {item.views.length > 1 && (
                  <div className="g-switch">
                    {item.views.map((v, i) => (
                      <button
                        key={i}
                        aria-pressed={angle === i}
                        onClick={() => {
                          view(i);
                          say('');
                        }}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}
                <div className="g-switch">
                  <button aria-pressed={!english || !item.en} onClick={() => toggle(false)}>
                    中文
                  </button>
                  {item.en && (
                    <button aria-pressed={english} onClick={() => toggle(true)}>
                      EN
                    </button>
                  )}
                  <span className="g-grow" />
                  <button
                    onClick={() =>
                      act(async () => {
                        await navigator.clipboard.writeText(word);
                        recent();
                        say('已复制');
                      })
                    }
                  >
                    <Copy size={13} />
                    复制
                  </button>
                </div>
                <p className="g-word">{word}</p>
                <div className="g-actions">
                  {image && (
                    <button disabled={busy || loading} onClick={() => apply('save')}>
                      存入资产
                    </button>
                  )}
                  {(!image||item.personal)&&<>
                    <input hidden ref={attachFile} type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
                      const file=e.target.files?.[0];e.target.value='';if(file)associate(file)
                    }}/>
                    <button disabled={busy||loading} onClick={()=>attachFile.current?.click()}>{image?'换配图':'添加本地配图'}</button>
                    {image&&<button disabled={busy||loading} onClick={()=>associate()}>解除关联</button>}
                    {!image&&add&&<button disabled={busy||loading} className="g-main" onClick={()=>{
                      const st=store.getState();
                      const created=st.addNode('image',(window.innerWidth/2-st.panX)/st.zoom-150,(window.innerHeight/2-st.panY)/st.zoom-110,{title:item.title,prompt:word,imageMode:'t2i'});
                      recent();close();st.focusNode(created.id);
                    }}>用词条建图</button>}
                  </>}
                  {image && add && (
                    <button className="g-main" disabled={busy || loading} onClick={() => apply('add')}>
                      放到画布
                    </button>
                  )}
                  {insert && (
                    <button
                      disabled={busy || loading || node?.lockedContent}
                      onClick={() => {
                        recent();
                        s.pushHistory();
                        close();
                        requestAnimationFrame(() => insert(word));
                      }}
                    >
                      插入提示词
                    </button>
                  )}
                  {image &&
                    canUse &&
                    (image.label === '深度图' ? (
                      node.kind === 'image' && node.modelPreset?.startsWith('moss') ? (
                        <button className="g-main" disabled={busy || loading} onClick={() => apply('depth')}>
                          绑定 MOSS 深度图
                        </button>
                      ) : (
                        <small>深度控制请使用 MOSS 图片节点</small>
                      )
                    ) : !video || reference ? (
                      <button className="g-main" disabled={busy || loading} onClick={() => apply('ref')}>
                        用作参考图
                      </button>
                    ) : (
                      <>
                        <button className="g-main" disabled={busy || loading} onClick={() => apply('first')}>
                          用作首帧
                        </button>
                        <button disabled={busy || loading} onClick={() => apply('last')}>
                          用作尾帧
                        </button>
                      </>
                    ))}
                </div>
              </>
            )}
            {note && <div role="status">{note}</div>}
          </aside>
        </div>
      </div>
    </dialog>
  );
}
