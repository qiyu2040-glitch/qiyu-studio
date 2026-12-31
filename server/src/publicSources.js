import path from 'node:path';
import { readJson, saveJson } from './localProfiles.js';
export const sources = {
  git: [
    ['GitHub', 'https://github.com/'],
    ['GH Proxy · 第三方', 'https://gh-proxy.com/https://github.com/'],
  ],
  pip: [
    ['PyPI', 'https://pypi.org/simple/'],
    ['清华 TUNA', 'https://pypi.tuna.tsinghua.edu.cn/simple/'],
    ['阿里云', 'https://mirrors.aliyun.com/pypi/simple/'],
  ],
  hf: [
    ['Hugging Face', 'https://huggingface.co/'],
    ['HF-Mirror · 第三方', 'https://hf-mirror.com/'],
  ],
};
const probe = {
  git: 'Comfy-Org/ComfyUI.git/info/refs?service=git-upload-pack',
  pip: 'pip/',
  hf: 'api/models?limit=1',
};
function validated(input) {
  const out = {};
  for (const [kind, rows] of Object.entries(sources)) {
    const value = input?.[kind] ?? -1;
    if (!Number.isInteger(value) || value < -1 || value >= rows.length) throw Error('来源不存在，请重新选择');
    out[kind] = value;
  }
  return out;
}
export function sourceSettings(data, choice) {
  const file = path.join(data, 'studio-sources.json');
  const selected = validated(choice ?? readJson(file, {}));
  if (choice) saveJson(file, selected);
  return { selected, sources };
}
export function sourceUrl(settings, type) {
  const row = sources[type][settings?.selected?.[type]];
  return row?.[1] || '';
}
export function publicModelUrl(raw, settings) {
  const base = sourceUrl(settings, 'hf');
  if (!base || typeof raw !== 'string') return raw;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return raw;
  }
  if (
    u.origin !== 'https://huggingface.co' ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !/^\/[\w.-]+\/[\w.-]+\/resolve\/[^/]+\/.+/.test(u.pathname)
  )
    return raw;
  return base + u.pathname.slice(1);
}
export function cloneUrl(repo, settings) {
  const base = sourceUrl(settings, 'git');
  return base && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repo)
    ? repo.replace('https://github.com/', base)
    : repo;
}
export async function measureSources(request = fetch) {
  const testedAt = new Date().toISOString();
  return Promise.all(
    Object.entries(sources).flatMap(([kind, rows]) =>
      rows.map(async ([name, base], index) => {
        const start = performance.now();
        let r, reader;
        try {
          r = await request(base + probe[kind], { signal: AbortSignal.timeout(8000), headers: { Accept: '*/*' } });
          if (!r.ok) {
            return { kind, index, name, base, ms: null, testedAt, error: `HTTP ${r.status}` };
          }
          if (!r.body) {
            return { kind, index, name, base, ms: null, testedAt, error: '空响应' };
          }
          reader = r.body.getReader();
          const chunk = await reader.read();
          const sample = Buffer.from(chunk.value || []).toString('utf8');
          const valid =
            kind === 'git'
              ? sample.includes('git-upload-pack')
              : kind === 'pip'
                ? /pip[-_]|simple\.v1|<a href=/i.test(sample)
                : sample.trim().startsWith('[');
          if (!valid) {
            return { kind, index, name, base, ms: null, testedAt, error: '返回内容非预期格式' };
          }
          return { kind, index, name, base, ms: Math.max(1, Math.round(performance.now() - start)), testedAt, error: '' };
        } catch (err) {
          const msg = String(err?.name || err?.message || '');
          const reason =
            /TimeoutError|aborted|timeout/i.test(msg)
              ? '连接超时 (8s)'
              : /ENOTFOUND|EAI_AGAIN/i.test(msg)
                ? 'DNS 解析失败'
                : /ECONNREFUSED|ECONNRESET|UND_ERR|fetch failed/i.test(msg)
                  ? '网络不可达或连接中断'
                  : '访问受限';
          return { kind, index, name, base, ms: null, testedAt, error: reason };
        } finally {
          if (reader) await reader.cancel().catch(() => {});
          else if (r?.body && !r.body.locked) await r.body.cancel().catch(() => {});
        }
      }),
    ),
  );
}
export async function publicJSON(url, request = fetch) {
  const r = await request(url, {
    signal: AbortSignal.timeout(12000),
    headers: { Accept: 'application/json', 'User-Agent': 'QiyuStudio-Local' },
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw Error('来源返回 HTTP ' + r.status + '，请稍后重试或切换来源');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of r.body) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) throw Error('响应过大，请缩小搜索范围');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw Error('来源未提供有效的 JSON 数据');
  }
}
const model = /\.(?:safetensors|gguf|onnx|bin|pth|ckpt|pt)$/i;
const sha = (s) => (/^[a-f0-9]{64}$/i.test(s) ? s.toLowerCase() : '');

export function inferModelTargetDir({ repo = '', filename = '', kind = '', tags = [] } = {}) {
  const k = String(kind || '').trim().toLowerCase();
  if (k === 'vae') return { suggestedDir: 'vae', dirConfidence: 'matched' };
  if (['lora', 'locon', 'dora'].includes(k)) return { suggestedDir: 'loras', dirConfidence: 'matched' };
  if (k === 'controlnet') return { suggestedDir: 'controlnet', dirConfidence: 'matched' };
  if (k === 'upscaler') return { suggestedDir: 'upscale_models', dirConfidence: 'matched' };
  if (['textualinversion', 'embedding'].includes(k)) return { suggestedDir: 'embeddings', dirConfidence: 'matched' };
  if (k === 'checkpoint') return { suggestedDir: 'checkpoints', dirConfidence: 'matched' };

  const hay = [repo, filename, ...(Array.isArray(tags) ? tags : [])].join(' ').toLowerCase();
  if (/(?:^|[\W_/.-])(vae|sd-vae|taesd|kl-f8|ae\.safetensors)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'vae', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(controlnet|openpose|canny|union[-_]promax)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'controlnet', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(lora|lycoris|locon|dora)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'loras', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(esrgan|realesrgan|swinir|upscale|4x[-_]|2x[-_])(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'upscale_models', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(clip[-_]?vision|siglip)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'clip_vision', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(t5xxl|umt5|text[-_]?encoder|qwen.*vl|clip[-_]?l|clip[-_]?g)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'text_encoders', dirConfidence: 'matched' };
  if (/\.gguf$/i.test(filename) || /(?:^|[\W_/.-])(flux1|wan2|hunyuan[-_]?video|minimax[-_]?h3|moss[-_]?image|unet|diffusion[-_]?models)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'diffusion_models', dirConfidence: 'matched' };
  if (/(?:^|[\W_/.-])(sdxl|sd[-_]?1\.?5|illustrious|noobai|pony|checkpoint)(?:$|[\W_/.-])/i.test(hay))
    return { suggestedDir: 'checkpoints', dirConfidence: 'matched' };
  return { suggestedDir: 'checkpoints', dirConfidence: 'uncertain' };
}

export async function searchModels({ source, query, repo, cursor }, request = fetch) {
  if (!['hf', 'mirror', 'civitai'].includes(source)) throw Error('请选择模型站');
  const base = sources.hf[source === 'mirror' ? 1 : 0][1];
  if (repo && source !== 'civitai') {
    if (!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(repo) || repo.length > 220) throw Error('仓库名有误');
    const d = await publicJSON(base + 'api/models/' + repo + '?blobs=true', request);
    const revision = /^[\da-f]{40}$/.test(d.sha) ? d.sha : 'main';
    const repoInfer = inferModelTargetDir({ repo, tags: d.tags || [] });
    const files = (d.siblings || [])
      .filter((x) => model.test(x.rfilename) && !/(?:^|\/)\.\.?(?:\/|$)|[\\?#]/.test(x.rfilename))
      .map((x) => {
        const fileInfer = inferModelTargetDir({ repo, filename: x.rfilename, tags: d.tags || [] });
        return {
          label: x.rfilename,
          filename: path.posix.basename(x.rfilename),
          sizeBytes: +x.size || 0,
          sha256: sha(x.lfs?.sha256),
          suggestedDir: fileInfer.suggestedDir,
          dirConfidence: fileInfer.dirConfidence,
          url: base + repo + '/resolve/' + revision + '/' + x.rfilename.split('/').map(encodeURIComponent).join('/'),
        };
      });
    return {
      files: files.slice(0, 500),
      total: files.length,
      suggestedDir: files[0]?.suggestedDir || repoInfer.suggestedDir,
      dirConfidence: files[0]?.dirConfidence || repoInfer.dirConfidence,
    };
  }
  const term = String(query || '').trim();
  if (!term || term.length > 120 || /[\\/:?@]|(?:sk-|hf_|ghp_)[\w-]{8}/i.test(term))
    throw Error('只填写公开模型名称，请勿输入路径、链接或密钥');
  if (source === 'civitai') {
    const params = new URLSearchParams({
      query: term,
      limit: '12',
      nsfw: 'false',
      ...(/^[\w=-]{1,110}$/.test(cursor || '') ? { cursor } : {}),
    });
    const d = await publicJSON('https://civitai.com/api/v1/models?' + params, request);
    const files = [];
    for (const m of d.items || [])
      if (!m.nsfw)
        for (const v of (m.modelVersions || []).slice(0, 10))
          for (const f of v.files || []) {
            if (
              !model.test(f.name) ||
              !/^https:\/\/civitai\.com\/api\/download\/models\/\d+(?:\?|$)/.test(f.downloadUrl) ||
              !Number.isInteger(+v.id)
            )
              continue;
            const url = new URL(f.downloadUrl);
            if ([...url.searchParams.keys()].some((k) => !['type', 'format', 'size', 'fp'].includes(k))) continue;
            const fileInfer = inferModelTargetDir({ filename: f.name, kind: m.type, tags: m.tags || [] });
            files.push({
              label: m.name + ' · ' + v.name + ' · ' + f.name,
              filename: f.name,
              url: url.href,
              sizeBytes: Math.round(+f.sizeKB * 1024) || 0,
              sha256: sha(f.hashes?.SHA256),
              kind: m.type,
              suggestedDir: fileInfer.suggestedDir,
              dirConfidence: fileInfer.dirConfidence,
            });
          }
    const queryInfer = inferModelTargetDir({ repo: term });
    return {
      files,
      total: files.length,
      cursor: d.metadata?.nextCursor || null,
      suggestedDir: files[0]?.suggestedDir || queryInfer.suggestedDir,
      dirConfidence: files[0]?.dirConfidence || queryInfer.dirConfidence,
    };
  }
  const d = await publicJSON(base + 'api/models?search=' + encodeURIComponent(term) + '&limit=30', request);
  const queryInfer = inferModelTargetDir({ repo: term });
  return {
    suggestedDir: queryInfer.suggestedDir,
    dirConfidence: queryInfer.dirConfidence,
    repos: d
      .filter((x) => !x.private && x.id)
      .map((x) => {
        const inf = inferModelTargetDir({ repo: x.id, tags: x.tags || [] });
        return {
          name: x.id,
          downloads: x.downloads || 0,
          gated: !!x.gated,
          suggestedDir: inf.suggestedDir,
          dirConfidence: inf.dirConfidence,
        };
      }),
  };
}
