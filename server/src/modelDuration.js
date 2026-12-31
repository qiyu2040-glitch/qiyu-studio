// Limit commercial generation to a minute even if a provider advertises more.
function seconds(value) {
  const m = /^(\d+(?:\.\d+)?)\s*(?:s|sec(?:onds?)?|秒)?$/i.exec(String(value ?? '').trim());
  const n = m && Math.floor(Number(m[1]));
  return n > 0 ? Math.min(n, 60) : undefined;
}

function schemaRoot(model) {
  return model?.param_schema || model?.input_schema?.properties || model?.inputSchema?.properties || model?.parameters || null;
}

const NON_OUTPUT_DURATION_RE = /(?:参考|输入|超时|音频|上传|input|reference|timeout|audio)[^；;\n，,。]{0,18}\d+\s*(?:[-–—~～至]\s*\d+\s*)?(?:秒|s(?:ec(?:onds?)?)?\b)/i;

export function advertisedLimit(model) {
  if (!model || typeof model !== 'object') return;
  const schema = schemaRoot(model);
  for (const data of [model, model.capabilities, model.capabilities?.video, model.video, model.limits,
    model.metadata, model.parameters, schema]) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    for (const field of ['maxDurationSec', 'maxDuration', 'maxDurationSeconds', 'max_duration',
      'max_duration_seconds', 'max_duration_sec', 'max_video_duration', 'max_video_duration_seconds',
      'maxVideoDuration', 'maxVideoDurationSeconds', 'max_output_duration', 'max_output_duration_seconds']) {
      const n = seconds(data[field]);
      if (n) return n;
    }
    const n = seconds(data.duration?.maximum ?? data.duration?.max ?? data.seconds?.maximum ?? data.seconds?.max);
    if (n) return n;
    const options = data.supported_durations ?? data.supportedDurations ?? data.durations ?? data.duration?.enum ?? data.seconds?.enum ?? data.duration;
    if (Array.isArray(options)) {
      const durations = options.map(seconds).filter(Boolean);
      if (durations.length) return Math.max(...durations);
    }
  }
  if (Array.isArray(model.capabilities)) {
    for (const cap of model.capabilities) {
      const m = /(?:长视频|最长|上限)\s*(\d+)\s*秒/i.exec(String(cap || ''));
      if (m && seconds(m[1])) return seconds(m[1]);
    }
  }
  // Only accept unambiguous output durations, never prices, reference lengths or timeouts.
  const desc = String(model.description_zh || model.description || '').slice(0, 2048);
  const limits = new Set();
  for (const clause of desc.split(/[；;\n，,。]/)) {
    const part = clause.replace(/\d+\s*(?:图|音频|视频|段参考(?:音频|视频))(?=\s|$)/g, '');
    if (NON_OUTPUT_DURATION_RE.test(part)) continue;
    const choices = part.match(/时长可选\s*[:：]?\s*(\d+(?:[\s、/]+\d+)+)\s*秒/);
    if (choices) {
      const max = Math.max(...choices[1].split(/[\s、/]+/).map(Number));
      if (seconds(max)) limits.add(seconds(max));
    }
    const explicitMax = /(?:最长(?:时长)?|最大时长|上限|up to|max(?:imum)? duration)\s*[:：为]?\s*(\d+)\s*(?:秒|s(?:ec(?:onds?)?)?\b)/ig;
    for (const match of part.matchAll(explicitMax)) {
      if (seconds(match[1])) limits.add(seconds(match[1]));
    }
    const range = /(?:^|[\s:：]|支持|生成|输出|时长范围)\s*(\d+)\s*(?:秒|s)?\s*[-–—~～至]\s*(\d+)\s*(?:秒|s(?:ec(?:onds?)?)?\b)/ig;
    for (const match of part.matchAll(range)) {
      if (seconds(match[2])) limits.add(seconds(match[2]));
    }
  }
  if (limits.size === 1) return [...limits][0];
}

export function advertisedMinimum(model, id) {
  if (model && typeof model === 'object') {
    const direct = seconds(model.minDurationSec ?? model.min_duration ?? model.min_duration_sec);
    if (direct) return direct;
    const schema = schemaRoot(model);
    const sMin = seconds(schema?.duration?.minimum ?? schema?.duration?.min ?? schema?.seconds?.minimum);
    if (sMin) return sMin;
    const enumOpts = schema?.duration?.enum ?? schema?.seconds?.enum;
    if (Array.isArray(enumOpts)) {
      const nums = enumOpts.map(seconds).filter(Boolean);
      if (nums.length) return Math.min(...nums);
    }
    const desc = String(model.description_zh || model.description || '').slice(0, 2048);
    const mins = new Set();
    for (const clause of desc.split(/[；;\n，,。]/)) {
      const part = clause.replace(/\d+\s*(?:图|音频|视频|段参考(?:音频|视频))(?=\s|$)/g, '');
      if (NON_OUTPUT_DURATION_RE.test(part)) continue;
      const range = /(?:^|[\s:：]|支持|生成|输出|时长范围)\s*(\d+)\s*(?:秒|s)?\s*[-–—~～至]\s*\d+\s*(?:秒|s(?:ec(?:onds?)?)?\b)/ig;
      for (const match of part.matchAll(range)) {
        if (seconds(match[1])) mins.add(seconds(match[1]));
      }
    }
    if (mins.size === 1) return [...mins][0];
  }
  const name = String(id || model?.id || '').split('/').pop().toLowerCase();
  if (/^(?:xo-happywan-720p|happywan-(?:480|720|1080)p)$/i.test(name)) return 4;
  if (/kling-4\.5-/.test(name)) return 4;
  return undefined;
}

function suffixDurationLimit(id) {
  const name = String(id || '').split('/').pop().toLowerCase();
  const m = /(?:^|[-_])(\d{1,2})s(?:$|[-_])/.exec(name);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 4 && n <= 60 ? n : undefined;
}

// Use advertised capabilities first, then universal naming conventions, then known family defaults.
export function modelLimit(id, metadata, resolution) {
  const advertised = advertisedLimit(metadata);
  if (advertised) return advertised;
  const name = String(id || '').split('/').pop().toLowerCase();
  const fromSuffix = suffixDurationLimit(name);
  if (fromSuffix) return fromSuffix;
  if (name === 'mm-happywan-x2') return String(resolution).toLowerCase() === '480p' ? 40 : 20;
  if (name === 'qm-happywan-x1') return 40;
  if (name === 'qm-happywan-x2') return 20;
  if (/^(?:(?:xo|bb|qm)-)?happy[ _-]?wan(?:-prime(?:-us)?|-(?:480|720|1080)p)?$/.test(name)) return 45;
}

function parseModeTokens(rawModes) {
  if (!Array.isArray(rawModes)) return [];
  const mapped = new Set();
  for (const item of rawModes) {
    const s = String(item || '').toLowerCase().trim();
    if (/^(t2v|text-to-video|text2video)$/.test(s)) mapped.add('t2v');
    else if (/^(i2v|first-frame|image-to-video|image2video)$/.test(s)) mapped.add('i2v');
    else if (/^(flf2v|first-last|first-last-frame)$/.test(s)) mapped.add('flf2v');
    else if (/^(ref2va|reference|multi-reference)$/.test(s)) mapped.add('ref2va');
  }
  return [...mapped];
}

export function imageCapabilities(entry) {
  const schema = schemaRoot(entry);
  const desc = String(entry?.description_zh || entry?.description || '');
  const rawRefs =
    entry?.maxReferences ??
    entry?.max_reference_images ??
    schema?.images?.max_items ??
    schema?.image?.max_items ??
    desc.match(/最多\s*(\d+)\s*张(?:参考)?图/)?.[1] ??
    desc.match(/(?:^|\s)(\d+)\s*图(?=\s|$|[，,；;])/)?.[1];
  const refs = Number(rawRefs);
  const values = {};
  if (Number.isInteger(refs) && refs >= 0) values.maxReferences = refs;
  return values;
}

export function videoCapabilities(entry) {
  const data = (entry?.capabilities && !Array.isArray(entry.capabilities) ? (entry.capabilities.video || entry.capabilities) : null) || entry || {};
  const schema = schemaRoot(entry);
  const capTags = Array.isArray(entry?.capabilities) ? entry.capabilities.map((x) => String(x || '')) : [];
  const desc = String(entry?.description_zh || entry?.description || '');

  const rawResolutions =
    data.resolutions ??
    data.supported_resolutions ??
    data.resolution?.enum ??
    schema?.resolution?.enum ??
    (capTags.filter((t) => /^(384|480|544|720|768|1080)p$/i.test(t)).length
      ? capTags.filter((t) => /^(384|480|544|720|768|1080)p$/i.test(t))
      : desc.match(/仅\s*(\d{3,4}p)/i)?.slice(1));

  const rawModes = data.modes ?? data.supported_modes ?? schema?.mode?.enum;

  const rawRefs =
    data.maxReferences ??
    data.max_reference_images ??
    schema?.images?.max_items ??
    desc.match(/最多\s*(\d+)\s*张(?:参考)?图/)?.[1] ??
    desc.match(/(?:^|[\s，,；;])(\d+)\s*图(?=\s|$|[，,；;])/)?.[1];

  const sharedMedia = Number(desc.match(/音视频合计\s*(\d+)\s*段/)?.[1]);
  const rawVideos =
    data.maxVideoReferences ??
    schema?.videos?.max_items ??
    desc.match(/(?:^|[\s，,；;])(\d+)\s*(?:段参考)?视频(?=\s|$|[，,；;）)])/)?.[1] ??
    (Number.isInteger(sharedMedia) ? sharedMedia : undefined);
  const rawAudios =
    data.maxAudioReferences ??
    schema?.audios?.max_items ??
    desc.match(/(?:^|[\s，,；;])(\d+)\s*(?:段参考)?音频(?=\s|$|[，,；;）)])/)?.[1] ??
    (Number.isInteger(sharedMedia) ? sharedMedia : undefined);

  const refs = Number(rawRefs);
  const videoRefs = Number(rawVideos);
  const audioRefs = Number(rawAudios);
  const price = Number(data.pricePerSecond ?? data.price_per_second_cny);
  const minSec = advertisedMinimum(entry, entry?.id);

  const values = {};
  const list = (arr, regex) => Array.isArray(arr) ? arr.map((v) => String(v).toLowerCase()).filter((v) => regex.test(v)) : [];
  const known = [...new Set(list(rawResolutions, /^(384|480|544|720|768|1080)p$/).map((v) => v.toUpperCase()))];
  if (known.length) values.resolutions = known;

  const supported = parseModeTokens(rawModes);
  if (supported.length) values.modes = supported;

  if (Number.isInteger(refs) && refs >= 0) values.maxReferences = refs;
  if (Number.isInteger(videoRefs) && videoRefs >= 0) values.maxVideoReferences = videoRefs;
  if (Number.isInteger(audioRefs) && audioRefs >= 0) values.maxAudioReferences = audioRefs;
  if (minSec && minSec > 1) values.minDurationSec = minSec;
  if (price > 0 && Number.isFinite(price)) values.pricePerSecond = price;
  return values;
}

export function videoEntry(entry) {
  // Resolution-dependent defaults must not be persisted as a single fixed limit.
  if (typeof entry === 'string') entry = { id: entry, label: entry };
  if (!entry?.id) return entry;
  const lower = String(entry.id).split('/').pop().toLowerCase();
  if (/^(?:qm|gm)-kling-4\.5-(480|720|1080)p-\d+s$/.test(lower)) {
    const resMatch = lower.match(/-(480|720|1080)p-/);
    entry = {
      ...entry,
      resolutions: entry.resolutions?.length ? entry.resolutions : [resMatch[1] + 'P'],
      maxReferences: entry.maxReferences ?? 2,
      minDurationSec: entry.minDurationSec ?? 4,
    };
  }
  const tokenRes = lower.match(/(?:^|[-_])(384|480|544|720|768|1080)p(?:$|[-_])/i);
  if (tokenRes && !entry.resolutions?.length && lower !== 'mm-happywan-x2') {
    entry = { ...entry, resolutions: [tokenRes[1].toUpperCase() + 'P'] };
  }
  if (lower === 'mm-happywan-x2' && !advertisedLimit(entry)) {
    return { resolutions: ['720P', '480P'], ...entry, maxDurationByResolution: { '480P': 40, default: 20 } };
  }
  const minDurationSec = entry.minDurationSec ?? advertisedMinimum(entry, entry.id);
  if (minDurationSec && minDurationSec > 1 && !entry.minDurationSec) {
    entry = { ...entry, minDurationSec };
  }
  const maxDurationSec = modelLimit(entry.id, entry);
  return maxDurationSec ? { ...entry, maxDurationSec } : entry;
}
