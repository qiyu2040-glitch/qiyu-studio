import { deletedCanvases, type CanvasTrashEntry } from '../store/canvasTrash';
import { useEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Check,
  ChevronRight,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, type ProjectCard, type ProjectCover } from '../services/api';
import { PreviewTile } from './PreviewTile';
import { useStudioStore } from '../store/studioStore';
import { dateLabel, type HomeCatalog } from './homeCatalog';

export function HomeDialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      className={'hub-dialog ' + (wide ? 'hub-wide' : '')}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" className="hub-icon" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function HubEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="hub-empty">
      <FolderOpen size={32} />
      {children}
    </div>
  );
}
export function HubSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="hub-search">
      <Search size={15} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.stopPropagation();
            onChange('');
          }
        }}
      />
    </label>
  );
}
function NameField({
  title,
  save,
  close,
  busy,
}: {
  title?: string;
  save: (v: string) => void;
  close: () => void;
  busy: boolean;
}) {
  const [value, set] = useState(title || '');
  return (
    <form
      className="hub-name"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() && !busy) save(value.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <input
        autoFocus
        onFocus={(e) => e.target.select()}
        value={value}
        onChange={(e) => set(e.target.value)}
        maxLength={80}
        aria-label="项目名称"
        placeholder="未命名项目"
      />
      <button className="hub-icon" title="保存名称" disabled={!value.trim() || busy}>
        <Check />
      </button>
      <button type="button" className="hub-icon" title="取消" onClick={close}>
        <X />
      </button>
    </form>
  );
}
type PurgePlan = {
  projects: ProjectCard[];
  pages: CanvasTrashEntry[];
  title: string;
  summary: string;
  clear: boolean;
};

function PurgeButton({ target, onClick }: { target: string; onClick: () => void }) {
  return (
    <button className="hub-purge-one" title="彻底删除" aria-label={'彻底删除' + target}
      onClick={e => { e.stopPropagation(); onClick(); }}>
      <Trash2 size={14} />
    </button>
  );
}

const flag = (id: string, k: string) => !!localStorage.getItem(k + ':' + id);
const pinned = (p: ProjectCard) => flag(p.id, 'pin');
const updated = (p: ProjectCard) => Date.parse(p.updatedAt || '') || 0;

export function HomeProjects({
  hub,
  recent = false,
  all,
  create = false,
  consume,
}: {
  hub: HomeCatalog;
  recent?: boolean;
  all: () => void;
  create?: boolean;
  consume?: () => void;
}) {
  const [section, sectionTo] = useState<'list' | 'archive' | 'trash'>('list');
  const [retain,setRetain]=useState(()=>Number(localStorage.getItem('canvasBinDays'))||0);
  const [canvasBin, showCanvases] = useState(false);
  const [query, search] = useState('');
  const [editing, edit] = useState<string | undefined>();
  const [menu, menuFor] = useState<string>();
  const [selected, select] = useState<string[]>([]);
  const [confirmIds, ask] = useState<string[]>([]);
  const [purge, setPurge] = useState<PurgePlan>();
  const [chooser, choose] = useState<{ p: ProjectCard; covers: ProjectCover[] }>();
  const [assetView, showAssets] = useState(false);
  const [, redraw] = useState(0);
  const assets = useStudioStore((s) => s.assets);
  const bin = section === 'trash',
    archived = section === 'archive';
  const grid = useRef<HTMLDivElement>(null);
  const anchor = useRef<string>();
  const start = useRef<{ x: number; y: number; original: string[] }>();
  const [box, rect] = useState<{ left: number; top: number; width: number; height: number }>();
  const items = (bin ? hub.trash : hub.projects).filter(
    (p) =>
      (bin || flag(p.id, 'archive') === archived) &&
      [p.name, ...p.canvasNames].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  if (!bin)
    items.sort(
      (a, b) =>
        Number(b.active) - Number(a.active) || Number(pinned(b)) - Number(pinned(a)) || updated(b) - updated(a),
    );
  const pages = useMemo(() => hub.projects
    .flatMap(project => deletedCanvases(project.id).map(page => ({ project, page })))
    .sort((a, b) => (b.page.deletedAt || '').localeCompare(a.page.deletedAt || '')), [hub.projects, section]);
  const canvasView = bin && canvasBin;
  const expired=retain?pages.filter(({page})=>Date.parse(page.deletedAt||'')<Date.now()-retain*86400000):[];
  const visiblePages = canvasView ? pages.filter(({project, page}) =>
    (project.name + ' ' + page.name).toLowerCase().includes(query.trim().toLowerCase())) : [];
  const list = canvasView ? [] : recent && !bin && !query ? items.slice(0, 10) : items;

  function reset() {
    select([]);
    edit(undefined);
    menuFor(undefined);
    anchor.current = undefined;
    hub.report('');
  }
  function go(next: typeof section) {
    reset();
    search('');
    showCanvases(next === 'trash' && !hub.trash.length && pages.length > 0);
    sectionTo(next);
  }
  function begin() {
    go('list');
    void hub.createProject(false).then((ok) => {
      if (ok) {
        reset();
        search('');
        requestAnimationFrame(() => grid.current?.scrollIntoView({ block: 'nearest' }));
      }
    });
  }
  useEffect(() => {
    if (create) {
      begin();
      consume?.();
    }
  }, [create]);
  useEffect(() => {
    if (!menu) return;
    function hide(e: Event) {
      if (!(e.target as HTMLElement)?.closest('.hub-menu,.hub-more')) menuFor(undefined);
    }
    document.addEventListener('pointerdown', hide);
    return () => document.removeEventListener('pointerdown', hide);
  }, [menu]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        !grid.current?.getClientRects().length ||
        hub.busy ||
        document.querySelector('dialog[open], [data-studio-settings]') ||
        (e.target as HTMLElement)?.closest('input,textarea,select')
      )
        return;
      if (e.key === 'Escape' && (editing || selected.length || menu || bin || archived)) {
        e.preventDefault();
        e.stopPropagation();
        if (menu) menuFor(undefined);
        else if (selected.length || editing) reset();
        else go('list');
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && (!recent || bin) && !canvasView) {
        e.preventDefault();
        select(list.map((p) => p.id));
      }
      if (e.key === 'Delete' && selected.length && !bin) {
        e.preventDefault();
        ask(selected);
      }
    }
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  });
  function toggle(ids: string[], key: string, value: boolean) {
    for (const id of ids) {
      if (value) localStorage.setItem(key + ':' + id, '1');
      else localStorage.removeItem(key + ':' + id);
    }
    redraw((n) => n + 1);
    reset();
  }
  async function saveName(name: string) {
    if (!editing) return;
    if (
      await hub.modify(
        { action: 'rename', id: editing, name },
        '项目已重命名',
      )
    ) {
      reset();
      search('');
    }
  }
  async function remove(ids: string[]) {
    if (await hub.modify({ action: bin ? 'restore' : 'trash', ids }, bin ? '项目及其中的画布已恢复' : '项目已移入回收站')) {
      reset();
      ask([]);
      if (bin) go('list');
    }
  }
  function requestPurge(projects: ProjectCard[], individual: CanvasTrashEntry[], clear = false) {
    if (hub.busy || (!projects.length && !individual.length)) return;
    // A project can also own deleted pages that are hidden until it is restored.
    const nested = projects.flatMap(p => deletedCanvases(p.id).map(page => ({projectId:p.id, page})));
    const count = projects.reduce((sum,p) => sum + p.count, 0);
    const parts = [];
    if (projects.length) parts.push((!clear && projects.length === 1 ? '项目「' + projects[0].name + '」' :
      projects.length + ' 个项目') + '（含 ' + count + ' 张画布）');
    if (nested.length) parts.push('这些项目中另存的 ' + nested.length + ' 张已删画布');
    if (individual.length) {
      const item = individual[0];
      const parent = hub.projects.find(p => p.id === item.projectId)?.name;
      parts.push(clear||individual.length>1 ? individual.length + ' 张单独删除的画布' : '「' + parent + '」中的画布「' + item.page.name + '」');
    }
    hub.report('');
    setPurge({ projects, pages:[...individual, ...nested], clear,
      title:clear ? '确认清空整个回收站？' : '确认彻底删除？',
      summary:parts.join('、') });
  }

  async function confirmPurge() {
    if (!purge || hub.busy) return;
    const ok = await hub.purgeTrash(purge.projects, purge.pages, purge.clear ? '已清空确认时的回收站记录' : '已彻底删除');
    setPurge(undefined);
    if (ok) {
      reset();
      if (purge.clear) search('');
    }
  }

  function openCovers(p: ProjectCard) {
    menuFor(undefined);
    hub.run(async () => {
      if (p.active) await hub.flush();
      const { covers } = await api.projectCovers(p.id);
      showAssets(!covers.length);
      choose({ p, covers });
    });
  }
  async function setCover(payload: { assetId?: string; coverUrl?: string }) {
    if (await hub.modify({ action: 'cover', id: chooser!.p.id, ...payload }, '项目封面已更新')) choose(undefined);
  }
  function toggleSelection(id: string) {
    select((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    anchor.current = id;
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return;
    const { x, y, original } = start.current;
    const left = Math.min(x, e.clientX),
      top = Math.min(y, e.clientY),
      width = Math.abs(e.clientX - x),
      height = Math.abs(e.clientY - y);
    rect({ left, top, width, height });
    const next = new Set(original);
    for (const card of e.currentTarget.querySelectorAll<HTMLElement>('[data-project]')) {
      const r = card.getBoundingClientRect();
      if (r.bottom >= top && r.right >= left && r.left <= left + width && r.top <= top + height)
        next.add(card.dataset.project!);
    }
    select([...next]);
  }
  return (
    <section className="hub-projects">
      <header className="hub-toolbar">
        {section !== 'list' && (
          <button className="hub-icon" title={recent ? '返回最近项目' : '返回全部项目'} onClick={() => go('list')}>
            <ArrowLeft />
          </button>
        )}
        <h2>
          {bin ? '回收站' : recent ? '最近项目' : archived ? '已归档' : '全部项目'}
          {!bin && <small>{items.length}</small>}
        </h2>
        {bin ? (
          <div className="hub-kinds" role="group" aria-label="回收站分类">
            <button aria-pressed={!canvasView} onClick={() => { reset(); showCanvases(false); }}>
              已删项目 · {hub.trash.length}
            </button>
            <button aria-pressed={canvasView} onClick={() => { reset(); showCanvases(true); }}>
              单张画布 · {pages.length}
            </button>
          </div>
        ) : !recent && <span className="hub-tip">拖动空白处框选 · Ctrl 多选</span>}
        <div className="hub-spacer" />
        <HubSearch
          label="搜索项目或画布"
          value={query}
          onChange={(v) => {
            reset();
            search(v);
          }}
        />
        {bin ? (
          <>{canvasView&&<>
            <select className="bg-zinc-900 text-xs rounded-lg p-2" title="保留期限，超过后需手动确认清理" value={retain}
              onChange={e=>{localStorage.setItem('canvasBinDays',e.target.value);setRetain(Number(e.target.value))}}>
              <option value="0">长期保留</option>{[7,30,90,180].map(n=><option key={n} value={n}>保留 {n} 天</option>)}
            </select>
            {!!retain&&<button className="hub-button" disabled={!expired.length||hub.busy}
              onClick={()=>requestPurge([],expired.map(({project,page})=>({projectId:project.id,page})))}>清理到期 ({expired.length})</button>}
          </>}
          <button className="hub-button hub-clear-bin" disabled={hub.busy || !(pages.length || hub.trash.length)}
            title="清空已删项目和单张画布"
            onClick={() => requestPurge(hub.trash, pages.map(({project,page}) => ({projectId:project.id,page})), true)}>
            <Trash2 /> 清空回收站
          </button></>
        ) : recent ? (
          <>
            <button className="hub-button" onClick={() => go('trash')}>
              <Trash2 /> 回收站
              {!!(hub.trash.length + pages.length) && <span className="hub-bin-count">{hub.trash.length + pages.length}</span>}
            </button>
            <button className="hub-button" onClick={all}>
              全部项目
              <ChevronRight />
            </button>
          </>
        ) : (
          section === 'list' && (
            <>
              <button className="hub-button" onClick={() => go('archive')}>
                <Archive />
                归档
              </button>
              <button className="hub-button" onClick={() => go('trash')}>
                <Trash2 />
                回收站
              </button>
              <button className="hub-button primary" disabled={hub.busy} onClick={begin}>
                <Plus />
                新建项目
              </button>
            </>
          )
        )}
      </header>
      {bin && (
        <p className="hub-bin-note">
          {canvasView
            ? '点击卡片恢复到原项目。恢复其他项目的画布时会先保存并切换项目。新删除的画布保存在本机磁盘，旧记录仍可恢复。'
            : '点击卡片恢复整个项目及其中的画布，也可勾选多个项目一起恢复。'}
        </p>
      )}
      {!!selected.length && (
        <div className="hub-selection">
          已选 {selected.length} 项<button onClick={() => select(list.map((p) => p.id))}>全选</button>
          <button onClick={reset}>取消选择</button>
          <div className="hub-spacer" />
          {bin ? (
            <>
              <button onClick={() => remove(selected)}>恢复所选</button>
              <button className="danger" onClick={() => requestPurge(hub.trash.filter(p => selected.includes(p.id)), [])}>
                彻底删除所选
              </button>
            </>
          ) : (
            <>
              <button onClick={() => toggle(selected, 'archive', !archived)}>
                {archived ? '取消归档' : '归档所选'}
              </button>
              <button className="danger" onClick={() => ask(selected)}>
                移入回收站
              </button>
            </>
          )}
        </div>
      )}
      <div
        className="hub-grid hub-project-grid"
        ref={grid}
        onPointerDown={(e) => {
          if (canvasView || e.button !== 0 || e.target !== e.currentTarget || e.pointerType === 'touch') return;
          start.current = { x: e.clientX, y: e.clientY, original: e.ctrlKey || e.metaKey ? selected : [] };
          select(start.current.original);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={drag}
        onLostPointerCapture={() => {
          start.current = undefined;
          rect(undefined);
        }}
      >
        {box && <div className="hub-box" style={box} />}
        {visiblePages.map(({ project, page }) => {
          const media = page.nodes.find(n => n.mediaUrl && (n.kind === 'image' || n.kind === 'video'));
          const cover = media?.mediaUrl || page.nodes.find(n => n.lastFrameUrl)?.lastFrameUrl;
          return (
            <article key={project.id + ':' + page.id + ':' + page.deletedAt} className="hub-card hub-bin-page">
              <button className="hub-card-open" disabled={hub.busy}
                aria-label={'恢复画布 ' + page.name + ' 到 ' + project.name}
                onClick={() => hub.restoreCanvas(project, page)}>
                <div className="hub-cover">
                  {cover ? <PreviewTile url={cover} name={page.name} video={media?.kind === 'video'} /> : <Layers size={25} />}
                  <span className="hub-tag"><RotateCcw size={12} />恢复</span>
                </div>
                <strong title={page.name}>{page.name}</strong>
                <p title={project.name}>{project.name} · {page.nodeCount??page.nodes.length} 节点{page.deletedAt && ' · ' + dateLabel(page.deletedAt)}</p>
              </button>
              <PurgeButton target={'画布 ' + page.name} onClick={() => requestPurge([], [{projectId:project.id,page}])} />
            </article>
          );
        })}
        {list.map((p) => (
          <article
            key={p.id}
            data-project={p.id}
            className={
              'hub-card ' + (selected.includes(p.id) ? 'selected ' : '') + (menu === p.id ? 'raised' : '')
            }
            onContextMenu={(e) => {
              e.preventDefault();
              if (!bin) menuFor(p.id);
            }}
          >
            <button
              className="hub-card-open"
              aria-label={(bin ? '恢复 ' : '打开 ') + p.name}
              onClick={(e) => {
                if (e.shiftKey && anchor.current) {
                  const a = list.findIndex((x) => x.id === anchor.current),
                    b = list.indexOf(p);
                  if (a >= 0) {
                    select(list.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id));
                    return;
                  }
                }
                if (e.ctrlKey || e.metaKey || selected.length) {
                  toggleSelection(p.id);
                  return;
                }
                if (bin) remove([p.id]);
                else hub.openProject(p.id);
              }}
            >
              <div className="hub-cover">
                {p.cover ? (
                  <PreviewTile
                    key={p.cover.url}
                    url={p.cover.url}
                    name={p.name}
                    video={p.cover.type === 'video'}
                  />
                ) : (
                  <Layers size={25} />
                )}
                {p.active && <span className="hub-tag">当前</span>}
                {bin && (
                  <span className="hub-tag">
                    <RotateCcw size={12} />
                    恢复
                  </span>
                )}
              </div>
              {editing !== p.id && (
                <>
                  <strong>
                    {pinned(p) && <Pin size={12} />} {p.name}
                  </strong>
                  <p>
                    {p.count} 张画布 · {p.nodeCount} 节点
                    {(p.deletedAt || p.updatedAt) && ' · ' + dateLabel(p.deletedAt || p.updatedAt)}
                  </p>
                  {bin && <p className="hub-bin-names" title={p.canvasNames.join('、')}>{p.canvasNames.join('、')}</p>}
                </>
              )}
            </button>
            {bin && <PurgeButton target={'项目 ' + p.name} onClick={() => requestPurge([p], [])} />}
            {editing === p.id && <NameField title={p.name} busy={hub.busy} save={saveName} close={reset} />}
            <button
              className="hub-select"
              aria-label={'选择 ' + p.name}
              aria-pressed={selected.includes(p.id)}
              onClick={() => toggleSelection(p.id)}
            >
              <Check size={13} />
            </button>
            {!bin && (
              <button
                className="hub-more"
                title="项目操作"
                aria-label={p.name + ' 的操作'}
                onClick={() => menuFor(menu === p.id ? undefined : p.id)}
              >
                <MoreHorizontal size={16} />
              </button>
            )}
            {menu === p.id && (
              <div className="hub-menu">
                <button
                  onClick={() => {
                    reset();
                    edit(p.id);
                  }}
                >
                  <Pencil />
                  重命名
                </button>
                <button onClick={() => openCovers(p)}>
                  <ImageIcon />
                  更换封面
                </button>
                <button onClick={() => toggle([p.id], 'pin', !pinned(p))}>
                  <Pin />
                  {pinned(p) ? '取消置顶' : '置顶'}
                </button>
                <button onClick={() => toggle([p.id], 'archive', !archived)}>
                  <ArchiveRestore />
                  {archived ? '取消归档' : '归档'}
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    menuFor(undefined);
                    ask([p.id]);
                  }}
                >
                  <Trash2 />
                  移入回收站
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      {!list.length && !visiblePages.length && !editing && (
        <HubEmpty>
          {query
            ? '没有匹配的项目或画布'
            : bin
              ? canvasView ? '暂无单独删除的画布' : '暂无已删除的项目'
              : archived
                ? '还没有归档项目'
                : !hub.ready
                  ? hub.error
                    ? '项目列表暂不可用'
                    : '正在载入项目…'
                  : '暂无项目'}
          {query && <button onClick={() => search('')}>清空搜索</button>}
        </HubEmpty>
      )}
      {purge && (
        <HomeDialog title={purge.title} close={() => { if (!hub.busy) setPurge(undefined); }}>
          {purge.clear && <p className="hub-purge-warning">将清空「已删项目」和「单张画布」两个分类，包括搜索结果以外的记录。</p>}
          <p>将永久删除{purge.summary}。</p>
          <p className="hub-purge-warning">删除后无法从回收站恢复。资产库、生成记录和独立备份会保留。</p>
          <footer>
            <button data-cancel className="hub-button" disabled={hub.busy} onClick={() => setPurge(undefined)}>取消</button>
            <button className="hub-button destructive" disabled={hub.busy} onClick={confirmPurge}>
              {hub.busy ? '正在删除…' : purge.clear ? '确认清空' : '确认彻底删除'}
            </button>
          </footer>
        </HomeDialog>
      )}
      {!!confirmIds.length && (
        <HomeDialog title="移入回收站" close={() => ask([])}>
          <p>
            将
            {confirmIds.length === 1
              ? '「' + hub.projects.find((p) => p.id === confirmIds[0])?.name + '」'
              : '所选 ' + confirmIds.length + ' 个项目'}
            及其中的画布移入回收站？素材和生成记录会保留。
          </p>
          {confirmIds.includes(hub.current) && (
            <p>包含当前项目，将先保存并切换到其他项目。没有剩余项目时会创建一个空项目。</p>
          )}
          {hub.error && <p role="alert">{hub.error}</p>}
          <footer>
            <button className="hub-button" onClick={() => ask([])}>
              取消
            </button>
            <button className="hub-button destructive" disabled={hub.busy} onClick={() => remove(confirmIds)}>
              确认移入
            </button>
          </footer>
        </HomeDialog>
      )}
      {chooser && (
        <HomeDialog wide title={'更换封面 · ' + chooser.p.name} close={() => choose(undefined)}>
          <div className="hub-toolbar">
            <button className="hub-button" aria-pressed={!assetView} onClick={() => showAssets(false)}>
              项目作品
            </button>
            <button className="hub-button" aria-pressed={assetView} onClick={() => showAssets(true)}>
              资产库
            </button>
            <div className="hub-spacer" />
            <button className="hub-button" disabled={hub.busy} onClick={() => setCover({})}>
              恢复自动封面
            </button>
          </div>
          {hub.error && <p role="alert">{hub.error}</p>}
          <div className="hub-grid">
            {(assetView
              ? assets
                  .filter((a) => a.type !== 'audio')
                  .map((a) => ({ url: a.url, title: a.name, type: a.type, id: a.id }))
              : chooser.covers.map((c) => ({ ...c, id: '' }))
            ).map((c) => (
              <button
                className="hub-card"
                key={c.id || c.url}
                disabled={hub.busy}
                onClick={() => setCover(c.id ? { assetId: c.id } : { coverUrl: c.url })}
              >
                <div className="hub-cover">
                  <PreviewTile url={c.url} name={c.title} video={c.type === 'video'} />
                </div>
                <strong>{c.title}</strong>
              </button>
            ))}
          </div>
          {(assetView ? !assets.some((a) => a.type !== 'audio') : !chooser.covers.length) && (
            <HubEmpty>暂无图片或视频</HubEmpty>
          )}
        </HomeDialog>
      )}
    </section>
  );
}
