import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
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
let cachedModelMap = null;
let cachedModelAt = 0;
const remoteSizeCache = new Map(); // url -> { bytes: number | null, at: number }

function parseSizeTextToBytes(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const s = String(raw || '').trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(tb|gb|mb|kb|b)\b/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = m[2].toLowerCase();
  const mult =
    unit === 'tb'
      ? 1024 ** 4
      : unit === 'gb'
        ? 1024 ** 3
        : unit === 'mb'
          ? 1024 ** 2
          : unit === 'kb'
            ? 1024
            : 1;
  return Math.round(val * mult);
}

export function formatModelBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) {
    return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
  }
  const mb = bytes / (1024 ** 2);
  if (mb >= 1) {
    return `${Math.round(mb)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function getManagerModelMap() {
  if (cachedModelMap && Date.now() - cachedModelAt < 24 * 60 * 60 * 1000) {
    return cachedModelMap;
  }
  const urls = [
    'https://raw.githubusercontent.com/ltdrdata/ComfyUI-Manager/main/model-list.json',
    'https://cdn.jsdelivr.net/gh/ltdrdata/ComfyUI-Manager@main/model-list.json',
  ];
  for (const url of urls) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!r.ok) continue;
      const json = await r.json();
      const map = new Map();
      const list = Array.isArray(json?.models) ? json.models : [];
      for (const item of list) {
        const fname = String(item?.filename || '').trim();
        if (!fname) continue;
        const key = fname.toLowerCase();
        if (map.has(key)) continue;
        const sizeBytes = parseSizeTextToBytes(item?.size);
        map.set(key, {
          filename: fname,
          url: typeof item?.url === 'string' && /^https:\/\//i.test(item.url) ? item.url : null,
          sizeBytes,
          sizeText: typeof item?.size === 'string' ? item.size.trim() : null,
          savePath: typeof item?.save_path === 'string' ? item.save_path.trim() : null,
        });
      }
      cachedModelMap = map;
      cachedModelAt = Date.now();
      return map;
    } catch {
      // try next mirror
    }
  }
  return new Map();
}

export async function probeRemoteModelSize(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!/^https:\/\//i.test(url)) return null;

  const cached = remoteSizeCache.get(url);
  if (cached && Date.now() - cached.at < 6 * 60 * 60 * 1000) {
    return cached.bytes;
  }

  let foundBytes = null;
  const headers = { 'User-Agent': 'Qiyu-Studio/1.1' };

  try {
    const headRes = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers,
      signal: AbortSignal.timeout(3500),
    });
    if (headRes.ok) {
      const linked = Number(headRes.headers.get('x-linked-size') || 0);
      const cl = Number(headRes.headers.get('content-length') || 0);
      const best = linked > 1024 ? linked : cl > 1024 ? cl : 0;
      if (best > 0) foundBytes = best;
    }
  } catch {
    // fall through to range GET probe
  }

  if (!foundBytes) {
    try {
      const rangeRes = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: { ...headers, Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(3500),
      });
      const linked = Number(rangeRes.headers.get('x-linked-size') || 0);
      const cr = String(rangeRes.headers.get('content-range') || '');
      const crMatch = cr.match(/\/(\d+)$/);
      const totalFromRange = crMatch ? Number(crMatch[1]) : 0;
      const cl = rangeRes.status === 200 ? Number(rangeRes.headers.get('content-length') || 0) : 0;
      try {
        await rangeRes.body?.cancel();
      } catch {}
      const best =
        linked > 1024
          ? linked
          : totalFromRange > 1024
            ? totalFromRange
            : cl > 1024
              ? cl
              : 0;
      if (best > 0) foundBytes = best;
    } catch {
      // ignore network error
    }
  }

  remoteSizeCache.set(url, { bytes: foundBytes, at: Date.now() });
  return foundBytes;
}

const KNOWN_MODEL_ESTIMATES_MB = [
  [/^ae\.safetensors$/i, 335],
  [/^clip_l\.safetensors$/i, 246],
  [/^clip_g\.safetensors$/i, 1390],
  [/t5xxl_fp8/i, 4890],
  [/t5xxl_fp16/i, 9780],
  [/umt5_xxl_fp8/i, 6740],
  [/umt5_xxl_fp16/i, 11350],
  [/flux1[-_.]?(dev|schnell).*fp8/i, 11900],
  [/flux1[-_.]?(dev|schnell)/i, 23800],
  [/seedvr2.*7b.*fp8.*mixed/i, 8150],
  [/seedvr2.*7b.*fp8/i, 7400],
  [/seedvr2.*7b.*fp16/i, 14600],
  [/seedvr2.*3b.*fp8/i, 3450],
  [/seedvr2.*3b.*fp16/i, 6750],
  [/ema_vae_fp16/i, 505],
  [/ema_vae_fp32/i, 1010],
  [/qwen_?2\.5_?vl_?7b.*fp8/i, 8300],
  [/qwen_?3.*9b.*fp8/i, 9600],
  [/^(?!.*(lightning|lora|vae)).*qwen[-_]?image.*(fp8|e4m3|e5m2|int8)/i, 20890],
  [/^(?!.*(lightning|lora|vae)).*qwen[-_]?image.*(bf16|fp16)/i, 41780],
  [/^(?!.*(lightning|lora|vae)).*qwen[-_]?image.*q8/i, 22320],
  [/^(?!.*(lightning|lora|vae)).*qwen[-_]?image.*(q4|int4|nf4)/i, 12100],
  [/qwen[-_]?image.*vae/i, 254],
  [/minimax_h3.*int8/i, 13200],
  [/moss_image.*int8/i, 5160],
  [/(4x[-_]?ultrasharp|realesrgan|esrgan|nmkd|swinir|omnisr|remacri)/i, 67],
  [/sam_vit_h/i, 2560],
  [/sam_vit_b/i, 375],
  [/groundingdino_swint/i, 694],
  [/control_v11|controlnet.*sd15/i, 1450],
  [/controlnet.*sdxl|controlnet.*union/i, 2500],
];

export function estimateModelSizeFromFilename(filename, targetDir = '') {
  const name = String(filename || '').trim();
  if (!name) return null;

  for (const [re, mb] of KNOWN_MODEL_ESTIMATES_MB) {
    if (re.test(name)) {
      return Math.round(mb * 1024 * 1024);
    }
  }

  // Generic parameter-count + quantization math (e.g. 7b_fp8, 14B_Q4_K_M, 1.3b_bf16)
  const paramMatch = name.match(/(?:^|[_\-.\s])(\d+(?:\.\d+)?)b(?=[_\-.\s]|$)/i);
  if (paramMatch) {
    const billions = Number(paramMatch[1]);
    if (Number.isFinite(billions) && billions >= 0.3 && billions <= 120) {
      const lower = name.toLowerCase();
      let bytesPerParam = 2.0; // default fp16/bf16
      if (/fp32|f32/.test(lower)) bytesPerParam = 4.0;
      else if (/fp8.*mixed|mixed.*fp16/.test(lower)) bytesPerParam = 1.18;
      else if (/fp8|e4m3|e5m2|int8|q8/.test(lower)) bytesPerParam = 1.05;
      else if (/q6/.test(lower)) bytesPerParam = 0.82;
      else if (/q5/.test(lower)) bytesPerParam = 0.70;
      else if (/int4|nf4|fp4|nvfp4|q4|iq4/.test(lower)) bytesPerParam = 0.58;
      else if (/q3|iq3/.test(lower)) bytesPerParam = 0.48;
      else if (/q2|iq2/.test(lower)) bytesPerParam = 0.38;
      else if (/fp16|bf16|f16/.test(lower)) bytesPerParam = 2.0;
      return Math.round(billions * bytesPerParam * 1024 ** 3);
    }
  }

  // Video / Image VAEs without parameter counts
  if (targetDir === 'vae' || /(^|[_\-.])vae([_\-.]|$)/i.test(name)) {
    const lower = name.toLowerCase();
    if (/video|wan|hunyuan|ltx|minimax|mochi|cogvideo|seedvr|ema_vae/.test(lower)) {
      return Math.round((/fp32|f32/.test(lower) ? 1000 : 500) * 1024 * 1024);
    }
    return Math.round((/fp32|f32/.test(lower) ? 670 : 335) * 1024 * 1024);
  }

  if (targetDir === 'upscale_models') {
    return Math.round(67 * 1024 * 1024);
  }

  return null;
}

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
  const rawMissingModels = Array.from(missingModelsMap.values());
  const managerModelMap = rawMissingModels.length > 0 ? await getManagerModelMap() : new Map();

  // Enrich each missing model with 3-tier size resolution (exact HEAD/Range -> official catalog -> parameter estimate)
  const missingModels = await Promise.all(
    rawMissingModels.map(async (item) => {
      const cat = managerModelMap.get(item.filename.toLowerCase()) || null;
      const resolvedUrl = item.url || cat?.url || null;

      let sizeBytes = null;
      let sizeSource = 'unknown';

      if (resolvedUrl) {
        const probed = await probeRemoteModelSize(resolvedUrl);
        if (probed && probed > 0) {
          sizeBytes = probed;
          sizeSource = 'exact';
        }
      }

      if (!sizeBytes && cat?.sizeBytes) {
        sizeBytes = cat.sizeBytes;
        sizeSource = 'catalog';
      }

      if (!sizeBytes) {
        const est = estimateModelSizeFromFilename(item.filename, item.targetDir);
        if (est && est > 0) {
          sizeBytes = est;
          sizeSource = 'estimated';
        }
      }

      const formatted = sizeBytes ? formatModelBytes(sizeBytes) : null;
      const sizeLabel = !formatted
        ? null
        : sizeSource === 'estimated'
          ? `约 ${formatted}`
          : formatted;

      return {
        ...item,
        url: resolvedUrl,
        sizeBytes,
        sizeLabel,
        sizeSource,
      };
    })
  );

  const totalMissingModelBytes = missingModels.reduce((acc, m) => acc + (m.sizeBytes || 0), 0);
  const unknownModelSizeCount = missingModels.filter((m) => !m.sizeBytes).length;
  const hasEstimatedModelSizes = missingModels.some((m) => m.sizeSource === 'estimated');
  const totalMissingModelSizeLabel = totalMissingModelBytes > 0 ? formatModelBytes(totalMissingModelBytes) : null;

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
    totalMissingModelBytes,
    totalMissingModelSizeLabel,
    unknownModelSizeCount,
    hasEstimatedModelSizes,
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

export async function downloadModelFile({ url, filename, targetDir = 'diffusion_models', resume = true }) {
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
  const partPath = resume ? `${destPath}.qiyu.part` : `${destPath}.${randomUUID()}.part`;

  let existingBytes = 0;
  if (resume && fs.existsSync(partPath)) {
    try {
      existingBytes = fs.statSync(partPath).size;
    } catch {
      existingBytes = 0;
    }
  }

  const fetchWithRange = async (offset) => {
    const headers = offset > 0 ? { Range: `bytes=${offset}-` } : undefined;
    return fetch(cleanUrl, {
      ...(headers ? { headers } : {}),
      signal: AbortSignal.timeout(30 * 60 * 1000),
    });
  };

  let res = await fetchWithRange(existingBytes);
  if (existingBytes > 0 && res.status === 416) {
    // Stale partial file exceeds remote size: reset and retry from byte 0
    if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    existingBytes = 0;
    res = await fetchWithRange(0);
  }
  if (!res.ok || !res.body) {
    throw new Error(`下载失败: HTTP ${res.status}`);
  }

  const resumedFromBytes = existingBytes > 0 && res.status === 206 ? existingBytes : 0;
  const writeFlags = resumedFromBytes > 0 ? 'a' : 'w';
  let bytes = 0;
  let discardPart = false;
  try {
    if (/text\/html/i.test(res.headers.get('content-type') || '')) {
      discardPart = true;
      throw Error('下载地址返回网页，请检查模型直链');
    }
    await pipeline(res.body, fs.createWriteStream(partPath, { flags: writeFlags }));
    bytes = fs.statSync(partPath).size;
    if (!bytes) {
      discardPart = true;
      throw Error('下载文件为空');
    }
    if (/\.safetensors$/i.test(safeName)) {
      const fd = fs.openSync(partPath, 'r');
      try {
        const prefix = Buffer.alloc(9);
        fs.readSync(fd, prefix, 0, 9, 0);
        const size = Number(prefix.readBigUInt64LE());
        if (prefix[8] !== 123 || size < 2 || size > 100000000 || size + 8 > bytes) {
          discardPart = true;
          throw Error('不是有效的 safetensors 文件');
        }
        const header = Buffer.alloc(size);
        fs.readSync(fd, header, 0, size, 8);
        let end = 0;
        for (const tensor of Object.values(JSON.parse(header.toString()))) {
          end = Math.max(end, Number(tensor?.data_offsets?.[1] || 0));
        }
        if (!end || end + size + 8 !== bytes) {
          discardPart = true;
          throw Error('模型数据长度不符，请重新下载');
        }
      } finally {
        fs.closeSync(fd);
      }
    }
    fs.renameSync(partPath, destPath);
  } catch (e) {
    if ((discardPart || !resume) && fs.existsSync(partPath)) fs.unlinkSync(partPath);
    throw e;
  }
  return {
    ok: true,
    filename: safeName,
    destPath,
    sizeMB: Number((bytes / (1024 * 1024)).toFixed(1)),
    resumedFromBytes,
  };
}
