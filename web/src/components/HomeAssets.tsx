import {useAssetFilters,ParamSummary} from './AssetParameters'
import {RecipeActions} from './LocalStudio'
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  ImagePlus,
  MapPin,
  Play,
  ScanSearch,
  Upload,
} from 'lucide-react';
import { api, type AssetLocation } from '../services/api';
import type { AssetItem } from '../types/canvas';
import { useStudioStore } from '../store/studioStore';
import { PreviewTile } from './PreviewTile';
import { HomeDialog, HubEmpty, HubSearch } from './HomeProjects';
import { v2 } from './StudioV2';
import { dateLabel, type HomeCatalog } from './homeCatalog';

const tabs = { all: '全部资产', history: '生成历史', saved: '个人资产库', uploaded: '我上传的' };
const kinds = { all: '全部', image: '图片', video: '视频', audio: '音频' };
type Kind = keyof typeof kinds;
type Pair = [string, string, number];
const pageSize = 72;
function Media({ item }: { item: AssetItem }) {
  return item.type === 'audio' ? (
    <AudioLines size={38} />
  ) : (
    <PreviewTile key={item.url} url={item.url} name={item.name} video={item.type === 'video'} />
  );
}

export function HomeAssets({ hub }: { hub: HomeCatalog }) {
  const assets = useStudioStore((s) => s.assets);
  const input = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<keyof typeof tabs>('all');
  const [kind, filter] = useState<Kind>('all');
  const [query, search] = useState('');
  const [scope, project] = useState('');
  const [limit, more] = useState(pageSize);
  const [loading, load] = useState(true);
  const [preview, show] = useState<AssetItem>();
  const params=useAssetFilters(assets,preview);
  const [locations, locate] = useState<AssetLocation[]>();
  const [lookupError, warn] = useState('');
  const [target, destination] = useState(hub.current);
  const [selected, select] = useState<string[]>([]);
  const [pairs, compare] = useState<{ pairs: Pair[]; skipped: number; truncated?: boolean }>();
  const [drop, drag] = useState(false);
  const [progress, uploading] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const { report } = hub;
  useEffect(() => {
    let disposed = false;
    api
      .getAssets()
      .then((r) => {
        if (!disposed) useStudioStore.setState({ assets: r.assets });
      })
      .catch((e) => {
        if (!disposed) report(e.message);
      })
      .finally(() => {
        if (!disposed) load(false);
      });
    return () => {
      disposed = true;
    };
  }, [report]);

  const owners = useMemo(() => {
    const ids = new Map(hub.projects.map((p) => [p.id, p]));
    const names = new Map<string, string>();
    for (const p of hub.projects) names.set(p.name, names.has(p.name) ? '' : p.id);
    return { ids, owner: (a: AssetItem) => a.projectId || names.get(a.projectName || '') || '' };
  }, [hub.projects]);
  function ownerName(a: AssetItem) {
    return owners.ids.get(owners.owner(a))?.name || a.projectName || '未归属项目';
  }
  const base = useMemo(() => {
    const q = query.trim().toLowerCase();
    return params.list
      .filter(
        (a) =>
          (tab === 'all' ||
            (tab === 'history' && a.source !== 'upload') ||
            (tab === 'uploaded' && a.source === 'upload') ||
            (tab === 'saved' && a.saved)) &&
          (!scope || owners.owner(a) === scope) &&
          (!q || [a.name, a.prompt, a.folder,a.shotTags, ownerName(a)].join(' ').toLowerCase().includes(q)),
      )
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  }, [params.list, tab, scope, query, owners]);
  const list = useMemo(() => (kind === 'all' ? base : base.filter((a) => a.type === kind)), [kind, base]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const images = useMemo(
    () => list.filter((a) => a.type === 'image' && (!selectedIds.size || selectedIds.has(a.id))),
    [list, selectedIds],
  );
  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const groups = useMemo(() => {
    const result = new Map<string, AssetItem[]>();
    for (const a of list.slice(0, limit)) {
      const day = dateLabel(a.createdAt);
      if (!result.has(day)) result.set(day, []);
      result.get(day)!.push(a);
    }
    return [...result];
  }, [list, limit]);
  useEffect(() => {
    more(pageSize);
    select([]);
  }, [tab, scope, kind, query]);
  useEffect(() => {
    if (limit >= list.length || !end.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) more((n) => n + pageSize);
      },
      { rootMargin: '350px' },
    );
    io.observe(end.current);
    return () => io.disconnect();
  }, [list, limit]);
  useEffect(() => {
    if (!preview) return;
    let disposed = false;
    locate(undefined);
    warn('');
    (async () => {
      const { locations } = await api.assetLocations(preview.id);
      if (disposed) return;
      const state = useStudioStore.getState();
      if (state.saveStatus === 'saved') {
        locate(locations);
        return;
      }
      // Previewing an asset must not commit pending edits or change the open project.
      const visible = locations.filter((l) => l.projectId !== state.projectId);
      const owner = owners.owner(preview) === state.projectId;
      for (const c of state.canvases) {
        const nodes = c.id === state.activeCanvasId ? state.nodes : c.nodes;
        for (const n of nodes) {
          const generated =
            owner &&
            !!(
              (preview.sourceNodeId === n.id && (!preview.sourceCanvasId || c.id === preview.sourceCanvasId)) ||
              (preview.recipeId && n.versions?.some((v) => v.job === preview.recipeId))
            );
          if (
            generated ||
            [
              n.mediaUrl,
              n.audioData?.url,
              n.sourceMediaUrl,
              n.lastFrameUrl,
              n.depthMapUrl,
              n.controlImageUrl,
            ].includes(preview.url) ||
            n.versions?.some((v) => v.url === preview.url || v.frame === preview.url) ||
            n.pinnedRefUrls?.some((v) => v.url === preview.url)
          )
            visible.push({
              projectId: state.projectId,
              project: state.projectName,
              canvasId: c.id,
              canvas: c.name,
              nodeId: n.id,
              node: n.title || n.kind,
              generated,
              owner,
            });
        }
      }
      locate(
        visible.sort((a, b) => Number(b.generated) - Number(a.generated) || Number(b.owner) - Number(a.owner)),
      );
    })().catch((e) => {
      if (!disposed) warn(e.message);
    });
    return () => {
      disposed = true;
    };
  }, [preview?.id, owners]);
  const item = preview && (byId.get(preview.id) || preview);
  const index = item ? list.findIndex((a) => a.id === item.id) : -1;
  function mark(id: string) {
    select((s) => (s.includes(id) ? s.filter((k) => k !== id) : [...s, id]));
  }
  function favorite(a: AssetItem) {
    hub.run(async () => {
      const r = await api.toggleAssetSaved(a.id, !a.saved);
      useStudioStore.setState((s) => ({ assets: s.assets.map((i) => (i.id === a.id ? r.asset : i)) }));
      select((s) => s.filter((id) => id !== a.id));
    });
  }
  function upload(files: File[]) {
    if (!files.length) return;
    hub.run(async () => {
      const failed: string[] = [];
      const {projectName:name,projectId,activeCanvasId}=useStudioStore.getState();
      try {
        for (const [i, file] of files.entries()) {
          const current=useStudioStore.getState();
          if(current.projectId!==projectId || current.activeCanvasId!==activeCanvasId)
            throw Error('项目已切换，已停止上传后续文件，请核对原项目的资产库。');
          uploading('正在上传 ' + (i + 1) + ' / ' + files.length);
          try {
            if (
              !/^(image|video|audio)\//.test(file.type) &&
              !/\.(png|jpe?g|gif|webp|avif|bmp|mp4|mov|webm|mkv|wav|mp3|flac|ogg|m4a)$/i.test(file.name)
            )
              throw Error('不支持该格式');
            await api.uploadFile(file, name);
          } catch (e) {
            failed.push(file.name + ' · ' + (e as Error).message);
          }
        }
        const r = await api.getAssets();
        useStudioStore.setState({ assets: r.assets });
        setTab('uploaded');
        filter('all');
        project('');
        search('');
        if (failed.length) throw Error(failed.length + ' 个文件上传失败。' + failed[0]);
        hub.notify('已上传 ' + files.length + ' 项至「' + name + '」');
      } finally {
        uploading('');
      }
    });
  }
  return (
    <section
      className={'hub-library ' + (drop ? 'dragging' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        drag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        drag(false);
        upload(Array.from(e.dataTransfer.files));
      }}
    >
      <nav className="hub-tabs" aria-label="资产来源">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              setTab(t);
              filter('all');
            }}
          >
            {tabs[t]}
          </button>
        ))}
      </nav>
      <div className="hub-toolbar">
        <div className="hub-kinds">
          {(Object.keys(kinds) as Kind[]).map((k) => (
            <button key={k} aria-pressed={k === kind} onClick={() => filter(k)}>
              {kinds[k]} <small>{k === 'all' ? base.length : base.filter((x) => x.type === k).length}</small>
            </button>
          ))}
        </div>
        <div className="hub-spacer" />
        <select aria-label="筛选所属项目" value={scope} onChange={(e) => project(e.target.value)}>
          <option value="">全部项目</option>
          {hub.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <HubSearch label="搜索资产、角色、场景、镜号或提示词" value={query} onChange={search} />
        <button
          className="hub-button"
          disabled={hub.busy || images.length < 2}
          title={images.length < 2 ? '至少需要两张图片' : '对比 ' + images.length + ' 张图片'}
          onClick={() =>
            hub.run(async () =>
              compare(await v2('assets', { projectId: hub.current, ids: images.map((a) => a.id), compare: true })),
            )
          }
        >
          <ScanSearch />
          查相似图
        </button>
        <button
          className="hub-button primary"
          title={'上传到当前项目 · ' + owners.ids.get(hub.current)?.name}
          onClick={() => input.current?.click()}
        >
          <Upload />
          上传资产
        </button>
        <input
          ref={input}
          hidden
          type="file"
          multiple
          accept="image/*,video/*,audio/*,.mkv"
          onChange={(e) => {
            upload(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
      </div>
      {params.controls}
      {progress && <p role="status">{progress}</p>}
      {!!selected.length && (
        <div className="hub-selection">
          已选 {selected.length} 项<button onClick={() => select(list.map((a) => a.id))}>全选</button>
          <button onClick={() => select([])}>取消选择</button>
          <div className="hub-spacer" />
          <button
            onClick={() =>
              hub.run(async () => {
                const r = await api.saveAssets(selected, true);
                useStudioStore.setState((s) => ({
                  assets: s.assets.map((a) => (selectedIds.has(a.id) ? { ...a, saved: true } : a)),
                }));
                select([]);
                hub.notify('已加入个人资产库 ' + r.count + ' 项');
              })
            }
          >
            加入个人资产库
          </button>
        </div>
      )}
      {groups.map(([date, rows]) => (
        <section className="hub-day" key={date}>
          <h3>{date}</h3>
          <div className="hub-grid">
            {rows.map((a) => (
              <article key={a.id} className={'hub-card ' + (selectedIds.has(a.id) ? 'selected' : '')}>
                <button
                  className="hub-card-open"
                  title={a.name}
                  aria-label={'预览 ' + a.name}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    show(a);
                  }}
                  onClick={(e) => (e.ctrlKey || e.metaKey || selected.length ? mark(a.id) : show(a))}
                >
                  <div className="hub-cover">
                    <Media item={a} />
                    {a.type === 'video' && (
                      <span className="hub-play">
                        <Play size={13} />
                        {a.duration ? Math.round(a.duration) + 's' : ''}
                      </span>
                    )}
                  </div>
                  <strong>{a.name}</strong>
                  <p>
                    {kinds[a.type]} · {ownerName(a)}
                  </p>
                </button>
                <button
                  className="hub-select"
                  aria-pressed={selectedIds.has(a.id)}
                  aria-label={'选择 ' + a.name}
                  onClick={() => mark(a.id)}
                >
                  <Check size={13} />
                </button>
                <button
                  className="hub-more heart"
                  title={a.saved ? '移出个人资产库' : '加入个人资产库'}
                  aria-pressed={!!a.saved}
                  onClick={() => favorite(a)}
                >
                  <Heart size={15} fill={a.saved ? 'currentColor' : 'none'} />
                </button>
              </article>
            ))}
          </div>
        </section>
      ))}
      {limit < list.length && (
        <div ref={end} className="hub-end">
          <button className="hub-button" onClick={() => more((n) => n + pageSize)}>
            加载更多
          </button>
        </div>
      )}
      {!list.length && (
        <HubEmpty>
          {loading
            ? '正在读取资产…'
            : query || scope || kind !== 'all' || params.active
              ? '当前筛选条件下没有匹配的资产'
              : tab === 'saved'
                ? '点击素材右上角的爱心，将它加入个人资产库'
                : tab === 'history'
                  ? '生成作品后会在这里显示'
                  : '将图片、视频或音频拖到这里上传'}
          {(query || scope || kind !== 'all' || params.active) && (
            <button
              onClick={() => {
                search('');
                filter('all');
                project('');
                params.reset();
              }}
            >
              清空筛选
            </button>
          )}
        </HubEmpty>
      )}
      {pairs && (
        <HomeDialog wide title="相似图对照" close={() => compare(undefined)}>
          <p>
            找到 {pairs.pairs.length} 对候选 · 跳过 {pairs.skipped} 张{pairs.truncated ? ' · 仅显示前 300 对' : ''}
            。差异值越小，画面越接近。
          </p>
          <div className="hub-pairs">
            {pairs.pairs.map(([l, r, diff]) => (
              <button
                key={l + r}
                onClick={() => {
                  select([l, r]);
                  compare(undefined);
                }}
              >
                {[l, r].map(
                  (id) =>
                    byId.has(id) && (
                      <div className="hub-cover" key={id}>
                        <Media item={byId.get(id)!} />
                      </div>
                    ),
                )}
                <span>差异 {diff} · 选中这对</span>
              </button>
            ))}
          </div>
        </HomeDialog>
      )}
      {item && (
        <HomeDialog
          wide
          title={item.name}
          close={() => {
            show(undefined);
            hub.report('');
          }}
        >
          <div className="hub-viewer">
            <div className="hub-media" key={item.id}>
              {item.type === 'image' ? (
                <img src={item.url} alt={item.name} />
              ) : item.type === 'video' ? (
                <video controls playsInline src={item.url} />
              ) : (
                <audio controls src={item.url} />
              )}
              {index > 0 && (
                <button className="hub-icon" title="上一项" onClick={() => show(list[index - 1])}>
                  <ChevronLeft />
                </button>
              )}
              {index >= 0 && index < list.length - 1 && (
                <button className="hub-icon next" title="下一项" onClick={() => show(list[index + 1])}>
                  <ChevronRight />
                </button>
              )}
            </div>
            <aside>
              <p>
                {kinds[item.type]} · {dateLabel(item.createdAt)} {item.resolution}
              </p>
              {owners.ids.has(owners.owner(item)) ? (
                <button
                  className="text-left text-sky-300"
                  title="打开所属项目"
                  onClick={() => hub.openProject(owners.owner(item))}
                >
                  {ownerName(item)} <ArrowUpRight className="inline" size={14} />
                </button>
              ) : (
                <strong>{ownerName(item)}</strong>
              )}
              {item.prompt && <p className="hub-prompt">{item.prompt}</p>}
              <ParamSummary row={params.row(item)}/>
              {params.row(item).recorded===true && <RecipeActions asset={item} onRestored={()=>hub.openProject(hub.current)} close={()=>show(undefined)}/>}
              <h3>来源与引用</h3>
              {lookupError ? (
                <p role="alert">{lookupError}</p>
              ) : locations === undefined ? (
                <p>正在定位…</p>
              ) : !locations.length ? (
                <p>暂未找到关联节点</p>
              ) : (
                <div className="hub-links">
                  {locations.map((l) => (
                    <button
                      key={JSON.stringify([l.projectId, l.canvasId, l.nodeId])}
                      disabled={hub.busy}
                      onClick={() => hub.openProject(l.projectId, l)}
                    >
                      <MapPin size={14} />
                      <span>
                        {l.generated ? '生成节点' : '使用位置'} · {l.project}
                        <br />
                        {l.canvas} / {l.node}
                      </span>
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                </div>
              )}
              <h3>引用到项目</h3>
              <select aria-label="选择目标项目" value={target} onChange={(e) => destination(e.target.value)}>
                {hub.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.active ? ' · 当前' : ''}
                  </option>
                ))}
              </select>
              <button
                className="hub-button primary"
                disabled={hub.busy || !owners.ids.has(target)}
                onClick={() => hub.openProject(target, undefined, item)}
              >
                <ImagePlus />
                加入该项目当前画布
              </button>
              <div className="hub-toolbar">
                <button className="hub-button" onClick={() => favorite(item)}>
                  <Heart fill={item.saved ? 'currentColor' : 'none'} />
                  {item.saved ? '已收藏' : '收藏'}
                </button>
                <a className="hub-button" href={item.url} download={item.name}>
                  <Download />
                  下载
                </a>
              </div>
              {hub.error && <p role="alert">{hub.error}</p>}
            </aside>
          </div>
        </HomeDialog>
      )}
    </section>
  );
}
