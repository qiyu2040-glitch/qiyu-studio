import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { STUDIO_CONFIG } from './config.js';

const execFileAsync = promisify(execFile);

// Curated high-frequency ComfyUI custom-node prefix/exact mappings (works offline too!)
const CURATED_EXACT_MAP = {
  'CR SDXL Aspect Ratio': 'https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes.git',
  'easy cleanGpuUsed': 'https://github.com/yolain/ComfyUI-Easy-Use.git',
  SeedVR2LoadVAEModel: 'https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git',
  SeedVR2VideoUpscaler: 'https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git',
  SeedVR2LoadDiTModel: 'https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git',
  INTConstant: 'https://github.com/kijai/ComfyUI-KJNodes.git',
  FloatConstant: 'https://github.com/kijai/ComfyUI-KJNodes.git',
  StringConstant: 'https://github.com/kijai/ComfyUI-KJNodes.git',
  FaceDetailer: 'https://github.com/ltdrdata/ComfyUI-Impact-Pack.git',
  UltimateSDUpscale: 'https://github.com/ssitu/ComfyUI_UltimateSDUpscale.git',
  UltimateSDUpscaleNoUpscale: 'https://github.com/ssitu/ComfyUI_UltimateSDUpscale.git',
};

const CURATED_PREFIX_MAP = [
  [/^CR\s+/i, 'https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes.git'],
  [/^easy\s+/i, 'https://github.com/yolain/ComfyUI-Easy-Use.git'],
  [/^SeedVR2(Load|Video|Image)/i, 'https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git'],
  [/^Layer(Color|Utility|Mask|Filter|Style):/i, 'https://github.com/chflame163/ComfyUI_LayerStyle.git'],
  [/^VHS_/i, 'https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git'],
  [/^(ImageResizeKJ|GetImageSizeAndCount|PointsEditor|ColorMatch|PatchSageAttention|PathchSageAttention)/i, 'https://github.com/kijai/ComfyUI-KJNodes.git'],
  [/^WanVideo/i, 'https://github.com/kijai/ComfyUI-WanVideoWrapper.git'],
  [/^Florence2/i, 'https://github.com/kijai/ComfyUI-Florence2.git'],
  [/\(rgthree\)$/i, 'https://github.com/rgthree/rgthree-comfy.git'],
  [/^Impact/i, 'https://github.com/ltdrdata/ComfyUI-Impact-Pack.git'],
  [/^Inspire/i, 'https://github.com/ltdrdata/ComfyUI-Inspire-Pack.git'],
  [/^WAS\s+/i, 'https://github.com/WASasquatch/was-node-suite-comfyui.git'],
  [/^ADE_/i, 'https://github.com/Kosinkadink/ComfyUI-AnimateDiff-Evolved.git'],
  [/^IPAdapter/i, 'https://github.com/cubiq/ComfyUI_IPAdapter_plus.git'],
  [/^ControlNet/i, 'https://github.com/Fannovel16/comfyui_controlnet_aux.git'],
  [/^Ghibli|^PuLID/i, 'https://github.com/balazik/ComfyUI-PuLID-Flux.git'],
];

const MODEL_FIELD_TO_DIR = {
  unet_name: 'diffusion_models',
  ckpt_name: 'checkpoints',
  clip_name: 'text_encoders',
  clip_name1: 'text_encoders',
  clip_name2: 'text_encoders',
  vae_name: 'vae',
  lora_name: 'loras',
  model_name: 'upscale_models',
  upscale_model: 'upscale_models',
  dit: 'diffusion_models',
  model: 'diffusion_models',
  control_net_name: 'controlnet',
};

const MODEL_EXT_RE = /\.(safetensors|gguf|ckpt|pt|pth|bin|onnx)$/i;

let cachedManagerMap = null;
let cachedManagerAt = 0;

async function getManagerNodeMap() {
  if (cachedManagerMap && Date.now() - cachedManagerAt < 24 * 60 * 60 * 1000) {
    return cachedManagerMap;
  }
  const urls = [
    'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/extension-node-map.json',
    'https://cdn.jsdelivr.net/gh/ltdrdata/ComfyUI-Manager@main/extension-node-map.json',
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!r.ok) continue;
      const json = await r.json();
      const reverse = new Map();
      for (const [repoUrl, entry] of Object.entries(json || {})) {
        const nodeList = Array.isArray(entry) ? entry[0] : [];
        if (!Array.isArray(nodeList)) continue;
        for (const cls of nodeList) {
          if (typeof cls === 'string' && !reverse.has(cls)) {
            reverse.set(cls, repoUrl.endsWith('.git') ? repoUrl : `${repoUrl.replace(/\/+$/, '')}.git`);
          }
        }
      }
      cachedManagerMap = reverse;
      cachedManagerAt = Date.now();
      return reverse;
    } catch {
      // try next mirror
    }
  }
  return new Map();
}

function resolveRepoForClass(cls, managerMap) {
  if (CURATED_EXACT_MAP[cls]) return CURATED_EXACT_MAP[cls];
  for (const [re, repo] of CURATED_PREFIX_MAP) {
    if (re.test(cls)) return repo;
  }
  if (managerMap && managerMap.has(cls)) {
    return managerMap.get(cls);
  }
  return null;
}

function extractRepoName(repoUrl) {
  const clean = String(repoUrl || '').replace(/\.git$/i, '').replace(/\/+$/, '');
  return clean.split('/').pop() || 'custom_node';
}

function collectDiskModels(modelsRoot) {
  const found = new Set();
  if (!modelsRoot || !fs.existsSync(modelsRoot)) return found;
  const walk = (dir, depth = 0) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && MODEL_EXT_RE.test(ent.name)) {
        found.add(ent.name.toLowerCase());
      }
    }
  };
  walk(modelsRoot);
  return found;
}

export async function inspectWorkflowDeps(workflow, comfyBridge) {
  const graph = workflow?.promptGraph || {};
  const types = Array.from(
    new Set(
      Object.values(graph)
        .map((n) => n?.class_type)
        .filter((t) => typeof t === 'string' && t.length > 0)
    )
  );

  if (comfyBridge && !comfyBridge.connected) {
    await comfyBridge.probe();
  }

  const comfyConnected = Boolean(comfyBridge?.connected);
  const isLocal = !comfyBridge || comfyBridge.mode !== 'cloud';
  const customNodesDir = STUDIO_CONFIG.comfyDir ? path.join(STUDIO_CONFIG.comfyDir, 'custom_nodes') : '';
  const canInstallLocally = Boolean(isLocal && customNodesDir && fs.existsSync(STUDIO_CONFIG.comfyDir));

  // 1. Check missing custom nodes against connected ComfyUI
  const missingNodes = [];
  if (comfyConnected) {
    const headers = comfyBridge.getRequestHeaders ? comfyBridge.getRequestHeaders() : {};
    const timeoutMs = comfyBridge.mode === 'cloud' ? 7000 : 3500;
    for (let i = 0; i < types.length; i += 8) {
      const batch = types.slice(i, i + 8);
      await Promise.all(
        batch.map(async (cls) => {
          try {
            const r = await fetch(`${comfyBridge.baseUrl}/object_info/${encodeURIComponent(cls)}`, {
              headers,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (r.ok) {
              const data = await r.json();
              if (data && data[cls]) return;
            }
            missingNodes.push(cls);
          } catch {
            missingNodes.push(cls);
          }
        })
      );
    }
  }

  // 2. Map missing nodes to GitHub plugin repos
  const managerMap = missingNodes.length > 0 ? await getManagerNodeMap() : new Map();
  const pluginMap = new Map();
  const unmappedNodes = [];

  for (const cls of missingNodes) {
    const repoUrl = resolveRepoForClass(cls, managerMap);
    if (!repoUrl) {
      unmappedNodes.push(cls);
      continue;
    }
    const repoName = extractRepoName(repoUrl);
    if (!pluginMap.has(repoUrl)) {
      const installedOnDisk = Boolean(customNodesDir && fs.existsSync(path.join(customNodesDir, repoName)));
      pluginMap.set(repoUrl, { repoUrl, repoName, nodes: [], installedOnDisk });
    }
    pluginMap.get(repoUrl).nodes.push(cls);
  }
  const missingPlugins = Array.from(pluginMap.values());

  // 3. Detect referenced model weights & check if installed locally or in ComfyUI availableModels
  const knownFiles = new Set();
  const avail = comfyBridge?.availableModels || {};
  for (const list of [
    avail.unets,
    avail.clips,
    avail.vaes,
    avail.loras,
    avail.latentUpscalers,
    avail.modelPatches,
  ]) {
    for (const item of list || []) {
      const base = String(item).replace(/\\/g, '/').split('/').pop();
      if (base) knownFiles.add(base.toLowerCase());
    }
  }
  if (isLocal && STUDIO_CONFIG.modelsRoot) {
    for (const f of collectDiskModels(STUDIO_CONFIG.modelsRoot)) knownFiles.add(f);
  }
  if (isLocal && STUDIO_CONFIG.comfyDir) {
    for (const f of collectDiskModels(path.join(STUDIO_CONFIG.comfyDir, 'models'))) knownFiles.add(f);
  }

  // Embedded model URLs saved from UI workflow properties.models
  const embeddedByName = new Map();
  for (const em of workflow?.embeddedModels || []) {
    if (em?.name && em?.url) {
      embeddedByName.set(String(em.name).toLowerCase(), em);
    }
  }

  const missingModelsMap = new Map();
  for (const node of Object.values(graph)) {
    if (!node?.inputs) continue;
    for (const [field, val] of Object.entries(node.inputs)) {
      if (typeof val !== 'string' || !MODEL_EXT_RE.test(val)) continue;
      const base = val.replace(/\\/g, '/').split('/').pop() || val;
      const key = base.toLowerCase();
      if (knownFiles.has(key) || missingModelsMap.has(key)) continue;
      const embedded = embeddedByName.get(key);
      const targetDir = embedded?.directory || MODEL_FIELD_TO_DIR[field] || 'diffusion_models';
      const query = encodeURIComponent(base.replace(MODEL_EXT_RE, ''));
      missingModelsMap.set(key, {
        filename: base,
        rawRef: val,
        targetDir,
        url: embedded?.url || null,
        modelScopeSearchUrl: `https://www.modelscope.cn/search?search=${query}`,
        huggingFaceSearchUrl: `https://huggingface.co/models?search=${query}`,
      });
    }
  }
  const missingModels = Array.from(missingModelsMap.values());

  return {
    comfyConnected,
    isLocal,
    canInstallLocally,
    comfyDir: STUDIO_CONFIG.comfyDir || '',
    modelsRoot: STUDIO_CONFIG.modelsRoot || (STUDIO_CONFIG.comfyDir ? path.join(STUDIO_CONFIG.comfyDir, 'models') : ''),
    missingNodes,
    missingPlugins,
    unmappedNodes,
    missingModels,
  };
}

export async function installComfyPlugins(repoUrls = []) {
  if (!STUDIO_CONFIG.comfyDir || !fs.existsSync(STUDIO_CONFIG.comfyDir)) {
    throw new Error('未检测到本地 COMFYUI_DIR 目录，无法自动安装插件（请检查 .env 中的 COMFYUI_DIR）');
  }
  const customNodesDir = path.join(STUDIO_CONFIG.comfyDir, 'custom_nodes');
  fs.mkdirSync(customNodesDir, { recursive: true });

  const results = [];
  for (const rawUrl of repoUrls) {
    const repoUrl = String(rawUrl || '').trim();
    if (!/^https:\/\/(github\.com|gitee\.com|gitcode\.com)\/[\w.-]+\/[\w.-]+(\.git)?$/i.test(repoUrl)) {
      results.push({ repoUrl, repoName: repoUrl, status: 'failed', message: '无效或不安全的仓库地址' });
      continue;
    }
    const repoName = extractRepoName(repoUrl);
    const destDir = path.join(customNodesDir, repoName);

    try {
      let cloned = false;
      if (!fs.existsSync(destDir)) {
        await execFileAsync('git', ['clone', '--depth', '1', repoUrl, destDir], {
          timeout: 180000,
          windowsHide: true,
        });
        cloned = true;
      }

      const reqFile = path.join(destDir, 'requirements.txt');
      let pipNote = '';
      if (fs.existsSync(reqFile)) {
        try {
          await execFileAsync(STUDIO_CONFIG.pythonExe, ['-m', 'pip', 'install', '-r', reqFile, '--disable-pip-version-check'], {
            timeout: 240000,
            windowsHide: true,
          });
          pipNote = '，依赖已安装';
        } catch (pipErr) {
          pipNote = `，但 pip 依赖安装有警告 (${String(pipErr?.message || '').slice(0, 80)})`;
        }
      }

      results.push({
        repoUrl,
        repoName,
        status: cloned ? 'installed' : 'already_exists',
        message: cloned ? `已克隆到 custom_nodes/${repoName}${pipNote}` : `目录已存在${pipNote}`,
      });
    } catch (err) {
      results.push({
        repoUrl,
        repoName,
        status: 'failed',
        message: err?.message || String(err),
      });
    }
  }

  return { ok: results.some((r) => r.status !== 'failed'), results };
}

export async function downloadModelFile({ url, filename, targetDir = 'diffusion_models' }) {
  const cleanUrl = String(url || '').trim();
  if (!/^https:\/\//i.test(cleanUrl)) {
    throw new Error('仅支持安全的 HTTPS 模型直链下载');
  }
  const safeName = path.basename(String(filename || 'model.safetensors')).replace(/[<>:"/\\|?*]/g, '_');
  const safeSub = String(targetDir || 'diffusion_models').replace(/[^a-zA-Z0-9_-]/g, '');
  const baseModelsRoot =
    STUDIO_CONFIG.modelsRoot && fs.existsSync(STUDIO_CONFIG.modelsRoot)
      ? STUDIO_CONFIG.modelsRoot
      : STUDIO_CONFIG.comfyDir
        ? path.join(STUDIO_CONFIG.comfyDir, 'models')
        : '';

  if (!baseModelsRoot) {
    throw new Error('未找到本地模型目录 (COMFY_MODELS_ROOT / COMFYUI_DIR)');
  }

  const destDir = path.join(baseModelsRoot, safeSub || 'diffusion_models');
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, safeName);
  const partPath = `${destPath}.part`;

  const res = await fetch(cleanUrl, { signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok || !res.body) {
    throw new Error(`下载失败: HTTP ${res.status}`);
  }

  const fileStream = fs.createWriteStream(partPath);
  let bytes = 0;
  for await (const chunk of res.body) {
    bytes += chunk.length;
    fileStream.write(chunk);
  }
  await new Promise((resolve, reject) => {
    fileStream.on('finish', resolve);
    fileStream.on('error', reject);
    fileStream.end();
  });
  fs.renameSync(partPath, destPath);
  return {
    ok: true,
    filename: safeName,
    destPath,
    sizeMB: Number((bytes / (1024 * 1024)).toFixed(1)),
  };
}
