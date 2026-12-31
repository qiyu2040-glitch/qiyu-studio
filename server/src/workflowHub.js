import { acceleratorManager, acceleratorLabels } from './studioAccelerators.js';
import { publicModelUrl, sourceSettings, measureSources, searchModels } from './publicSources.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { STUDIO_CONFIG as cfg } from './config.js';
import { changeSettings, readJson, saveJson } from './localProfiles.js';
import { activeRuntime, environment, snapshots } from './studioSnapshots.js';
import {
  inspectWorkflowDeps,
  modelRefs,
  modelRoots,
  downloadModelFile,
  partialDownloadPath,
  installComfyPlugins,
  resolveOfficialModelCatalogItem,
  getBuiltInImagePresetReadiness,
} from './workflowDepsService.js';
import { clearSchemaCache } from './localStudio.js';
import { convertUiWorkflowToApi, analyzeComfyApiWorkflow, isUiWorkflowGraph } from './customWorkflowStore.js';
import { fieldsOf } from './workflowControls.js';
import { getHardwareTelemetry } from './hardware.js';
import { showInExplorer } from './explorer.js';

const validRepo = (s) => /^https:\/\/(?:github\.com|gitee\.com|gitcode\.com)\/[\w.-]+\/[\w.-]+$/i.test(s);
function availableSpace() {
  const dir = [cfg.modelsRoot, cfg.comfyDir].find((x) => x && fs.existsSync(x));
  if (!dir || !fs.statfsSync) return null;
  try {
    const d = fs.statfsSync(dir);
    return d.bavail * d.bsize;
  } catch {
    return null;
  }
}
export function makeManifest(graph, embedded, report, env) {
  const nodes = [
    ...new Set(
      Object.values(graph)
        .map((n) => n?.class_type)
        .filter((s) => typeof s === 'string' && s.length < 150 && !/[\\/:?@]|sk-\w{9}/i.test(s)),
    ),
  ];
  const plugins = report.sources
    .filter((p) => validRepo(p.repoUrl) && !/(?:sk-|ghp_|github_pat_)[\w-]{8}/i.test(p.repoUrl))
    .map((p) => ({
      name: p.repoName,
      repo: p.repoUrl,
      nodes: p.nodes.filter((n) => nodes.includes(n)),
      rev: env.plugins[p.repoName] || '',
    }));
  const models = modelRefs(graph, embedded)
    .filter((r) => !/[?:@]|sk-\w{9}/i.test(r.filename))
    .map((r) => ({
      name: r.filename,
      directory: r.targetDir,
      sha256: r.sha256,
    }));
  return { format: 'qiyu-environment', version: 1, core: env.core, python: env.python, nodes, plugins, models };
}
// Inventory only: never execute a binary belonging to an imported pack during inspection.
export async function localTools(
  env,
  { platform = process.platform, search = process.env.PATH || '', windows = process.env.SystemRoot || '' } = {},
) {
  const win = platform === 'win32';
  const found = async (filename) => {
    try {
      return (await fs.promises.stat(filename)).isFile();
    } catch {
      return false;
    }
  };
  const roots = search
    .split(path.delimiter)
    .map((r) => r.replace(/^"|"$/g, ''))
    .filter((r) => path.isAbsolute(r) && !/^[/\\]{2}/.test(r));
  const git = (
    await Promise.all([...new Set(roots)].map((r) => found(path.join(r, win ? 'git.exe' : 'git'))))
  ).some(Boolean);
  const pip = env.packages.pip;
  const items = [
    ['Git', git, git ? '已在 PATH 中找到' : '未找到 Git，安装插件前请检查 PATH'],
    ['pip', !!pip, pip || '未确认当前 Python 的 pip，请检查独立环境'],
  ];
  if (win && windows) {
    const files = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];
    const present = await Promise.all(files.map((f) => found(path.join(windows, 'System32', f))));
    const missing = files.filter((_, i) => !present[i]);
    items.push([
      'VC++ 运行库',
      !missing.length,
      missing.length ? '系统目录未找到 ' + missing.join('、') : '已找到常用 DLL',
    ]);
  }
  return items;
}

export function advise(gpu, jobs, env) {
  const gb = (gpu?.vramTotalMB || 0) / 1024;
  const peak = Math.max(0, ...jobs.filter((j) => !j.spec?.apiProvider).map((j) => Number(j.peakMB) || 0));
  const tight = gb > 0 && (gb <= 8.5 || peak > gb * 1024 * 0.92);
  const plan = !gb
    ? '未读到显存，建议先用单任务和短片段测试'
    : tight
      ? '建议低显存模式，批量 1。超分优先用小分块和短分段，单任务结束释放模型。'
      : gb < 15
        ? '建议均衡模式，批量 1，超分保持自动分段。'
        : '建议保留自动分段。先测单任务显存峰值，再提高批量。';
  const torch = env.packages.torch || '';
  const cuda = torch.match(/\+cu(\d+)/)?.[1] || '';
  const accel = [
    'sageattention',
    'triton',
    'triton-windows',
    'xformers',
    'flash-attn',
    'onnxruntime-gpu',
    'insightface',
    'nunchaku',
  ].map((name) => ({ name, version: env.packages[name] || '' }));
  return {
    plan,
    tight,
    peak,
    gpu: gpu?.name || '',
    gb,
    driver: gpu?.driver || '',
    torch,
    cuda,
    accel,
    hint:
      !torch || !env.python
        ? '未识别完整环境，请先核对解释器。'
        : torch.includes('+cpu')
          ? '当前为 CPU 构建，跳过 CUDA 加速。'
          : cuda && +gpu?.computeCap >= 8
            ? '可优先核对 SageAttention 与当前 Python、Torch 和 CUDA 的轮子版本，保留原有 Torch。'
            : '未确认加速包兼容性，建议先沿用原环境。',
  };
}
export class ModelQueue {
  constructor(refresh, storeFile = '') {
    this.jobs = [];
    this.refresh = refresh;
    this.storeFile = storeFile;
    if (storeFile) {
      try {
        const saved = readJson(storeFile, []);
        if (Array.isArray(saved)) {
          const baseRoot =
            cfg.modelsRoot && fs.existsSync(cfg.modelsRoot)
              ? cfg.modelsRoot
              : cfg.comfyDir
                ? path.join(cfg.comfyDir, 'models')
                : '';
          this.jobs = saved
            .filter((j) => j && typeof j.id === 'string' && typeof j.url === 'string' && typeof j.filename === 'string')
            .map((j) => {
              const wasActive = ['running', 'waiting', 'pausing'].includes(j.status);
              let loaded = Number(j.loaded) || 0;
              if (j.status !== 'done') {
                loaded = 0;
                try {
                  const dir = j.targetDir || 'diffusion_models';
                  if (baseRoot && /^[-\w]{1,64}$/.test(dir) && path.basename(j.filename) === j.filename) {
                    const part = partialDownloadPath(path.join(baseRoot, dir, j.filename), j.url, j.sha256);
                    const stat = fs.lstatSync(part);
                    if (stat.isFile()) loaded = stat.size;
                  }
                } catch { /* A removed or inaccessible partial download starts at zero. */ }
              }
              return {
                ...j,
                loaded,
                speed: 0,
                status: wasActive ? 'paused' : j.status,
                message: wasActive || j.status === 'paused'
                  ? loaded ? '已找到本任务的断点，点击「继续」即可续传' : '任务已保留，未找到匹配的断点，将从头下载'
                  : j.message || '',
              };
            })
            .slice(0, 120);
        }
      } catch {}
    }
  }
  persist() {
    if (!this.storeFile) return;
    try {
      const clean = this.jobs.slice(0, 120).map(({ abort, speed, ...rest }) => rest);
      saveJson(this.storeFile, clean);
    } catch {}
  }
  rows() {
    return this.jobs.map(({ file, abort, ...row }) => ({ ...row, hasFile: Boolean(file && fs.existsSync(file)) }));
  }
  validateSpec({ url, filename, targetDir, sha256 }) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      throw Error('链接格式无效，请填写完整的 https:// 模型直链');
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      /^(?:localhost$|127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/i.test(parsed.hostname)
    )
      throw Error('请使用公开的 HTTPS 模型直链');
    if (
      !filename ||
      typeof filename !== 'string' ||
      /[<>:"/\\|?*\x00-\x1f]/.test(filename) ||
      !/\.(safetensors|gguf|ckpt|pt|pth|onnx|bin)$/i.test(filename) ||
      !/^[-\w]{1,64}$/.test(targetDir)
    )
      throw Error('文件名、权重格式或目标目录不正确');
    const cleanSha = String(sha256 || '').trim().toLowerCase();
    if (cleanSha && !/^[\da-f]{64}$/.test(cleanSha)) throw Error('SHA-256 应为 64 位十六进制字符（可留空跳过哈希核对）');
    return { parsed, cleanSha };
  }
  add({ url, filename, targetDir, sha256, sizeBytes }) {
    const { parsed, cleanSha } = this.validateSpec({ url, filename, targetDir, sha256 });
    const free = availableSpace();
    if (free !== null && Number(sizeBytes) > free) throw Error('目标磁盘可用空间不足');
    if (!cfg.modelsRoot && !cfg.comfyDir) throw Error('请先配置本地模型目录');
    const key = (targetDir + '/' + filename).toLowerCase();
    if (this.jobs.some((j) => j.key === key && !['failed', 'done'].includes(j.status)))
      throw Error('该文件已在队列中');
    const job = {
      id: randomUUID(),
      url,
      filename,
      targetDir,
      sha256: cleanSha,
      key,
      host: parsed.hostname,
      status: 'waiting',
      loaded: 0,
      total: +sizeBytes || 0,
      errorKind: '',
      message: '',
      createdAt: Date.now(),
    };
    this.jobs.unshift(job);
    this.persist();
    this.pump();
    return job.id;
  }
  async pump() {
    if (this.busy) return;
    const job = this.jobs
      .slice()
      .reverse()
      .find((j) => j.status === 'waiting');
    if (!job) return;
    this.busy = true;
    job.status = 'running';
    job.abort = new AbortController();
    job.speed = 0;
    let lastTime = performance.now(),
      lastBytes;
    const timer = setTimeout(() => job.abort.abort(), 30 * 60 * 1000);
    try {
      const r = await downloadModelFile({
        ...job,
        exclusive: true,
        signal: job.abort.signal,
        onProgress: (n, t) => {
          const now = performance.now();
          lastBytes ??= n;
          timer.refresh();
          if (now - lastTime >= 650) {
            job.speed = Math.max(0, Math.round(((n - lastBytes) * 1000) / (now - lastTime)));
            lastTime = now;
            lastBytes = n;
          }
          job.loaded = n;
          job.total = t || job.total;
        },
      });
      job.file = r.destPath;
      job.status = 'done';
      job.errorKind = '';
      job.total = job.loaded;
      job.message = job.sha256 ? 'SHA-256 校验通过，已安全入库' : '下载完成（未提供校验值）';
      this.persist();
      try {
        await this.refresh(r.destPath);
      } catch {
        job.message += ' · 请手动刷新模型';
        this.persist();
      }
    } catch (e) {
      job.status = job.status === 'pausing' ? 'paused' : 'failed';
      if (job.status === 'paused') {
        job.errorKind = '';
        job.message = '已暂停并保留本地断点，可随时继续';
      } else {
        const rawMsg = String(e?.message || '');
        const kind =
          e?.errorKind ||
          (/SHA-256|校验/.test(rawMsg)
            ? 'hash_mismatch'
            : /不是有效的 safetensors|模型数据长度不符|返回网页|文件为空/.test(rawMsg)
              ? 'format'
              : /同名文件已存在/.test(rawMsg)
                ? 'exists'
                : /HTTP \d{3}/.test(rawMsg)
                  ? 'http'
                  : /ENOSPC|磁盘|空间/i.test(rawMsg)
                    ? 'disk'
                    : 'network');
        job.errorKind = kind;
        if (kind === 'hash_mismatch' || kind === 'format') {
          job.loaded = 0;
        }
        job.message = /[\u4e00-\u9fff]/.test(rawMsg)
          ? rawMsg
          : /HTTP (\d{3})/.test(rawMsg)
            ? `远端服务器返回 ${rawMsg.match(/HTTP \d{3}/)[0]}，请核对下载链接或访问权限`
            : '网络连接中断或读取超时，已保留断点，可点击「继续」或修改链接重试';
      }
      this.persist();
    } finally {
      clearTimeout(timer);
      this.busy = false;
      this.pump();
    }
  }
  async command(id, action, patch = {}) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) throw Error('未找到下载记录');
    if (action === 'show' && job.file) return showInExplorer(job.file, true);
    if (action === 'remove') {
      if (job.status === 'running') {
        job.status = 'pausing';
        job.abort?.abort();
      }
      this.jobs = this.jobs.filter((j) => j.id !== id);
      this.persist();
      return;
    }
    if (action === 'update') {
      if (!['failed', 'paused'].includes(job.status)) throw Error('请先暂停任务后再修改参数');
      const nextUrl = patch.url !== undefined ? String(patch.url).trim() : job.url;
      const nextName = patch.filename !== undefined ? String(patch.filename).trim() : job.filename;
      const nextDir = patch.targetDir !== undefined ? String(patch.targetDir).trim() : job.targetDir;
      const nextSha = patch.sha256 !== undefined ? String(patch.sha256).trim().toLowerCase() : job.sha256 || '';
      const { parsed, cleanSha } = this.validateSpec({
        url: nextUrl,
        filename: nextName,
        targetDir: nextDir,
        sha256: nextSha,
      });
      const nextKey = (nextDir + '/' + nextName).toLowerCase();
      if (this.jobs.some((j) => j !== job && j.key === nextKey && !['failed', 'done'].includes(j.status))) {
        throw Error('已有相同目标文件的活动下载任务');
      }
      if (nextUrl !== job.url || cleanSha !== (job.sha256 || '') || nextKey !== job.key) {
        job.loaded = 0;
        job.total = 0;
        job.speed = 0;
      }
      job.url = nextUrl;
      job.host = parsed.hostname;
      job.filename = nextName;
      job.targetDir = nextDir;
      job.sha256 = cleanSha;
      job.key = nextKey;
      job.errorKind = '';
      job.message = '';
      job.status = 'waiting';
      this.persist();
      this.pump();
      return;
    }
    if (action === 'pause' && job.status === 'running') {
      job.status = 'pausing';
      job.abort.abort();
      this.persist();
    } else if (action === 'pause' && job.status === 'waiting') {
      job.status = 'paused';
      job.message = '已暂停等待';
      this.persist();
    } else if (action === 'resume' && ['paused', 'failed'].includes(job.status)) {
      if (this.jobs.some((j) => j !== job && j.key === job.key && !['failed', 'done'].includes(j.status)))
        throw Error('已有相同任务');
      job.status = 'waiting';
      job.errorKind = '';
      job.message = '';
      this.persist();
      this.pump();
    } else throw Error('任务状态已改变，请刷新');
  }
}
function localRequest(req) {
  const origin = req.headers.origin;
  return (
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '') &&
    (!origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) &&
    req.is('application/json')
  );
}
export function workflowHub(app, bridge, queue, workflows, data) {
  const backup = snapshots(data, cfg);
  const accelerators = acceleratorManager(cfg, data);
  const downloads = new ModelQueue(async (file) => {
    app.locals.downloads?.record(file);
    clearSchemaCache();
    if (bridge.mode === 'local' && bridge.connected) {
      await bridge.probe();
      bridge.broadcast?.({ type: 'comfy_status', status: bridge.getEndpointState() });
    }
  }, path.join(data, 'studio-model-downloads.json'));
  let progress = {},
    lastResults = [];
  const file = path.join(data, 'studio-plugin-repairs-' + (cfg.profileId || 'default') + '.json');
  try {
    lastResults = readJson(file, []);
  } catch {}
  // Installation history cannot prove that a plug-in still exists in the active runtime.
  const sessionInstalls = new Set();
  function visibleRepairs() {
    if (bridge.mode === 'cloud' || cfg.externalOnly || !cfg.comfyDir || activeRuntime(data, cfg)) return [];
    return (Array.isArray(lastResults) ? lastResults : []).filter(r => {
      if (!r?.repoUrl) return false;
      if (r.status !== 'pending_restart') return true;
      if (!sessionInstalls.has(r.repoUrl) || !r.repoName || path.basename(r.repoName) !== r.repoName) return false;
      try {
        const folder = path.join(cfg.comfyDir, 'custom_nodes', r.repoName);
        if (fs.lstatSync(folder).isDirectory() && fs.readdirSync(folder).some(n => n !== '.git')) return true;
      } catch {}
      sessionInstalls.delete(r.repoUrl);
      return false;
    });
  }
  function idle() {
    if (queue.jobs.some((j) => ['running', 'queued'].includes(j.status)) || bridge.engineBusy || bridge.starting)
      throw Error('请等队列空闲后再维护环境');
    if (bridge.mode === 'cloud' || cfg.externalOnly) throw Error('当前为外部服务，请在对应的启动器管理环境');
  }
  async function quiet(offline = false) {
    idle();
    if (offline && (bridge.connected || (bridge.activeChild?.pid && bridge.activeChild.exitCode === null)))
      throw Error('请先停止 ComfyUI 并刷新连接状态');
    if (bridge.connected) {
      if (!/^http:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?$/i.test(bridge.baseUrl)) throw Error('当前服务不在本机');
      const q = await bridge.engineQueue().catch(() => null);
      if (!q || q.running.length || q.pending.length) throw Error('无法确认原生队列空闲，请稍后复查');
    } else if (offline) {
      const url = cfg.comfyUrl || 'http://127.0.0.1:8189';
      if (!/^http:\/\/(?:127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(url)) throw Error('无法验证本地引擎端口');
      const stopped = await fetch(url.replace(/\/$/, '') + '/system_stats', {
        signal: AbortSignal.timeout(2500),
      }).then(
        () => false,
        (e) => e.cause?.code === 'ECONNREFUSED',
      );
      if (!stopped) throw Error('请先停止原生引擎，确认对应端口已关闭');
    }
  }
  async function maintenance(fn, offline = false) {
    if (bridge.maintenance) throw Error('已有环境维护操作进行中');
    bridge.maintenance = true;
    try {
      await quiet(offline);
      idle();
      return await fn();
    } finally {
      bridge.maintenance = false;
    }
  }
  async function install(urls) {
    if (
      !Array.isArray(urls) ||
      !urls.length ||
      urls.length > 64 ||
      !urls.every((x) => typeof x === 'string' && validRepo(x))
    )
      throw Error('请核对安装来源');
    if (activeRuntime(data, cfg)) throw Error('正在使用核心副本，请先切回原环境再安装插件');
    return maintenance(async () => {
      progress = { phase: 'snapshot' };
      try {
        await backup.take('安装插件前');
        const settings = sourceSettings(data);
        const result = await installComfyPlugins(
          [...new Set(urls)],
          undefined,
          (name, phase) => {
            progress = { name, phase };
          },
          settings,
        );
        for (const r of result.results) {
          if (r.status === 'pending_restart') sessionInstalls.add(r.repoUrl);
          else sessionInstalls.delete(r.repoUrl);
        }
        lastResults = [...result.results, ...lastResults.filter((r) => !urls.includes(r.repoUrl))].slice(0, 100);
        saveJson(file, lastResults);
        return result;
      } finally {
        progress = {};
      }
    });
  }
  app.locals.publicModelUrl = (url) => publicModelUrl(url, sourceSettings(data));
  app.locals.installWorkflowPlugins = install;
  app.locals.runtimeManifest = async (wf) =>
    makeManifest(
      wf.promptGraph,
      wf.embeddedModels,
      await inspectWorkflowDeps(wf, null, { quick: true }),
      await environment(cfg),
    );
  app.use('/api/custom-workflows/install-plugins', (req, res, next) =>
    localRequest(req) ? next() : res.status(403).json({ error: '请从本机画布操作' }),
  );
  app.post('/api/studio-tools/:action', async (req, res) => {
    if (!localRequest(req)) return res.status(403).json({ error: '仅支持本地画布访问' });
    const body = req.body || {},
      act = req.params.action;
    try {
      if (act === 'wheels') {
        if (activeRuntime(data, cfg) || bridge.mode === 'cloud' || cfg.externalOnly)
          throw Error('请先切回本地原环境');
        if (body.action === 'scan')
          return res.json(
            await accelerators.scan((await getHardwareTelemetry().catch(() => ({}))).gpu?.computeCap),
          );
        if (body.action === 'install' && body.id && body.confirm === body.id)
          return res.json(await maintenance(() => accelerators.install(body.id), true));
        if (body.action === 'disable') return res.json(await maintenance(() => accelerators.disable(body.name)));
        throw Error('请核对组件选项');
      }
      if (act === 'sources') return res.json(sourceSettings(data, body.selected));
      if (act === 'measure') return res.json({ results: await measureSources() });
      if (act === 'model-search') return res.json(await searchModels(body));
      if (act === 'overview') {
        const [env, hw] = await Promise.all([environment(cfg), getHardwareTelemetry().catch(() => ({}))]);
        const settings = changeSettings(cfg, 'list', {});
        const checks = [
          [
            'ComfyUI 服务',
            !!bridge.connected,
            bridge.mode === 'cloud' ? '云端实例' : bridge.connected ? '已连接' : '检查启动器及端口',
          ],
          [
            '本地引擎',
            !!cfg.comfyDir && fs.existsSync(path.join(cfg.comfyDir, 'main.py')),
            cfg.externalOnly ? '仅连接模式' : '检查 main.py 和整合包目录',
          ],
          [
            'Python',
            !!cfg.comfyDir && fs.existsSync(cfg.pythonExe),
            env.python || (cfg.comfyDir && fs.existsSync(cfg.pythonExe) ? '已找到，版本待核实' : '检查虚拟环境'),
          ],
          ...(!cfg.externalOnly ? await localTools(env) : []),
          [
            'PyTorch',
            !!env.packages.torch,
            env.packages.torch
              ? env.packages.torch
              : !cfg.comfyDir || !fs.existsSync(cfg.pythonExe)
                ? '尚未绑定 Python 解释器'
                : env.packagesChecked
                  ? '当前虚拟环境未安装 PyTorch'
                  : '未能读取 site-packages 目录',
          ],
          [
            '模型目录',
            !!cfg.modelsRoot && fs.existsSync(cfg.modelsRoot),
            cfg.modelsRoot && fs.existsSync(cfg.modelsRoot) ? '已识别' : '请绑定本机模型目录',
          ],
          ['显卡', !!hw.gpu?.detected, hw.gpu?.name || '未读到 NVIDIA 显卡信息'],
        ];
        const spawnedByStudio = Boolean(bridge.activeChild?.pid && bridge.activeChild.exitCode === null);
        const loadedShared = Array.isArray(bridge.loadedSharedRoots) ? bridge.loadedSharedRoots : [];
        return res.json({
          settings: {
            ...settings,
            libraries: (settings.libraries || []).map(lib => ({
              ...lib, unavailable: !fs.existsSync(lib.root),
              missingFolders: Object.values(lib.folders || {}).flat()
                .filter(folder => typeof folder === 'string' && !fs.existsSync(path.join(lib.root, folder))),
            })),
          },
          selected: cfg.profileId || '',
          warning: cfg.profileError,
          checks,
          connected: bridge.connected,
          externalOnly: !!cfg.externalOnly,
          spawnedByStudio,
          loadedSharedRoots: loadedShared,
          configuredPort: (() => {
            try {
              return Number(new URL(cfg.comfyUrl || 'http://127.0.0.1:8189').port) || 8189;
            } catch {
              return 8189;
            }
          })(),
          local: bridge.mode === 'local' && !cfg.externalOnly,
          dir: cfg.comfyDir,
          python: cfg.comfyDir ? cfg.pythonExe : '',
          url: bridge.mode === 'local' ? new URL(bridge.baseUrl).origin : '',
          snapshots: backup.list(),
          runtimeStats: backup.runtimeStats(),
          coreCopy: activeRuntime(data, cfg),
          overlays: accelerators.list(),
          acceleratorLabels,
          defaultBound: cfg.originalComfyBound,
          defaultUrl: (() => {
            try { return new URL(cfg.originalComfyUrl).origin; }
            catch { return 'http://127.0.0.1:8189'; }
          })(),
          advice: advise(hw.gpu, queue.jobs, env),
          free: availableSpace(),
          plugins: Object.keys(env.plugins).length,
          canRestorePython: !!env.python,
        });
      }
      if (act === 'settings') return res.json(changeSettings(cfg, body.action, body));
      if (act === 'select-core') {
        if (!body.id || body.id !== body.confirm) throw Error('请确认切换的快照');
        await maintenance(() => backup.activate(body.id, () => quiet(true)), true);
        return res.json({ ok: true });
      }
      if (act === 'snapshot' || act === 'restore') {
        if (activeRuntime(data, cfg)) throw Error('请先切回原环境再管理原目录');
      }
      if (act === 'snapshot')
        return res.json(
          await maintenance(
            async () => ({
              id: (
                await backup.take(
                  body.core ? '核心环境备份' : body.full ? '目录备份' : '手动记录',
                  body.full === true,
                  body.core === true,
                )
              ).id,
            }),
            body.full === true,
          ),
        );
      if (act === 'diff') {
        const changes = await backup.diff(body.id);
        return res.json({
          changes,
          versionOnly: Boolean(changes.versionOnly),
          filesModified: Boolean(changes.filesModified),
          modifiedDirs: changes.modifiedDirs || [],
        });
      }
      if (act === 'cleanup-cores') {
        if (body.confirm !== 'inactive') throw Error('请先确认清理闲置副本');
        return res.json(await maintenance(() => backup.cleanInactiveRuntimes(), true));
      }
      if (act === 'pack-preview') {
        return res.json(workflows.previewPack(body.pack));
      }
      if (act === 'pack-import') {
        if (body.overwrite === true && !body.revision) throw Error('覆盖前请重新预览工作流');
        const imported = workflows.importPack(body.pack, { overwrite: body.overwrite === true, revision: body.revision });
        return res.json({
          ok: true,
          count: imported.length,
          replacedCount: imported.filter((x) => x.replaced).length,
          renamedCount: imported.filter((x) => x.renamedFrom).length,
          imported,
        });
      }
      if (act === 'restore' && body.confirm === body.id)
        return res.json({ preserved: await maintenance(() => backup.restore(body.id, () => quiet(true)), true) });
      if (act === 'preset-readiness') {
        if (bridge.mode === 'local' && bridge.connected && body.refresh) {
          clearSchemaCache();
          await bridge.probe().catch(() => {});
        }
        return res.json({
          connected: Boolean(bridge.connected),
          mode: bridge.mode,
          local: bridge.mode === 'local' && !cfg.externalOnly,
          modelsRoot: cfg.modelsRoot || (cfg.comfyDir ? path.join(cfg.comfyDir, 'models') : ''),
          free: availableSpace(),
          presets:
            bridge.connected && bridge.mode !== 'cloud'
              ? getBuiltInImagePresetReadiness(bridge.availableModels)
              : {},
        });
      }
      if (act === 'downloads')
        return res.json({ jobs: downloads.rows(), progress, lastResults: visibleRepairs(), free: availableSpace() });
      if (act === 'download') {
        if (bridge.mode === 'cloud' || cfg.externalOnly) throw Error('外部服务的模型请在对应实例下载');
        return res.json({
          id: downloads.add({
            ...body,
            url: body.explicitSource === true ? body.url : publicModelUrl(body.url, sourceSettings(data)),
          }),
        });
      }
      if (act === 'download-batch') {
        if (bridge.mode === 'cloud' || cfg.externalOnly) throw Error('外部服务的模型请在对应实例下载');
        const rawItems = Array.isArray(body.items) ? body.items : [];
        if (!rawItems.length || rawItems.length > 24) throw Error('请提供需要下载的模型列表');
        const preferMirror = body.preferMirror !== false;
        const srcCfg = sourceSettings(data);
        const baseModelsRoot =
          cfg.modelsRoot && fs.existsSync(cfg.modelsRoot)
            ? cfg.modelsRoot
            : cfg.comfyDir
              ? path.join(cfg.comfyDir, 'models')
              : '';
        if (!baseModelsRoot) throw Error('请先配置本地模型目录');
        const queued = [];
        const alreadyQueued = [];
        const alreadyInstalled = [];
        const unresolved = [];
        for (const raw of rawItems) {
          const fname = path.posix.basename(String(raw?.filename || '').replace(/\\/g, '/').trim());
          if (!fname) continue;
          const catalog = resolveOfficialModelCatalogItem(fname, raw?.targetDir || '', raw?.field || '');
          const targetDir = String(raw?.targetDir || catalog.targetDir || 'diffusion_models').replace(/[^a-zA-Z0-9_-]/g, '');
          const destPath = path.join(baseModelsRoot, targetDir, fname);
          const alreadyOnAnyRoot =
            fs.existsSync(destPath) ||
            modelRoots().some((root) => fs.existsSync(path.join(root, targetDir, fname)));
          if (alreadyOnAnyRoot) {
            alreadyInstalled.push({ filename: fname, targetDir });
            continue;
          }
          const hfUrl = raw?.url || catalog.url || null;
          const mirrorUrl = raw?.mirrorUrl || catalog.mirrorUrl || null;
          const chosenUrl =
            preferMirror && mirrorUrl && srcCfg?.selected?.hf !== 0
              ? mirrorUrl
              : hfUrl
                ? publicModelUrl(hfUrl, srcCfg)
                : mirrorUrl;
          if (!chosenUrl) {
            unresolved.push({
              filename: fname,
              targetDir,
              modelScopeSearchUrl: catalog.modelScopeSearchUrl,
              huggingFaceSearchUrl: catalog.huggingFaceSearchUrl,
            });
            continue;
          }
          const key = `${targetDir}/${fname}`.toLowerCase();
          const existingJob = downloads.jobs.find((j) => j.key === key && !['failed', 'done'].includes(j.status));
          if (existingJob) {
            if (existingJob.status === 'paused') {
              await downloads.command(existingJob.id, 'resume').catch(() => {});
            }
            alreadyQueued.push({ id: existingJob.id, filename: fname, targetDir });
            continue;
          }
          const id = downloads.add({
            url: chosenUrl,
            filename: fname,
            targetDir,
            sha256: raw?.sha256 || '',
            sizeBytes: Number(raw?.sizeBytes || catalog.sizeBytes || 0),
          });
          queued.push({ id, filename: fname, targetDir, url: chosenUrl, source: chosenUrl === mirrorUrl ? 'modelscope' : 'hf' });
        }
        return res.json({
          ok: true,
          queued,
          alreadyQueued,
          alreadyInstalled,
          unresolved,
          jobs: downloads.rows(),
        });
      }
      if (act === 'manage') {
        await downloads.command(body.id, body.action, body.patch || {});
        return res.json({ ok: true });
      }
      if (act === 'manifest-check') {
        const m = body.manifest;
        if (
          m?.format !== 'qiyu-environment' ||
          m.version !== 1 ||
          !Array.isArray(m.nodes) ||
          !Array.isArray(m.models) ||
          m.nodes.length > 500 ||
          m.models.length > 1000
        )
          throw Error('清单格式无效');
        if (
          !m.nodes.every((n) => typeof n === 'string' && n.length <= 150) ||
          !(m.plugins || []).every((p) => p && typeof p.name === 'string') ||
          !m.models.every((m) => typeof m?.name === 'string')
        )
          throw Error('清单字段无效');
        const graph = Object.fromEntries(m.nodes.map((type, i) => [i, { class_type: type, inputs: {} }]));
        const env = await environment(cfg);
        const report = await inspectWorkflowDeps({ promptGraph: graph }, bridge, { quick: true });
        const weights = Object.fromEntries(m.models.map((r, i) => [i, { inputs: { model: String(r.name) } }]));
        const modelCheck = await inspectWorkflowDeps({ promptGraph: weights, embeddedModels: m.models }, null, {
          quick: true,
        });
        return res.json({
          report,
          models: modelCheck.matches,
          versions: (m.plugins || []).filter((p) => p.rev && env.plugins[p.name] !== p.rev).map((p) => p.name),
          core: m.core && m.core !== env.core,
          python: m.python && m.python !== env.python,
        });
      }
      if (act === 'analyze' || act === 'manifest') {
        const wf = body.id ? workflows.getByIdOrPreset(body.id) : null;
        if (body.id && !wf) throw Error('工作流已移除');
        const raw = wf?.promptGraph || body.graph;
        if (!raw || typeof raw !== 'object') throw Error('没有找到工作流');
        const ui = isUiWorkflowGraph(raw);
        let conv;
        if (ui && !bridge.connected) await bridge.probe().catch(() => {});
        if (ui && !bridge.connected) {
          const nodes = raw.nodes.filter((n) => n.type && n.mode !== 2 && n.mode !== 4);
          return res.json({
            offline: true,
            nodes: nodes.map((n) => ({ id: String(n.id), class_type: n.type, title: n.title || n.type })),
            fields: [],
            report: {
              uncheckedNodes: nodes.map((n) => n.type),
              matches: [],
              missingNodes: [],
              missingPlugins: [],
              unmappedNodes: [],
              missingModels: [],
              verified: false,
            },
          });
        }
        conv = await convertUiWorkflowToApi(raw, bridge);
        const graph = conv.promptGraph;
        const analysis = analyzeComfyApiWorkflow(graph);
        const embedded = wf?.embeddedModels || conv.embeddedModels || body.embedded || [];
        if (analysis.nodes.length > 2500) throw Error('节点数超过 2500，请分组导入');
        const report = await inspectWorkflowDeps({ promptGraph: graph, embeddedModels: embedded }, bridge, {
          quick: !body.deep,
        });
        if (act === 'manifest') return res.json(makeManifest(graph, embedded, report, await environment(cfg)));
        return res.json({
          report,
          analysis,
          graph,
          embedded,
          widgetIndexMap: conv.widgetIndexMap,
          nodes: analysis.nodes,
          fields: fieldsOf(graph),
          settings: wf?.simpleFields,
          conversionMissing: conv.missingNodes,
          free: availableSpace(),
        });
      }
      throw Error('操作无效');
    } catch (e) {
      const msg = String(e?.message || '');
      res.status(400).json({
        error: /[\u4e00-\u9fff]/.test(msg) ? msg : '操作未完成，请检查目录权限、剩余空间和文件格式',
      });
    }
  });
}
