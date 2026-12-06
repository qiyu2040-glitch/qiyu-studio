import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { WebSocketServer } from 'ws';
import { v4 as uuidv4 } from 'uuid';

import { STUDIO_CONFIG, PROJECT_ROOT } from './config.js';
import { getHardwareTelemetry, scanDuplicateModels, removeVerifiedDuplicates } from './hardware.js';
import { ComfyBridge } from './comfyBridge.js';
import { AssetStore } from './assetStore.js';
import { CustomWorkflowStore, analyzeComfyApiWorkflow, convertUiWorkflowToApi, isUiWorkflowGraph } from './customWorkflowStore.js';
import { inspectWorkflowDeps, installComfyPlugins, downloadModelFile } from './workflowDepsService.js';
import { SkillManager } from './skillManager.js';
import { QueueManager } from './queueManager.js';
import { localVlm } from './localVlmService.js';
import { buildVideoApiPrompt, buildImageApiPrompt, estimateVramGB, alignMiniMaxFrames, resolveDimensions } from './workflowBuilder.js';
import {
  extractAudio32kHz,
  extractLastFrame,
  trimAudioFile,
  trimVideoClip,
  cropVideoAspect,
  extractKeyframesStrip,
  computeWaveformPeaks,
  exportTimelineVideo,
  probeMedia,
} from './ffmpegService.js';
import {
  breakdownScript,
  enhancePrompt,
  translatePrompt,
  reversePromptFromImage,
  runCreationAgent,
  callConfiguredLLM,
  testLlmConnection,
} from './scriptEngine.js';
import { synthesizeVoiceover, synthesizeBatchVoiceover, TTS_VOICES } from './ttsService.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_EXE = STUDIO_CONFIG.pythonExe;

const DATA_DIR = path.join(PROJECT_ROOT, 'server', 'data');
const SKILLS_DIR = path.join(PROJECT_ROOT, 'skills');
const WORKFLOWS_DIR = path.join(PROJECT_ROOT, 'workflows');
const WEB_DIST_DIR = path.join(PROJECT_ROOT, 'web', 'dist');

const PORT = STUDIO_CONFIG.port;

process.on('unhandledRejection', (err) => {
  console.error('[Studio Server] Unhandled promise rejection (caught safely):', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('[Studio Server] Uncaught exception (caught safely):', err?.message || err);
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

const assetStore = new AssetStore(DATA_DIR);
const customWorkflowStore = new CustomWorkflowStore(DATA_DIR);
const skillManager = new SkillManager(SKILLS_DIR);
const comfyBridge = new ComfyBridge({ projectRoot: PROJECT_ROOT, mediaDir: assetStore.mediaDir, dataDir: DATA_DIR, broadcast });
const queueManager = new QueueManager({ comfyBridge, assetStore, skillManager, customWorkflowStore, broadcast });

const skillUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const LORA_MODELS_DIR =
  STUDIO_CONFIG.modelsRoot && fs.existsSync(path.join(STUDIO_CONFIG.modelsRoot, 'loras'))
    ? path.join(STUDIO_CONFIG.modelsRoot, 'loras')
    : path.join(PROJECT_ROOT, 'data', 'loras');
fs.mkdirSync(LORA_MODELS_DIR, { recursive: true });

const loraUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, LORA_MODELS_DIR),
    filename: (_req, file, cb) => {
      const rawName = Buffer.from(file.originalname || 'custom_lora.safetensors', 'latin1').toString('utf8');
      const safe = path.basename(rawName).replace(/[<>:"/\\|?*]/g, '_');
      cb(null, safe.toLowerCase().endsWith('.safetensors') ? safe : `${safe}.safetensors`);
    },
  }),
  limits: { fileSize: 6 * 1024 * 1024 * 1024 },
});

const MODELS_BASE_DIR =
  STUDIO_CONFIG.modelsRoot && fs.existsSync(STUDIO_CONFIG.modelsRoot)
    ? STUDIO_CONFIG.modelsRoot
    : STUDIO_CONFIG.comfyDir
      ? path.join(STUDIO_CONFIG.comfyDir, 'models')
      : path.join(PROJECT_ROOT, 'data', 'models');

const workflowModelUpload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const safeSub = String(req.query.targetDir || 'diffusion_models').replace(/[^a-zA-Z0-9_-]/g, '') || 'diffusion_models';
      const destDir = path.join(MODELS_BASE_DIR, safeSub);
      fs.mkdirSync(destDir, { recursive: true });
      cb(null, destDir);
    },
    filename: (req, file, cb) => {
      const requested = req.query.filename ? String(req.query.filename) : '';
      const fallback = Buffer.from(file.originalname || 'model.safetensors', 'latin1').toString('utf8');
      const safe = path.basename(requested || fallback).replace(/[<>:"/\\|?*]/g, '_');
      cb(null, safe);
    },
  }),
  limits: { fileSize: 32 * 1024 * 1024 * 1024 },
});

// Static serving for media & exports
app.use('/media', express.static(assetStore.mediaDir));
app.use('/exports', express.static(assetStore.exportsDir));

// Multer storage for uploads
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, assetStore.mediaDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.bin';
      cb(null, `upload_${uuidv4().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 },
});

// ---- Hardware & ComfyUI Status ----
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'LibTV H3 Studio Server', timestamp: new Date().toISOString() });
});

app.get('/api/hardware', async (_req, res) => {
  try {
    const hw = await getHardwareTelemetry();
    res.json({ ...hw, localVlm: localVlm.getStatus() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/vlm/status', (_req, res) => {
  res.json(localVlm.getStatus());
});

app.post('/api/vlm/unload', async (_req, res) => {
  res.json(await localVlm.unload());
});

app.get('/api/models/duplicates', (_req, res) => {
  try {
    res.json(scanDuplicateModels());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/models/duplicates/clean', (req, res) => {
  try {
    const files = Array.isArray(req.body?.files) ? req.body.files : [];
    res.json(removeVerifiedDuplicates(files));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/queue/resume', (_req, res) => {
  res.json(queueManager.resumeRecovered());
});

app.post('/api/queue/clear-finished', (_req, res) => {
  res.json(queueManager.clearFinished());
});

app.get('/api/comfy/status', async (req, res) => {
  const preferred = req.query.url ? String(req.query.url) : undefined;
  const status = await comfyBridge.probe(preferred);
  res.json(status);
});

app.get('/api/comfy/endpoints', (_req, res) => {
  res.json(comfyBridge.getEndpointState());
});

app.post('/api/comfy/endpoints/test', async (req, res) => {
  try {
    const result = await comfyBridge.testProfile(req.body || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/comfy/endpoints/profile', async (req, res) => {
  try {
    const body = req.body || {};
    const saved = comfyBridge.saveProfile(body);
    if (body.activate) {
      const state = await comfyBridge.activateProfile(saved.id);
      return res.json({ ok: true, profile: saved, state });
    }
    res.json({ ok: true, profile: saved, state: comfyBridge.getEndpointState() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/comfy/endpoints/activate', async (req, res) => {
  try {
    const id = req.body?.id ? String(req.body.id) : 'local-default';
    const state = await comfyBridge.activateProfile(id);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/comfy/endpoints/profile/:id', async (req, res) => {
  try {
    const state = await comfyBridge.deleteProfile(req.params.id);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/loras/upload', loraUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择 .safetensors LoRA 权重文件' });
    const status = await comfyBridge.probe();
    const uploadedName = req.file.filename;
    const matched = (status.availableModels?.loras || []).find(
      (l) => String(l).replace(/\\/g, '/').split('/').pop()?.toLowerCase() === uploadedName.toLowerCase()
    ) || uploadedName;
    res.json({
      ok: true,
      loraName: matched,
      filename: uploadedName,
      sizeGB: Number((req.file.size / (1024 ** 3)).toFixed(2)),
      lorasDir: LORA_MODELS_DIR,
      availableLoras: status.availableModels?.loras || [],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comfy/start', async (_req, res) => {
  try {
    const result = await comfyBridge.startLocalComfy();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comfy/free', async (req, res) => {
  const ok = await comfyBridge.freeVram({
    unloadModels: Boolean(req.body?.unloadModels),
    freeMemory: true,
  });
  res.json({ ok });
});

app.post('/api/comfy/interrupt', async (req, res) => {
  const nodeId = req.body?.nodeId ? String(req.body.nodeId) : undefined;
  const jobId = req.body?.jobId ? String(req.body.jobId) : undefined;
  const cancelAll = Boolean(req.body?.cancelAll);
  const result = await queueManager.cancel({ jobId, nodeId, cancelAll });
  res.json(result);
});

// ---- Desktop App Runtime Logs & Safe Full Shutdown ----
const LOGS_DIR = path.join(PROJECT_ROOT, 'data', 'logs');
function readLogTail(filePath, maxLines = 120) {
  try {
    if (!fs.existsSync(filePath)) return '';
    const txt = fs.readFileSync(filePath, 'utf8');
    const lines = txt.split(/\r?\n/);
    return lines.slice(-maxLines).join('\n');
  } catch {
    return '';
  }
}

app.get('/api/system/logs', (_req, res) => {
  res.json({
    logsDir: LOGS_DIR,
    comfyLog: readLogTail(path.join(LOGS_DIR, 'comfyui.log'), 120),
    studioLog: readLogTail(path.join(LOGS_DIR, 'studio.log'), 120),
  });
});

app.post('/api/system/shutdown', async (_req, res) => {
  try {
    // 1. Unload local Qwen2.5-VL-3B worker and flush local ComfyUI GPU VRAM (skip remote cloud instances!)
    await localVlm.unload().catch(() => {});
    if (comfyBridge.mode !== 'cloud') {
      await comfyBridge.freeVram({ unloadModels: true, freeMemory: true }).catch(() => {});
    }

    // 2. Gracefully stop local ComfyUI listening on 8189 (if owned locally)
    try {
      await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-WindowStyle', 'Hidden',
        '-Command',
        "$pids = (Get-NetTCPConnection -LocalPort 8189 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique); foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }",
      ], { timeout: 5000, windowsHide: true });
    } catch {
      // ignore if ComfyUI was already stopped
    }

    res.json({ ok: true, message: '已卸载本地 VLM 与 ComfyUI 显存，后台服务即将安全退出' });
    setTimeout(() => {
      try { server.close(); } catch {}
      process.exit(0);
    }, 550);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Standardized Native ComfyUI Workflows ----
app.get('/api/workflows', (_req, res) => {
  const files = fs
    .readdirSync(WORKFLOWS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((filename) => {
      const raw = JSON.parse(fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8'));
      return {
        filename,
        nodeCount: (raw.nodes || []).length,
        linkCount: (raw.links || []).length,
        groups: (raw.groups || []).map((g) => g.title),
      };
    });
  res.json({ workflows: files });
});

app.get('/api/workflows/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const full = path.join(WORKFLOWS_DIR, safeName);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'Workflow not found' });
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.json(JSON.parse(fs.readFileSync(full, 'utf8')));
});

app.post('/api/workflows/validate', async (_req, res) => {
  const files = fs.readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.json')).sort();
  const reports = [];
  for (const filename of files) {
    const wf = JSON.parse(fs.readFileSync(path.join(WORKFLOWS_DIR, filename), 'utf8'));
    const report = await comfyBridge.validateWorkflowFile(wf);
    reports.push({ filename, ...report });
  }
  res.json({ connected: comfyBridge.connected, comfyUrl: comfyBridge.baseUrl, reports });
});

// ---- User Custom ComfyUI API Workflows (Import / Smart Map / Switch / Share Pack) ----
app.get('/api/custom-workflows', (_req, res) => {
  res.json({ workflows: customWorkflowStore.list() });
});

app.post('/api/custom-workflows/analyze', async (req, res) => {
  try {
    const raw = req.body?.promptGraph ?? req.body?.json ?? req.body;
    const { promptGraph, convertedFromUi, missingNodes, embeddedModels } = await convertUiWorkflowToApi(raw, comfyBridge);
    const analysis = analyzeComfyApiWorkflow(promptGraph);
    res.json({ ok: true, convertedFromUi, missingNodes, embeddedModels: embeddedModels || [], promptGraph, analysis });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/custom-workflows', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    let convertedFromUi = false;
    let missingNodes = [];
    if (body.promptGraph && isUiWorkflowGraph(body.promptGraph)) {
      const conv = await convertUiWorkflowToApi(body.promptGraph, comfyBridge);
      body.promptGraph = conv.promptGraph;
      convertedFromUi = conv.convertedFromUi;
      missingNodes = conv.missingNodes;
      if (conv.embeddedModels?.length) body.embeddedModels = conv.embeddedModels;
    }
    const saved = customWorkflowStore.upsert(body);
    res.json({ ok: true, convertedFromUi, missingNodes, workflow: saved, workflows: customWorkflowStore.list() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/custom-workflows/:id/deps', async (req, res) => {
  try {
    const wf = customWorkflowStore.getByIdOrPreset(req.params.id);
    if (!wf) return res.status(404).json({ error: '未找到该自定义工作流' });
    const report = await inspectWorkflowDeps(wf, comfyBridge);
    res.json({ ok: true, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/install-plugins', async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，不支持直接安装到远程服务器，请在云端控制台安装插件' });
    }
    const repoUrls = Array.isArray(req.body?.repoUrls) ? req.body.repoUrls : [];
    if (!repoUrls.length) return res.status(400).json({ error: '请提供要安装的插件仓库地址' });
    const result = await installComfyPlugins(repoUrls);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/download-model', async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，请在云端环境下载模型' });
    }
    const { url, filename, targetDir } = req.body || {};
    const result = await downloadModelFile({ url, filename, targetDir });
    await comfyBridge.probe().catch(() => {});
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/custom-workflows/upload-model', workflowModelUpload.single('file'), async (req, res) => {
  try {
    if (comfyBridge.mode === 'cloud') {
      return res.status(400).json({ error: '当前处于云端算力模式，不支持上传到本地模型目录' });
    }
    if (!req.file) return res.status(400).json({ error: '请选择要归位的模型权重文件' });
    await comfyBridge.probe().catch(() => {});
    res.json({
      ok: true,
      filename: req.file.filename,
      destPath: req.file.path,
      sizeMB: Number((req.file.size / (1024 * 1024)).toFixed(1)),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/custom-workflows/:id', (req, res) => {
  const removed = customWorkflowStore.remove(req.params.id);
  res.json({ ok: removed, workflows: customWorkflowStore.list() });
});

app.get('/api/custom-workflows/export', (req, res) => {
  const id = req.query.id ? String(req.query.id) : undefined;
  const pack = customWorkflowStore.exportPack(id);
  const safeName = id ? `workflow_${id}.json` : `qiyu_custom_workflows_${Date.now()}.json`;
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.json(pack);
});

app.post('/api/custom-workflows/import-pack', (req, res) => {
  try {
    const imported = customWorkflowStore.importPack(req.body?.pack ?? req.body);
    res.json({ ok: true, count: imported.length, imported, workflows: customWorkflowStore.list() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Generation & Preview Compile ----
app.post('/api/generate/preview-graph', async (req, res) => {
  try {
    const spec = req.body || {};
    let effectiveSpec = { ...spec };
    let skillSummary = null;
    if (Array.isArray(spec.skillRefs) && spec.skillRefs.length > 0) {
      const compiledSkills = await skillManager.compileForGeneration({
        basePrompt: spec.prompt || '',
        negativePrompt: spec.negativePrompt || '',
        kind: spec.kind || 'video',
        mode: spec.mode || (spec.kind === 'image' ? 't2i' : 't2v'),
        skillRefs: spec.skillRefs,
        llmConfig: assetStore.getLlmConfig(),
        callLLM: callConfiguredLLM,
      });
      effectiveSpec = {
        ...effectiveSpec,
        prompt: compiledSkills.prompt,
        negativePrompt: compiledSkills.negativePrompt || effectiveSpec.negativePrompt,
        ...(compiledSkills.paramOverrides.loraName && !effectiveSpec.loraName
          ? {
              loraName: compiledSkills.paramOverrides.loraName,
              loraStrength: compiledSkills.paramOverrides.loraStrength ?? effectiveSpec.loraStrength ?? 1.0,
            }
          : {}),
        ...(compiledSkills.paramOverrides.cfg !== undefined ? { cfg: compiledSkills.paramOverrides.cfg } : {}),
        ...(compiledSkills.paramOverrides.steps !== undefined ? { steps: compiledSkills.paramOverrides.steps } : {}),
        ...(compiledSkills.paramOverrides.shiftVideo !== undefined ? { shiftVideo: compiledSkills.paramOverrides.shiftVideo } : {}),
        ...(compiledSkills.paramOverrides.shiftAudio !== undefined ? { shiftAudio: compiledSkills.paramOverrides.shiftAudio } : {}),
      };
      skillSummary = {
        appliedSkills: compiledSkills.appliedSkills,
        compilerMode: compiledSkills.compilerMode,
        compiledPrompt: compiledSkills.prompt,
      };
    }
    const isCustomPreset = typeof effectiveSpec.modelPreset === 'string' && effectiveSpec.modelPreset.startsWith('custom:');
    const compiled = isCustomPreset
      ? customWorkflowStore.buildPrompt(effectiveSpec.modelPreset, effectiveSpec)
      : effectiveSpec.kind === 'image'
        ? buildImageApiPrompt(effectiveSpec, comfyBridge.availableModels)
        : buildVideoApiPrompt(effectiveSpec, comfyBridge.availableModels);
    const vramGB = estimateVramGB(effectiveSpec);
    res.json({ ...compiled, estimatedVramGB: vramGB, skillSummary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/generate', (req, res) => {
  const spec = req.body || {};
  const job = queueManager.enqueue(spec);
  res.json({ job, estimatedVramGB: estimateVramGB(spec) });
});

app.post('/api/generate/batch', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const jobs = items.map((item) => queueManager.enqueue(item));
  res.json({ jobs, count: jobs.length });
});

app.post('/api/generate/chain', (req, res) => {
  const steps = Array.isArray(req.body?.steps) ? req.body.steps : [];
  if (!steps.length) return res.status(400).json({ error: '串行链路为空，请至少选中 1 个图片或视频节点' });
  const { chainId, jobs } = queueManager.enqueueChain(steps);
  res.json({ chainId, jobs, count: jobs.length });
});

app.get('/api/queue', (_req, res) => {
  res.json({ jobs: queueManager.list() });
});

app.post('/api/estimate-vram', (req, res) => {
  const { kind, aspect = '16:9', resolution = '544P', duration = 5, mode = 't2v', latentUpscale = false } = req.body || {};
  const [width, height] = resolveDimensions(aspect, resolution);
  const frames = alignMiniMaxFrames(duration);
  res.json({
    width,
    height,
    frames,
    actualDurationSec: Number((frames / 24).toFixed(2)),
    estimatedVramGB: estimateVramGB({ kind, resolutionTier: resolution, duration, mode, latentUpscale }),
  });
});

// ---- Media Upload & Director Snapshot Save ----
app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '缺少上传文件' });
    const url = `/media/${req.file.filename}`;
    const mime = req.file.mimetype || '';
    const ext = path.extname(req.file.originalname).toLowerCase();
    const type = mime.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/.test(ext)
      ? 'video'
      : mime.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a)$/.test(ext)
        ? 'audio'
        : 'image';

    let meta = null;
    let peaks = null;
    if (type === 'video' || type === 'audio') {
      try {
        meta = await probeMedia(req.file.path);
      } catch {}
    }
    if (type === 'audio') {
      peaks = await computeWaveformPeaks(req.file.path, 140);
    }

    const asset = assetStore.addAsset({
      name: req.file.originalname,
      type,
      url,
      source: 'upload',
      projectName: req.body?.projectName || undefined,
      duration: meta?.duration || 0,
      resolution: meta?.width ? `${meta.width}×${meta.height}` : undefined,
      hasAudio: meta?.hasAudio,
      peaks,
    });
    res.json({ asset, meta, peaks });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/media/data-url', (req, res) => {
  try {
    const { dataUrl, name = 'director_frame.png', source = 'director' } = req.body || {};
    const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(dataUrl || '');
    if (!m) return res.status(400).json({ error: '无效的图像 DataURL' });
    const ext = m[1] === 'jpeg' ? '.jpg' : `.${m[1]}`;
    const filename = `snap_${uuidv4().slice(0, 8)}${ext}`;
    const dest = path.join(assetStore.mediaDir, filename);
    fs.writeFileSync(dest, Buffer.from(m[2], 'base64'));
    const asset = assetStore.addAsset({
      name,
      type: 'image',
      url: `/media/${filename}`,
      source,
    });
    res.json({ asset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Audio & Video Utilities (FFmpeg) ----
app.post('/api/audio/extract', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await extractAudio32kHz(src, assetStore.mediaDir);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: req.body?.name || `原生32kHz立体声 · ${out.filename}`,
      type: 'audio',
      url,
      source: 'h3-native-audio',
      duration: out.meta.duration,
      sampleRate: out.meta.audioSampleRate || 32000,
      channels: out.meta.audioChannels || 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/audio/trim', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.audioUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源音频文件不存在' });
    const out = await trimAudioFile(src, assetStore.mediaDir, {
      startSec: Number(req.body?.startSec || 0),
      endSec: Number(req.body?.endSec || 0),
      volumeDb: Number(req.body?.volumeDb || 0),
    });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: req.body?.name || `裁剪音频 · ${out.filename}`,
      type: 'audio',
      url,
      source: 'audio-trim',
      duration: out.meta.duration,
      sampleRate: out.meta.audioSampleRate || 32000,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/last-frame', async (req, res) => {
  try {
    const src = assetStore.resolveMediaPath(req.body?.videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await extractLastFrame(src, assetStore.mediaDir);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: `尾帧锚点 · ${out.filename}`,
      type: 'image',
      url,
      source: 'last-frame',
    });
    res.json({ asset });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/trim', async (req, res) => {
  try {
    const { videoUrl, startSec = 0, endSec = 0, name } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await trimVideoClip(src, assetStore.mediaDir, { startSec, endSec });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `片段截取 (${out.meta.duration.toFixed(1)}s)`,
      type: 'video',
      url,
      source: 'ffmpeg-trim',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ asset, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/crop', async (req, res) => {
  try {
    const { videoUrl, aspect = '9:16', position = 'center', name } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const out = await cropVideoAspect(src, assetStore.mediaDir, aspect, position);
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `画面裁切 ${aspect} · ${out.meta.width}×${out.meta.height}`,
      type: 'video',
      url,
      source: 'ffmpeg-crop',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ asset, meta: out.meta });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/video/keyframes', async (req, res) => {
  try {
    const { videoUrl, count = 8 } = req.body || {};
    const src = assetStore.resolveMediaPath(videoUrl);
    if (!src || !fs.existsSync(src)) return res.status(404).json({ error: '源视频文件不存在' });
    const result = await extractKeyframesStrip(src, assetStore.mediaDir, count);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/audio/tts/voices', (_req, res) => {
  res.json({ voices: TTS_VOICES });
});

app.post('/api/audio/tts', async (req, res) => {
  try {
    const { text = '', voice = 'zh-CN-XiaoxiaoNeural', rate = '+0%', pitch = '+0Hz', fx = 'none', name } = req.body || {};
    const out = await synthesizeVoiceover({ text, voice, rate, pitch, fx, outDir: assetStore.mediaDir });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `AI配音 · ${String(text).trim().slice(0, 14)}`,
      type: 'audio',
      url,
      source: 'tts',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta, provider: out.provider });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/audio/tts/batch', async (req, res) => {
  try {
    const { lines = [], voice = 'zh-CN-YunxiNeural', rate = '+0%', pitch = '+0Hz', fx = 'cinema_warm', gapSec = 0.35, name } = req.body || {};
    const out = await synthesizeBatchVoiceover({ lines, voice, rate, pitch, fx, gapSec, outDir: assetStore.mediaDir });
    const url = `/media/${out.filename}`;
    const asset = assetStore.addAsset({
      name: name || `批量AI配音 (${out.subtitles.length}句 · ${out.meta.duration.toFixed(1)}s)`,
      type: 'audio',
      url,
      source: 'tts-batch',
      duration: out.meta.duration,
      sampleRate: 32000,
      channels: 2,
      peaks: out.peaks,
    });
    res.json({ asset, peaks: out.peaks, meta: out.meta, subtitles: out.subtitles, provider: out.provider });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Multi-track Long Video Export (with optional SRT subtitle burn-in) ----
app.post('/api/editor/export', async (req, res) => {
  try {
    const { clips = [], audioTracks = [], subtitles = [], width = 1280, height = 720, fps = 24, title = 'libtv_long_film' } = req.body || {};
    const out = await exportTimelineVideo({
      clips,
      audioTracks,
      subtitles,
      width: Number(width),
      height: Number(height),
      fps: Number(fps),
      outDir: assetStore.exportsDir,
      title,
      resolvePath: (u) => assetStore.resolveMediaPath(u),
    });
    const url = `/exports/${out.filename}`;
    const asset = assetStore.addAsset({
      name: `成片导出 · ${title} (${Math.round(out.meta.duration)}s)`,
      type: 'video',
      url,
      source: 'editor-export',
      duration: out.meta.duration,
      resolution: `${out.meta.width}×${out.meta.height}`,
      hasAudio: out.meta.hasAudio,
    });
    res.json({ url, asset, ...out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Script, Prompt & Creation Agent ----
function getActiveAgentSkills() {
  const cfg = assetStore.getLlmConfig();
  const ids = Array.isArray(cfg.activeAgentSkillIds) ? cfg.activeAgentSkillIds : [];
  if (!ids.length) return [];
  const all = skillManager.listSkills();
  return all.filter((s) => ids.includes(s.id));
}

app.post('/api/script/breakdown', async (req, res) => {
  const result = await breakdownScript({
    ...(req.body || {}),
    characters: assetStore.listCharacters(),
    llmConfig: assetStore.getLlmConfig(),
    activeSkills: getActiveAgentSkills(),
  });
  res.json(result);
});

// ---- Universal Script Document Import / Export (.xlsx, .xls, .csv, .docx, .pdf, .txt, .md) ----
const DOC_SCRIPT_PY = path.join(__dirname, '..', 'scripts', 'doc_script_io.py');
const scriptDocUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const tmpDir = path.join(DATA_DIR, 'tmp_docs');
      fs.mkdirSync(tmpDir, { recursive: true });
      cb(null, tmpDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `doc_${uuidv4().slice(0, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

app.post('/api/script/import-doc', scriptDocUpload.single('file'), async (req, res) => {
  const tmpPath = req.file?.path;
  try {
    if (!req.file || !tmpPath) return res.status(400).json({ error: '请选择 Excel / Word / PDF / 文本剧本文件' });
    const origName = Buffer.from(req.file.originalname || 'script', 'latin1').toString('utf8');
    const { stdout } = await execFileAsync(PYTHON_EXE, [DOC_SCRIPT_PY, 'import', tmpPath, origName], {
      timeout: 60000,
      maxBuffer: 20 * 1024 * 1024,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim());
    if (!parsed.ok) return res.status(400).json({ error: parsed.error || '文档解析失败' });
    res.json(parsed);
  } catch (err) {
    let msg = err.message;
    try {
      const p = JSON.parse(String(err.stdout || '').trim());
      if (p?.error) msg = p.error;
    } catch {}
    res.status(400).json({ error: msg || '文档解析失败' });
  } finally {
    if (tmpPath) {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
  }
});

app.post('/api/script/export-doc', async (req, res) => {
  const tmpDir = path.join(DATA_DIR, 'tmp_docs');
  fs.mkdirSync(tmpDir, { recursive: true });
  const token = uuidv4().slice(0, 8);
  const fmt = String(req.body?.format || 'xlsx').toLowerCase();
  if (!['xlsx', 'docx', 'pdf'].includes(fmt)) {
    return res.status(400).json({ error: '仅支持导出 xlsx / docx / pdf 格式' });
  }
  const payloadPath = path.join(tmpDir, `exp_${token}.json`);
  const outPath = path.join(tmpDir, `exp_${token}.${fmt}`);
  try {
    const title = String(req.body?.title || 'Qiyu_Studio_分镜脚本').trim() || 'Qiyu_Studio_分镜脚本';
    fs.writeFileSync(
      payloadPath,
      JSON.stringify({
        title,
        story: String(req.body?.story || ''),
        shots: Array.isArray(req.body?.shots) ? req.body.shots : [],
      }),
      'utf8'
    );
    await execFileAsync(PYTHON_EXE, [DOC_SCRIPT_PY, 'export', fmt, payloadPath, outPath], {
      timeout: 60000,
      windowsHide: true,
    });
    const buf = fs.readFileSync(outPath);
    const mimeMap = {
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pdf: 'application/pdf',
    };
    const safeTitle = title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 48);
    const filename = `${safeTitle}.${fmt}`;
    res.setHeader('Content-Type', mimeMap[fmt]);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err.message || '导出分镜文档失败' });
  } finally {
    try { fs.unlinkSync(payloadPath); } catch {}
    try { fs.unlinkSync(outPath); } catch {}
  }
});

app.post('/api/prompt/enhance', async (req, res) => {
  res.json(
    await enhancePrompt({
      ...(req.body || {}),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    })
  );
});

app.post('/api/prompt/translate', async (req, res) => {
  res.json(await translatePrompt({ ...(req.body || {}), llmConfig: assetStore.getLlmConfig() }));
});

app.post('/api/prompt/reverse-image', async (req, res) => {
  try {
    const { imageUrl, targetKind = 'video' } = req.body || {};
    const imgPath = assetStore.resolveMediaPath(imageUrl);
    if (!imgPath || !fs.existsSync(imgPath)) {
      return res.status(404).json({ error: '未找到参考图片文件，请先连接一张已生成或已上传的图片节点' });
    }
    const result = await reversePromptFromImage({
      imagePath: imgPath,
      llmConfig: assetStore.getLlmConfig(),
      targetKind,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Full Project Backup Export & Import (Lightweight JSON + Full Portable Media ZIP) ----
app.get('/api/backup/export', (_req, res) => {
  const bundle = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    project: assetStore.getProject(),
    characters: assetStore.listCharacters(),
    workflowSkills: assetStore.listSkills(),
    promptSkills: skillManager.listSkills().map((s) => ({ filename: s.filename, name: s.name, content: s.raw })),
  };
  res.setHeader('Content-Disposition', `attachment; filename="libtv_h3_backup_${Date.now()}.json"`);
  res.json(bundle);
});

const zipUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, assetStore.exportsDir),
    filename: (_req, _file, cb) => cb(null, `_import_${uuidv4().slice(0, 8)}.zip`),
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
});

app.get('/api/backup/export-zip', async (_req, res) => {
  const tmpId = uuidv4().slice(0, 8);
  const zipPath = path.join(assetStore.exportsDir, `_archive_${tmpId}.zip`);
  const manifestPath = path.join(assetStore.exportsDir, `_manifest_${tmpId}.json`);
  try {
    const project = assetStore.getProject();
    const assets = assetStore.listAssets('all');
    const bundle = {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      project,
      assets,
      characters: assetStore.listCharacters(),
      workflowSkills: assetStore.listSkills(),
      promptSkills: skillManager.listSkills().map((s) => ({ filename: s.filename, name: s.name, content: s.raw })),
    };

    // Collect all referenced media & export files from project + assets
    const urls = new Set();
    const scanObj = (obj) => {
      if (!obj) return;
      if (typeof obj === 'string') {
        if (obj.startsWith('/media/') || obj.startsWith('/exports/')) urls.add(obj);
      } else if (Array.isArray(obj)) {
        obj.forEach(scanObj);
      } else if (typeof obj === 'object') {
        Object.values(obj).forEach(scanObj);
      }
    };
    scanObj(project);
    scanObj(bundle.characters);
    assets.slice(0, 80).forEach((a) => {
      if (a.url) urls.add(a.url);
      if (a.lastFrameUrl) urls.add(a.lastFrameUrl);
    });

    const filesToPack = [];
    for (const u of urls) {
      const abs = assetStore.resolveMediaPath(u);
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const arcName = u.replace(/^\/+/, '');
        filesToPack.push({ abs, arcName });
      }
    }

    fs.writeFileSync(manifestPath, JSON.stringify({ bundle, filesToPack }, null, 2), 'utf8');
    const pyZip = `
import json, sys, zipfile
with open(sys.argv[1], 'r', encoding='utf-8') as f:
    cfg = json.load(f)
with zipfile.ZipFile(sys.argv[2], 'w', compression=zipfile.ZIP_STORED) as zf:
    zf.writestr('backup.json', json.dumps(cfg['bundle'], ensure_ascii=False, indent=2))
    seen = set()
    for item in cfg['filesToPack']:
        arc = item['arcName']
        if arc in seen: continue
        seen.add(arc)
        try:
            zf.write(item['abs'], arc)
        except Exception:
            pass
`;
    await execFileAsync(PYTHON_EXE, ['-c', pyZip, manifestPath, zipPath], { timeout: 120000 });
    fs.rmSync(manifestPath, { force: true });

    res.download(zipPath, `libtv_h3_full_archive_${Date.now()}.zip`, () => {
      fs.rmSync(zipPath, { force: true });
    });
  } catch (err) {
    fs.rmSync(manifestPath, { force: true });
    fs.rmSync(zipPath, { force: true });
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/backup/import-zip', zipUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '请选择 .zip 完整工程归档包' });
  const zipPath = req.file.path;
  try {
    const pyUnzip = `
import json, os, sys, zipfile
zip_path, media_dir, exports_dir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(media_dir, exist_ok=True)
os.makedirs(exports_dir, exist_ok=True)
restored_media = 0
backup_data = None
with zipfile.ZipFile(zip_path, 'r') as zf:
    if 'backup.json' in zf.namelist():
        backup_data = json.loads(zf.read('backup.json').decode('utf-8'))
    for info in zf.infolist():
        if info.is_dir(): continue
        name = info.filename.replace('\\\\', '/')
        if '..' in name: continue
        if name.startswith('media/'):
            out = os.path.join(media_dir, os.path.basename(name))
            with zf.open(info) as src, open(out, 'wb') as dst:
                dst.write(src.read())
            restored_media += 1
        elif name.startswith('exports/'):
            out = os.path.join(exports_dir, os.path.basename(name))
            with zf.open(info) as src, open(out, 'wb') as dst:
                dst.write(src.read())
            restored_media += 1
print(json.dumps({'restoredMedia': restored_media, 'backup': backup_data}, ensure_ascii=False))
`;
    const { stdout } = await execFileAsync(PYTHON_EXE, ['-c', pyUnzip, zipPath, assetStore.mediaDir, assetStore.exportsDir], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 120000,
    });
    const parsed = JSON.parse(stdout.trim());
    const bundle = parsed.backup || {};
    if (bundle.project) assetStore.saveProject(bundle.project);
    if (Array.isArray(bundle.characters)) {
      for (const c of bundle.characters) assetStore.upsertCharacter(c);
    }
    if (Array.isArray(bundle.workflowSkills)) {
      for (const sk of bundle.workflowSkills) assetStore.upsertSkill(sk);
    }
    if (Array.isArray(bundle.promptSkills)) {
      for (const ps of bundle.promptSkills) {
        if (ps.content) skillManager.saveSkillFile({ filename: ps.filename, name: ps.name, content: ps.content });
      }
    }
    if (Array.isArray(bundle.assets)) {
      const existingUrls = new Set(assetStore.listAssets('all').map((a) => a.url));
      for (const a of bundle.assets) {
        if (a.url && !existingUrls.has(a.url)) assetStore.addAsset(a);
      }
    }
    res.json({ ok: true, restoredMedia: parsed.restoredMedia || 0, project: assetStore.getProject() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    fs.rmSync(zipPath, { force: true });
  }
});

app.post('/api/backup/import', (req, res) => {
  try {
    const bundle = req.body || {};
    if (bundle.project) assetStore.saveProject(bundle.project);
    if (Array.isArray(bundle.characters)) {
      for (const c of bundle.characters) assetStore.upsertCharacter(c);
    }
    if (Array.isArray(bundle.workflowSkills)) {
      for (const sk of bundle.workflowSkills) assetStore.upsertSkill(sk);
    }
    if (Array.isArray(bundle.promptSkills)) {
      for (const ps of bundle.promptSkills) {
        if (ps.content) skillManager.saveSkillFile({ filename: ps.filename, name: ps.name, content: ps.content });
      }
    }
    res.json({ ok: true, project: assetStore.getProject() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/agent/chat', async (req, res) => {
  res.json(
    await runCreationAgent({
      ...(req.body || {}),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    })
  );
});

// ---- Hot-Reload External Prompt/Generation Skills (`skills/*.md|txt|json`) & Custom LLM API ----
app.get('/api/prompt-skills', (_req, res) => {
  res.json({ skillsDir: SKILLS_DIR, skills: skillManager.listSkills() });
});

app.post('/api/prompt-skills', (req, res) => {
  try {
    const { filename, name, content } = req.body || {};
    if (!content && !name) return res.status(400).json({ error: '请提供 Skill 内容或名称' });
    const saved = skillManager.saveSkillFile({ filename, name, content: content || `# ${name}\n` });
    res.json({ skill: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/prompt-skills/upload', skillUpload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请选择 .md / .txt / .json 格式的 Skill 文件' });
    const rawName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const safeName = /[\u4e00-\u9fa5]/.test(req.file.originalname) ? req.file.originalname : rawName;
    const text = req.file.buffer.toString('utf8');
    const saved = skillManager.saveSkillFile({ filename: safeName, content: text });
    res.json({ skill: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/prompt-skills/:id', (req, res) => {
  const ok = skillManager.deleteSkillFile(req.params.id);
  res.json({ ok });
});

app.get('/api/llm/config', (_req, res) => {
  res.json({ config: assetStore.getLlmConfig() });
});

app.post('/api/llm/config', (req, res) => {
  const config = assetStore.saveLlmConfig(req.body || {});
  res.json({ config });
});

app.post('/api/llm/test', async (req, res) => {
  const cfg = req.body && Object.keys(req.body).length > 0 ? req.body : assetStore.getLlmConfig();
  res.json(await testLlmConnection(cfg));
});

// ---- Persistent Assets, Characters, Skills & Canvas Project ----
app.get('/api/assets', (req, res) => {
  res.json({ assets: assetStore.listAssets(req.query.type) });
});

app.post('/api/assets/:id/save', (req, res) => {
  const updated = assetStore.toggleAssetSaved(req.params.id, req.body?.saved);
  if (!updated) return res.status(404).json({ error: '资产不存在' });
  res.json({ asset: updated });
});

app.delete('/api/assets/:id', (req, res) => {
  const removed = assetStore.deleteAsset(req.params.id);
  if (!removed) return res.status(404).json({ error: '资产不存在' });
  res.json({ ok: true, removed });
});

app.post('/api/assets/bookmark', (req, res) => {
  const { name, type = 'video', url, resolution, duration, prompt } = req.body || {};
  if (!url) return res.status(400).json({ error: '缺少素材链接' });
  const existing = assetStore.listAssets('all').find((a) => a.url === url);
  if (existing) {
    const updated = assetStore.toggleAssetSaved(existing.id, true);
    return res.json({ asset: updated });
  }
  const created = assetStore.addAsset({ name: name || '画布收藏素材', type, url, resolution, duration, prompt, source: 'canvas-save', saved: true });
  res.json({ asset: created });
});

app.get('/api/skills', (_req, res) => {
  res.json({ skills: assetStore.listSkills() });
});

app.post('/api/skills', (req, res) => {
  const skill = assetStore.upsertSkill(req.body || {});
  res.json({ skill });
});

app.delete('/api/skills/:id', (req, res) => {
  assetStore.deleteSkill(req.params.id);
  res.json({ ok: true });
});

app.get('/api/characters', (_req, res) => {
  res.json({ characters: assetStore.listCharacters() });
});

app.post('/api/characters', (req, res) => {
  res.json({ character: assetStore.upsertCharacter(req.body || {}) });
});

app.delete('/api/characters/:id', (req, res) => {
  assetStore.deleteCharacter(req.params.id);
  res.json({ ok: true });
});

app.get('/api/project', (_req, res) => {
  res.json({ project: assetStore.getProject() });
});

app.post('/api/project', (req, res) => {
  res.json({ project: assetStore.saveProject(req.body || {}) });
});

// Serve built frontend in production
if (fs.existsSync(WEB_DIST_DIR)) {
  app.use(express.static(WEB_DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/media') || req.path.startsWith('/exports')) return next();
    res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
  });
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', connected: comfyBridge.connected, comfyUrl: comfyBridge.baseUrl, jobs: queueManager.list() }));
});

server.listen(PORT, '127.0.0.1', async () => {
  const status = await comfyBridge.probe();
  console.log(`[LibTV H3 Studio Server] Listening on http://127.0.0.1:${PORT}`);
  console.log(`[ComfyUI Bridge] ${status.connected ? `Connected to ${status.baseUrl}` : `Idle (will connect when ComfyUI starts on 8189/8190/8188)`}`);
});
