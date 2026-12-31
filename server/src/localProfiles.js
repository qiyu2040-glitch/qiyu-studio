import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw Error('无法读取本地管理记录，已保留原文件');
  }
}
export function saveJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx' });
  fs.renameSync(tmp, file);
}

function localFolder(folder) {
  if (
    typeof folder !== 'string' ||
    !path.isAbsolute(folder) ||
    /^[\\/]{2}|[\r\n\0]/.test(folder) ||
    !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()
  )
    throw Error('请选择本机已有的目录');
  return fs.realpathSync(folder);
}
export function detectPack(folder, port = 8189) {
  const root = localFolder(folder);
  const dir = [root, path.join(root, 'ComfyUI')].find(
    (d) => fs.existsSync(path.join(d, 'main.py')) && fs.existsSync(path.join(d, 'comfy')),
  );
  if (!dir) throw Error('没有找到 main.py 和 comfy 目录，请选择整合包根目录或 ComfyUI 文件夹');
  const pythonExe = [
    'venv/Scripts/python.exe',
    '.venv/Scripts/python.exe',
    'venv/bin/python',
    '.venv/bin/python',
    '../python_embeded/python.exe',
    '../python_embedded/python.exe',
    '../venv/Scripts/python.exe',
    '../.venv/Scripts/python.exe',
  ]
    .map((p) => path.resolve(dir, p))
    .find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  if (!pythonExe) throw Error('没有识别到独立 Python。可先用原启动器启动，再选择仅连接服务');
  return {
    dir,
    pythonExe,
    modelsRoot: path.join(dir, 'models'),
    url: loopback(port),
    name: path.basename(dir).toLowerCase() === 'comfyui' ? path.basename(path.dirname(dir)) : path.basename(dir),
  };
}
function loopback(port) {
  if (!Number.isInteger(+port) || +port < 1024 || +port > 65535) throw Error('端口需要在 1024 到 65535 之间');
  return 'http://127.0.0.1:' + Number(port);
}
const types = [
  'checkpoints',
  'clip',
  'clip_vision',
  'controlnet',
  'diffusion_models',
  'embeddings',
  'loras',
  'text_encoders',
  'unet',
  'upscale_models',
  'vae',
  'vae_approx',
  'model_patches',
  'latent_upscale_models',
  'audio_encoders',
  'style_models',
  'gligen',
  'hypernetworks',
  'configs',
];
export function detectLibrary(folder) {
  const root = localFolder(folder);
  const found = {};
  const names = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  for (const name of names) {
    const key = name.toLowerCase();
    const cat =
      { 'stable-diffusion': 'checkpoints', lora: 'loras', esrgan: 'upscale_models', controlnet: 'controlnet' }[
        key
      ] || key;
    if (types.includes(cat)) (found[cat] ??= []).push(name);
  }
  if (!Object.keys(found).length) throw Error('请选择包含 checkpoints、loras 或其他模型分类的根目录');
  return { root, folders: found };
}
export function suggestPacks(cfg) {
  const dirs = new Set([
    cfg.comfyDir,
    process.env.COMFYUI_DIR,
    path.dirname(cfg.projectRoot),
    os.homedir(),
    path.join(os.homedir(), 'Documents'),
  ]);
  if (process.platform === 'win32') {
    for (const disk of ['C:', 'D:', 'E:', 'F:']) {
      for (const sub of ['ComfyUI', 'ComfyUI_windows_portable', 'AI/ComfyUI', 'AI/ComfyUI_windows_portable']) {
        dirs.add(path.join(disk + '/', sub));
      }
    }
  }
  const found = new Map();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    try {
      const item = detectPack(dir);
      found.set(item.dir, item);
    } catch {}
  }
  return [...found.values()];
}
export function applyProfiles(cfg) {
  cfg.originalComfyUrl = cfg.comfyUrl;
  cfg.originalComfyBound = Boolean(cfg.comfyDir);
  const file = path.join(cfg.projectRoot, 'server/data/engine-settings.json');
  let saved;
  try {
    saved = readJson(file, {});
  } catch {
    cfg.profileError = '配置文件读取失败，沿用原始环境';
    return;
  }
  if (!saved || !Array.isArray(saved.profiles || []) || !Array.isArray(saved.libraries || [])) {
    cfg.profileError = '设置格式异常，保留原环境';
    return;
  }
  const selected = saved.profiles?.find((p) => p?.id === saved.selected && /^[a-f0-9-]{36}$/.test(p?.id));
  if (selected) {
    try {
      const profile = selected.external
        ? { url: loopback(selected.port) }
        : detectPack(selected.dir, selected.port);
      Object.assign(cfg, {
        comfyUrl: profile.url,
        comfyDir: profile.dir || '',
        pythonExe: profile.pythonExe || cfg.pythonExe,
        modelsRoot: profile.modelsRoot || '',
        comfyExtraArgs: '',
        externalOnly: !!selected.external,
        profileId: selected.id,
      });
    } catch {
      cfg.profileError = '所选实例不可用，已保留原配置';
    }
  }
  cfg.sharedLibraries = (saved.libraries || []).filter(
    (l) =>
      l &&
      typeof l.root === 'string' &&
      l.folders &&
      Object.entries(l.folders).every(([k, v]) => types.includes(k) && Array.isArray(v)),
  );
  cfg.sharedRoots = cfg.sharedLibraries.map((v) => v.root);
}
export function changeSettings(cfg, action, body) {
  const file = path.join(cfg.projectRoot, 'server/data/engine-settings.json');
  const state = readJson(file, { profiles: [], libraries: [] });
  if (action === 'discover') return { items: suggestPacks(cfg) };
  if (action === 'preview')
    return body.external ? { external: true, url: loopback(body.port) } : detectPack(body.dir, body.port);
  if (action === 'library-preview') return detectLibrary(body.dir);
  if (action === 'save') {
    const item = changeSettings(cfg, 'preview', body);
    let id = state.profiles.find((p) => p.dir === item.dir && p.url === item.url)?.id || randomUUID();
    state.profiles = state.profiles.filter((p) => p.id !== id);
    state.profiles.push({
      ...item,
      id,
      port: +body.port,
      name: String(body.name || item.name || '本地服务').slice(0, 48),
    });
    state.selected = id;
  } else if (action === 'switch') {
    if (body.id && !state.profiles.some((p) => p.id === body.id)) throw Error('找不到这个实例');
    state.selected = body.id || '';
  } else if (action === 'remove') {
    if (!body.id) throw Error('原始默认配置不可删除');
    state.profiles = state.profiles.filter((p) => p.id !== body.id);
    if (state.selected === body.id) state.selected = '';
  } else if (action === 'library') {
    const lib = detectLibrary(body.dir);
    state.libraries = state.libraries.filter((l) => l.root !== lib.root).concat(lib);
  } else if (action === 'unlink') {
    state.libraries = state.libraries.filter((l) => l.root !== body.dir);
  } else if (action !== 'list') throw Error('未知设置');
  if (action !== 'list') saveJson(file, state);
  if (action === 'library' || action === 'unlink') {
    cfg.sharedLibraries = state.libraries;
    cfg.sharedRoots = state.libraries.map((l) => l.root);
  }
  return state;
}
export function sharedConfig(cfg, dataDir) {
  // JSON is valid YAML. This file is owned solely by the studio.
  const map = {};
  for (const [i, lib] of (cfg.sharedLibraries || []).entries()) {
    if (!fs.existsSync(lib.root)) continue;
    map['qiyu_' + i] = {
      base_path: lib.root,
      ...Object.fromEntries(Object.entries(lib.folders).map(([k, v]) => [k, v.join('\n')])),
    };
  }
  if (!Object.keys(map).length) return '';
  const file = path.join(dataDir, 'studio-model-paths.yaml');
  saveJson(file, map);
  return file;
}
