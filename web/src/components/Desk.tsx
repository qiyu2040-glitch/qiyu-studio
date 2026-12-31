import { AdvancedOptions } from './AdvancedOptions';
import {useAssetFilters} from './AssetParameters'
import { openHub } from '../services/workflowHub';
import { videoLimit, videoSeconds } from '../data/videoDuration';
import {trialId} from './StudioV2';
import { downloadLink, downloadJSON } from '../services/downloads';
import { previewUrl } from './PreviewTile';
import { AssetTools, LocalTools, Portable } from './LibraryV2';
import { Diff, Trials, ContextPanel } from './StudioV2';
import { suggestShotBindings } from '../projectContext';
import { api } from '../services/api';
import { useEffect, useState } from 'react';
import { useStudioStore as useS,assertSameNode } from '../store/studioStore';
import type { CanvasNode as N } from '../types/canvas';
import { deletedCanvases } from '../store/canvasTrash';
import { ModelIndex } from './LocalStudio';
import './desk.css';
const tabs = ['搜索', '节点', '分镜', '资产', '本地', '项目'];
const get = useS.getState;
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  localStorage.setItem(key, JSON.stringify(value));
}
function Media({ url, video }: { url?: string; video?: boolean }) {
  if (!url) return <span>待生成</span>;
  return video ? (
    <video preload="none" poster={previewUrl(url)} controls src={url} />
  ) : (
    <img
      loading="lazy"
      src={previewUrl(url, true) || url}
      onError={(e) => {
        if (e.currentTarget.getAttribute('src') !== url) e.currentTarget.src = url;
      }}
    />
  );
}
function issue(text: string) {
  if (/out of memory|显存不足|allocat.*memory/i.test(text)) return '显存不足 · 释放显存或降低分辨率后再试';
  if (/not in list|模型未匹配|缺少节点|class_type/i.test(text)) return '依赖异常 · 打开工作流核对模型及节点';
  if (/enospc|disk full/i.test(text)) return '磁盘空间不足 · 检查输出目录和系统盘';
  if (/fetch|超时|断开|连接/i.test(text)) return '连接异常 · 先核对引擎队列，避免重复提交';
  return '执行失败 · 展开查看引擎返回信息';
}
export function Desk() {
  const [tab, set] = useState('');
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopImmediatePropagation();
        set('搜索');
      } else if (tab && e.key === 'Escape') {
        e.stopImmediatePropagation();
        set('');
      }
    }
    function open(e: Event) {
      set((e as CustomEvent).detail || '搜索');
    }
    window.addEventListener('desk', open);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('desk', open);
      window.removeEventListener('keydown', key, true);
    };
  }, [tab]);
  return tab ? <Panel tab={tab} set={set} /> : null;
}
function Trash({ kind }: { kind: 'projects' | 'assets' }) {
  const [list, update] = useState<{ id: string; name: string }[]>([]);
  const [error, report] = useState('');
  useEffect(() => {
    fetch('/api/local/trash')
      .then((r) => r.json())
      .then((x) => update(x[kind] || []))
      .catch(() => report('回收站暂不可用'));
  }, [kind]);
  async function restore(id: string) {
    try {
      const r = await fetch('/api/local/trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, id }),
      });
      if (!r.ok) throw Error((await r.json()).error);
      update((list) => list.filter((x) => x.id !== id));
      report(kind === 'assets' ? '已恢复到资产库' : '已恢复到全部项目');
      if (kind === 'assets') await get().refreshAssets();
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <details>
      <summary>
        {kind === 'assets' ? '资产回收站 · 最多 500 条' : '项目回收站'}　({list.length})
      </summary>
      <p>{error}</p>
      {list.map((x) => (
        <button key={x.id} onClick={() => restore(x.id)}>
          恢复 · {x.name}
        </button>
      ))}
    </details>
  );
}
function Write({ node, apply }: { node: N; apply: (text: string) => void }) {
  const [text, change] = useState(node.prompt || '');
  const [busy, wait] = useState(false);
  const [original, undo] = useState('');
  async function refine() {
    const area = document.querySelector<HTMLTextAreaElement>('#desk-prompt')!;
    const a = area.selectionStart,
      b = area.selectionEnd;
    const prompt = a === b ? text : text.slice(a, b);
    if (!prompt.trim()) return;
    wait(true);
    try {
      const request = {
        prompt,
        kind: node.kind === 'video' ? ('video' as const) : ('image' as const),
        duration: node.clipDuration,
        modelPreset: node.modelPreset,
        mode: node.videoMode || node.imageMode,
        aspect: node.aspect,
        nativeAudio: node.nativeAudio,
        treatment: node.brief,
        studioContext: localStorage.getItem('brief:' + get().projectId),
      };
      const { enhanced } = await api.enhancePrompt(request);
      undo(text);
      change(a === b ? enhanced : text.slice(0, a) + enhanced + text.slice(b));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>长提示词编辑 · {text.length} 字</summary>
      <textarea
        id="desk-prompt"
        style={{ height: '32vh' }}
        disabled={busy || node.lockedContent}
        value={text}
        onChange={(e) => change(e.target.value)}
      />
      <button disabled={busy || node.lockedContent} onClick={refine}>
        {busy ? '正在润色…' : '润色选区或全文'}
      </button>
      <button
        disabled={!original || busy}
        onClick={() => {
          change(original);
          undo('');
        }}
      >
        撤销润色
      </button>
      <button disabled={busy || node.lockedContent || text === node.prompt} onClick={() => apply(text)}>
        应用到节点
      </button>
    </details>
  );
}
function Panel({ tab, set }: { tab: string; set: (s: string) => void }) {
  const s = useS(),
    close = () => set('');
  const [q, search] = useState(''),
    [a, setA] = useState('8, 16'),
    [b, setB] = useState('1, 3'),
    [label, name] = useState(''),
    [view, show] = useState('镜头'),
    [filter, choose] = useState('全部');
  const [projectBrief, changeBrief] = useState(() => localStorage.getItem('brief:' + s.projectId) || '');
  const [versions, compare] = useState<string[]>([]);
  const [bindShotKey, setBindShotKey] = useState('');
  const [rev, refresh] = useState(0),
    tick = () => refresh(rev + 1);
  const n = s.nodes.find((i) => s.selectedNodeIds.includes(i.id));
  const pages = s.canvases.map((c) =>
    c.id === s.activeCanvasId ? { ...c, nodes: s.nodes, groups: s.groups, edges: s.edges } : c,
  );
  const shotCandidates =
    n && (n.kind === 'video' || n.kind === 'image') && !n.shotLink
      ? suggestShotBindings(n, pages)
      : [];
  const all = pages.flatMap((c) => c.nodes.map((node) => ({ c, node })));
  const matches = (...v: unknown[]) => v.join(' ').toLowerCase().includes(q.trim().toLowerCase());
  function focus(id: string, page = s.activeCanvasId) {
    if (page !== s.activeCanvasId) s.switchCanvas(page);
    const state = get();
    useS.setState({ groups: state.groups.map((g) => (g.nodeIds.includes(id) ? { ...g, collapsed: false } : g)) });
    state.selectNodes([id]);
    state.focusNode(id);
    close();
  }
  const patch = (node: N, v: Partial<N>) => {
    s.pushHistory();
    s.updateNode(node.id, v);
  };
  const presetKey = 'desk.presets.' + n?.kind;
  const presets = read<Record<string, Partial<N>>>(presetKey, {});
  const trash = deletedCanvases(s.projectId);
  const media = s.nodes.filter((x) => ['image', 'video'].includes(x.kind));
  const videos = media.filter((x) => x.kind === 'video').map(x => ({
    ...x, clipDuration: videoSeconds(x.clipDuration, videoLimit(x.modelPreset, s.mediaApiConfig, x.resolutionTier)),
  }));
  const done = videos.filter((x) => x.mediaUrl);
  const jobs = s.queueJobs,
    times = jobs
      .filter((j) => j.status === 'completed' && j.elapsedSec && j.kind === (n?.kind || 'video'))
      .map((j) => j.elapsedSec!)
      .sort((x, y) => x - y);
  const [folder, openFolder] = useState(''),
    [selected, mark] = useState<string[]>([]);
  const params=useAssetFilters(s.assets);
  const assets = params.list
    .filter((i) => !folder || i.folder === folder || i.folder?.startsWith(folder + '/'))
    .filter(
      (i) =>
        matches(i.name, i.source, i.prompt, i.projectName, localStorage.getItem('tag:' + i.id)) &&
        (filter === '全部' ||
          filter === i.type ||
          (filter === '本项目' && (i.projectId ? i.projectId === s.projectId : i.projectName === s.projectName)) ||
          (filter === '收藏' && localStorage.getItem('fav:' + i.id))),
    );
  function run(list: N[]) {
    const ids = list.filter((x) => !x.lockedGeneration && !x.activeJobId).map((x) => x.id);
    if (ids.length && confirm('按连线串行生成 ' + ids.length + ' 个节点？已跳过锁定和活动节点。')) {
      close();
      void s.runSelectedChain(ids);
    }
  }
  function matrix(node: N) {
    const numbers = (v: string) => [
      ...new Set(
        v
          .split(/[,，\s]+/)
          .filter(Boolean)
          .map(Number),
      ),
    ];
    const steps = numbers(a),
      cfg = numbers(b);
    if (
      !steps.length ||
      !cfg.length ||
      steps.length * cfg.length > 16 ||
      steps.some((x) => !Number.isInteger(x) || x < 1 || x > 150) ||
      cfg.some((x) => !Number.isFinite(x) || x < 0 || x > 30)
    )
      return alert('最多 16 组，步数 1–150，CFG 0–30');
    const seed = node.advanced?.seedLocked ? node.advanced.seed : Math.floor(Math.random() * 9999999);
    const start = Math.max(...s.nodes.map((x) => x.x + x.width)) + 100;
    const batch = trialId();
    const ids: string[] = [];
    s.batchEdit(()=>{
    steps.forEach((steps, i) =>
      cfg.forEach((cfg, j) => {
        const {
          id,
          x,
          y,
          shotLink,
          groupId,
          mediaUrl,
          versions,
          lastFrameUrl,
          activeJobId,
          linkSource,
          lockedContent,
          ...base
        } = node;
        const copy = s.addNode(node.kind, start + j * (node.width + 70), node.y + i * (node.height + 110), {
          ...base,
          trial: { id: batch, axis: '步数 × CFG', value: steps + ' × ' + cfg, origin: node.id },
          lockedPosition: false,
          lockedGeneration: false,
          status: 'idle',
          progress: 0,
          statusMessage: '',
          title: '步数 ' + steps + ' · CFG ' + cfg,
          batchCount: 1,
          advanced: {
            ...node.advanced!,
            experiment: { axis: '步数 × CFG', preset: node.modelPreset },
            steps,
            cfg,
            seed,
            seedLocked: true,
          },
        });
        ids.push(copy.id);
        for (const e of s.edges.filter((e) => e.targetId === id)) s.addEdge(e.sourceId, copy.id, e.role, e.label);
      }),
    );
    get().focusNode(ids[0]);
    get().selectNodes(ids);
    if (ids.length > 1) get().groupSelected();
    });
    close();
    s.pushToast('测试节点已选中，检查后点击串行渲染', 'success');
  }
  return (
    <div
      className="fixed inset-0 z-[330] grid place-items-center bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <section className="desk">
        <header>
          <strong>弃淤画布　/　创作台</strong>
          <button onClick={close}>关闭　Esc</button>
        </header>
        <nav>
          {tabs.map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                set(t);
                search('');
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        <main>
          {['搜索', '资产'].includes(tab) && (
            <input
              autoFocus
              placeholder="搜索画布、节点、提示词、工作流或资产…"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          )}
          {tab === '搜索' && (
            <>
              <nav>
                {[
                  { label: '本地工作台 · 工作流检查 / 体检', keywords: '本地工作台 工作流检查 体检 缺失插件 简易节点 comfyui', run: () => openHub({ page: 'workflow' }) },
                  { label: '本地工作台 · 模型下载中心', keywords: '模型下载 hf-mirror civitai 断点续传 权重', run: () => openHub({ page: 'models' }) },
                  { label: '本地工作台 · 环境快照与核心回滚', keywords: '环境快照 comfyui 核心回滚 插件备份 python', run: () => openHub({ page: 'snapshots' }) },
                  { label: '本地工作台 · 环境设置 / 镜像测速 / 加速组件', keywords: '环境设置 整合包 共享模型 镜像测速 加速组件 sageattention', run: () => openHub({ page: 'engine' }) },
                  { label: '自定义工作流列表', keywords: '工作流 自定义 json', run: () => s.setSidebarTab('workflows') },
                  { label: '素材广场', keywords: '素材广场 风格 构图', run: () => s.setSidebarTab('plaza') },
                  { label: '资产库', keywords: '资产库 历史 素材', run: () => s.setSidebarTab('assets') },
                  { label: '工程快照（备份当前画布与分镜）', keywords: '工程快照 项目快照 自动保存 备份画布', run: () => void s.triggerAutosaveSnapshot('manual') },
                  { label: '适应画布视图', keywords: '适应画布 居中', run: () => s.fitView(innerWidth, innerHeight) },
                ].map(
                  (item) =>
                    matches(item.label, item.keywords) && (
                      <button
                        key={item.label}
                        onClick={() => {
                          close();
                          item.run();
                        }}
                      >
                        {item.label}
                      </button>
                    ),
                )}
              </nav>
              <h3>画布与节点</h3>
              {pages
                .filter((c) => matches(c.name))
                .map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      s.switchCanvas(c.id);
                      close();
                    }}
                  >
                    {c.name} · {c.nodes.length}
                  </button>
                ))}
              {all
                .filter(({ node: x }) => matches(x.title, x.text, x.prompt, x.modelPreset, x.scriptData?.story))
                .map(({ node: x, c }) => (
                  <article key={c.id + x.id}>
                    <button onClick={() => focus(x.id, c.id)}>{x.title}</button> {c.name}　{x.modelPreset}
                    {x.mediaUrl && c.id !== s.activeCanvasId && (
                      <button
                        onClick={() => {
                          const ref = s.addNode(
                            x.kind,
                            (innerWidth / 2 - s.panX) / s.zoom,
                            (innerHeight / 2 - s.panY) / s.zoom,
                            {
                              title: '引用 · ' + x.title,
                              mediaUrl: x.mediaUrl,
                              lastFrameUrl: x.lastFrameUrl,
                              linkSource: x.id,
                              lockedGeneration: true,
                            },
                          );
                          focus(ref.id);
                        }}
                      >
                        引用到当前画布
                      </button>
                    )}
                  </article>
                ))}
              <h3>工作流</h3>
              {s.customWorkflows
                .filter((w) => matches(w.label))
                .map((w) => (
                  <button
                    key={w.presetId}
                    onClick={() => {
                      s.setSidebarTab('workflows');
                      close();
                    }}
                  >
                    {w.label}
                  </button>
                ))}
              <button onClick={() => set('资产')}>查看匹配资产 · {assets.length}</button>
            </>
          )}
          {tab === '节点' &&
            (!n ? (
              <p>选中节点后查看版本、参数与锁定选项。</p>
            ) : (
              <>
                <h3>
                  {n.title}　·　{n.modelPreset}
                </h3>
                <button
                  aria-pressed={!!n.lockedPosition}
                  onClick={() => patch(n, { lockedPosition: !n.lockedPosition })}
                >
                  {n.lockedPosition ? '位置已锁定' : '锁定位置'}
                </button>
                <button
                  aria-pressed={!!n.lockedContent}
                  onClick={() => patch(n, { lockedContent: !n.lockedContent })}
                >
                  {n.lockedContent ? '内容已锁定' : '锁定内容'}
                </button>
                <button
                  aria-pressed={!!n.lockedGeneration}
                  onClick={() => patch(n, { lockedGeneration: !n.lockedGeneration })}
                >
                  {n.lockedGeneration ? '生成已锁定' : '锁定生成'}
                </button>
                {n.kind === 'image' && n.mediaUrl && (
                  <button
                    onClick={() => {
                      localStorage.setItem('cover:' + s.activeCanvasId, n.mediaUrl!);
                      s.pushToast('已设为画布封面', 'success');
                    }}
                  >
                    设为封面
                  </button>
                )}
                {n.linkSource && (
                  <button
                    onClick={() => {
                      const x = all.find((i) => i.node.id === n.linkSource)?.node;
                      if (x?.mediaUrl) patch(n, { mediaUrl: x.mediaUrl, lastFrameUrl: x.lastFrameUrl });
                      else alert('源节点不可用');
                    }}
                  >
                    同步引用
                  </button>
                )}
                {n.shotLink ? (
                  <p>
                    与剧本同步提示词和时长{' '}
                    <button disabled={n.lockedContent} onClick={() => patch(n, { shotLink: undefined })}>
                      解除同步
                    </button>
                  </p>
                ) : (
                  shotCandidates.length > 0 && (
                    <div className="my-2 flex flex-wrap items-center gap-2 text-xs">
                      <select
                        aria-label="绑定剧本分镜"
                        disabled={n.lockedContent}
                        value={bindShotKey || `${shotCandidates[0].scriptId}::${shotCandidates[0].shotId}`}
                        onChange={(e) => setBindShotKey(e.target.value)}
                      >
                        {shotCandidates.map((c) => (
                          <option key={`${c.scriptId}::${c.shotId}`} value={`${c.scriptId}::${c.shotId}`}>
                            {c.recommended ? '[推荐] ' : ''}
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <button
                        disabled={n.lockedContent}
                        onClick={() => {
                          const picked =
                            bindShotKey || `${shotCandidates[0].scriptId}::${shotCandidates[0].shotId}`;
                          const [script, shot] = picked.split('::');
                          if (script && shot) {
                            patch(n, { shotLink: { script, shot } });
                            setBindShotKey('');
                            s.pushToast('已绑定分镜，后续可与剧本双向同步', 'success');
                          }
                        }}
                      >
                        绑定旧节点到分镜
                      </button>
                    </div>
                  )
                )}
                <h3>版本 · 切换后下游使用所选素材，已生成的下游保持不变</h3>
                {!n.versions?.length && <p>下一次出图后在此保留版本。</p>}
                {versions.length === 2 && (
                  <div className="tiles">
                    {versions.map((url) => (
                      <Media key={url} url={url} video={n.kind === 'video'} />
                    ))}
                  </div>
                )}
                {versions.length === 2 && <Diff node={n} urls={versions} />}
                <div className="tiles">
                  {n.versions?.map((v, i) => (
                    <article key={v.url}>
                      <Media url={v.url} video={n.kind === 'video'} />
                      <button
                        disabled={!!n.activeJobId}
                        aria-pressed={n.mediaUrl === v.url}
                        onClick={() =>
                          patch(n, {
                            mediaUrl: v.url,
                            lastFrameUrl: v.frame || undefined,
                            resolution: v.resolution,
                            duration: v.duration,
                          })
                        }
                      >
                        V{i + 1} {v.resolution}
                      </button>
                      <button
                        onClick={() =>
                          patch(n, { versions: n.versions?.map((x) => (x === v ? { ...x, star: !x.star } : x)) })
                        }
                      >
                        {v.star ? '★' : '☆'}
                      </button>
                      <button
                        aria-pressed={versions.includes(v.url)}
                        onClick={() =>
                          compare(
                            versions.includes(v.url)
                              ? versions.filter((x) => x !== v.url)
                              : [...versions.slice(-1), v.url],
                          )
                        }
                      >
                        对比
                      </button>
                      {v.job && (
                        <a href={'/api/local/recipe/' + v.job} download>
                          参数
                        </a>
                      )}
                    </article>
                  ))}
                </div>
                {n.pinnedRefUrls?.map((p, i) => (
                  <button
                    key={i}
                    disabled={!i || n.lockedContent}
                    onClick={() => {
                      const list = [...n.pinnedRefUrls!];
                      [list[i - 1], list[i]] = [list[i], list[i - 1]];
                      patch(n, { pinnedRefUrls: list });
                    }}
                  >
                    {i + 1} · {p.label} {i ? '← 前移' : ''}
                  </button>
                ))}
                {['image', 'video'].includes(n.kind) && <Trials node={n} />}
                <h3>魔法润色重点</h3>
                <select value={n.brief || ''} onChange={(e) => patch(n, { brief: e.target.value })}>
                  <option value="">自动适配模型</option>
                  {[
                    '忠实润色，避免增加细节',
                    '电影光影与构图',
                    '动态轨迹与物理反馈',
                    '创意扩写',
                    '精简重复与冲突描述',
                  ].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <Write
                  key={n.id}
                  node={n}
                  apply={(text) => {
                    patch(n, { prompt: text });
                    s.pushToast('已应用提示词', 'success');
                  }}
                />
                {['image', 'video'].includes(n.kind) && (
                  <label>
                    重新关联本地素材
                    <input
                      type="file"
                      accept={n.kind + '/*'}
                      disabled={!!n.activeJobId || n.lockedContent}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f || !f.type.startsWith(n.kind + '/')) return;
                        try {
                          const { asset } = await api.uploadFile(f, s.projectName);
                          assertSameNode(n);
                          patch(n, {
                            mediaUrl: asset.url,
                            lastFrameUrl: undefined,
                            versions: [
                              ...(n.versions || []),
                              ...(n.mediaUrl && !n.versions?.some((x) => x.url === n.mediaUrl)
                                ? [{ url: n.mediaUrl, frame: n.lastFrameUrl }]
                                : []),
                              { url: asset.url },
                            ],
                          });
                          await s.refreshAssets();
                        } catch (err) {
                          alert((err as Error).message);
                        }
                      }}
                    />
                  </label>
                )}
<AdvancedOptions area="node-presets" label="节点预设" summary="个人参数预设">
                <input placeholder="输入预设名" value={label} onChange={(e) => name(e.target.value)} />
                <button
                  disabled={!label.trim()}
                  onClick={() => {
                    const {
                      modelPreset,
                      advanced,
                      aspect,
                      resolutionTier,
                      clipDuration,
                      nativeAudio,
                      imageMode,
                      videoMode,
                    } = n;
                    save(presetKey, {
                      ...presets,
                      [label]: {
                        modelPreset,
                        advanced,
                        aspect,
                        resolutionTier,
                        clipDuration,
                        nativeAudio,
                        imageMode,
                        videoMode,
                      },
                    });
                    name('');
                  }}
                >
                  保存当前参数
                </button>
                {Object.entries(presets).map(([key, v]) => (
                  <span key={key}>
                    <button onClick={() => patch(n, v)}>{key}</button>
                    <button
                      title="新建同类节点默认使用此预设"
                      aria-pressed={localStorage.getItem(presetKey + '.default') === key}
                      onClick={() => {
                        const k = presetKey + '.default';
                        if (localStorage.getItem(k) === key) localStorage.removeItem(k);
                        else localStorage.setItem(k, key);
                        tick();
                      }}
                    >
                      默认
                    </button>
                    <button
                      onClick={() => {
                        if (localStorage.getItem(presetKey + '.default') === key)
                          localStorage.removeItem(presetKey + '.default');
                        delete presets[key];
                        save(presetKey, presets);
                        tick();
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
</AdvancedOptions>
                {['image', 'video'].includes(n.kind) && (
                  <>
<AdvancedOptions area="node-matrix" label="参数矩阵" summary="参数矩阵 · 对比步数与 CFG">
                    <p>适用于读取步数和 CFG 的工作流。测试项覆盖首个可编辑的步数、CFG 与种子。不会自动提交，可一次撤销。</p>
                    步数
                    <input value={a} onChange={(e) => setA(e.target.value)} />
                    CFG
                    <input value={b} onChange={(e) => setB(e.target.value)} />
                    <button onClick={() => matrix(n)}>铺到画布</button>
</AdvancedOptions>
                  </>
                )}
              </>
            ))}
          {tab === '分镜' && (
            <>
              <h3>
                当前画布 · 已出片 {done.length} / {videos.length}　计划{' '}
                {videos.reduce((a, x) => a + (x.clipDuration || 5), 0)} 秒
              </h3>
              <nav>
                {['镜头', '剧本', '章节'].map((v) => (
                  <button key={v} aria-pressed={view === v} onClick={() => show(v)}>
                    {v}
                  </button>
                ))}
                <button onClick={() => run(videos.filter((x) => !x.mediaUrl))}>生成未完成</button>
                <button onClick={() => run(videos.filter((x) => x.status === 'failed'))}>重跑失败</button>
              </nav>
              {view === '镜头' &&
                (!videos.length ? (
                  <p>从剧本工作区铺到画布后，在此查看视频节点。</p>
                ) : (
                  videos.map((x, i) => (
                    <article key={x.id}>
                      <button onClick={() => focus(x.id)}>{x.title}</button>
                      {x.clipDuration}s · {x.status} {x.lockedGeneration ? '已锁定' : ''}
                      <button onClick={() => run(videos.slice(i))}>从这里继续</button>
                      <label>
                        秒数
                        <input
                          type="number"
                          min={1}
                          max={videoLimit(x.modelPreset, s.mediaApiConfig, x.resolutionTier)}
                          key={x.modelPreset + ":" + x.clipDuration}
                          disabled={x.lockedContent}
                          defaultValue={x.clipDuration}
                          onBlur={(e) => {
                            const seconds = e.target.value === '' ? x.clipDuration || 5 :
                              videoSeconds(+e.target.value, videoLimit(x.modelPreset, s.mediaApiConfig, x.resolutionTier));
                            e.target.value = String(seconds);
                            if (seconds !== x.clipDuration) patch(x, { clipDuration: seconds });
                          }}
                        />
                      </label>
                      <div className="pair">
                        <Media video url={x.mediaUrl} />
                        <textarea
                          disabled={x.lockedContent}
                          key={x.id}
                          defaultValue={x.prompt}
                          onBlur={(e) => {
                            if (e.target.value !== x.prompt) patch(x, { prompt: e.target.value });
                          }}
                        />
                      </div>
                    </article>
                  ))
                ))}
              {view === '剧本' &&
                s.nodes
                  .filter((x) => x.scriptData)
                  .map((x) => (
                    <article key={x.id}>
                      <button
                        onClick={() => {
                          s.setExpandedPanelNode(x.id);
                          close();
                        }}
                      >
                        {x.title} · 编辑剧本
                      </button>
                      <p>{x.scriptData?.story}</p>
                      {x.scriptData?.shots?.map((t) => (
                        <p key={t.id}>
                          #{t.shotNumber}　{t.arc}　{t.scale}　{t.camera}　{t.duration}s<br />
                          {t.visual}　{t.dialogueAudio}
                          <textarea
                            aria-label="分镜提示词"
                            disabled={x.lockedContent}
                            defaultValue={t.h3Prompt}
                            onBlur={(e) => {
                              if (e.target.value !== t.h3Prompt)
                                patch(x, {
                                  scriptData: {
                                    ...x.scriptData!,
                                    shots: x.scriptData!.shots.map((m) =>
                                      m.id === t.id ? { ...m, h3Prompt: e.target.value } : m,
                                    ),
                                  },
                                });
                            }}
                          />
                        </p>
                      ))}
                    </article>
                  ))}
              {view === '章节' && (
                <>
                  <p>框选节点打组后，可在这里命名和管理章节。</p>
                  {s.groups.map((g) => (
                    <article key={g.id}>
                      <input
                        key={g.title}
                        defaultValue={g.title}
                        onBlur={(e) => {
                          e.currentTarget.value = e.currentTarget.value.trim() || g.title;
                          s.renameGroup(g.id, e.currentTarget.value);
                        }}
                      />
                      <button onClick={() => focus(g.nodeIds[0])}>定位 · {g.nodeIds.length}</button>
                      <button onClick={() => run(media.filter((x) => g.nodeIds.includes(x.id) && !x.mediaUrl))}>
                        补齐本组
                      </button>
                    </article>
                  ))}
                </>
              )}
            </>
          )}
          {tab === '资产' && (
            <>
              <Trash kind="assets" />
              <nav>
                {['全部', '本项目', '收藏', 'image', 'video', 'audio'].map((v, i) => (
                  <button key={v} aria-pressed={filter === v} onClick={() => choose(v)}>
                    {['全部', '本项目', '收藏', '图片', '视频', '音频'][i]}
                  </button>
                ))}
              </nav>
              {params.controls}
              <AssetTools {...{ assets, folder, openFolder, selected, mark }} />
              {!assets.length && (q || filter !== '全部' || folder || params.active) && (
                <p>
                  当前筛选条件下没有匹配的资产{' '}
                  <button
                    onClick={() => {
                      search('');
                      choose('全部');
                      openFolder('');
                      params.reset();
                    }}
                  >
                    清除筛选条件
                  </button>
                </p>
              )}
              <div className="tiles">
                {assets.map((x) => {
                  const used = all.filter(({ node: t }) =>
                    [
                      t.mediaUrl,
                      t.sourceMediaUrl,
                      t.audioData?.url,
                      ...(t.pinnedRefUrls || []).map((p) => p.url),
                    ].includes(x.url),
                  );
                  return (
                    <article key={x.id}>
                      {x.type === 'audio' ? (
                        <audio preload="none" controls src={x.url} />
                      ) : (
                        <Media url={x.url} video={x.type === 'video'} />
                      )}
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.includes(x.id)}
                          onChange={() =>
                            mark(
                              selected.includes(x.id) ? selected.filter((t) => t !== x.id) : [...selected, x.id],
                            )
                          }
                        />{' '}
                        {x.name}
                      </label>
                      <p>{x.folder}</p>
                      <button
                        onClick={() => {
                          const key = 'fav:' + x.id;
                          localStorage.getItem(key)
                            ? localStorage.removeItem(key)
                            : localStorage.setItem(key, '1');
                          tick();
                        }}
                      >
                        {localStorage.getItem('fav:' + x.id) ? '★' : '☆'}
                      </button>
                      <a href={x.url} target="_blank" rel="noreferrer">
                        打开原件
                      </a>
                      <input
                        placeholder="自定义标签"
                        defaultValue={localStorage.getItem('tag:' + x.id) || ''}
                        onBlur={(e) => localStorage.setItem('tag:' + x.id, e.target.value)}
                      />
                      <details>
                        <summary>直接引用 · {used.length}</summary>
                        {used.map(({ node: t, c }) => (
                          <button key={c.id + t.id} onClick={() => focus(t.id, c.id)}>
                            {c.name} / {t.title}
                          </button>
                        ))}
                      </details>
                    </article>
                  );
                })}
              </div>
            </>
          )}
          {tab === '本地' && (
            <>
              <h3>ComfyUI　{s.comfy.connected ? '在线' : '离线'}</h3>
              {s.comfy.mode !== 'cloud' && /^https?:\/\//.test(s.comfy.baseUrl || '') && (
                <a target="_blank" rel="noreferrer" href={s.comfy.baseUrl}>
                  打开原生 ComfyUI ↗
                </a>
              )}
              <p>
                {s.hardware?.gpu.name}　可用显存 {((s.hardware?.gpu.vramFreeMB || 0) / 1024).toFixed(1)} GB　等待{' '}
                {jobs.filter((j) => j.status === 'queued').length} 项
              </p>
              <p>
                {times.length
                  ? '近期同类型任务耗时中位数 ' +
                    Math.round(times[Math.floor(times.length / 2)]) +
                    ' 秒 · ' +
                    times.length +
                    ' 条样本'
                  : '正在收集耗时数据'}
              </p>
              <div className="my-2 flex flex-wrap gap-2">
                <button
                  onClick={() => {
                    close();
                    openHub({ page: 'workflow' });
                  }}
                >
                  工作流检查 / 自动体检
                </button>
                <button
                  onClick={() => {
                    close();
                    openHub({ page: 'models' });
                  }}
                >
                  模型下载中心
                </button>
                <button
                  onClick={() => {
                    close();
                    openHub({ page: 'snapshots' });
                  }}
                >
                  环境快照与回滚
                </button>
                <button
                  onClick={() => {
                    close();
                    openHub({ page: 'engine' });
                  }}
                >
                  环境设置（整合包 / 镜像 / 加速）
                </button>
                <button
                  onClick={() => {
                    s.setSidebarTab('workflows');
                    close();
                  }}
                >
                  自定义工作流抽屉
                </button>
              </div>
              <LocalTools />
              <ModelIndex />
              <label>
                <input
                  type="checkbox"
                  defaultChecked={localStorage.getItem('desk.notify') === 'yes'}
                  onChange={async (e) => {
                    const input = e.target;
                    if (
                      input.checked &&
                      (!('Notification' in window) || (await Notification.requestPermission()) !== 'granted')
                    ) {
                      input.checked = false;
                      alert('系统通知未获授权');
                    }
                    localStorage.setItem('desk.notify', input.checked ? 'yes' : 'no');
                  }}
                />{' '}
                队列完成时通知（保持画布打开）
              </label>
              <h3>失败诊断</h3>
              {jobs
                .filter((j) => j.status === 'failed')
                .map((j) => (
                  <details key={j.id}>
                    <summary>
                      {j.title} · {issue(j.error || j.message)}
                    </summary>
                    <p>{j.error || j.message}</p>
                  </details>
                ))}
            </>
          )}
          {tab === '项目' && (
            <>
              <h3>
                {s.projectName}　·　{pages.length} 张画布　{all.length} 个节点
              </h3>
              <Portable />
              <ContextPanel brief={projectBrief} changeBrief={changeBrief} />
              <h3>项目创作设定</h3>
              <p>填写世界观、角色造型、光线及风格。使用魔法润色时，设定会一同发送给已配置的语言模型。</p>
              <textarea
                placeholder="本项目统一设定…"
                value={projectBrief}
                onChange={(e) => {
                  changeBrief(e.target.value);
                  localStorage.setItem('brief:' + s.projectId, e.target.value);
                }}
              />
              <label>
                <input
                  type="checkbox"
                  defaultChecked={localStorage.getItem('context:' + s.projectId) === 'yes'}
                  onChange={(e) => localStorage.setItem('context:' + s.projectId, e.target.checked ? 'yes' : 'no')}
                />{' '}
                魔法润色时附带直接相连的前后镜头文字（会发送到配置的模型）
              </label>
              <h3>画布显示</h3>
              <button
                onClick={() => {
                  localStorage.removeItem('cover:' + s.activeCanvasId);
                  s.pushToast('已恢复自动封面', 'success');
                }}
              >
                恢复自动封面
              </button>
              连线{' '}
              <select
                defaultValue={localStorage.getItem('wire-mode') || '自动'}
                onChange={(e) => {
                  localStorage.setItem('wire-mode', e.target.value);
                  window.dispatchEvent(new Event('desk-display'));
                }}
              >
                {['自动', '全部', '选中相关', '隐藏'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  defaultChecked={localStorage.getItem('simple') !== 'off'}
                  onChange={(e) => {
                    localStorage.setItem('simple', e.target.checked ? 'on' : 'off');
                    window.dispatchEvent(new Event('desk-display'));
                  }}
                />{' '}
                缩小时简化节点
              </label>
              <h3>备份与恢复</h3>
              <button
                onClick={async () => {
                  if (
                    confirm('此归档也包含其他项目的资产库记录及媒体，请仅用于个人备份。') &&
                    (await s.saveToServer(true))
                  )
                    downloadLink('/api/backup/export-zip');
                }}
              >
                当前工程与全库资产 ZIP
              </button>
              <button onClick={() => s.triggerAutosaveSnapshot('manual')}>保存项目快照</button>
              <button
                onClick={() => {
                  downloadJSON(s.projectName + '.json',
                    new Blob(
                      [
                        JSON.stringify({
                          projectName: s.projectName,
                          activeCanvasId: s.activeCanvasId,
                          canvases: pages,
                          brief: localStorage.getItem('brief:' + s.projectId),
                        }),
                      ],
                      { type: 'application/json' },
                    ),
                  );
                }}
              >
                导出画布 JSON（不含媒体）
              </button>
              <Trash kind="projects" />
              <h3>画布回收站 · 本机记录</h3>
              {trash.map((c, i) => (
                <button
                  key={i}
                  onClick={async () => {
                    try {
                      const name = await s.restoreCanvas(s.projectId, c);
                      s.pushToast('已恢复「' + name + '」', 'success');
                      tick();
                    } catch (err) { s.pushToast((err as Error).message, 'error'); }
                  }}
                >
                  恢复 {c.name}
                </button>
              ))}
            </>
          )}
        </main>
      </section>
    </div>
  );
}
