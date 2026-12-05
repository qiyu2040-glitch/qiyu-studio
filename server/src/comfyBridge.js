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

export class ComfyBridge {
  constructor({ projectRoot, mediaDir, broadcast }) {
    this.projectRoot = projectRoot;
    this.mediaDir = mediaDir;
    this.broadcast = broadcast;
    this.baseUrl = process.env.COMFYUI_URL || 'http://127.0.0.1:8189';
    this.clientId = `libtv-h3-${uuidv4().slice(0, 8)}`;
    this.connected = false;
    this.systemStats = null;
    this.availableModels = {
      unets: [],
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
      supportsLatentUpscale: true,
      supportsImageH3: true,
      supportsSeedVR2: false,
      supportsKandinskyImageSR: false,
      supportsKandinskyVideoSR: false,
      supportsBlockSparse: false,
      supportsKitchenAttn: false,
      supportsRelayVSR: false,
      supportedNodes: {},
    };
    this.ws = null;
    this.activeChild = null;
    this.promptListeners = new Map();
    this.onStageUpdate = null; // optional hook set by QueueManager
  }

  async probe(preferredUrl) {
    const urls = preferredUrl ? [preferredUrl, ...CANDIDATE_URLS.filter((u) => u !== preferredUrl)] : CANDIDATE_URLS;
    for (const url of urls) {
      try {
        const res = await fetch(`${url}/system_stats`, { signal: AbortSignal.timeout(2500) });
        if (res.ok) {
          const stats = await res.json();
          this.baseUrl = url;
          this.connected = true;
          this.systemStats = stats;
          await this.refreshObjectInfo();
          this.ensureWebSocket();
          return { connected: true, baseUrl: this.baseUrl, stats, availableModels: this.availableModels };
        }
      } catch {
        // try next port
      }
    }
    this.connected = false;
    return { connected: false, baseUrl: this.baseUrl, stats: null, availableModels: this.availableModels };
  }

  async refreshObjectInfo() {
    if (!this.connected) return;
    try {
      const queries = ['UNETLoader', 'CLIPLoader', 'VAELoader', 'LoraLoaderModelOnly', 'LatentUpscaleModelLoader', 'ModelPatchLoader', ...REQUIRED_NODES];
      const supportedNodes = {};
      for (const cls of queries) {
        try {
          const r = await fetch(`${this.baseUrl}/object_info/${encodeURIComponent(cls)}`, { signal: AbortSignal.timeout(3000) });
          if (r.ok) {
            const data = await r.json();
            const spec = data[cls];
            supportedNodes[cls] = Boolean(spec);
            if (cls === 'UNETLoader') {
              this.availableModels.unets = extractComboOptions(spec?.input?.required?.unet_name);
            } else if (cls === 'CLIPLoader') {
              this.availableModels.clips = extractComboOptions(spec?.input?.required?.clip_name);
            } else if (cls === 'VAELoader') {
              this.availableModels.vaes = extractComboOptions(spec?.input?.required?.vae_name);
            } else if (cls === 'LoraLoaderModelOnly') {
              this.availableModels.loras = extractComboOptions(spec?.input?.required?.lora_name);
            } else if (cls === 'LatentUpscaleModelLoader') {
              this.availableModels.latentUpscalers = extractComboOptions(spec?.input?.required?.model_name);
            } else if (cls === 'ModelPatchLoader') {
              this.availableModels.modelPatches = extractComboOptions(spec?.input?.required?.name);
            } else if (cls === 'KandinskyImageSRLoader') {
              this.availableModels.kandinskyImageModels = extractComboOptions(spec?.input?.required?.model);
            } else if (cls === 'KandinskyVideoSRLoader') {
              this.availableModels.kandinskyVideoDits = extractComboOptions(spec?.input?.required?.dit);
              this.availableModels.kandinskyKvaes = extractComboOptions(spec?.input?.required?.kvae);
              this.availableModels.kandinskyUpscalersX2 = extractComboOptions(spec?.input?.required?.upscaler_x2);
              this.availableModels.kandinskyUpscalersX4 = extractComboOptions(spec?.input?.required?.upscaler_x4);
            }
          } else {
            supportedNodes[cls] = false;
          }
        } catch {
          supportedNodes[cls] = false;
        }
      }
      this.availableModels.supportedNodes = supportedNodes;
      this.availableModels.supportsLatentUpscale = Boolean(supportedNodes.MiniMaxH3LatentUpscaleWithModel);
      this.availableModels.supportsImageH3 = Boolean(supportedNodes.MiniMaxH3ImageConditioning);
      this.availableModels.supportsSeedVR2 = Boolean(supportedNodes.SeedVR2Preprocess && supportedNodes.SeedVR2Conditioning);
      this.availableModels.supportsKandinskyImageSR = Boolean(supportedNodes.KandinskyImageSRLoader && supportedNodes.KandinskyImageSRUpscale);
      this.availableModels.supportsKandinskyVideoSR = Boolean(supportedNodes.KandinskyVideoSRLoader && supportedNodes.KandinskyVideoSRUpscale);
      this.availableModels.supportsBlockSparse = Boolean(supportedNodes.BlockSparseAttention);
      this.availableModels.supportsKitchenAttn = Boolean(supportedNodes.ModelAttentionBackend);
      this.availableModels.supportsRelayVSR = Boolean(supportedNodes.RelayVSRConditioning && supportedNodes.VSRDecode);
    } catch {
      // ignore
    }
  }

  ensureWebSocket() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const wsUrl = this.baseUrl.replace(/^http/, 'ws') + `/ws?clientId=${this.clientId}`;
    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.on('message', (raw) => {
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

  async interrupt() {
    let ok = false;
    if (this.connected) {
      try {
        const r = await fetch(`${this.baseUrl}/interrupt`, { method: 'POST', signal: AbortSignal.timeout(4000) });
        ok = r.ok;
      } catch {
        // ignore
      }
      try {
        await fetch(`${this.baseUrl}/queue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clear: true }),
          signal: AbortSignal.timeout(3000),
        });
      } catch {
        // ignore
      }
    }
    // Immediately release any awaiting listeners so the studio stops right away
    for (const [pid, listener] of this.promptListeners.entries()) {
      this.promptListeners.delete(pid);
      listener.reject(new Error('已手动停止渲染'));
    }
    return ok;
  }

  async freeVram({ unloadModels = false, freeMemory = true } = {}) {
    if (!this.connected) return false;
    try {
      const r = await fetch(`${this.baseUrl}/free`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unload_models: unloadModels, free_memory: freeMemory }),
        signal: AbortSignal.timeout(5000),
      });
      return r.ok;
    } catch {
      return false;
    }
  }

  async uploadFileToComfy(localPath) {
    if (!this.connected) throw new Error('ComfyUI 未连接');
    const buf = fs.readFileSync(localPath);
    const ext = path.extname(localPath) || '.png';
    const filename = `libtv_${uuidv4().slice(0, 8)}${ext}`;
    const form = new FormData();
    form.append('image', new Blob([buf]), filename);
    form.append('overwrite', 'true');
    const res = await fetch(`${this.baseUrl}/upload/image`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`上传素材至 ComfyUI 失败: HTTP ${res.status}`);
    const data = await res.json();
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
  }

  async queueAndWait(promptGraph, { timeoutMs = 20 * 60 * 1000, onPromptId } = {}) {
    if (!this.connected) await this.probe();
    if (!this.connected) {
      throw new Error(`本地 ComfyUI (${this.baseUrl}) 未运行，请先点击「启动 ComfyUI」或运行一键启动脚本`);
    }
    this.ensureWebSocket();

    const res = await fetch(`${this.baseUrl}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: promptGraph, client_id: this.clientId }),
      signal: AbortSignal.timeout(20000),
    });
    const payload = await res.json();
    if (!res.ok || payload.error || (payload.node_errors && Object.keys(payload.node_errors).length > 0)) {
      throw new Error(`ComfyUI 工作流校验失败: ${JSON.stringify(payload.error || payload.node_errors)}`);
    }
    const promptId = payload.prompt_id;
    if (onPromptId) onPromptId(promptId);

    await new Promise((resolve, reject) => {
      const poll = setInterval(async () => {
        if (!this.promptListeners.has(promptId)) {
          clearInterval(poll);
          return;
        }
        try {
          const hr = await fetch(`${this.baseUrl}/history/${promptId}`, { signal: AbortSignal.timeout(4000) });
          if (hr.ok) {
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
          // ignore
        }
      }, 2500);

      const timer = setTimeout(() => {
        clearInterval(poll);
        this.promptListeners.delete(promptId);
        // Immediately interrupt ComfyUI so timed-out jobs never linger as GPU zombies!
        this.interrupt().catch(() => {});
        reject(new Error('ComfyUI 渲染超时（已自动中止后台任务释放显存；16GB 显存 10–15s 建议用 480P/544P 或缩短至 5s）'));
      }, timeoutMs);

      this.promptListeners.set(promptId, {
        resolve: () => { clearTimeout(timer); clearInterval(poll); resolve(); },
        reject: (err) => { clearTimeout(timer); clearInterval(poll); reject(err); },
      });
    });

    // Fetch history & download generated media locally (prioritize Save* output nodes, skip LoadVideo/LoadImage input previews)
    let histJson;
    try {
      const histRes = await fetch(`${this.baseUrl}/history/${promptId}`, { signal: AbortSignal.timeout(15000) });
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
    for (const { item, itemType } of candidates) {
      const qs = new URLSearchParams({
        filename: item.filename,
        subfolder: item.subfolder || '',
        type: itemType,
      });
      const fileRes = await fetch(`${this.baseUrl}/view?${qs.toString()}`);
      if (fileRes.ok) {
        const arr = Buffer.from(await fileRes.arrayBuffer());
        const ext = path.extname(item.filename) || '.mp4';
        const localName = `comfy_${uuidv4().slice(0, 8)}${ext}`;
        const dest = path.join(this.mediaDir, localName);
        fs.writeFileSync(dest, arr);
        downloaded.push({
          localName,
          url: `/media/${localName}`,
          fullPath: dest,
          originalFilename: item.filename,
          mediaType: /\.(mp4|webm|mov|mkv)$/i.test(ext) ? 'video' : /\.(wav|mp3|flac|ogg)$/i.test(ext) ? 'audio' : 'image',
        });
      }
    }

    return { promptId, files: downloaded };
  }

  async validateWorkflowFile(workflowJson) {
    if (!this.connected) await this.probe();
    const nodes = workflowJson.nodes || [];
    const nodeTypes = [...new Set(nodes.map((n) => n.type))];
    const report = {
      connected: this.connected,
      comfyUrl: this.baseUrl,
      nodeCount: nodes.length,
      linkCount: (workflowJson.links || []).length,
      missingNodes: [],
      checkedNodes: [],
    };
    if (!this.connected) return report;
    for (const t of nodeTypes) {
      if (t === 'MarkdownNote') continue;
      const r = await fetch(`${this.baseUrl}/object_info/${encodeURIComponent(t)}`, { signal: AbortSignal.timeout(3000) });
      const ok = r.ok && Boolean((await r.json())[t]);
      report.checkedNodes.push({ type: t, available: ok });
      if (!ok) report.missingNodes.push(t);
    }
    return report;
  }

  async startLocalComfy() {
    const existing = await this.probe();
    if (existing.connected) return { started: false, alreadyRunning: true, baseUrl: this.baseUrl };

    const comfyDir = STUDIO_CONFIG.comfyDir;
    const pyExe = STUDIO_CONFIG.pythonExe;
    if (!comfyDir || !fs.existsSync(path.join(comfyDir, 'main.py'))) {
      throw new Error('未配置本地 ComfyUI 目录：请在根目录 .env 中设置 COMFYUI_DIR，或先手动启动你的 ComfyUI（支持自动连接 8188/8189/8000 端口）');
    }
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
      '--port', '8189',
      '--vram-headroom', '2.5',
      '--disable-nvml-pressure',
      '--reserve-vram', '1.5',
      '--async-offload', '2',
      '--preview-method', 'none',
      '--output-directory', outDir,
      '--input-directory', inDir,
    ];
    if (fs.existsSync(extraPathsCfg)) {
      args.push('--extra-model-paths-config', extraPathsCfg);
    }

    const outFd = fs.openSync(path.join(logDir, 'comfyui_out.log'), 'a');
    const errFd = fs.openSync(path.join(logDir, 'comfyui_err.log'), 'a');
    this.activeChild = spawn(chosen.py, args, {
      cwd: chosen.dir,
      detached: true,
      stdio: ['ignore', outFd, errFd],
      env: {
        ...process.env,
        ...(STUDIO_CONFIG.hfHome ? { HF_HOME: STUDIO_CONFIG.hfHome } : {}),
        ...(STUDIO_CONFIG.torchHome ? { TORCH_HOME: STUDIO_CONFIG.torchHome } : {}),
      },
    });
    this.activeChild.unref();
    try { fs.closeSync(outFd); } catch {}
    try { fs.closeSync(errFd); } catch {}

    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const check = await this.probe('http://127.0.0.1:8189');
      if (check.connected) {
        return { started: true, alreadyRunning: false, baseUrl: this.baseUrl, comfyDir: chosen.dir };
      }
    }
    return { started: true, pending: true, baseUrl: 'http://127.0.0.1:8189' };
  }
}
