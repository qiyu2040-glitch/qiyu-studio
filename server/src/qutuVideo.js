import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import sharp from 'sharp';
import { videoEntry } from './modelDuration.js';

// Known legacy Qutu origins (kept for backward compatibility; no longer required for New-API detection).
export function qutuOrigin(base) {
  return /^https:\/\/(?:api\.qutu\.ltd|www\.qutuai\.xyz)(?::443)?(?:\/v1)?\/*$/i.test(String(base || '').trim())
    ? new URL(String(base).trim()).origin
    : '';
}

export function effectiveVideoFormat(provider) {
  const fmt = provider?.videoFormat;
  if (['multipart', 'json_images', 'images', 'legacy_frames'].includes(fmt)) return fmt;
  return 'auto';
}

export function usesImageArray(provider) {
  const origin = qutuOrigin(provider?.baseUrl);
  if (origin === 'https://api.qutu.ltd') return false;
  if (origin === 'https://www.qutuai.xyz') return true;
  return effectiveVideoFormat(provider) === 'images' || provider?.happyWanFormat === 'images' || provider?.relayStyle === 'newapi';
}

export function isQutuVideo(provider, model) {
  if (provider?.protocol !== 'openai_compat') return false;
  // The exact Qutu Kling route never delegates local files to an image host.
  if (isQutuKling(provider, model)) return false;
  const fmt = effectiveVideoFormat(provider);
  if (fmt !== 'auto') return fmt === 'images';
  const isHappyWan = /^(?:(?:xo|bb|mm|qm)-)?happy[ _-]?wan(?:-|$)/i.test(String(model || '').split('/').pop());
  return isHappyWan && (Boolean(qutuOrigin(provider.baseUrl)) || provider.happyWanFormat === 'images' || provider?.relayStyle === 'newapi');
}

// Preserves exact historical contract for (qm|gm)-kling-4.5-480p-30s on www.qutuai.xyz.
export function isQutuKling(provider, model) {
  return provider?.protocol === 'openai_compat' &&
    qutuOrigin(provider.baseUrl) === 'https://www.qutuai.xyz' &&
    /^(?:qm|gm)-kling-4\.5-480p-30s$/.test(String(model || ''));
}

// Universal New-API / OpenAI /v1/videos direct adapter (JSON URLs or multipart input_reference).
export function isDirectMultipartVideo(provider, model) {
  if (provider?.protocol !== 'openai_compat') return false;
  if (isQutuVideo(provider, model)) return false;
  if (isQutuKling(provider, model)) return true;
  const fmt = effectiveVideoFormat(provider);
  if (fmt === 'multipart') return true;
  if (fmt !== 'auto') return false;
  return provider?.relayStyle === 'newapi' || Boolean(qutuOrigin(provider?.baseUrl));
}

export function qutuMinimum(model, provider) {
  const entry = videoEntry(provider?.videoModels?.find((m) => m.id === model) || { id: model });
  if (entry?.minDurationSec && entry.minDurationSec > 1) return entry.minDurationSec;
  return /^(?:xo-happywan-720p|happywan-(?:480|720|1080)p)$/i.test(String(model || '')) ? 4 : 1;
}

const imageByteLimit = 49_000_000;
const formats = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
  wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', ogg: 'audio/ogg', aac: 'audio/aac',
};

function material(url, fallback) {
  const str = String(url).trim();
  const inline = str.match(/^data:([^;,]+);base64,/i);
  const ext = inline
    ? Object.keys(formats).find((k) => formats[k] === inline[1].toLowerCase())
    : path.extname(str.split(/[?#]/)[0]).slice(1).toLowerCase();
  const mime = Object.hasOwn(formats, ext) ? formats[ext] : undefined;
  const remote = /^https?:\/\//i.test(str);
  if (!mime && !remote) throw Error('不支持该参考素材格式，请使用 PNG、JPG、MP4 或 WAV 等常见格式');
  return { str, inline, remote, ext, mime, kind: mime?.split('/')[0] || fallback };
}

export function isPrivateOrLocalUrl(rawUrl) {
  const u = URL.canParse(rawUrl) ? new URL(rawUrl) : null;
  if (!u || u.username || u.password) return true;
  return /^(?:localhost\.?|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(u.hostname) ||
    /\.(?:local|localhost)$/i.test(u.hostname);
}

// Keep the original IDAT, palette, colour profile and transparency byte for byte.
function pngParts(bytes) {
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') return;
  const parts = [];
  let animated = false, keepFrom = 0;
  for (let start = 8; start + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(start);
    const end = start + 12 + length;
    if (end > bytes.length) return;
    const type = bytes.toString('latin1', start + 4, start + 8);
    if (type === 'acTL') animated = true;
    if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
      if (start > keepFrom) parts.push(bytes.subarray(keepFrom, start));
      keepFrom = end;
    }
    if (type === 'IEND') {
      if (length === 0 && end === bytes.length) {
        parts.push(bytes.subarray(keepFrom));
        return { animated, hasText: keepFrom !== 0, parts };
      }
      return;
    }
    start = end;
  }
}

async function uploadBlob(ref, store) {
  const { str, inline, mime, ext } = ref;
  let file;
  if (inline) {
    file = new Blob([Buffer.from(str.slice(inline[0].length), 'base64')], { type: mime });
  } else {
    const local = store.resolveMediaPath(str);
    if (!local || !fs.existsSync(local)) throw Error('本地参考素材不存在，请重新添加后再生成');
    const real = await fs.promises.realpath(local);
    const roots = [store.mediaDir, store.exportsDir].filter((root) => root && fs.existsSync(root));
    if (!roots.some((root) => {
      const rel = path.relative(fs.realpathSync(root), real);
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
    })) throw Error('请从画布上传参考文件，不能直接读取外部路径');
    if ((await fs.promises.stat(real)).size > imageByteLimit) throw Error('单张参考图请控制在 49 MB 以内');
    file = fs.openAsBlob
      ? await fs.openAsBlob(real, { type: mime })
      : new Blob([await fs.promises.readFile(real)], { type: mime });
  }
  if (!file.size) throw Error('参考素材为空，请重新上传');
  if (ref.kind !== 'image') return { file, ext };
  const bytes = Buffer.from(await file.arrayBuffer());
  const image = sharp(bytes).rotate();
  const meta = await image.metadata();
  if (!meta.exif && !meta.xmp && !meta.iptc && ['jpeg', 'png', 'webp'].includes(meta.format) && formats[ext] === 'image/' + meta.format) {
    if (meta.format === 'png') {
      const png = pngParts(bytes);
      if (png?.hasText) file = new Blob(png.parts, { type: mime });
    }
    return { file, ext };
  }
  if (meta.format === 'jpeg') return { file: new Blob([await image.jpeg({ quality: 96 }).toBuffer()], { type: 'image/jpeg' }), ext: 'jpg' };
  return { file: new Blob([await image.png().toBuffer()], { type: 'image/png' }), ext: 'png' };
}

export function planKlingReferences(spec) {
  return planDirectVideoReferences(spec, null, 'qm-kling-4.5-480p-30s', { strictLegacyKling: true });
}

export function planDirectVideoReferences(spec, provider, modelId, { strictLegacyKling = false } = {}) {
  const legacyKling = strictLegacyKling || isQutuKling(provider, modelId);
  const entry = videoEntry(provider?.videoModels?.find((m) => m.id === modelId) || { id: modelId });
  const maxRefs = legacyKling ? 2 : (entry?.maxReferences ?? 30);
  const minSec = legacyKling ? 4 : (entry?.minDurationSec ?? 1);
  const maxSec = legacyKling ? 30 : (entry?.maxDurationSec ?? 60);

  let prompt = String(spec.prompt ?? '').trim();
  if (!prompt) throw Error((legacyKling ? '趣途可灵' : '当前视频接口') + '需要提示词，未提交生成');

  const seconds = Number(spec.duration ?? 5);
  if (!Number.isInteger(seconds) || seconds < minSec || seconds > maxSec) {
    throw Error(legacyKling ? '趣途可灵此规格支持 4 至 30 秒' : `此模型支持 ${minSec} 至 ${maxSec} 秒，请调整时长`);
  }

  const remoteAudios = (spec.refAudioUrls ?? [spec.refAudioUrl]).filter(Boolean);
  const remoteVideos = (spec.refVideoUrls ?? (spec.firstFrameUrl ? [] : [spec.refVideoUrl])).filter(Boolean);
  if (legacyKling) {
    if (spec.refAudioUrl || spec.refAudioUrls?.length || spec.refVideoUrls?.length ||
        (spec.refVideoUrl && !spec.firstFrameUrl && !spec.refVideoUrls)) {
      throw Error('此可灵模型仅接受图片参考。请移除音视频或先提取视频尾帧');
    }
  } else {
    if (entry?.maxAudioReferences != null && remoteAudios.length > entry.maxAudioReferences) {
      throw Error('该模型最多支持 ' + entry.maxAudioReferences + ' 个音频参考，未提交生成');
    }
    if (entry?.maxVideoReferences != null && remoteVideos.length > entry.maxVideoReferences) {
      throw Error('该模型最多支持 ' + entry.maxVideoReferences + ' 个视频参考，请减少视频或提取尾帧图片');
    }
    for (const mediaUrl of [...remoteAudios, ...remoteVideos]) {
      if (!/^https?:\/\//i.test(String(mediaUrl).trim()) || isPrivateOrLocalUrl(String(mediaUrl).trim())) {
        throw Error('当前直传模式的音视频参考需为公网 HTTP(S) 链接，请更换链接或移除音视频，未提交生成');
      }
    }
  }

  const first = spec.firstFrameUrl, last = spec.lastFrameUrl;
  const refs = [...(spec.refImageUrls || [])];
  for (const frame of [first, last]) if (frame && !refs.includes(frame)) refs.push(frame);
  if (refs.length > maxRefs) {
    throw Error(legacyKling ? '此可灵模型最多支持 2 张参考图，未提交生成' : `此模型最多支持 ${maxRefs} 张参考图，未提交生成`);
  }
  if (!refs.length && !remoteVideos.length && ['flf2v', 'ref2va', 'i2v'].includes(spec.mode)) {
    throw Error('请添加参考图，未提交生成');
  }
  if (spec.mode === 'flf2v') {
    if (legacyKling && spec.qutuKlingOrderedRefs !== true) {
      throw Error('趣途未说明首尾帧映射。请回节点确认按普通双图参考发送，或更换支持首尾帧的模型，未提交生成');
    }
    if (legacyKling && (!first || !last || refs.some((url) => url !== first && url !== last))) {
      throw Error('请明确指定首图和尾图各一张，未提交生成');
    }
    if (first && last) {
      if (legacyKling && refs[0] !== first && /@图\s*\d|<Picture\s*\d/i.test(prompt)) {
        throw Error('首尾图顺序与提示词的图片编号冲突，请先调整参考图顺序');
      }
      if (refs.every((url) => url === first || url === last)) {
        refs.splice(0, refs.length, first, last);
      }
    }
  }

  if (!legacyKling && refs.length) {
    prompt = prompt.replace(/<Picture\s*(\d+)>/gi, '@图$1').trim();
  }

  const materials = refs.map((url) => {
    if (typeof url !== 'string' || !url.trim()) throw Error('存在空白参考图，未提交生成');
    const ref = material(url, 'image');
    if (ref.kind !== 'image') throw Error('参考图片槽位只接受图片文件');
    if (ref.remote) {
      if (isPrivateOrLocalUrl(ref.str)) {
        throw Error('请使用可公开读取的 HTTP(S) 图片链接，或直接选择本地图片文件');
      }
    } else if (!['png', 'jpg', 'jpeg', 'webp'].includes(ref.ext)) {
      throw Error('本地参考图片请使用 PNG、JPEG 或 WebP');
    }
    return ref;
  });

  const local = materials.filter((r) => !r.remote).length;
  if (local && (remoteAudios.length || remoteVideos.length)) {
    throw Error('文件直传未约定同时传递音视频链接。请统一使用公网链接或移除音视频，未提交生成');
  }
  if (local && local !== materials.length) {
    throw Error(legacyKling
      ? '趣途未说明能否混传文件和链接。请全部使用本地图片或全部使用公网链接'
      : '请统一使用本地图片或统一使用公网图片链接，避免混传');
  }
  if (legacyKling && local > 1 && spec.qutuKlingOrderedRefs !== true) {
    throw Error('趣途未说明双文件上传约定，请回节点确认尝试，或使用两张公网参考图。未提交生成');
  }
  return { prompt, seconds, materials, local, remoteAudios, remoteVideos };
}

export async function klingReferenceBody(spec, model, store, headers, signal) {
  return directVideoBody(spec, model, store, headers, signal, null, { strictLegacyKling: true });
}

export async function directVideoBody(spec, model, store, headers, signal, provider = null, { strictLegacyKling = false } = {}) {
  const { prompt, seconds, materials, local, remoteAudios, remoteVideos } = planDirectVideoReferences(
    spec,
    provider,
    model,
    { strictLegacyKling }
  );
  const fields = { model, prompt, seconds, ratio: spec.aspect || '16:9' };
  headers.delete('content-length');
  if (!local) {
    headers.set('content-type', 'application/json');
    if (materials.length) fields.images = materials.map((ref) => ref.str);
    if (remoteVideos?.length) fields.videos = remoteVideos;
    if (remoteAudios?.length) fields.audios = remoteAudios;
    return JSON.stringify(fields);
  }
  headers.delete('content-type');
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
  for (const [i, ref] of materials.entries()) {
    signal?.throwIfAborted();
    let prepared;
    try {
      prepared = await uploadBlob(ref, store);
    } catch {
      throw Error('无法读取参考图 ' + (i + 1) + '，请检查图片或重新上传，未提交生成');
    }
    const { file, ext } = prepared;
    if (file.size > imageByteLimit) throw Error('单张参考图请控制在 49 MB 以内');
    form.append('input_reference', file, 'reference-' + (i + 1) + '.' + ext);
  }
  return form;
}

export function planQutu(spec, model, provider) {
  const images = [], videos = [], audios = [];
  const add = (url, kind) => {
    if (!url) return;
    const ref = material(url, kind);
    ({ image: images, video: videos, audio: audios })[ref.kind].push(ref);
  };
  for (const v of spec.refVideoUrls ?? (spec.firstFrameUrl ? [] : [spec.refVideoUrl])) add(v, 'video');
  for (const a of spec.refAudioUrls ?? [spec.refAudioUrl]) add(a, 'audio');
  for (const url of spec.refImageUrls || []) add(url, 'image');
  for (const frame of [spec.firstFrameUrl, spec.lastFrameUrl]) {
    if (frame && !spec.refImageUrls?.includes(frame)) add(frame, 'image');
  }
  if (images.length > 50 || videos.length > 10 || audios.length > 10) throw Error('参考素材最多 50 张图、10 段视频和 10 段音频');
  if (!images.length && !videos.length && (audios.length || ['i2v', 'ref2va', 'flf2v'].includes(spec.mode)))
    throw Error('请先添加参考图片或视频，纯文字请切换文生视频');
  const minDur = qutuMinimum(model, provider);
  const duration = Number(spec.duration ?? 5);
  if (!Number.isInteger(duration) || duration < minDur) throw Error('此模型单镜最短 ' + minDur + ' 秒，请调整时长');
  let prompt = String(spec.prompt || '').replace(/<Picture\s*(\d+)>/gi, '@图$1').trim();
  const used = new Set(Array.from(prompt.matchAll(/@图(\d+)/g), (m) => Number(m[1])));
  for (const index of used) if (index < 1 || index > images.length) throw Error('提示词中的 @图' + index + ' 没有对应的图片，请检查参考素材顺序');
  const fields = { model, duration, ratio: spec.aspect || '16:9', resolution: String(spec.resolution || '720P').toLowerCase() };
  let entries = [];
  if (spec.mode === 'flf2v' && !used.size) {
    if (images.length !== 2 || videos.length || audios.length) throw Error('首尾帧模式需要两张图，不能混用音视频。多素材请切换参考模式');
    const first = images.find((r) => r.str === spec.firstFrameUrl) || images[0];
    entries = [['first_frame_image', first], ['last_frame_image', images.find((r) => r !== first)]];
  } else {
    const unmentioned = images.map((_, i) => i + 1).filter((i) => !used.has(i)).map((i) => '@图' + i);
    if (unmentioned.length) prompt += '\n参考画面：' + unmentioned.join('、');
    for (const [key, items] of [['referenceImages', images], ['referenceVideos', videos], ['referenceAudios', audios]]) {
      for (const item of items) entries.push([key, item]);
    }
  }
  fields.prompt = prompt.trim();
  if (entries.some(([, r]) => !r.remote && r.kind !== 'image')) throw Error('此线路的本地参考只支持图片。音视频需要公网直链，或改用视频尾帧');
  return { fields, entries };
}

const host = 'https://tmp0.cc/api';
async function revoke({ base, token }, attempt = 0) {
  try {
    const res = await fetch(base + '?token=' + encodeURIComponent(token), { method: 'DELETE', redirect: 'error', signal: AbortSignal.timeout(6500) });
    if (res.status === 404 || res.status === 410 || (res.ok && (await res.json()).success)) return true;
  } catch {}
  if (attempt < 3) setTimeout(() => void revoke({ base, token }, attempt + 1), [15000, 60000, 300000][attempt]).unref();
  return false;
}

function jpegPreviewDigest(bytes) {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return;
  const hash = createHash('sha256');
  let start = 0;
  for (let pos = 2; pos + 4 <= bytes.length;) {
    if (bytes[pos] !== 0xff) return;
    const marker = bytes[pos + 1];
    const length = bytes.readUInt16BE(pos + 2);
    const end = pos + 2 + length;
    if (length < 2 || end > bytes.length) return;
    if (marker === 0xda) {
      if (start) return hash.update(bytes.subarray(start)).digest('hex');
      return;
    }
    if (marker === 0xeb && length >= 10 && bytes.readUInt16BE(pos + 4) === 0x4a50) {
      hash.update(bytes.subarray(start, pos));
      start = end;
    }
    pos = end;
  }
}

async function matchesJpeg(reader, maxBytes, original, preview) {
  const hash = createHash('sha256');
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) return false;
    hash.update(value);
  }
  const actual = hash.digest('hex');
  return actual === original || actual === preview;
}

async function previewCandidates(file, verified) {
  const prefix = Buffer.from(await file.slice(0, 512).arrayBuffer());
  const candidates = [{ size: file.size, prefix }];
  if (verified && file.type === 'image/png' && prefix.length >= 45 &&
     prefix.toString('hex', 0, 8) === '89504e470d0a1a0a' && prefix.readUInt32BE(8) === 13 &&
     prefix.toString('ascii', 12, 16) === 'IHDR' && prefix.toString('ascii', 37, 41) === 'caBX') {
    const after = 45 + prefix.readUInt32BE(33);
    if (after + 12 <= file.size) {
      const rest = Buffer.from(await file.slice(after, after + 512 - 33).arrayBuffer());
      candidates.push({ size: file.size - (after - 33), prefix: Buffer.concat([prefix.subarray(0, 33), rest]) });
    }
  }
  return candidates;
}

async function pngPixels(bytes) {
  const png = pngParts(bytes);
  if (!png || png.animated) return;
  const image = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
  const meta = await image.metadata();
  if (meta.format !== 'png' || meta.depth !== 'uchar' || (meta.orientation ?? 1) !== 1) return;
  const hash = createHash('sha256');
  hash.update(meta.width + 'x' + meta.height + ':');
  if (meta.icc) hash.update(meta.icc);
  for await (const part of image.toColourspace('srgb').ensureAlpha().raw()) hash.update(part);
  return hash.digest('hex');
}

async function matchesPng(reader, file, signal) {
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > imageByteLimit) return false;
    parts.push(value);
  }
  signal.throwIfAborted();
  try {
    const actual = await pngPixels(Buffer.concat(parts, size));
    if (!actual) return false;
    signal.throwIfAborted();
    return actual === await pngPixels(Buffer.from(await file.arrayBuffer()));
  } catch {
    signal.throwIfAborted();
    return false;
  }
}

async function checkPreview(url, file, receipt, signal) {
  let jpegDigest, original;
  if (receipt.sha256) {
    const hash = createHash('sha256');
    if (file.type === 'image/jpeg') {
      const bytes = Buffer.from(await file.arrayBuffer());
      hash.update(bytes);
      jpegDigest = jpegPreviewDigest(bytes);
    } else {
      for await (const part of file.stream()) hash.update(part);
    }
    original = hash.digest('hex');
    if (original !== String(receipt.sha256).toLowerCase()) {
      throw Error('临时图片上传校验不一致，尚未提交生成');
    }
  }
  const candidates = await previewCandidates(file, !!receipt.sha256);
  const target = Math.min(...candidates.map((c) => c.prefix.length));
  let reason = '连接失败', fullPng = false;
  for (let n = 0; n < 3; n++) {
    signal?.throwIfAborted();
    if (n) await delay(n * 1000, undefined, { signal });
    const full = jpegDigest || fullPng;
    const timeout = AbortSignal.timeout(full ? 60000 : 20000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res, reader;
    try {
      res = await fetch(url, {
        headers: full ? { 'Accept-Encoding': 'identity' } : { Range: 'bytes=0-' + (target - 1), 'Accept-Encoding': 'identity' },
        redirect: 'error', cache: 'no-store', signal: requestSignal
      });
      if (![200, 206].includes(res.status)) {
        reason = 'HTTP ' + res.status;
        if ([401, 403, 410, 429].includes(res.status)) break;
        continue;
      }
      if (!res.body || res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== file.type) {
        reason = '未返回预期图片类型';
        continue;
      }
      if (jpegDigest) {
        reader = res.body.getReader();
        if (await matchesJpeg(reader, file.size, original, jpegDigest)) return;
        reason = '图片内容不匹配';
        break;
      }
      if (fullPng) {
        if (res.status !== 200 || res.headers.has('content-range')) {
          reason = '未返回完整图片';
          continue;
        }
        reader = res.body.getReader();
        const same = await matchesPng(reader, file, requestSignal);
        requestSignal.throwIfAborted();
        if (same) return;
        reason = '图片内容不匹配';
        break;
      }
      let possible = candidates;
      if (res.status === 206) {
        const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(res.headers.get('content-range') || '');
        possible = possible.filter((c) => range && Number(range[1]) + 1 === target && Number(range[2]) === c.size);
      } else if (!res.headers.has('content-encoding') && res.headers.has('content-length')) {
        possible = possible.filter((c) => Number(res.headers.get('content-length')) === c.size);
      }
      if (!possible.length) reason = '图片大小不匹配';
      reader = res.body.getReader();
      let offset = 0;
      while (possible.length && offset < target) {
        const { done, value } = await reader.read();
        if (done) { reason = '图片读取中断'; break; }
        const count = Math.min(value.length, target - offset);
        possible = possible.filter((c) => c.prefix.subarray(offset, offset + count).equals(value.subarray(0, count)));
        if (!possible.length) { reason = '图片内容不匹配'; break; }
        offset += count;
      }
      if (offset === target) return;
      if (!possible.length && original && file.type === 'image/png') {
        fullPng = true;
        n = -1;
      }
    } catch {
      signal?.throwIfAborted();
      reason = timeout.aborted ? '读取超时' : '网络连接失败';
    } finally {
      if (reader) await reader.cancel().catch(() => {});
      else await res?.body?.cancel().catch(() => {});
    }
  }
  throw Error('临时图片链接验证失败（' + reason + '），尚未提交生成');
}

export function temporaryImages() {
  const pending = [];
  const uploaded = new Map();
  return {
    async publish(ref, store, signal) {
      if (uploaded.has(ref.str)) return uploaded.get(ref.str);
      const { file, ext } = await uploadBlob(ref, store);
      if (file.size > imageByteLimit) throw Error('单张参考图请控制在 49 MB 以内');
      signal?.throwIfAborted();
      const form = new FormData();
      form.set('file', file, 'ref.' + ext);
      form.set('expires', '1h');
      let data;
      try {
        const result = await fetch(host + '/v2/upload', { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(90000) });
        if (result.status === 429) throw Object.assign(Error('临时图片服务限流，请稍后重试。尚未提交生成'), { limited: true });
        if (result.ok) data = await result.json();
      } catch (err) { if (err.limited) throw err; }
      if (!data?.success || !data.deleteToken || !(/^[A-Za-z0-9]{12}$/.test(data.fileId))) throw Error('临时图片上传失败，请检查 tmp0.cc 连接。尚未提交生成');
      const base = host + '/file/' + data.fileId;
      pending.push({ base, token: data.deleteToken });
      signal?.throwIfAborted();
      if (data.fileInfo?.expires !== '1h') throw Error('无法确认图片过期时间，已停止提交');
      const url = base + '/preview';
      await checkPreview(url, file, data, signal);
      uploaded.set(ref.str, url);
      return url;
    },
    async close() {
      uploaded.clear();
      return (await Promise.all(pending.splice(0).map((x) => revoke(x)))).every(Boolean);
    }
  };
}

export async function qutuBody(spec, model, store, headers, signal, images, onProgress, arrayFormat = false, provider = null) {
  const { fields, entries } = planQutu(spec, model, provider);
  const local = entries.filter(([, r]) => !r.remote);
  if (local.length && spec.qutuImageHost !== 'tmp0.cc') throw Error('请刷新画布，并在生成前确认使用临时图片链接');
  headers.delete('content-length');
  headers.set('content-type', 'application/json');
  let i = 0;
  for (const [key, r] of entries) {
    signal?.throwIfAborted();
    let url = r.str;
    if (!r.remote) {
      i++;
      onProgress?.(null, '正在准备临时参考图 ' + i + ' / ' + local.length);
      try {
        url = await images.publish(r, store, signal);
      } catch (err) {
        signal?.throwIfAborted();
        if (err.name === 'AbortError') throw err;
        if (err.message?.startsWith('临时图片')) {
          err.message = '本地参考图 ' + i + '/' + local.length + '（' + r.ext.toUpperCase() + '）' + err.message;
        }
        throw err;
      }
    }
    if (key.startsWith('reference')) (fields[key] ??= []).push(url);
    else fields[key] = url;
  }
  if (arrayFormat) {
    const { model: m, prompt, duration: seconds, ratio, referenceImages, referenceVideos: videos,
      referenceAudios: audios, first_frame_image, last_frame_image } = fields;
    const refs = referenceImages || (first_frame_image ? [first_frame_image, last_frame_image] : undefined);
    return JSON.stringify({ model: m, prompt, seconds, ratio, images: refs, videos, audios });
  }
  return JSON.stringify(fields);
}
