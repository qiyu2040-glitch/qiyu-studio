import { HomeProjects } from './HomeProjects';
import { HomeAssets } from './HomeAssets';
import { useHomeCatalog, type HomePage } from './homeCatalog';
import { FolderKanban, X } from 'lucide-react';
import './home.css';
import { previewUrl } from './PreviewTile';
import { useEffect, useRef, useState, useMemo } from 'react';
import {
  House,
  Layers,
  Images,
  Folder,
  Plus,
  LayoutGrid,
  Scissors,
  Workflow,
  Cloud,
  Settings,
  FolderOpen,
  ArrowUp,
  Clapperboard,
  Search,
  ArrowRight,
  Sparkles,
  Image as ImageIcon,
  Film,
  ChevronDown,
  Check,
  Cpu,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { openHub } from '../services/workflowHub';

const links = [
  ['首页', House, 'home'],
  ['项目', FolderKanban, 'projects'],
  ['资产库', Folder, 'assets'],
  ['素材广场', Images, 'plaza'],
  ['工作流', Workflow, 'workflows'],
  ['本地工作台', Cpu, 'workbench'],
  ['云端算力', Cloud, 'cloud'],
  ['API 渠道', Settings, 'apis'],
  ['节点列表', Layers, 'nodes'],
  ['添加节点', Plus, 'add'],
  ['全部功能', LayoutGrid, 'tools'],
  ['剪辑器', Scissors, 'editor'],
] as const;
const tile =
  'flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/[.07] bg-[#1b1b1d] hover:bg-[#222225] hover:border-white/[.16] hover:shadow-[0_14px_34px_rgba(0,0,0,0.45)] transition';
const quick =
  'flex items-center gap-2 rounded-lg border border-white/[.08] bg-white/[.025] px-3 py-2 text-zinc-300 hover:bg-white/[.07]';
export function StudioHome({ enter, initial }: { enter: () => void; initial: HomePage }) {
  const hub = useHomeCatalog(enter);
  const [page, setPage] = useState<HomePage>(initial);
  const [currentPages, showPages] = useState(false);
  const projectName = useStudioStore((s) => s.projectName);
  const panel = useStudioStore((s) => s.activeSidebarTab);
  useEffect(
    () =>
      useStudioStore.subscribe((next, prev) => {
        if (
          prev.activeSidebarTab &&
          ['plaza', 'workflows', 'cloud'].includes(prev.activeSidebarTab) &&
          prev.projectId === next.projectId &&
          prev.activeCanvasId === next.activeCanvasId &&
          next.nodes.length > prev.nodes.length
        ) {
          enter();
        }
      }),
    [enter],
  );
  const main = useRef<HTMLElement>(null);
  function visit(next: HomePage) {
    if (hub.busy) return;
    useStudioStore.setState({ activeSidebarTab: null });
    hub.report('');
    hub.notify('');
    setKindOpen(false);
    setPage(next);
    main.current?.scrollTo(0, 0);
  }
  const canvases = useStudioStore((s) => s.canvases);
  const activeId = useStudioStore((s) => s.activeCanvasId);
  const nodes = useStudioStore((s) => s.nodes);
  const online = useStudioStore((s) => s.comfy.connected);
  const textReady=useStudioStore(s=>s.llmConfig?.enabled&&s.llmConfig?.hasApiKey);
  const mediaCount=useStudioStore(s=>s.mediaApiConfig.providers.filter(p=>p.enabled&&p.hasApiKey).length);
  const jobs = useStudioStore(
    (s) => s.queueJobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
  );
  const file = useRef<HTMLInputElement>(null);
  const [idea, setIdea] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const [newBoard,setNewBoard]=useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const kindMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!kindOpen) return;
    const onDown = (e: MouseEvent) => {
      if (kindMenuRef.current && !kindMenuRef.current.contains(e.target as Node)) setKindOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [kindOpen]);
  const state = useStudioStore.getState;
  const index = useMemo(
    () =>
      canvases
        .map((c) => ({
          c,
          visit: Number(localStorage.getItem('visit-' + c.id)) || 0,
          text: [c.name, ...(c.id === activeId ? nodes : c.nodes).map((n) => [n.title, n.prompt].join(' '))]
            .join(' ')
            .toLowerCase(),
        }))
        .sort((a, b) => Number(b.c.id === activeId) - Number(a.c.id === activeId) || b.visit - a.visit),
    [canvases, nodes, activeId],
  );
  const terms = query.trim().toLowerCase().split(/\s+/);
  const pages = index.filter((row) => terms.every((term) => row.text.includes(term))).map((row) => row.c);
  function open() {
    if (state().activeSidebarTab) state().setSidebarTab(null);
    localStorage.setItem('visit-' + state().activeCanvasId, String(Date.now()));
    enter();
  }
  function start() {
    state().createCanvas();
    open();
  }
  function importFiles(files: File[]) {
    if (!files.length) return;
    start();
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('studio-import', { detail: files })));
  }
  function navigate(tab: (typeof links)[number][2]) {
    if (tab === 'home' || tab === 'assets' || tab === 'projects') {
      visit(tab);
      return;
    }
    if (tab === 'workbench') {
      openHub({ page: online ? 'workflow' : 'engine' });
      return;
    }
    if (tab === 'plaza' || tab === 'workflows' || tab === 'cloud' || tab === 'apis') {
      useStudioStore.setState({ activeSidebarTab: tab, selectedNodeIds: [], selectedEdgeIds: [] });
      return;
    }
    open();
    if (tab === 'editor') state().setEditorDockOpen(true);
    else useStudioStore.setState({ activeSidebarTab: tab, sidebarExpanded: true });
  }
  return (
    <div
      data-studio-home
      aria-busy={hub.busy}
      className="studio-hub fixed inset-0 z-[80] flex bg-[#141414] text-sm text-zinc-100"
      style={{
        backgroundImage: 'radial-gradient(circle,rgba(255,255,255,.11) 1px,transparent 1px)',
        backgroundSize: '24px 24px',
      }}
      onKeyDown={(e) => {
        if(document.querySelector('[data-studio-settings]')) return;
        e.stopPropagation();
        if (
          e.key === 'Escape' &&
          !hub.busy &&
          !e.nativeEvent.isComposing &&
          !document.querySelector('dialog[open]')
        ) {
          if (panel) {
            state().setSidebarTab(null);
            return;
          }
          if (kindOpen) {
            setKindOpen(false);
            return;
          }
          if (page !== 'home') {
            visit('home');
            return;
          }
          open();
        }
      }}
      onWheel={(e) => e.stopPropagation()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (page === 'home' && !hub.busy) importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <aside className="flex w-16 shrink-0 flex-col gap-1 overflow-auto border-r border-white/[.06] bg-[#141416] p-3 md:w-52">
        <div className="mb-6 mt-2 flex items-center gap-3 px-1 font-semibold">
          <img src="/app-icon-512.png" className="w-8 rounded-lg" />
          <span className="hidden md:block">弃淤画布</span>
        </div>
        <nav className="hub-nav">
          {links.map(([label, Icon, tab], i) => (
            <button
              key={label}
              title={label}
              aria-label={label}
              aria-current={
                (panel ? panel === tab : page === tab || (page === 'create' && tab === 'projects'))
                  ? 'page'
                  : undefined
              }
              className={i === 3 || i === 8 ? 'section-start' : ''}
              onClick={() => navigate(tab)}
            >
              <Icon size={17} strokeWidth={1.7} />
              <span className="hidden md:block">{label}</span>
            </button>
          ))}
        </nav>
        <button
          className="hub-settings mt-auto"
          title="系统设置"
          onClick={() => window.dispatchEvent(new CustomEvent('studio-api-settings', { detail: 'general' }))}
        >
          <Settings size={16} />
          <span className="hidden md:block">系统设置</span>
        </button>
        <div className="hidden truncate px-2 pt-5 text-xs text-zinc-400 md:block" title={projectName}>
          {projectName}
        </div>
        <button className={quick + ' shrink-0'} title="继续当前画布" onClick={open}>
          <ArrowRight size={16} />
          <span className="hidden md:block">继续当前画布</span>
        </button>
      </aside>
      <main
        aria-hidden={!!panel}
        style={panel ? { display: 'none' } : undefined}
        ref={main}
        className="min-w-0 flex-1 overflow-auto"
      >
        {hub.busy && <div className="hub-progress" role="status" aria-label="正在处理" />}
        {(hub.error || hub.notice) && (
          <div className={'hub-notice ' + (hub.error ? 'error' : '')} role={hub.error ? 'alert' : 'status'}>
            {hub.error || hub.notice}
            {hub.error && <button onClick={() => hub.run(hub.refresh)}>刷新列表</button>}
            <button
              title="关闭提示"
              onClick={() => {
                hub.report('');
                hub.notify('');
              }}
            >
              <X size={15} />
            </button>
          </div>
        )}
        {page === 'assets' ? (
          <HomeAssets hub={hub} />
        ) : page === 'projects' || page === 'create' ? (
          <HomeProjects
            hub={hub}
            all={() => visit('projects')}
            create={page === 'create'}
            consume={() => setPage('projects')}
          />
        ) : (
          <div className="hub-start mx-auto max-w-[1500px] space-y-4 px-[4%] py-8">
            <div className="grid min-h-40 gap-4 sm:grid-cols-[2.7fr_1fr]">
              <button
                className={tile + ' group py-5'}
                disabled={hub.busy}
                onClick={() => void hub.createProject(true)}
              >
                <Plus
                  size={40}
                  className="rounded-xl border border-white/[.08] bg-white/[.04] p-2 text-zinc-200 group-hover:text-sky-300"
                />
                新建项目
              </button>
              <button className={tile + ' group py-5'} onClick={() => file.current?.click()}>
                <FolderOpen size={30} strokeWidth={1.6} className="text-zinc-300 group-hover:text-emerald-400" />
                导入文件建画布<span className="text-xs text-zinc-400">当前项目 · 图片、视频、剧本或分镜表</span>
              </button>
              <input
                hidden
                type="file"
                multiple
                ref={file}
                accept="image/*,video/*,.txt,.md,.pdf,.docx,.xlsx,.xls,.csv"
                onChange={(e) => importFiles(Array.from(e.target.files || []))}
              />
            </div>
            <section className="rounded-2xl border border-white/[.07] bg-[#1b1b1d] p-4">
              <form
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#141416] px-4 py-3 focus-within:border-sky-400/45"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!idea.trim()) return;
                  start();
                  state().addNode(kind, 220, 170, { prompt: idea.trim() });
                }}
              >
                <Sparkles size={18} className="text-sky-300" />
                <input
                  aria-label="创作想法"
                  className="hub-idea min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-500"
                  placeholder="写下创意，在当前项目的新画布里开始创作"
                  value={idea}
                  onChange={(e) => setIdea(e.target.value)}
                />
                <div ref={kindMenuRef} className="relative shrink-0">
                  <button
                    type="button"
                    aria-label="节点类型"
                    aria-haspopup="listbox"
                    aria-expanded={kindOpen}
                    onClick={() => setKindOpen((v) => !v)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium outline-none transition-colors ${
                      kindOpen
                        ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                        : 'border-white/[.09] bg-white/[.04] text-zinc-200 hover:border-white/[.18] hover:bg-white/[.08]'
                    }`}
                  >
                    {kind === 'image' ? (
                      <ImageIcon size={13} className="text-sky-300" />
                    ) : (
                      <Film size={13} className="text-violet-300" />
                    )}
                    <span>{kind === 'image' ? '图片' : '视频'}</span>
                    <ChevronDown
                      size={13}
                      className={`text-zinc-400 transition-transform duration-150 ${kindOpen ? 'rotate-180 text-sky-300' : ''}`}
                    />
                  </button>
                  {kindOpen && (
                    <div
                      role="listbox"
                      aria-label="选择节点类型"
                      className="absolute right-0 top-[calc(100%+8px)] z-30 w-40 rounded-xl border border-white/[.10] bg-[#1c1c20]/95 p-1.5 shadow-[0_16px_40px_rgba(0,0,0,0.65)] backdrop-blur-xl"
                    >
                      {[
                        {
                          id: 'image' as const,
                          label: '图片',
                          desc: '文生图 / 参考出图',
                          Icon: ImageIcon,
                          accent: 'text-sky-300',
                        },
                        {
                          id: 'video' as const,
                          label: '视频',
                          desc: '文生视频 / 首尾帧',
                          Icon: Film,
                          accent: 'text-violet-300',
                        },
                      ].map((opt) => {
                        const active = kind === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              setKind(opt.id);
                              setKindOpen(false);
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                              active
                                ? 'bg-sky-500/[.16] text-white'
                                : 'text-zinc-300 hover:bg-white/[.07] hover:text-white'
                            }`}
                          >
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${active ? 'bg-sky-400/20' : 'bg-white/[.05]'}`}
                            >
                              <opt.Icon size={13} className={opt.accent} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-xs font-medium leading-tight">{opt.label}</span>
                              <span className="mt-0.5 block text-[10px] leading-tight text-zinc-400">
                                {opt.desc}
                              </span>
                            </span>
                            {active && <Check size={13} className="shrink-0 text-sky-300" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <button
                  title="创建节点"
                  disabled={!idea.trim()}
                  className="rounded-full bg-zinc-100 p-2 text-black disabled:bg-white/10 disabled:text-zinc-500"
                >
                  <ArrowUp size={16} />
                </button>
              </form>
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                <div className="flex items-center rounded-xl border border-white/10 bg-white/[.03]">
                  <button type="button" className="inline-flex items-center gap-2 rounded-l-xl px-3 py-2 text-sky-200 hover:bg-white/10" title="剧本生成、角色生成或手写分镜"
                    onClick={()=>{
                      if(newBoard)start();else open();
                      const s=state(), y=s.nodes.reduce((top,n)=>Math.max(top,n.y+n.height+140),170);
                      const id=s.addNode('script',220,y).id;
                      s.focusNode(id);s.setExpandedPanelNode(id);
                    }}><Clapperboard size={15}/>分镜创作</button>
                  <select aria-label="分镜创建位置" className="border-l border-white/10 bg-transparent pl-2 pr-1 text-zinc-300" value={newBoard?'new':'here'} onChange={e=>setNewBoard(e.target.value==='new')}>
                    <option className="bg-zinc-900" value="here">当前画布</option>
                    <option className="bg-zinc-900" value="new">新画布</option>
                  </select>
                </div>
                <button className={quick} onClick={() => navigate('assets')}>
                  <Images size={15} />
                  打开资产库
                </button>
                <button className={quick} onClick={() => navigate('workflows')}>
                  <Workflow size={15} />
                  工作流
                </button>
                <button className={quick} onClick={() => navigate('editor')}>
                  <Scissors size={15} />
                  剪辑器
                </button>
                <button
                  className={quick + ' ml-auto'}
                  onClick={start}
                  title={'在「' + projectName + '」中新增一张画布'}
                >
                  <Plus size={15} />
                  本项目新建画布
                </button>
              </div>
            </section>
            <div className="hub-toolbar pt-3">
              <div className="hub-kinds">
                <button aria-pressed={!currentPages} onClick={() => showPages(false)}>
                  项目总览
                </button>
                <button aria-pressed={currentPages} onClick={() => showPages(true)}>
                  本项目画布
                </button>
              </div>
              <div className="hub-spacer" />
              <button title="打开创作助手配置文字模型" onClick={()=>{open();state().setAgentOpen(true)}}>剧本与润色 · {textReady?'已配置':'未配置'}</button>
              <button onClick={()=>navigate('apis')}>商业图像 / 视频 · {mediaCount?mediaCount+' 个渠道':'未配置'}</button>
              <button title="打开本地工作台（工作流检查 · 模型下载 · 环境快照 · 环境设置）" onClick={()=>openHub({page:online?'workflow':'engine'})} className={online?'text-emerald-400':'text-amber-300'}>● ComfyUI {online?'在线 · 工作台':'离线 · 工作台'}</button>
              <span className="text-zinc-400">待处理 {jobs}</span>
            </div>
            {!currentPages ? (
              <HomeProjects hub={hub} recent all={() => visit('projects')} />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-4 pt-5 text-xs text-zinc-400">
                  <h2 className="mr-auto text-base font-medium text-zinc-100">
                    最近画布 <span className="text-xs text-zinc-500">{pages.length}</span>
                  </h2>

                  <label className={quick + ' !bg-[#1c1c1e]'}>
                    <Search size={14} />
                    <input
                      type="search"
                      className="w-44 bg-transparent outline-none"
                      placeholder="搜索画布、节点或提示词"
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent.isComposing) return;
                        if (e.key === 'Escape') setQuery('');
                        if (e.key === 'Enter' && pages.length && query.trim()) {
                          state().switchCanvas(pages[0].id);
                          open();
                        }
                      }}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                </div>
                <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))' }}>
                  {pages.map((c) => {
                    const active = c.id === activeId,
                      list = active ? nodes : c.nodes;
                    const cover =
                      localStorage.getItem('cover:' + c.id) ||
                      list.find((n) => n.kind === 'image' && n.mediaUrl)?.mediaUrl ||
                      list.find((n) => n.lastFrameUrl)?.lastFrameUrl;
                    return (
                      <button
                        key={c.id}
                        className="group min-w-0 text-left"
                        onClick={() => {
                          state().switchCanvas(c.id);
                          open();
                        }}
                      >
                        <div className="relative grid aspect-video place-items-center overflow-hidden rounded-xl border border-white/[.07] bg-[#1b1b1d] group-hover:border-white/[.16] group-hover:bg-[#222225]">
                          {cover ? (
                            <img
                              src={previewUrl(cover) || cover}
                              onError={(e) => {
                                if (e.currentTarget.getAttribute('src') !== cover) e.currentTarget.src = cover;
                              }}
                              loading="lazy"
                              className="absolute h-full w-full object-cover"
                            />
                          ) : (
                            <Layers className="text-zinc-600" />
                          )}
                          {active && (
                            <span className="absolute left-2 top-2 rounded bg-[#173342] px-2 py-1 text-xs text-sky-300">
                              当前
                            </span>
                          )}
                          <span className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs">
                            {list.length ? list.length + ' 节点' : '空画布'}
                            {list.some((n) => n.kind === 'video')
                              ? ' · 已出片 ' +
                                list.filter((n) => n.kind === 'video' && n.mediaUrl).length +
                                '/' +
                                list.filter((n) => n.kind === 'video').length
                              : ''}
                          </span>
                        </div>
                        <div className="mt-2 truncate group-hover:text-sky-300">{c.name}</div>
                      </button>
                    );
                  })}
                </div>
                {!pages.length && (
                  <p>
                    没有匹配的画布　
                    <button className="text-sky-300" onClick={() => setQuery('')}>
                      清空搜索
                    </button>
                  </p>
                )}
              </>
            )}{' '}
          </div>
        )}
      </main>
    </div>
  );
}
