import {cloneUrl,sourceUrl} from './publicSources.js'
import os from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';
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
  [/^H3(Image|TextToImage|Reference|Studio|Detail|Single)/i, 'https://github.com/astropuzzo/ComfyUI-MiniMax-H3-Image-Studio.git'],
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

const CURATED_OFFICIAL_MODELS = {
  'moss_image_sft_int8_convrot.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/diffusion_models/moss_image_sft_int8_convrot.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MOSS-Image/resolve/master/diffusion_models/moss_image_sft_int8_convrot.safetensors',
    sizeBytes: 5413698958,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'moss_image_sft_bf16.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/diffusion_models/moss_image_sft_bf16.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MOSS-Image/resolve/master/diffusion_models/moss_image_sft_bf16.safetensors',
    sizeBytes: 10164655808,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen3.5_9b_w4a8_gptq.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MOSS-Image/resolve/master/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors',
    sizeBytes: 7343591088,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
  'flux2-vae_small.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MOSS-Image/resolve/main/vae/flux2-vae_small.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MOSS-Image/resolve/master/vae/flux2-vae_small.safetensors',
    sizeBytes: 249521340,
    targetDir: 'vae',
    role: '图像解码器 (VAE)',
  },
  'minimax_h3_image_pruned_int8_convrot.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MiniMax-H3-Image/resolve/master/diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors',
    sizeBytes: 20979314802,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MiniMax-H3/resolve/master/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
    sizeBytes: 15687142551,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
  'qwen3vl_32b_minimax_h3_int8_convrot.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MiniMax-H3/resolve/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MiniMax-H3/resolve/master/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
    sizeBytes: 27141342152,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
  'minimax_h3_image_vae_fp16.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/MiniMax-H3-Image/resolve/main/vae/minimax_h3_image_vae_fp16.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/MiniMax-H3-Image/resolve/master/vae/minimax_h3_image_vae_fp16.safetensors',
    sizeBytes: 1168505312,
    targetDir: 'vae',
    role: '图像解码器 (VAE)',
  },
  'qwen_image_2512_fp8_e4m3fn.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/Qwen-Image_ComfyUI/resolve/master/split_files/diffusion_models/qwen_image_2512_fp8_e4m3fn.safetensors',
    sizeBytes: 20430679144,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen_image_fp8_e4m3fn.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/diffusion_models/qwen_image_fp8_e4m3fn.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/Qwen-Image_ComfyUI/resolve/master/split_files/diffusion_models/qwen_image_fp8_e4m3fn.safetensors',
    sizeBytes: 20430679144,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen_2.5_vl_7b_fp8_scaled.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/Qwen-Image_ComfyUI/resolve/master/split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors',
    sizeBytes: 9384670680,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
  'qwen_image_vae.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI/resolve/main/split_files/vae/qwen_image_vae.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/Qwen-Image_ComfyUI/resolve/master/split_files/vae/qwen_image_vae.safetensors',
    sizeBytes: 253806246,
    targetDir: 'vae',
    role: '图像解码器 (VAE)',
  },
  'z_image_turbo_bf16.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/diffusion_models/z_image_turbo_bf16.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/z_image_turbo/resolve/master/split_files/diffusion_models/z_image_turbo_bf16.safetensors',
    sizeBytes: 12309866400,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'z_image_bf16.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/z_image/resolve/main/split_files/diffusion_models/z_image_bf16.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/z_image/resolve/master/split_files/diffusion_models/z_image_bf16.safetensors',
    sizeBytes: 12309866400,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen_3_4b.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/z_image_turbo/resolve/master/split_files/text_encoders/qwen_3_4b.safetensors',
    sizeBytes: 8044982048,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
  'ae.safetensors': {
    url: 'https://huggingface.co/Comfy-Org/z_image_turbo/resolve/main/split_files/vae/ae.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/Comfy-Org/z_image_turbo/resolve/master/split_files/vae/ae.safetensors',
    sizeBytes: 335304388,
    targetDir: 'vae',
    role: '图像解码器 (VAE)',
  },
  'anima-base-v1.0.safetensors': {
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/diffusion_models/anima-base-v1.0.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/circlestone-labs/Anima/resolve/master/split_files/diffusion_models/anima-base-v1.0.safetensors',
    sizeBytes: 4182218328,
    targetDir: 'diffusion_models',
    role: '主模型 (UNET)',
  },
  'qwen_3_06b_base.safetensors': {
    url: 'https://huggingface.co/circlestone-labs/Anima/resolve/main/split_files/text_encoders/qwen_3_06b_base.safetensors',
    mirrorUrl: 'https://www.modelscope.cn/models/circlestone-labs/Anima/resolve/master/split_files/text_encoders/qwen_3_06b_base.safetensors',
    sizeBytes: 1192135096,
    targetDir: 'text_encoders',
    role: '文本编码器 (CLIP)',
  },
};

const OFFICIAL_IMAGE_PRESET_SPECS = [
  {
    presetId: 'moss-sft-int8',
    label: 'MOSS Image',
    weights: [
      { pool: 'unets', match: /moss_image_sft_(int8|bf16)/i, filename: 'moss_image_sft_int8_convrot.safetensors', targetDir: 'diffusion_models', role: '主模型 (UNET)' },
      { pool: 'clips', match: /qwen3\.5_9b/i, filename: 'qwen3.5_9b_w4a8_gptq.safetensors', targetDir: 'text_encoders', role: '文本编码器 (CLIP)' },
      { pool: 'vaes', match: /flux2-vae/i, filename: 'flux2-vae_small.safetensors', targetDir: 'vae', role: '图像解码器 (VAE)' },
    ],
  },
  {
    presetId: 'h3-image-int8',
    label: 'MiniMax H3 Image',
    weights: [
      { pool: 'unets', match: /minimax_h3_image/i, filename: 'minimax_h3_image_pruned_int8_convrot.safetensors', targetDir: 'diffusion_models', role: '主模型 (UNET)' },
      { pool: 'clips', match: /qwen3vl_32b_minimax_h3/i, filename: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', targetDir: 'text_encoders', role: '文本编码器 (CLIP)' },
      { pool: 'vaes', match: /minimax_h3_image_vae/i, filename: 'minimax_h3_image_vae_fp16.safetensors', targetDir: 'vae', role: '图像解码器 (VAE)' },
    ],
  },
  {
    presetId: 'qwen-image',
    label: 'Qwen-Image',
    weights: [
      { pool: 'unets', match: /qwen[-_]?image(?![-_]?edit|[-_]?2\.1)/i, filename: 'qwen_image_2512_fp8_e4m3fn.safetensors', targetDir: 'diffusion_models', role: '主模型 (UNET)' },
      { pool: 'clips', match: /qwen_?2\.5_?vl_?7b/i, filename: 'qwen_2.5_vl_7b_fp8_scaled.safetensors', targetDir: 'text_encoders', role: '文本编码器 (CLIP)' },
      { pool: 'vaes', match: /qwen_image_vae/i, filename: 'qwen_image_vae.safetensors', targetDir: 'vae', role: '图像解码器 (VAE)' },
    ],
  },
  {
    presetId: 'z-image',
    label: 'Z-Image',
    weights: [
      { pool: 'unets', match: /z[-_]?image/i, filename: 'z_image_turbo_bf16.safetensors', targetDir: 'diffusion_models', role: '主模型 (UNET)' },
      { pool: 'clips', match: /qwen_?3_?4b/i, filename: 'qwen_3_4b.safetensors', targetDir: 'text_encoders', role: '文本编码器 (CLIP)' },
      { pool: 'vaes', match: /(^|[\\/])ae\.safetensors$/i, filename: 'ae.safetensors', targetDir: 'vae', role: '图像解码器 (VAE)' },
    ],
  },
  {
    presetId: 'anima',
    label: 'Anima',
    weights: [
      { pool: 'unets', match: /anima/i, filename: 'anima-base-v1.0.safetensors', targetDir: 'diffusion_models', role: '主模型 (UNET)' },
      { pool: 'clips', match: /qwen_?3_?06b/i, filename: 'qwen_3_06b_base.safetensors', targetDir: 'text_encoders', role: '文本编码器 (CLIP)' },
      { pool: 'vaes', match: /qwen_image_vae/i, filename: 'qwen_image_vae.safetensors', targetDir: 'vae', role: '图像解码器 (VAE)' },
    ],
  },
];

export function resolveOfficialModelCatalogItem(filename, targetDirHint = '', fieldHint = '') {
  const base = path.posix.basename(String(filename || '').replace(/\\/g, '/').trim());
  const cat = Object.hasOwn(CURATED_OFFICIAL_MODELS, base.toLowerCase())
    ? CURATED_OFFICIAL_MODELS[base.toLowerCase()]
    : null;
  const targetDir =
    targetDirHint ||
    cat?.targetDir ||
    (Object.hasOwn(MODEL_FIELD_TO_DIR, fieldHint) ? MODEL_FIELD_TO_DIR[fieldHint] : 'diffusion_models');
  const sizeBytes = cat?.sizeBytes || estimateModelSizeFromFilename(base, targetDir) || null;
  const sizeLabel = sizeBytes ? formatModelBytes(sizeBytes) : null;
  const role =
    cat?.role ||
    (targetDir === 'text_encoders' || targetDir === 'clip'
      ? '文本编码器 (CLIP)'
      : targetDir === 'vae'
        ? '图像解码器 (VAE)'
        : targetDir === 'loras'
          ? 'LoRA 权重'
          : '主模型 (UNET)');
  const query = encodeURIComponent(base.replace(MODEL_EXT_RE, ''));
  return {
    filename: base,
    targetDir,
    role,
    url: cat?.url || null,
    mirrorUrl: cat?.mirrorUrl || null,
    sizeBytes,
    sizeLabel,
    modelScopeSearchUrl: 'https://www.modelscope.cn/search?search=' + query,
    huggingFaceSearchUrl: 'https://huggingface.co/models?search=' + query,
  };
}

export function resolvePreflightMissingModels(rawMissingList = []) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(rawMissingList) ? rawMissingList : []) {
    const base = path.posix.basename(String(item?.filename || item?.rawRef || '').replace(/\\/g, '/').trim());
    if (!base) continue;
    const info = resolveOfficialModelCatalogItem(base, item?.targetDir || '', item?.field || '');
    const key = `${info.targetDir}/${info.filename}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...info,
      nodeId: item?.nodeId || '',
      nodeType: item?.nodeType || '',
      field: item?.field || '',
      rawRef: item?.rawRef || base,
    });
  }
  return out;
}

export function getBuiltInImagePresetReadiness(availableModels = {}) {
  const pools = {
    unets: Array.isArray(availableModels?.unets) ? availableModels.unets : [],
    clips: Array.isArray(availableModels?.clips) ? availableModels.clips : [],
    vaes: Array.isArray(availableModels?.vaes) ? availableModels.vaes : [],
  };
  const result = {};
  for (const spec of OFFICIAL_IMAGE_PRESET_SPECS) {
    const missing = [];
    for (const w of spec.weights) {
      const list = pools[w.pool] || [];
      if (!list.some((item) => w.match.test(String(item || '')))) {
        const info = resolveOfficialModelCatalogItem(w.filename, w.targetDir);
        missing.push({ ...info, role: w.role });
      }
    }
    const totalMissingBytes = missing.reduce((acc, m) => acc + (m.sizeBytes || 0), 0);
    result[spec.presetId] = {
      presetId: spec.presetId,
      label: spec.label,
      ready: missing.length === 0,
      missing,
      totalMissingBytes,
      totalMissingSizeLabel: totalMissingBytes > 0 ? formatModelBytes(totalMissingBytes) : null,
    };
  }
  return result;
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
  if (Object.hasOwn(CURATED_EXACT_MAP,cls)) return CURATED_EXACT_MAP[cls];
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

const aliases = {text_encoders:['clip'], diffusion_models:['unet'], clip:['text_encoders'], unet:['diffusion_models']};
const normalized = s => String(s).replace(/\\/g,'/').replace(/^\.\//,'');
export function modelRoots() {
  return [...new Set([STUDIO_CONFIG.modelsRoot,STUDIO_CONFIG.comfyDir && path.join(STUDIO_CONFIG.comfyDir,'models'),
    ...(STUDIO_CONFIG.sharedRoots || []),...(process.env.QIYU_EXTRA_MODEL_ROOTS||'').split(path.delimiter)].filter(Boolean).map(d=>path.resolve(d)))];
}
export function modelRefs(graph,embedded = []) {
  const refs=[];
  for(const [id,node] of Object.entries(graph||{}))for(const [field,value] of Object.entries(node?.inputs||{})){
    if(typeof value!=='string'||!MODEL_EXT_RE.test(value))continue;
    const filename=path.posix.basename(normalized(value));
    const info=embedded.find(m=>m?.name && normalized(m.name).split('/').pop().toLowerCase()===filename.toLowerCase());
    const targetDir = (/^[\w-]+$/.test(info?.directory||'')?info.directory:null) ||
      (Object.hasOwn(MODEL_FIELD_TO_DIR,field)?MODEL_FIELD_TO_DIR[field]:'diffusion_models');
    refs.push({id,field,filename,targetDir,rawRef:value,url:info?.url||null,
      sha256:/^[a-f0-9]{64}$/i.test(info?.sha256||info?.hash||'')?String(info.sha256||info.hash).toLowerCase():undefined});
  }
  return refs;
}
async function localCandidates(refs) {
  const result=new Map(), roots=modelRoots();
  for(const category of new Set(refs.map(r=>r.targetDir))){
    const files=[],seen=new Set();
    const walk=async(dir,sub,depth)=>{
      if(depth>8||files.length>=30000)return;
      for(const entry of await fs.promises.readdir(dir,{withFileTypes:true}).catch(()=>[])){
        const full=path.join(dir,entry.name),name=sub+entry.name;
        if(entry.isDirectory())await walk(full,name+'/',depth+1);
        else if(entry.isFile()&&MODEL_EXT_RE.test(entry.name)&&!seen.has(full)){
          seen.add(full); files.push({full,name,base:entry.name.toLowerCase()});
        }
      }
    };
    for(const root of roots)for(const key of new Set([category,...(aliases[category]||[]),...((STUDIO_CONFIG.sharedLibraries||[]).find(l=>l.root===root)?.folders[category]||[])]))await walk(path.join(root,key),'',0);
    result.set(category,files);
  }
  return result;
}
export async function hashFile(file){
 const h=createHash('sha256');
 for await (const chunk of fs.createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
export async function inspectWorkflowDeps(workflow, comfyBridge,{quick=false}={}) {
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
  const canInstallLocally = Boolean(!STUDIO_CONFIG.externalOnly && isLocal && customNodesDir && fs.existsSync(STUDIO_CONFIG.comfyDir));

  // 1. Check missing custom nodes against connected ComfyUI
  const missingNodes = [], uncheckedNodes = [], definitions = new Map();
  const endpoint=comfyBridge?.baseUrl;
  if (comfyConnected) {
    const headers = comfyBridge.getRequestHeaders ? comfyBridge.getRequestHeaders() : {};
    const timeoutMs = comfyBridge.mode === 'cloud' ? 7000 : 3500;
    for (let i = 0; i < types.length; i += 8) {
      const batch = types.slice(i, i + 8);
      await Promise.all(
        batch.map(async (cls) => {
          if (cls==='.'||cls==='..'||cls.length>300) {uncheckedNodes.push(cls); return}
          try {
            const r = await fetch(`${endpoint}/object_info/${encodeURIComponent(cls)}`, {
              headers,
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (r.ok) {
              const data = await r.json();
              if (!data || typeof data!=='object'||Array.isArray(data)) {uncheckedNodes.push(cls);return}
              if (Object.hasOwn(data,cls)&&data[cls]) {definitions.set(cls,data[cls]);return}
              missingNodes.push(cls);
            } else uncheckedNodes.push(cls);
          } catch {
            uncheckedNodes.push(cls);
          }
        })
      );
    }
  }

  if (!comfyConnected) uncheckedNodes.push(...types);
  if(endpoint!==comfyBridge?.baseUrl)throw Error('引擎已切换，请重新检查');
  // 2. Map missing nodes to GitHub plugin repos
  const managerMap = missingNodes.some(n=>!resolveRepoForClass(n)) && !quick ? await getManagerNodeMap() : new Map();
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
  const bySource=new Map();
  for(const type of types){
    const repoUrl=resolveRepoForClass(type,managerMap);
    if(!repoUrl)continue;
    if(!bySource.has(repoUrl))bySource.set(repoUrl,{repoName:extractRepoName(repoUrl),repoUrl,nodes:[]});
    bySource.get(repoUrl).nodes.push(type);
  }

  // 3. Detect referenced model weights & check if installed locally or in ComfyUI availableModels
  const refs=modelRefs(graph,workflow?.embeddedModels), matches=[], uncertainModels=[];
  const local=isLocal?await localCandidates(refs):new Map();
  const missingModelsMap=new Map();
  for(const ref of refs){
    const {filename:base,rawRef:val,targetDir,id,field}=ref;
    const key=JSON.stringify([targetDir,val]);
    const input=definitions.get(graph[id].class_type)?.input;
    const spec=input?.required?.[field]||input?.optional?.[field];
    const choices=Array.isArray(spec?.[0])?spec[0]:spec?.[1]?.options;
    const live=Array.isArray(choices)?choices.filter(x=>typeof x==='string'):null;
    const files=local.get(targetDir)||[];
    const exact=files.filter(f=>f.base===base.toLowerCase());
    const tokens=base.toLowerCase().replace(MODEL_EXT_RE,'').split(/\W+|_/).filter(x=>x.length>3);
    const candidates=(live?.length?live:files.map(f=>f.name)).filter(x=>MODEL_EXT_RE.test(x));
    const comparable=x=>normalized(x).split('/').pop().toLowerCase()===base.toLowerCase();
    const close=[...new Set([...candidates.filter(comparable),...candidates.filter(x=>tokens.some(t=>x.toLowerCase().includes(t))),...candidates])].filter(x=>x!==val).slice(0,128);
    const visible=live?.includes(val);
    const exactDisk=exact.filter(f=>f.name===normalized(val));
    let mismatch=false;
    if(ref.sha256 && exactDisk.length===1 && !quick){
      mismatch=await hashFile(exactDisk[0].full)!==ref.sha256;
    }
    const state=ref.sha256 && (quick||exactDisk.length!==1)?'unverified':mismatch?'hash_mismatch':isLocal&&exactDisk.length>1?'ambiguous':visible?'ready':
      live?'missing':exactDisk.length?'on_disk':'unverified';
    const candidateDetails = close.slice(0, 32).map((cand) => {
      const sameFile = comparable(cand);
      const tokenHit = !sameFile && tokens.some((t) => cand.toLowerCase().includes(t));
      return {
        value: cand,
        reason: sameFile ? 'same_filename' : tokenHit ? 'similar_token' : 'same_category',
        note: sameFile
          ? '子目录同名文件 · 文件名完全一致，优先推荐选用'
          : tokenHit
            ? '名称包含相同关键词 · 版本或量化规格可能不同，替换前请确认节点兼容性'
            : '同分类目录其他权重 · 仅作手动替换备选',
      };
    });
    const match={...ref,state,candidates:close,candidateDetails,locations:exact.map(f=>f.full).slice(0,8)};
    matches.push(match);
    if(state==='ready')continue;
    if(!live||state==='unverified'||state==='ambiguous'||mismatch)uncertainModels.push(val);
    if((!live && exactDisk.length)||(visible&&state==='unverified')||state==='ambiguous'||mismatch||missingModelsMap.has(key))continue;
    const query=encodeURIComponent(base.replace(MODEL_EXT_RE,''));
    missingModelsMap.set(key,{...match,modelScopeSearchUrl:'https://www.modelscope.cn/search?search='+query,
      huggingFaceSearchUrl:'https://huggingface.co/models?search='+query});
  }
  const rawMissingModels = Array.from(missingModelsMap.values());
  const managerModelMap = rawMissingModels.length > 0 && !quick ? await getManagerModelMap() : new Map();

  // Enrich each missing model with 3-tier size resolution (exact HEAD/Range -> official catalog -> parameter estimate)
  const missingModels = await Promise.all(
    rawMissingModels.map(async (item) => {
      const curated = CURATED_OFFICIAL_MODELS[item.filename.toLowerCase()] || null;
      const cat = managerModelMap.get(item.filename.toLowerCase()) || curated || null;
      const resolvedUrl = item.url || cat?.url || null;
      const mirrorUrl = curated?.mirrorUrl || null;

      let sizeBytes = null;
      let sizeSource = 'unknown';

      if (resolvedUrl && !quick && !item.url) {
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
        mirrorUrl,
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
    comfyConnected, uncheckedNodes, uncertainModels, matches,
    verified:comfyConnected && !uncheckedNodes.length && !missingNodes.length && !uncertainModels.length && !missingModels.length,
    isLocal,
    canInstallLocally,
    comfyDir: STUDIO_CONFIG.comfyDir || '',
    modelsRoot: STUDIO_CONFIG.modelsRoot || (STUDIO_CONFIG.comfyDir ? path.join(STUDIO_CONFIG.comfyDir, 'models') : ''),
    missingNodes,
    missingPlugins, sources:[...bySource.values()],
    unmappedNodes,
    missingModels,
    totalMissingModelBytes,
    totalMissingModelSizeLabel,
    unknownModelSizeCount,
    hasEstimatedModelSizes,
  };
}

export async function installComfyPlugins(repoUrls = [], run=execFileAsync, progress=()=>{}, sources=null) {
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
    if (!/^[\w-][\w.-]*[\w-]$|^[\w-]$/.test(repoName)||repoUrl.includes('/../')) throw Error('插件目录名无效');
    const via=cloneUrl(repoUrl,sources);
    const activeDir=path.join(customNodesDir,repoName);
    const destDir=fs.existsSync(activeDir)?activeDir:activeDir+'.qiyu.disabled';
    progress(repoName,'files');

    try {
      let cloned = false;
      if (fs.existsSync(destDir)) {
        if(fs.lstatSync(destDir).isSymbolicLink()||!fs.statSync(destDir).isDirectory())throw Error('插件路径冲突，请手动检查');
        const origin=await run('git',['-C',destDir,'remote','get-url','origin'],{timeout:10000,windowsHide:true}).catch(()=>null);
        const canon=s=>String(s||'').trim().replace(/\.git$/i,'').toLowerCase();
        if(!origin||canon(origin.stdout)!==canon(repoUrl))throw Error('同名目录来源不同或无法验证，已保留原目录');
      }
      if (!fs.existsSync(destDir)) {
        await run('git', ['clone', '--depth', '1', via, destDir], {
          ...(via!==repoUrl?{env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}}:{}),
          timeout: 180000,
          windowsHide: true,
        });
        if(via!==repoUrl)await run('git',['-C',destDir,'remote','set-url','origin',repoUrl],{timeout:10000,windowsHide:true});
        cloned = true;
      }

      const reqFile = path.join(destDir, 'requirements.txt');
      let pipNote = '';
      if(!fs.existsSync(path.join(destDir,'__init__.py'))) throw Error('仓库不含插件入口，请核对来源或手动安装');
      if (fs.existsSync(reqFile)) {
        try {
          progress(repoName,'dependencies');
          if(!path.isAbsolute(STUDIO_CONFIG.pythonExe)||!fs.existsSync(STUDIO_CONFIG.pythonExe))throw Error('python');
          if(fs.lstatSync(reqFile).isSymbolicLink())throw Error('requirements');
          const py=STUDIO_CONFIG.pythonExe;
          const {stdout}=await run(py,['-I','-m','pip','list','--format=json','--disable-pip-version-check'],{windowsHide:true,timeout:30000,maxBuffer:4*1024*1024});
          const pins=JSON.parse(stdout).filter(p=>/^[a-zA-Z0-9_.-]+$/.test(p.name)&&/^[a-zA-Z0-9_.!+-]+$/.test(p.version)).map(p=>p.name+'=='+p.version);
          const constraints=path.join(os.tmpdir(),'qiyu-pins-'+randomUUID()+'.txt');
          await fs.promises.writeFile(constraints,pins.join('\n'),{flag:'wx'});
          try {
            await run(py,['-I','-m','pip','install',...(sourceUrl(sources,'pip')?['--index-url',sourceUrl(sources,'pip')]:[]),'-c',constraints,'-r',reqFile,'--disable-pip-version-check','--no-input'],{
              cwd:destDir,timeout:240000,windowsHide:true
            });
          }finally{await fs.promises.unlink(constraints).catch(()=>{})}
          pipNote = '，依赖已安装';
        } catch (pipErr) {
          const errOut = String((pipErr?.stderr || '') + '\n' + (pipErr?.stdout || ''));
          const pkgMatches = new Set();
          for (const re of [
            /No matching distribution found for ([\w.-]+)/gi,
            /Could not find a version that satisfies the requirement ([\w.-]+)/gi,
            /Building wheel for ([\w.-]+)[^\n]*error/gi,
            /Failed building wheel for ([\w.-]+)/gi,
            /Cannot install ([\w.,\s-]+?)(?:because|\n|$)/gi,
          ]) {
            let m;
            while ((m = re.exec(errOut)) !== null) {
              for (const tok of String(m[1] || '').split(/[,;\s]+/)) {
                const cleanPkg = tok.replace(/[=<>!~].*$/, '').trim();
                if (/^[a-zA-Z0-9_.-]{2,60}$/.test(cleanPkg) && !/^(and|or)$/i.test(cleanPkg)) pkgMatches.add(cleanPkg);
              }
            }
          }
          if (!pkgMatches.size) {
            try {
              const reqLines = fs.readFileSync(reqFile, 'utf8').split(/\r?\n/);
              for (const ln of reqLines) {
                const cleanLn = ln.split('#')[0].trim();
                const m = /^([a-zA-Z0-9_.-]+)/.exec(cleanLn);
                if (m) pkgMatches.add(m[1]);
              }
            } catch {}
          }
          const failedPackages = [...pkgMatches].slice(0, 6);
          const pkgLabel = failedPackages.length ? `（涉及依赖：${failedPackages.join('、')}）` : '';
          const conflict = /ResolutionImpossible|conflicting dependencies|dependency conflict/i.test(errOut);
          results.push({
            repoUrl,
            repoName,
            status: 'dependency_failed',
            failedPackages,
            remediation:
              pipErr.message === 'python'
                ? '请在「环境设置」重新识别整合包 Python 路径后再点击「重试依赖」。'
                : conflict
                  ? '为保护你现有的整合包不炸环境，已阻止修改原有核心依赖版本。建议更换兼容版本插件。'
                  : '插件代码已下载保留，无需重新克隆。可在「环境设置 → 下载来源」切换国内 PyPI 镜像后点击「重试依赖」。',
            message:
              pipErr.message === 'python'
                ? '插件代码已下载，但未找到该实例的 Python 解释器，请先绑定环境'
                : conflict
                  ? `插件依赖与现有环境版本冲突${pkgLabel}，已保护原环境未强制覆盖`
                  : pipErr.killed
                    ? `插件代码已下载，但安装依赖超时${pkgLabel}，请切换 PyPI 镜像后点击「重试依赖」`
                    : `插件代码已下载，Python 依赖安装未完成${pkgLabel}`,
          });
          continue;
        }
      }

      if(destDir!==activeDir){
        if(fs.existsSync(activeDir))throw Error('插件路径冲突，已保留现有目录');
        await fs.promises.rename(destDir,activeDir);
      }
      results.push({
        repoUrl,
        repoName,
        status:'pending_restart',
        message: cloned ? `已克隆到 custom_nodes/${repoName}${pipNote}` : `目录已存在${pipNote}`,
      });
    } catch (err) {
      results.push({
        repoUrl,
        repoName,
        status: 'failed',
        message: err.code==='ENOENT' && err.path==='git'?'未找到 Git，请先检查本地环境中的 Git 和 PATH':/^(同名目录|插件路径|仓库不含)/.test(err.message)?err.message:'下载插件失败，请检查 Git、网络及目录权限',
      });
    }
  }

  return { ok: results.length>0 && results.every((r) => r.status === 'pending_restart'), results };
}

export function partialDownloadPath(destination, url, sha256, exclusive = true) {
  const marker = exclusive ? '.' + createHash('sha256')
    .update(JSON.stringify([String(url).trim(), sha256 || ''])).digest('hex').slice(0,18) : '';
  return destination + '.qiyu' + marker + '.part';
}

export async function downloadModelFile({ url, filename, targetDir = 'diffusion_models', resume = true, signal, onProgress, sha256, exclusive=false }) {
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
  const partPath = resume ? partialDownloadPath(destPath, cleanUrl, sha256, exclusive) : `${destPath}.${randomUUID()}.part`;

  if(exclusive && fs.existsSync(destPath))throw Error('同名文件已存在，已保留原文件');
  if(fs.existsSync(partPath)&&fs.lstatSync(partPath).isSymbolicLink())throw Error('临时文件路径异常');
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
      signal: signal || AbortSignal.timeout(30 * 60 * 1000),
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
    if (/(text\/html|application\/json|text\/plain)/i.test(res.headers.get('content-type') || '')) {
      discardPart = true;
      throw Error('下载地址返回网页，请检查模型直链');
    }
    const range=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(res.headers.get('content-range')||'');
    if (res.status===206 && (range ? Number(range[1])!==resumedFromBytes : exclusive)) {
      discardPart=true; throw Error('续传区间不符，请重新下载');
    }
    const total=Number(range?.[3]||0)||(Number(res.headers.get('content-length')||0)+resumedFromBytes);
    let loaded=resumedFromBytes;
    onProgress?.(loaded,total);
    const meter=new Transform({transform(chunk,enc,next){loaded+=chunk.length;onProgress?.(loaded,total);next(null,chunk)}});
    await pipeline(res.body,meter,fs.createWriteStream(partPath,{flags:writeFlags}),{signal});
    if(total>resumedFromBytes&&total!==loaded)throw Error('下载长度不符，可继续下载');
    bytes = fs.statSync(partPath).size;
    if (!bytes) {
      discardPart = true;
      throw Error('下载文件为空');
    }
    if (sha256) {
      const actualHash = await hashFile(partPath);
      const expectedHash = sha256.toLowerCase();
      if (actualHash !== expectedHash) {
        discardPart = true;
        const mismatchErr = new Error(
          `文件 SHA-256 校验未通过（实际 ${actualHash.slice(0, 12)}… ≠ 预期 ${expectedHash.slice(0, 12)}…），异常文件已拦截未入库，请修改校验值或更换直链`,
        );
        mismatchErr.errorKind = 'hash_mismatch';
        throw mismatchErr;
      }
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
    signal?.throwIfAborted();
    if(exclusive) { try{await fs.promises.link(partPath,destPath)}catch(e){if(!['EPERM','ENOTSUP','EOPNOTSUPP'].includes(e.code))throw e;await fs.promises.copyFile(partPath,destPath,fs.constants.COPYFILE_EXCL)}fs.unlinkSync(partPath) }
    else fs.renameSync(partPath, destPath);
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
