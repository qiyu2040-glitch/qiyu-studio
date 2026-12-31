import { outputPhase } from './renderProgress.js';
import {launchOverlay} from './studioAccelerators.js'
import {activeRuntime} from './studioSnapshots.js'
import {sharedConfig,detectLibrary} from './localProfiles.js';
import fs from 'node:fs';
import { monitorPrompt, retryComfyRead } from './comfyMonitor.js';
import { validateOutput } from './validateOutput.js';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { STUDIO_CONFIG } from './config.js';
import { getBuiltInImagePresetReadiness } from './workflowDepsService.js';
import { clearSchemaCache } from './localStudio.js';

const CANDIDATE_URLS = [
  STUDIO_CONFIG.comfyUrl,
  'http://127.0.0.1:8189',
  'http://127.0.0.1:8000',
  'http://127.0.0.1:8188',
  'http://127.0.0.1:8190',
].filter(Boolean);

const REQUIRED_NODES = [
  'MiniMaxH3ImageToVideo',
  'MiniMaxH3ReferenceToVideo',
  'MiniMaxH3SigmaShift',
  'MiniMaxH3FunControlNetApply',
  'MiniMaxH3LatentUpscaleWithModel',
  'MiniMaxH3ImageConditioning',
  'VAEDecodeAudio',
  'CreateVideo',
  'SaveVideo',
  'SeedVR2Preprocess',
  'SeedVR2Conditioning',
  'SeedVR2PostProcessing',
  'KandinskyImageSRLoader',
  'KandinskyImageSRUpscale',
  'KandinskyVideoSRLoader',
  'KandinskyVideoSRUpscale',
  'BlockSparseAttention',
  'ModelAttentionBackend',
  'RelayVSRConditioning',
  'VSRDecode',
];

function extractComboOptions(inputSpec) {
  if (!Array.isArray(inputSpec)) return [];
  if (Array.isArray(inputSpec[0])) return inputSpec[0];
  if (inputSpec[0] === 'COMBO' && Array.isArray(inputSpec[1]?.options)) {
    return inputSpec[1].options;
  }
  return [];
}

export function normalizeComfyUrl(raw = '') {
  let u = String(raw || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u.replace(/\/+$/, '');
}

export function readImageDimensionsFromBuffer(buf) {
  if (!buf || buf.length < 24) return null;
  // PNG: signature 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20 (big-endian uint32)
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  // WebP: RIFF....WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + buf.readUIntLE(24, 3);
      const height = 1 + buf.readUIntLE(27, 3);
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === 'VP8 ' && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height };
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height };
    }
  }
  // JPEG: scan SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15 markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 <= buf.length) {
          const height = buf.readUInt16BE(offset + 3);
          const width = buf.readUInt16BE(offset + 5);
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      if (segLen < 2) break;
      offset += segLen;
    }
  }
  return null;
}

function buildAuthHeaders(profile) {
  if (!profile || !profile.authType || profile.authType === 'none') return {};
  const token = String(profile.authToken || '').trim();
  if (!token) return {};
  if (profile.authType === 'bearer') {
    return { Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` };
  }
  if (profile.authType === 'basic') {
    const encoded = token.includes(':') ? Buffer.from(token, 'utf8').toString('base64') : token;
    return { Authorization: `Basic ${encoded}` };
  }
  if (profile.authType === 'header') {
    const hdrName = String(profile.customHeaderName || 'X-API-Key').trim();
    if (hdrName) return { [hdrName]: token };
  }
  return {};
}

function publicProfile({authToken, ...profile}) {
  return {...profile, hasAuth: Boolean(profile.authType && profile.authType !== 'none' && authToken)};
}

// The browser only receives hasAuth. A blank edit can reuse the stored value on the same endpoint.
function endpointAuth(input, existing, url) {
  let target;
  try { target = new URL(url); } catch { throw Error('请填写完整的 ComfyUI 地址'); }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw Error('请使用 HTTP 或 HTTPS 地址，登录信息请在验证方式中填写');
  const authType = input.authType || existing?.authType || 'none';
  const customHeaderName = String(input.customHeaderName ?? existing?.customHeaderName ?? '');
  let authToken = input.clearAuth || authType === 'none' ? '' : String(input.authToken ?? '').trim();
  if (!authToken && existing?.authToken && authType !== 'none' && !input.clearAuth) {
    if (normalizeComfyUrl(existing.url) !== url || authType !== existing.authType ||
        (authType === 'header' && customHeaderName !== existing.customHeaderName))
      throw Error('算力地址或验证方式已更改，请重新填写验证信息');
    authToken = existing.authToken;
  }
  return {authType, authToken, customHeaderName};
}

function extractRemoteGpu(stats) {
  const dev = Array.isArray(stats?.devices) ? stats.devices[0] : null;
  if (!dev) return null;
  const totalBytes = Number(dev.vram_total || 0);
  const rawFreeBytes = Number(dev.vram_free || 0);
  const torchTotalBytes = Number(dev.torch_vram_total || 0);
  const torchFreeBytes = Number(dev.torch_vram_free || 0);

  const totalMB = Math.round(totalBytes / (1024 * 1024));
  const rawFreeMB = Math.round(rawFreeBytes / (1024 * 1024));
  const torchTotalMB = Math.round(torchTotalBytes / (1024 * 1024));
  const torchFreeMB = Math.round(torchFreeBytes / (1024 * 1024));

  // On Linux / cudaMallocAsync cloud GPUs (e.g. 仙宫云 4090 D), PyTorch keeps a large reserved pool
  // whose free slice (`torch_vram_free`) is immediately reusable even when raw CUDA `vram_free` looks tiny.
  const effectiveFreeMB = totalMB > 0 ? Math.min(totalMB, rawFreeMB + torchFreeMB) : rawFreeMB + torchFreeMB;
  const effectiveUsedMB = Math.max(0, totalMB - effectiveFreeMB);
  const vramUsagePct = totalMB > 0 ? Math.min(100, Math.round((effectiveUsedMB / totalMB) * 100)) : 0;

  const cleanName =
    String(dev.name || 'Remote GPU')
      .replace(/^cuda:\d+\s*/i, '')
      .replace(/\s*:\s*.*$/, '')
      .trim() || 'Remote GPU';

  return {
    name: cleanName,
    rawName: String(dev.name || ''),
    vramTotalMB: totalMB,
    vramFreeMB: effectiveFreeMB,
    vramUsedMB: effectiveUsedMB,
    rawVramFreeMB: rawFreeMB,
    torchVramTotalMB: torchTotalMB,
    torchVramFreeMB: torchFreeMB,
    vramUsagePct,
    torchVersion: stats?.system?.pytorch_version || '',
    comfyVersion: stats?.system?.comfyui_version || '',
  };
}

export class ComfyBridge {
  constructor({ projectRoot, mediaDir, dataDir, broadcast }) {
    this.projectRoot = projectRoot;
    this.mediaDir = mediaDir;
    this.dataDir = dataDir || path.join(projectRoot, 'server', 'data');
    this.endpointsPath = path.join(this.dataDir, 'comfy_endpoints.json');
    this.broadcast = broadcast;
    this.baseUrl = normalizeComfyUrl(process.env.COMFYUI_URL || 'http://127.0.0.1:8189');
    this.mode = 'local';
    this.activeProfileId = 'local-default';
    this.profiles = [
      {
        id: 'local-default',
        name: '本地 ComfyUI',
        mode: 'local',
        provider: 'local',
        url: normalizeComfyUrl(STUDIO_CONFIG.comfyUrl || 'http://127.0.0.1:8189'),
        authType: 'none',
        authToken: '',
        customHeaderName: '',
      },
    ];
    this.loadEndpoints();
    if(STUDIO_CONFIG.profileId && this.activeProfileId==='local-default')this.baseUrl=STUDIO_CONFIG.comfyUrl;
    this.clientId = `qiyu-studio-${uuidv4().slice(0, 8)}`;
    this.connected = false;
    this.systemStats = null;
    this.remoteGpu = null;
    this.availableModels = this.createEmptyAvailableModels();
    this.ws = null;
    this.lastWsActivityAt = 0;
    this.activeChild = null;
    this.promptListeners = new Map();
    this.engineUsers = new Set();
    this.probeRevision = 0;
    this.modelRevision = 0;
    this.onStageUpdate = null; // optional hook set by QueueManager
  }

  createEmptyAvailableModels() {
    return {
      checkpoints: [],
      unets: [],
      ggufUnets: [],
      clips: [],
      vaes: [],
      loras: [],
      latentUpscalers: [],
      modelPatches: [],
      kandinskyImageModels: [],
      kandinskyVideoDits: [],
      kandinskyKvaes: [],
      kandinskyUpscalersX2: [],
      kandinskyUpscalersX4: [],
      supportsLatentUpscale: false,
      supportsImageH3: false,
      supportsSeedVR2: false,
      supportsKandinskyImageSR: false,
      supportsKandinskyVideoSR: false,
      supportsBlockSparse: false,
      supportsKitchenAttn: false,
      supportsRelayVSR: false,
      hasMiniMaxVideo: false,
      hasMossImage: false,
      hasH3Image: false,
      totalPrimaryModels: 0,
      supportedNodes: {},
    };
  }

  loadEndpoints() {
    try {
      if (!fs.existsSync(this.endpointsPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.endpointsPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(raw?.profiles) || !raw.profiles.every(p => p && typeof p.id === 'string'))
        throw Error('无效的算力配置');
      if (Array.isArray(raw.profiles) && raw.profiles.length > 0) {
        const hasLocal = raw.profiles.some((p) => p.id === 'local-default');
        this.profiles = hasLocal ? raw.profiles : [this.profiles[0], ...raw.profiles];
      }
      if (raw.activeProfileId && this.profiles.some((p) => p.id === raw.activeProfileId)) {
        this.activeProfileId = raw.activeProfileId;
      }
      const active = this.getActiveProfile();
      this.mode = active?.mode === 'cloud' ? 'cloud' : 'local';
      if (active?.url) this.baseUrl = normalizeComfyUrl(active.url);
    } catch {
      // Keep the workspace accessible, but never overwrite unreadable profile data.
      this.endpointReadError = true;
    }
  }

  saveEndpoints(profiles = this.profiles, activeProfileId = this.activeProfileId) {
    if (this.endpointReadError) throw Error('算力配置读取失败，已保留原文件。请检查 comfy_endpoints.json');
    const active = profiles.find(p => p.id === activeProfileId);
    if (!active) throw Error('未找到对应的算力配置');
    const mode = active.mode === 'cloud' ? 'cloud' : 'local';
    const tmp = this.endpointsPath + '.' + uuidv4() + '.tmp';
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(
        tmp,
        JSON.stringify(
          {
            savedAt: new Date().toISOString(),
            mode, activeProfileId, profiles,
          },
          null,
          2
        ),
        'utf8'
      );
      fs.renameSync(tmp, this.endpointsPath);
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch {}
      throw new Error('算力配置写入失败，已保留原设置。请检查剩余空间和写入权限', {cause: error});
    }
    if (active !== this.getActiveProfile()) {
      this.resetConnection();
      this.baseUrl = normalizeComfyUrl(active.id === 'local-default' && STUDIO_CONFIG.profileId
        ? STUDIO_CONFIG.comfyUrl : active.url);
    }
    this.activeProfileId = activeProfileId;
    this.mode = mode;
    this.profiles = profiles;
  }

  getActiveProfile() {
    return this.profiles.find((p) => p.id === this.activeProfileId) || this.profiles[0];
  }

  getRequestHeaders(extra = {}, target = this.baseUrl) {
    const active = this.getActiveProfile();
    // Neither fallback ports nor unrelated preferred URLs inherit saved authentication.
    if (normalizeComfyUrl(active?.url) !== normalizeComfyUrl(target)) return { ...extra };
    return { ...buildAuthHeaders(active), ...extra };
  }

  getEndpointState() {
    const active = this.getActiveProfile();
    return {
      connected: this.connected,
      mode: this.mode,
      baseUrl: this.baseUrl,
      activeProfileId: this.activeProfileId,
      activeProfileName: active?.name || (this.mode === 'cloud' ? '云端 ComfyUI' : '本地 ComfyUI'),
      activeProvider: active?.provider || 'local',
      remoteGpu: this.remoteGpu,
      profiles: this.profiles.map(publicProfile),
      availableModels: this.availableModels,
      presetReadiness:
        this.connected && this.mode !== 'cloud'
          ? getBuiltInImagePresetReadiness(this.availableModels)
          : {},
    };
  }

  closeWebSocket() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.lastWsActivityAt = 0;
    this.preview = this.previewId = null;
  }

  resetConnection() {
    this.probeRevision++;
    this.modelRevision++;
    this.probeFlight = null;
    this.connected = false;
    this.remoteGpu = this.systemStats = null;
    this.availableModels = this.createEmptyAvailableModels();
    this.closeWebSocket();
    clearSchemaCache();
  }

  async testProfile(input = {}) {
    const cleanUrl = normalizeComfyUrl(input.url);
    if (!cleanUrl) throw new Error('请输入有效的 ComfyUI 地址（如 https://xxxx.container.x-gpu.com）');
    const existing = input.id && this.profiles.find(p => p.id === input.id);
    const headers = buildAuthHeaders(endpointAuth(input, existing, cleanUrl));
    const t0 = Date.now();
    try {
      const res = await fetch(`${cleanUrl}/system_stats`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - t0,
          error: `目标服务返回 HTTP ${res.status}（如平台开启了鉴权，请检查 Token / Header）`,
        };
      }
      const stats = await res.json();
      const latencyMs = Date.now() - t0;
      const remoteGpu = extractRemoteGpu(stats);

      let unetCount = 0;
      let checkpointCount = 0;
      let ggufCount = 0;
      try {
        const [rUnet, rCkpt, rGguf] = await Promise.all([
          fetch(`${cleanUrl}/object_info/UNETLoader`, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null),
          fetch(`${cleanUrl}/object_info/CheckpointLoaderSimple`, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null),
          fetch(`${cleanUrl}/object_info/UnetLoaderGGUF`, { headers, signal: AbortSignal.timeout(5000) }).catch(() => null),
        ]);
        if (rUnet?.ok) {
          const od = await rUnet.json();
          unetCount = extractComboOptions(od?.UNETLoader?.input?.required?.unet_name).length;
        }
        if (rCkpt?.ok) {
          const od = await rCkpt.json();
          checkpointCount = extractComboOptions(od?.CheckpointLoaderSimple?.input?.required?.ckpt_name).length;
        }
        if (rGguf?.ok) {
          const od = await rGguf.json();
          ggufCount = extractComboOptions(od?.UnetLoaderGGUF?.input?.required?.unet_name).length;
        }
      } catch {
        // non-fatal
      }

      return {
        ok: true,
        latencyMs,
        url: cleanUrl,
        remoteGpu,
        unetCount,
        checkpointCount,
        ggufCount,
        totalPrimaryModels: unetCount + checkpointCount + ggufCount,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - t0,
        error: `连接失败：${err?.name === 'TimeoutError' ? '请求超时 (8s)，请确认云端实例已开机且端口开放' : err?.message || String(err)}`,
      };
    }
  }

  get engineBusy() {
    return !!this.segmentEndpoint || this.promptListeners.size>0 || this.engineUsers.size>0;
  }

  // The prompt listener only covers execution, not POST, uploads, history or file transfer.
  beginEngineUse() {
    const use = Symbol();
    this.engineUsers.add(use);
    return () => this.engineUsers.delete(use);
  }

  saveProfile(input = {}) {
    if(this.engineBusy && input.id===this.activeProfileId)throw Error('请等当前任务结束后修改引擎');
    const cleanUrl = normalizeComfyUrl(input.url);
    if (!cleanUrl) throw new Error('请输入有效的 ComfyUI 服务地址');
    const isLocal = input.id === 'local-default' || input.mode === 'local';
    const existing = input.id ? this.profiles.find((p) => p.id === input.id) : null;
    const record = {
      id: existing ? existing.id : `ep-${uuidv4().slice(0, 8)}`,
      name: String(input.name || existing?.name || (isLocal ? '本地 ComfyUI' : '云端算力节点')).trim().slice(0, 40),
      mode: isLocal ? 'local' : 'cloud',
      provider: String(input.provider || existing?.provider || (isLocal ? 'local' : 'xiangongyun')).trim(),
      url: cleanUrl,
      ...endpointAuth(input, existing, cleanUrl),
    };

    const next = existing ? this.profiles.map(p => p.id === existing.id ? record : p) : [...this.profiles, record];
    this.saveEndpoints(next);
    return publicProfile(record);
  }

  async activateProfile(id, profiles = this.profiles) {
    if(this.engineBusy)throw Error('请等当前任务结束后切换引擎');
    this.saveEndpoints(profiles, id);
    const probeRes = await this.probe();
    this.broadcast?.({ type: 'comfy_status', status: this.getEndpointState() });
    return { ...this.getEndpointState(), stats: probeRes.stats };
  }

  async deleteProfile(id) {
    if(this.engineBusy && id===this.activeProfileId)throw Error('请等当前任务结束后删除当前引擎');
    if (id === 'local-default') throw new Error('不能删除默认本地配置');
    const next = this.profiles.filter(p => p.id !== id);
    if (next.length === this.profiles.length) return this.getEndpointState();
    if (this.activeProfileId === id) {
      await this.activateProfile('local-default', next);
    } else {
      this.saveEndpoints(next);
    }
    return this.getEndpointState();
  }

  probe(preferredUrl) {
    const key = normalizeComfyUrl(preferredUrl);
    if (this.engineBusy && key && key !== this.baseUrl)
      return Promise.resolve({ ...this.getEndpointState(), stats: this.systemStats });
    if (this.probeFlight?.key === key) return this.probeFlight.promise;
    const revision = ++this.probeRevision;
    const promise = this.probeCandidates(preferredUrl, revision).finally(() => {
      if (this.probeFlight?.promise === promise) this.probeFlight = null;
    });
    this.probeFlight = { key, promise };
    return promise;
  }

  async probeCandidates(preferredUrl, revision) {
    const active = this.getActiveProfile();
    const isCloud = !preferredUrl && this.mode === 'cloud';
    const explicit = normalizeComfyUrl(STUDIO_CONFIG.comfyUrl);
    const urls = preferredUrl
      ? [normalizeComfyUrl(preferredUrl)]
      : !isCloud && explicit && (STUDIO_CONFIG.profileId || explicit !== 'http://127.0.0.1:8189') && active?.id === 'local-default'
        ? [explicit]
        : isCloud
        ? [normalizeComfyUrl(active?.url || this.baseUrl)].filter(Boolean)
        : Array.from(
            new Set(
              [normalizeComfyUrl(active?.url || ''), ...CANDIDATE_URLS.map(normalizeComfyUrl)].filter(Boolean)
            )
          );

    const timeoutMs = isCloud ? 7000 : 2500;

    const snapshot = () => ({ ...this.getEndpointState(), stats: this.systemStats });
    for (const url of urls) {
      if (this.probeRevision !== revision) return snapshot();
      const headers = this.getRequestHeaders({}, url);
      if(this.engineBusy && url!==this.baseUrl)continue;
      try {
        const res = await fetch(`${url}/system_stats`, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) {
          const stats = await res.json();
          if (!stats?.system && !Array.isArray(stats?.devices)) continue;
          if (this.probeRevision !== revision || (this.engineBusy && url !== this.baseUrl)) return snapshot();
          if (this.baseUrl !== url) {
            this.closeWebSocket();
            this.availableModels = this.createEmptyAvailableModels();
            clearSchemaCache();
          }
          this.baseUrl = url;
          this.connected = true;
          this.systemStats = stats;
          this.remoteGpu = extractRemoteGpu(stats);
          await this.refreshObjectInfo();
          if (this.probeRevision !== revision || this.baseUrl !== url) return snapshot();
          this.ensureWebSocket();
          return { ...this.getEndpointState(), stats };
        }
      } catch {
        // try next candidate
      }
    }
    if (revision !== this.probeRevision || (this.engineBusy && !urls.includes(this.baseUrl))) return snapshot();
    this.resetConnection();
    return snapshot();
  }

  async refreshObjectInfo() {
    if (!this.connected) return;
    const endpoint = this.baseUrl;
    const revision = ++this.modelRevision;
    const current = () => this.connected && this.baseUrl === endpoint && revision === this.modelRevision;
    try {
      const queries = Array.from(
        new Set([
          'CheckpointLoaderSimple',
          'UNETLoader',
          'UnetLoaderGGUF',
          'CLIPLoader',
          'DualCLIPLoader',
          'VAELoader',
          'LoraLoaderModelOnly',
          'LatentUpscaleModelLoader',
          'ModelPatchLoader',
          'EmptySD3LatentImage',
          ...REQUIRED_NODES,
        ])
      );
      const nextModels = this.createEmptyAvailableModels();
      const supportedNodes = {};
      const headers = this.getRequestHeaders();
      const timeoutMs = this.mode === 'cloud' ? 6000 : 3000;

      // Batch in parallel for fast cloud probing
      for (let i = 0; i < queries.length; i += 6) {
        if (!current()) return;
        const batch = queries.slice(i, i + 6);
        await Promise.all(
          batch.map(async (cls) => {
            try {
              const r = await fetch(`${endpoint}/object_info/${encodeURIComponent(cls)}`, {
                headers,
                signal: AbortSignal.timeout(timeoutMs),
              });
              if (r.ok) {
                const data = await r.json();
                const spec = data[cls];
                supportedNodes[cls] = Boolean(spec);
                if (cls === 'CheckpointLoaderSimple') {
                  nextModels.checkpoints = extractComboOptions(spec?.input?.required?.ckpt_name);
                } else if (cls === 'UNETLoader') {
                  nextModels.unets = extractComboOptions(spec?.input?.required?.unet_name);
                } else if (cls === 'UnetLoaderGGUF') {
                  nextModels.ggufUnets = extractComboOptions(spec?.input?.required?.unet_name);
                } else if (cls === 'CLIPLoader') {
                  nextModels.clips = Array.from(
                    new Set([...nextModels.clips, ...extractComboOptions(spec?.input?.required?.clip_name)])
                  );
                } else if (cls === 'DualCLIPLoader') {
                  const dual = extractComboOptions(spec?.input?.required?.clip_name1);
                  nextModels.clips = Array.from(new Set([...nextModels.clips, ...dual]));
                } else if (cls === 'VAELoader') {
                  nextModels.vaes = extractComboOptions(spec?.input?.required?.vae_name);
                } else if (cls === 'LoraLoaderModelOnly') {
                  nextModels.loras = extractComboOptions(spec?.input?.required?.lora_name);
                } else if (cls === 'LatentUpscaleModelLoader') {
                  nextModels.latentUpscalers = extractComboOptions(spec?.input?.required?.model_name);
                } else if (cls === 'ModelPatchLoader') {
                  nextModels.modelPatches = extractComboOptions(spec?.input?.required?.name);
                } else if (cls === 'KandinskyImageSRLoader') {
                  nextModels.kandinskyImageModels = extractComboOptions(spec?.input?.required?.model);
                } else if (cls === 'KandinskyVideoSRLoader') {
                  nextModels.kandinskyVideoDits = extractComboOptions(spec?.input?.required?.dit);
                  nextModels.kandinskyKvaes = extractComboOptions(spec?.input?.required?.kvae);
                  nextModels.kandinskyUpscalersX2 = extractComboOptions(spec?.input?.required?.upscaler_x2);
                  nextModels.kandinskyUpscalersX4 = extractComboOptions(spec?.input?.required?.upscaler_x4);
                }
              } else {
                supportedNodes[cls] = false;
              }
            } catch {
              supportedNodes[cls] = false;
            }
          })
        );
      }

      nextModels.supportedNodes = supportedNodes;
      nextModels.supportsLatentUpscale = Boolean(supportedNodes.MiniMaxH3LatentUpscaleWithModel);
      nextModels.supportsImageH3 = Boolean(supportedNodes.MiniMaxH3ImageConditioning);
      nextModels.supportsSeedVR2 = Boolean(supportedNodes.SeedVR2Preprocess && supportedNodes.SeedVR2Conditioning);
      nextModels.supportsKandinskyImageSR = Boolean(supportedNodes.KandinskyImageSRLoader && supportedNodes.KandinskyImageSRUpscale);
      nextModels.supportsKandinskyVideoSR = Boolean(supportedNodes.KandinskyVideoSRLoader && supportedNodes.KandinskyVideoSRUpscale);
      nextModels.supportsBlockSparse = Boolean(supportedNodes.BlockSparseAttention);
      nextModels.supportsKitchenAttn = Boolean(supportedNodes.ModelAttentionBackend);
      nextModels.supportsRelayVSR = Boolean(supportedNodes.RelayVSRConditioning && supportedNodes.VSRDecode);

      const allUnets = [...nextModels.unets, ...nextModels.ggufUnets];
      nextModels.hasMiniMaxVideo =
        Boolean(supportedNodes.MiniMaxH3ImageToVideo) &&
        allUnets.some((u) => /minimax.*h3/i.test(u) && !/image/i.test(u));
      nextModels.hasMossImage = allUnets.some((u) => /moss/i.test(u));
      nextModels.hasH3Image =
        Boolean(supportedNodes.MiniMaxH3ImageConditioning) &&
        allUnets.some((u) => /minimax.*h3.*image/i.test(u));
      nextModels.totalPrimaryModels =
        nextModels.checkpoints.length + nextModels.unets.length + nextModels.ggufUnets.length;

      if (!current()) return;
      this.availableModels = nextModels;
      clearSchemaCache();
    } catch {
      // ignore
    }
  }

  async listRemoteWorkflows() {
    if (!this.connected) {
      await this.probe();
    }
    if (!this.connected) return [];

    const endpoint = this.baseUrl;
    const endpointProfile = this.activeProfileId;
    const headers = this.getRequestHeaders();
    const timeoutMs = this.mode === 'cloud' ? 8000 : 4000;
    const candidateEndpoints = [
      `${this.baseUrl}/api/userdata?dir=workflows&recurse=true&full_info=true`,
      `${this.baseUrl}/api/userdata?dir=workflows&recurse=true`,
      `${this.baseUrl}/api/userdata?dir=workflows`,
      `${this.baseUrl}/userdata?dir=workflows&recurse=true&full_info=true`,
      `${this.baseUrl}/userdata?dir=workflows`,
    ];

    for (const url of candidateEndpoints) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) continue;
        const data = await res.json();
        if (!Array.isArray(data)) continue;

        const items = [];
        const seen = new Set();
        for (const entry of data) {
          const rawPath = typeof entry === 'string' ? entry : entry?.path || entry?.name || '';
          const cleanPath = String(rawPath).replace(/\\/g, '/').replace(/^\/+/, '').replace(/^workflows\//i, '');
          if (!cleanPath || !cleanPath.toLowerCase().endsWith('.json')) continue;
          if (cleanPath.includes('..') || seen.has(cleanPath)) continue;
          seen.add(cleanPath);

          const parts = cleanPath.split('/');
          const filename = parts.pop() || cleanPath;
          const folder = parts.join('/');
          items.push({
            path: cleanPath,
            name: filename.replace(/\.json$/i, ''),
            filename,
            folder,
            size: typeof entry === 'object' && entry ? Number(entry.size || 0) : 0,
            modified: typeof entry === 'object' && entry ? Number(entry.modified || 0) : 0,
          });
        }

        items.sort((a, b) => (b.modified || 0) - (a.modified || 0) || a.path.localeCompare(b.path));
        return items;
      } catch {
        // try next endpoint
      }
    }
    return [];
  }

  async fetchRemoteWorkflow(relPath) {
    if (!this.connected) {
      await this.probe();
    }
    if (!this.connected) {
      throw new Error(this.mode === 'cloud' ? '云端 ComfyUI 未连通，无法读取工作流' : '本地 ComfyUI 未连接，无法读取工作流');
    }
    const cleanPath = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^workflows\//i, '');
    if (!cleanPath || cleanPath.includes('..') || !cleanPath.toLowerCase().endsWith('.json')) {
      throw new Error('无效的 ComfyUI 工作流路径');
    }

    const endpoint = this.baseUrl;
    const endpointProfile = this.activeProfileId;
    const headers = this.getRequestHeaders();
    const timeoutMs = this.mode === 'cloud' ? 10000 : 5000;
    const encoded = encodeURIComponent(`workflows/${cleanPath}`);
    const urls = [
      `${this.baseUrl}/api/userdata/${encoded}`,
      `${this.baseUrl}/userdata/${encoded}`,
    ];

    let lastStatus = 0;
    for (const url of urls) {
      if (this.baseUrl !== endpoint || this.activeProfileId !== endpointProfile)
        throw new Error('引擎已切换，请重新读取工作流');
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        lastStatus = res.status;
        if (!res.ok) continue;
        const text = await res.text();
        if (this.baseUrl !== endpoint || this.activeProfileId !== endpointProfile)
          throw new Error('引擎已切换，请重新读取工作流');
        return JSON.parse(text);
      } catch (err) {
        if (err instanceof SyntaxError) {
          throw new Error(`远端工作流「${cleanPath}」不是合法的 JSON 格式`);
        }
      }
    }
    throw new Error(`无法从 ComfyUI 读取工作流「${cleanPath}」(HTTP ${lastStatus || 'timeout'})`);
  }

  ensureWebSocket() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const wsUrl = this.baseUrl.replace(/^http/, 'ws') + `/ws?clientId=${this.clientId}`;
    try {
      const headers = this.getRequestHeaders();
      const ws = Object.keys(headers).length > 0 ? new WebSocket(wsUrl, { headers }) : new WebSocket(wsUrl);
      this.ws = ws;
      ws.on('message', (raw,binary) => {
        if (this.ws !== ws) return;
        this.lastWsActivityAt = Date.now();
        if(binary){
          if(Buffer.isBuffer(raw)&&raw.length>12&&raw.length<5e6&&raw.readUInt32BE(0)===1&&this.promptListeners.has(this.previewId)){
            const data=raw.subarray(8);
            if(data[0]===255||data[0]===137)this.preview={id:this.previewId,data,type:data[0]===255?'image/jpeg':'image/png'};
          }
          return;
        }
        if (typeof raw !== 'string' && !(raw instanceof Buffer)) return;
        try {
          const msg = JSON.parse(raw.toString('utf8'));
          this.handleWsMessage(msg);
        } catch {
          // binary preview frame; ignore
        }
      });
      ws.on('close', () => {
        if (this.ws === ws) this.ws = null;
      });
      ws.on('error', () => {});
    } catch {
      // ignore
    }
  }

  handleWsMessage(msg) {
    const { type, data } = msg;
    const promptId = data?.prompt_id;
    if(type==='executing'||type==='progress'||type==='execution_start')this.previewId=promptId;
    const listener=this.promptListeners.get(promptId);
    if(listener && (type==='progress'||type==='executing'))listener.lastStep=Date.now();
    if(listener?.segment && type==='progress'){
      const fraction=data.max?Math.min(1,Math.max(0,data.value/data.max)):0;
      this.onStageUpdate?.(promptId,{progress:95*fraction,message:'片段进度 '+data.value+'/'+data.max+' 步'});
      return;
    }
    if(listener?.segment && type==='executing' && data.node!=null){
      const cls=listener.segment[String(data.node)]?.class_type;
      const label=cls==='LoadVideo'?'读取片段':cls==='SaveVideo'?'保存片段':
        cls==='KandinskyVideoSRUpscale'?'分块超分中，等待步数':'处理片段';
      this.onStageUpdate?.(promptId,{progress:cls==='SaveVideo'?98:0,message:label});
      return;
    }
    if ((type === 'progress' || type === 'executing') && promptId) {
      if (type === 'executing' && data.node === null) {
        if (listener) {
          this.promptListeners.delete(promptId);
          listener.resolve();
        }
        return;
      }
      const patch = listener?.track?.(type, data);
      if (!patch) return;
      listener.hasStage = true;
      this.onStageUpdate?.(promptId, patch);
      this.broadcast({type:'comfy_' + type, promptId, node:data.node, value:data.value,
        max:data.max, percent:patch.progress, label:patch.message, live:patch.live});
    } else if (type === 'execution_interrupted' && promptId) {
      this.broadcast({ type: 'comfy_interrupted', promptId, message: '已手动停止渲染' });
      const listener = this.promptListeners.get(promptId);
      if (listener) {
        this.promptListeners.delete(promptId);
        listener.reject(new Error('已手动停止渲染'));
      }
    } else if (type === 'execution_error' && promptId) {
      this.broadcast({ type: 'comfy_error', promptId, error: data.exception_message || 'ComfyUI execution error' });
      const listener = this.promptListeners.get(promptId);
      if (listener) {
        this.promptListeners.delete(promptId);
        listener.reject(new Error(data.exception_message || 'ComfyUI execution error'));
      }
    }
  }

  async isReachableQuick() {
    const revision = this.probeRevision;
    const active = this.getActiveProfile();
    const targetUrl = normalizeComfyUrl(this.baseUrl || active?.url || '');
    if (!targetUrl) {
      this.connected = false;
      return false;
    }
    const timeoutMs = this.mode === 'cloud' ? 4000 : 1800;
    try {
      const r = await fetch(`${targetUrl}/system_stats`, {
        headers: this.getRequestHeaders(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (revision !== this.probeRevision || this.baseUrl !== targetUrl) return this.connected;
      if (r.ok) {
        if (!this.connected) {
          await this.probe();
        }
        return this.connected;
      }
    } catch {
      // fall through
    }
    if (revision !== this.probeRevision || this.baseUrl !== targetUrl) return this.connected;
    // If previously thought connected, verify once via probe() in local mode (different port) or mark offline
    if (this.mode !== 'cloud') {
      const res = await this.probe();
      if (res.connected) return true;
    }
    this.resetConnection();
    this.broadcast?.({ type: 'comfy_status', status: this.getEndpointState() });
    return false;
  }

  async engineQueue(signal){
    const timeout = AbortSignal.timeout(4500);
    const r=await fetch(this.baseUrl+'/queue',{headers:this.getRequestHeaders(),signal:signal ? AbortSignal.any([timeout, signal]) : timeout});
    if(!r.ok)throw Error('无法读取 ComfyUI 队列');
    const q=await r.json();
    if(!Array.isArray(q?.queue_running)||!Array.isArray(q?.queue_pending))throw Error('ComfyUI 队列数据不完整');
    return {running:q.queue_running.map(x=>x[1]),pending:q.queue_pending.map(x=>x[1])};
  }

  async locate(id){
    const endpoint = this.baseUrl;
    const q=await this.engineQueue();
    if (this.baseUrl !== endpoint) throw Error('引擎已切换，请重新核对任务');
    if(q.pending.includes(id)||q.running.includes(id))return 'running';
    const r=await fetch(endpoint+'/history/'+encodeURIComponent(id),{headers:this.getRequestHeaders(),signal:AbortSignal.timeout(6000)});
    if(!r.ok)throw Error('无法核对 ComfyUI 历史');
    const entry=(await r.json())[id];
    if (this.baseUrl !== endpoint) throw Error('引擎已切换，请重新核对任务');
    return entry?.status?.completed?'done':entry?.status?.status_str==='error'?'error':'missing';
  }

  async interrupt(id,endpoint){
    if(!id)return false;
    endpoint ||= this.baseUrl;
    if(endpoint!==this.baseUrl)return false;
    const listener=this.promptListeners.get(id);
    if(!listener?.segment){
      this.promptListeners.delete(id);
      listener?.reject(Error('已取消渲染'));
    }
    const send=async(route,body)=>{
      if(endpoint!==this.baseUrl)throw Error('引擎已切换，请核对原任务状态');
      const r=await fetch(endpoint+route,{method:'POST',headers:this.getRequestHeaders({'Content-Type':'application/json'}),body:JSON.stringify(body),signal:AbortSignal.timeout(4500)});
      if(!r.ok)throw Error('ComfyUI 取消失败');
    };
    await send('/queue',{delete:[id]});
    if(endpoint!==this.baseUrl)return false;
    const q=await this.engineQueue();
    if(endpoint!==this.baseUrl)return false;
    if(q.running.includes(id))await send('/interrupt',{prompt_id:id});
    else if(listener?.segment && !q.pending.includes(id))listener.reject(Error('已停止超分'));
    return true;
  }

  async freeVram({ unloadModels = false, freeMemory = true } = {}) {
    if (!this.connected) return false;
    try {
      const r = await fetch(`${this.baseUrl}/free`, {
        method: 'POST',
        headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ unload_models: unloadModels, free_memory: freeMemory }),
        signal: AbortSignal.timeout(6000),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  async uploadBufferToComfy(buf, ext = '.png') {
    if (!this.connected) throw new Error('ComfyUI 未连接');
    const safeExt = ext && ext.startsWith('.') ? ext : `.${ext || 'png'}`;
    const filename = `libtv_${uuidv4().slice(0, 8)}${safeExt}`;
    const form = new FormData();
    form.append('image', new Blob([buf]), filename);
    form.append('overwrite', 'true');
    const res = await fetch(`${this.baseUrl}/upload/image`, {
      method: 'POST',
      headers: this.getRequestHeaders(),
      body: form,
      signal: AbortSignal.timeout(this.mode === 'cloud' ? 120000 : 60000),
    });
    if (!res.ok) throw new Error(`上传素材至 ComfyUI 失败: HTTP ${res.status}`);
    const data = await res.json();
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
  }

  async uploadFileToComfy(localPath) {
    if (!this.connected) throw new Error('ComfyUI 未连接');
    const buf = fs.readFileSync(localPath);
    const ext = path.extname(localPath) || '.png';
    return this.uploadBufferToComfy(buf, ext);
  }

  async queueAndWait(promptGraph, options = {}) {
    options.signal?.throwIfAborted();
    if (!this.connected) await this.probe();
    if (!this.connected) {
      throw new Error(
        this.mode === 'cloud'
          ? `云端 ComfyUI (${this.baseUrl}) 未连通，请检查云端实例是否开机或在左侧「云端算力」重新测试连接`
          : `本地 ComfyUI (${this.baseUrl}) 未运行，请先点击「启动 ComfyUI」或运行一键启动脚本`
      );
    }
    options.signal?.throwIfAborted();
    const release = this.beginEngineUse();
    try {
      return await this.renderAndDownload(promptGraph, options);
    } finally {
      release();
      if (!this.promptListeners.has(this.previewId)) {
        this.preview = null;
        this.previewId = null;
      }
    }
  }

  async renderAndDownload(promptGraph, { timeoutMs = 0, onPromptId, resumeId, downloadDir = this.mediaDir, pollIntervalMs = 2500, segment = false, signal }) {
    this.ensureWebSocket();

    const endpoint=this.baseUrl;
    let promptId=resumeId;
    if(!resumeId){
    const res = await fetch(`${this.baseUrl}/prompt`, {
      method: 'POST',
      headers: this.getRequestHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prompt: promptGraph, client_id: this.clientId }),
      signal: AbortSignal.timeout(this.mode === 'cloud' ? 30000 : 20000),
    });
    const payload = await res.json();
    if (!res.ok || payload.error || (payload.node_errors && Object.keys(payload.node_errors).length > 0)) {
      // Provide human-friendly guidance when cloud ComfyUI lacks local model weights
      const missingModelItems = [];
      if (payload.node_errors && typeof payload.node_errors === 'object') {
        for (const ne of Object.values(payload.node_errors)) {
          for (const e of ne?.errors || []) {
            if (e?.type === 'value_not_in_list' && e?.extra_info?.received_value) {
              missingModelItems.push(`${e.extra_info.input_name || 'model'}=${e.extra_info.received_value}`);
            }
          }
        }
      }
      if (missingModelItems.length > 0) {
        const prefix = this.mode === 'cloud' ? '云端 ComfyUI 缺少该工作流所需的模型文件' : '当前 ComfyUI 缺少该工作流所需的模型文件';
        const hint =
          this.mode === 'cloud'
            ? '（无需上传几十 G 本地模型！请在左侧「云端算力」点击「扫描云端工作流」或直接用「云端已有模型」一键生成可用工作流）'
            : '（请在左侧「工作流 → 检测依赖」补齐模型，或切换为已安装模型的工作流）';
        throw new Error(`${prefix}：${missingModelItems.slice(0, 3).join('、')} ${hint}`);
      }
      throw new Error(`ComfyUI 工作流校验失败: ${JSON.stringify(payload.error || payload.node_errors)}`);
    }
    promptId = payload.prompt_id;
    if(!promptId)throw Error('ComfyUI 未返回任务编号');
    }
    // Submission may already have been accepted. Always publish its ID before honoring a late cancel.
    if (onPromptId) onPromptId(promptId);
    signal?.throwIfAborted();

    const readHeaders=this.getRequestHeaders();
    const record=await monitorPrompt(this,promptId,{endpoint,timeoutMs,pollIntervalMs,graph:promptGraph,segment:segment?promptGraph:null,signal});
    signal?.throwIfAborted();
    if (!segment) this.onStageUpdate?.(promptId,outputPhase("receive","接收引擎输出…"));
    if(endpoint===this.baseUrl)this.connected=true;
    const candidates = [];

    for (const [nodeId, nodeOut] of Object.entries(record?.outputs || {})) {
      const cls = promptGraph?.[nodeId]?.class_type || '';
      const isSaveNode = /^Save/i.test(cls);
      const isLoadNode = /^Load/i.test(cls);
      for (const key of ['videos', 'images', 'gifs', 'audio']) {
        for (const item of nodeOut[key] || []) {
          const itemType = item.type || 'output';
          if (itemType === 'input' || isLoadNode) continue;
          candidates.push({
            nodeId, key,
            isSaveNode,
            itemType,
            item,
            priority: (isSaveNode ? 100 : 0) + (itemType === 'output' ? 50 : 0) + (Number(nodeId) || 0) * 0.01,
          });
        }
      }
    }

    candidates.sort((a, b) => b.priority - a.priority);
    const downloaded = [];
    const published = [];
    const hasOutput = candidates.some(c => c.itemType === 'output');
    const staged = new Map();
    try {
      for (const {nodeId, key, item, itemType, isSaveNode, priority} of candidates) {
        signal?.throwIfAborted();
        const qs = new URLSearchParams({
          filename: item.filename,
          subfolder: item.subfolder || '',
          type: itemType,
        });
        const rawExt = path.extname(String(item.filename || ''));
        if (rawExt && !/^\.[a-z0-9]{1,16}$/i.test(rawExt)) throw Error('无效的渲染文件格式');
        const ext = rawExt || (key === 'images' ? '.png' : key === 'audio' ? '.wav' : '.mp4');
        const mediaType = /\.(mp4|webm|mov|mkv|m4v|avi|mpg|mpeg)$/i.test(ext) ? 'video' :
          /\.(wav|mp3|flac|ogg|m4a|aac|opus)$/i.test(ext) ? 'audio' : 'image';
        const localName = 'comfy_' + uuidv4() + ext;
        const dest = path.join(downloadDir, localName);
        const part = dest + '.part';
        try {
          await retryComfyRead(async () => {
            const timeout = AbortSignal.timeout(this.mode === 'cloud' ? 90000 : 30000);
            const transfer = signal ? AbortSignal.any([timeout, signal]) : timeout;
            const res = await fetch(endpoint + '/view?' + qs, { headers: readHeaders, signal: transfer });
            if (!res.ok || !res.body) {
              await res.body?.cancel().catch(() => {});
              throw Error('读取渲染文件失败 HTTP ' + res.status);
            }
            transfer.throwIfAborted();
            // Stream large video files to disk. Only images require a decode buffer on Windows.
            const stream = fs.createWriteStream(part, {flags: 'wx'});
            stream.once('open', () => staged.set(part, dest));
            try {
              await pipeline(res.body, stream, {signal: transfer});
              if (!stream.bytesWritten) throw Error('渲染文件为空');
            } catch (error) {
              if (staged.has(part)) {
                await fs.promises.unlink(part);
                staged.delete(part);
              }
              if (['ENOSPC','EPERM','EACCES','EEXIST','EROFS'].includes(error.code)) error.noRetry = true;
              throw error;
            }
          }, 4, signal);
          const meta = await validateOutput(part, mediaType, signal);
          downloaded.push({
            localName, url: '/media/' + localName, fullPath: dest, nodeId, itemType,
            originalFilename: item.filename, mediaType, width: meta.width || 0, height: meta.height || 0,
            mediaMeta: mediaType === 'video' ? meta : undefined,
            _tier: (isSaveNode ? 100 : 0) + (itemType === 'output' ? 50 : 0),
            _priority: priority,
          });
        } catch (error) {
          signal?.throwIfAborted();
          if (isSaveNode || itemType === 'output' || !hasOutput) throw error;
          // A missing temporary preview must not invalidate a complete set of saved outputs.
          if (staged.has(part)) {
            await fs.promises.unlink(part);
            staged.delete(part);
          }
        }
      }
      // A failed validation must not leave earlier batch members visible in the media library.
      for (const [part, dest] of staged) {
        signal?.throwIfAborted();
        await fs.promises.rename(part, dest);
        published.push(dest);
      }
      signal?.throwIfAborted();
    } catch (error) {
      await Promise.allSettled([...staged.keys(), ...published].map(file => fs.promises.unlink(file)));
      throw error;
    }

    // Within the same output tier (e.g. multiple SaveImage nodes in an upscaling workflow),
    // prefer the highest-resolution output so the final upscaled image wins over intermediate saves!
    downloaded.sort((a, b) => {
      if (b._tier !== a._tier) return b._tier - a._tier;
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      if (areaB !== areaA) return areaB - areaA;
      return b._priority - a._priority;
    });

    return { promptId, files: downloaded };
  }

  async validateWorkflowFile(workflowJson,checks=new Map()) {
    if (!this.connected&&!checks.has(null)) {await this.probe();checks.set(null,true)}
    const nodes = Array.isArray(workflowJson.nodes)?workflowJson.nodes:Object.values(workflowJson).filter(n=>n?.class_type)
    const nodeTypes = [...new Set(nodes.map((n) => n.type||n.class_type))];
    if(!nodes.length||nodeTypes.some(t=>!t))throw Error('无法识别工作流节点')
    const report = {
      connected: this.connected,
      comfyUrl: this.baseUrl,
      nodeCount: nodes.length,
      linkCount: (workflowJson.links || []).length,
      missingNodes: [],
      checkedNodes: [],
    };
    if (!this.connected) return report;
    const headers = this.getRequestHeaders();
    const endpoint = this.baseUrl;
    const profile = this.getActiveProfile();
    const current = () => this.baseUrl === endpoint && this.getActiveProfile() === profile;
    const timeoutMs = this.mode === 'cloud' ? 6000 : 3000;
    for (const t of nodeTypes) {
      if (!current()) throw Error('引擎已切换，请重新检查工作流');
      if (t === 'MarkdownNote') continue;
      if(!checks.has(t)){
        const r=await fetch(endpoint+'/object_info/'+encodeURIComponent(t),{headers,signal:AbortSignal.timeout(timeoutMs)})
        if(!r.ok&&r.status!==404)throw Error('节点查询失败 '+r.status)
        const available=r.ok&&Boolean((await r.json())[t]);
        if (!current()) throw Error('引擎已切换，请重新检查工作流');
        checks.set(t,available);
      }
      const ok=checks.get(t)
      report.checkedNodes.push({ type: t, available: ok });
      if (!ok) report.missingNodes.push(t);
    }
    return report;
  }

  async startLocalComfy() {
    if (this.mode === 'cloud') throw Error('当前使用云端，请先切换到本地 ComfyUI。');
    if (!this.starting) this.starting = this.launchLocalComfy().finally(() => { this.starting = null; });
    return this.starting;
  }

  async launchLocalComfy() {
    const existing = await this.probe();
    if (existing.connected) return { started: false, alreadyRunning: true, baseUrl: this.baseUrl };

    if(STUDIO_CONFIG.externalOnly)throw Error('当前实例仅连接，请用原启动器启动后重新检测');
    if(this.maintenance)throw Error('环境维护中，请稍后启动');
    const comfyDir = STUDIO_CONFIG.comfyDir;
    const pyExe = STUDIO_CONFIG.pythonExe;
    const copy=activeRuntime(this.dataDir,STUDIO_CONFIG);
    if (!comfyDir || (!copy && !fs.existsSync(path.join(comfyDir, 'main.py')))) {
      throw new Error('未配置本地 ComfyUI 目录：请在根目录 .env 中设置 COMFYUI_DIR，或先手动启动你的 ComfyUI（支持自动连接 8188/8189/8000 端口）');
    }
    const target = new URL(normalizeComfyUrl(STUDIO_CONFIG.comfyUrl || 'http://127.0.0.1:8189'));
    if (!['localhost','127.0.0.1'].includes(target.hostname) || target.protocol !== 'http:' || !target.port) throw Error('请手动启动所配置的 ComfyUI 服务。');
    if (this.activeChild?.pid && this.activeChild.exitCode === null) return {started:true,pending:true,baseUrl:target.origin};
    if(copy&&!copy.valid)throw Error('当前核心副本不完整，请在本地工作台中切回原环境');
    const chosen = copy || { dir: comfyDir, py: pyExe };

    const extraPathsCfg = path.join(this.projectRoot, 'config', 'extra_model_paths.yaml');
    const outDir = path.join(this.projectRoot, 'data', 'comfy_output');
    const inDir = path.join(this.projectRoot, 'data', 'comfy_input');
    const logDir = path.join(this.projectRoot, 'data', 'logs');
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(inDir, { recursive: true });
    fs.mkdirSync(logDir, { recursive: true });

    const args = [
      '-s',
      path.join(chosen.dir, 'main.py'),
      '--listen', '127.0.0.1',
      '--port', target.port,
      '--preview-method', fs.existsSync(path.join(this.dataDir,'preview-enabled'))?'latent2rgb':'none',
      '--output-directory', outDir,
      '--input-directory', inDir,
    ];
    if (fs.existsSync(extraPathsCfg)) {
      args.push('--extra-model-paths-config', extraPathsCfg);
    }
    const libraries=[...(STUDIO_CONFIG.sharedLibraries||[])];
    if(copy)for(const d of new Set([STUDIO_CONFIG.modelsRoot,path.join(comfyDir,'models')])){
      if(d)try{libraries.push(detectLibrary(d))}catch{}
    }
    const shared=sharedConfig({...STUDIO_CONFIG,sharedLibraries:libraries},this.dataDir);
    this.loadedSharedRoots = libraries.map((l) => l.root);
    if(shared)args.push('--extra-model-paths-config',shared);
    if (STUDIO_CONFIG.comfyExtraArgs) {
      const extraTokens = Array.from(STUDIO_CONFIG.comfyExtraArgs.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g), m => m[0].replace(/["']/g,''));
      args.push(...extraTokens);
    }

    const finalArgs=copy?args:await launchOverlay(STUDIO_CONFIG,this.dataDir,args);
    if(this.maintenance)throw Error('环境维护中，请稍后启动');
    const outFd = fs.openSync(path.join(logDir, 'comfyui_out.log'), 'a');
    const errFd = fs.openSync(path.join(logDir, 'comfyui_err.log'), 'a');
    this.activeChild = spawn(chosen.py, finalArgs, {
      cwd: chosen.dir,
      // Windows 下 detached 会给控制台版 Python 创建独立的终端窗口。
      // 保留子进程句柄以便工作台退出时清理，日志仍写入下面两个文件。
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', outFd, errFd],
      env: {
        ...process.env,
        // 中文 Windows 下 Python 的 stdout 默认走 GBK(cp936)。自定义节点只要打印一个
        // emoji（例如 rgthree-comfy 的 "Loaded N nodes. 🎉"）就会抛 UnicodeEncodeError，
        // 而该异常发生在 ComfyUI 的日志 handler 内部，会一路冒泡终止整个启动流程，
        // 表现就是"ComfyUI 起不来 / 端口不监听 / 画布连不上"。这里强制 UTF-8。
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        ...(STUDIO_CONFIG.hfHome ? { HF_HOME: STUDIO_CONFIG.hfHome } : {}),
        ...(STUDIO_CONFIG.torchHome ? { TORCH_HOME: STUDIO_CONFIG.torchHome } : {}),
      },
    });
    const child = this.activeChild;
    let failed;
    child.once('error', err => { failed = err; this.activeChild = null; });
    child.once('exit', () => { if (this.activeChild === child) this.activeChild = null; });
    child.unref();
    try { fs.closeSync(outFd); } catch {}
    try { fs.closeSync(errFd); } catch {}

    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (failed) throw Error('Python 启动失败，请检查 COMFYUI_PYTHON。' + failed.message);
      if (child.exitCode !== null || child.signalCode) throw Error('ComfyUI 已退出，请检查 data/logs/comfyui_err.log。');
      if (this.mode === 'cloud') return {started:true,baseUrl:target.origin};
      const check = await this.probe(target.origin);
      if (check.connected) {
        return { started: true, alreadyRunning: false, baseUrl: this.baseUrl, comfyDir: chosen.dir };
      }
    }
    return { started: true, pending: true, baseUrl: target.origin };
  }
}
