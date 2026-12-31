import type { MediaApiConfig, MediaApiModelEntry } from '../types/canvas';

export const qutuNotice = '当前视频模型需要公网图片链接。仅本次任务的本地参考图会临时上传到 tmp0.cc，持链接者可访问。任务结束会自动请求删除，异常退出约 1 小时到期，本地原图保留。';

export function knownQutu(base: string) {
  return /^https:\/\/(?:api\.qutu\.ltd|www\.qutuai\.xyz)(?::443)?(?:\/v1)?\/*$/i.test((base || '').trim());
}

export function isCompatVideoPreset(preset: string | undefined, config: MediaApiConfig) {
  return !!preset?.startsWith('api:') &&
    config.providers.some(p => p.id === preset.split(':')[1] && p.protocol === 'openai_compat');
}

export function qutuVideo(preset: string | undefined, config: MediaApiConfig) {
  if (!preset?.startsWith('api:')) return false;
  if (qutuKling(preset, config)) return false;
  const [, pid, ...rest] = preset.split(':');
  const provider = config.providers.find((p) => p.id === pid);
  if (provider?.protocol !== 'openai_compat') return false;
  if (provider.videoFormat && provider.videoFormat !== 'auto') return provider.videoFormat === 'images';
  const isHappyWan = /^(?:(?:xo|bb|mm|qm)-)?happy[ _-]?wan(?:-|$)/i.test(rest.join(':').split('/').pop() || '');
  return isHappyWan && (knownQutu(provider.baseUrl) || provider.happyWanFormat === 'images' || provider.relayStyle === 'newapi');
}

export function qutuKling(preset: string | undefined, config: MediaApiConfig) {
  if (!/^api:[^:]+:(qm|gm)-kling-4\.5-480p-30s$/.test(preset || '')) return false;
  const provider = config.providers.find((p) => p.id === preset?.split(':')[1]);
  return provider?.protocol === 'openai_compat' &&
    /^https:\/\/www\.qutuai\.xyz(?::443)?(?:\/v1)?\/*$/i.test(provider.baseUrl.trim());
}

// Only the current submission is annotated. Never rewrite the node or its frame pins.
export function klingReferenceNotice(frames: boolean, files: boolean) {
  return [
    frames ? '趣途可灵未说明如何锁定首尾帧。继续将按首图、尾图的顺序作为两张普通参考图提交，无法保证起止画面。' : '',
    files ? '两张本地图将直接传给趣途。文档未确认多文件字段约定，尝试可能失败。' : '',
  ].filter(Boolean).join('\n');
}

function suffixDurationLimit(modelId: string): number | undefined {
  const name = modelId.split('/').pop()?.toLowerCase() || '';
  const m = /(?:^|[-_])(\d{1,2})s(?:$|[-_])/.exec(name);
  if (!m) return undefined;
  const n = Number(m[1]);
  return n >= 4 && n <= 60 ? n : undefined;
}

function inferredResolution(modelId: string): string[] | undefined {
  const name = modelId.split('/').pop()?.toLowerCase() || '';
  const m = /(?:^|[-_])(384|480|544|720|768|1080)p(?:$|[-_])/i.exec(name);
  return m ? [m[1].toUpperCase() + 'P'] : undefined;
}

export function modelInfo(preset: string | undefined, config: MediaApiConfig): MediaApiModelEntry | undefined {
  if (!preset?.startsWith('api:')) return undefined;
  const id = preset.split(':')[1];
  const provider = config.providers.find((p) => p.id === id);
  const modelId = preset.slice(5 + id.length);
  let model = provider?.videoModels?.find((m) => 'api:' + id + ':' + m.id === preset);
  if (!model && modelId) model = { id: modelId, label: modelId };
  if (!model) return undefined;
  if (qutuKling(preset, config)) {
    return { ...model, resolutions: ['480P'], maxReferences: Math.min(2, model.maxReferences ?? 2) };
  }
  const inferredRes = !model.resolutions?.length ? inferredResolution(model.id) : undefined;
  return inferredRes ? { ...model, resolutions: inferredRes } : model;
}

export function videoMinimum(preset: string | undefined, config: MediaApiConfig) {
  const info = modelInfo(preset, config);
  if (info?.minDurationSec && info.minDurationSec > 1) return info.minDurationSec;
  if (qutuKling(preset, config)) return 4;
  if (preset && /:((?:qm|gm)-)?kling-4\.5-/i.test(preset)) return 4;
  return qutuVideo(preset, config) && /:(?:xo-happywan-720p|happywan-(?:480|720|1080)p)$/i.test(preset || '') ? 4 : 1;
}

export function videoPolicy(preset: string | undefined, config: MediaApiConfig, resolution?: string) {
  const local = { limit: 15, local: true, detected: false };
  if (!preset?.startsWith('api:')) return local;
  const id = preset.split(':', 3)[1];
  const provider = config.providers.find((p) => p.id === id);
  if (!provider) return local;
  if (provider.protocol === 'tela') {
    try {
      if (['localhost', '127.0.0.1', '[::1]'].includes(new URL(provider.baseUrl).hostname)) return local;
    } catch { return local; }
  }
  const modelId = preset.slice(5 + id.length);
  const model = provider.videoModels?.find((m) => m.id === modelId);
  const byResolution = model?.maxDurationByResolution;
  const max =
    model?.maxDurationSec ??
    byResolution?.[resolution?.toUpperCase() || ''] ??
    byResolution?.default ??
    suffixDurationLimit(modelId);
  if (qutuKling(preset, config)) return { limit: Math.min(30, max ?? 30), local: false, detected: true };
  return { limit: max ? Math.min(60, max) : 60, local: false, detected: !!max };
}

export function videoLimit(preset: string | undefined, config: MediaApiConfig, resolution?: string) {
  return videoPolicy(preset, config, resolution).limit;
}

export function durationChoices(limit: number) {
  const options = limit <= 15 ? [1, 3, 5, 8, 10] : limit <= 30 ? [3, 5, 10, 15, 20]
    : limit <= 45 ? [5, 10, 15, 20, 30] : [5, 10, 15, 30, 45];
  return [...options.filter((s) => s < limit), limit];
}

export function videoSeconds(value: number | undefined, limit: number) {
  const seconds = Math.round(Number(value));
  return Number.isFinite(seconds) ? Math.max(1, Math.min(limit, seconds)) : 5;
}
