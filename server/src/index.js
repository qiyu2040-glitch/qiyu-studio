import { maintenance } from './maintenance.js';
import {gallery} from './gallery.js'
import {installV2} from './studioV2.js'
import {localStudio,applyPorts,inspectGraph} from './localStudio.js';
import {installWorkflowControls,applyControls} from './workflowControls.js';
import {expressions} from './expressions.js';
import {studioTools} from './studioTools.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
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
import {
  CustomWorkflowStore,
  analyzeComfyApiWorkflow,
  convertUiWorkflowToApi,
  isUiWorkflowGraph,
  buildStarterWorkflowForModel,
} from './customWorkflowStore.js';
import {
  inspectWorkflowDeps,
  installComfyPlugins,
  downloadModelFile,
  probeRemoteModelSize,
  formatModelBytes,
} from './workflowDepsService.js';
import { SkillManager } from './skillManager.js';
import { McpClientManager } from './mcpClientManager.js';
import { AgentTaskManager } from './agentTaskManager.js';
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
  runCreationAgentStream,
  runStoryboardAgent,
  runStoryboardAgentStream,
  callConfiguredLLM,
  testLlmConnection,
  fetchLlmModels,
} from './scriptEngine.js';
import { auditStoryboardForH3 } from './storyboardAudit.js';
import { synthesizeVoiceover, synthesizeBatchVoiceover, TTS_VOICES } from './ttsService.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYTHON_EXE = STUDIO_CONFIG.toolsPython;

const DATA_DIR = path.join(PROJECT_ROOT, 'server', 'data');
const SKILLS_DIR = path.join(PROJECT_ROOT, 'skills');
const WORKFLOWS_DIR = path.join(PROJECT_ROOT, 'workflows');
const WEB_DIST_DIR = path.join(PROJECT_ROOT, 'web', 'dist');

const PORT = STUDIO_CONFIG.port;
const releaseVersion = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8')).version;

const RECOVERABLE_ERR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED', 'ERR_STREAM_PREMATURE_CLOSE']);
process.on('unhandledRejection', (err) => {
  console.error('[Qiyu Studio Server] Unhandled promise rejection:', err?.stack || err?.message || err);
});
process.on('uncaughtException', (err) => {
  if (err?.code && RECOVERABLE_ERR_CODES.has(err.code)) {
    console.warn('[Qiyu Studio Server] Recoverable network exception:', err.code, err.message);
    return;
  }
  console.error('[Qiyu Studio Server] Fatal uncaught exception, shutting down cleanly:', err?.stack || err?.message || err);
  try { queueManager?.saveState(); } catch {}
  try { server?.close(); } catch {}
  setTimeout(() => process.exit(1), 500).unref();
});

const ALLOWED_LOCAL_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i;
const app = express();
app.use(
  cors({
    origin(origin, cb) {
      if (!origin || ALLOWED_LOCAL_ORIGIN_RE.test(origin)) return cb(null, true);
      return cb(null, false);
    },
  })
);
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
// Default to offloading on small GPUs. An explicit cache policy always wins.
getHardwareTelemetry().then(({gpu})=>{
  assetStore.smallGpu=gpu.vramTotalMB>0&&gpu.vramTotalMB<=8192;
  if(assetStore.smallGpu)localVlm.idleMs=5000;
}).catch(()=>{});
const customWorkflowStore = new CustomWorkflowStore(DATA_DIR);
const skillManager = new SkillManager(SKILLS_DIR);
const mcpManager = new McpClientManager(DATA_DIR);
const agentTaskManager = new AgentTaskManager(DATA_DIR);
const comfyBridge = new ComfyBridge({ projectRoot: PROJECT_ROOT, mediaDir: assetStore.mediaDir, dataDir: DATA_DIR, broadcast });
const queueManager = new QueueManager({ comfyBridge, assetStore, skillManager, customWorkflowStore, broadcast });
localStudio(app,queueManager,comfyBridge,customWorkflowStore,assetStore);
installWorkflowControls(app,customWorkflowStore,comfyBridge,queueManager,STUDIO_CONFIG);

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
    filename: (req, file, cb) => {
      const rawName = Buffer.from(file.originalname || 'custom_lora.safetensors', 'latin1').toString('utf8');
      const safe = path.basename(rawName).replace(/[<>:"/\\|?*]/g, '_');
      const baseFile = safe.toLowerCase().endsWith('.safetensors') ? safe : `${safe}.safetensors`;
      if (String(req.query?.overwrite) === 'true' || !fs.existsSync(path.join(LORA_MODELS_DIR, baseFile))) {
        return cb(null, baseFile);
      }
      const stem = baseFile.replace(/\.safetensors$/i, '');
      let n = 2;
      let candidate = `${stem}_${n}.safetensors`;
      while (fs.existsSync(path.join(LORA_MODELS_DIR, candidate)) && n < 999) {
        n += 1;
        candidate = `${stem}_${n}.safetensors`;
      }
      cb(null, candidate);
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
studioTools(app,assetStore,comfyBridge,queueManager);
expressions(app,DATA_DIR,PROJECT_ROOT,assetStore);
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
  res.json({ ok: true, service: 'Qiyu Studio Server', workflowFields:true, studioVersion:2, releaseVersion, studioRoot:PROJECT_ROOT, timestamp: new Date().toISOString() });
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

app.delete('/api/queue/:id', async (req,res)=>{
  try {
    const jobId=req.params.id;
    await queueManager.cancel({jobId});
    queueManager.jobs=queueManager.jobs.filter(j=>j.id!==jobId);
    queueManager.saveState();
    queueManager.broadcastQueue('queue_update',{activeJob:queueManager.activeJob});
    res.json({ok:true});
  } catch(e){ res.status(400).json({error:e.message}); }
});

app.post('/api/assets/remove-many',(req,res)=>{
  const ids=new Set(req.body.ids);
  const db=assetStore.db;
  db.assetTrash=[...db.assets.filter(a=>ids.has(a.id)),...(db.assetTrash||[])].slice(0,500);
  db.assets=db.assets.filter(a=>{
    if(!ids.has(a.id))return true;
    if(a.url?.startsWith('/media/sample_'))db.deletedSampleUrls.push(a.url);
    return false;
  });
  assetStore.save();
  res.json({ok:true});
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

// ---- Auto-Detect Connected ComfyUI Workflows & Cloud Zero-Upload Model Adapter ----
app.get('/api/comfy/remote-workflows', async (_req, res) => {
  try {
    if (!comfyBridge.connected) {
      await comfyBridge.probe();
    }
    const workflows = comfyBridge.connected ? await comfyBridge.listRemoteWorkflows() : [];
    const existingList = customWorkflowStore.list();
    const byRemotePath = new Map();
    for (const cw of existingList) {
      if (cw.sourceRemotePath) {
        byRemotePath.set(String(cw.sourceRemotePath).replace(/\\/g, '/').toLowerCase(), cw);
      }
    }
    const enriched = workflows.map((item) => {
      const existing = byRemotePath.get(String(item.path).replace(/\\/g, '/').toLowerCase());
      return {
        ...item,
        importedWorkflowId: existing?.id || null,
        importedPresetId: existing?.presetId || null,
        importedLabel: existing?.label || null,
      };
    });
    res.json({
      ok: true,
      connected: comfyBridge.connected,
      mode: comfyBridge.mode,
      baseUrl: comfyBridge.baseUrl,
      activeProfileName: comfyBridge.getEndpointState().activeProfileName,
      workflows: enriched,
      availableModels: comfyBridge.availableModels,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comfy/remote-workflows/import', async (req, res) => {
  try {
    const relPath = String(req.body?.path || '').trim();
    const mode = req.body?.mode === 'analyze' ? 'analyze' : 'save';
    if (!relPath) return res.status(400).json({ error: '缺少 ComfyUI 工作流路径 (path)' });

    const rawJson = await comfyBridge.fetchRemoteWorkflow(relPath);
    const { promptGraph, convertedFromUi, missingNodes, embeddedModels } = await convertUiWorkflowToApi(rawJson, comfyBridge);
    const analysis = analyzeComfyApiWorkflow(promptGraph);
    const defaultName = (relPath.replace(/\\/g, '/').split('/').pop() || relPath).replace(/\.json$/i, '').slice(0, 40);

    if (mode === 'analyze') {
      return res.json({
        ok: true,
        suggestedLabel: defaultName,
        sourceRemotePath: relPath,
        convertedFromUi,
        missingNodes,
        embeddedModels: embeddedModels || [],
        promptGraph,
        analysis,
      });
    }

    const existing = customWorkflowStore.findByRemotePath(relPath);
    const isCloud = comfyBridge.mode === 'cloud';
    const saved = customWorkflowStore.upsert({
      id: existing?.id,
      kind: req.body?.kind || analysis.kind,
      label: String(req.body?.label || existing?.label || defaultName).trim() || defaultName,
      tag: isCloud ? '云端工作流' : 'ComfyUI导入',
      desc: `${isCloud ? '自动扫描导入自云端 ComfyUI' : '自动扫描导入自本地 ComfyUI'}：${relPath}（${analysis.nodeCount} 个节点）`,
      defaultSteps: analysis.defaultSteps || 20,
      mappings: analysis.mappings,
      embeddedModels: embeddedModels || [],
      sourceRemotePath: relPath,
      promptGraph,
    });

    res.json({
      ok: true,
      convertedFromUi,
      missingNodes,
      workflow: saved,
      workflows: customWorkflowStore.list(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/comfy/generate-model-workflow', async (req, res) => {
  try {
    if (!comfyBridge.connected) {
      await comfyBridge.probe();
    }
    if (!comfyBridge.connected) {
      return res.status(400).json({ error: '请先连接本地或云端 ComfyUI 后再生成模型工作流' });
    }
    const { modelType = 'checkpoint', modelName, clipName, clipName2, vaeName, label } = req.body || {};
    const spec = buildStarterWorkflowForModel({
      modelType,
      modelName,
      clipName,
      clipName2,
      vaeName,
      availableModels: comfyBridge.availableModels,
      label,
      isCloud: comfyBridge.mode === 'cloud',
    });
    const existing = customWorkflowStore.findBySourceModelKey(spec.sourceModelKey);
    const saved = customWorkflowStore.upsert({
      ...spec,
      id: existing?.id,
    });
    res.json({
      ok: true,
      reused: Boolean(existing),
      workflow: saved,
      workflows: customWorkflowStore.list(),
    });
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

app.get('/api/settings/cache', (_req, res) => {
  res.json({ settings: assetStore.getCacheSettings() });
});

app.post('/api/settings/cache', (req, res) => {
  const settings = assetStore.saveCacheSettings(req.body || {});
  res.json({ ok: true, settings });
});

app.post('/api/comfy/free', async (req, res) => {
  const beforeHw = await getHardwareTelemetry().catch(() => null);
  const beforeCloudUsed = comfyBridge.remoteGpu?.vramUsedMB || 0;
  const unloadModels = Boolean(req.body?.unloadModels);
  const ok = await comfyBridge.freeVram({
    unloadModels,
    freeMemory: true,
  });
  if (comfyBridge.mode !== 'cloud') {
    await localVlm.unload().catch(() => {});
  }
  await new Promise((r) => setTimeout(r, 350));
  const afterComfy = await comfyBridge.probe().catch(() => comfyBridge.getEndpointState());
  const afterHw = await getHardwareTelemetry().catch(() => null);
  const freedMB =
    comfyBridge.mode === 'cloud'
      ? Math.max(0, Math.round(beforeCloudUsed - (afterComfy?.remoteGpu?.vramUsedMB || 0)))
      : beforeHw?.gpu?.detected && afterHw?.gpu?.detected
        ? Math.max(0, Math.round((beforeHw.gpu.vramUsedMB || 0) - (afterHw.gpu.vramUsedMB || 0)))
        : 0;
  res.json({
    ok,
    unloadModels,
    freedMB,
    vramFreeMB: comfyBridge.mode === 'cloud' ? afterComfy?.remoteGpu?.vramFreeMB || 0 : afterHw?.gpu?.vramFreeMB || 0,
    vramTotalMB: comfyBridge.mode === 'cloud' ? afterComfy?.remoteGpu?.vramTotalMB || 0 : afterHw?.gpu?.vramTotalMB || 0,
    hardware: afterHw,
    comfy: afterComfy,
  });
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

app.post('/api/system/shutdown', async (req, res) => {
  try {
    const remoteIp = req.socket?.remoteAddress || '';
    const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
    const origin = String(req.headers.origin || '');
    const confirmHdr = String(req.headers['x-qiyu-confirm'] || '');
    if (!isLoopback || (origin && !ALLOWED_LOCAL_ORIGIN_RE.test(origin)) || confirmHdr !== 'shutdown') {
      return res.status(403).json({ error: '拒绝未授权的关闭请求（需本机工作台确认头）' });
    }
    if (queueManager.jobs.some(job => ['running','queued'].includes(job.status))) {
      return res.status(409).json({error:'仍有渲染任务，请先完成或取消后再退出。'});
    }
    const child = comfyBridge.activeChild;
    if (child && child.exitCode === null && child.pid) {
      const q = await comfyBridge.engineQueue().catch(() => null);
      if (q && (q.running.length || q.pending.length)) return res.status(409).json({error:'ComfyUI 还有任务，请稍后退出。'});
      if (child.exitCode === null && !child.killed) {
        if (process.platform === 'win32') await execFileAsync('taskkill.exe', ['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:6000});
        else child.kill();
      }
    }
    try { mcpManager.disconnectAll(); } catch {}
    await localVlm.unload().catch(() => {});
    res.json({ok:true,message:'工作台正在退出。独立启动的 ComfyUI 不受影响。'});
    setTimeout(() => {
      try { server.close(); } catch {}
      process.exit(0);
    }, 550);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- Standardized Native ComfyUI Workflows ----
const nativeFiles=()=>fs.existsSync(WORKFLOWS_DIR)?fs.readdirSync(WORKFLOWS_DIR).filter(f=>f.toLowerCase().endsWith('.json')).sort():[]
function readNativeFile(filename){
 const raw=JSON.parse(fs.readFileSync(path.join(WORKFLOWS_DIR,filename),'utf8').replace(/^\uFEFF/,''))
 if(!raw||typeof raw!=='object')throw Error('无效的工作流 JSON')
 return raw
}
app.get('/api/workflows', (_req,res)=>{
 const workflows=[],errors=[]
 for(const filename of nativeFiles()){
  try{
   const raw=readNativeFile(filename)
   workflows.push({filename,nodeCount:raw.nodes?.length??Object.keys(raw).length,linkCount:raw.links?.length||0,groups:(raw.groups||[]).map(g=>g.title)})
  }catch(e){errors.push({filename,error:e.message});workflows.push({filename,error:e.message,nodeCount:0,linkCount:0,groups:[]})}
 }
 res.json({workflows,errors})
})
app.get('/api/workflows/:filename',(req,res)=>{
 const name=req.params.filename
 if(!nativeFiles().includes(name))return res.status(404).json({error:'未找到工作流'})
 try{const wf=readNativeFile(name);res.attachment(name).json(wf)}
 catch(e){res.status(422).json({error:e.message})}
})
app.post('/api/workflows/validate',async (_req,res)=>{
 const reports=[],checks=new Map()
 for(const filename of nativeFiles()){
  try{reports.push({filename,...await comfyBridge.validateWorkflowFile(readNativeFile(filename),checks)})}
  catch(e){reports.push({filename,nodeCount:0,linkCount:0,missingNodes:[],error:e.message})}
 }
 res.json({connected:comfyBridge.connected,comfyUrl:comfyBridge.baseUrl,reports})
})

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

app.post('/api/custom-workflows/probe-model-size', async (req, res) => {
  try {
    const url = String(req.body?.url || '').trim();
    if (!/^https:\/\//i.test(url)) {
      return res.json({ ok: false, sizeBytes: null, sizeLabel: null });
    }
    const sizeBytes = await probeRemoteModelSize(url);
    res.json({
      ok: Boolean(sizeBytes && sizeBytes > 0),
      sizeBytes: sizeBytes || null,
      sizeLabel: sizeBytes ? formatModelBytes(sizeBytes) : null,
    });
  } catch {
    res.json({ ok: false, sizeBytes: null, sizeLabel: null });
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
    const previewFile=url=>url?path.basename(String(url).split('?')[0]):undefined;
    // Resolve media placeholders before compiling the preview just as the queue does after upload.
    effectiveSpec={
      ...effectiveSpec,
      firstFrameComfyName:previewFile(spec.firstFrameUrl)||spec.firstFrameComfyName,
      lastFrameComfyName:previewFile(spec.lastFrameUrl)||spec.lastFrameComfyName,
      sourceComfyName:previewFile(spec.sourceMediaUrl||spec.firstFrameUrl||spec.refImageUrls?.[0])||spec.sourceComfyName,
      refImageComfyNames:spec.refImageUrls?.map(previewFile)||spec.refImageComfyNames||[],
      depthMapComfyName:previewFile(spec.depthMapUrl)||spec.depthMapComfyName,
      controlImageComfyName:previewFile(spec.controlImageUrl||spec.depthMapUrl)||spec.controlImageComfyName,
      refAudioComfyName:previewFile(spec.refAudioUrl)||spec.refAudioComfyName,
      refVideoComfyName:previewFile(spec.refVideoUrl)||spec.refVideoComfyName,
    }
    const isCustomPreset = !spec.mode?.startsWith('upscale_')&&typeof effectiveSpec.modelPreset === 'string' && effectiveSpec.modelPreset.startsWith('custom:');
    const compiled = isCustomPreset
      ? customWorkflowStore.buildPrompt(effectiveSpec.modelPreset, effectiveSpec, comfyBridge.availableModels)
      : effectiveSpec.kind === 'image'
        ? buildImageApiPrompt(effectiveSpec, comfyBridge.availableModels)
        : buildVideoApiPrompt(effectiveSpec, comfyBridge.availableModels);
    applyControls(compiled,effectiveSpec);
    applyPorts(compiled.prompt,effectiveSpec);
    const vramGB = estimateVramGB(effectiveSpec);
    res.json({ ...compiled, estimatedVramGB: vramGB, skillSummary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

async function ensureComfyConnectedForRender(res) {
  const ready = await comfyBridge.isReachableQuick();
  if (!ready) {
    const isCloud = comfyBridge.mode === 'cloud';
    const profileName = comfyBridge.getEndpointState().activeProfileName || comfyBridge.baseUrl;
    res.status(503).json({
      error: isCloud
        ? `云端 ComfyUI（${profileName}）尚未连通，已拦截本次提交，请在左侧「云端算力」检查实例状态`
        : '本地 ComfyUI 尚未启动或已断开连接，已拦截本次提交，请先点击顶部「启动 ComfyUI」或在左侧切换「云端算力」',
      comfyOffline: true,
      comfy: comfyBridge.getEndpointState(),
    });
    return false;
  }
  return true;
}

async function localPreflight(specs,res){
 if(comfyBridge.mode==='cloud')return true;
 const seen=new Set();
 try{
   for(const spec of specs){
     if(!spec?.modelPreset?.startsWith('custom:')||spec.mode?.startsWith('upscale_'))continue;
     const key=JSON.stringify([spec.modelPreset,spec.workflowControls,spec.nativeAudio]);
     if(seen.has(key))continue;
     seen.add(key);
     const preview=customWorkflowStore.buildPrompt(spec.modelPreset,spec,comfyBridge.availableModels);
     applyControls(preview,spec);
     const graph=preview.prompt;
     applyPorts(graph,spec);
     const report=await inspectGraph(graph,comfyBridge);
     if(report.errors.length)throw Error(report.errors.join('；'));
   }
   return true;
 }catch(e){res.status(400).json({error:'工作流预检失败，请右键工作流核对模型及输入 · '+e.message});return false}
}
app.post('/api/generate', async (req, res) => {
  if (!(await ensureComfyConnectedForRender(res))) return;
  const spec = req.body || {};
  if(!await localPreflight([spec],res))return;
  const job = queueManager.enqueue(spec);
  res.json({ job, estimatedVramGB: estimateVramGB(spec) });
});

app.post('/api/generate/batch', async (req, res) => {
  if (!(await ensureComfyConnectedForRender(res))) return;
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if(!await localPreflight(items,res))return;
  const jobs = items.map((item) => queueManager.enqueue(item));
  res.json({ jobs, count: jobs.length });
});

app.post('/api/generate/chain', async (req, res) => {
  if (!(await ensureComfyConnectedForRender(res))) return;
  const steps = Array.isArray(req.body?.steps) ? req.body.steps : [];
  if (!steps.length) return res.status(400).json({ error: '串行链路为空，请至少选中 1 个图片或视频节点' });
  if(!await localPreflight(steps,res))return;
  const { chainId, jobs } = queueManager.enqueueChain(steps);
  res.json({ chainId, jobs, count: jobs.length });
});

app.get('/api/queue', (_req, res) => {
  res.json({ jobs: queueManager.list() });
});

app.post('/api/estimate-vram', (req, res) => {
  const { kind, modelPreset, aspect = '16:9', resolution = '544P', duration = 5, mode = 't2v', latentUpscale = false } = req.body || {};
  const [width, height] = resolveDimensions(aspect, resolution);
  const frames = alignMiniMaxFrames(duration);
  res.json({
    width,
    height,
    frames,
    actualDurationSec: Number((frames / 24).toFixed(2)),
    estimatedVramGB: estimateVramGB({ kind, modelPreset, resolutionTier: resolution, duration, mode, latentUpscale }),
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

function resolveStoryboardSkill(skillId) {
  if (skillId === 'none') return null;
  const all = skillManager.listSkills();
  if (skillId) {
    const found = all.find((s) => s.id === skillId);
    if (found) return found;
  }
  return all.find((s) => s.id === 'storyboard_cinema_h3') || all.find((s) => Array.isArray(s.targets) && s.targets.includes('storyboard')) || null;
}

app.post('/api/script/breakdown', async (req, res) => {
  try {
    const result = await breakdownScript({
      ...(req.body || {}),
      characters: assetStore.listCharacters(),
      storyboardSkill: resolveStoryboardSkill(req.body?.storyboardSkillId),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || '自动分镜拆解失败' });
  }
});

app.post('/api/script/audit', (req, res) => {
  try {
    const report = auditStoryboardForH3(req.body || {});
    res.json(report);
  } catch (err) {
    res.status(400).json({ error: err.message || '分镜质检失败' });
  }
});

app.post('/api/script/agent', async (req, res) => {
  try {
    const result = await runStoryboardAgent({
      ...(req.body || {}),
      characters: assetStore.listCharacters(),
      storyboardSkill: resolveStoryboardSkill(req.body?.storyboardSkillId),
      llmConfig: assetStore.getLlmConfig(),
      activeSkills: getActiveAgentSkills(),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || '分镜导演 Agent 执行失败' });
  }
});

app.post('/api/script/agent/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) closed = true;
  });

  const sendEvent = (payload) => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      closed = true;
    }
  };

  try {
    await runStoryboardAgentStream(
      {
        ...(req.body || {}),
        characters: assetStore.listCharacters(),
        storyboardSkill: resolveStoryboardSkill(req.body?.storyboardSkillId),
        llmConfig: assetStore.getLlmConfig(),
        activeSkills: getActiveAgentSkills(),
      },
      sendEvent
    );
  } catch (err) {
    sendEvent({ type: 'error', error: err.message || '分镜导演流式推演失败' });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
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

for (const [action, run] of [['enhance', enhancePrompt], ['translate', translatePrompt]]) {
  app.post('/api/prompt/' + action, async (req, res) => {
    const ctrl = new AbortController();
    res.once('close', () => ctrl.abort());
    try {
      const result = await run({ ...req.body, signal: ctrl.signal, llmConfig: assetStore.getLlmConfig(),
        activeSkills: action === 'enhance' ? getActiveAgentSkills() : [] });
      if (!res.destroyed) res.json(result);
    } catch (e) { if (!res.destroyed) res.status(422).json({ error: e.message }); }
  });
}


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
    assets: assetStore.listAssets('all'),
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

installV2(app,assetStore,queueManager,comfyBridge,customWorkflowStore,STUDIO_CONFIG,zipUpload)
maintenance(app,{queueManager,agentTaskManager,comfyBridge,config:STUDIO_CONFIG,releaseVersion,server})
gallery(app,assetStore,STUDIO_CONFIG)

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
    scanObj(assets);

    const filesToPack = [];
    for (const u of urls) {
      const abs = assetStore.resolveMediaPath(u);
      if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const arcName = (u.startsWith('/media/') ? 'media/' : 'exports/') + path.basename(abs);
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
        zf.write(item['abs'], arc)
`;
    await execFileAsync(PYTHON_EXE, ['-c', pyZip, manifestPath, zipPath], { timeout: 1800000 });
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
import filecmp, json, os, shutil, sys, tempfile, zipfile
zip_path, media_dir, exports_dir = sys.argv[1], sys.argv[2], sys.argv[3]
os.makedirs(media_dir, exist_ok=True)
os.makedirs(exports_dir, exist_ok=True)
restored_media = 0
backup_data = None
with zipfile.ZipFile(zip_path, 'r') as zf:
    if 'backup.json' in zf.namelist():
        backup_data = json.loads(zf.read('backup.json').decode('utf-8'))
    if not isinstance(backup_data, dict) or not isinstance(backup_data.get('project'), dict):
        raise ValueError('Missing project in backup.json')
    project = backup_data['project']
    if not isinstance(project.get('nodes'), list) and not isinstance(project.get('canvases'), list):
        raise ValueError('Invalid project in backup.json')
    # Validate and stage every file before publishing any changes.
    targets = {'media': media_dir, 'exports': exports_dir}
    with tempfile.TemporaryDirectory(dir=exports_dir) as staging:
        staged = {}
        for info in zf.infolist():
            if info.is_dir(): continue
            folder, separator, name = info.filename.replace(chr(92), '/').partition('/')
            if not separator or folder not in targets:
                continue
            if not name or name in ('.', '..') or '/' in name or ':' in name:
                raise ValueError('Invalid media filename in backup')
            out = os.path.join(targets[folder], name)
            key = os.path.normcase(out)
            if key in staged:
                raise ValueError('Duplicate media filename: ' + name)
            temp = os.path.join(staging, str(len(staged)))
            with zf.open(info) as src, open(temp, 'wb') as dst:
                shutil.copyfileobj(src, dst)
            if os.path.lexists(out):
                if not os.path.isfile(out) or not filecmp.cmp(temp, out, shallow=False):
                    raise ValueError('Existing media differs: ' + name)
                staged[key] = (None, out)
            else:
                staged[key] = (temp, out)

        added = []
        try:
            for temp, out in staged.values():
                if temp:
                    with open(temp, 'rb') as src, open(out, 'xb') as dst:
                        added.append(out)
                        shutil.copyfileobj(src, dst)
        except Exception:
            for out in added:
                os.unlink(out)
            raise
        restored_media = len(staged)
sys.stdout.buffer.write(json.dumps({'restoredMedia': restored_media, 'backup': backup_data}, ensure_ascii=False).encode('utf-8'))
`;
    const { stdout } = await execFileAsync(PYTHON_EXE, ['-c', pyUnzip, zipPath, assetStore.mediaDir, assetStore.exportsDir], {
      maxBuffer: 64 * 1024 * 1024,
      timeout: 1800000,
    });
    const parsed = JSON.parse(stdout.trim());
    const bundle = parsed.backup || {};
    if (bundle.project) assetStore.saveProject({...bundle.project,projectId:assetStore.currentProjectId()});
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
    assetStore.importAssets(bundle.assets);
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
    if (!bundle.project || (!Array.isArray(bundle.project.nodes) && !Array.isArray(bundle.project.canvases))) {
      return res.status(400).json({error:'文件中没有可恢复的画布工程'});
    }
    assetStore.saveProject({...bundle.project,projectId:assetStore.currentProjectId()});
    assetStore.importAssets(bundle.assets);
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

function getLocalCapabilitiesSummary() {
  const avail = comfyBridge?.availableModels || {};
  return {
    comfyConnected: Boolean(comfyBridge?.connected),
    mode: comfyBridge?.mode || 'local',
    supportsImageH3: Boolean(avail.supportsImageH3),
    supportsSeedVR2: Boolean(avail.supportsSeedVR2),
    supportsLatentUpscale: Boolean(avail.supportsLatentUpscale),
    unetCount: Array.isArray(avail.unets) ? avail.unets.length : 0,
  };
}

function getMergedAgentSkills(extraSkillIds = []) {
  const base = getActiveAgentSkills();
  const extra = Array.isArray(extraSkillIds) ? extraSkillIds : [];
  if (!extra.length) return base;
  const all = skillManager.listSkills();
  const seen = new Set(base.map((s) => s.id));
  const merged = [...base];
  for (const id of extra) {
    if (seen.has(id)) continue;
    const found = all.find((s) => s.id === id);
    if (found) {
      seen.add(id);
      merged.push(found);
    }
  }
  return merged;
}

app.post('/api/agent/chat', async (req, res) => {
  try {
    const body = req.body || {};
    res.json(
      await runCreationAgent({
        ...body,
        characters: assetStore.listCharacters(),
        llmConfig: assetStore.getLlmConfig(),
        activeSkills: getMergedAgentSkills(body.extraSkillIds),
        localCapabilities: getLocalCapabilitiesSummary(),
        mcpTools: mcpManager.getEnabledTools(),
        callMcpTool: (sid, tn, args) => mcpManager.callTool(sid, tn, args),
      })
    );
  } catch (err) {
    res.status(500).json({ error: err.message || '创作Agent 执行失败' });
  }
});

app.post('/api/agent/tasks/start', (req, res) => {
  try {
    const body = req.body || {};
    const task = agentTaskManager.startTask({
      sessionId: body.sessionId || '',
      userMessageId: body.userMessageId || '',
      promptPreview: body.displayMessage || body.message || '',
      runner: (onEvent, signal) =>
        runCreationAgentStream(
          {
            ...body,
            characters: assetStore.listCharacters(),
            llmConfig: assetStore.getLlmConfig(),
            activeSkills: getMergedAgentSkills(body.extraSkillIds),
            localCapabilities: getLocalCapabilitiesSummary(),
            mcpTools: mcpManager.getEnabledTools(),
            callMcpTool: (sid, tn, args) => mcpManager.callTool(sid, tn, args),
            signal,
          },
          onEvent
        ),
    });
    res.json({ ok: true, task });
  } catch (err) {
    res.status(500).json({ error: err.message || '启动创作Agent 后台任务失败' });
  }
});

app.get('/api/agent/tasks', (req, res) => {
  const sessionId = req.query.sessionId ? String(req.query.sessionId) : undefined;
  res.json({ ok: true, tasks: agentTaskManager.listTasks({ sessionId }) });
});

app.get('/api/agent/tasks/:id', (req, res) => {
  const task = agentTaskManager.getTask(String(req.params.id));
  if (!task) return res.status(404).json({ error: '未找到对应的创作Agent 任务' });
  res.json({ ok: true, task });
});

app.get('/api/agent/tasks/:id/stream', (req, res) => {
  agentTaskManager.subscribe(String(req.params.id), res);
});

app.post('/api/agent/tasks/:id/cancel', (req, res) => {
  const task = agentTaskManager.cancelTask(String(req.params.id));
  if (!task) return res.status(404).json({ error: '未找到对应的创作Agent 任务' });
  res.json({ ok: true, task });
});

app.post('/api/agent/chat/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  res.on('close', () => {
    if (!res.writableEnded) closed = true;
  });

  const sendEvent = (payload) => {
    if (closed || res.writableEnded) return;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      closed = true;
    }
  };

  try {
    const body = req.body || {};
    await runCreationAgentStream(
      {
        ...body,
        characters: assetStore.listCharacters(),
        llmConfig: assetStore.getLlmConfig(),
        activeSkills: getMergedAgentSkills(body.extraSkillIds),
        localCapabilities: getLocalCapabilitiesSummary(),
        mcpTools: mcpManager.getEnabledTools(),
        callMcpTool: (sid, tn, args) => mcpManager.callTool(sid, tn, args),
      },
      sendEvent
    );
  } catch (err) {
    sendEvent({ type: 'error', error: err.message || '创作Agent 流式推演失败' });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// ---- Model Context Protocol (MCP) Client Management + Qiyu Studio Built-in MCP Server Endpoint ----
app.get('/api/mcp/servers', (_req, res) => {
  res.json({
    servers: mcpManager.listPublicServers(),
    enabledToolsCount: mcpManager.getEnabledTools().length,
    studioMcpEndpoint: `http://127.0.0.1:${PORT}/api/mcp/endpoint`,
  });
});

app.post('/api/mcp/servers', async (req, res) => {
  try {
    const saved = mcpManager.upsertServer(req.body || {});
    let finalServer = saved;
    if (req.body?.autoConnect && saved.enabled) {
      finalServer = await mcpManager.connectServer(saved.id);
    }
    res.json({ ok: true, server: finalServer, servers: mcpManager.listPublicServers() });
  } catch (err) {
    res.status(400).json({ error: err.message || '保存 MCP 服务失败' });
  }
});

app.delete('/api/mcp/servers/:id', (req, res) => {
  const removed = mcpManager.deleteServer(req.params.id);
  res.json({ ok: removed, servers: mcpManager.listPublicServers() });
});

app.post('/api/mcp/servers/:id/connect', async (req, res) => {
  try {
    const server = await mcpManager.connectServer(req.params.id);
    res.json({ ok: server.connected, server, servers: mcpManager.listPublicServers() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || '连接 MCP 服务失败' });
  }
});

app.post('/api/mcp/servers/:id/disconnect', (req, res) => {
  const server = mcpManager.disconnectServer(req.params.id);
  res.json({ ok: true, server, servers: mcpManager.listPublicServers() });
});

app.post('/api/mcp/tools/call', async (req, res) => {
  try {
    const { serverId, toolName, arguments: args } = req.body || {};
    if (!serverId || !toolName) return res.status(400).json({ error: '缺少 serverId 或 toolName' });
    const result = await mcpManager.callTool(String(serverId), String(toolName), args || {});
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || '调用 MCP 工具失败' });
  }
});

// Built-in Streamable HTTP MCP Server exposing Qiyu Studio tools to external MCP clients (Cursor / Claude / Antigravity)
const QIYU_MCP_TOOLS = [
  {
    name: 'qiyu_get_status',
    description: 'Get Qiyu Studio real-time local CPU/RAM/GPU telemetry, ComfyUI connection status, and render queue count.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'qiyu_list_canvas_nodes',
    description: 'List saved canvas nodes and edges in the current Qiyu Studio project.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'qiyu_audit_storyboard',
    description: 'Run deterministic MiniMax H3 anti-collapse quality audit on an array of storyboard shots.',
    inputSchema: {
      type: 'object',
      properties: {
        shots: { type: 'array', description: 'Array of shot objects containing shotNumber, duration, scale, recommendedMode, h3Prompt' },
      },
      required: ['shots'],
    },
  },
  {
    name: 'qiyu_free_vram',
    description: 'Clear ComfyUI VRAM cache (and optionally unload cached models) plus unload local VLM.',
    inputSchema: {
      type: 'object',
      properties: {
        unloadModels: { type: 'boolean', description: 'Whether to fully unload models from VRAM' },
      },
    },
  },
  {
    name: 'qiyu_list_skills',
    description: 'List hot-reloadable prompt & storyboard Skills installed in Qiyu Studio skills/ directory.',
    inputSchema: { type: 'object', properties: {} },
  },
];

app.post('/api/mcp/endpoint', async (req, res) => {
  const { jsonrpc = '2.0', id, method, params = {} } = req.body || {};
  const reply = (result) => res.json({ jsonrpc, id: id ?? null, result });
  const fail = (code, message) => res.json({ jsonrpc, id: id ?? null, error: { code, message } });

  try {
    if (method === 'initialize') {
      return reply({
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'Qiyu Studio MCP Server', version: '1.1.0' },
      });
    }
    if (method === 'notifications/initialized' || method === 'ping') {
      return reply({});
    }
    if (method === 'tools/list') {
      return reply({ tools: QIYU_MCP_TOOLS });
    }
    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const args = params?.arguments || {};
      if (toolName === 'qiyu_get_status') {
        const hw = await getHardwareTelemetry();
        const jobs = queueManager.list();
        const active = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
        return reply({
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  comfyConnected: Boolean(comfyBridge.connected),
                  comfyMode: comfyBridge.mode,
                  activeQueueJobs: active,
                  cpuUsagePct: hw.cpu.usagePct,
                  ram: hw.ram,
                  gpu: hw.gpu,
                },
                null,
                2
              ),
            },
          ],
        });
      }
      if (toolName === 'qiyu_list_canvas_nodes') {
        const proj = assetStore.getProject() || {};
        const nodes = Array.isArray(proj.nodes)
          ? proj.nodes.map((n) => ({ id: n.id, kind: n.kind, title: n.title, status: n.status, prompt: (n.prompt || n.text || '').slice(0, 240) }))
          : [];
        return reply({
          content: [{ type: 'text', text: JSON.stringify({ projectName: proj.projectName || '未命名项目', nodeCount: nodes.length, nodes }, null, 2) }],
        });
      }
      if (toolName === 'qiyu_audit_storyboard') {
        const report = auditStoryboardForH3({ shots: Array.isArray(args.shots) ? args.shots : [], bible: args.bible || null });
        return reply({ content: [{ type: 'text', text: JSON.stringify(report, null, 2) }] });
      }
      if (toolName === 'qiyu_free_vram') {
        const ok = await comfyBridge.freeVram({ unloadModels: Boolean(args.unloadModels), freeMemory: true });
        await localVlm.unload().catch(() => {});
        const hw = await getHardwareTelemetry().catch(() => null);
        return reply({
          content: [{ type: 'text', text: JSON.stringify({ ok, vramFreeMB: hw?.gpu?.vramFreeMB || 0, vramTotalMB: hw?.gpu?.vramTotalMB || 0 }, null, 2) }],
        });
      }
      if (toolName === 'qiyu_list_skills') {
        const list = skillManager.listSkills().map((s) => ({ id: s.id, name: s.name, targets: s.targets, description: s.description }));
        return reply({ content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] });
      }
      return fail(-32601, `Unknown tool: ${toolName}`);
    }
    return fail(-32601, `Unsupported MCP method: ${method}`);
  } catch (err) {
    return fail(-32000, err.message || 'MCP server error');
  }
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
  res.json({ config: assetStore.getPublicLlmConfig() });
});

app.post('/api/llm/config', (req, res) => {
  assetStore.saveLlmConfig(req.body || {});
  res.json({ config: assetStore.getPublicLlmConfig() });
});

app.post('/api/llm/test', async (req, res) => {
  const stored = assetStore.getLlmConfig();
  const body = req.body && Object.keys(req.body).length > 0 ? req.body : {};
  const merged = {
    ...stored,
    ...body,
    apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : stored.apiKey,
  };
  res.json(await testLlmConnection(merged));
});

app.post('/api/llm/models', async (req, res) => {
  const stored = assetStore.getLlmConfig();
  const body = req.body && Object.keys(req.body).length > 0 ? req.body : {};
  const merged = {
    ...stored,
    ...body,
    apiKey: typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : stored.apiKey,
  };
  res.json(await fetchLlmModels(merged));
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

app.get('/api/projects', (_req,res)=>res.json({projects:assetStore.listProjects()}));
app.post('/api/projects', (req,res)=>{
  try{assetStore.changeProject(req.body||{});res.json({ok:true})}
  catch(err){res.status(409).json({error:err.message})}
});

app.get('/api/project', (_req, res) => {
  res.json({ project: assetStore.getProject() });
});

app.post('/api/project', (req, res) => {
  try{res.json({ project: assetStore.saveProject(req.body || {}) })}
  catch(err){res.status(409).json({error:err.message})}
});

// Configurable Timed Auto-Save Settings + Rolling 5-File Snapshots + Native Folder Picker
app.get('/api/autosave/settings', (_req, res) => {
  res.json({
    settings: assetStore.getAutosaveSettings(),
    snapshots: assetStore.listAutosaveSnapshots(),
    autosavesDir: assetStore.getAutosavesDir(),
  });
});

app.post('/api/autosave/settings', (req, res) => {
  try {
    const settings = assetStore.saveAutosaveSettings(req.body || {});
    res.json({
      ok: true,
      settings,
      snapshots: assetStore.listAutosaveSnapshots(),
      autosavesDir: assetStore.getAutosavesDir(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function listAvailableDrives() {
  if (process.platform !== 'win32') return ['/'];
  const drives = [];
  for (let code = 65; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(root)) drives.push(root);
    } catch {
      // ignore inaccessible drive
    }
  }
  return drives;
}

function getCommonFolderShortcuts() {
  const home = os.homedir();
  const candidates = [
    { label: '默认备份目录', path: assetStore.autosavesDir },
    { label: '桌面', path: path.join(home, 'Desktop') },
    { label: '文档', path: path.join(home, 'Documents') },
    { label: '下载', path: path.join(home, 'Downloads') },
    { label: '用户目录', path: home },
  ];
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    if (!item.path) continue;
    const norm = path.resolve(item.path);
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    try {
      if (fs.existsSync(norm) && fs.statSync(norm).isDirectory()) {
        seen.add(key);
        out.push({ label: item.label, path: norm });
      }
    } catch {
      // skip
    }
  }
  return out;
}

const HIDDEN_SYS_DIRS = new Set(['$recycle.bin', 'system volume information', 'recovery', 'msocache', 'config.msi']);

app.get('/api/system/browse-dirs', (req, res) => {
  try {
    let rawDir = String(req.query.dir || '').trim().replace(/^["']|["']$/g, '');
    if (/^[A-Za-z]:$/.test(rawDir)) rawDir = `${rawDir}\\`;
    let currentDir = rawDir ? path.resolve(rawDir) : path.resolve(assetStore.getAutosavesDir());

    // Walk up if target folder does not exist yet
    for (let i = 0; i < 8; i += 1) {
      try {
        if (fs.existsSync(currentDir) && fs.statSync(currentDir).isDirectory()) break;
      } catch {
        // continue walking up
      }
      const parent = path.dirname(currentDir);
      if (!parent || parent === currentDir) {
        currentDir = os.homedir();
        break;
      }
      currentDir = parent;
    }

    const parentCandidate = path.dirname(currentDir);
    const parentDir = parentCandidate && parentCandidate !== currentDir ? parentCandidate : '';

    const dirs = [];
    try {
      const entries = fs.readdirSync(currentDir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const name = ent.name;
        const low = name.toLowerCase();
        if (HIDDEN_SYS_DIRS.has(low)) continue;
        dirs.push({ name, path: path.join(currentDir, name) });
      }
    } catch (err) {
      return res.status(400).json({ error: `无法读取目录「${currentDir}」: ${err.message}` });
    }

    dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

    res.json({
      ok: true,
      currentDir,
      parentDir,
      drives: listAvailableDrives(),
      shortcuts: getCommonFolderShortcuts(),
      dirs: dirs.slice(0, 300),
    });
  } catch (err) {
    res.status(400).json({ error: `读取本地目录失败: ${err.message}` });
  }
});

app.post('/api/system/mkdir', (req, res) => {
  try {
    let parentDir = String(req.body?.parentDir || '').trim().replace(/^["']|["']$/g, '');
    if (/^[A-Za-z]:$/.test(parentDir)) parentDir = `${parentDir}\\`;
    const folderName = String(req.body?.name || '').trim();
    if (!parentDir) return res.status(400).json({ error: '缺少父目录路径' });
    if (!folderName || /[<>:"/\\|?*]/.test(folderName) || folderName === '.' || folderName === '..') {
      return res.status(400).json({ error: '文件夹名称无效（不能包含 \\ / : * ? " < > |）' });
    }
    const targetDir = path.join(path.resolve(parentDir), folderName);
    fs.mkdirSync(targetDir, { recursive: true });
    res.json({ ok: true, path: targetDir, name: folderName });
  } catch (err) {
    res.status(400).json({ error: `新建文件夹失败: ${err.message}` });
  }
});

app.post('/api/system/pick-folder', async (_req, res) => {
  // Deprecated WinForms off-screen picker replaced by instant in-app directory browser (/api/system/browse-dirs)
  res.json({ ok: false, cancelled: true, unsupported: true, path: '' });
});

app.post('/api/autosave/snapshot', (req, res) => {
  try {
    const { project, reason } = req.body || {};
    const targetProject = project && typeof project === 'object' ? project : assetStore.getProject() || {};
    const result = assetStore.createAutosaveSnapshot(targetProject, reason || 'auto');
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/autosave/restore', (req, res) => {
  try {
    const { filename } = req.body || {};
    const result = assetStore.restoreAutosaveSnapshot(filename);
    res.json({
      ok: true,
      ...result,
      snapshots: assetStore.listAutosaveSnapshots(),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/autosave/snapshots/:filename', (req, res) => {
  try {
    const snapshots = assetStore.deleteAutosaveSnapshot(req.params.filename);
    res.json({ ok: true, snapshots });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Serve built frontend in production
// Allow updating acknowledgements without rebuilding the web bundle.
app.get('/contributors.json', (_req,res,next)=>{
  const file=path.join(PROJECT_ROOT,'web','public','contributors.json');
  if(!fs.existsSync(file))return next();
  res.set('Cache-Control','no-store').sendFile(file);
});

if (fs.existsSync(WEB_DIST_DIR)) {
  app.use(express.static(WEB_DIST_DIR, { setHeaders(res, file) {
    if (file.endsWith('.html')) res.set('Cache-Control','no-store');
  } }));
  app.use('/assets', (_req,res) => res.sendStatus(404));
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
  if (!status.connected && comfyBridge.mode === 'local' && STUDIO_CONFIG.comfyDir && process.env.QIYU_AUTO_COMFY === '1' && !fs.existsSync(path.join(DATA_DIR,'manual-engine'))) {
    comfyBridge.startLocalComfy().catch(e => console.error('[ComfyUI]',e.message));
  }
  console.log(`[Qiyu Studio Server] Listening on http://127.0.0.1:${PORT}`);
  console.log(`[ComfyUI Bridge] ${status.connected ? `Connected to ${status.baseUrl}` : `Idle (will connect when ComfyUI starts on 8189/8190/8188)`}`);
});
