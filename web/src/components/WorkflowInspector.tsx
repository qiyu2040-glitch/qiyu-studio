import { RecipeExport, RecipeImportCard, PackImportCard } from './WorkbenchExtras';
import React, { useRef, useState, useEffect } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  RefreshCw,
  UploadCloud,
  Plus,
  ArrowRight,
  FileJson,
  AlertCircle,
  Boxes,
  Layers,
  Cpu,
  Share2,
  Download,
  Search,
  ExternalLink,
} from 'lucide-react';
import type { HubProps } from './WorkflowHub';
import { hub, pngGraph, saveFile, type HubItem } from '../services/workflowHub';
import { api } from '../services/api';
import { useStudioStore, findOpenCanvasSpot } from '../store/studioStore';

const labels: Record<string, string> = {
  steps: '采样步数',
  seed: '种子',
  noise_seed: '噪声种子',
  cfg: '引导强度 (CFG)',
  width: '画面宽度',
  height: '画面高度',
  denoise: '降噪强度',
  scheduler: '调度器',
  sampler_name: '采样器',
  batch_size: '批量大小',
  length: '总帧数',
  frame_rate: '帧率',
  fps: '帧率',
  strength_model: '模型强度',
  strength_clip: '文本强度',
};

const identity = (f: any) => JSON.stringify([f.id, f.type, f.key]);
const title = (name?: string) => name?.replace(/\.(png|json|qiyu)$/i, '').slice(0, 48) || '我的工作流';
const validName = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);

const states: Record<string, [string, 'ok' | 'warn' | 'bad']> = {
  hash_mismatch: ['SHA-256 校验不符', 'bad'],
  ambiguous: ['同名模型冲突', 'warn'],
  ready: ['本机已就绪', 'ok'],
  missing: ['本机未找到', 'warn'],
  on_disk: ['磁盘已找到，待引擎识别', 'warn'],
  unverified: ['离线待核实', 'warn'],
};

async function loadFile(file: File) {
  if (file.size > 48 * 1024 ** 2 && !/\.png$/i.test(file.name)) {
    throw Error('工作流文件超过 48 MB，请确认是否为标准 JSON / .qiyu 文件');
  }
  const rawText = /\.png$/i.test(file.name) ? await pngGraph(file) : await file.text();
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw Error('文件内容不是有效的 JSON 格式，请检查工作流文件是否损坏');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) {
    throw Error('工作流内容为空，未检测到任何 ComfyUI 节点定义');
  }
  return parsed;
}

function assertShareable(input: unknown) {
  const stack: unknown[] = [input];
  while (stack.length) {
    const v = stack.pop();
    if (
      typeof v === 'string' &&
      /(?:sk-|ghp_|github_pat_)[\w-]{9}|bearer\s+|https?:\/\/|[a-z]:[\\/]|^([/\\]|~\/)/i.test(v)
    )
      throw Error('模板内包含网址、API 密钥或本机磁盘绝对路径，请先清理后再分享，或改用「导出环境清单」');
    if (v && typeof v === 'object')
      for (const [key, value] of Object.entries(v)) {
        if (/api.?key|access.?token|auth.?token|secret|password|authorization/i.test(key) && value)
          throw Error('模板内包含私密鉴权字段，请先移除后再分享');
        stack.push(key, value);
      }
  }
}

function getPrompt(data: any) {
  const p = data?.analysis?.mappings?.prompt;
  return p ? data.graph[p.nodeId]?.inputs?.[p.field] || '' : '';
}

function Graph({ data }: { data: any }) {
  const [filter, set] = useState('');
  const graph = data.graph || {};
  const nodes: any[] = data.nodes || [];
  const report = data.report;
  const issues = new Set(report.missingNodes || []);
  const matches = nodes.filter((n) =>
    (n.id + ' ' + (n.title || n.classType || n.class_type)).toLowerCase().includes(filter.toLowerCase()),
  );
  const [limit, more] = useState(36);
  const shown = matches.slice(0, limit);
  return (
    <details className="qh-graph">
      <summary>查看技术详情 · 节点连线结构预览（共 {nodes.length} 个节点）</summary>
      {nodes.length > 8 && (
        <div className="qh-row" style={{ marginTop: 8 }}>
          <input value={filter} onChange={(e) => set(e.target.value)} placeholder="按节点名称、类型或编号筛选…" />
        </div>
      )}
      <div className="qh-network">
        {shown.map((n) => {
          const type = n.classType || n.class_type;
          const links = Object.values(graph[n.id]?.inputs || {})
            .filter((v: any) => Array.isArray(v) && graph[v[0]])
            .map((v: any) => '#' + v[0]);
          const missing = issues.has(type);
          const unknown = report.uncheckedNodes?.includes(type);
          return (
            <div key={n.id} className="qh-edge" title={type}>
              <span>{links.length ? links.join(' · ') : '起始输入'}</span>
              <ArrowRight size={14} />
              <span className={missing ? 'bad' : unknown ? 'unknown' : ''}>
                #{n.id}　{n.title || type}
                {missing ? ' · 缺失节点' : unknown ? ' · 离线待核实' : ''}
              </span>
            </div>
          );
        })}
      </div>
      {shown.length < matches.length && (
        <div className="qh-row">
          <button onClick={() => more(limit + 50)}>展开更多节点</button>
        </div>
      )}
    </details>
  );
}

export function WorkflowInspector({
  item,
  find,
  run,
  busy,
  go,
  downloads,
  say,
  fail,
  poll,
  close,
  env,
  refresh,
}: HubProps & { item: HubItem }) {
  const input = useRef<HTMLInputElement>(null);
  const [src, setSource] = useState<HubItem>(item);
  const [data, show] = useState<any>();
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const [fields, setFields] = useState<any[]>([]);
  const [manifest, setManifest] = useState<any>();
  const [specialPack, setSpecialPack] = useState<{ kind: 'recipe' | 'pack'; raw: any; label?: string } | null>(null);
  const [repo, setRepo] = useState<Record<string, string>>({});
  // Only an install completed in this view may temporarily disable the action.
  // A fresh inspection always wins over a saved repair record.
  const [awaitingReload, setAwaitingReload] = useState<string[]>([]);
  const [inspectFilter, setInspectFilter] = useState('');
  const [confirmRepos, setConfirmRepos] = useState<string[] | null>(null);
  const [changed, mark] = useState(false);
  const [adv, advanced] = useState(false);
  const [mapping, setMapping] = useState<Record<string, any>>({});
  const workflows = useStudioStore((s) => s.customWorkflows);
  const comfyConnected = useStudioStore((s) => s.comfy.connected);

  const load = async (source: HubItem, deep = false, keep = false) => {
    let raw = source.raw;
    if (source.file) raw = await loadFile(source.file);
    if (source.url) {
      const url = new URL(source.url, location.href);
      if (url.origin !== location.origin || !/^\/(media|exports)\//.test(url.pathname))
        throw Error('请从本地工作台选择本机 PNG 原图文件');
      const res = await fetch(url);
      if (!res.ok) throw Error('无法读取该图片文件，请确认文件仍在本地媒体目录中');
      raw = await loadFile(new File([await res.blob()], 'source.png'));
    }

    if (raw && typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 0) {
      throw Error('工作流内容为空，未检测到任何 ComfyUI 节点定义');
    }

    if (raw?.format === 'qiyu-recipe') {
      show(null);
      setManifest(null);
      setSpecialPack({ kind: 'recipe', raw, label: source.label });
      setSource({ ...source, raw, file: undefined, url: undefined });
      return;
    }

    if (raw?.format === 'qiyu-studio-workflow-pack' && Array.isArray(raw.workflows)) {
      show(null);
      setManifest(null);
      setSpecialPack({ kind: 'pack', raw, label: source.label });
      setSource({ ...source, raw, file: undefined, url: undefined });
      return;
    }

    setSpecialPack(null);
    const template = raw?.format === 'qiyu-template' ? raw : undefined;
    if (
      template &&
      (typeof template.label !== 'string' || !template.graph || !['image', 'video'].includes(template.kind))
    )
      throw Error('简易节点模板 (.qiyu) 内容不完整，无法解析工作流图');

    const graph = template?.graph || raw;
    const current = {
      ...source,
      file: undefined,
      url: undefined,
      raw,
      embedded: source.embedded || template?.manifest?.models,
    };
    if (!keep) {
      show(null);
      setManifest(null);
      setRepo({});
      setConfirmRepos(null);
      mark(false);
      advanced(false);
    }
    setSource(current);

    if (raw?.format === 'qiyu-environment') {
      setManifest(await hub('manifest-check', { manifest: raw }));
      return;
    }

    if (!source.id && !graph) return;
    const d = await hub('analyze', { id: source.id, graph, embedded: current.embedded, deep });
    const existing = workflows.find((w) => w.id === source.id);
    if (existing?.mappings && d.analysis) d.analysis.mappings = existing.mappings;
    if (template?.mappings && d.analysis) {
      for (const [k, v] of Object.entries<any>(template.mappings)) {
        if (
          [
            'prompt',
            'negativePrompt',
            'firstFrame',
            'lastFrame',
            'refAudio',
            'steps',
            'seed',
            'height',
            'width',
            'length',
          ].includes(k) &&
          (!v ||
            (Object.prototype.hasOwnProperty.call(d.graph, v.nodeId) &&
              Object.prototype.hasOwnProperty.call(d.graph[v.nodeId].inputs, v.field) &&
              !Array.isArray(d.graph[v.nodeId].inputs[v.field])))
        )
          d.analysis.mappings[k] = v;
      }
    }
    const savedFields = d.settings || template?.fields;
    const list = d.fields.map((f: any) => {
      const prev = Array.isArray(savedFields) ? savedFields.find((p: any) => p?.id === identity(f)) : null;
      const safe =
        prev &&
        (f.options
          ? f.options.includes(prev.value)
          : Number.isFinite(prev.value) && prev.value >= f.range[0] && prev.value <= f.range[1]);
      return {
        ...f,
        value: safe ? prev.value : f.value,
        enabled: prev
          ? !!prev.enabled
          : ['steps', 'cfg', 'sampler_name', 'denoise', 'width', 'height'].includes(f.semantic),
      };
    });
    if (!keep || !data?.analysis || data?.conversionMissing?.length) {
      setName(title(template?.label || existing?.label || current.label));
      setKind(existing?.kind || (template?.kind === 'video' && 'video') || d.analysis?.kind || 'image');
      setFields(list);
      setPrompt(String(getPrompt(d)));
      setMapping(d.analysis?.mappings || {});
    }
    setAwaitingReload([]);
    show(d);
  };

  useEffect(() => {
    if (item.raw || item.file || item.id || item.url) {
      void run('分析工作流与依赖', () => load(item));
    }
  }, [item]);

  const inspect = (s: HubItem) => run('分析工作流与依赖', () => load(s));
  const review = (deep = true) =>
    run('联网复检依赖', async () => {
      await useStudioStore.getState().refreshComfy().catch(() => {});
      await load(src, deep, true);
      await poll();
      await refresh().catch(() => {});
    });

  const report = data?.report;
  const pending = Object.fromEntries((downloads.lastResults || []).map((v: any) => [v.repoUrl, v]));

  const waiting = (url: string) => awaitingReload.includes(url) && pending[url]?.status === 'pending_restart';
  const executeInstall = (urls: string[]) =>
    run('安装缺失插件', async () => {
      setConfirmRepos(null);
      const r = await api.installCustomWorkflowPlugins(urls);
      await poll();
      setAwaitingReload(prev => [
        ...prev.filter(url => !urls.includes(url)),
        ...r.results.filter(x => x.status === 'pending_restart').map(x => x.repoUrl),
      ]);
      const failed = r.results.filter((x) => x.status !== 'pending_restart');
      if (failed.length) {
        const first = failed[0] as any;
        const pkgInfo = first.failedPackages?.length ? `（失败包：${first.failedPackages.join('、')}）` : '';
        say(`有 ${failed.length} 个插件依赖未完成安装${pkgInfo}：${first.message}`);
      } else {
        say('插件与 Python 依赖已安装完毕！请在队列空闲后重启 ComfyUI，再点击「联网复检」。');
      }
    });

  const setValue = (id: string, patch: any) => {
    mark(true);
    setFields((prev) => prev.map((f) => (identity(f) === id ? { ...f, ...patch } : f)));
  };

  const outputGraph = () => {
    const graph = structuredClone(data.graph);
    const p = mapping.prompt;
    if (p && typeof graph[p.nodeId]?.inputs[p.field] === 'string') graph[p.nodeId].inputs[p.field] = prompt;
    for (const f of fields) if (f.enabled && graph[f.id]?.inputs) graph[f.id].inputs[f.key] = f.value;
    return graph;
  };

  const computeEffectiveSteps = (graph: any) => {
    const enabledStepsField = fields.find(
      (f) => f.enabled && f.semantic === 'steps' && Number.isFinite(Number(f.value)) && Number(f.value) >= 1,
    );
    if (enabledStepsField) return Math.round(Number(enabledStepsField.value));
    const mapped = mapping?.steps;
    if (mapped?.nodeId && mapped?.field) {
      const v = Number(graph?.[mapped.nodeId]?.inputs?.[mapped.field]);
      if (Number.isFinite(v) && v >= 1 && v <= 250) return Math.round(v);
    }
    for (const f of fields) {
      if (f.semantic === 'steps' && Number.isFinite(Number(f.value)) && Number(f.value) >= 1) {
        return Math.round(Number(f.value));
      }
    }
    return data?.analysis?.defaultSteps || 20;
  };

  const configure = () => fields.map((f) => ({ id: identity(f), enabled: f.enabled, value: f.value }));

  const create = async (spawn: boolean, forceNewCopy = false) => {
    const cleanName = name.trim();
    if (!cleanName) throw Error('请先填写工作流节点名称');
    if (data.offline || data.conversionMissing?.length)
      throw Error('当前引擎离线或缺失节点定义，请先连接完整的 ComfyUI 并点击「联网复检」后再生成节点');
    for (const f of fields)
      if (
        f.enabled &&
        f.range &&
        (!Number.isFinite(f.value) ||
          f.value < f.range[0] ||
          f.value > f.range[1] ||
          (f.range[2] === 1 && !Number.isSafeInteger(f.value)))
      )
        throw Error(`参数「${labels[f.semantic] || f.key}」超出有效范围（${f.range[0]} – ${f.range[1]}）`);

    const s = useStudioStore.getState();
    const outGraph = outputGraph();
    const effectiveSteps = computeEffectiveSteps(outGraph);
    const existing = workflows.find((w) => w.id === src.id);
    const reuseUnchanged =
      spawn &&
      !forceNewCopy &&
      existing &&
      !changed &&
      existing.kind === kind &&
      existing.label === cleanName &&
      existing.defaultSteps === effectiveSteps;

    const updateExistingId =
      !forceNewCopy && existing && existing.label === cleanName ? existing.id : undefined;

    const wf = reuseUnchanged
      ? existing
      : (
          await api.saveCustomWorkflow({
            ...(updateExistingId ? { id: updateExistingId } : {}),
            kind,
            label: cleanName,
            tag: '自定义',
            desc: `简易工作流 · ${data.nodes.length} 节点 · ${effectiveSteps} 步`,
            defaultSteps: effectiveSteps,
            mappings: mapping,
            promptGraph: outGraph,
            simpleFields: configure(),
            embeddedModels: data.embedded,
            uiGraph: src.raw?.nodes ? src.raw : undefined,
            uiWidgetMap: data.widgetIndexMap,
          } as any)
        ).workflow;

    mark(false);
    setSource({ id: wf.id, label: wf.label, point: src.point });
    await s.refreshCustomWorkflows();

    if (!spawn) {
      say(`已保存工作流模板「${wf.label}」（默认 ${wf.defaultSteps} 步），可在自定义工作流列表或节点菜单随时调用。`);
      return;
    }

    const [rawX, rawY] = src.point || [(innerWidth / 2 - s.panX) / s.zoom, (innerHeight / 2 - s.panY) / s.zoom];
    const [spotX, spotY] = findOpenCanvasSpot(s.nodes, rawX - 155, rawY - 110);
    const node = s.addNode(kind, spotX, spotY, {
      title: wf.label,
      modelPreset: wf.presetId,
      prompt,
    });
    const values = Object.fromEntries(fields.filter((f) => f.enabled).map((f) => [identity(f), f.value]));
    if (node.advanced) {
      s.updateNode(node.id, {
        advanced: { ...node.advanced, steps: wf.defaultSteps, workflowValues: { [wf.presetId]: values } },
      });
    }
    s.focusNode(node.id);
    s.setSidebarTab(null);
    s.pushToast(`已在画布新建「${wf.label}」（${wf.defaultSteps} 步），未自动提交生成任务`, 'success');
    close();
  };

  const share = (asTemplate: boolean) =>
    run('导出分享文件', async () => {
      const m = await hub('manifest', { graph: data.graph, embedded: data.embedded });
      if (!asTemplate) {
        saveFile(m, `${validName(name)}-环境清单.qiyu`);
        say(`已导出「${validName(name)}-环境清单.qiyu」（仅含插件与模型依赖核对清单，不含工作流连线与提示词）。`);
        return;
      }
      const graph = outputGraph();
      for (const n of Object.values<any>(graph)) {
        delete n._meta;
        for (const [key, v] of Object.entries(n.inputs)) {
          if (
            typeof v === 'string' &&
            (/api.?key|token|secret|password|authorization/i.test(key) ||
              /sk-[\w-]{12}|bearer\s+|https?:\/\/|[a-z]:[\\/]|^([/\\]|~\/)/i.test(v))
          )
            throw Error('工作流参数中包含私密字段、网址或本机路径，请先清理后再分享，或改用「导出环境清单」');
        }
      }
      const templateData = {
        format: 'qiyu-template',
        version: 1,
        kind,
        label: name,
        fields: configure(),
        mappings: mapping,
        graph,
      };
      assertShareable(templateData);
      saveFile({ ...templateData, manifest: m }, `${validName(name)}-节点模板.qiyu`);
      say(`已导出「${validName(name)}-节点模板.qiyu」（包含工作流结构、简易参数映射与环境清单）。`);
    });

  const draft = () => {
    const raw = src.raw || data.graph;
    saveFile(raw, `${validName(name)}-原始草稿.json`);
    say('已导出原始 JSON 草稿，待引擎上线后可重新拖入体检。');
  };

  const reset = () => {
    show(null);
    setManifest(null);
    setSpecialPack(null);
    setSource({});
    setConfirmRepos(null);
    say('');
  };

  if (specialPack?.kind === 'recipe') {
    return (
      <RecipeImportCard
        raw={specialPack.raw}
        busy={busy}
        run={run}
        say={say}
        fail={fail}
        onReset={reset}
        close={close}
      />
    );
  }

  if (specialPack?.kind === 'pack') {
    return (
      <PackImportCard
        raw={specialPack.raw}
        label={specialPack.label}
        busy={busy}
        run={run}
        say={say}
        fail={fail}
        onReset={reset}
      />
    );
  }

  const allPendingRestart =
    report?.missingPlugins?.length > 0 &&
    report.missingPlugins.every((p: any) => {
      const url = repo[p.repoUrl] ?? p.repoUrl;
      return waiting(url);
    });

  return (
    <>
      <input
        type="file"
        hidden
        accept=".png,.json,.qiyu"
        ref={input}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) inspect({ file: f, label: f.name });
          e.target.value = '';
        }}
      />

      {!data && !manifest && (
        <div>
          <div className="qh-eyebrow">本地工作台 · 工作流检查</div>
          <div className="qh-hero">
            <h1>
              检查工作流的<span className="accent-blue">插件与模型</span>
            </h1>
            <p className="qh-lead">
              拖入文件或选择已保存的工作流。检查完成后，可修复缺件、调整参数或导出分享文件。
            </p>
          </div>

          <button className="qh-drop" disabled={!!busy} onClick={() => input.current?.click()}>
            <UploadCloud size={28} />
            <b>拖入工作流文件，或点击从本机选择</b>
            <span>ComfyUI 画布或 API JSON　·　PNG 原图　·　.qiyu 模板、清单、配方和分享包</span>
          </button>

          <article>
            <div className="qh-row">
              <h3>已保存的自定义工作流（{workflows.length}）</h3>
              <RecipeExport {...{ busy, run, say }} />
            </div>
            {workflows.length > 4 && <input aria-label="查找待检查的工作流" placeholder="搜索已保存的工作流"
              value={inspectFilter} onChange={e => setInspectFilter(e.target.value)} style={{width:'100%',marginBottom:12}}/>}
            {workflows.length > 0 ? (
              <div className="qh-box" style={{ marginBottom: 0 }}>
                {inspectFilter.trim() && !workflows.some(w=>w.label.toLowerCase().includes(inspectFilter.trim().toLowerCase())) &&
                  <p style={{padding:12}}>没有匹配的工作流　<button onClick={()=>setInspectFilter('')}>清空搜索</button></p>}
                {workflows.filter(w => workflows.length <= 4 || w.label.toLowerCase().includes(inspectFilter.trim().toLowerCase())).map((w) => (
                  <div key={w.id} className="qh-item">
                    <span className="qh-icon blue">
                      <Layers size={17} />
                    </span>
                    <div className="qh-txt">
                      <b>{w.label}</b>
                      <small>
                        {w.kind === 'video' ? '视频工作流' : '图片工作流'} · {w.nodeCount} 个节点 · 默认{' '}
                        {w.defaultSteps} 步
                      </small>
                    </div>
                    <button disabled={!!busy} onClick={() => inspect({ id: w.id, label: w.label })}>
                      检查与编辑 <ChevronRight size={14} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p>当前暂无自定义工作流。将 ComfyUI 导出的 JSON 或生成原图 PNG 拖入上方虚线框即可创建。</p>
            )}
          </article>
        </div>
      )}

      {manifest && (
        <div>
          <div className="qh-eyebrow">
            <button className="plain" onClick={reset}>
              ← 返回全部工作流
            </button>
            <span>/</span>
            <span>运行环境清单 (.qiyu) · 仅依赖对比</span>
          </div>
          <div className="qh-hero">
            <h1>
              {manifest.report.missingNodes.length === 0 &&
              manifest.models.every((m: any) => m.state === 'ready') ? (
                <>
                  本机运行环境 <span className="accent-ok">满足该清单要求</span>
                </>
              ) : (
                <>
                  环境对比完成，发现 <span className="accent-warn">部分依赖待补齐</span>
                </>
              )}
            </h1>
            <p className="qh-lead">
              此文件为「运行环境清单（-环境清单.qiyu）」，仅用于核对 ComfyUI 版本、插件与模型权重是否齐全，不包含工作流连线或画布项目，不会改动现有工作流。
            </p>
          </div>

          <div className="qh-box">
            <div className="qh-item">
              <span className={'qh-icon ' + (manifest.core || manifest.python ? 'warn' : 'ok')}>
                <Cpu size={18} />
              </span>
              <div className="qh-txt">
                <b>ComfyUI 核心与 Python 环境</b>
                <small>
                  核心版本：{manifest.core ? '与清单记录存在差异' : '一致或兼容'} · Python：
                  {manifest.python ? '版本存在差异' : '一致'}
                </small>
              </div>
              <span className={'qh-pill ' + (manifest.core || manifest.python ? 'warn' : 'ok')}>
                {manifest.core || manifest.python ? '版本有差异' : '匹配'}
              </span>
            </div>
            <div className="qh-item">
              <span className={'qh-icon ' + (manifest.report.missingNodes.length ? 'warn' : 'ok')}>
                <Boxes size={18} />
              </span>
              <div className="qh-txt">
                <b>自定义节点与插件版本</b>
                <small>
                  缺失节点：{manifest.report.missingNodes.join('、') || '无'} · 未核实：
                  {manifest.report.uncheckedNodes.length} 项 · 插件版本差异：{manifest.versions.join('、') || '无'}
                </small>
              </div>
              <span className={'qh-pill ' + (manifest.report.missingNodes.length ? 'warn' : 'ok')}>
                {manifest.report.missingNodes.length ? `缺 ${manifest.report.missingNodes.length} 项` : '节点齐全'}
              </span>
            </div>
            {manifest.models.map((m: any, i: number) => {
              const [stateLabel, tone] = states[m.state] || [m.state, 'warn'];
              return (
                <div key={i} className="qh-item">
                  <span className={'qh-icon ' + tone}>
                    <Layers size={18} />
                  </span>
                  <div className="qh-txt">
                    <b>{m.filename}</b>
                    <small>目录：models/{m.targetDir || 'checkpoints'}</small>
                  </div>
                  {m.state !== 'ready' && (
                    <button
                      onClick={() => find(String(m.filename || '').replace(/\.[^.]+$/, ''), m.targetDir || 'checkpoints')}
                    >
                      去搜索下载
                    </button>
                  )}
                  <span className={'qh-pill ' + tone}>{stateLabel}</span>
                </div>
              );
            })}
          </div>

          <div className="qh-row">
            <button className="primary" onClick={() => input.current?.click()}>
              继续导入节点模板或 JSON 工作流
            </button>
            <button onClick={() => go('models')}>打开模型下载中心</button>
            <button onClick={() => go('engine')}>查看环境设置</button>
            <button onClick={reset}>返回列表</button>
          </div>
        </div>
      )}

      {data && report && (
        <div>
          <div className="qh-row" style={{ marginBottom: 10 }}>
            <button className="plain" disabled={!!busy} onClick={reset}>
              ← 全部工作流
            </button>
            <span style={{ color: '#636773' }}>/</span>
            <b>{name}</b>
            <span className="qh-pill blue">{src.raw?.format === 'qiyu-template' ? '节点模板 .qiyu' : `${data.nodes.length} 个节点`}</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!data.offline && !data.conversionMissing?.length && (
                <>
                  <button
                    title="仅导出插件和模型依赖要求（-环境清单.qiyu），不含工作流连线与提示词"
                    disabled={!!busy}
                    onClick={() => share(false)}
                  >
                    <FileJson size={14} />
                    导出环境清单
                  </button>
                  <button
                    title="导出完整工作流与参数映射（-节点模板.qiyu），好友拖入即可直接生成画布节点"
                    disabled={!!busy}
                    onClick={() => share(true)}
                  >
                    <Share2 size={14} />
                    分享节点模板
                  </button>
                </>
              )}
              <button disabled={!!busy} onClick={() => review()}>
                <RefreshCw size={14} />
                联网复检
              </button>
            </div>
          </div>

          <div className="qh-hero">
            <h1>
              {!report.comfyConnected ? (
                <>
                  引擎当前未连接 · <span className="accent-warn">离线结构预览</span>
                </>
              ) : allPendingRestart ? (
                <>
                  插件已下载完成 · <span className="accent-warn">请重启引擎后复检</span>
                </>
              ) : report.missingPlugins.length > 0 ? (
                <>
                  还缺 <span className="accent-warn">{report.missingPlugins.length} 个插件</span>
                  {report.missingModels.length > 0 ? `、${report.missingModels.length} 个模型` : ''}
                </>
              ) : report.missingModels.length > 0 ? (
                <>
                  插件已齐全 · 待处理 <span className="accent-warn">{report.missingModels.length} 个模型权重</span>
                </>
              ) : report.verified ? (
                <>
                  全部依赖已就绪 · <span className="accent-ok">可直接添加到画布</span>
                </>
              ) : (
                <>
                  还有 <span className="accent-warn">{report.missingNodes.length || report.uncheckedNodes.length} 项节点</span> 待核实
                </>
              )}
            </h1>
            <p className="qh-lead">
              {!report.comfyConnected
                ? `已解析 ${data.nodes.length} 个节点，离线时不把未核实项误判为缺失。当前引擎状态：${comfyConnected ? '刚刚已连通，请点右上角「联网复检」' : '仍未启动，请先启动本地 ComfyUI 或切换连接端口后再点复检'}。`
                : allPendingRestart
                  ? '安装步骤已完成。请在队列空闲后重启 ComfyUI，再点「联网复检」确认节点加载成功。'
                  : report.verified
                    ? '所有节点定义与引用模型均已通过引擎核验。在右侧确认名称和步数后，即可一键生成画布卡片（不会自动开始跑图）。'
                    : '请按下方清单补齐缺失插件或选择本机候选模型替换；所有替换均另存为独立工作流副本，绝不修改原始 JSON。'}
            </p>
          </div>

          <div className="qh-box">
            <div className="qh-item">
              <span
                className={
                  'qh-icon ' +
                  (!report.comfyConnected
                    ? 'warn'
                    : report.missingNodes.length === 0 && report.uncheckedNodes.length === 0
                      ? 'ok'
                      : 'warn')
                }
              >
                <Boxes size={18} />
              </span>
              <div className="qh-txt">
                <b>自定义节点与插件</b>
                <small>
                  {!report.comfyConnected
                    ? `共 ${data.nodes.length} 个节点（${report.uncheckedNodes.length} 种节点需连接 ComfyUI 后核实）`
                    : allPendingRestart
                      ? `已安装 ${report.missingPlugins.length} 个插件到 custom_nodes，等待重启 ComfyUI 加载`
                      : report.missingPlugins.length > 0
                        ? `识别到需要安装：${report.missingPlugins.map((p: any) => p.repoName).join('、')}`
                        : report.unmappedNodes.length > 0
                          ? `未登记来源节点：${report.unmappedNodes.join('、')}`
                          : `${data.nodes.length} 个节点全部在当前引擎中就绪`}
                </small>
              </div>
              <span
                className={
                  'qh-pill ' +
                  (!report.comfyConnected
                    ? 'warn'
                    : report.missingNodes.length === 0 && report.uncheckedNodes.length === 0
                      ? 'ok'
                      : 'warn')
                }
              >
                {!report.comfyConnected
                  ? '待连接核实'
                  : allPendingRestart
                    ? '待重启复检'
                    : report.missingNodes.length === 0 && report.uncheckedNodes.length === 0
                      ? '全部就绪'
                      : `缺 ${report.missingPlugins.length || report.missingNodes.length} 项`}
              </span>
            </div>

            <div className="qh-item">
              <span
                className={
                  'qh-icon ' +
                  (report.missingModels.length > 0
                    ? 'warn'
                    : !report.comfyConnected && report.matches.length > 0
                      ? 'warn'
                      : 'ok')
                }
              >
                <Layers size={18} />
              </span>
              <div className="qh-txt">
                <b>模型权重文件（{report.matches.length} 项）</b>
                <small>
                  {report.missingModels.length === 0
                    ? !report.comfyConnected && report.matches.length > 0
                      ? '已在本机磁盘定位到权重文件，待连接 ComfyUI 后确认引擎识别列表'
                      : report.matches.length
                        ? '工作流引用的权重已在本机目录找到，无需重复下载'
                        : '该工作流未引用外部权重文件'
                    : `待匹配或下载 ${report.missingModels.length} 项${report.totalMissingModelSizeLabel ? `（约 ${report.totalMissingModelSizeLabel}）` : ''} · 磁盘可用 ${Number.isFinite(data.free) ? (data.free / 2 ** 30).toFixed(1) + ' GB' : '未知'}`}
                </small>
              </div>
              <span
                className={
                  'qh-pill ' +
                  (report.missingModels.length > 0
                    ? 'warn'
                    : !report.comfyConnected && report.matches.length > 0
                      ? 'warn'
                      : 'ok')
                }
              >
                {report.missingModels.length > 0
                  ? `缺 ${report.missingModels.length} 项`
                  : !report.comfyConnected && report.matches.length > 0
                    ? '磁盘已找到 · 待核实'
                    : '已匹配'}
              </span>
            </div>

            <div className="qh-item">
              <span className={'qh-icon ' + (report.comfyConnected ? 'ok' : 'warn')}>
                <Cpu size={18} />
              </span>
              <div className="qh-txt">
                <b>当前执行引擎</b>
                <small>
                  {report.comfyConnected
                    ? `${env?.url || '本地 ComfyUI 已连接'} · ${report.canInstallLocally ? '支持一键修复插件与模型归位' : '外部/云端模式（仅检查）'}`
                    : `当前未连接 ComfyUI${env?.local && !env?.externalOnly ? ' · 可直接从顶部启动本地整合包' : ' · 请先用原启动器启动引擎或检查端口'}`}
                </small>
              </div>
              {!report.comfyConnected ? (
                <div className="qh-row" style={{ margin: 0 }}>
                  {env?.local && !env?.externalOnly && (
                    <button
                      className="primary"
                      disabled={!!busy}
                      onClick={() =>
                        run('启动本地 ComfyUI', async () => {
                          await api.startComfy();
                          await useStudioStore.getState().refreshComfy();
                          await load(src, true, true);
                          await refresh();
                          say('本地 ComfyUI 已启动并自动完成复检！');
                        })
                      }
                    >
                      启动引擎并复检
                    </button>
                  )}
                  <button onClick={() => go('engine', 'connect')}>检查连接设置</button>
                </div>
              ) : (
                <span className="qh-pill ok">在线</span>
              )}
            </div>
          </div>

          <div className="qh-grid">
            <div>
              {(report.missingPlugins.length > 0 || report.unmappedNodes.length > 0) && (
                <article>
                  <div className="qh-row">
                    <h3>缺失插件修复（{report.missingPlugins.length}）</h3>
                    {report.canInstallLocally && report.missingPlugins.length > 1 && !allPendingRestart && (
                      <button
                        className="primary"
                        disabled={!!busy}
                        onClick={() =>
                          setConfirmRepos(
                            report.missingPlugins
                              .map((p: any) => repo[p.repoUrl] || p.repoUrl)
                              .filter((u: string) => !waiting(u)),
                          )
                        }
                      >
                        一键安装全部缺失插件
                      </button>
                    )}
                  </div>

                  {confirmRepos && confirmRepos.length > 0 && (
                    <div className="qh-confirm" style={{ marginBottom: 12 }}>
                      <b style={{ display: 'block', marginBottom: 4, color: '#ffca77' }}>
                        确认安装到当前整合包 custom_nodes？
                      </b>
                      <small style={{ display: 'block', marginBottom: 8, color: '#e5dac7' }}>
                        将从所选仓库拉取代码并使用该整合包 Python 安装 requirements.txt（安装前自动记录环境版本；如需完整目录回滚可先到「环境快照」备份目录）：
                        <br />
                        {confirmRepos.join(' , ')}
                      </small>
                      <div className="qh-row">
                        <button className="primary" disabled={!!busy} onClick={() => executeInstall(confirmRepos)}>
                          确认信任并开始安装
                        </button>
                        <button onClick={() => setConfirmRepos(null)}>取消</button>
                      </div>
                    </div>
                  )}

                  {report.missingPlugins.map((p: any) => {
                    const url = repo[p.repoUrl] ?? p.repoUrl;
                    const isPendingRestart = waiting(url);
                    const r = !isPendingRestart && pending[url]?.status === 'pending_restart' ? undefined : pending[url];
                    const isPipFailed = r && r.status !== 'pending_restart';
                    return (
                      <div className="qh-sub" key={p.repoUrl}>
                        <div className="qh-row">
                          <b>{p.repoName}</b>
                          <span className={'qh-pill ' + (isPendingRestart ? 'ok' : isPipFailed ? 'bad' : 'warn')}>
                            {isPendingRestart
                              ? '已安装 · 待重启引擎'
                              : isPipFailed
                                ? '依赖安装未完成'
                                : p.installedOnDisk
                                  ? '目录已存在 · 未加载'
                                  : '待安装'}
                          </span>
                        </div>
                        <p style={{ margin: '4px 0 6px' }}>提供节点：{p.nodes.join('、')}</p>
                        <details>
                          <summary>查看或更换插件 Git 仓库来源</summary>
                          <input
                            value={url}
                            aria-label="插件仓库地址"
                            onChange={(e) => setRepo({ ...repo, [p.repoUrl]: e.target.value })}
                          />
                        </details>
                        {isPipFailed && (
                          <div
                            style={{
                              margin: '8px 0',
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: 'rgba(253,164,175,0.1)',
                              border: '1px solid rgba(253,164,175,0.28)',
                            }}
                          >
                            <small className="bad" style={{ display: 'block', fontWeight: 550 }}>
                              {r.failedPackages?.length
                                ? `失败 Python 包：${r.failedPackages.join('、')}`
                                : r.message}
                            </small>
                            <small style={{ display: 'block', marginTop: 4, color: '#e2c5cb' }}>
                              {r.remediation ||
                                '建议先到「环境设置 → 国内镜像测速」切换 PyPI 镜像源（阿里云/清华源）后再点击重试依赖。'}
                            </small>
                          </div>
                        )}
                        <div className="qh-row">
                          <small className={isPendingRestart ? 'ok' : 'warn'}>
                            {isPendingRestart
                              ? '插件代码与依赖均已就绪，请重启 ComfyUI 后点击右上角「联网复检」'
                              : p.installedOnDisk && !r
                                ? '磁盘上有插件，但引擎尚未加载。重启后仍缺失，请检查启动日志或重试依赖。'
                                : '仅写入 custom_nodes，不会覆盖已有同名目录'}
                          </small>
                          {isPipFailed && (
                            <button onClick={() => go('engine', 'mirrors')}>切换 PyPI 镜像</button>
                          )}
                          {report.canInstallLocally && (
                            <button
                              className={!isPendingRestart ? 'primary' : ''}
                              disabled={!!busy || !url || isPendingRestart}
                              onClick={() => setConfirmRepos([url])}
                            >
                              {isPendingRestart
                                ? '已下载待重启'
                                : p.installedOnDisk || r
                                  ? '重试安装依赖'
                                  : '安装此插件'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {!!report.unmappedNodes.length && (
                    <p className="warn" style={{ marginTop: 10 }}>
                      暂未匹配到公开仓库的节点：{report.unmappedNodes.join('、')}。建议在原启动器或 ComfyUI-Manager 中搜索核对。
                    </p>
                  )}
                </article>
              )}

              <article>
                <div className="qh-row">
                  <h3>模型权重核对与替换（{report.matches.length}）</h3>
                  <button onClick={() => go('models')}>模型下载中心</button>
                </div>
                <p>
                  只检查当前工作流实际引用的模型文件；切换本机候选模型时会自动保存为新副本，绝不改动你的原始工作流文件。
                </p>

                {report.canInstallLocally &&
                  report.missingModels.filter((m: any) => m.url && !m.locations?.length).length > 1 && (
                    <div className="qh-row">
                      <button
                        className="primary"
                        disabled={!!busy}
                        onClick={() =>
                          run('批量加入模型下载队列', async () => {
                            const items = report.missingModels.filter((m: any) => m.url && !m.locations?.length);
                            const errors: string[] = [];
                            for (const m of items) {
                              try {
                                await hub('download', {
                                  url: m.url,
                                  filename: m.filename,
                                  targetDir: m.targetDir,
                                  sha256: m.sha256,
                                  sizeBytes: m.sizeSource === 'exact' ? m.sizeBytes : undefined,
                                });
                              } catch {
                                errors.push(m.filename);
                              }
                            }
                            await poll();
                            go('models');
                            say(
                              `已将 ${items.length - errors.length} 个缺失模型加入下载队列${errors.length ? `（跳过：${errors.join('、')}）` : ''}。`,
                            );
                          })
                        }
                      >
                        <Download size={14} />
                        一键下载全部已知直链模型
                      </button>
                    </div>
                  )}

                {report.matches.length === 0 && <p>此工作流未引用需要单独校验的外部权重文件。</p>}

                {report.matches.map((m: any, i: number) => {
                  const srcModel = report.missingModels.find(
                    (x: any) => x.rawRef === m.rawRef && x.targetDir === m.targetDir,
                  );
                  const [stateText, stateTone] = states[m.state] || [m.state, 'warn'];
                  const detailsMap = new Map<string, any>(
                    (m.candidateDetails || []).map((d: any) => [d.value, d]),
                  );
                  return (
                    <div className="qh-sub" key={i}>
                      <div className="qh-row">
                        <b>{m.rawRef}</b>
                        <span className={'qh-pill ' + stateTone}>{stateText}</span>
                      </div>
                      <p style={{ margin: '3px 0 6px' }}>
                        节点 #{m.id} · 目标目录 <b>models/{m.targetDir}</b>
                      </p>
                      {m.locations?.map((loc: string) => (
                        <small key={loc} style={{ display: 'block', color: '#8f95a3', marginBottom: 4 }}>
                          已定位：{loc}
                        </small>
                      ))}
                      {!!m.candidates?.length && (
                        <div style={{ marginTop: 8 }}>
                          <select
                            value=""
                            aria-label={'替换 ' + m.filename}
                            onChange={(e) => {
                              const choice = e.target.value;
                              if (!choice) return;
                              const graph = structuredClone(data.graph);
                              graph[m.id].inputs[m.field] = choice;
                              mark(true);
                              void run('替换本机候选模型并复检', () =>
                                load(
                                  { raw: graph, label: name, embedded: data.embedded, point: src.point },
                                  false,
                                  true,
                                ),
                              );
                            }}
                          >
                            <option value="">
                              选择本机候选权重替换（共 {m.candidates.length} 个可用候选）…
                            </option>
                            {m.candidates.map((v: string) => {
                              const det = detailsMap.get(v);
                              return (
                                <option key={v} value={v}>
                                  {v}
                                  {det?.reason ? `（${det.reason}）` : ''}
                                </option>
                              );
                            })}
                          </select>
                          <small style={{ display: 'block', marginTop: 5, color: '#9ea3b0' }}>
                            匹配依据：优先列出 models/{m.targetDir} 下同名子目录权重与同类别可用权重。提示：不同训练底模或量化版本可能影响画风与步数表现，替换仅作用于新建副本。
                          </small>
                        </div>
                      )}
                      {srcModel && (
                        <div className="qh-row" style={{ marginTop: 8 }}>
                          {srcModel.url && !m.locations?.length && report.canInstallLocally && (
                            <button
                              className="primary"
                              disabled={!!busy}
                              onClick={() =>
                                run('加入模型下载队列', async () => {
                                  await hub('download', {
                                    url: srcModel.url,
                                    filename: m.filename,
                                    targetDir: m.targetDir,
                                    sha256: m.sha256,
                                  });
                                  await poll();
                                  go('models');
                                  say(`已将「${m.filename}」加入模型下载队列（存入 models/${m.targetDir}）。`);
                                })
                              }
                            >
                              <Download size={14} />
                              下载 {srcModel.sizeLabel || '推荐权重'}
                            </button>
                          )}
                          <button onClick={() => find(m.filename.replace(/\.[^.]+$/, ''), m.targetDir)}>
                            <Search size={13} />
                            站内搜索模型
                          </button>
                          <a
                            className="text-sky-300 hover:underline inline-flex items-center gap-1 text-xs"
                            href={srcModel.modelScopeSearchUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            魔搭 <ExternalLink size={11} />
                          </a>
                          <a
                            className="text-sky-300 hover:underline inline-flex items-center gap-1 text-xs"
                            href={srcModel.huggingFaceSearchUrl}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            Hugging Face <ExternalLink size={11} />
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
              </article>
            </div>

            <article>
              <div className="qh-row">
                <h3>生成画布简易节点</h3>
                <span className="qh-pill blue">
                  {kind === 'video' ? '视频卡片' : '图片卡片'} · {computeEffectiveSteps(data.graph)} 步
                </span>
              </div>
              <label className="qh-stack">
                <span>画布卡片与模板名称</span>
                <input
                  value={name}
                  maxLength={48}
                  onChange={(e) => {
                    setName(e.target.value);
                    mark(true);
                  }}
                  placeholder="给这套工作流起一个直观的名字"
                />
              </label>

              {data.offline || data.conversionMissing?.length ? (
                <div className="qh-sub">
                  <p style={{ marginTop: 0 }}>
                    {data.offline
                      ? '当前 ComfyUI 处于离线状态。原画布格式工作流需要向在线引擎查询节点端口顺序，才能无损转换为画布简易节点。'
                      : '当前工作流包含尚未安装的自定义节点，请先安装左侧缺失插件并重启引擎复检。'}
                  </p>
                  <div className="qh-row">
                    <button onClick={draft}>另存原始 JSON 草稿</button>
                    <button className="primary" disabled={!!busy} onClick={() => review()}>
                      <RefreshCw size={14} />
                      启动引擎后点此复检
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <label>
                    <span>节点输出类型</span>
                    <select
                      value={kind}
                      style={{ maxWidth: 190 }}
                      onChange={(e) => {
                        setKind(e.target.value as 'image' | 'video');
                        mark(true);
                      }}
                    >
                      <option value="image">图片生成节点</option>
                      <option value="video">视频生成节点</option>
                    </select>
                  </label>

                  {mapping.prompt && (
                    <label className="qh-stack">
                      <span>正向提示词（可在画布卡片随时修改或连线注入）</span>
                      <textarea
                        rows={3}
                        placeholder="沿用工作流内置提示词"
                        value={prompt}
                        onChange={(e) => {
                          setPrompt(e.target.value);
                          mark(true);
                        }}
                      />
                    </label>
                  )}

                  <div className="qh-row" style={{ marginTop: 12 }}>
                    <b>常用可调参数</b>
                    <button onClick={() => advanced(!adv)}>
                      {adv ? '完成字段勾选' : '勾选更多暴露字段'}
                    </button>
                  </div>

                  {fields.map((f, i) =>
                    !adv && !f.enabled ? null : (
                      <label className="qh-field" key={i}>
                        {adv && (
                          <input
                            type="checkbox"
                            checked={f.enabled}
                            onChange={(e) => setValue(identity(f), { enabled: e.target.checked })}
                          />
                        )}
                        <span title={f.type}>
                          {labels[f.semantic] || f.semantic} <small>#{f.id}</small>
                        </span>
                        {f.range ? (
                          <input
                            type="number"
                            min={f.range[0]}
                            max={f.range[1]}
                            step={f.range[2]}
                            style={{ maxWidth: 150 }}
                            value={Number.isFinite(f.value) ? f.value : ''}
                            disabled={!f.enabled}
                            onChange={(e) => setValue(identity(f), { value: e.target.valueAsNumber })}
                          />
                        ) : (
                          <select
                            disabled={!f.enabled}
                            value={f.value}
                            style={{ maxWidth: 180 }}
                            onChange={(e) => setValue(identity(f), { value: e.target.value })}
                          >
                            {f.options.map((o: string) => (
                              <option key={o}>{o}</option>
                            ))}
                          </select>
                        )}
                      </label>
                    ),
                  )}
                  {!fields.length && <p>该工作流无可提取的采样数值字段，将按原始工作流固定参数运行。</p>}

                  <details>
                    <summary>
                      高级：调整输入端口映射（{mapping.firstFrame ? '已绑定参考图端口' : '提示词 / 参考图 / 步数 / 种子'}）
                    </summary>
                    {Object.entries({
                      prompt: '正向提示词',
                      negativePrompt: '负向提示词',
                      firstFrame: '首帧 / 主参考图',
                      lastFrame: '尾帧 / 第二参考图',
                      refAudio: '参考音频',
                      steps: '采样步数',
                      seed: '随机种子',
                      height: '画面高度',
                      width: '画面宽度',
                      length: '视频帧数',
                    }).map(([k, label], i) => (
                      <label key={k}>
                        <span>{label}</span>
                        <select
                          value={mapping[k] ? JSON.stringify([String(mapping[k].nodeId), mapping[k].field]) : ''}
                          onChange={(e) => {
                            const [nodeId, field] = e.target.value ? JSON.parse(e.target.value) : [];
                            setMapping({ ...mapping, [k]: nodeId ? { nodeId, field } : null });
                            mark(true);
                            if (k === 'prompt') setPrompt(nodeId ? String(data.graph[nodeId].inputs[field]) : '');
                          }}
                        >
                          <option value="">保持工作流原值</option>
                          {data.nodes.flatMap((n: any) =>
                            n.inputs
                              .filter((v: any) => v.valueType === (i < 5 ? 'string' : 'number'))
                              .map((v: any) => (
                                <option
                                  key={JSON.stringify([n.id, v.field])}
                                  value={JSON.stringify([n.id, v.field])}
                                >
                                  #{n.id} · {n.classType} · {v.field}
                                </option>
                              )),
                          )}
                        </select>
                      </label>
                    ))}
                  </details>

                  <div className="qh-row" style={{ marginTop: 14 }}>
                    <button
                      disabled={!!busy}
                      className="primary"
                      onClick={() => run('创建画布节点', () => create(true))}
                    >
                      <Plus size={15} />
                      添加到当前画布
                    </button>
                    <button disabled={!!busy} onClick={() => run('保存工作流模板', () => create(false))}>
                      仅保存为模板
                    </button>
                    {!report.comfyConnected && (
                      <button disabled={!!busy} onClick={draft}>
                        另存原始 JSON 草稿
                      </button>
                    )}
                  </div>
                  <p style={{ marginBottom: 0 }}>
                    添加到画布会自动避开已有节点，且不会自动开始跑图；模板默认步数与列表摘要同步保存。
                  </p>
                </>
              )}
            </article>
          </div>

          <Graph data={data} />
        </div>
      )}
    </>
  );
}
