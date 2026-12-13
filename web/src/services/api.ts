import type {
  AssetItem,
  AutosaveSettings,
  AutosaveSnapshotItem,
  CacheSettings,
  CharacterItem,
  ComfyEndpointProfile,
  ComfyStatus,
  CustomWorkflowAnalysis,
  CustomWorkflowItem,
  CustomWorkflowMappings,
  HardwareInfo,
  LlmConfig,
  McpServerItem,
  PromptSkillItem,
  QueueJobItem,
  RemoteComfyWorkflowItem,
  RemoteGpuInfo,
  ScriptBible,
  ScriptShot,
  SkillTemplate,
  StoryboardAuditReport,
  WorkflowDepsReport,
} from '../types/canvas';

async function jsonReq<T>(url: string, options?: RequestInit): Promise<T> {
  const hasBody = options?.body !== undefined && options?.body !== null;
  const headers: Record<string, string> = {};
  if (hasBody) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options?.headers as Record<string, string> | undefined) },
  });
  if (!(res.headers.get('content-type') || '').includes('json')) throw new Error('接口未返回 JSON（HTTP ' + res.status + '）。请检查是否还在运行旧版后台，关闭后重新启动整合包。');
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export interface AgentTaskResult {
  reply: string;
  thinking?: string;
  provider?: string;
  usedFallback?: boolean;
  fallbackReason?: string | null;
  actions: Array<{ type: string; label: string; payload: Record<string, unknown> }>;
}

export interface AgentTaskSnapshot {
  id: string;
  sessionId: string;
  userMessageId: string;
  promptPreview: string;
  status: 'running' | 'completed' | 'error' | 'cancelled';
  streamStatus: string;
  thinking: string;
  chars: number;
  phase: string;
  result: AgentTaskResult | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export const api = {
  getHardware: async () => {
    const hw = await jsonReq<HardwareInfo>('/api/hardware');
    if (!hw?.cpu || !hw.gpu || !hw.ram || !Number.isFinite(hw.ram.totalGB)
        || !Number.isFinite(hw.ram.freeGB) || (hw.ram.usedGB != null && !Number.isFinite(hw.ram.usedGB))) {
      throw new Error('硬件监控数据不完整，暂时无法显示');
    }
    return hw;
  },
  getComfyStatus: (url?: string) => jsonReq<ComfyStatus>(`/api/comfy/status${url ? `?url=${encodeURIComponent(url)}` : ''}`),
  startComfy: () => jsonReq<{ started: boolean; alreadyRunning?: boolean; baseUrl: string }>('/api/comfy/start', { method: 'POST' }),
  freeVram: (unloadModels = false) =>
    jsonReq<{
      ok: boolean;
      unloadModels?: boolean;
      freedMB?: number;
      vramFreeMB?: number;
      vramTotalMB?: number;
      hardware?: HardwareInfo | null;
      comfy?: ComfyStatus | null;
    }>('/api/comfy/free', { method: 'POST', body: JSON.stringify({ unloadModels }) }),
  getCacheSettings: () => jsonReq<{ settings: CacheSettings }>('/api/settings/cache'),
  saveCacheSettings: (patch: Partial<CacheSettings>) =>
    jsonReq<{ ok: boolean; settings: CacheSettings }>('/api/settings/cache', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),
  interruptComfy: (opts?: string | { nodeId?: string; jobId?: string; cancelAll?: boolean }) => {
    const body = typeof opts === 'string' ? { nodeId: opts } : (opts || {});
    return jsonReq<{ ok: boolean; interruptedRunning?: boolean; jobs?: QueueJobItem[] }>('/api/comfy/interrupt', {
      method: 'POST',
      body: JSON.stringify(body),
      signal:
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(4000)
          : undefined,
    });
  },
  getQueue: () => jsonReq<{ jobs: QueueJobItem[] }>('/api/queue'),
  resumeQueue: () => jsonReq<{ resumed: number; jobs: QueueJobItem[] }>('/api/queue/resume', { method: 'POST' }),
  clearFinishedQueue: () => jsonReq<{ removed: number; jobs: QueueJobItem[] }>('/api/queue/clear-finished', { method: 'POST' }),
  getVlmStatus: () => jsonReq<{ model: string; downloaded: boolean; workerAlive: boolean; loadedInVram: boolean }>('/api/vlm/status'),
  unloadVlm: () => jsonReq<{ ok: boolean; loaded: boolean }>('/api/vlm/unload', { method: 'POST' }),
  getDuplicateModels: () =>
    jsonReq<{
      root: string;
      totalReclaimableGB: number;
      groups: Array<{
        fingerprint: string;
        basename: string;
        category: string;
        sizeGB: number;
        keep: { rel: string; sizeGB: number };
        duplicates: Array<{ rel: string; sizeGB: number }>;
      }>;
    }>('/api/models/duplicates'),
  cleanDuplicateModels: (files: string[]) =>
    jsonReq<{ deleted: string[]; freedGB: number }>('/api/models/duplicates/clean', {
      method: 'POST',
      body: JSON.stringify({ files }),
    }),

  getWorkflows: () => jsonReq<{ workflows: Array<{ filename: string; nodeCount: number; linkCount: number; groups: string[] }> }>('/api/workflows'),
  validateWorkflows: () => jsonReq<{ connected: boolean; comfyUrl: string; reports: Array<{ filename: string; nodeCount: number; linkCount: number; missingNodes: string[] }> }>('/api/workflows/validate', { method: 'POST' }),

  estimateVram: (payload: Record<string, unknown>) =>
    jsonReq<{ width: number; height: number; frames: number; actualDurationSec: number; estimatedVramGB: number }>('/api/estimate-vram', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  previewGraph: (payload: Record<string, unknown>) =>
    jsonReq<{ prompt: Record<string, unknown>; meta: Record<string, unknown>; estimatedVramGB: number }>('/api/generate/preview-graph', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generate: (payload: Record<string, unknown>) =>
    jsonReq<{ job: QueueJobItem; estimatedVramGB: number }>('/api/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateBatch: (items: Array<Record<string, unknown>>) =>
    jsonReq<{ jobs: QueueJobItem[]; count: number }>('/api/generate/batch', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),

  generateChain: (steps: Array<Record<string, unknown>>) =>
    jsonReq<{ chainId: string; jobs: QueueJobItem[]; count: number }>('/api/generate/chain', {
      method: 'POST',
      body: JSON.stringify({ steps }),
    }),

  uploadFile: async (file: File, projectName?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (projectName) form.append('projectName', projectName);
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    return data as { asset: AssetItem; meta?: Record<string, unknown>; peaks?: number[] };
  },

  saveDataUrl: (dataUrl: string, name: string, source = 'director') =>
    jsonReq<{ asset: AssetItem }>('/api/media/data-url', {
      method: 'POST',
      body: JSON.stringify({ dataUrl, name, source }),
    }),

  extractAudio32k: (videoUrl: string, name?: string) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number; audioSampleRate: number; audioChannels: number } }>('/api/audio/extract', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, name }),
    }),

  trimAudio: (audioUrl: string, startSec: number, endSec: number, volumeDb: number, name?: string) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number; audioSampleRate: number } }>('/api/audio/trim', {
      method: 'POST',
      body: JSON.stringify({ audioUrl, startSec, endSec, volumeDb, name }),
    }),

  extractLastFrame: (videoUrl: string) =>
    jsonReq<{ asset: AssetItem }>('/api/video/last-frame', {
      method: 'POST',
      body: JSON.stringify({ videoUrl }),
    }),

  trimVideo: (videoUrl: string, startSec: number, endSec: number, name?: string) =>
    jsonReq<{ asset: AssetItem; meta: { duration: number; width: number; height: number } }>('/api/video/trim', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, startSec, endSec, name }),
    }),

  cropVideo: (videoUrl: string, aspect: '9:16' | '16:9' | '1:1' | '21:9', name?: string, position: 'left' | 'center' | 'right' = 'center') =>
    jsonReq<{ asset: AssetItem; meta: { duration: number; width: number; height: number } }>('/api/video/crop', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, aspect, name, position }),
    }),

  extractVideoKeyframes: (videoUrl: string, count = 8) =>
    jsonReq<{ duration: number; width: number; height: number; frames: Array<{ index: number; timeSec: number; filename: string; url: string }> }>('/api/video/keyframes', {
      method: 'POST',
      body: JSON.stringify({ videoUrl, count }),
    }),

  getTtsVoices: () => jsonReq<{ voices: Array<{ id: string; label: string; lang: string }> }>('/api/audio/tts/voices'),

  generateTts: (payload: { text: string; voice?: string; rate?: string; pitch?: string; fx?: string; name?: string }) =>
    jsonReq<{ asset: AssetItem; peaks: number[]; meta: { duration: number }; provider: string }>('/api/audio/tts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateTtsBatch: (payload: { lines: Array<string | { text: string; voice?: string }>; voice?: string; rate?: string; pitch?: string; fx?: string; gapSec?: number; name?: string }) =>
    jsonReq<{
      asset: AssetItem;
      peaks: number[];
      meta: { duration: number };
      subtitles: Array<{ id: string; startSec: number; endSec: number; text: string }>;
      provider: string;
    }>('/api/audio/tts/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importBackupZip: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/backup/import-zip', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '归档导入失败');
    return data as { ok: boolean; restoredMedia: number; project: Record<string, unknown> | null };
  },

  reversePromptImage: (imageUrl: string, targetKind: 'video' | 'image' = 'video') =>
    jsonReq<{ prompt: string; provider: string; usedVisionModel: boolean }>('/api/prompt/reverse-image', {
      method: 'POST',
      body: JSON.stringify({ imageUrl, targetKind }),
    }),

  importBackup: (bundle: Record<string, unknown>) =>
    jsonReq<{ ok: boolean; project: Record<string, unknown> | null }>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify(bundle),
    }),

  exportEditor: (payload: Record<string, unknown>) =>
    jsonReq<{ url: string; asset: AssetItem; filename: string; clipCount: number; meta: { duration: number; width: number; height: number; sizeBytes: number } }>('/api/editor/export', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  breakdownScript: (payload: {
    story: string;
    targetDurationSec: number;
    shotCount?: number;
    bible?: ScriptBible | null;
    storyboardSkillId?: string;
  }) =>
    jsonReq<{
      title: string;
      thinking?: string;
      bible?: ScriptBible | null;
      audit?: StoryboardAuditReport | null;
      skillUsed?: { id: string; name: string } | null;
      totalDurationSec: number;
      shotCount: number;
      provider: string;
      usedFallback?: boolean;
      fallbackReason?: string | null;
      shots: Array<Record<string, unknown>>;
    }>('/api/script/breakdown', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  auditStoryboard: (payload: { shots: ScriptShot[]; bible?: ScriptBible | null }) =>
    jsonReq<StoryboardAuditReport>('/api/script/audit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  scriptAgentChat: (payload: {
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    story: string;
    shots: Array<Record<string, unknown>>;
    bible?: ScriptBible | null;
    storyboardSkillId?: string;
    targetDurationSec: number;
    shotCount: number;
  }) =>
    jsonReq<{
      reply: string;
      thinking?: string;
      operation: 'none' | 'replace_all' | 'patch_shots' | 'append_shots';
      shots: Array<Record<string, unknown>>;
      patches: Array<Record<string, unknown>>;
      bible?: ScriptBible | null;
      audit?: StoryboardAuditReport | null;
      skillUsed?: { id: string; name: string } | null;
      updatedStory?: string | null;
      provider?: string;
      usedFallback?: boolean;
      fallbackReason?: string | null;
    }>('/api/script/agent', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  scriptAgentChatStream: async (
    payload: {
      message: string;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      story: string;
      shots: Array<Record<string, unknown>>;
      bible?: ScriptBible | null;
      storyboardSkillId?: string;
      targetDurationSec: number;
      shotCount: number;
    },
    handlers: {
      onStatus?: (text: string) => void;
      onThinkingDelta?: (delta: string) => void;
      onProgress?: (chars: number, phase?: string) => void;
      onDone?: (result: {
        reply: string;
        thinking?: string;
        operation: 'none' | 'replace_all' | 'patch_shots' | 'append_shots';
        shots: Array<Record<string, unknown>>;
        patches: Array<Record<string, unknown>>;
        bible?: ScriptBible | null;
        audit?: StoryboardAuditReport | null;
        skillUsed?: { id: string; name: string } | null;
        updatedStory?: string | null;
        provider?: string;
        usedFallback?: boolean;
        fallbackReason?: string | null;
      }) => void;
      onError?: (errMsg: string) => void;
      signal?: AbortSignal;
    } = {}
  ) => {
    const res = await fetch('/api/script/agent/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal: handlers.signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    if (!res.body) {
      throw new Error('当前浏览器不支持流式响应');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult: unknown = null;

    const dispatchEvent = (rawData: string) => {
      if (!rawData) return;
      try {
        const ev = JSON.parse(rawData);
        if (ev.type === 'status' && typeof ev.text === 'string') {
          handlers.onStatus?.(ev.text);
        } else if (ev.type === 'thinking_delta' && typeof ev.delta === 'string') {
          handlers.onThinkingDelta?.(ev.delta);
        } else if (ev.type === 'progress') {
          handlers.onProgress?.(Number(ev.chars || 0), ev.phase);
        } else if (ev.type === 'done' && ev.result) {
          finalResult = ev.result;
          handlers.onDone?.(ev.result);
        } else if (ev.type === 'error') {
          handlers.onError?.(ev.error || '流式推演中断');
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
      }
    }
    if (buffer.trim()) {
      const dataLines = buffer
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim());
      if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
    }
    return finalResult;
  },

  importScriptDoc: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/script/import-doc', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '剧本文档解析失败');
    return data as {
      ok: boolean;
      mode: 'storyboard_table' | 'text_script';
      sourceType: string;
      filename: string;
      title: string;
      pageCount: number;
      story: string;
      shots: Array<Record<string, unknown>>;
      totalDurationSec?: number;
      recommendedShotCount?: number;
      recommendedDurationSec?: number;
      summary: string;
    };
  },

  exportScriptDoc: async (
    format: 'xlsx' | 'docx' | 'pdf',
    payload: { title: string; story: string; shots: Array<Record<string, unknown>> }
  ) => {
    const res = await fetch('/api/script/export-doc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, ...payload }),
    });
    if (!res.ok) {
      let msg = '导出失败';
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(payload.title || 'Qiyu_Studio_分镜表').replace(/[<>:"/\\|?*]/g, '_')}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  enhancePrompt: (
    payload: { prompt: string; kind: 'video' | 'image'; presets?: Record<string, string | undefined>; duration?: number },
    signal?: AbortSignal
  ) =>
    jsonReq<{ enhanced: string; provider: string }>('/api/prompt/enhance', { method: 'POST', body: JSON.stringify(payload), signal }),

  translatePrompt: (prompt: string, context: Record<string,unknown> = {}, signal?: AbortSignal) =>
    jsonReq<{ translated: string; direction: string; provider: string }>('/api/prompt/translate', { method: 'POST', body: JSON.stringify({ ...context,prompt }), signal }),

  agentChat: (
    message: string,
    canvasSummary: Record<string, unknown>,
    history: Array<{ role: 'user' | 'assistant'; text: string }> = [],
    options?: { mode?: 'auto' | 'original' | 'adapt' | 'direct'; extraSkillIds?: string[] }
  ) =>
    jsonReq<{
      reply: string;
      thinking?: string;
      provider?: string;
      usedFallback?: boolean;
      fallbackReason?: string | null;
      actions: Array<{ type: string; label: string; payload: Record<string, unknown> }>;
    }>('/api/agent/chat', {
      method: 'POST',
      body: JSON.stringify({
        message,
        canvasSummary,
        history,
        ...(options?.mode ? { mode: options.mode } : {}),
        ...(options?.extraSkillIds?.length ? { extraSkillIds: options.extraSkillIds } : {}),
      }),
    }),

  agentChatStream: async (
    payload: {
      message: string;
      canvasSummary: Record<string, unknown>;
      history?: Array<{ role: 'user' | 'assistant'; text: string }>;
      mode?: 'auto' | 'original' | 'adapt' | 'direct';
      extraSkillIds?: string[];
    },
    handlers: {
      onStatus?: (text: string) => void;
      onThinkingDelta?: (delta: string) => void;
      onProgress?: (chars: number, phase?: string) => void;
      onDone?: (result: {
        reply: string;
        thinking?: string;
        provider?: string;
        usedFallback?: boolean;
        fallbackReason?: string | null;
        actions: Array<{ type: string; label: string; payload: Record<string, unknown> }>;
      }) => void;
      onError?: (errMsg: string) => void;
      signal?: AbortSignal;
    } = {}
  ) => {
    const res = await fetch('/api/agent/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal: handlers.signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    if (!res.body) throw new Error('当前浏览器不支持流式响应');

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult: unknown = null;

    const dispatchEvent = (rawData: string) => {
      if (!rawData) return;
      try {
        const ev = JSON.parse(rawData);
        if (ev.type === 'status' && typeof ev.text === 'string') {
          handlers.onStatus?.(ev.text);
        } else if (ev.type === 'thinking_delta' && typeof ev.delta === 'string') {
          handlers.onThinkingDelta?.(ev.delta);
        } else if (ev.type === 'progress') {
          handlers.onProgress?.(Number(ev.chars || 0), ev.phase);
        } else if (ev.type === 'done' && ev.result) {
          finalResult = ev.result;
          handlers.onDone?.(ev.result);
        } else if (ev.type === 'error') {
          handlers.onError?.(ev.error || '创作Agent 流式推演中断');
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
      }
    }
    if (buffer.trim()) {
      const dataLines = buffer
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim());
      if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
    }
    return finalResult;
  },

  startAgentTask: (payload: {
    sessionId: string;
    userMessageId?: string;
    displayMessage?: string;
    message: string;
    canvasSummary: Record<string, unknown>;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    mode?: 'auto' | 'original' | 'adapt' | 'direct';
    extraSkillIds?: string[];
  }) =>
    jsonReq<{ ok: boolean; task: AgentTaskSnapshot }>('/api/agent/tasks/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listAgentTasks: (sessionId?: string) =>
    jsonReq<{ ok: boolean; tasks: AgentTaskSnapshot[] }>(
      `/api/agent/tasks${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`
    ),

  cancelAgentTask: (taskId: string) =>
    jsonReq<{ ok: boolean; task: AgentTaskSnapshot }>(`/api/agent/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
    }),

  attachAgentTaskStream: async (
    taskId: string,
    handlers: {
      onSnapshot?: (task: AgentTaskSnapshot) => void;
      onStatus?: (text: string) => void;
      onThinkingDelta?: (delta: string) => void;
      onProgress?: (chars: number, phase?: string) => void;
      onDone?: (result: AgentTaskResult) => void;
      onError?: (errMsg: string) => void;
      onCancelled?: () => void;
      signal?: AbortSignal;
    } = {}
  ) => {
    const res = await fetch(`/api/agent/tasks/${encodeURIComponent(taskId)}/stream`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      signal: handlers.signal,
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    if (!res.body) throw new Error('当前浏览器不支持流式响应');

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult: AgentTaskResult | null = null;

    const dispatchEvent = (rawData: string) => {
      if (!rawData) return;
      try {
        const ev = JSON.parse(rawData);
        if (ev.type === 'snapshot' && ev.task) {
          handlers.onSnapshot?.(ev.task as AgentTaskSnapshot);
        } else if (ev.type === 'status' && typeof ev.text === 'string') {
          handlers.onStatus?.(ev.text);
        } else if (ev.type === 'thinking_delta' && typeof ev.delta === 'string') {
          handlers.onThinkingDelta?.(ev.delta);
        } else if (ev.type === 'progress') {
          handlers.onProgress?.(Number(ev.chars || 0), ev.phase);
        } else if (ev.type === 'done' && ev.result) {
          finalResult = ev.result as AgentTaskResult;
          handlers.onDone?.(finalResult);
        } else if (ev.type === 'cancelled') {
          handlers.onCancelled?.();
        } else if (ev.type === 'error') {
          handlers.onError?.(ev.error || '创作Agent 推演失败');
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const dataLines = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim());
        if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
      }
    }
    if (buffer.trim()) {
      const dataLines = buffer
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim());
      if (dataLines.length > 0) dispatchEvent(dataLines.join('\n'));
    }
    return finalResult;
  },

  getAssets: (type = 'all') => jsonReq<{ assets: AssetItem[] }>(`/api/assets?type=${encodeURIComponent(type)}`),
  toggleAssetSaved: (id: string, saved?: boolean) =>
    jsonReq<{ asset: AssetItem }>(`/api/assets/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      body: JSON.stringify(saved === undefined ? {} : { saved }),
    }),
  bookmarkAsset: (payload: { name: string; type: 'image' | 'video' | 'audio'; url: string; resolution?: string; duration?: number; prompt?: string }) =>
    jsonReq<{ asset: AssetItem }>('/api/assets/bookmark', { method: 'POST', body: JSON.stringify(payload) }),
  deleteAsset: (id: string) =>
    jsonReq<{ ok: boolean }>(`/api/assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSkills: () => jsonReq<{ skills: SkillTemplate[] }>('/api/skills'),
  saveSkill: (skill: Partial<SkillTemplate>) => jsonReq<{ skill: SkillTemplate }>('/api/skills', { method: 'POST', body: JSON.stringify(skill) }),
  deleteSkill: (id: string) => jsonReq<{ ok: boolean }>(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getPromptSkills: () => jsonReq<{ skillsDir: string; skills: PromptSkillItem[] }>('/api/prompt-skills'),
  savePromptSkill: (payload: { filename?: string; name?: string; content: string }) =>
    jsonReq<{ skill: PromptSkillItem }>('/api/prompt-skills', { method: 'POST', body: JSON.stringify(payload) }),
  uploadPromptSkill: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/prompt-skills/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Skill 上传失败');
    return data as { skill: PromptSkillItem };
  },
  deletePromptSkill: (id: string) => jsonReq<{ ok: boolean }>(`/api/prompt-skills/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getLlmConfig: () => jsonReq<{ config: LlmConfig }>('/api/llm/config'),
  saveLlmConfig: (cfg: Partial<LlmConfig>) =>
    jsonReq<{ config: LlmConfig }>('/api/llm/config', { method: 'POST', body: JSON.stringify(cfg) }),
  testLlmConnection: (cfg?: Partial<LlmConfig>) =>
    jsonReq<{ ok: boolean; provider?: string; latencyMs?: number; sampleReply?: string; error?: string }>('/api/llm/test', {
      method: 'POST',
      body: JSON.stringify(cfg || {}),
    }),
  fetchLlmModels: (cfg?: Partial<LlmConfig>) =>
    jsonReq<{ ok: boolean; models: string[]; count?: number; error?: string }>('/api/llm/models', {
      method: 'POST',
      body: JSON.stringify(cfg || {}),
    }),

  getCharacters: () => jsonReq<{ characters: CharacterItem[] }>('/api/characters'),
  saveCharacter: (char: Partial<CharacterItem>) => jsonReq<{ character: CharacterItem }>('/api/characters', { method: 'POST', body: JSON.stringify(char) }),
  deleteCharacter: (id: string) => jsonReq<{ ok: boolean }>(`/api/characters/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listProjects:()=>jsonReq<{projects:{id:string;name:string;count:number;active:boolean;updatedAt?:string}[]}>('/api/projects'),
  changeProject:(payload:{action:string;currentId:string;id?:string;name?:string})=>jsonReq<{ok:boolean}>('/api/projects',{method:'POST',body:JSON.stringify(payload)}),
  getProject: () => jsonReq<{ project: Record<string, unknown> | null }>('/api/project'),
  saveProject: (project: Record<string, unknown>) => jsonReq<{ project: Record<string, unknown> }>('/api/project', { method: 'POST', body: JSON.stringify(project) }),

  getAutosaveSettings: () =>
    jsonReq<{ settings: AutosaveSettings; snapshots: AutosaveSnapshotItem[]; autosavesDir: string }>('/api/autosave/settings'),
  saveAutosaveSettings: (patch: Partial<AutosaveSettings>) =>
    jsonReq<{ ok: boolean; settings: AutosaveSettings; snapshots: AutosaveSnapshotItem[]; autosavesDir: string }>(
      '/api/autosave/settings',
      { method: 'POST', body: JSON.stringify(patch) }
    ),
  createAutosaveSnapshot: (project: Record<string, unknown>, reason: 'auto' | 'manual' = 'auto') =>
    jsonReq<{
      ok: boolean;
      snapshot: AutosaveSnapshotItem;
      deleted: string[];
      snapshots: AutosaveSnapshotItem[];
      settings: AutosaveSettings;
      autosavesDir: string;
    }>('/api/autosave/snapshot', { method: 'POST', body: JSON.stringify({ project, reason }) }),
  restoreAutosaveSnapshot: (filename: string) =>
    jsonReq<{ ok: boolean; project: Record<string, unknown>; snapshot: { filename: string; createdAt: string; projectName: string }; snapshots: AutosaveSnapshotItem[] }>(
      '/api/autosave/restore',
      { method: 'POST', body: JSON.stringify({ filename }) }
    ),
  deleteAutosaveSnapshot: (filename: string) =>
    jsonReq<{ ok: boolean; snapshots: AutosaveSnapshotItem[] }>(`/api/autosave/snapshots/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    }),
  browseDirs: (dir?: string) =>
    jsonReq<{
      ok: boolean;
      currentDir: string;
      parentDir: string;
      drives: string[];
      shortcuts: Array<{ label: string; path: string }>;
      dirs: Array<{ name: string; path: string }>;
    }>(`/api/system/browse-dirs${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),
  createDirectory: (parentDir: string, name: string) =>
    jsonReq<{ ok: boolean; path: string; name: string }>('/api/system/mkdir', {
      method: 'POST',
      body: JSON.stringify({ parentDir, name }),
    }),
  pickFolder: (initialDir?: string, title?: string) =>
    jsonReq<{ ok: boolean; cancelled: boolean; unsupported?: boolean; path: string }>('/api/system/pick-folder', {
      method: 'POST',
      body: JSON.stringify({ initialDir, title }),
    }),

  getSystemLogs: () => jsonReq<{ logsDir: string; comfyLog: string; studioLog: string }>('/api/system/logs'),
  shutdownStudio: () =>
    jsonReq<{ ok: boolean; message: string }>('/api/system/shutdown', {
      method: 'POST',
      headers: { 'X-Qiyu-Confirm': 'shutdown' },
    }),
  uploadLora: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/loras/upload', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'LoRA 上传失败');
    return data as { ok: boolean; loraName: string; filename: string; sizeGB: number; lorasDir: string; availableLoras: string[] };
  },

  getCustomWorkflows: () => jsonReq<{ workflows: CustomWorkflowItem[] }>('/api/custom-workflows'),
  analyzeCustomWorkflow: (promptGraph: unknown) =>
    jsonReq<{
      ok: boolean;
      convertedFromUi?: boolean;
      missingNodes?: string[];
      promptGraph?: unknown;
      analysis: CustomWorkflowAnalysis;
    }>('/api/custom-workflows/analyze', {
      method: 'POST',
      body: JSON.stringify({ promptGraph }),
    }),
  saveCustomWorkflow: (payload: {
    id?: string;
    kind: 'image' | 'video';
    label: string;
    tag?: string;
    desc?: string;
    defaultSteps?: number;
    mappings?: CustomWorkflowMappings;
    promptGraph?: unknown;
  }) =>
    jsonReq<{ ok: boolean; workflow: CustomWorkflowItem; workflows: CustomWorkflowItem[] }>('/api/custom-workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteCustomWorkflow: (id: string) =>
    jsonReq<{ ok: boolean; workflows: CustomWorkflowItem[] }>(`/api/custom-workflows/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  importCustomWorkflowPack: (pack: unknown) =>
    jsonReq<{ ok: boolean; count: number; imported: CustomWorkflowItem[]; workflows: CustomWorkflowItem[] }>(
      '/api/custom-workflows/import-pack',
      {
        method: 'POST',
        body: JSON.stringify({ pack }),
      }
    ),
  inspectCustomWorkflowDeps: (id: string) =>
    jsonReq<{ ok: boolean; report: WorkflowDepsReport }>(`/api/custom-workflows/${encodeURIComponent(id)}/deps`),
  installCustomWorkflowPlugins: (repoUrls: string[]) =>
    jsonReq<{ ok: boolean; results: Array<{ repoUrl: string; repoName: string; status: string; message: string }> }>(
      '/api/custom-workflows/install-plugins',
      {
        method: 'POST',
        body: JSON.stringify({ repoUrls }),
      }
    ),
  probeCustomWorkflowModelSize: (url: string) =>
    jsonReq<{ ok: boolean; sizeBytes: number | null; sizeLabel: string | null }>(
      '/api/custom-workflows/probe-model-size',
      {
        method: 'POST',
        body: JSON.stringify({ url }),
      }
    ),
  downloadCustomWorkflowModel: (payload: { url: string; filename: string; targetDir: string }) =>
    jsonReq<{ ok: boolean; filename: string; destPath: string; sizeMB: number }>(
      '/api/custom-workflows/download-model',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  uploadCustomWorkflowModel: async (file: File, targetDir: string, filename: string) => {
    const form = new FormData();
    form.append('file', file);
    const qs = new URLSearchParams({ targetDir, filename });
    const res = await fetch(`/api/custom-workflows/upload-model?${qs.toString()}`, {
      method: 'POST',
      body: form,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '模型权重归位失败');
    return data as { ok: boolean; filename: string; destPath: string; sizeMB: number };
  },

  getComfyEndpoints: () => jsonReq<ComfyStatus>('/api/comfy/endpoints'),
  testComfyEndpoint: (payload: {
    url: string;
    authType?: 'none' | 'bearer' | 'basic' | 'header';
    authToken?: string;
    customHeaderName?: string;
  }) =>
    jsonReq<{
      ok: boolean;
      latencyMs?: number;
      url?: string;
      remoteGpu?: RemoteGpuInfo | null;
      unetCount?: number;
      checkpointCount?: number;
      ggufCount?: number;
      totalPrimaryModels?: number;
      error?: string;
    }>(
      '/api/comfy/endpoints/test',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  listRemoteComfyWorkflows: () =>
    jsonReq<{
      ok: boolean;
      connected: boolean;
      mode: 'local' | 'cloud';
      baseUrl: string;
      activeProfileName?: string;
      workflows: RemoteComfyWorkflowItem[];
      availableModels?: ComfyStatus['availableModels'];
    }>('/api/comfy/remote-workflows'),
  importRemoteComfyWorkflow: (payload: {
    path: string;
    label?: string;
    kind?: 'image' | 'video';
    mode?: 'save' | 'analyze';
  }) =>
    jsonReq<{
      ok: boolean;
      convertedFromUi?: boolean;
      missingNodes?: string[];
      suggestedLabel?: string;
      sourceRemotePath?: string;
      promptGraph?: unknown;
      analysis?: CustomWorkflowAnalysis;
      workflow?: CustomWorkflowItem;
      workflows?: CustomWorkflowItem[];
    }>('/api/comfy/remote-workflows/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateModelWorkflow: (payload: {
    modelType: 'checkpoint' | 'unet' | 'gguf';
    modelName: string;
    clipName?: string;
    clipName2?: string;
    vaeName?: string;
    label?: string;
  }) =>
    jsonReq<{
      ok: boolean;
      reused?: boolean;
      workflow: CustomWorkflowItem;
      workflows: CustomWorkflowItem[];
    }>('/api/comfy/generate-model-workflow', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  saveComfyProfile: (payload: Partial<ComfyEndpointProfile> & { activate?: boolean }) =>
    jsonReq<{ ok: boolean; profile: ComfyEndpointProfile; state: ComfyStatus }>('/api/comfy/endpoints/profile', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  activateComfyProfile: (id: string) =>
    jsonReq<{ ok: boolean; state: ComfyStatus }>('/api/comfy/endpoints/activate', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),
  deleteComfyProfile: (id: string) =>
    jsonReq<{ ok: boolean; state: ComfyStatus }>(`/api/comfy/endpoints/profile/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // MCP Client & Server Management
  getMcpServers: () =>
    jsonReq<{ servers: McpServerItem[]; enabledToolsCount: number; studioMcpEndpoint: string }>('/api/mcp/servers'),
  saveMcpServer: (payload: {
    id?: string;
    name: string;
    transport: 'http' | 'stdio';
    url?: string;
    command?: string;
    args?: string[] | string;
    bearerToken?: string;
    clearHeaders?: boolean;
    enabled?: boolean;
    autoConnect?: boolean;
  }) =>
    jsonReq<{ ok: boolean; server: McpServerItem; servers: McpServerItem[] }>('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteMcpServer: (id: string) =>
    jsonReq<{ ok: boolean; servers: McpServerItem[] }>(`/api/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  connectMcpServer: (id: string) =>
    jsonReq<{ ok: boolean; server: McpServerItem; servers: McpServerItem[]; error?: string }>(
      `/api/mcp/servers/${encodeURIComponent(id)}/connect`,
      { method: 'POST' }
    ),
  disconnectMcpServer: (id: string) =>
    jsonReq<{ ok: boolean; server: McpServerItem | null; servers: McpServerItem[] }>(
      `/api/mcp/servers/${encodeURIComponent(id)}/disconnect`,
      { method: 'POST' }
    ),
  callMcpTool: (serverId: string, toolName: string, args: Record<string, unknown> = {}) =>
    jsonReq<{ ok: boolean; isError?: boolean; text: string; raw?: unknown }>('/api/mcp/tools/call', {
      method: 'POST',
      body: JSON.stringify({ serverId, toolName, arguments: args }),
    }),
};
