import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { STUDIO_CONFIG } from './config.js';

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
    this.clientId = `qiyu-studio-${uuidv4().slice(0, 8)}`;
    this.connected = false;
    this.systemStats = null;
    this.remoteGpu = null;
    this.availableModels = this.createEmptyAvailableModels();
    this.ws = null;
    this.activeChild = null;
    this.promptListeners = new Map();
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
      const raw = JSON.parse(fs.readFileSync(this.endpointsPath, 'utf8'));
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
      // ignore corrupted endpoint file
    }
  }

  saveEndpoints() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.endpointsPath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(
          {
            savedAt: new Date().toISOString(),
            mode: this.mode,
            activeProfileId: this.activeProfileId,
            profiles: this.profiles,
          },
          null,
          2
        ),
        'utf8'
      );
      fs.renameSync(tmp, this.endpointsPath);
    } catch {
      // non-fatal
    }
  }

  getActiveProfile() {
    return this.profiles.find((p) => p.id === this.activeProfileId) || this.profiles[0];
  }

  getRequestHeaders(extra = {}) {
    return { ...buildAuthHeaders(this.getActiveProfile()), ...extra };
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
      profiles: this.profiles.map((p) => ({
        ...p,
        hasAuth: Boolean(p.authType && p.authType !== 'none' && p.authToken),
      })),
      availableModels: this.availableModels,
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
  }

  async testProfile({ url, authType = 'none', authToken = '', customHeaderName = '' } = {}) {
    const cleanUrl = normalizeComfyUrl(url);
    if (!cleanUrl) throw new Error('请输入有效的 ComfyUI 地址（如 https://xxxx.container.x-gpu.com）');
    const headers = buildAuthHeaders({ authType, authToken, customHeaderName });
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

  saveProfile(input = {}) {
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
      authType: input.authType || existing?.authType || 'none',
      authToken: input.authToken !== undefined ? String(input.authToken) : existing?.authToken || '',
      customHeaderName: input.customHeaderName !== undefined ? String(input.customHeaderName) : existing?.customHeaderName || '',
    };

    if (existing) {
      this.profiles = this.profiles.map((p) => (p.id === existing.id ? record : p));
    } else {
      this.profiles.push(record);
    }
    this.saveEndpoints();
    return record;
  }

  async activateProfile(id) {
    const target = this.profiles.find((p) => p.id === id);
    if (!target) throw new Error('未找到对应的算力配置');
    const prevUrl = this.baseUrl;
    this.activeProfileId = target.id;
    this.mode = target.mode === 'cloud' ? 'cloud' : 'local';
    this.baseUrl = normalizeComfyUrl(target.url);
    if (prevUrl !== this.baseUrl) {
      this.closeWebSocket();
    }
    this.saveEndpoints();
    const probeRes = await this.probe();
    this.broadcast?.({ type: 'comfy_status', status: this.getEndpointState() });
    return { ...this.getEndpointState(), stats: probeRes.stats };
  }

  async deleteProfile(id) {
    if (id === 'local-default') throw new Error('不能删除默认本地配置');
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.profiles.length === before) return this.getEndpointState();
    if (this.activeProfileId === id) {
      await this.activateProfile('local-default');
    } else {
      this.saveEndpoints();
    }
    return this.getEndpointState();
  }

  async probe(preferredUrl) {
    const active = this.getActiveProfile();
    const isCloud = !preferredUrl && this.mode === 'cloud';
    const explicit = normalizeComfyUrl(STUDIO_CONFIG.comfyUrl);
    const urls = preferredUrl
      ? [normalizeComfyUrl(preferredUrl)]
      : !isCloud && explicit && explicit !== 'http://127.0.0.1:8189' && active?.id === 'local-default'
        ? [explicit]
        : isCloud
        ? [normalizeComfyUrl(active?.url || this.baseUrl)].filter(Boolean)
        : Array.from(
            new Set(
              [normalizeComfyUrl(active?.url || ''), ...CANDIDATE_URLS.map(normalizeComfyUrl)].filter(Boolean)
            )
          );

    const headers = this.getRequestHeaders();
    const timeoutMs = isCloud ? 7000 : 2500;

    for (const url of urls) {
      try {
        const res = await fetch(`${url}/system_stats`, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) {
          const stats = await res.json();
          if (!stats?.system && !Array.isArray(stats?.devices)) continue;
          if (this.baseUrl !== url) this.closeWebSocket();
          this.baseUrl = url;
          this.connected = true;
          this.systemStats = stats;
          this.remoteGpu = extractRemoteGpu(stats);
          await this.refreshObjectInfo();
          this.ensureWebSocket();
          return { ...this.getEndpointState(), stats };
        }
      } catch {
        // try next candidate
      }
    }
    this.connected = false;
    this.remoteGpu = null;
    this.systemStats = null;
    this.availableModels = this.createEmptyAvailableModels();
    return { ...this.getEndpointState(), stats: null };
  }

  async refreshObjectInfo() {
    if (!this.connected) return;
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
        const batch = queries.slice(i, i + 6);
        await Promise.all(
          batch.map(async (cls) => {
            try {
              const r = await fetch(`${this.baseUrl}/object_info/${encodeURIComponent(cls)}`, {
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

      this.availableModels = nextModels;
    } catch {
      // ignore
    }
  }

  async listRemoteWorkflows() {
    if (!this.connected) {
      await this.probe();
    }
    if (!this.connected) return [];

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

    const headers = this.getRequestHeaders();
    const timeoutMs = this.mode === 'cloud' ? 10000 : 5000;
    const encoded = encodeURIComponent(`workflows/${cleanPath}`);
    const urls = [
      `${this.baseUrl}/api/userdata/${encoded}`,
      `${this.baseUrl}/userdata/${encoded}`,
    ];

    let lastStatus = 0;
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        lastStatus = res.status;
        if (!res.ok) continue;
        const text = await res.text();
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
    const stageMap = {
      '1': { pct: 18, label: '加载主扩散模型 / 读取源素材…' },
      '2': { pct: 22, label: '加载文本编码器 / 预处理画面…' },
      '3': { pct: 26, label: '加载 VAE / 超分引擎初始化…' },
      '4': { pct: 30, label: '条件编码 / 音频 VAE 准备中…' },
      '5': { pct: 34, label: '条件编码 / 权重挂载中…' },
      '6': { pct: 38, label: '潜空间编码 / Sigma 调度…' },
      '7': { pct: 39, label: '超分/注意力条件构建中…' },
      '8': { pct: 40, label: '启用 Kitchen INT8 注意力加速…' },
      '9': { pct: 41, label: '启用 BlockSparse 稀疏注意力加速…' },
      '10': { pct: 36, label: '文本/参考图条件编码中…' },
      '15': { pct: 46, label: 'MiniMax H3 扩散采样中…' },
      '41': { pct: 76, label: '3D Latent 潜空间超分放大…' },
      '43': { pct: 80, label: 'Stage-2 高清细节精修中…' },
      '16': { pct: 84, label: '解码视频帧 / 图像…' },
      '17': { pct: 87, label: '解码原生 32kHz 立体声…' },
      '70': { pct: 89, label: '加载 RelayVSR 2× 1080P 超分模型…' },
      '72': { pct: 91, label: '构建 RelayVSR 2× 高清条件…' },
      '76': { pct: 93, label: 'RelayVSR 2× 1080P 超分精修中…' },
      '77': { pct: 95, label: '解码 1080P 高清画面…' },
      '18': { pct: 96, label: '封装 CRF 18 高码率 H.264 MP4…' },
      '19': { pct: 98, label: '保存成片中…' },
    };
    if (type === 'progress' && promptId) {
      const ratio = data.max ? data.value / data.max : 0;
      const mappedPct = Math.round(42 + ratio * 46);
      const label = `采样/超分进度 ${data.value}/${data.max} 步…`;
      if (this.onStageUpdate) this.onStageUpdate(promptId, { progress: mappedPct, message: label });
      this.broadcast({
        type: 'comfy_progress',
        promptId,
        node: data.node,
        value: data.value,
        max: data.max,
        percent: mappedPct,
      });
    } else if (type === 'executing' && promptId) {
      const stage = stageMap[String(data.node)] || null;
      if (stage && this.onStageUpdate) {
        this.onStageUpdate(promptId, { progress: stage.pct, message: stage.label });
      }
      this.broadcast({
        type: 'comfy_executing',
        promptId,
        node: data.node,
        percent: stage?.pct,
        label: stage?.label,
      });
      if (data.node === null) {
        const listener = this.promptListeners.get(promptId);
        if (listener) {
          this.promptListeners.delete(promptId);
          listener.resolve();
        }
      }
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
      if (r.ok) {
        if (!this.connected) {
          await this.probe();
        }
        return this.connected;
      }
    } catch {
      // fall through
    }
    // If previously thought connected, verify once via probe() in local mode (different port) or mark offline
    if (this.mode !== 'cloud') {
      const res = await this.probe();
      if (res.connected) return true;
    }
    this.connected = false;
    this.remoteGpu = null;
    this.closeWebSocket();
    this.broadcast?.({ type: 'comfy_status', status: this.getEndpointState() });
    return false;
  }

  async engineQueue(){
    const r=await fetch(this.baseUrl+'/queue',{headers:this.getRequestHeaders(),signal:AbortSignal.timeout(4500)});
    if(!r.ok)throw Error('无法读取 ComfyUI 队列');
    const q=await r.json();
    return {running:(q.queue_running||[]).map(x=>x[1]),pending:(q.queue_pending||[]).map(x=>x[1])};
  }

  async locate(id){
    const q=await this.engineQueue();
    if(q.pending.includes(id)||q.running.includes(id))return 'running';
    const r=await fetch(this.baseUrl+'/history/'+encodeURIComponent(id),{headers:this.getRequestHeaders(),signal:AbortSignal.timeout(6000)});
    if(!r.ok)throw Error('无法核对 ComfyUI 历史');
    const entry=(await r.json())[id];
    return entry?.status?.completed?'done':entry?.status?.status_str==='error'?'error':'missing';
  }

  async interrupt(id,endpoint){
    if(!id)return false;
    const listener=this.promptListeners.get(id);
    this.promptListeners.delete(id);
    listener?.reject(Error('已取消渲染'));
    if(endpoint && endpoint!==this.baseUrl)return false;
    const send=async(route,body)=>{
      const r=await fetch(this.baseUrl+route,{method:'POST',headers:this.getRequestHeaders({'Content-Type':'application/json'}),body:JSON.stringify(body),signal:AbortSignal.timeout(4500)});
      if(!r.ok)throw Error('ComfyUI 取消失败');
    };
    await send('/queue',{delete:[id]});
    const q=await this.engineQueue();
    if(q.running.includes(id))await send('/interrupt',{prompt_id:id});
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

  async queueAndWait(promptGraph, { timeoutMs = 0, onPromptId, resumeId } = {}) {
    if (!this.connected) await this.probe();
    if (!this.connected) {
      throw new Error(
        this.mode === 'cloud'
          ? `云端 ComfyUI (${this.baseUrl}) 未连通，请检查云端实例是否开机或在左侧「云端算力」重新测试连接`
          : `本地 ComfyUI (${this.baseUrl}) 未运行，请先点击「启动 ComfyUI」或运行一键启动脚本`
      );
    }
    this.ensureWebSocket();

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
    if (onPromptId) onPromptId(promptId);

    await new Promise((resolve, reject) => {
      let consecutivePollFailures = 0;
      const poll = setInterval(async () => {
        if (!this.promptListeners.has(promptId)) {
          clearInterval(poll);
          return;
        }
        try {
          const hr = await fetch(`${this.baseUrl}/history/${promptId}`, {
            headers: this.getRequestHeaders(),
            signal: AbortSignal.timeout(this.mode === 'cloud' ? 8000 : 4000),
          });
          if (hr.ok) {
            consecutivePollFailures = 0;
            const hdata = await hr.json();
            const statusObj = hdata[promptId]?.status;
            const statusStr = statusObj?.status_str;
            if (statusStr === 'error') {
              clearInterval(poll);
              const errMsgEntry = (statusObj?.messages || []).find((m) => Array.isArray(m) && m[0] === 'execution_error');
              const detail = errMsgEntry?.[1]?.exception_message || 'ComfyUI 执行出错，请查看本地控制台日志';
              const l = this.promptListeners.get(promptId);
              if (l) {
                this.promptListeners.delete(promptId);
                l.reject(new Error(detail));
              }
              return;
            }
            if (statusObj?.completed === true) {
              clearInterval(poll);
              const l = this.promptListeners.get(promptId);
              if (l) {
                this.promptListeners.delete(promptId);
                l.resolve();
              }
            }
          }
        } catch {
          consecutivePollFailures += 1;
          // Auto-abort zombie render if ComfyUI has crashed or disconnected for ~10s
          if (consecutivePollFailures >= 4) {
            clearInterval(poll);
            this.connected = false;
            this.remoteGpu = null;
            this.closeWebSocket();
            this.broadcast?.({ type: 'comfy_status', status: this.getEndpointState() });
            const l = this.promptListeners.get(promptId);
            if (l) {
              this.promptListeners.delete(promptId);
              l.reject(
                new Error(
                  this.mode === 'cloud'
                    ? '云端 ComfyUI 连接已断开（实例可能已关机或异常退出），任务已自动中止'
                    : '本地 ComfyUI 连接已断开（服务可能已关闭或崩退），任务已自动中止'
                )
              );
            }
          }
        }
      }, 2500);

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              clearInterval(poll);
              this.promptListeners.delete(promptId);
              this.interrupt(promptId).catch(() => {});
              reject(new Error(`ComfyUI 渲染超过设定的 ${Math.round(timeoutMs / 60000)} 分钟上限，已中止任务`));
            }, timeoutMs)
          : null;

      this.promptListeners.set(promptId, {
        resolve: () => { if (timer) clearTimeout(timer); clearInterval(poll); resolve(); },
        reject: (err) => { if (timer) clearTimeout(timer); clearInterval(poll); reject(err); },
      });
    });

    // Fetch history & download generated media locally (prioritize Save* output nodes, skip LoadVideo/LoadImage input previews)
    let histJson;
    try {
      const histRes = await fetch(`${this.baseUrl}/history/${promptId}`, {
        headers: this.getRequestHeaders(),
        signal: AbortSignal.timeout(this.mode === 'cloud' ? 25000 : 15000),
      });
      histJson = await histRes.json();
    } catch (err) {
      throw new Error(`无法读取 ComfyUI 渲染产物 (${err.message || err})，请检查 ComfyUI 服务是否正常运行`);
    }
    const record = histJson[promptId];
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
            nodeId,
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
    for (const { nodeId, item, itemType, isSaveNode, priority } of candidates) {
      const qs = new URLSearchParams({
        filename: item.filename,
        subfolder: item.subfolder || '',
        type: itemType,
      });
      const fileRes = await fetch(`${this.baseUrl}/view?${qs.toString()}`, {
        headers: this.getRequestHeaders(),
        signal: AbortSignal.timeout(this.mode === 'cloud' ? 90000 : 30000),
      });
      if (fileRes.ok) {
        const arr = Buffer.from(await fileRes.arrayBuffer());
        const ext = path.extname(item.filename) || '.mp4';
        const localName = `comfy_${uuidv4().slice(0, 8)}${ext}`;
        const dest = path.join(this.mediaDir, localName);
        fs.writeFileSync(dest, arr);
        const mediaType = /\.(mp4|webm|mov|mkv)$/i.test(ext) ? 'video' : /\.(wav|mp3|flac|ogg)$/i.test(ext) ? 'audio' : 'image';
        const dims = mediaType === 'image' ? readImageDimensionsFromBuffer(arr) : null;
        downloaded.push({
          localName,
          url: `/media/${localName}`,
          fullPath: dest,
          nodeId, itemType, originalFilename: item.filename,
          mediaType,
          width: dims?.width || 0,
          height: dims?.height || 0,
          _tier: (isSaveNode ? 100 : 0) + (itemType === 'output' ? 50 : 0),
          _priority: priority,
        });
      }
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
    const timeoutMs = this.mode === 'cloud' ? 6000 : 3000;
    for (const t of nodeTypes) {
      if (t === 'MarkdownNote') continue;
      if(!checks.has(t)){
        const r=await fetch(this.baseUrl+'/object_info/'+encodeURIComponent(t),{headers,signal:AbortSignal.timeout(timeoutMs)})
        if(!r.ok&&r.status!==404)throw Error('节点查询失败 '+r.status)
        checks.set(t,r.ok&&Boolean((await r.json())[t]))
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

    const comfyDir = STUDIO_CONFIG.comfyDir;
    const pyExe = STUDIO_CONFIG.pythonExe;
    if (!comfyDir || !fs.existsSync(path.join(comfyDir, 'main.py'))) {
      throw new Error('未配置本地 ComfyUI 目录：请在根目录 .env 中设置 COMFYUI_DIR，或先手动启动你的 ComfyUI（支持自动连接 8188/8189/8000 端口）');
    }
    const target = new URL(normalizeComfyUrl(STUDIO_CONFIG.comfyUrl || 'http://127.0.0.1:8189'));
    if (!['localhost','127.0.0.1'].includes(target.hostname) || target.protocol !== 'http:' || !target.port) throw Error('请手动启动所配置的 ComfyUI 服务。');
    if (this.activeChild?.pid && this.activeChild.exitCode === null) return {started:true,pending:true,baseUrl:target.origin};
    const chosen = { dir: comfyDir, py: pyExe };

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
    if (STUDIO_CONFIG.comfyExtraArgs) {
      const extraTokens = Array.from(STUDIO_CONFIG.comfyExtraArgs.matchAll(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g), m => m[0].replace(/["']/g,''));
      args.push(...extraTokens);
    }

    const outFd = fs.openSync(path.join(logDir, 'comfyui_out.log'), 'a');
    const errFd = fs.openSync(path.join(logDir, 'comfyui_err.log'), 'a');
    this.activeChild = spawn(chosen.py, args, {
      cwd: chosen.dir,
      detached: true,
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
