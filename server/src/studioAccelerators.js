import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { environment, pythonRoot } from './studioSnapshots.js';
import { publicJSON } from './publicSources.js';
import { readJson, saveJson } from './localProfiles.js';
const call = promisify(execFile);
const catalog = {
  'triton-windows': { label: 'Triton', module: 'triton', pypi: true },
  sageattention: { label: 'SageAttention', module: 'sageattention', repo: 'woct0rdho/SageAttention' },
  'flash-attn': { label: 'FlashAttention', module: 'flash_attn', repo: 'kingbri1/flash-attention' },
  nunchaku: { label: 'Nunchaku', module: 'nunchaku', repo: 'nunchaku-tech/nunchaku' },
  insightface: { label: 'InsightFace', module: 'insightface', pypi: true },
};
export const acceleratorLabels = Object.values(catalog).map(entry => entry.label);
const opts = { windowsHide: true, timeout: 90000, maxBuffer: 2 ** 20 };
const pyInfo =
  'import json,sys,sysconfig;print(json.dumps([sys.implementation.name,sys.version_info.major,sys.version_info.minor,sysconfig.get_platform(),bool(sysconfig.get_config_var("Py_GIL_DISABLED"))]))';
const secretKey = (cfg) =>
  createHash('sha256')
    .update(JSON.stringify([cfg.comfyDir, cfg.pythonExe]))
    .digest('hex')
    .slice(0, 24);
const root = (cfg, data) => path.join(data, 'studio-extensions', secretKey(cfg));
function selection(cfg, data) {
  const state = readJson(path.join(root(cfg, data), 'enabled.json'), {});
  return Object.fromEntries(
    Object.entries(state).filter(([name, row]) => Object.hasOwn(catalog, name) && /^[\da-f-]{36}$/.test(row?.id)),
  );
}
const locations = (cfg, data, state) =>
  Object.values(state).map((row) => path.join(root(cfg, data), row.id, 'packages'));
export function matchWheel(name, filename, e) {
  const m = /^([a-z0-9_.]+)-([a-z0-9_.+]+)-(cp\d+|py3)-(cp\d+|abi3|none)-(win_amd64|any)\.whl$/i.exec(filename);
  if (!m || m[1].replace(/_/g, '-').toLowerCase() !== name || e.platform !== 'win-amd64') return false;
  if (m[5] === 'any') return name === 'insightface' && m[3] === 'py3' && m[4] === 'none' && +e.cp >= 310;
  if (m[4] === 'abi3') {
    if (!m[3].startsWith('cp') || +m[3].slice(2) > +e.cp) return false;
  } else if (m[3] !== 'cp' + e.cp || m[4] !== m[3]) return false;
  if (name === 'insightface') return true;
  if (!e.cuda || !e.torch || !e.cap) return false;
  if (name === 'triton-windows') return /^\d+\.\d+$/.test(e.triton || '') && m[2].startsWith(e.triton + '.');
  const tag = /cu(\d+\.?\d*)torch(\d+\.\d+(?:\.\d+)?)/i.exec(m[2]);
  if (!tag || tag[1].replace('.', '') !== e.cuda || e.cap < 8) return false;
  return tag[2] === e.torch || tag[2] === e.torch.split('.').slice(0, 2).join('.');
}
async function metadata(cfg, cap, run = call) {
  if (!pythonRoot(cfg) || !fs.existsSync(cfg.pythonExe)) throw Error('仅支持已绑定的独立 Python 环境');
  const env = await environment(cfg);
  const result = await run(cfg.pythonExe, ['-I', '-B', '-S', '-c', pyInfo], opts).catch(() => null);
  if (!result) throw Error('无法读取 Python ABI，未更改环境');
  const [implementation, major, minor, platform, free] = JSON.parse(result.stdout.trim());
  if (implementation !== 'cpython' || major !== 3 || free || platform !== 'win-amd64')
    throw Error('当前自动安装仅匹配 Windows x64 标准 CPython');
  const version = env.packages.torch || '';
  return {
    platform,
    cp: '' + major + minor,
    torch: version.split('+')[0],
    rawTorch: version,
    isCpuTorch: version.includes('+cpu'),
    cuda: version.match(/\+cu(\d+)/)?.[1] || '',
    cap: +cap || 0,
    installed: env.packages,
  };
}
function supportedFile(f, url, hash) {
  if (!/^https:\/\/(?:github\.com|files\.pythonhosted\.org)\//.test(url) || !/^[\da-f]{64}$/i.test(hash))
    return false;
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop()) === f;
  } catch {
    return false;
  }
}
async function lookup(name, entry, e, request) {
  if (entry.pypi) {
    if (name === 'triton-windows' && !e.triton) return [];
    const j = await publicJSON('https://pypi.org/pypi/' + name + '/json', request);
    return Object.values(j.releases || {})
      .flat()
      .filter((x) => !x.yanked)
      .map((x) => ({
        filename: x.filename,
        url: x.url,
        sha: x.digests?.sha256,
        size: x.size,
        requires: x.requires_python,
      }));
  }
  const list = await publicJSON('https://api.github.com/repos/' + entry.repo + '/releases?per_page=10', request);
  return list
    .filter((x) => !x.draft && !x.prerelease)
    .flatMap((x) => x.assets || [])
    .filter((x) => x.browser_download_url.startsWith('https://github.com/' + entry.repo + '/releases/download/'))
    .map((x) => ({
      filename: x.name,
      url: x.browser_download_url,
      sha: x.digest?.replace(/^sha256:/, ''),
      size: x.size,
    }));
}
async function checkImports(cfg, folders, modules, run) {
  const script =
    'import json,sys,importlib,os; paths=json.loads(sys.argv[1]);sys.path[:0]=paths; mods=[importlib.import_module(m) for m in sys.argv[2:]];assert all(os.path.commonpath([os.path.abspath(m.__file__),os.path.abspath(p)])==os.path.abspath(p) for m,p in zip(mods,paths))';
  await run(cfg.pythonExe, ['-I', '-B', '-c', script, JSON.stringify(folders), ...modules], opts);
}
export function acceleratorManager(cfg, data, request = fetch, run = call) {
  const offers = new Map();
  const file = path.join(root(cfg, data), 'enabled.json');
  const list = () => Object.entries(selection(cfg, data)).map(([name, v]) => ({ name, filename: v.filename }));
  async function scan(cap) {
    const e = await metadata(cfg, cap, run);
    if (/^\d+\.\d+\.\d+$/.test(e.torch))
      try {
        const j = await publicJSON('https://pypi.org/pypi/torch/' + e.torch + '/json', request);
        const req = (j.info?.requires_dist || []).find((x) => /^triton\s*(?:==|~=)/i.test(x));
        e.triton = req?.match(/(\d+\.\d+)/)?.[1];
      } catch {}
    offers.clear();
    const rows = await Promise.all(
      Object.entries(catalog).map(async ([name, entry]) => {
        const needsCudaTorch = name !== 'insightface';
        const row = { name, label: entry.label, source: entry.repo || 'PyPI', installed: e.installed[name] || '' };
        if (needsCudaTorch && !e.torch) {
          return {
            ...row,
            reason: 'no_torch',
            message: '当前 Python 环境未检测到 PyTorch（安装带 CUDA 的 PyTorch 后可自动匹配预编译加速包）',
          };
        }
        if (needsCudaTorch && (e.isCpuTorch || !e.cuda)) {
          return {
            ...row,
            reason: 'no_cuda',
            message: `当前 PyTorch (${e.rawTorch || e.torch}) 为 CPU 版本或未带 CUDA 标签，无需安装 CUDA 加速轮包`,
          };
        }
        if (needsCudaTorch && name !== 'triton-windows' && e.cap > 0 && e.cap < 8) {
          return {
            ...row,
            reason: 'gpu_arch',
            message: `当前显卡算力 (SM ${e.cap}) 低于 Ampere (RTX 30 系)，暂不支持该预编译内核`,
          };
        }
        try {
          const all = await lookup(name, entry, e, request);
          const picked = all
            .filter((x) => matchWheel(name, x.filename, e) && supportedFile(x.filename, x.url, x.sha))
            .sort((a, b) => b.filename.localeCompare(a.filename, 'en', { numeric: true }))[0];
          if (!picked) {
            const envDesc = `CPython 3.${e.cp.slice(1)}${e.torch ? ` + Torch ${e.torch}` : ''}${e.cuda ? ` + CUDA ${e.cuda.replace(/(\d)$/, '.$1')}` : ''}`;
            return {
              ...row,
              reason: 'abi_unmatched',
              message:
                name === 'triton-windows' && !e.triton
                  ? `源站已连通，但未能确认与 Torch ${e.torch} 对应的 Triton 次版本`
                  : `源站已连通（共检索 ${all.length} 个发行包），暂无适配 ${envDesc} 的预编译轮包，保留原环境即可`,
            };
          }
          const id = randomUUID();
          offers.set(id, { ...picked, e, name, time: Date.now() });
          return { ...row, id, filename: picked.filename, sha: picked.sha, size: picked.size };
        } catch (err) {
          return {
            ...row,
            reason: 'network_error',
            message: `无法连接加速源 ${entry.repo || 'PyPI'}（${err?.message || '网络受限或连接超时'}），可切换镜像或检查网络后重试`,
          };
        }
      }),
    );
    return { rows, environment: { cp: e.cp, torch: e.torch, cuda: e.cuda, cap: e.cap } };
  }
  async function install(id) {
    const offer = offers.get(id);
    if (!offer || Date.now() - offer.time > 20 * 60 * 1000) throw Error('请重新匹配安装包');
    const { name, filename, url, sha, e, size } = offer;
    const current = await metadata(cfg, e.cap, run);
    if (['cp', 'platform', 'torch', 'cuda'].some((k) => current[k] !== e[k]))
      throw Error('环境已经改变，请重新匹配');
    const rootDir = root(cfg, data),
      dest = path.join(rootDir, id),
      wheel = path.join(dest, filename);
    const currentState = selection(cfg, data);
    if (
      (name === 'sageattention' && currentState['flash-attn']) ||
      (name === 'flash-attn' && currentState.sageattention)
    )
      throw Error('SageAttention 与 FlashAttention 的启动选项互斥，请先停用另一项');
    const tag = [e.cp, e.torch, e.cuda].join('/');
    if (Object.values(currentState).some((v) => v.tag !== tag)) throw Error('请先停用旧环境的加速组件');
    offers.delete(id);
    await fs.promises.mkdir(rootDir, { recursive: true });
    await fs.promises.mkdir(dest);
    try {
      const r = await request(url, { signal: AbortSignal.timeout(600000) });
      if (!r.ok || !r.body) throw Error('安装包下载失败');
      const sum = createHash('sha256');
      let bytes = 0;
      await pipeline(
        r.body,
        new Transform({
          transform(chunk, enc, next) {
            bytes += chunk.length;
            if (bytes > 2 ** 31 || bytes > size) return next(Error('安装包大小异常'));
            sum.update(chunk);
            next(null, chunk);
          },
        }),
        fs.createWriteStream(wheel, { flags: 'wx' }),
      );
      if (bytes !== size || sum.digest('hex') !== sha) throw Error('安装包校验失败');
      const target = path.join(dest, 'packages');
      await run(
        cfg.pythonExe,
        [
          '-I',
          '-B',
          '-m',
          'pip',
          '--isolated',
          'install',
          '--disable-pip-version-check',
          '--no-cache-dir',
          '--no-compile',
          '--no-deps',
          '--no-index',
          '--only-binary=:all:',
          '--target',
          target,
          wheel,
        ],
        { ...opts, timeout: 240000, cwd: dest },
      ).catch(() => {
        throw Error('独立安装失败，请核对 Python 和 pip 版本');
      });
      const next = { ...currentState, [name]: { id, filename, tag, cap: e.cap } };
      await checkImports(
        cfg,
        locations(cfg, data, next),
        Object.keys(next).map((n) => catalog[n].module),
        run,
      ).catch(() => {
        throw Error('隔离导入测试失败，可能缺少依赖或二进制不兼容，已保留原设置');
      });
      saveJson(file, next);
    } catch (error) {
      // This private, newly created offer directory never contains an existing install.
      await fs.promises.rm(dest, { recursive: true, force: true }).catch(() => {});
      throw error;
    } finally {
      await fs.promises.unlink(wheel).catch(() => {});
    }
    return { enabled: list() };
  }
  function disable(name) {
    const state = selection(cfg, data);
    if (name === 'all') saveJson(file, {});
    else {
      delete state[name];
      saveJson(file, state);
    }
    return { enabled: list() };
  }
  return { list, scan, install, disable };
}
// The optional overlay affects only a ComfyUI child started by this studio.
export async function launchOverlay(cfg, data, args, run = call) {
  if (!data) return args;
  const state = selection(cfg, data);
  if (!Object.keys(state).length) return args;
  const e = await metadata(cfg, 0, run);
  const folders = locations(cfg, data, state);
  if (
    Object.values(state).some((v) => v.tag !== [e.cp, e.torch, e.cuda].join('/')) ||
    folders.some((f) => !fs.existsSync(f))
  )
    throw Error('加速环境已变化，请停用后重新匹配');
  args = args.slice();
  const flag = state.sageattention ? '--use-sage-attention' : state['flash-attn'] ? '--use-flash-attention' : '';
  if (flag && !args.some((a) => /^--[^=]*(?:attention|xformers)/.test(a))) {
    const options = await fs.promises
      .readFile(path.join(cfg.comfyDir, 'comfy', 'cli_args.py'), 'utf8')
      .catch(() => '');
    if (options.includes(flag)) args.push(flag);
  }
  const bootstrap =
    'import os,runpy,sys,json; paths=json.loads(sys.argv.pop(1));sys.argv.pop(0);sys.path[:0]=[os.getcwd(),*paths];runpy.run_path(sys.argv[0],run_name="__main__")';
  return ['-s', '-c', bootstrap, JSON.stringify(folders), ...args.slice(1)];
}
