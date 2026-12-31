import { jsonReq } from './api';
import type { MissingModelItem } from '../types/canvas';
export type HubPage = 'workflow' | 'engine' | 'models' | 'snapshots';
export type HubSection = 'connect' | 'shared' | 'vram' | 'mirrors' | 'wheels' | 'diag';
export interface HubItem {
  page?: HubPage;
  section?: HubSection;
  id?: string;
  label?: string;
  raw?: any;
  file?: File;
  url?: string;
  point?: [number, number];
  manifest?: any;
  embedded?: any[];
}
export const openHub = (detail: HubItem = {}) => window.dispatchEvent(new CustomEvent('qiyu-hub', { detail }));
export const hub = <T = any>(action: string, body: unknown = {}) =>
  jsonReq<T>('/api/studio-tools/' + action, { method: 'POST', body: JSON.stringify(body) });

export interface BatchDownloadResult {
  ok: boolean;
  queued: Array<{ id: string; filename: string; targetDir: string; url: string; source: 'modelscope' | 'hf' }>;
  alreadyQueued: Array<{ id: string; filename: string; targetDir: string }>;
  alreadyInstalled: Array<{ filename: string; targetDir: string }>;
  unresolved: Array<{ filename: string; targetDir: string; modelScopeSearchUrl?: string; huggingFaceSearchUrl?: string }>;
  jobs: any[];
}

export async function queueMissingModelDownloads(
  items: MissingModelItem[],
  opts: { preferMirror?: boolean } = {},
): Promise<BatchDownloadResult> {
  return hub<BatchDownloadResult>('download-batch', {
    items: items.map((m) => ({
      filename: m.filename,
      targetDir: m.targetDir,
      url: m.url || undefined,
      mirrorUrl: m.mirrorUrl || undefined,
      sizeBytes: m.sizeBytes || undefined,
      field: m.field || undefined,
    })),
    preferMirror: opts.preferMirror !== false,
  });
}

export function formatBytesShort(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 ** 3) {
    const gb = bytes / 1024 ** 3;
    return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
  }
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
export const saveFile = (data: unknown, name: string) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
export async function pngGraph(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 32 * 1024 * 1024).arrayBuffer());
  const view = new DataView(bytes.buffer),
    decode = new TextDecoder();
  if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a)
    throw Error('该文件不是有效的 PNG 图片格式，请选择 ComfyUI 原图或 JSON 工作流');
  let fallback = '';
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const length = view.getUint32(pos),
      end = pos + 8 + length;
    if (end + 4 > bytes.length) break;
    const tag = decode.decode(bytes.subarray(pos + 4, pos + 8));
    const chunk = bytes.subarray(pos + 8, end);
    pos = end + 4;
    if (tag !== 'tEXt' && tag !== 'iTXt') continue;
    let start = chunk.indexOf(0) + 1;
    if (!start) continue;
    const key = decode.decode(chunk.subarray(0, start - 1));
    if (key !== 'workflow' && key !== 'prompt') continue;
    if (tag === 'iTXt') {
      if (chunk[start] !== 0) continue;
      start = chunk.indexOf(0, start + 2) + 1;
      if (!start) continue;
      start = chunk.indexOf(0, start) + 1;
      if (!start) continue;
    }
    const text = decode.decode(chunk.subarray(start));
    if (key === 'prompt') return text;
    fallback = text;
  }
  if (!fallback)
    throw Error('未在这张 PNG 中找到 ComfyUI 工作流信息（聊天软件转发压缩或截图会丢失元数据），请拖入 ComfyUI output 原图或工作流 JSON');
  return fallback;
}
