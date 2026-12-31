import { validateOutput } from './validateOutput.js';
/**
 * Unified External Commercial Image & Video Generation API Service.
 * Zero extra npm dependencies — uses native Node 20 fetch, node:crypto (HS256 JWT), and sharp.
 *
 * Supported protocols:
 *  1. openai_compat   — OpenAI / New-API / One-API / SiliconFlow / 302.ai / DMXAPI relays
 *  2. volcengine_ark  — Volcengine Ark (即梦 Seedream image + Seedance video)
 *  3. kling           — Kling AI (可灵 official AK/SK JWT or relay Bearer)
 *  4. dashscope_wan   — Aliyun DashScope (阿里百炼 / 通义万相 Wanx & Wan2.1/2.2)
 *  5. minimax_hailuo  — MiniMax Hailuo (海螺 image-01 & Hailuo video)
 *  6. gemini          — Google Gemini (Nano Banana image, Imagen, Veo video — official & relays)
 *  7. tela            — sfumato-ai/tela bare-metal C++20/CUDA H3 engine (`tela serve`)
 */
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  isQutuVideo,
  isQutuKling,
  isDirectMultipartVideo,
  effectiveVideoFormat,
  isPrivateOrLocalUrl,
  directVideoBody,
  qutuOrigin,
  usesImageArray,
  qutuBody,
  qutuMinimum,
  temporaryImages,
} from './qutuVideo.js';
import { v4 as uuidv4 } from 'uuid';
import { advertisedLimit, modelLimit, videoEntry, videoCapabilities, imageCapabilities } from './modelDuration.js';
import { alignH3Frames, resolveDimensions } from './workflowBuilder.js';

export const MEDIA_API_PROTOCOLS = [
  { id: 'tela', label: 'Tela 极速 H3 引擎 (sfumato-ai/tela)', desc: 'C++20/CUDA 裸金属 MiniMax-H3 引擎（tela serve，本地可免 Key，比 ComfyUI 快 ~81%）' },
  { id: 'openai_compat', label: 'OpenAI / 通用中转站', desc: '兼容 New-API / One-API / 硅基流动 / 302.ai / OpenAI 等通用接口' },
  { id: 'volcengine_ark', label: '火山方舟 · 即梦 (Seedream / Seedance)', desc: '字节火山引擎方舟原生生图与生视频协议' },
  { id: 'kling', label: '可灵 Kling (官方 / 中转)', desc: '支持官方 AccessKey+SecretKey JWT 签发或中转 Bearer Key' },
  { id: 'dashscope_wan', label: '阿里百炼 · 通义万相 (Wan)', desc: '阿里云 DashScope 万相异步文生图 / 图生视频 / 文生视频' },
  { id: 'minimax_hailuo', label: 'MiniMax 海螺 (Hailuo)', desc: 'MiniMax 官方 Image-01 与海螺视频生成协议' },
  { id: 'gemini', label: 'Google Gemini (Nano Banana / Veo)', desc: '支持官方或反代中转 Nano Banana 生图、Imagen 与 Veo 视频' },
];

export const MEDIA_API_PRESETS = [
  {
    key: 'tela',
    name: 'Tela 极速 H3 引擎',
    protocol: 'tela',
    baseUrl: 'http://127.0.0.1:8765/v1',
    keyHint: '本地 tela serve 可留空；若启动带 --api-key 再填写',
    optionalApiKey: true,
    imageModels: [
      { id: 'tela-h3-image', label: 'Tela MiniMax-H3 生图' },
      { id: 'tela-h3-image-4k', label: 'Tela H3 高清生图 (4MP+)' },
    ],
    videoModels: [
      { id: 'tela-h3-ref2va', label: 'Tela H3 Ref2VA (多图+音画)' },
      { id: 'tela-h3-fl2va', label: 'Tela H3 FL2VA (文生/首尾帧)' },
      { id: 'tela-h3-relayvsr', label: 'Tela H3 + RelayVSR 2× 超分' },
    ],
  },
  {
    key: 'openai_relay',
    name: '通用中转站 (OpenAI 兼容)',
    protocol: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    keyHint: 'sk-...',
    imageModels: [
      { id: 'gpt-image-1', label: 'GPT-Image-1' },
      { id: 'flux-kontext-pro', label: 'Flux Kontext Pro' },
      { id: 'gemini-2.5-flash-image', label: 'Nano Banana (中转)' },
    ],
    videoModels: [
      { id: 'sora-2', label: 'Sora 2' },
      { id: 'veo3', label: 'Veo 3 (中转)' },
      { id: 'kling-v2-master', label: '可灵 2.0 (中转)' },
    ],
  },
  {
    key: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    protocol: 'openai_compat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyHint: 'sk-...',
    imageModels: [
      { id: 'Kwai-Kolors/Kolors', label: '可图 Kolors' },
      { id: 'black-forest-labs/FLUX.1-schnell', label: 'FLUX.1 Schnell' },
      { id: 'Qwen/Qwen-Image', label: 'Qwen-Image' },
    ],
    videoModels: [
      { id: 'Wan-AI/Wan2.1-T2V-14B', label: 'Wan2.1 T2V 14B' },
      { id: 'Wan-AI/Wan2.1-I2V-14B-720P', label: 'Wan2.1 I2V 720P' },
    ],
  },
  {
    key: 'volcengine_ark',
    name: '火山方舟 · 即梦',
    protocol: 'volcengine_ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyHint: '方舟 API Key',
    imageModels: [
      { id: 'doubao-seedream-3-0-t2i-250415', label: '即梦 Seedream 3.0' },
      { id: 'doubao-seedream-4-0-250828', label: '即梦 Seedream 4.0' },
    ],
    videoModels: [
      { id: 'doubao-seedance-1-0-pro-250528', label: '即梦 Seedance 1.0 Pro' },
      { id: 'doubao-seedance-1-0-lite-t2v-250428', label: '即梦 Seedance 1.0 Lite' },
    ],
  },
  {
    key: 'kling',
    name: '可灵 Kling',
    protocol: 'kling',
    baseUrl: 'https://api-beijing.klingai.com',
    keyHint: '官方 AccessKey（配 SecretKey）或中转 Bearer Key',
    needsSecretKey: true,
    imageModels: [
      { id: 'kling-v2', label: '可灵图片 2.0' },
      { id: 'kling-v1-5', label: '可灵图片 1.5' },
    ],
    videoModels: [
      { id: 'kling-v2-master', label: '可灵 2.0 Master' },
      { id: 'kling-v2-1', label: '可灵 2.1' },
      { id: 'kling-v1-6', label: '可灵 1.6' },
    ],
  },
  {
    key: 'dashscope_wan',
    name: '阿里百炼 · 通义万相',
    protocol: 'dashscope_wan',
    baseUrl: 'https://dashscope.aliyuncs.com',
    keyHint: 'sk-...',
    imageModels: [
      { id: 'wanx2.1-t2i-turbo', label: '万相 2.1 Turbo 生图' },
      { id: 'wanx2.1-t2i-plus', label: '万相 2.1 Plus 生图' },
    ],
    videoModels: [
      { id: 'wanx2.1-t2v-turbo', label: '万相 2.1 文生视频' },
      { id: 'wanx2.1-i2v-turbo', label: '万相 2.1 图生视频' },
      { id: 'wan2.2-t2v-plus', label: '万相 2.2 Plus' },
    ],
  },
  {
    key: 'minimax_hailuo',
    name: 'MiniMax 海螺',
    protocol: 'minimax_hailuo',
    baseUrl: 'https://api.minimaxi.com',
    keyHint: 'MiniMax API Key',
    imageModels: [{ id: 'image-01', label: 'MiniMax Image-01' }],
    videoModels: [
      { id: 'MiniMax-Hailuo-02', label: '海螺 Hailuo-02' },
      { id: 'T2V-01-Director', label: '海螺 T2V-01 导演版' },
      { id: 'I2V-01-Director', label: '海螺 I2V-01 导演版' },
    ],
  },
  {
    key: 'gemini',
    name: 'Google Gemini (Nano Banana / Veo)',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    keyHint: 'AIza... 或中转 Key',
    imageModels: [
      { id: 'gemini-2.5-flash-image', label: 'Nano Banana (2.5 Flash Image)' },
      { id: 'gemini-3.1-flash-image-preview', label: 'Nano Banana 2 (3.1 Flash)' },
      { id: 'gemini-3-pro-image-preview', label: 'Nano Banana Pro' },
      { id: 'imagen-3.0-generate-002', label: 'Imagen 3' },
    ],
    videoModels: [
      { id: 'veo-3.0-generate-001', label: 'Google Veo 3' },
      { id: 'veo-2.0-generate-001', label: 'Google Veo 2' },
    ],
  },
];

export function isExternalApiPreset(modelPreset) {
  return typeof modelPreset === 'string' && modelPreset.startsWith('api:');
}

export function parseExternalApiPreset(modelPreset) {
  if (!isExternalApiPreset(modelPreset)) return null;
  const rest = modelPreset.slice(4);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep >= rest.length - 1) return null;
  return {
    providerId: rest.slice(0, sep),
    modelId: rest.slice(sep + 1),
  };
}

function cleanBaseUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export function resolveCompatBase(raw) {
  const cleaned = cleanBaseUrl(raw);
  if (!cleaned) return '';
  const qOrigin = qutuOrigin(cleaned);
  if (qOrigin) return `${qOrigin}/v1`;
  try {
    const u = new URL(cleaned);
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.pathname === '' || u.pathname === '/')) {
      return `${u.origin}/v1`;
    }
  } catch {
    // keep cleaned string
  }
  return cleaned;
}

function normalizeExtraHeaders(extraHeaders) {
  if (!extraHeaders || typeof extraHeaders !== 'object' || Array.isArray(extraHeaders)) return {};
  const out = {};
  for (const [k, v] of Object.entries(extraHeaders)) {
    const key = String(k || '').trim();
    if (!key || v === undefined || v === null) continue;
    out[key] = String(v);
  }
  return out;
}

function base64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function signKlingJwt(accessKey, secretKey) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ iss: String(accessKey).trim(), exp: now + 1800, nbf: now - 5 }));
  const sig = crypto
    .createHmac('sha256', String(secretKey).trim())
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64Url(sig)}`;
}

export function protocolAllowsEmptyKey(protocol) {
  return protocol === 'tela';
}

export function isLocalLoopbackUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

// Only external API jobs may exceed the local ComfyUI / loopback Tela limit.
export function normalizedVideoSpec(spec, provider, modelId = parseExternalApiPreset(spec.modelPreset)?.modelId) {
  if ((spec.kind && spec.kind !== 'video') || spec.duration == null) return spec;
  const entry = videoEntry(provider?.videoModels?.find(m => m.id === modelId)||{id:modelId});
  if(entry?.modes?.length&&spec.mode&&!entry.modes.includes(spec.mode))throw Error('模型不支持所选生成模式');
  if(!isQutuVideo(provider,modelId)&&entry?.maxReferences!=null&&new Set([spec.firstFrameUrl,spec.lastFrameUrl,...(spec.refImageUrls||[])].filter(Boolean)).size>entry.maxReferences)throw Error('超过模型参考图上限 '+entry.maxReferences);
  if(entry?.resolutions?.length&&!entry.resolutions.includes(spec.resolution))spec={...spec,resolution:entry.resolutions[0]};
  const limit = provider && !isLocalTelaProvider(provider) ? modelLimit(modelId, entry, spec.resolution) ?? 60 : 15;
  const kling = isQutuKling(provider, modelId);
  const value = Math.round(Number(spec.duration));
  if ((kling || (modelId === 'qm-kling-4.5-480p-30s' && qutuOrigin(provider?.baseUrl))) && value < 4)
    throw Error('趣途此模型最短 4 秒，请调整单镜时长');
  if (isQutuVideo(provider, modelId) && value < qutuMinimum(modelId, provider)) {
    throw Error('趣途此模型最短 '+qutuMinimum(modelId, provider)+' 秒，请调整单镜时长');
  }
  if (entry?.minDurationSec > 1 && value < entry.minDurationSec) {
    throw Error('此模型最短 ' + entry.minDurationSec + ' 秒，请调整单镜时长');
  }
  const duration = Number.isFinite(value) ? Math.max(1, Math.min(limit, value)) : 5;
  return kling ? { ...spec, resolution:'480P', duration:Math.min(30,duration) } : { ...spec, duration };
}

export function isLocalTelaProvider(provider) {
  return provider?.protocol === 'tela' && isLocalLoopbackUrl(provider?.baseUrl);
}

export function normalizeTelaEndpoints(rawBaseUrl) {
  const cleaned = cleanBaseUrl(rawBaseUrl || 'http://127.0.0.1:8765/v1');
  if (/\/v1$/i.test(cleaned)) {
    return { apiBase: cleaned, rootBase: cleaned.replace(/\/v1$/i, '') };
  }
  return { apiBase: `${cleaned}/v1`, rootBase: cleaned };
}

function buildAuthHeader(provider) {
  const apiKey = String(provider?.apiKey || '').trim();
  const secretKey = String(provider?.secretKey || '').trim();
  if (provider?.protocol === 'kling' && apiKey && secretKey) {
    return { Authorization: `Bearer ${signKlingJwt(apiKey, secretKey)}` };
  }
  if (provider?.protocol === 'gemini') {
    return apiKey ? { 'x-goog-api-key': apiKey } : {};
  }
  if (provider?.protocol === 'tela') {
    return apiKey ? { Authorization: `Bearer ${apiKey}`, 'x-api-key': apiKey } : {};
  }
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

export async function freeTelaVram(provider) {
  if (!provider || provider.protocol !== 'tela' || !provider.baseUrl) return false;
  const { rootBase } = normalizeTelaEndpoints(provider.baseUrl);
  const headers = { ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  try {
    const res = await fetch(`${rootBase}/free`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function freeLocalTelaProviders(assetStore) {
  const providers = assetStore?.getMediaApiConfig?.()?.providers || [];
  const locals = providers.filter((p) => p.enabled && isLocalTelaProvider(p));
  if (!locals.length) return false;
  let anyFreed = false;
  for (const p of locals) {
    if (await freeTelaVram(p)) anyFreed = true;
  }
  return anyFreed;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('已取消任务'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('已取消任务'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function combineSignal(signal, timeoutMs) {
  const tSig = AbortSignal.timeout(timeoutMs);
  if (!signal) return tSig;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, tSig]);
  return signal;
}

function cleanRelayMessage(message, headers) {
  let result = String(message);
  const pairs = headers instanceof Headers ? headers : Object.entries(headers || {});
  for (const [key, raw] of pairs) {
    if (/^(content-|accept|user-agent)/i.test(key)) continue;
    const value = String(raw).replace(/^Bearer\s+/i,'').trim();
    if (value) result = result.replaceAll(value,'[已隐藏]');
  }
  return result.replace(/Bearer\s+\S+|data:\S+;base64,\S+|\bsk-[\w-]{8,}/gi,'[已隐藏]');
}

// A business error such as model_not_found can also carry HTTP 404.
function missingRoute(err) {
  if (![404,405,501].includes(err.status)) return false;
  const detail = (err.code || '') + ' ' + err.message;
  if (/model|模型|quota|额度|token|permission|鉴权|余额/i.test(detail)) return false;
  return err.status === 405 || /(?:route|path|endpoint)[ _-](?:not[ _-]found|unsupported)|cannot post \/|no \/(?:v1\/)?(?:images|videos?)\b|not found:\s*\/|路由不存在|接口不存在|404 page not found/i.test(detail);
}

// Each dispatch owns its own receipt state, including while several providers poll in parallel.
// A lost response, network timeout or malformed 2xx body cannot prove that an order was rejected.
const submissions = new AsyncLocalStorage();
async function fetchJson(url, options = {}, { timeoutMs = 120000, signal } = {}) {
  signal?.throwIfAborted();
  const submission = options.method === 'POST' && submissions.getStore();
  if (submission) submission.pending = true;
  const res = await fetch(url, {
    ...options,
    signal: combineSignal(signal, timeoutMs),
  });
  const text = await res.text();
  if (res.ok && /^\s*<(?:!doctype\s+html|html\b)/i.test(text)) {
    throw new Error('服务返回了网页。请使用中转站提供的 API 地址，不要粘贴密钥管理页地址。');
  }
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = null;
  }
  if (!res.ok) {
    if (submission && res.status >= 400 && res.status < 500 && ![408,409,425].includes(res.status))
      submission.pending = false;
    const detail =
      json?.error?.message ||
      json?.message ||
      json?.msg ||
      (typeof json?.error === 'string' ? json.error : '') ||
      text ||
      `HTTP ${res.status}`;
    const headers = options.headers;
    const err = new Error('HTTP ' + res.status + ': ' + cleanRelayMessage(detail,headers).slice(0,350));
    err.status = res.status;
    err.code = cleanRelayMessage(json?.error?.code || json?.code || '',headers).slice(0,100);
    const id = json?.request_id || json?.error?.request_id || res.headers?.get?.('x-request-id');
    if (id) err.requestId = cleanRelayMessage(id,headers);
    throw err;
  }
  return json ?? { rawText: text };
}

function resolveSizeForApi(aspect = '16:9', resolution = '1K') {
  const tier = String(resolution || '1K').toUpperCase();
  const scale = tier === '4K' ? 2048 : tier === '2K' ? 1536 : 1024;
  const map = {
    '1:1': [scale, scale],
    '16:9': tier === '4K' ? [2560, 1440] : tier === '2K' ? [1920, 1080] : [1344, 768],
    '9:16': tier === '4K' ? [1440, 2560] : tier === '2K' ? [1080, 1920] : [768, 1344],
    '4:3': tier === '4K' ? [2048, 1536] : tier === '2K' ? [1536, 1152] : [1152, 896],
    '3:4': tier === '4K' ? [1536, 2048] : tier === '2K' ? [1152, 1536] : [896, 1152],
    '21:9': tier === '4K' ? [2560, 1088] : [1536, 640],
    '3:2': tier === '4K' ? [2160, 1440] : [1344, 896],
    '2:3': tier === '4K' ? [1440, 2160] : [896, 1344],
  };
  const [w, h] = map[aspect] || map['16:9'];
  return { width: w, height: h, size: `${w}x${h}`, starSize: `${w}*${h}` };
}

function normalizeAspectRatio(aspect = '16:9') {
  const allowed = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
  return allowed.includes(aspect) ? aspect : '16:9';
}

async function readRefMediaAsBase64(assetStore, url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  if (s.startsWith('data:image/')) {
    const m = s.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    if (!m) return null;
    const buf = Buffer.from(m[2], 'base64');
    return { mime: m[1], b64: m[2], dataUri: s, buffer: buf, filename: 'ref.png' };
  }
  const localPath = assetStore?.resolveMediaPath?.(s);
  if (!localPath || !fs.existsSync(localPath)) return null;
  let buf = await fs.promises.readFile(localPath);
  const ext = path.extname(localPath).toLowerCase();
  let mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  // Keep payload friendly for commercial APIs (<= 8MB & JPEG/PNG)
  if (mime === 'image/webp' || buf.length > 7 * 1024 * 1024) {
    buf = await sharp(buf)
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer();
    mime = 'image/jpeg';
  }
  const b64 = buf.toString('base64');
  return {
    mime,
    b64,
    dataUri: `data:${mime};base64,${b64}`,
    buffer: buf,
    filename: `ref.${mime === 'image/png' ? 'png' : 'jpg'}`,
  };
}

function detectExtFromBuffer(buf, contentType = '', kind = 'image') {
  const ct = String(contentType || '').toLowerCase();
  if (kind === 'video' || ct.includes('video/')) {
    if (ct.includes('webm')) return '.webm';
    return '.mp4';
  }
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (ct.includes('jpeg') || ct.includes('jpg')) return '.jpg';
  if (ct.includes('webp')) return '.webp';
  return kind === 'video' ? '.mp4' : '.png';
}

// A provider may return a signed link on another host. Fetching its contents
// never requires passing the provider's credentials on to that host.
async function downloadOutput(url,provider,signal){
  const timeout=combineSignal(signal,180000);
  if(!provider)return fetch(url,{headers:{},redirect:'follow',signal:timeout});
  const source=new URL(provider.baseUrl);
  let current=new URL(url,source),sendAuth=true;
  for(let hop=0;hop<=10;hop++){
    if(!['http:','https:'].includes(current.protocol) || current.username || current.password)
      throw Error('输出下载地址无效');
    if(current.origin!==source.origin)sendAuth=false;
    const res=await fetch(current.href,{headers:sendAuth?buildAuthHeader(provider):{},redirect:'manual',signal:timeout});
    if(![301,302,303,307,308].includes(res.status))return res;
    const location=res.headers.get('location');
    await res.body?.cancel().catch(()=>{});
    if(!location)throw Error('下载重定向缺少地址');
    current=new URL(location,current);
  }
  throw Error('下载重定向次数过多');
}

function reportedPercent(input){
  if(typeof input!=='number' && typeof input!=='string')return null;
  const value=String(input).trim();
  if(!/^(?:\d+(?:\.\d+)?|\.\d+)\s*%?$/.test(value))return null;
  const pct=Number.parseFloat(value);
  return pct>0&&pct<100?pct:null;
}

async function saveOutputToMedia(assetStore, { url, b64, buffer, provider, kind = 'image', signal }) {
  let outBuf = buffer || null;
  let contentType = '';
  if (!outBuf && b64) {
    const clean = String(b64).replace(/^data:[^;]+;base64,/, '').trim();
    outBuf = Buffer.from(clean, 'base64');
  }
  if (!outBuf && url) {
    const res = await downloadOutput(url,provider,signal);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`下载远端生成结果失败 (HTTP ${res.status}): ${txt.slice(0, 160)}`);
    }
    contentType = res.headers.get('content-type') || '';
    outBuf = Buffer.from(await res.arrayBuffer());
  }
  if (!outBuf?.length) {
    throw new Error('外部 API 返回的媒体文件内容为空或已损坏');
  }

  if (/^(text\/html|application\/(?:json|xml))/i.test(contentType) ||
      /^\s*(?:<|[\[{])/.test(outBuf.subarray(0,128).toString('utf8'))) {
    throw Error('下载结果是网页或错误信息，未保存为媒体文件');
  }
  const ext = detectExtFromBuffer(outBuf, contentType, kind);
  const filename = `api_${kind}_${Date.now()}_${uuidv4().slice(0, 6)}${ext}`;
  const fullPath = path.join(assetStore.mediaDir, filename);
  await fs.promises.mkdir(assetStore.mediaDir, { recursive: true });
  // Do not publish an unverified download into the media library.
  const temp = fullPath + '.part';
  let width, height, meta;
  try {
    signal?.throwIfAborted();
    await fs.promises.writeFile(temp, outBuf, {signal});
    meta = await validateOutput(temp, kind, signal, outBuf);
    width = meta.width;
    height = meta.height;
    if (!width || !height || (kind === 'video' && !(meta.duration > 0))) throw Error('缺少画面或时长');
    signal?.throwIfAborted();
    await fs.promises.rename(temp, fullPath);
  } catch (error) {
    await fs.promises.unlink(temp).catch(()=>{});
    if (signal?.aborted || error.code) throw error;
    throw Error('下载结果校验失败，请检查媒体格式及 FFprobe 是否可用');
  }
  return {
    fullPath,
    mediaMeta: kind === 'video' ? meta : undefined,
    filename,
    url: `/media/${filename}`,
    mediaType: kind === 'video' ? 'video' : 'image',
    width,
    height,
  };
}

function extractImageFromChatResponse(data) {
  const msg = data?.choices?.[0]?.message;
  if (!msg) return null;
  // Standard OpenRouter / One-API images array
  if (Array.isArray(msg.images) && msg.images.length) {
    const first = msg.images[0];
    const url = first?.image_url?.url || first?.url || (typeof first === 'string' ? first : '');
    if (url.startsWith('data:image/')) return { b64: url };
    if (url.startsWith('http')) return { url };
  }
  // Content array (multimodal parts)
  if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part?.type === 'image_url' && part.image_url?.url) {
        const u = part.image_url.url;
        return u.startsWith('data:image/') ? { b64: u } : { url: u };
      }
      if (part?.inline_data?.data || part?.inlineData?.data) {
        return { b64: part.inline_data?.data || part.inlineData?.data };
      }
    }
  }
  const txt = typeof msg.content === 'string' ? msg.content : '';
  const dataUriMatch = txt.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/);
  if (dataUriMatch) return { b64: dataUriMatch[0].replace(/\s+/g, '') };
  const mdImg = txt.match(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/i);
  if (mdImg?.[1]) return { url: mdImg[1] };
  const bareImg = txt.match(/https?:\/\/[^\s"'<>]+?\.(?:png|jpg|jpeg|webp)(?:\?[^\s"'<>]*)?/i);
  if (bareImg?.[0]) return { url: bareImg[0] };
  return null;
}

async function readRefMediaOrUrl(assetStore, url) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s) && !isPrivateOrLocalUrl(s)) {
    return { dataUri: s, isRemote: true, mime: 'image/png', b64: '', buffer: null, filename: 'ref.png' };
  }
  return readRefMediaAsBase64(assetStore, s);
}

// ---------- 1. OpenAI / Relay Compatible ----------
async function runOpenAiCompatImage({ provider, modelId, spec, assetStore, signal, onProgress }) {
  const base = resolveCompatBase(provider.baseUrl);
  const headers = { ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  const refs = [];
  const inputs = [...new Set([spec.firstFrameUrl,...(spec.refImageUrls||[])].filter(Boolean))];
  const declaredMax = provider.imageModels?.find((m) => m.id === modelId)?.maxReferences;
  const maxImageRefs = Math.max(4, declaredMax ?? 8);
  if (inputs.length > maxImageRefs) throw Error(`当前图片模型最多支持 ${maxImageRefs} 张参考图`);
  for (const u of inputs) {
    const r = await readRefMediaOrUrl(assetStore, u);
    if (!r) throw Error("无法读取参考图，未提交生成");
    refs.push(r);
  }
  const { size } = resolveSizeForApi(spec.aspect, spec.resolution);
  const preferChat = /gemini|nano-banana|gpt-4o-image/i.test(modelId);

  const tryChatImage = async () => {
    onProgress?.(null, `调用 ${provider.name} (${modelId}) 多模态生图…`);
    const content = [
      ...refs.map((r) => ({ type: 'image_url', image_url: { url: r.dataUri } })),
      { type: 'text', text: spec.prompt || 'Generate image' },
    ];
    const data = await fetchJson(
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content }],
          modalities: ['image', 'text'],
        }),
      },
      { timeoutMs: 180000, signal }
    );
    const hit = extractImageFromChatResponse(data);
    if (!hit) throw new Error(`模型 ${modelId} 返回了文本但未包含图片数据`);
    onProgress?.(null, '正在保存生成图片到本地…');
    return saveOutputToMedia(assetStore, { ...hit, kind: 'image', signal });
  };

  if (refs.length !== inputs.length) throw Error('参考图读取失败，未提交');
  if (preferChat) return tryChatImage();

  // If binary reference images exist and relay is not TokenGo-style JSON images, try /images/edits first
  const canMultipartEdit = refs.length > 0 && refs.every((r) => r.buffer) && provider.relayStyle !== 'tokengo';
  if (canMultipartEdit) {
    try {
      onProgress?.(null, `调用 ${provider.name} (${modelId}) 图生图接口…`);
      const form = new FormData();
      form.append('model', modelId);
      form.append('prompt', spec.prompt || '');
      form.append('size', size);
      for (const ref of refs) form.append(refs.length>1?'image[]':'image', new Blob([ref.buffer], { type: ref.mime }), ref.filename);
      const data = await fetchJson(
        `${base}/images/edits`,
        { method: 'POST', headers, body: form },
        { timeoutMs: 180000, signal }
      );
      const first = data?.data?.[0];
      if (first?.b64_json || first?.url) {
        onProgress?.(null, '正在保存生成图片到本地…');
        return saveOutputToMedia(assetStore, { b64: first.b64_json, url: first.url, kind: 'image', signal });
      }
      throw Error('编辑接口未返回图片，可能已接单，请先核对渠道记录，未再次提交');
    } catch (err) {
      if (signal?.aborted) throw err;
      if (!missingRoute(err)) throw err;
    }
  }

  onProgress?.(null, `调用 ${provider.name} (${modelId}) 生成图片…`);
  try {
    const body = {
      model: modelId,
      prompt: spec.prompt || '',
      n: 1,
      size,
      ...(refs.length === 1 ? { image: refs[0].dataUri, images: [refs[0].dataUri] } : {}),
      ...(refs.length > 1 ? { image: refs[0].dataUri, images: refs.map((r) => r.dataUri) } : {}),
    };
    const data = await fetchJson(
      `${base}/images/generations`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      },
      { timeoutMs: 180000, signal }
    );
    const first = data?.data?.[0] || data?.images?.[0];
    const b64 = first?.b64_json || first?.base64;
    const url = first?.url || data?.url || data?.result_url || data?.output_url;
    if (!b64 && !url) throw new Error('接口未返回图片 URL 或 Base64 数据');
    onProgress?.(null, '正在保存生成图片到本地…');
    return saveOutputToMedia(assetStore, { b64, url, kind: 'image', signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (missingRoute(err)) {
      return tryChatImage();
    }
    throw err;
  }
}

// Suggest exact IDs from this credential's own model list without guessing paid routes.
function missingVideoMessage(modelId, ids) {
  const family = happyWan.test(modelId)
    ? happyWan
    : /kling/i.test(modelId)
      ? /kling/i
      : /seedance|sd-?2\./i.test(modelId)
        ? /seedance|sd-?2\./i
        : /veo/i.test(modelId)
          ? /veo/i
          : /sora/i.test(modelId)
            ? /sora/i
            : /wan/i.test(modelId)
              ? /wan/i
              : null;
  const validIds = ids.filter((id) => /^[\w./ -]{1,100}$/.test(id));
  let choices = validIds.filter((id) =>
    family?.test(id) || id.endsWith('-' + modelId) || id.endsWith('/' + modelId) || modelId.includes(id)
  );
  if (!choices.length && validIds.length <= 12) choices = validIds;
  choices.sort((a, b) => Number(b.endsWith(modelId)) - Number(a.endsWith(modelId)));
  return '当前密钥的模型列表没有「'+modelId+'」。'+(choices.length?'可选 '+choices.slice(0,5).join('、')+'。':'')+'请拉取模型并在节点重新选择，尚未提交生成';
}

// A relay can return a generic quota message for a request logged as invalid or upstream pool exhaustion.
function klingSubmissionError(err, modelId) {
  if (!err.status) return Error('接口提交结果未知，请先核对渠道任务日志，避免重复扣费');
  const message = String(err.message);
  const id = message.match(/request[ _-]?id\s*[:：]\s*([a-z0-9_-]{6,96})/i)?.[1] || err.requestId;
  const ref = typeof id === 'string' && /^(?!sk-)[\w-]{6,96}$/i.test(id) ? ' (request id: '+id+')' : '';
  let reason = '请求被拒绝，请核对中转站使用日志';
  if (/no access to model|无权访问模型|无权使用该模型/i.test(message)) {
    reason = '渠道拒绝访问模型，请拉取授权模型并核对完整 ID、密钥分组';
  } else if (/账户余额或可用额度不足|insufficient_quota|insufficient (?:balance|quota)/i.test(message)) {
    reason = '接口提示余额或额度不足，原因未确认。请按请求 ID 对照站点使用日志，核对请求参数和可用额度';
  } else if ([400,415,422].includes(err.status) || /请求参数不符合/.test(message)) {
    reason = '请求参数或素材格式未被接受，请检查参考图链接、文件字段和时长';
  } else if (err.status === 401) {
    reason = '认证未通过，请核对渠道和密钥';
  }
  return Object.assign(Error('HTTP '+err.status+' · '+modelId+' · '+reason+'。未自动重试'+ref),{status:err.status});
}

function videoRejection(err, modelId) {
  if (err.status !== 403) return err;
  const detail = String(err.message);
  const id = detail.match(/request[ _-]?id\s*[:：]\s*([a-z0-9_-]{6,96})/i)?.[1] || err.requestId;
  const ref = typeof id === 'string' && /^(?!sk-)[\w-]{6,96}$/i.test(id) ? id : '';
  let hint;
  if (/no access to model|无权访问模型|无权使用该模型/i.test(detail)) {
    hint = '渠道拒绝访问模型「'+modelId+'」。请在「商业 API」拉取模型，核对完整 ID 和密钥分组。';
  } else if (/账户余额或可用额度不足|insufficient_quota|insufficient (?:balance|quota)/i.test(detail)) {
    hint = '接口对「'+modelId+'」返回额度提示，原因未确认。请按请求 ID 核对站点使用日志、参数和可用额度。';
  }
  if (hint) err.message = 'HTTP 403: ' + hint + (ref ? ' (request id: '+ref+')' : '');
  return err;
}

export async function checkVideoAccess(provider,modelId,signal){
  const base = resolveCompatBase(provider.baseUrl);
  const isStrictCatalog = Boolean(qutuOrigin(provider.baseUrl)) || provider.relayStyle === 'newapi' || provider.relayStyle === 'tokengo';
  const headers = {...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider)};
  let entries;
  try {
    entries = await readCompatibleModels(base, headers, 12000, signal);
  } catch (err) {
    signal?.throwIfAborted();
    if (err.status===401 || err.status===403) throw Error('当前渠道无法读取授权模型，请核对 API 地址、密钥及分组。尚未上传素材或提交生成');
    if (!qutuOrigin(provider.baseUrl) && [404,405,501].includes(err.status)) return;
    if (!isStrictCatalog) return;
    throw Error('无法核对模型权限，请稍后在商业 API 中拉取模型。尚未上传素材或提交生成');
  }
  const ids = entries.map(modelName).filter(Boolean);
  if (!ids.includes(modelId)) {
    throw Error(missingVideoMessage(modelId, ids));
  }
}

async function runQutuVideo(ctx){
  const images=temporaryImages();
  try{
    return await pollQutuVideo(ctx,images);
  }catch(err){
    if(typeof err.message==='string'&&/tmp0\.cc/i.test(err.message)&&err.message.includes('https:')){
      throw Error(err.message.replace(/https:\/\/tmp0\.cc\/[^\s"']+/gi,'[临时图片]'));
    }
    throw err;
  }finally{
    if(!await images.close())console.warn('[趣途] 删除临时图未确认，后台将重试，一小时到期');
  }
}
function extractVideoUrlFromPoll(poll) {
  return (
    poll?.video_url ||
    poll?.url ||
    poll?.result_url ||
    poll?.output_url ||
    poll?.output?.video_url ||
    poll?.output?.url ||
    poll?.content?.video_url ||
    poll?.metadata?.video_url ||
    poll?.metadata?.url ||
    poll?.metadata?.content?.video_url ||
    poll?.result?.video_url ||
    poll?.result?.videos?.[0]?.url ||
    poll?.data?.video_url ||
    poll?.data?.url ||
    poll?.data?.result_url ||
    poll?.data?.output?.video_url ||
    poll?.data?.[0]?.url ||
    poll?.videos?.[0]?.url ||
    null
  );
}

function isAllowedContentRedirect(next, jobOrigin) {
  if (next.username || next.password) return false;
  if (next.origin === jobOrigin) return true;
  if (qutuOrigin(jobOrigin) && next.origin === 'https://api.qutuai.xyz') return true;
  return next.protocol === 'https:' && !isPrivateOrLocalUrl(next.href);
}

async function downloadQutuContent(jobUrl,auth,signal,onProgress){
  const jobOrigin = new URL(jobUrl).origin;
  for(let attempt=0;attempt<3;attempt++){
    if(attempt){
      onProgress?.(null,'下载中断，正在重新获取已生成的成片…');
      await sleep(attempt*2000,signal);
    }
    const limit=combineSignal(signal,180000);
    let url=new URL(jobUrl+'/content');
    let forwardAuth=true;
    try{
      for(let hops=0;hops<=4;hops++){
        const res=await fetch(url.href,{headers:forwardAuth?auth:{},signal:limit,redirect:'manual'});
        if([301,302,303,307,308].includes(res.status)){
          await res.body?.cancel().catch(()=>{});
          const location=res.headers.get('location');
          if(!location)break;
          const next=new URL(location,url);
          if(!isAllowedContentRedirect(next, jobOrigin)){
            throw Object.assign(Error('远端返回了不安全的下载地址，已保留原任务'),{permanent:true});
          }
          if(next.origin!==url.origin)forwardAuth=false;
          url=next;
          continue;
        }
        if(!res.ok){
          await res.body?.cancel().catch(()=>{});
          throw Object.assign(Error('视频下载失败 HTTP '+res.status),{permanent:[401,403,404,410].includes(res.status),status:res.status});
        }
        const buffer=Buffer.from(await res.arrayBuffer());
        if(buffer.length>=128&&buffer.toString('ascii',4,8)==='ftyp')return buffer;
        break;
      }
    }catch(err){
      signal?.throwIfAborted();
      if(err.permanent)throw err;
    }
  }
  throw Error('视频已生成，下载未完成。请在队列中继续查询原任务，无需重新生成');
}

async function pollQutuVideo({provider,modelId,spec,assetStore,signal,onProgress,remoteTask,onRemoteTask},images){
  const endpoint = resolveCompatBase(provider.baseUrl) + '/videos';
  const auth=new Headers({...normalizeExtraHeaders(provider.extraHeaders),...buildAuthHeader(provider)});
  auth.delete('content-type');
  auth.delete('content-length');
  let id=remoteTask;
  if(!id){
    const headers=new Headers(auth);
    onProgress?.(null,'正在核对当前密钥的模型权限…');
    await checkVideoAccess(provider,modelId,signal);
    onProgress?.(null,'正在准备参考素材…');
    const body=await qutuBody({...spec,aspect:normalizeAspectRatio(spec.aspect)},modelId,assetStore,headers,signal,images,onProgress,usesImageArray(provider),provider);
    signal?.throwIfAborted();
    onProgress?.(null,'正在提交视频任务…');
    signal?.throwIfAborted();
    let result;
    try {
      result=await fetchJson(endpoint,{method:'POST',headers,body,redirect:'error'},{signal,timeoutMs:240000});
    } catch(err) {
      if(err.status===400 && /请求参数不符合要求/.test(err.message)){
        err.message+='。请核对渠道的视频接口格式、参考素材和时长，未自动重试';
      }
      if(signal?.aborted)throw err;
      if(err.status)throw videoRejection(err,modelId);
      throw Error('提交结果未知，请先在渠道后台确认是否已接单，避免重复扣费');
    }
    id=result.task_id||result.id||result.data?.task_id||result.data?.id;
    if(!id||typeof id!=='string')throw Error('接口未返回任务编号，请先核对渠道订单，避免重复扣费');
    onRemoteTask?.(id);
  }
  const jobUrl=endpoint+'/'+encodeURIComponent(id);
  const until=Date.now()+60*60*1000;
  onProgress?.(null,'正在查询云端原任务…');
  while(Date.now()<until){
    await sleep(5000,signal);
    let result;
    try {
      result=await fetchJson(jobUrl,{headers:auth,redirect:'error'},{signal,timeoutMs:30000});
    } catch(err) {
      if(signal?.aborted)throw err;
      if(err.status&&err.status<500&&![408,409,425,429].includes(err.status))throw err;
      onProgress?.(null,'云端查询暂时失败，将继续查询原任务…');
      continue;
    }
    const data=result.data?.status?result.data:result;
    const status=String(data.status||data.state||'').toLowerCase();
    if(['failed','error','cancelled','canceled'].includes(status)){
      onRemoteTask?.(null);
      throw Error(cleanRelayMessage(data.error?.message || data.fail_reason || data.message || '云端视频任务失败', auth).slice(0,350));
    }
    if(['completed','succeeded','success','done'].includes(status)){
      onProgress?.(null,'正在下载生成成片…');
      const directUrl = extractVideoUrlFromPoll(data) || extractVideoUrlFromPoll(result);
      try {
        const buffer=await downloadQutuContent(jobUrl,auth,signal,onProgress);
        signal?.throwIfAborted();
        return saveOutputToMedia(assetStore,{buffer,kind:'video',signal});
      } catch (dlErr) {
        if (signal?.aborted) throw dlErr;
        if (directUrl && /^https:\/\//i.test(directUrl) && !isPrivateOrLocalUrl(directUrl)) {
          return saveOutputToMedia(assetStore, { url: directUrl, kind: 'video', signal });
        }
        throw dlErr;
      }
    }
    onProgress?.(reportedPercent(data.progress??data.percent),status==='queued'?'云端排队中…':'云端视频生成中…');
  }
  throw Error('视频查询超时，请从队列重试以继续查询原任务');
}

export function isFlatJsonMultiRefVideo(provider, modelId) {
  if (provider?.protocol !== 'openai_compat') return false;
  if (isQutuVideo(provider, modelId) || isDirectMultipartVideo(provider, modelId)) return false;
  const fmt = effectiveVideoFormat(provider);
  if (fmt === 'legacy_frames') return false;
  if (fmt === 'json_images') return true;
  if (provider?.relayStyle === 'tokengo') return true;
  const entry = videoEntry(provider?.videoModels?.find((m) => m.id === modelId) || { id: modelId });
  if ((entry?.maxReferences ?? 0) > 2 || entry?.modes?.includes('ref2va')) return true;
  return /(?:^|[-_/])(?:seedance|sd2\.|sd-2\.|2\.5flash|vidu|wan2\.[567]|kling-v?[34])(?:$|[-_/])/i.test(String(modelId || ''));
}

function requireImageOnlyReferences(spec) {
  if (spec.refAudioUrl || spec.refAudioUrls?.length || spec.refVideoUrls?.length ||
      (spec.refVideoUrl && !spec.firstFrameUrl && !spec.refVideoUrls)) {
    throw Error('当前传图格式仅发送图片。请移除音视频或改用支持它们的接口，未提交生成');
  }
}

async function flatJsonVideoBody(spec, modelId, provider, assetStore, aspect) {
  requireImageOnlyReferences(spec);
  const entry = videoEntry(provider?.videoModels?.find((m) => m.id === modelId) || { id: modelId });
  const maxRefs = entry?.maxReferences ?? 30;
  const first = spec.firstFrameUrl, last = spec.lastFrameUrl;
  const orderedUrls = [];
  if (spec.mode === 'flf2v') {
    if (!first || !last || spec.refImageUrls?.some(url => url && url !== first && url !== last)) {
      throw Error('首尾帧请明确指定首图和尾图，额外参考图请切换为多图模式。未提交生成');
    }
    orderedUrls.push(first, last);
  } else {
    for (const u of spec.refImageUrls || []) if (u && !orderedUrls.includes(u)) orderedUrls.push(u);
    for (const f of [first, last]) if (f && !orderedUrls.includes(f)) orderedUrls.push(f);
  }
  if (orderedUrls.length > maxRefs) {
    throw Error(`此模型最多支持 ${maxRefs} 张参考图，未提交生成`);
  }
  const images = [];
  for (const u of orderedUrls) {
    const r = await readRefMediaOrUrl(assetStore, u);
    if (!r) throw Error('无法读取参考素材，未提交视频生成');
    images.push(r.dataUri);
  }
  const dur = spec.duration ?? 5;
  let prompt = String(spec.prompt || '').trim();
  if (images.length) {
    prompt = provider?.relayStyle === 'tokengo'
      ? prompt.replace(/<Picture\s*(\d+)>/gi, '@图片$1').replace(/@图(\d+)/g, '@图片$1')
      : prompt.replace(/<Picture\s*(\d+)>/gi, '@图$1');
  }
  const hasExplicitRes = entry?.resolutions?.includes(spec.resolution) || provider?.relayStyle === 'tokengo';
  const resValue = hasExplicitRes && spec.resolution && spec.resolution !== '544P'
    ? String(spec.resolution).toLowerCase()
    : entry?.resolutions?.[0]
      ? String(entry.resolutions[0]).toLowerCase()
      : undefined;

  return JSON.stringify({
    model: modelId,
    prompt,
    aspect_ratio: aspect,
    duration: dur,
    seconds: String(dur),
    ...(resValue ? { resolution: resValue } : {}),
    ...(images.length ? { images } : {}),
    ...(images.length === 1 ? { image: images[0], first_frame_image: images[0] } : {}),
    ...(spec.mode === 'flf2v' && images.length === 2 ? { first_frame_image: images[0], last_frame_image: images[1] } : {}),
  });
}

async function standardVideoBody(spec,modelId,provider,assetStore,aspect) {
  requireImageOnlyReferences(spec);
  const firstRef = await readRefMediaOrUrl(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
  const lastRef = await readRefMediaOrUrl(assetStore, spec.lastFrameUrl);
  if((!firstRef&&(spec.firstFrameUrl||spec.refImageUrls?.[0]))||(!lastRef&&spec.lastFrameUrl))
    throw Error('无法读取参考素材，未提交视频生成');
  const dur = spec.duration ?? 5;
  return JSON.stringify({
    model: modelId,
    prompt: spec.prompt || '',
    aspect_ratio: aspect,
    duration: dur,
    seconds: String(dur),
    ...(modelId==='mm-happywan-x2'||(qutuOrigin(provider.baseUrl) && modelId==='qm-kling-4.5-480p-30s')||provider.videoModels?.some(m=>m.id===modelId&&m.resolutions?.includes(spec.resolution))
      ?{resolution:String(spec.resolution||'720P').toLowerCase()}:{}),
    ...(firstRef ? { image: firstRef.dataUri, first_frame_image: firstRef.dataUri } : {}),
    ...(lastRef ? { last_frame_image: lastRef.dataUri } : {}),
  });
}

async function runOpenAiCompatVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const directMultipart = isDirectMultipartVideo(provider, modelId);
  const flatMultiRef = !directMultipart && isFlatJsonMultiRefVideo(provider, modelId);
  // Keep pre-upgrade order routes unchanged when only polling.
  const useV1 = directMultipart && (!remoteTask || remoteTask.qutuV1);
  const base = useV1
    ? (qutuOrigin(provider.baseUrl) ? qutuOrigin(provider.baseUrl) + '/v1' : resolveCompatBase(provider.baseUrl))
    : resolveCompatBase(provider.baseUrl);
  const defaults = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  const headers = directMultipart ? new Headers(defaults) : defaults;
  const allowedRoutes = ['/videos', '/video/generations', '/videos/generations', '/tasks'];
  let usedPath = remoteTask?.route;
  let pollPath = remoteTask?.pollRoute || usedPath;
  if (remoteTask && (!allowedRoutes.includes(usedPath) || !allowedRoutes.includes(pollPath))) throw Error('原订单查询路径无效');
  let taskId = remoteTask?.id;
  if (!taskId) {
    const aspect = normalizeAspectRatio(spec.aspect);
    const body = directMultipart
      ? await directVideoBody({ ...spec, aspect }, modelId, assetStore, headers, signal, provider)
      : flatMultiRef
        ? await flatJsonVideoBody(spec, modelId, provider, assetStore, aspect)
        : await standardVideoBody(spec, modelId, provider, assetStore, aspect);
    signal?.throwIfAborted();

    onProgress?.(null, `提交视频任务到 ${provider.name} (${modelId})…`);
    let submitRes = null;
    usedPath = '/videos';
    const candidatePaths = directMultipart
      ? ['/videos']
      : provider?.relayStyle === 'tokengo'
        ? ['/videos/generations', '/videos', '/video/generations']
        : ['/videos', '/videos/generations', '/video/generations'];
    let lastErr = null;
    for (const p of candidatePaths) {
      try {
        submitRes = await fetchJson(
          `${base}${p}`,
          { method: 'POST', headers, body, redirect: 'error' },
          { timeoutMs: 120000, signal }
        );
        usedPath = p;
        break;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (directMultipart) throw klingSubmissionError(err, modelId);
        lastErr = err;
        if (!missingRoute(err)) throw videoRejection(err, modelId);
      }
    }
    if (!submitRes) throw lastErr || new Error('该中转站不支持通用视频接口，请在商业 API 切换对应原生协议');

    pollPath = provider?.relayStyle === 'tokengo' && usedPath === '/videos/generations' ? '/tasks' : usedPath;
    taskId = submitRes?.id || submitRes?.task_id || submitRes?.data?.id || submitRes?.data?.task_id;
    if (taskId) {
      onRemoteTask?.({
        id: String(taskId),
        protocol: provider.protocol,
        model: modelId,
        path: new URL(provider.baseUrl).pathname,
        route: usedPath,
        ...(pollPath !== usedPath ? { pollRoute: pollPath } : {}),
        ...(useV1 ? { qutuV1: true } : {}),
      });
    }
    const directUrl = extractVideoUrlFromPoll(submitRes);
    if (directUrl) {
      onProgress?.(null, '正在下载生成视频…');
      return saveOutputToMedia(assetStore, { url: directUrl, kind: 'video', signal });
    }

    if (!taskId) throw new Error('视频接口未返回任务 ID 或视频地址');
  }

  onProgress?.(null, `云端排渲染中 (${String(taskId).slice(0, 12)})…`);
  const started = Date.now();
  while (Date.now() - started < 25 * 60 * 1000) {
    await sleep(4000, signal);
    let poll;
    try {
      poll = await fetchJson(`${base}${pollPath}/${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
    } catch (pollErr) {
      if (signal?.aborted) throw pollErr;
      if ((pollErr.status === 404 || pollErr.status === 405) && pollPath !== '/tasks') {
        pollPath = '/tasks';
        onRemoteTask?.({
          id: String(taskId),
          protocol: provider.protocol,
          model: modelId,
          path: new URL(provider.baseUrl).pathname,
          route: usedPath,
          pollRoute: '/tasks',
          ...(useV1 ? { qutuV1: true } : {}),
        });
        poll = await fetchJson(`${base}/tasks/${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
      } else {
        throw pollErr;
      }
    }
    const st = String(poll?.status || poll?.state || poll?.data?.status || poll?.metadata?.status || '').toLowerCase();
    const pct = reportedPercent(poll?.progress ?? poll?.data?.progress ?? poll?.percent ?? poll?.data?.percent);
    if (pct!==null) {
      onProgress?.(pct, `${provider.name} 视频渲染中 (${pct}%)…`);
    } else {
      const elapsed = Math.round((Date.now() - started) / 1000);
      onProgress?.(null, `${provider.name} 视频生成中 · 已等待 ${elapsed}s…`);
    }
    if (['failed', 'error', 'cancelled', 'canceled', 'expired'].includes(st)) {
      onRemoteTask?.(null);
      const detail = poll?.error?.message || poll?.fail_reason || poll?.message || poll?.data?.error?.message || `视频生成失败 (${st})`;
      throw new Error(cleanRelayMessage(detail, headers).slice(0,350));
    }
    const videoUrl = extractVideoUrlFromPoll(poll);
    if (videoUrl) {
      onProgress?.(null, '正在下载视频到本地…');
      return saveOutputToMedia(assetStore, { url: videoUrl, kind: 'video', signal });
    }
    if (['completed', 'succeeded', 'success', 'done'].includes(st)) {
      // OpenAI Sora /v1/videos/{id}/content binary endpoint
      onProgress?.(null, '正在下载视频流到本地…');
      return saveOutputToMedia(assetStore, {
        url: `${base}${usedPath}/${encodeURIComponent(taskId)}/content`,
        provider,
        kind: 'video',
        signal,
      });
    }
  }
  throw new Error('云端视频生成等待超时（25分钟）');
}

// ---------- 2. Volcengine Ark (即梦 Seedream / Seedance) ----------
async function runVolcengineArkImage({ provider, modelId, spec, assetStore, signal, onProgress }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://ark.cn-beijing.volces.com/api/v3');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  const ref = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
  if (!ref && (spec.firstFrameUrl || spec.refImageUrls?.[0])) throw Error("无法读取参考图，未提交生成");
  const { size } = resolveSizeForApi(spec.aspect, spec.resolution);
  onProgress?.(null, `调用火山方舟 (${modelId}) 生成图片…`);
  const data = await fetchJson(
    `${base}/images/generations`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId,
        prompt: spec.prompt || '',
        size,
        response_format: 'url',
        watermark: false,
        ...(ref ? { image: ref.dataUri } : {}),
      }),
    },
    { timeoutMs: 180000, signal }
  );
  const first = data?.data?.[0];
  if (!first?.url && !first?.b64_json) throw new Error('火山方舟未返回图片结果');
  onProgress?.(null, '正在保存生成图片…');
  return saveOutputToMedia(assetStore, { url: first.url, b64: first.b64_json, kind: 'image', signal });
}

async function runVolcengineArkVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://ark.cn-beijing.volces.com/api/v3');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  let taskId = remoteTask?.id;
  if (!taskId) {
    const firstRef = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    const lastRef = await readRefMediaAsBase64(assetStore, spec.lastFrameUrl);
    if((!firstRef&&(spec.firstFrameUrl||spec.refImageUrls?.[0]))||(!lastRef&&spec.lastFrameUrl))
      throw Error('无法读取参考素材，未提交视频生成');
    const dur = spec.duration ?? 5;
    const ratio = normalizeAspectRatio(spec.aspect);
    const resTag = String(spec.resolution || '').toUpperCase() === '1080P' ? '1080p' : '720p';
    const promptWithFlags = `${(spec.prompt || '').trim()} --ratio ${ratio} --resolution ${resTag} --dur ${dur} --watermark false`;

    const content = [{ type: 'text', text: promptWithFlags }];
    if (firstRef) content.push({ type: 'image_url', role: 'first_frame', image_url: { url: firstRef.dataUri } });
    if (lastRef) content.push({ type: 'image_url', role: 'last_frame', image_url: { url: lastRef.dataUri } });

    onProgress?.(null, `提交视频任务到火山方舟 (${modelId})…`);
    const submit = await fetchJson(
      `${base}/contents/generations/tasks`,
      { method: 'POST', headers, body: JSON.stringify({ model: modelId, content }) },
      { timeoutMs: 60000, signal }
    );
    taskId = submit?.id;
    if (!taskId) throw new Error('火山方舟未返回视频任务 ID');
    onRemoteTask?.({id:String(taskId),protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  }

  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    await sleep(4000, signal);
    const poll = await fetchJson(`${base}/contents/generations/tasks/${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
    const st = String(poll?.status || '').toLowerCase();
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `即梦 Seedance 生成中 · 已等待 ${elapsed}s…`);
    if (st === 'succeeded') {
      const videoUrl = poll?.content?.video_url;
      if (!videoUrl) throw new Error('火山方舟任务成功但未返回 video_url');
      onProgress?.(null, '正在下载视频到本地…');
      return saveOutputToMedia(assetStore, { url: videoUrl, kind: 'video', signal });
    }
    if (['failed', 'cancelled', 'expired'].includes(st)) {
      onRemoteTask?.(null);
      throw new Error(poll?.error?.message || `火山方舟视频生成失败 (${st})`);
    }
  }
  throw new Error('火山方舟视频生成超时');
}

// ---------- 3. Kling AI (可灵官方 / 中转) ----------
async function runKlingImage({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://api-beijing.klingai.com').replace(/\/v1$/, '');
  const getHeaders = () => ({ 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) });
  let taskId = remoteTask?.id;
  if (!taskId) {
    const ref = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    if (!ref && (spec.firstFrameUrl || spec.refImageUrls?.[0])) throw Error('无法读取参考图，未提交生成');
    const body = {
      model_name: modelId,
      prompt: spec.prompt || '',
      aspect_ratio: normalizeAspectRatio(spec.aspect),
      n: 1,
      ...(ref ? { image: ref.b64 } : {}),
    };
    onProgress?.(null, '提交图片任务到可灵 (' + modelId + ')…');
    const submit = await fetchJson(base+'/v1/images/generations', { method: 'POST', headers: getHeaders(), body: JSON.stringify(body) }, { timeoutMs: 60000, signal });
    if (submit?.code && submit.code !== 0) throw new Error(submit.message || '可灵接口报错 (code '+submit.code+')');
    taskId = submit?.data?.task_id;
    if (!taskId) throw new Error('可灵未返回 task_id');
    onRemoteTask?.({id:String(taskId),kind:'image',protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  }

  const started = Date.now();
  while (Date.now() - started < 10 * 60 * 1000) {
    await sleep(3000, signal);
    const poll = await fetchJson(`${base}/v1/images/generations/${encodeURIComponent(taskId)}`, { headers: getHeaders() }, { timeoutMs: 30000, signal });
    const st = String(poll?.data?.task_status || '').toLowerCase();
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `可灵图片生成中 · ${elapsed}s…`);
    if (st === 'succeed') {
      const imgUrl = poll?.data?.task_result?.images?.[0]?.url;
      if (!imgUrl) throw new Error('可灵返回成功但未含图片地址');
      onProgress?.(null, '正在保存图片到本地…');
      return saveOutputToMedia(assetStore, { url: imgUrl, kind: 'image', signal });
    }
    if (st === 'failed') { onRemoteTask?.(null); throw new Error(poll?.data?.task_status_msg || '可灵图片生成失败'); }
  }
  throw new Error('可灵图片生成超时');
}

async function runKlingVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://api-beijing.klingai.com').replace(/\/v1$/, '');
  const getHeaders = () => ({ 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) });
  let endpoint = remoteTask?.route;
  if (remoteTask && !['/v1/videos/image2video','/v1/videos/text2video'].includes(endpoint)) throw Error('原订单查询路径无效');
  let taskId = remoteTask?.id;
  if (!taskId) {
    const firstRef = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    const lastRef = await readRefMediaAsBase64(assetStore, spec.lastFrameUrl);
    if((!firstRef&&(spec.firstFrameUrl||spec.refImageUrls?.[0]))||(!lastRef&&spec.lastFrameUrl))
      throw Error('无法读取参考素材，未提交视频生成');
    const isI2v = Boolean(firstRef);
    endpoint = isI2v ? '/v1/videos/image2video' : '/v1/videos/text2video';
    const dur = String(spec.duration ?? 5);
    const mode = String(spec.resolution || '').toUpperCase() === '1080P' ? 'pro' : 'std';
    const body = {
      model_name: modelId,
      prompt: spec.prompt || '',
      duration: dur,
      mode,
      ...(isI2v
        ? { image: firstRef.b64, ...(lastRef ? { image_tail: lastRef.b64 } : {}) }
        : { aspect_ratio: normalizeAspectRatio(spec.aspect) }),
    };

    onProgress?.(null, `提交视频任务到可灵 (${modelId})…`);
    const submit = await fetchJson(`${base}${endpoint}`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(body) }, { timeoutMs: 60000, signal });
    if (submit?.code && submit.code !== 0) throw new Error(submit.message || `可灵接口报错 (code ${submit.code})`);
    taskId = submit?.data?.task_id;
    if (!taskId) throw new Error('可灵未返回 task_id');
    onRemoteTask?.({id:String(taskId),protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname,route:endpoint});
  }

  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    await sleep(4500, signal);
    const poll = await fetchJson(`${base}${endpoint}/${encodeURIComponent(taskId)}`, { headers: getHeaders() }, { timeoutMs: 30000, signal });
    const st = String(poll?.data?.task_status || '').toLowerCase();
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `可灵视频渲染中 · ${elapsed}s…`);
    if (st === 'succeed') {
      const videoUrl = poll?.data?.task_result?.videos?.[0]?.url;
      if (!videoUrl) throw new Error('可灵返回成功但未含视频地址');
      onProgress?.(null, '正在下载视频到本地…');
      return saveOutputToMedia(assetStore, { url: videoUrl, kind: 'video', signal });
    }
    if (st === 'failed') { onRemoteTask?.(null); throw new Error(poll?.data?.task_status_msg || '可灵视频生成失败'); }
  }
  throw new Error('可灵视频生成超时');
}

// ---------- 4. Aliyun DashScope (通义万相 Wan) ----------
async function pollDashScopeTask(base, headers, taskId, label, signal, onProgress, onRemoteTask) {
  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    await sleep(3500, signal);
    const poll = await fetchJson(`${base}/api/v1/tasks/${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
    const st = String(poll?.output?.task_status || '').toUpperCase();
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `${label}生成中 · ${elapsed}s…`);
    if (st === 'SUCCEEDED') return poll?.output || {};
    if (st === 'FAILED' || st === 'CANCELED') {
      onRemoteTask?.(null);
      throw new Error(poll?.output?.message || poll?.message || `万相任务失败 (${st})`);
    }
  }
  throw new Error('阿里百炼任务等待超时');
}

async function runDashscopeWanImage({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://dashscope.aliyuncs.com');
  const headers = {
    'Content-Type': 'application/json',
    'X-DashScope-Async': 'enable',
    ...normalizeExtraHeaders(provider.extraHeaders),
    ...buildAuthHeader(provider),
  };
  let taskId = remoteTask?.id;
  if (!taskId) {
    const { starSize } = resolveSizeForApi(spec.aspect, spec.resolution);
    onProgress?.(null, '提交图片任务到通义万相 (' + modelId + ')…');
    const submit = await fetchJson(
      base+'/api/v1/services/aigc/text2image/image-synthesis',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          input: { prompt: spec.prompt || '' },
          parameters: { size: starSize, n: 1 },
        }),
      },
      { timeoutMs: 60000, signal }
    );
    taskId = submit?.output?.task_id;
    if (!taskId) throw new Error(submit?.message || '通义万相未返回 task_id');
    onRemoteTask?.({id:String(taskId),kind:'image',protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  }
  const out = await pollDashScopeTask(base, headers, taskId, '通义万相图片', signal, onProgress, onRemoteTask);
  const url = out?.results?.[0]?.url;
  if (!url) throw new Error('通义万相返回成功但未含图片地址');
  onProgress?.(null, '正在保存图片到本地…');
  return saveOutputToMedia(assetStore, { url, kind: 'image', signal });
}

async function runDashscopeWanVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://dashscope.aliyuncs.com');
  const headers = {
    'Content-Type': 'application/json',
    'X-DashScope-Async': 'enable',
    ...normalizeExtraHeaders(provider.extraHeaders),
    ...buildAuthHeader(provider),
  };
  let taskId = remoteTask?.id;
  if (!taskId) {
    const firstRef = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    const lastRef = await readRefMediaAsBase64(assetStore, spec.lastFrameUrl);
    if((!firstRef&&(spec.firstFrameUrl||spec.refImageUrls?.[0]))||(!lastRef&&spec.lastFrameUrl))
      throw Error('无法读取参考素材，未提交视频生成');
    const input = {
      prompt: spec.prompt || '',
      ...(firstRef && lastRef
        ? { first_frame_url: firstRef.dataUri, last_frame_url: lastRef.dataUri }
        : firstRef
          ? { img_url: firstRef.dataUri }
          : {}),
    };
    const size = spec.aspect === '9:16' ? '720*1280' : spec.aspect === '1:1' ? '960*960' : '1280*720';
    onProgress?.(null, `提交视频任务到通义万相 (${modelId})…`);
    const submit = await fetchJson(
      `${base}/api/v1/services/aigc/video-generation/video-synthesis`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: modelId,
          input,
          parameters: { size, duration: Number(spec.duration || 5), prompt_extend: true },
        }),
      },
      { timeoutMs: 60000, signal }
    );
    taskId = submit?.output?.task_id;
    if (!taskId) throw new Error(submit?.message || '通义万相未返回 task_id');
    onRemoteTask?.({id:String(taskId),protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  }
  const out = await pollDashScopeTask(base, headers, taskId, '通义万相视频', signal, onProgress, onRemoteTask);
  const videoUrl = out?.video_url;
  if (!videoUrl) throw new Error('通义万相返回成功但未含 video_url');
  onProgress?.(null, '正在下载视频到本地…');
  return saveOutputToMedia(assetStore, { url: videoUrl, kind: 'video', signal });
}

// ---------- 5. MiniMax Hailuo (海螺) ----------
async function runMinimaxHailuoImage({ provider, modelId, spec, assetStore, signal, onProgress }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://api.minimaxi.com').replace(/\/v1$/, '');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  onProgress?.(null, `调用 MiniMax (${modelId}) 生成图片…`);
  const data = await fetchJson(
    `${base}/v1/image_generation`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId,
        prompt: spec.prompt || '',
        aspect_ratio: normalizeAspectRatio(spec.aspect),
        response_format: 'url',
        n: 1,
      }),
    },
    { timeoutMs: 120000, signal }
  );
  if (data?.base_resp?.status_code && data.base_resp.status_code !== 0) {
    throw new Error(data.base_resp.status_msg || `MiniMax 报错 (${data.base_resp.status_code})`);
  }
  const url = data?.data?.image_urls?.[0];
  const b64 = data?.data?.image_base64?.[0];
  if (!url && !b64) throw new Error('MiniMax 未返回图片结果');
  onProgress?.(null, '正在保存图片到本地…');
  return saveOutputToMedia(assetStore, { url, b64, kind: 'image', signal });
}

async function runMinimaxHailuoVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://api.minimaxi.com').replace(/\/v1$/, '');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  let taskId = remoteTask?.id;
  if (!taskId) {
    const firstRef = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    const lastRef = await readRefMediaAsBase64(assetStore, spec.lastFrameUrl);
    if((!firstRef&&(spec.firstFrameUrl||spec.refImageUrls?.[0]))||(!lastRef&&spec.lastFrameUrl))
      throw Error('无法读取参考素材，未提交视频生成');
    const body = {
      model: modelId,
      prompt: spec.prompt || '',
      duration: spec.duration ?? 6,
      resolution: String(spec.resolution || '').toUpperCase() === '1080P' ? '1080P' : '768P',
      ...(firstRef ? { first_frame_image: firstRef.dataUri } : {}),
      ...(lastRef ? { last_frame_image: lastRef.dataUri } : {}),
    };
    onProgress?.(null, `提交视频任务到 MiniMax 海螺 (${modelId})…`);
    const submit = await fetchJson(`${base}/v1/video_generation`, { method: 'POST', headers, body: JSON.stringify(body) }, { timeoutMs: 60000, signal });
    if (submit?.base_resp?.status_code && submit.base_resp.status_code !== 0) {
      throw new Error(submit.base_resp.status_msg || `MiniMax 报错 (${submit.base_resp.status_code})`);
    }
    taskId = submit?.task_id;
    if (!taskId) throw new Error('MiniMax 海螺未返回 task_id');
    onRemoteTask?.({id:String(taskId),protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  }

  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    await sleep(4500, signal);
    const poll = await fetchJson(`${base}/v1/query/video_generation?task_id=${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
    const st = String(poll?.status || '');
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `MiniMax 海螺生成中 (${st || 'Processing'}) · ${elapsed}s…`);
    if (st === 'Success') {
      const fileId = poll?.file_id;
      if (!fileId) throw new Error('海螺任务完成但未返回 file_id');
      const fileInfo = await fetchJson(`${base}/v1/files/retrieve?file_id=${encodeURIComponent(fileId)}`, { headers }, { timeoutMs: 30000, signal });
      const dlUrl = fileInfo?.file?.download_url;
      if (!dlUrl) throw new Error('无法获取海螺视频下载地址');
      onProgress?.(null, '正在下载视频到本地…');
      return saveOutputToMedia(assetStore, { url: dlUrl, kind: 'video', signal });
    }
    if (st === 'Fail') { onRemoteTask?.(null); throw new Error(poll?.base_resp?.status_msg || 'MiniMax 海螺视频生成失败'); }
  }
  throw new Error('MiniMax 海螺视频生成超时');
}

// ---------- 6. Google Gemini (Nano Banana / Imagen / Veo) ----------
async function runGeminiImage({ provider, modelId, spec, assetStore, signal, onProgress }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  const aspect = normalizeAspectRatio(spec.aspect);

  if (/^imagen/i.test(modelId)) {
    onProgress?.(null, `调用 Google Imagen (${modelId}) 生成图片…`);
    const data = await fetchJson(
      `${base}/models/${encodeURIComponent(modelId)}:predict`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instances: [{ prompt: spec.prompt || '' }],
          parameters: { sampleCount: 1, aspectRatio: aspect },
        }),
      },
      { timeoutMs: 180000, signal }
    );
    const b64 = data?.predictions?.[0]?.bytesBase64Encoded;
    if (!b64) throw new Error('Imagen 未返回图片数据');
    onProgress?.(null, '正在保存图片到本地…');
    return saveOutputToMedia(assetStore, { b64, kind: 'image', signal });
  }

  // Gemini / Nano Banana native generateContent with multi-image reference support
  const refs = [];
  for (const u of new Set([spec.firstFrameUrl, ...(spec.refImageUrls || [])].filter(Boolean))) {
    const r = await readRefMediaAsBase64(assetStore, u);
    if (!r) throw Error('无法读取参考图，未提交生成');
    refs.push(r);
  }
  const parts = [
    ...refs.map((r) => ({ inlineData: { mimeType: r.mime, data: r.b64 } })),
    { text: spec.prompt || 'Generate image' },
  ];
  const tier = String(spec.resolution || '').toUpperCase();
  const imageSize = tier === '4K' ? '4K' : tier === '2K' ? '2K' : undefined;
  const reqBody = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio: aspect, ...(imageSize ? { imageSize } : {}) },
    },
  };

  onProgress?.(null, `调用 Gemini / Nano Banana (${modelId}) 生成图片…`);
  let data;
  try {
    data = await fetchJson(
      `${base}/models/${encodeURIComponent(modelId)}:generateContent`,
      { method: 'POST', headers, body: JSON.stringify(reqBody) },
      { timeoutMs: 180000, signal }
    );
  } catch (err) {
    if (signal?.aborted) throw err;
    // Older relays can reject this field. Never discard the requested size or aspect on a generic 400.
    if (err.status === 400 && !spec.aspect && !spec.resolution && /image[_ ]?config/i.test(err.message) &&
        /unsupported|unknown (?:name|field)|not supported|不支持|未知字段/i.test(err.message)) {
      data = await fetchJson(
        `${base}/models/${encodeURIComponent(modelId)}:generateContent`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
          }),
        },
        { timeoutMs: 180000, signal }
      );
    } else {
      throw err;
    }
  }

  const candParts = data?.candidates?.[0]?.content?.parts || [];
  const imgPart = candParts.find((p) => p?.inlineData?.data || p?.inline_data?.data);
  const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
  if (!b64) {
    const textReply = candParts.map((p) => p?.text || '').join(' ').trim();
    throw new Error(textReply ? `Gemini 未出图：${textReply.slice(0, 160)}` : 'Gemini 未返回图片数据');
  }
  onProgress?.(null, '正在保存图片到本地…');
  return saveOutputToMedia(assetStore, { b64, kind: 'image', signal });
}

async function runGeminiVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const base = cleanBaseUrl(provider.baseUrl || 'https://generativelanguage.googleapis.com/v1beta');
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  let opName=remoteTask?.id;
  if (!opName) {
    const firstRef = await readRefMediaAsBase64(assetStore, spec.firstFrameUrl || spec.refImageUrls?.[0]);
    const lastRef = await readRefMediaAsBase64(assetStore, spec.lastFrameUrl);
    if ((!firstRef && (spec.firstFrameUrl || spec.refImageUrls?.[0])) || (!lastRef && spec.lastFrameUrl))
      throw Error('无法读取首帧或尾帧，未提交生成');
    const aspect = spec.aspect === '9:16' ? '9:16' : '16:9';
    const dur = spec.duration ?? 5;
    const instance = {
      prompt: spec.prompt || '',
      ...(firstRef ? { image: { bytesBase64Encoded: firstRef.b64, mimeType: firstRef.mime } } : {}),
      ...(lastRef ? { lastFrame: { bytesBase64Encoded: lastRef.b64, mimeType: lastRef.mime } } : {}),
    };

    onProgress?.(null, `提交视频任务到 Google Veo (${modelId})…`);
    const submit = await fetchJson(
      `${base}/models/${encodeURIComponent(modelId)}:predictLongRunning`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          instances: [instance],
          parameters: { aspectRatio: aspect, durationSeconds: dur },
        }),
      },
      { timeoutMs: 90000, signal }
    );
    opName = submit?.name;
    if (!opName) throw new Error('Google Veo 未返回长任务操作名');

  }
  const op = new URL(opName, base+'/');
  if(op.origin!==new URL(base).origin || op.search || op.hash) throw Error('Veo 操作地址异常，未继续查询');
  onRemoteTask?.({id:op.href,protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
  const pollUrl = opName.startsWith('http') ? opName : `${base}/${opName.replace(/^\/+/, '')}`;
  const started = Date.now();
  while (Date.now() - started < 15 * 60 * 1000) {
    await sleep(5000, signal);
    const poll = await fetchJson(pollUrl, { headers }, { timeoutMs: 30000, signal });
    const elapsed = Math.round((Date.now() - started) / 1000);
    onProgress?.(null, `Google Veo 生成中 · ${elapsed}s…`);
    if (poll?.error) { onRemoteTask?.(null); throw new Error(poll.error.message || 'Google Veo 生成失败'); }
    if (poll?.done) {
      const sample =
        poll?.response?.generateVideoResponse?.generatedSamples?.[0] ||
        poll?.response?.generatedVideos?.[0];
      const videoUri = sample?.video?.uri || sample?.uri;
      const b64 = sample?.video?.bytesBase64Encoded;
      if (!videoUri && !b64) throw new Error('Google Veo 完成但未返回视频地址');
      onProgress?.(null, '正在下载 Veo 视频到本地…');
      return saveOutputToMedia(assetStore, {
        url: videoUri,
        b64,
        provider,
        kind: 'video',
        signal,
      });
    }
  }
  throw new Error('Google Veo 视频生成超时');
}

// ---------- 7. Tela (sfumato-ai/tela bare-metal C++20/CUDA MiniMax-H3 server) ----------
async function encodeTelaMediaRef(assetStore, url, { preferLocalPath = false, kind = 'image' } = {}) {
  if (!url) return null;
  const s = String(url).trim();
  if (!s) return null;
  if (s.startsWith('data:') || /^https?:\/\//i.test(s)) return s;
  const localPath = assetStore?.resolveMediaPath?.(s);
  if (!localPath || !fs.existsSync(localPath)) return null;
  // On local loopback tela serve, passing absolute path avoids huge Base64 encoding for video/audio!
  if (preferLocalPath) return localPath;
  if (kind === 'image') {
    const img = await readRefMediaAsBase64(assetStore, s);
    return img?.dataUri || null;
  }
  const buf = await fs.promises.readFile(localPath);
  const ext = path.extname(localPath).toLowerCase();
  const mime =
    kind === 'audio'
      ? ext === '.wav'
        ? 'audio/wav'
        : ext === '.flac'
          ? 'audio/flac'
          : 'audio/mpeg'
      : ext === '.webm'
        ? 'video/webm'
        : 'video/mp4';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function resolveTelaImageSize(aspect = '16:9', resolution = '1K', modelId = '') {
  const tier = /4k|4mp/i.test(modelId) && String(resolution || '').toUpperCase() === '1K'
    ? '2K'
    : String(resolution || '1K').toUpperCase();
  const { width, height } = resolveSizeForApi(aspect, tier);
  const w = Math.max(256, Math.round(width / 32) * 32);
  const h = Math.max(256, Math.round(height / 32) * 32);
  return `${w}x${h}`;
}

async function runTelaImage({ provider, modelId, spec, assetStore, signal, onProgress }) {
  const { apiBase } = normalizeTelaEndpoints(provider.baseUrl);
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  const preferLocalPath = isLocalLoopbackUrl(apiBase);
  const size = resolveTelaImageSize(spec.aspect, spec.resolution, modelId);

  const imageRefs = [];
  for (const u of new Set([spec.firstFrameUrl, ...(spec.refImageUrls || [])].filter(Boolean))) {
    const val = await encodeTelaMediaRef(assetStore, u, { preferLocalPath, kind: 'image' });
    if (!val) throw Error("无法读取参考图，未提交生成");
    imageRefs.push(val);
  }

  const basePayload = {
    model: modelId,
    prompt: spec.prompt || '',
    size,
    response_format: 'b64_json',
    ...(Number.isFinite(Number(spec.seed)) && Number(spec.seed) >= 0 ? { seed: Math.round(Number(spec.seed)) } : {}),
    ...(Number(spec.steps) > 1 ? { steps: Math.round(Number(spec.steps)) } : {}),
  };

  let data = null;
  if (imageRefs.length > 0) {
    onProgress?.(null, `Tela 引擎 (${modelId}) 参考图编辑中 (${size})…`);
    const editPayload = { ...basePayload, refs: imageRefs, images: imageRefs };
    try {
      data = await fetchJson(`${apiBase}/images/edits`, { method: 'POST', headers, body: JSON.stringify(editPayload) }, { timeoutMs: 300000, signal });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (missingRoute(err)) {
        data = await fetchJson(`${apiBase}/images/generations`, { method: 'POST', headers, body: JSON.stringify(editPayload) }, { timeoutMs: 300000, signal });
      } else {
        throw err;
      }
    }
  } else {
    onProgress?.(null, `Tela 引擎 (${modelId}) 极速生图中 (${size})…`);
    data = await fetchJson(`${apiBase}/images/generations`, { method: 'POST', headers, body: JSON.stringify(basePayload) }, { timeoutMs: 300000, signal });
  }

  const first = data?.data?.[0] || data?.images?.[0];
  const b64 = first?.b64_json || first?.base64;
  const url = first?.url || data?.url;
  if (!b64 && !url) throw new Error('Tela 接口未返回图片数据');
  onProgress?.(null, '正在保存 Tela 生成图片…');
  return saveOutputToMedia(assetStore, { b64, url, provider, kind: 'image', signal });
}

async function runTelaVideo({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  const { apiBase } = normalizeTelaEndpoints(provider.baseUrl);
  const headers = { 'Content-Type': 'application/json', ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };
  let taskId = remoteTask?.id;
  if (!taskId) {
    const preferLocalPath = isLocalLoopbackUrl(apiBase);

    const [w, h] = resolveDimensions(spec.aspect || '16:9', spec.resolution || '544P');
    const dur = spec.duration ?? 5;
    const frames = alignH3Frames(dur);

    const firstFrame = await encodeTelaMediaRef(assetStore, spec.firstFrameUrl, { preferLocalPath, kind: 'image' });
    const lastFrame = await encodeTelaMediaRef(assetStore, spec.lastFrameUrl, { preferLocalPath, kind: 'image' });
    const refImages = [];
    for (const u of (spec.refImageUrls || []).filter(Boolean).slice(0, 6)) {
      const val = await encodeTelaMediaRef(assetStore, u, { preferLocalPath, kind: 'image' });
      if (!val) throw Error("无法读取参考图，未提交生成");
      refImages.push(val);
    }
    const refVideo = await encodeTelaMediaRef(assetStore, spec.refVideoUrl, { preferLocalPath, kind: 'video' });
    const refAudio = await encodeTelaMediaRef(assetStore, spec.refAudioUrl, { preferLocalPath, kind: 'audio' });
    if ((spec.firstFrameUrl && !firstFrame) || (spec.lastFrameUrl && !lastFrame) ||
        (spec.refVideoUrl && !refVideo) || (spec.refAudioUrl && !refAudio))
      throw Error('无法读取参考素材，未提交视频生成');

    const refs = [...refImages];
    if (refVideo) refs.push(refVideo);
    if (refAudio) refs.push(refAudio);

    const useUpscaler = /relayvsr/i.test(modelId) || spec.mode === 'upscale_relayvsr' || Boolean(spec.latentUpscale);
    const payload = {
      model: modelId,
      prompt: spec.prompt || '',
      size: `${w}x${h}`,
      frames,
      seconds: dur,
      audio: spec.nativeAudio === false ? 'none' : 'generate',
      ...(Number.isFinite(Number(spec.seed)) && Number(spec.seed) >= 0 ? { seed: Math.round(Number(spec.seed)) } : {}),
      ...(Number(spec.steps) > 1 ? { steps: Math.round(Number(spec.steps)) } : {}),
      ...(firstFrame ? { first_frame: firstFrame } : {}),
      ...(lastFrame ? { last_frame: lastFrame } : {}),
      ...(refs.length ? { refs } : {}),
      ...(refImages.length ? { images: refImages } : {}),
      ...(refVideo ? { videos: [refVideo] } : {}),
      ...(refAudio ? { audios: [refAudio] } : {}),
      ...(useUpscaler ? { upscaler: 'relayvsr:x2' } : {}),
    };

    onProgress?.(null, `提交视频任务到 Tela (${modelId} · ${w}×${h}, ${frames}帧)…`);
    const submit = await fetchJson(
      `${apiBase}/videos`,
      { method: 'POST', headers, body: JSON.stringify(payload) },
      { timeoutMs: 90000, signal }
    );

    taskId = submit?.id || submit?.task_id;
    if (taskId) onRemoteTask?.({id:String(taskId),protocol:provider.protocol,model:modelId,path:new URL(provider.baseUrl).pathname});
    const directUrl = submit?.url || submit?.video_url;
    if (directUrl) {
      onProgress?.(null, '正在下载 Tela 视频…');
      return saveOutputToMedia(assetStore, { url: directUrl, provider, kind: 'video', signal });
    }


    if (!taskId) throw new Error('Tela 未返回视频任务 ID');
  }

  let downloaded = false;
  const cleanupRemote = () =>
    fetch(`${apiBase}/videos/${encodeURIComponent(taskId)}`, {
      method: 'DELETE',
      headers: buildAuthHeader(provider),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {});

  const started = Date.now();
  try {
    while (Date.now() - started < 30 * 60 * 1000) {
      await sleep(2500, signal);
      const poll = await fetchJson(`${apiBase}/videos/${encodeURIComponent(taskId)}`, { headers }, { timeoutMs: 30000, signal });
      const st = String(poll?.status || poll?.state || '').toLowerCase();
      const value = poll?.progress ?? poll?.percent;
      const rawPct = Number(String(value ?? 0).trim().replace(/%$/,''));
      const fractional = poll?.progress != null && !String(value).includes('%') && rawPct > 0 && rawPct <= 1;
      const pct = Number((fractional ? rawPct * 100 : rawPct).toFixed(2));
      const elapsed = Math.round((Date.now() - started) / 1000);
      if (pct > 0 && pct < 100) {
        onProgress?.(pct, `Tela H3 极速渲染中 (${pct}% · ${elapsed}s)…`);
      } else {
        onProgress?.(null, `Tela H3 渲染中 · 已运行 ${elapsed}s…`);
      }
      if (['failed', 'error', 'cancelled', 'canceled'].includes(st)) {
        onRemoteTask?.(null);
        throw new Error(poll?.error?.message || poll?.message || `Tela 视频渲染失败 (${st})`);
      }
      if (['completed', 'succeeded', 'success', 'done'].includes(st)) {
        const videoUrl = poll?.video_url || poll?.url || `${apiBase}/videos/${encodeURIComponent(taskId)}/content`;
        onProgress?.(null, '正在保存 Tela 视频到本地…');
        const saved = await saveOutputToMedia(assetStore, {
          url: videoUrl,
          provider,
          kind: 'video',
          signal,
        });
        downloaded=true;
        return saved;
      }
    }
    throw new Error('Tela 视频渲染等待超时（30分钟）');
  } finally {
    if (signal?.aborted || downloaded) { onRemoteTask?.(null); void cleanupRemote(); }
  }
}

// ---------- Main Unified Dispatcher ----------
export async function executeMediaApiJob(job) {
  const submission = { pending: false };
  try {
    return await submissions.run(submission, () => dispatchMediaApiJob({
      ...job,
      onRemoteTask: task => {
        submission.pending = false;
        job.onRemoteTask?.(task);
      },
    }));
  } catch (err) {
    const {provider} = job;
    if (submission.pending && !isLocalTelaProvider(provider)) job.onUncertainOrder?.();
    if (!provider || err?.name === 'AbortError' || !err?.message) throw err;
    const clean = cleanRelayMessage(err.message, {...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider)});
    if (clean === err.message) throw err;
    throw Object.assign(new Error(clean), {status:err.status});
  }
}

async function dispatchMediaApiJob({ provider, modelId, spec, assetStore, signal, onProgress, remoteTask, onRemoteTask }) {
  if (!provider) throw new Error('未找到对应的外部引擎 / API 渠道，请在左侧「商业 API」面板检查配置');
  if (!provider.enabled) throw new Error(`渠道「${provider.name}」当前已禁用，请先启用`);
  if (!provider.apiKey && !protocolAllowsEmptyKey(provider.protocol)) {
    throw new Error(`渠道「${provider.name}」尚未填写 API Key`);
  }
  if (!provider.baseUrl) throw new Error(`渠道「${provider.name}」尚未填写 Base URL`);

  const kind = spec.kind === 'video' ? 'video' : 'image';
  const ctx = { provider, modelId, spec: remoteTask ? spec : normalizedVideoSpec(spec, provider, modelId), assetStore, signal, onProgress, remoteTask, onRemoteTask };
  if (!remoteTask && kind === 'image') {
    const refs = new Set([spec.firstFrameUrl, ...(spec.refImageUrls || [])].filter(Boolean));
    const declared = provider.imageModels?.find(model => model.id === modelId)?.maxReferences;
    const limits = { openai_compat: Math.max(4, declared ?? 8), volcengine_ark: 1, kling: 1, dashscope_wan: 0,
      minimax_hailuo: 0, gemini: /^imagen/i.test(modelId) ? 0 : 6, tela: 6 };
    const limit = provider.protocol === 'openai_compat'
      ? (declared ?? limits.openai_compat)
      : Math.min(limits[provider.protocol] ?? Infinity, declared ?? Infinity);
    if (refs.size > limit) throw Error(limit
      ? '当前图片接口最多支持 ' + limit + ' 张参考图，请减少连线，未提交生成'
      : '当前图片接口仅发送文字，请移除参考图或切换图生图渠道，未提交生成');
  }
  if (!remoteTask && kind === 'video' && provider.protocol === 'tela' && (spec.refImageUrls || []).filter(Boolean).length > 6)
    throw Error('Tela 视频接口最多支持 6 张参考图，请减少连线，未提交生成');
  // A previous version could store a hosted Kling order as a string. Only poll it.
  const legacyOrder = typeof remoteTask === 'string' && remoteTask.trim().length > 0 &&
    (isQutuVideo(provider,modelId) || isQutuKling(provider,modelId) ||
      isQutuVideo({...provider,videoFormat:'auto'},modelId));
  if (remoteTask) {
    const sameFormat = remoteTask.id && remoteTask.protocol === provider.protocol &&
      remoteTask.model === modelId && remoteTask.path === new URL(provider.baseUrl).pathname;
    const resumable = kind === 'image'
      ? sameFormat && remoteTask.kind === 'image' && ['kling','dashscope_wan'].includes(provider.protocol)
      : legacyOrder || (sameFormat && !remoteTask.kind && !isQutuVideo(provider,modelId));
    if (!resumable) throw Error('原任务的渠道格式已变更，请恢复原渠道后继续查询');
  }
  if(kind==='video' && provider.protocol==='openai_compat' && !remoteTask){
    const selected = parseExternalApiPreset(spec.modelPreset);
    if(selected?.providerId===provider.id && Array.isArray(provider.videoModels) &&
        !provider.videoModels.some(m=>(m.id||m)===modelId))throw Error('该视频模型已从渠道移除，请在节点重新选择模型');
    const shouldVerifyModelAccess = Boolean(qutuOrigin(provider.baseUrl)) || provider.relayStyle === 'newapi' || provider.relayStyle === 'tokengo';
    if(!isQutuVideo(provider,modelId) && (shouldVerifyModelAccess || (happyWan.test(modelId) && selected?.providerId===provider.id))){
      onProgress?.(null,'正在核对渠道的模型授权…');
      await checkVideoAccess(provider, modelId, signal);
    }
    if(happyWan.test(modelId) && !isQutuVideo(provider,modelId) && effectiveVideoFormat(provider)==='auto'){
      if(qutuOrigin(provider.baseUrl))throw Error('请在商业 API 拉取准确的 HappyWan 模型 ID，再回到节点重新选择');
      if(!isFlatJsonMultiRefVideo(provider,modelId) && !isDirectMultipartVideo(provider,modelId) &&
         spec.mode==='ref2va' && spec.refImageUrls?.length>1)throw Error('该渠道使用通用首尾帧格式，无法按多图参考发送。请按渠道文档选择传图格式');
    }
  }
  if(kind==='video' && (legacyOrder || isQutuVideo(provider,modelId)))return runQutuVideo({...ctx,remoteTask,onRemoteTask});

  if (!remoteTask && kind==='video' && provider.protocol!=='tela' && !isDirectMultipartVideo(provider,modelId) && !isFlatJsonMultiRefVideo(provider,modelId)) {
    const refs = new Set([spec.firstFrameUrl,...(spec.refImageUrls||[])].filter(Boolean));
    if (spec.lastFrameUrl && spec.mode!=='ref2va' && spec.firstFrameUrl) refs.delete(spec.lastFrameUrl);
    if (refs.size>1) throw Error('该接口仅支持首尾帧，无法发送多张参考图。请切换多图渠道或明确指定首帧和尾帧，未提交生成');
  }
  switch (provider.protocol) {
    case 'tela':
      return kind === 'video' ? runTelaVideo(ctx) : runTelaImage(ctx);
    case 'openai_compat':
      return kind === 'video' ? runOpenAiCompatVideo(ctx) : runOpenAiCompatImage(ctx);
    case 'volcengine_ark':
      return kind === 'video' ? runVolcengineArkVideo(ctx) : runVolcengineArkImage(ctx);
    case 'kling':
      return kind === 'video' ? runKlingVideo(ctx) : runKlingImage(ctx);
    case 'dashscope_wan':
      return kind === 'video' ? runDashscopeWanVideo(ctx) : runDashscopeWanImage(ctx);
    case 'minimax_hailuo':
      return kind === 'video' ? runMinimaxHailuoVideo(ctx) : runMinimaxHailuoImage(ctx);
    case 'gemini':
      return kind === 'video' ? runGeminiVideo(ctx) : runGeminiImage(ctx);
    default:
      throw new Error(`不支持的外部 API 协议类型: ${provider.protocol}`);
  }
}

const happyWan = /happy[ _-]?wan/i;

async function readCompatibleModels(base, headers, timeoutMs, signal) {
  const compatBase = resolveCompatBase(base);
  const url = compatBase.endsWith('/models') ? compatBase : `${compatBase}/models`;
  const data = await fetchJson(url, { headers, redirect:'error' }, { timeoutMs, signal });
  const list = data?.data ?? data?.models;
  if (!Array.isArray(list)) throw new Error('未收到模型列表，请检查接口地址和渠道协议。');
  return list;
}

function modelName(model) {
  return String(typeof model === 'string' ? model : model?.id || model?.name || '').trim();
}

// Probe public relay catalogs (New-API /api/pricing & TokenGo /v1/logical-models) without sending user credentials.
async function discoverPublicRelayCatalog(base) {
  const catalog = new Map();
  let relayStyle;
  if (!base || isLocalLoopbackUrl(base)) return { catalog, relayStyle };
  let origin = '';
  try {
    const u = new URL(base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { catalog, relayStyle };
    origin = u.origin;
  } catch {
    return { catalog, relayStyle };
  }
  if (qutuOrigin(base)) relayStyle = 'newapi';

  const [pricingRes, logicalRes] = await Promise.allSettled([
    fetch(`${origin}/api/pricing`, { redirect: 'error', signal: AbortSignal.timeout(2500) }),
    fetch(`${origin}/v1/logical-models`, { redirect: 'error', signal: AbortSignal.timeout(2500) }),
  ]);

  if (pricingRes.status === 'fulfilled' && pricingRes.value.ok) {
    try {
      const data = await pricingRes.value.json();
      if (Array.isArray(data?.data)) {
        relayStyle = 'newapi';
        for (const m of data.data) {
          if (m?.model_name) catalog.set(m.model_name, m);
        }
      }
    } catch { /* ignore non-JSON */ }
  }

  if (logicalRes.status === 'fulfilled' && logicalRes.value.ok) {
    try {
      const data = await logicalRes.value.json();
      const list = Array.isArray(data?.models) ? data.models : Array.isArray(data?.data) ? data.data : null;
      if (list && list.some((m) => m?.param_schema || m?.category)) {
        relayStyle = relayStyle || 'tokengo';
        for (const m of list) {
          const id = m?.id || m?.model_name;
          if (id && !catalog.has(id)) catalog.set(id, m);
        }
      }
    } catch { /* ignore non-JSON */ }
  }

  return { catalog, relayStyle };
}

function classifyRelayModel(id, entry, catalogItem) {
  const cat = String(entry?.category || catalogItem?.category || entry?.type || entry?.modality || '').toLowerCase();
  if (cat === 'video' || /video/.test(cat)) return 'video';
  if (cat === 'image' || /image/.test(cat)) return 'image';

  const capList = [
    ...(Array.isArray(entry?.capabilities) ? entry.capabilities : []),
    ...(Array.isArray(catalogItem?.capabilities) ? catalogItem.capabilities : []),
  ].join(',').toLowerCase();
  if (/video|视频/.test(capList)) return 'video';
  if (/image|生图|文生图|图生图/.test(capList)) return 'image';

  const endpointTypes = [
    ...(Array.isArray(entry?.supported_endpoint_types) ? entry.supported_endpoint_types : []),
    ...(Array.isArray(catalogItem?.supported_endpoint_types) ? catalogItem.supported_endpoint_types : []),
  ].join(',').toLowerCase();
  if (endpointTypes.includes('image') || endpointTypes.includes('midjourney')) return 'image';
  if (endpointTypes.includes('video')) return 'video';

  if (catalogItem?.billing_usage_schema?.seconds) return 'video';

  const lower = String(id || '').toLowerCase();
  // Explicit image markers take precedence before generic model family names like wan/jimeng
  if (/gpt-image|flux|kontext|sd3|sdxl|dall-e|imagen|seedream|kolors|wanx.*t2i|wan2\.\d+-image|qwen-image|recraft|ideogram|nano-banana|banana|midjourney|\bmj\b|hidream|sunburst|image/i.test(lower)) {
    return 'image';
  }
  if (
    happyWan.test(lower) ||
    /veo|sora|kling|seedance|sd2\.|sd-2\.|2\.5flash|2\.0fast|2\.0pro|hailuo|minimax-h|ref2va|fl2va|flf2v|t2v|i2v|v2v|video|vidu|runway|gen-[34]|luma|ray-\d|pika|pixverse|jimeng|hunyuan.*video|wan.*(t2v|i2v|v2v|video)|cogvideo|mochi|skyreels|step-?video|relayvsr|(?:^|[-_/])(384|480|544|720|768|1080)p(?:$|[-_/])|(?:^|[-_])\d{1,2}s$/i.test(lower)
  ) {
    return 'video';
  }
  return 'other';
}

export async function fetchMediaApiModels(provider) {
  const rawBase = cleanBaseUrl(provider?.baseUrl);
  if (!rawBase) throw new Error('请先填写 Base URL');
  const base = provider?.protocol === 'openai_compat' ? resolveCompatBase(rawBase) : rawBase;
  if (!provider?.apiKey && !protocolAllowsEmptyKey(provider?.protocol)) throw new Error('请先填写 API Key');
  const headers = { ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };

  let entries;
  let catalog = new Map();
  let relayStyle = provider?.relayStyle;

  if (provider.protocol === 'gemini') {
    const data = await fetchJson(`${base}/models?pageSize=200`, { headers }, { timeoutMs: 20000 });
    entries = data?.models || [];
  } else if (provider.protocol === 'tela') {
    const { apiBase } = normalizeTelaEndpoints(base);
    const data = await fetchJson(`${apiBase}/models`, { headers }, { timeoutMs: 15000 });
    entries = data?.data || data?.models || [];
  } else if (provider.protocol === 'openai_compat') {
    const [modelsList, pubCatalog] = await Promise.all([
      readCompatibleModels(base, headers, 20000),
      discoverPublicRelayCatalog(base),
    ]);
    entries = modelsList;
    catalog = pubCatalog.catalog;
    relayStyle = pubCatalog.relayStyle ||
      (entries.some((e) => e?.billing_unit && (e?.category || e?.health_score != null)) ? 'tokengo' : undefined) ||
      (entries.some((e) => Array.isArray(e?.supported_endpoint_types)) ? 'newapi' : undefined) ||
      relayStyle;
  } else {
    entries = await readCompatibleModels(base, headers, 20000);
  }

  const imageModels = [];
  const videoModels = [];
  const otherModels = [];
  const records = new Map();
  for (const entry of entries) {
    const id = provider.protocol === 'gemini' ? modelName(entry).replace(/^models\//, '') : modelName(entry);
    if (id) records.set(id, entry);
  }
  for (const [id, entry] of records) {
    const catItem = catalog.get(id);
    const displayLabel = catItem?.display_name_zh || entry?.display_name_zh || id;
    const maxDurationSec = advertisedLimit(entry) ?? advertisedLimit(catItem);
    const video = videoEntry({
      id,
      label: displayLabel,
      ...videoCapabilities(catItem),
      ...videoCapabilities(entry),
      ...(maxDurationSec ? { maxDurationSec } : {}),
    });
    const image = {
      id,
      label: displayLabel,
      ...imageCapabilities(catItem),
      ...imageCapabilities(entry),
    };
    const kind = classifyRelayModel(id, entry, catItem);
    if (kind === 'video') {
      videoModels.push(video);
    } else if (kind === 'image') {
      imageModels.push(image);
    } else if (provider.protocol === 'tela') {
      videoModels.push(video);
      imageModels.push(image);
    } else if (maxDurationSec && !/audio|speech|music|tts/i.test(id)) {
      videoModels.push(video);
    } else {
      otherModels.push({ id, label: displayLabel });
    }
  }
  return {
    ok: true,
    total: records.size,
    ...(relayStyle ? { relayStyle } : {}),
    normalizedBaseUrl: base,
    imageModels,
    videoModels,
    otherModels,
  };
}

export async function testMediaApiProvider(provider) {
  const rawBase = cleanBaseUrl(provider?.baseUrl);
  if (!rawBase) return { ok: false, error: '请先填写 Base URL' };
  const base = provider?.protocol === 'openai_compat' ? resolveCompatBase(rawBase) : rawBase;
  if (!provider?.apiKey && !protocolAllowsEmptyKey(provider?.protocol)) return { ok: false, error: '请先填写 API Key' };
  const started = Date.now();
  const headers = { ...normalizeExtraHeaders(provider.extraHeaders), ...buildAuthHeader(provider) };

  try {
    if (provider.protocol === 'tela') {
      const { apiBase } = normalizeTelaEndpoints(base);
      const data = await fetchJson(`${apiBase}/models`, { headers }, { timeoutMs: 10000 });
      const ids = (data?.data || data?.models || []).map((m) => String(m?.id || m?.name || '')).filter(Boolean);
      const locTag = isLocalLoopbackUrl(apiBase) ? '本机 GPU 串行保护' : '远程并发可用';
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: ids.length
          ? `Tela 已连通（当前模型：${ids.slice(0, 2).join(', ')} · ${locTag}）`
          : `Tela 服务已连通（${Date.now() - started}ms · ${locTag}）`,
      };
    }
    if (provider.protocol === 'gemini') {
      const data = await fetchJson(`${base}/models?pageSize=10`, { headers }, { timeoutMs: 15000 });
      const count = Array.isArray(data?.models) ? data.models.length : 0;
      return { ok: true, latencyMs: Date.now() - started, message: `Gemini 接口已连通（读取到 ${count}+ 个模型）` };
    }
    if (provider.protocol === 'openai_compat' || provider.protocol === 'volcengine_ark') {
      const models = await readCompatibleModels(base, headers, 15000);
      let warning = '';
      if (provider.protocol === 'openai_compat') {
        const ids = models.map(modelName).filter(Boolean);
        const listed = new Set(ids);
        const hasDedicatedCatalog = Boolean(qutuOrigin(base)) || provider.relayStyle === 'newapi' || provider.relayStyle === 'tokengo';
        const missing = (provider.videoModels || []).map(modelName).find((id) => id && !listed.has(id));
        if (missing && hasDedicatedCatalog) throw Error(missingVideoMessage(missing, ids));
        const absent = missing || (provider.imageModels || []).map(modelName).find(id => id && !listed.has(id));
        if (absent) warning = '当前列表未列出「'+absent+'」，请核对型号和分组。';
      }
      const hasHappyWan = models.some(m => happyWan.test(modelName(m)));
      const hint = hasHappyWan ? '，包含 HappyWan' : '';
      return { ok: true, latencyMs: Date.now() - started, message: `接口已连通，读取到 ${models.length} 个模型${hint}。${warning}未验证生成额度，未提交生成任务。` };
    }
    // For protocols without a standard /models listing (kling, dashscope, minimax), verify endpoint reachability & auth
    const probeUrl =
      provider.protocol === 'kling'
        ? `${base.replace(/\/v1$/, '')}/v1/images/generations/health-check-probe`
        : provider.protocol === 'dashscope_wan'
          ? `${base}/api/v1/tasks/health-check-probe`
          : `${base.replace(/\/v1$/, '')}/v1/query/video_generation?task_id=health-check-probe`;
    const res = await fetch(probeUrl, { headers, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, latencyMs: Date.now() - started, error: `鉴权失败 (HTTP ${res.status})，请检查 API Key${provider.protocol === 'kling' ? ' / SecretKey' : ''}` };
    }
    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `通道网络与鉴权正常 (HTTP ${res.status} · ${Date.now() - started}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err?.message || String(err),
    };
  }
}
