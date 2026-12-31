import { Networks, Wheels, ModelSearch } from './WorkbenchExtras';
import React, { useState, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  FolderOpen,
  History,
  LayoutGrid,
  Layers,
  LoaderCircle,
  Pencil,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
  Cpu,
  HardDrive,
  AlertTriangle,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api } from '../services/api';
import { hub, queueMissingModelDownloads, type HubItem, type HubPage, type HubSection } from '../services/workflowHub';
import { FolderPickerModal } from './FolderPickerModal';
import { WorkflowInspector } from './WorkflowInspector';
import './workflowHub.css';

const navWork = [
  ['workflow', '工作流检查', LayoutGrid],
  ['models', '模型下载', Download],
] as const;

const navManage = [
  ['snapshots', '环境快照', History],
  ['engine', '环境设置', SlidersHorizontal],
] as const;

export const bytes = (n: number) =>
  n > 0 ? (n >= 2 ** 30 ? (n / 2 ** 30).toFixed(2) + ' GB' : (n / 2 ** 20).toFixed(1) + ' MB') : '0 B';

export function WorkflowHub() {
  const [task, set] = useState<HubItem | null>(null);
  useEffect(() => {
    const receive = (e: Event) => set((e as CustomEvent<HubItem>).detail || {});
    window.addEventListener('qiyu-hub', receive);
    return () => window.removeEventListener('qiyu-hub', receive);
  }, []);
  return task ? <Panel item={task} close={() => set(null)} /> : null;
}

export type HubProps = {
  lookup?: { term: string; dir: string };
  find: (s: string, dir: string) => void;
  env: any;
  run: (label: string, fn: () => Promise<unknown>) => Promise<void>;
  refresh: () => Promise<void>;
  downloads: any;
  poll: () => Promise<void>;
  go: (t: HubPage, section?: HubSection) => void;
  say: (s: string) => void;
  fail: (s: string) => void;
  busy: string;
  pick: (f: (s: string) => void) => void;
  close: () => void;
  section?: HubSection;
};

function Panel({ item, close }: { item: HubItem; close: () => void }) {
  const [page, setPage] = useState<HubPage>(item.page || 'workflow');
  const [section, setSection] = useState<HubSection | undefined>(item.section);
  const [env, setEnv] = useState<any>();
  const [downloads, setDownloads] = useState<any>({ jobs: [], lastResults: [] });
  const [busy, setBusy] = useState('');
  const [note, say] = useState('');
  const [error, fail] = useState('');
  const [folder, pick] = useState<((s: string) => void) | null>(null);
  const [source, change] = useState(item);
  const [lookup, find] = useState<{ term: string; dir: string }>();
  const gate = useRef(false);
  const previous = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const comfy = useStudioStore((s) => s.comfy);
  const hardware = useStudioStore((s) => s.hardware);

  const refresh = async () => setEnv(await hub('overview'));
  const poll = async () => setDownloads(await hub('downloads'));

  async function run(label: string, fn: () => Promise<unknown>) {
    if (gate.current) return;
    setBusy(label);
    gate.current = true;
    fail('');
    say('');
    try {
      await fn();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      gate.current = false;
      setBusy('');
    }
  }

  useEffect(() => {
    if (item.page) setPage(item.page);
    if (item.section) setSection(item.section);
    if (item.raw || item.file || item.id || item.url) {
      change(item);
      setPage('workflow');
    }
  }, [item]);

  useEffect(() => {
    previous.current = document.activeElement as HTMLElement;
    dialog.current?.focus();
    void refresh().catch(() => {});
    void poll().catch(() => {});
    return () => previous.current?.focus();
  }, []);

  useEffect(() => {
    if (page === 'engine' || page === 'snapshots') refresh().catch((e) => fail(e.message));
    if (page === 'models' || page === 'workflow') poll().catch((e) => fail(e.message));
  }, [page]);

  useEffect(() => {
    if (page === 'engine' && section && env) {
      const target = mainRef.current?.querySelector(`#qh-sec-${section}`);
      if (target) {
        const timer = setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
        return () => clearTimeout(timer);
      }
    }
  }, [page, section, !!env]);

  const hasActiveDownloads =
    (downloads.jobs || []).some((j: any) => ['running', 'waiting', 'pausing'].includes(j.status)) ||
    Boolean(downloads.progress?.phase);

  useEffect(() => {
    if (page !== 'models' && !busy && !hasActiveDownloads) return;
    const timer = setInterval(() => poll().catch(() => {}), 1100);
    return () => clearInterval(timer);
  }, [page, busy, hasActiveDownloads]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!folder && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!busy) close();
      }
      if (!folder && e.key === 'Tab') {
        const nodes = Array.from(
          dialog.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]',
          ) || [],
        ).filter((el) => el.offsetWidth);
        if (e.shiftKey && document.activeElement === nodes[0]) {
          nodes[nodes.length - 1]?.focus();
          e.preventDefault();
        }
        if (!e.shiftKey && document.activeElement === nodes[nodes.length - 1]) {
          nodes[0]?.focus();
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [busy, folder]);

  const go = (nextPage: HubPage, nextSection?: HubSection) => {
    if (nextPage === page && nextSection && section === nextSection) {
      mainRef.current?.querySelector('#qh-sec-' + nextSection)?.scrollIntoView({behavior:'smooth',block:'start'});
    }
    setPage(nextPage);
    setSection(nextSection);
    if (!busy) {
      say('');
      fail('');
    }
    if (!nextSection) mainRef.current?.scrollTo(0, 0);
  };

  const context: HubProps = {
    lookup,
    find: (term: string, dir: string) => {
      find({ term, dir });
      go('models');
    },
    env,
    run,
    refresh,
    downloads,
    poll,
    go,
    say,
    fail,
    busy,
    pick: (f: (s: string) => void) => pick(() => f),
    close,
    section,
  };

  const isConnected = env ? Boolean(env.connected) : Boolean(comfy.connected);
  const activeUrl = env?.url || comfy.baseUrl || '';
  let activePort = '';
  try {
    activePort = activeUrl ? new URL(activeUrl).port || '80' : '';
  } catch {}
  const modeSummary =
    comfy.mode === 'cloud'
      ? '云端引擎'
      : env?.coreCopy
        ? '核心回滚副本'
        : env?.externalOnly
          ? `仅连接 · ${activePort || env?.configuredPort || ''}`
          : `本地整合包${activePort ? ' · ' + activePort : ''}`;

  const activeJobsCount = (downloads.jobs || []).filter((j: any) =>
    ['running', 'waiting'].includes(j.status),
  ).length;
  const failedJobsCount = (downloads.jobs || []).filter((j: any) => j.status === 'failed').length;

  const gpuName =
    hardware?.gpu?.name?.replace(/^NVIDIA\s+(GeForce\s+)?/i, '') ||
    comfy.remoteGpu?.name?.replace(/^NVIDIA\s+(GeForce\s+)?/i, '') ||
    '本地计算环境';
  const vramGB = hardware?.gpu?.vramTotalMB
    ? (hardware.gpu.vramTotalMB / 1024).toFixed(1)
    : env?.advice?.gb
      ? Number(env.advice.gb).toFixed(1)
      : '';

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="本地工作台"
      tabIndex={-1}
      className="qiyu-hub"
      onKeyDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !busy) close();
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const file = e.dataTransfer.files[0];
        if (file && !busy) {
          change({ file, label: file.name });
          go('workflow');
        }
      }}
    >
      <section className="qh-window">
        <header className="qh-topbar">
          <div className="qh-brand">
            <span className="qh-brand-icon">
              <Layers size={17} />
            </span>
            <div>
              <b>本地工作台</b>
              <small style={{ marginLeft: 9 }}>ComfyUI · 工作流 · 模型 · 环境</small>
            </div>
          </div>

          <div className="qh-conn">
            <div className="qh-conn-pill">
              <span className={'qh-led ' + (isConnected ? 'online' : '')} />
              <b className={isConnected ? 'online' : 'offline'}>
                {isConnected ? 'ComfyUI 已连接' : '引擎未启动'}
              </b>
              <span>· {modeSummary}</span>
            </div>

            {!isConnected && env?.local && !env?.externalOnly && comfy.mode !== 'cloud' && (
              <button
                className="primary"
                disabled={!!busy}
                onClick={() =>
                  run('启动本地 ComfyUI', async () => {
                    await api.startComfy();
                    await useStudioStore.getState().refreshComfy();
                    await refresh();
                    say(useStudioStore.getState().comfy.connected ? '本地 ComfyUI 已连接。' : '已请求启动，正在等待引擎连接。');
                  })
                }
              >
                <Play size={13} />
                启动引擎
              </button>
            )}

            <button
              className="plain"
              onClick={() => go('engine', 'connect')}
              title="切换整合包、外部端口或共享模型目录"
            >
              切换环境
            </button>

            <button
              aria-label="关闭本地工作台"
              className="plain"
              disabled={!!busy && busy !== '安装缺失插件'}
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="qh-shell">
          <aside className="qh-sidebar" aria-label="本地工作台导航">
            <div className="qh-nav-group">工作台</div>
            {navWork.map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                className="qh-nav-btn"
                aria-current={page === id}
                onClick={() => go(id)}
              >
                <Icon size={16} />
                <span>{label}</span>
                {id === 'models' && (activeJobsCount > 0 || failedJobsCount > 0) && (
                  <span className={'qh-nav-badge ' + (failedJobsCount > 0 ? 'warn' : '')}>
                    {activeJobsCount > 0 ? activeJobsCount : `!${failedJobsCount}`}
                  </span>
                )}
              </button>
            ))}

            <div className="qh-nav-divider" />
            <div className="qh-nav-group">管理</div>
            {navManage.map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                className="qh-nav-btn"
                aria-current={page === id}
                onClick={() => go(id)}
              >
                <Icon size={16} />
                <span>{label}</span>
                {id === 'snapshots' && env?.snapshots?.length > 0 && (
                  <span className="qh-nav-badge">{env.snapshots.length}</span>
                )}
              </button>
            ))}

            <div className="qh-hw-foot">
              <b>{gpuName}</b>
              <div>{vramGB ? `${vramGB} GB 显存` : '显存按需检测'}</div>
              <div>{modeSummary}</div>
            </div>
          </aside>

          <main className="qh-main" ref={mainRef}>
            {(busy || error || note) && (
              <div className={'qh-msg ' + (error ? 'warn' : '')} role="status">
                {busy ? (
                  <>
                    <LoaderCircle size={15} className="animate-spin" />
                    <span>
                      {busy}… {downloads.progress?.name || ''}{' '}
                      {downloads.progress?.phase === 'dependencies' ? '（正在安装 Python 依赖）' : ''}
                    </span>
                  </>
                ) : (
                  <span>{error || note}</span>
                )}
              </div>
            )}

            <div hidden={page !== 'workflow'}>
              <WorkflowInspector item={source} {...context} />
            </div>
            {page === 'models' && <Downloads {...context} />}
            {page === 'snapshots' && env && <Snapshots {...context} />}
            {page === 'engine' && env && <Engine {...context} />}
            {!env && ['engine', 'snapshots'].includes(page) && !error && (
              <p>正在读取本机 ComfyUI 与硬件环境信息…</p>
            )}
          </main>
        </div>
      </section>

      {folder && (
        <FolderPickerModal
          open
          onSelect={(path) => {
            folder(path);
            pick(null);
          }}
          onClose={() => pick(null)}
          title="选择本机目录"
        />
      )}
    </div>
  );
}

function Engine({ env, run, refresh, say, pick, busy, go }: HubProps) {
  const [found, setFound] = useState<any[]>();
  const [mode, select] = useState<'pack' | 'connect' | 'library'>('pack');
  const [dir, path] = useState('');
  const [port, setPort] = useState(String(env.configuredPort || '8189'));
  const [preview, show] = useState<any>();

  const [lowMemDisplay, setLowMemDisplay] = useState(() => localStorage.getItem('qiyu.lowMemory') === '1');
  const [lowSpecVideo, setLowSpecVideo] = useState(() => localStorage.getItem('qiyu.lowSpecVideo') === '1');

  useEffect(() => {
    const sync = () => {
      setLowMemDisplay(localStorage.getItem('qiyu.lowMemory') === '1');
      setLowSpecVideo(localStorage.getItem('qiyu.lowSpecVideo') === '1');
    };
    window.addEventListener('desk-display', sync);
    return () => window.removeEventListener('desk-display', sync);
  }, []);

  const { settings, advice: a } = env;
  const setPath = (s: string) => {
    path(s);
    show(null);
  };

  const save = (action: string, extra: Record<string, any> = {}) =>
    run('保存环境配置', async () => {
      await hub('settings', { action, external: mode === 'connect', port, dir, ...extra });
      show(null);
      await refresh();
      if (action === 'remove') {
        say('已移除所选本地实例配置。');
      } else if (['library', 'unlink'].includes(action)) {
        say(
          env.externalOnly
            ? '共享模型目录已保存。注意：当前处于“仅连接”外部启动器模式，需改由画布启动本地整合包或在原启动器中添加共享目录才会加载。'
            : '共享模型目录已更新，下次由弃淤画布启动本地 ComfyUI 时自动挂载生效（不会移动或删除原文件）。',
        );
      } else {
        say('下次启动配置已保存！当前会话连接保持不变，完整重启工作台后按新配置生效。');
      }
    });

  const diagnostic = [
    '弃淤画布 · 本地环境脱敏诊断摘要',
    ...env.checks.map(([name, ok, desc]: any) => `${name} · ${ok ? '通过' : '待处理'}（${desc}）`),
    `显卡显存 · ${a.gb ? a.gb.toFixed(1) + ' GB' : '未识别'}`,
    `驱动版本 · ${a.driver || '未知'}`,
    `PyTorch · ${a.torch ? `${a.torch}${a.cuda ? ' / CUDA ' + a.cuda : ''}` : '当前虚拟环境未安装 PyTorch'}`,
    `已装插件目录 · ${env.plugins} 个`,
  ].join('\n');

  const original = { name: '原始默认配置', id: '', url: env.defaultUrl || env.url, external: !env.defaultBound };
  const activeProfileObj = settings.profiles.find((p: any) => p.id === settings.selected) || original;
  const nextBootDiffers = activeProfileObj.id !== env.selected;
  const nextPort = activeProfileObj.port || String(activeProfileObj.url || '').match(/:(\d+)$/)?.[1];

  return (
    <div>
      <div className="qh-hero">
        <h1>环境设置</h1>
        <nav className="qh-jump" aria-label="快速定位环境设置">
          {([['connect','连接引擎'],['shared','共享模型'],['vram','显存与规格'],['mirrors','镜像测速'],
            ['wheels','加速组件'],['diag','启动自检']] as const).map(([key,title]) =>
              <button key={key} onClick={()=>go('engine',key)}>{title}</button>)}
        </nav>
      </div>

      <article id="qh-sec-connect">
        <div className="qh-row">
          <h3>ComfyUI 实例接入与切换</h3>
          {env.coreCopy && <span className="qh-pill warn">当前已选核心回滚副本</span>}
        </div>

        <div className="qh-split2" style={{ marginTop: 10 }}>
          <div className="qh-sub" style={{ margin: 0 }}>
            <div className="qh-row">
              <small>当前会话正在连接</small>
              <span className={'qh-pill ' + (env.connected ? 'ok' : 'warn')}>
                {env.connected ? '在线已连接' : '未连接'}
              </span>
            </div>
            <b style={{ display: 'block', fontSize: 14, marginTop: 4 }}>{env.url || '云端 / 未指定本地地址'}</b>
            <small style={{ display: 'block', marginTop: 4 }}>
              {env.externalOnly
                ? '仅连接外部端口模式（沿用原启动器管理进程）'
                : env.spawnedByStudio
                  ? '由弃淤画布启动并托管本地引擎'
                  : env.dir
                    ? '本地整合包模式（可从顶部一键启动）'
                    : '未绑定本机整合包目录'}
            </small>
          </div>

          <div className="qh-sub" style={{ margin: 0 }}>
            <div className="qh-row">
              <small>下次启动生效配置</small>
              <span className={'qh-pill ' + (nextBootDiffers ? 'warn' : 'blue')}>
                {nextBootDiffers ? '待重启切换' : '与当前一致'}
              </span>
            </div>
            <b style={{ display: 'block', fontSize: 14, marginTop: 4 }}>
              {activeProfileObj.name}{nextPort ? ' · 端口 ' + nextPort : ''}
            </b>
            <small style={{ display: 'block', marginTop: 4 }}>
              {activeProfileObj.url || '未配置地址'} · {activeProfileObj.external ? '仅连接端口' : '本机整合包'}
            </small>
          </div>
        </div>

        <div className="qh-row">
          {(
            [
              ['pack', '接入已有整合包'],
              ['connect', '仅连接外部端口 (如 Kano)'],
              ['library', '添加共享模型目录'],
            ] as const
          ).map(([id, t]) => (
            <button
              key={id}
              aria-pressed={mode === id}
              onClick={() => {
                select(id);
                setPath('');
              }}
            >
              {t}
            </button>
          ))}
        </div>

        <p>
          {mode === 'connect'
            ? '适合你已用 Kano 或秋叶启动器跑起 ComfyUI 的场景：填写对应端口测试连通即可，画布不会接管重启或改动其虚拟环境。'
            : mode === 'library'
              ? '选择已有其它整合包的 models 根目录（含 checkpoints / loras / vae 等子文件夹），无需复制几十 GB 权重即可共享。'
              : '自动扫描或浏览含 ComfyUI 的整合包根目录，自动识别内置 Python 解释器与插件路径。'}
        </p>

        {mode === 'pack' && (
          <>
            <div className="qh-row">
              <button
                disabled={!!busy}
                onClick={() =>
                  run('扫描本机常用整合包目录', async () => {
                    const r = await hub('settings', { action: 'discover' });
                    setFound(r.items);
                  })
                }
              >
                自动扫描本机整合包
              </button>
            </div>
            {found?.length === 0 && <p>常用磁盘位置未扫描到整合包，请点击下方「浏览」手动定位目录。</p>}
            {found?.map((v) => (
              <button className="qh-path" key={v.dir} onClick={() => setPath(v.dir)}>
                {v.dir}
              </button>
            ))}
          </>
        )}

        {mode !== 'connect' && (
          <div className="qh-row">
            <input
              placeholder={mode === 'library' ? '选择或粘贴共享 models 根目录路径' : '选择或粘贴整合包 / ComfyUI 目录路径'}
              value={dir}
              onChange={(e) => setPath(e.target.value)}
            />
            <button onClick={() => pick(setPath)}>
              <FolderOpen size={15} />
              浏览
            </button>
          </div>
        )}

        {mode !== 'library' && (
          <label>
            <span>{mode === 'connect' ? '外部已启动 ComfyUI 端口' : '下次由画布启动时使用的本地端口'}</span>
            <input
              type="number"
              style={{ maxWidth: 160 }}
              value={port}
              onChange={(e) => {
                setPort(e.target.value);
                show(null);
              }}
            />
          </label>
        )}

        <div className="qh-row">
          <button
            className={!preview ? 'primary' : ''}
            disabled={!!busy || (mode !== 'connect' && !dir.trim())}
            onClick={() =>
              run('识别与核验配置', async () => {
                const result = await hub('settings', {
                  action: mode === 'library' ? 'library-preview' : 'preview',
                  dir,
                  port,
                  external: mode === 'connect',
                });
                if (mode === 'connect') {
                  const resp = await fetch('/api/comfy/endpoints/test', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ url: result.url }),
                  });
                  const check = await resp.json();
                  if (!resp.ok || !check.ok)
                    throw Error(`端口 ${port} 未能连上运行中的 ComfyUI，请先在原启动器中启动后再测试`);
                }
                show(result);
              })
            }
          >
            {mode === 'connect' ? '测试端口连接' : mode === 'library' ? '识别模型子目录' : '识别整合包目录'}
          </button>
        </div>

        {preview && (
          <div className="qh-sub">
            <b>已通过识别：{preview.root || preview.url}</b>
            <p style={{ margin: '4px 0 10px' }}>
              {preview.folders
                ? `识别到模型子目录：${Object.keys(preview.folders).join(' · ')}`
                : preview.pythonExe
                  ? `Python 解释器：${preview.pythonExe}`
                  : '端口在线响应正常'}
            </p>
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => save(mode === 'library' ? 'library' : 'save')}
            >
              {mode === 'library' ? '确认添加共享模型映射' : '保存为下次启动实例'}
            </button>
          </div>
        )}

        <div style={{ marginTop: 16 }}>
          <h3 style={{ marginBottom: 6 }}>已保存的本地实例</h3>
          {[original, ...settings.profiles].map((v: any) => {
            const isDefault = (settings.selected || '') === v.id;
            return (
              <div key={v.id || 'default'} className="qh-line">
                <div>
                  <b>{v.name}</b>{' '}
                  {isDefault && <span className="qh-pill ok">下次启动默认</span>}{' '}
                  {env.selected === v.id && <span className="qh-pill blue">当前活动配置</span>}
                  <p>{v.url}</p>
                </div>
                <div className="qh-row" style={{ margin: 0 }}>
                  <button disabled={isDefault || !!busy} onClick={() => save('switch', { id: v.id })}>
                    {isDefault ? '已设默认' : '设为默认'}
                  </button>
                  {v.id && (
                    <button
                      className="danger"
                      title="删除此保存的本地实例记录（不删除磁盘文件）"
                      disabled={!!busy}
                      onClick={() => save('remove', { id: v.id })}
                    >
                      <Trash2 size={13} />
                      移除
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </article>

      <article id="qh-sec-shared">
        <div className="qh-row">
          <h3>共享模型目录（{settings.libraries.length}）</h3>
          <button
            onClick={() => {
              select('library');
              document.getElementById('qh-sec-connect')?.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            + 添加共享目录
          </button>
        </div>
        <p>
          通过生成 extra_model_paths.yaml 引用其他整合包的权重目录。移除映射仅解除关联，绝不删除原磁盘上的任何模型文件。
        </p>
        {!settings.libraries.length ? (
          <p>当前未配置额外共享模型目录，仅使用整合包自带的 models 文件夹。</p>
        ) : (
          settings.libraries.map((v: any) => {
            const isLoaded = (env.loadedSharedRoots || []).includes(v.root);
            return (
              <div key={v.root} className="qh-line">
                <div>
                  <b>{v.root}</b>
                  <p>已映射子目录：{Object.keys(v.folders || {}).join(' · ')}</p>
                </div>
                <div className="qh-row" style={{ margin: 0 }}>
                  {v.unavailable || v.missingFolders?.length ? (
                    <span className="qh-pill warn">{v.unavailable ? '目录不可用，请检查磁盘连接' : '缺少子目录 ' + v.missingFolders.join('、')}</span>
                  ) : env.externalOnly ? (
                    <span className="qh-pill warn">仅连接模式 · 请在原启动器配置共享</span>
                  ) : isLoaded ? (
                    <span className="qh-pill ok">当前引擎已加载生效</span>
                  ) : (
                    <span className="qh-pill blue">已保存 · 待下次由画布启动引擎加载</span>
                  )}
                  <button disabled={!!busy} onClick={() => save('unlink', { dir: v.root })}>
                    移除映射
                  </button>
                </div>
              </div>
            );
          })
        )}
      </article>

      <article id="qh-sec-vram">
        <div className="qh-row">
          <h3>显存分级建议与独立规格开关 · {a.gb ? `${a.gb.toFixed(1)} GB` : '按需检测'}</h3>
          <span className="qh-pill blue">CUDA {a.cuda || '自动'}</span>
        </div>
        <p>
          {a.plan}（历史采样整卡显存峰值：{a.peak ? `${(a.peak / 1024).toFixed(1)} GB` : '暂无记录'}）。以下两个开关已完全解耦，互不干扰：
        </p>

        <label className="qh-switch-card">
          <div>
            <b>
              画布轻量显示模式{' '}
              <span className={'qh-pill ' + (lowMemDisplay ? 'ok' : '')} style={{ marginLeft: 6 }}>
                {lowMemDisplay ? '已开启' : '已关闭'}
              </span>
            </b>
            <small style={{ display: 'block', marginTop: 4 }}>
              减少超大分镜画布的屏外节点预加载范围与连线动态光效。仅优化前端画布流畅度，<b>生成分辨率与时长保持原值不变</b>。
            </small>
          </div>
          <input
            type="checkbox"
            checked={lowMemDisplay}
            onChange={(e) => {
              const on = e.target.checked;
              localStorage.setItem('qiyu.lowMemory', on ? '1' : '0');
              setLowMemDisplay(on);
              window.dispatchEvent(new Event('desk-display'));
              say(
                on
                  ? '已开启「画布轻量显示模式」（仅优化画布渲染，新建节点的分辨率与秒数保持不变）。'
                  : '已关闭「画布轻量显示模式」。',
              );
            }}
          />
        </label>

        <label className="qh-switch-card">
          <div>
            <b>
              新建本地视频采用低显存保守规格{' '}
              <span className={'qh-pill ' + (lowSpecVideo ? 'warn' : '')} style={{ marginLeft: 6 }}>
                {lowSpecVideo
                  ? `已开启（默认 ${a.gb && a.gb <= 8 ? '384P / 3 秒' : '480P / 3 秒'}）`
                  : '已关闭（默认 544P / 5 秒）'}
              </span>
            </b>
            <small style={{ display: 'block', marginTop: 4 }}>
              开启后，新建本地视频节点默认起步为 {a.gb && a.gb <= 8 ? '384P / 3 秒' : '480P / 3 秒'}；关闭时保持标准 544P / 5 秒（绝不改动画布上已有的节点或自定义预设）。
            </small>
          </div>
          <input
            type="checkbox"
            checked={lowSpecVideo}
            onChange={(e) => {
              const on = e.target.checked;
              localStorage.setItem('qiyu.lowSpecVideo', on ? '1' : '0');
              setLowSpecVideo(on);
              window.dispatchEvent(new Event('desk-display'));
              say(
                on
                  ? `已开启保守起始规格：后续新建本地视频默认采用 ${a.gb && a.gb <= 8 ? '384P / 3 秒' : '480P / 3 秒'}。`
                  : '已恢复标准起始规格：后续新建本地视频默认采用 544P / 5 秒。',
              );
            }}
          />
        </label>

        <details>
          <summary>查看当前环境已检测到的加速包记录</summary>
          <p>{a.hint}（存在包记录仅代表已安装，实际运行取决于算力与二进制匹配）</p>
          {a.accel.map((v: any) => (
            <div className="qh-line" key={v.name}>
              <span>{v.name}</span>
              <small className={v.version ? 'ok' : ''}>{v.version || '未安装'}</small>
            </div>
          ))}
        </details>
      </article>

      <div className="qh-grid">
        <Networks {...{ busy, run, say }} />
        <Wheels {...{ env, busy, run, say, refresh }} />
      </div>

      <article id="qh-sec-diag">
        <div className="qh-row">
          <h3>启动环境自检与脱敏诊断</h3>
          <button
            disabled={!!busy}
            onClick={() =>
              run('重新检测本机运行环境', async () => {
                await fetch('/api/comfy/status');
                await refresh();
                say('已完成本机运行环境复检。');
              })
            }
          >
            <RefreshCw size={14} />
            重新检测
          </button>
          <button
            onClick={() =>
              run('复制脱敏诊断摘要', async () => {
                await navigator.clipboard.writeText(diagnostic);
                say('已复制脱敏诊断摘要（不含任何磁盘绝对路径、API 密钥或项目提示词）。');
              })
            }
          >
            <Copy size={14} />
            复制脱敏诊断
          </button>
          <button onClick={() => go('snapshots')}>管理环境快照 →</button>
        </div>

        {env.warning && <p className="warn">{env.warning}</p>}

        <div className="qh-box" style={{ marginTop: 10, marginBottom: 10 }}>
          {env.checks.map(([name, ok, desc]: any) => (
            <div className="qh-item" key={name} style={{ minHeight: 50, padding: '10px 16px' }}>
              <span className={'qh-icon ' + (ok ? 'ok' : 'warn')}>
                {ok ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
              </span>
              <div className="qh-txt">
                <b>{name}</b>
                <small>{ok && name === '本地引擎' ? '已识别 ComfyUI 核心目录' : desc}</small>
              </div>
              <span className={'qh-pill ' + (ok ? 'ok' : 'warn')}>{ok ? '正常' : '待留意'}</span>
            </div>
          ))}
        </div>

        <details>
          <summary>预览脱敏诊断文本（可安全发到群里求助排错）</summary>
          <pre className="qh-diag">{diagnostic}</pre>
        </details>
      </article>
    </div>
  );
}

function Snapshots({ env, run, refresh, say, busy }: HubProps) {
  const [cleaning, confirmCleanup] = useState(false);
  const [diff, setDiff] = useState<any>();
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'create'; full: boolean; core: boolean }
    | { type: 'restore'; id: string; label: string }
    | { type: 'core'; id: string }
    | null
  >(null);

  const executeCreate = (full: boolean, core: boolean) =>
    run(core ? '创建核心+插件+Python 完整备份' : full ? '创建插件+Python 目录备份' : '记录环境版本清单', async () => {
      setConfirmAction(null);
      await hub('snapshot', { full, core });
      await refresh();
      say(
        core
          ? '核心运行环境完整备份已完成并通过文件校验！可随时零覆盖回滚。'
          : full
            ? 'custom_nodes 插件与独立 Python 目录备份已完成并通过校验！'
            : '已记录当前核心、插件与 Python 依赖版本清单。',
      );
    });

  const executeSelectCore = (id: string) =>
    run('切换核心运行环境', async () => {
      setConfirmAction(null);
      await hub('select-core', { id, confirm: id });
      await refresh();
      say(
        id === 'original'
          ? '已切回原始 ComfyUI 环境（闲置核心运行副本可在下方一键清理释放空间）。'
          : '已激活独立核心回滚副本！下次从画布启动本地引擎时将运行该副本，原 ComfyUI 目录丝毫未改。',
      );
    });

  const executeRestore = (id: string) =>
    run('恢复插件与 Python 目录', async () => {
      setConfirmAction(null);
      const r = await hub('restore', { id, confirm: id });
      await refresh();
      setDiff(null);
      say(`已从备份恢复目录！恢复前的旧目录已安全保留在同级备份名下（${r.preserved.join('、')}），模型与输出文件未受影响。`);
    });

  const rawRt = env.runtimeStats || {};
  const rt = {
    totalBytes: rawRt.totalBytes ?? 0,
    inactiveBytes: rawRt.inactiveBytes ?? 0,
    totalCopies: rawRt.totalCopies ?? rawRt.count ?? 0,
    inactiveCopies: rawRt.inactiveCopies ?? rawRt.inactiveCount ?? 0,
  };
  const totalSnapBytes = (env.snapshots || []).reduce((acc: number, s: any) => acc + (s.sizeBytes || 0), 0);

  return (
    <div>
      <div className="qh-eyebrow">管理 · ComfyUI 环境快照与一键回滚</div>
      <div className="qh-hero">
        <h1>
          升级插件前先留档，<span className="accent-ok">出问题一键回退</span>
        </h1>
        <p className="qh-lead">
          此处专门保护 <b>ComfyUI 核心、custom_nodes 插件与独立 Python 环境</b>（不修改画布分镜；备份画布工程请用左上角项目菜单的「工程快照」）。
        </p>
      </div>

      {env.coreCopy && (
        <div className="qh-confirm" style={{ marginBottom: 14 }}>
          <div className="qh-row">
            <div>
              <b style={{ color: '#ffca77' }}>
                当前已启用独立核心回滚副本（{env.coreCopy.core?.slice(0, 10) || '本地备份版本'}）
              </b>
              <small style={{ display: 'block', marginTop: 3, color: '#e8dcc8' }}>
                状态：{env.coreCopy.valid ? '运行副本完整就绪（共享原模型目录，原版 ComfyUI 未被覆盖）' : '副本校验不完整，建议立即切回原环境'}
              </small>
            </div>
            <button
              className="primary"
              disabled={!!busy || !env.local}
              onClick={() => executeSelectCore('original')}
            >
              切回原始 ComfyUI 环境
            </button>
          </div>
        </div>
      )}

      <div className="qh-box">
        <div className="qh-item">
          <span className="qh-icon blue">
            <History size={18} />
          </span>
          <div className="qh-txt">
            <b>1. 记录版本清单（秒级 · 轻量 &lt; 1 MB）</b>
            <small>记录当前 ComfyUI Git 版本、全部插件版本与 pip 依赖列表，方便更新前后对比差异（不含目录文件恢复）。</small>
          </div>
          <button
            disabled={!!busy || !env.local || !!env.coreCopy}
            onClick={() => executeCreate(false, false)}
          >
            记录版本清单
          </button>
        </div>

        <div className="qh-item">
          <span className="qh-icon ok">
            <HardDrive size={18} />
          </span>
          <div className="qh-txt">
            <b>2. 备份插件与 Python 目录（支持一键目录恢复）</b>
            <small>需先停止本地引擎。完整复制 custom_nodes 与独立 Python 虚拟环境，升级插件翻车后可直接还原目录。</small>
          </div>
          <button
            className={!env.coreCopy ? 'primary' : ''}
            disabled={!!busy || !env.local || !!env.coreCopy}
            onClick={() => setConfirmAction({ type: 'create', full: true, core: false })}
          >
            备份插件与 Python 目录
          </button>
        </div>

        <div className="qh-item">
          <span className="qh-icon warn">
            <Cpu size={18} />
          </span>
          <div className="qh-txt">
            <b>3. 备份核心运行环境（支持零覆盖独立副本回滚）</b>
            <small>额外备份 ComfyUI 核心代码（自动排除 models / input / output / user 大目录），回滚时在独立副本中启动。</small>
          </div>
          <button
            disabled={!!busy || !env.local || !!env.coreCopy}
            onClick={() => setConfirmAction({ type: 'create', full: true, core: true })}
          >
            备份核心运行环境
          </button>
        </div>
      </div>

      {confirmAction && (
        <div className="qh-confirm" style={{ marginBottom: 16 }}>
          <b style={{ display: 'block', marginBottom: 4, color: '#ffca77' }}>
            {confirmAction.type === 'create'
              ? confirmAction.core
                ? '确认创建「核心 + 插件 + Python」完整备份？'
                : '确认创建「插件 + Python」目录备份？'
              : confirmAction.type === 'restore'
                ? `确认恢复到「${confirmAction.label}」的备份目录？`
                : '确认激活此独立核心回滚副本？'}
          </b>
          <small style={{ display: 'block', marginBottom: 9, color: '#e5dac7' }}>
            {confirmAction.type === 'create'
              ? '请确保所有正在使用该整合包的 ComfyUI 进程均已停止，以免复制过程中文件被占用。模型、输入输出与用户目录不会被重复复制。'
              : confirmAction.type === 'restore'
                ? '请确保相关 ComfyUI 引擎均已停止。当前 custom_nodes 与 venv 不会被直接删除，而是安全重命名保留在原目录旁边。'
                : '将从备份生成独立运行副本并在下次从画布启动引擎时生效，原始 ComfyUI 目录保持不变。'}
          </small>
          <div className="qh-row">
            <button
              className="primary"
              disabled={!!busy}
              onClick={() => {
                if (confirmAction.type === 'create') void executeCreate(confirmAction.full, confirmAction.core);
                else if (confirmAction.type === 'restore') void executeRestore(confirmAction.id);
                else void executeSelectCore(confirmAction.id);
              }}
            >
              确认执行
            </button>
            <button onClick={() => setConfirmAction(null)}>取消</button>
          </div>
        </div>
      )}

      {(totalSnapBytes > 0 || rt.totalCopies > 0) && (
        <article style={{ padding: '12px 16px' }}>
          <div className="qh-row" style={{ margin: 0 }}>
            <small>
              空间统计：快照归档占用 <b>{bytes(totalSnapBytes)}</b> · 已展开核心运行副本 {rt.totalCopies} 个（占用{' '}
              <b>{bytes(rt.totalBytes)}</b>）
            </small>
            {rt.inactiveCopies > 0 && (
              <button disabled={!!busy} onClick={() => confirmCleanup(true)}>
                <Trash2 size={13} />清理闲置运行副本（释放 {bytes(rt.inactiveBytes)}）
              </button>
            )}
            {cleaning && rt.inactiveCopies > 0 && (
              <div className="qh-confirm">
                <p>将移除 {rt.inactiveCopies} 个闲置运行副本（{bytes(rt.inactiveBytes)}）。副本内额外改动不会保留。原环境、当前副本和快照归档保留。请先停止引擎。</p>
                <button disabled={!!busy} onClick={()=>confirmCleanup(false)}>取消</button>
                <button className="danger" disabled={!!busy || env.connected} onClick={()=>
                  run('清理闲置核心运行副本',async()=>{
                    const res=await hub('cleanup-cores',{confirm:'inactive'});
                    confirmCleanup(false);
                    await refresh();
                    say(`已清理 ${res.removed} 个未在使用的核心运行副本，释放空间 ${bytes(res.freedBytes)}（快照备份本身仍完好保留）。`);
                  })}>确认清理副本</button>
              </div>
            )}
          </div>
        </article>
      )}

      <article>
        <h3>已保存的环境快照（{env.snapshots.length}）</h3>
        {!env.snapshots.length && <p>当前整合包尚未创建任何环境快照。建议在安装大型插件前先记录一次。</p>}
        {env.snapshots.map((s: any) => (
          <div className="qh-sub" key={s.id}>
            <div className="qh-row">
              <div>
                <b>
                  {s.label} {s.core ? `· ${s.core.slice(0, 8)}` : ''}
                </b>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  <span className={'qh-pill ' + (s.withCore ? 'warn' : s.full ? 'ok' : 'blue')}>
                    {s.withCore ? '核心+插件+Python 完整备份' : s.full ? '插件+Python 目录备份' : '仅版本清单'}
                  </span>
                  {s.sizeBytes > 0 && <span className="qh-pill">{bytes(s.sizeBytes)}</span>}
                  <small style={{ alignSelf: 'center' }}>{new Date(s.created).toLocaleString()}</small>
                </div>
              </div>

              <div className="qh-row" style={{ margin: 0 }}>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    run('对比当前环境差异', async () =>
                      setDiff({ id: s.id, ...(await hub('diff', { id: s.id })) }),
                    )
                  }
                >
                  与当前对比
                </button>
                {s.full && (
                  <button
                    className="danger"
                    disabled={!!busy || !env.local || !!env.coreCopy}
                    onClick={() => setConfirmAction({ type: 'restore', id: s.id, label: s.label })}
                  >
                    恢复目录
                  </button>
                )}
                {s.withCore && (
                  <button
                    disabled={!!busy || !env.local || !!env.coreCopy}
                    onClick={() => setConfirmAction({ type: 'core', id: s.id })}
                  >
                    回滚到此核心副本
                  </button>
                )}
              </div>
            </div>

            {diff?.id === s.id && (
              <div
                style={{
                  marginTop: 10,
                  paddingTop: 10,
                  borderTop: '1px solid rgba(255,255,255,0.07)',
                }}
              >
                {!diff.changes.length && !diff.filesModified ? (
                  <p style={{ margin: 0 }} className={diff.versionOnly ? '' : 'ok'}>
                    {diff.versionOnly
                      ? '记录的核心、插件与 pip 版本号与当前一致（注：此项为仅版本清单，不校验目录内单个文件内容修改）。'
                      : '核心/插件/pip 版本号与备份目录文件指纹均完全一致，未检测到任何改动。'}
                  </p>
                ) : (
                  <>
                    {diff.filesModified && (
                      <p className="warn" style={{ margin: '0 0 6px' }}>
                        检测到目录内文件内容已发生改动（{diff.modifiedDirs?.join('、') || '文件指纹已变化'}），即使版本号未变，也可点击右上角「恢复目录」完整还原。
                      </p>
                    )}
                    {diff.changes.map((c: any, i: number) => (
                      <div key={i} className="qh-line">
                        <span>{c.name}</span>
                        <small className="warn">
                          {c.from} → {c.to}
                        </small>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </article>
    </div>
  );
}

function Downloads({ downloads, poll, run, busy, lookup, say }: HubProps) {
  const comfy = useStudioStore((s) => s.comfy);
  const refreshComfy = useStudioStore((s) => s.refreshComfy);
  const [preferMirror, setPreferMirror] = useState(true);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [dir, setDir] = useState('checkpoints');
  const [hash, setHash] = useState('');
  const [editingId, setEditingId] = useState<string>('');
  const [editPatch, setEditPatch] = useState<{ url: string; filename: string; targetDir: string; sha256: string }>({
    url: '',
    filename: '',
    targetDir: 'checkpoints',
    sha256: '',
  });

  const statusMap: Record<string, [string, 'ok' | 'warn' | 'bad' | 'blue']> = {
    waiting: ['排队等待', 'blue'],
    running: ['正在下载', 'blue'],
    paused: ['已暂停（可续传）', 'warn'],
    pausing: ['正在暂停…', 'warn'],
    failed: ['未完成', 'bad'],
    done: ['校验通过 · 已入库', 'ok'],
  };

  const dirs = [
    'checkpoints',
    'diffusion_models',
    'text_encoders',
    'vae',
    'loras',
    'upscale_models',
    'controlnet',
    'clip',
    'unet',
    'clip_vision',
    'embeddings',
  ];

  return (
    <div>
      <div className="qh-eyebrow">工作台 · 可视化模型下载中心</div>
      <div className="qh-hero">
        <h1>
          公开模型搜索与 <span className="accent-blue">断点续传队列</span>
        </h1>
        <p className="qh-lead">
          目标磁盘可用空间 <b>{bytes(downloads.free)}</b>。关闭此窗口后后台仍继续下载，工作台重启后自动恢复历史队列与未完成进度；SHA-256 校验不符的文件会自动拦截不入库。
        </p>
      </div>

      {comfy.connected && comfy.mode !== 'cloud' && comfy.presetReadiness && Object.keys(comfy.presetReadiness).length > 0 && (() => {
        const entries = Object.values(comfy.presetReadiness);
        const missingPresets = entries.filter((e) => !e.ready);
        const allMissingItems = missingPresets.flatMap((e) => e.missing);
        const activeJobNames = new Set(
          (downloads.jobs || [])
            .filter((j: any) => ['running', 'waiting', 'pausing'].includes(j.status))
            .map((j: any) => String(j.filename || '').toLowerCase()),
        );
        return (
          <article>
            <details open={missingPresets.length > 0}>
              <summary style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
                <span>
                  官方内置生图引擎权重自检（{entries.length - missingPresets.length}/{entries.length} 已就绪）
                </span>
                <span className={'qh-pill ' + (missingPresets.length === 0 ? 'ok' : 'warn')} style={{ marginLeft: 8 }}>
                  {missingPresets.length === 0 ? '全部就绪' : `${missingPresets.length} 个引擎待补齐`}
                </span>
              </summary>
              <div style={{ marginTop: 10 }}>
                <div className="qh-row" style={{ marginBottom: 10 }}>
                  <small style={{ color: '#a1a1aa' }}>
                    自动检测 MOSS、MiniMax H3 Image、Qwen-Image、Z-Image、Anima 所需本地权重；下载完成后无需重启 ComfyUI 自动生效。
                  </small>
                  <div className="qh-row" style={{ margin: 0 }}>
                    <button
                      type="button"
                      onClick={() => setPreferMirror((v) => !v)}
                      title="切换下载线路：魔搭国内直连（推荐高速）或 Hugging Face 官方源"
                    >
                      线路：{preferMirror ? '魔搭国内极速' : 'HuggingFace 官方'}
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() =>
                        run('刷新引擎权重状态', async () => {
                          await refreshComfy();
                          await poll();
                          say('已刷新本地 ComfyUI 权重列表。');
                        })
                      }
                    >
                      <RefreshCw size={13} />
                      刷新检测
                    </button>
                    {allMissingItems.length > 0 && (
                      <button
                        type="button"
                        className="primary"
                        disabled={!!busy}
                        onClick={() =>
                          run('一键补齐全部缺失官方权重', async () => {
                            const res = await queueMissingModelDownloads(allMissingItems, { preferMirror });
                            await poll();
                            say(
                              `已加入 ${res.queued.length + res.alreadyQueued.length} 个官方权重到下载队列（${preferMirror ? '魔搭国内极速' : 'HuggingFace'}）。`,
                            );
                          })
                        }
                      >
                        <Download size={13} />
                        一键补齐全部缺失
                      </button>
                    )}
                  </div>
                </div>
                {entries.map((entry) => {
                  const isQueued = entry.missing.some((m) => activeJobNames.has(m.filename.toLowerCase()));
                  return (
                    <div className="qh-line" key={entry.presetId} style={{ flexWrap: 'nowrap', alignItems: 'center', gap: 12 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <b>{entry.label}</b>{' '}
                        <span className={'qh-pill ' + (entry.ready ? 'ok' : isQueued ? 'blue' : 'warn')}>
                          {entry.ready
                            ? '已就绪'
                            : isQueued
                              ? '下载队列中'
                              : `缺 ${entry.missing.length} 个权重${entry.totalMissingSizeLabel ? ` · ${entry.totalMissingSizeLabel}` : ''}`}
                        </span>
                        {!entry.ready && (
                          <p style={{ marginTop: 4, wordBreak: 'break-word' }}>
                            缺少：{entry.missing.map((m) => `${m.targetDir}/${m.filename}${m.sizeLabel ? ` (${m.sizeLabel})` : ''}`).join('；')}
                          </p>
                        )}
                      </div>
                      {!entry.ready && (
                        <button
                          type="button"
                          className={isQueued ? '' : 'primary'}
                          style={{ flexShrink: 0 }}
                          disabled={!!busy || isQueued}
                          onClick={() =>
                            run(`下载 ${entry.label} 缺失权重`, async () => {
                              const res = await queueMissingModelDownloads(entry.missing, { preferMirror });
                              await poll();
                              say(
                                `已将 ${entry.label} 的 ${res.queued.length + res.alreadyQueued.length} 个缺失权重加入下载队列。`,
                              );
                            })
                          }
                        >
                          <Download size={13} />
                          {isQueued ? '已在队列' : '一键补齐'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
          </article>
        );
      })()}

      <ModelSearch initial={lookup} {...{ busy, poll, run, say }} />

      <article>
        <details open={!downloads.jobs.length}>
          <summary style={{ fontSize: 14, fontWeight: 600 }}>手动添加 HTTPS 直链下载</summary>
          <div style={{ marginTop: 10 }}>
            <div className="qh-row">
              <input
                placeholder="粘贴 HTTPS 模型直链（自动提取文件名）"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  try {
                    const extracted = decodeURIComponent(new URL(e.target.value).pathname.split('/').pop() || '');
                    if (extracted) setName(extracted);
                  } catch {}
                }}
              />
            </div>
            <div className="qh-row">
              <input placeholder="保存文件名（如 model.safetensors）" value={name} onChange={(e) => setName(e.target.value)} />
              <select value={dir} style={{ maxWidth: 210 }} onChange={(e) => setDir(e.target.value)}>
                {dirs.map((k) => (
                  <option key={k} value={k}>
                    models/{k}
                  </option>
                ))}
              </select>
            </div>
            <div className="qh-row">
              <input
                placeholder="预期 SHA-256 校验值（64 位十六进制，选填）"
                value={hash}
                onChange={(e) => setHash(e.target.value.trim())}
              />
              <button
                className="primary"
                disabled={!name.trim() || !url.trim() || !!busy}
                onClick={() =>
                  run('添加下载任务', async () => {
                    await hub('download', { url: url.trim(), filename: name.trim(), targetDir: dir, sha256: hash });
                    await poll();
                    setUrl('');
                    setName('');
                    setHash('');
                    say('已加入模型下载队列。');
                  })
                }
              >
                加入下载队列
              </button>
            </div>
          </div>
        </details>
      </article>

      <article>
        <div className="qh-row">
          <h3>下载队列与历史记录（{downloads.jobs.length}）</h3>
        </div>
        {!downloads.jobs.length && <p>当前暂无模型下载任务。可从上方站内搜索或添加直链下载。</p>}
        {downloads.jobs.map((j: any) => {
          const action = j.status === 'done' ? 'show' : ['paused', 'failed'].includes(j.status) ? 'resume' : 'pause';
          const [badgeLabel, badgeTone] =
            j.status === 'failed' && j.errorKind === 'hash_mismatch'
              ? ['SHA-256 校验失败', 'bad']
              : j.status === 'failed' && j.errorKind === 'format'
                ? ['文件格式异常', 'bad']
                : statusMap[j.status] || [j.status, 'warn'];
          const rawPct = j.total > 0 ? Math.min(100, Math.round((j.loaded / j.total) * 100)) : j.status === 'done' ? 100 : 0;
          const pct = j.status === 'failed' && ['hash_mismatch', 'format'].includes(j.errorKind) ? 0 : rawPct;
          const isEditing = editingId === j.id;

          return (
            <div className="qh-sub" key={j.id}>
              <div className="qh-row">
                <b>{j.filename}</b>
                <span className={'qh-pill ' + badgeTone}>{badgeLabel}</span>
                <div className="qh-row" style={{ margin: 0 }}>
                  {['failed', 'paused'].includes(j.status) && (
                    <button
                      disabled={!!busy}
                      onClick={() => {
                        if (isEditing) {
                          setEditingId('');
                        } else {
                          setEditingId(j.id);
                          setEditPatch({
                            url: j.url || '',
                            filename: j.filename || '',
                            targetDir: j.targetDir || 'checkpoints',
                            sha256: j.sha256 || '',
                          });
                        }
                      }}
                    >
                      <Pencil size={13} />
                      {isEditing ? '收起修改' : '修改链接 / 校验值'}
                    </button>
                  )}
                  <button
                    className={action === 'resume' ? 'primary' : ''}
                    disabled={!!busy || j.status === 'pausing'}
                    onClick={() =>
                      run('更新下载任务', async () => {
                        await hub('manage', { id: j.id, action });
                        await poll();
                      })
                    }
                  >
                    {action === 'show' ? '定位本地文件' : action === 'pause' ? '暂停' : '继续下载'}
                  </button>
                  {['done', 'failed', 'paused'].includes(j.status) && (
                    <button
                      className="plain"
                      title="从下载记录中移除此条目（已入库的模型文件不会被删除）"
                      disabled={!!busy}
                      onClick={() =>
                        run('移除下载记录', async () => {
                          await hub('manage', { id: j.id, action: 'remove' });
                          await poll();
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              <p style={{ margin: '5px 0 4px' }}>
                来源 {j.host} · 目标 <b>models/{j.targetDir}</b> · 进度 {j.loaded ? bytes(j.loaded) : '0 B'} /{' '}
                {j.total ? bytes(j.total) : '未知大小'}
                {j.status === 'running' && j.speed > 0 && (j.total <= 0 || j.loaded < j.total)
                  ? ` · 速度 ${j.speed >= 1048576 ? bytes(j.speed) : Math.ceil(j.speed / 1024) + ' KB'}/s`
                  : ''}
              </p>

              {j.message && (
                <small
                  className={j.status === 'failed' ? 'bad' : j.status === 'done' ? 'ok' : 'warn'}
                  style={{ display: 'block', marginBottom: 4 }}
                >
                  {j.message}
                </small>
              )}

              <div
                className={
                  'qh-bar ' +
                  (j.status === 'failed'
                    ? 'is-failed'
                    : j.status === 'done'
                      ? 'is-done'
                      : j.status === 'paused'
                        ? 'is-paused'
                        : '')
                }
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span style={{ width: `${pct}%` }} />
              </div>

              {isEditing && (
                <div className="qh-confirm" style={{ marginTop: 10 }}>
                  <small style={{ display: 'block', marginBottom: 6, color: '#e6dbc7' }}>
                    可修正下载直链、目标目录或正确的 64 位 SHA-256 校验值（留空表示不强制校验 SHA-256），保存后立即重新校验/续传：
                  </small>
                  <div className="qh-row">
                    <input
                      aria-label="修改下载直链"
                      placeholder="HTTPS 下载直链"
                      value={editPatch.url}
                      onChange={(e) => setEditPatch({ ...editPatch, url: e.target.value })}
                    />
                  </div>
                  <div className="qh-row">
                    <input
                      aria-label="修改文件名"
                      placeholder="保存文件名"
                      value={editPatch.filename}
                      onChange={(e) => setEditPatch({ ...editPatch, filename: e.target.value })}
                    />
                    <select
                      aria-label="修改保存目录"
                      value={editPatch.targetDir}
                      style={{ maxWidth: 200 }}
                      onChange={(e) => setEditPatch({ ...editPatch, targetDir: e.target.value })}
                    >
                      {dirs.map((k) => (
                        <option key={k} value={k}>
                          models/{k}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="qh-row">
                    <input
                      aria-label="修改 SHA-256 校验值"
                      placeholder="预期 SHA-256 校验值（留空则跳过哈希比对）"
                      value={editPatch.sha256}
                      onChange={(e) => setEditPatch({ ...editPatch, sha256: e.target.value.trim() })}
                    />
                    <button
                      className="primary"
                      disabled={!!busy || !editPatch.url.trim() || !editPatch.filename.trim()}
                      onClick={() =>
                        run('更新参数并重试下载', async () => {
                          await hub('manage', {
                            id: j.id,
                            action: 'update',
                            patch: {
                              url: editPatch.url.trim(),
                              filename: editPatch.filename.trim(),
                              targetDir: editPatch.targetDir,
                              sha256: editPatch.sha256.trim(),
                            },
                          });
                          setEditingId('');
                          await poll();
                          say('已更新下载参数并重新加入队列。');
                        })
                      }
                    >
                      保存并重新下载
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </article>
    </div>
  );
}
