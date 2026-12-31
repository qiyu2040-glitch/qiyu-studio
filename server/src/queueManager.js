import { modelIdentity, prepareGuanlan } from './guanlanSwitch.js';
import { outputPhase } from './renderProgress.js';
import {generationSummary} from './projectRecipe.js'
import { segmentedVideo,clearSegments } from './segmentedVideo.js';
import { isQutuVideo } from './qutuVideo.js';
import { resolveChainInputs } from './chainInputs.js';
import {measurePeak,retryTransient} from './queueV2.js'
import {inspectGraph,applyPorts} from './localStudio.js';
import {resolvePreflightMissingModels} from './workflowDepsService.js';
import {applyControls} from './workflowControls.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { buildVideoApiPrompt, buildImageApiPrompt, resolveDimensions } from './workflowBuilder.js';
import { fitControlImageToAspect } from './mediaPreview.js';
import { extractLastFrame, probeMedia, h3ContextClip } from './ffmpegService.js';
import { callConfiguredLLM } from './scriptEngine.js';
import { localVlm } from './localVlmService.js';
import {
  normalizedVideoSpec,
  isExternalApiPreset,
  parseExternalApiPreset,
  executeMediaApiJob,
  isLocalTelaProvider,
  freeTelaVram,
  freeLocalTelaProviders,
} from './mediaApiService.js';

function formatElapsedZh(totalSec) {
  const sec = Math.max(1, Math.round(Number(totalSec || 0)));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}小时${m}分${String(s).padStart(2, '0')}秒`;
  if (m > 0) return `${m}分${String(s).padStart(2, '0')}秒`;
  return `${s}秒`;
}

function calcElapsedSec(startedAt) {
  if (!startedAt) return null;
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return null;
  return Math.max(1, Math.round((Date.now() - startMs) / 1000));
}

// Only completed history is bounded. All pending work must survive a restart.
function visibleJobs(jobs) {
  const pending = j => ['queued','running','paused_recovery'].includes(j.status) || ((j.qutuTask || j.savedParts || j.uncertain) && j.status!=='completed');
  const history = new Set(jobs.filter(j=>!pending(j)).slice(-40));
  return jobs.filter(j=>pending(j)||history.has(j));
}

// Keep the channel fixed while work is waiting, without copying credentials,
// signed URLs or request headers into the journal. Older jobs have no fingerprint.
function channelFingerprint(provider) {
  if(!provider)return;
  try {
    const u=new URL(provider.baseUrl);
    return createHash('sha256').update(JSON.stringify([provider.protocol,u.origin,u.pathname.replace(/\/+$/,'')])).digest('hex');
  } catch { return; }
}

export class QueueManager {
  constructor({ comfyBridge, assetStore, skillManager, customWorkflowStore, broadcast }) {
    this.comfyBridge = comfyBridge;
    this.assetStore = assetStore;
    this.skillManager = skillManager;
    this.customWorkflowStore = customWorkflowStore;
    this.broadcast = broadcast;
    this.persistPath = path.join(assetStore.dataDir, 'queue_state.json');
    this.jobs = [];
    this.comfyRunning = false;
    this.upscaleRuns = new Map();
    this.comfyDownloads = new Map();
    this.runningApiJobs = new Map(); // jobId -> AbortController
    this.interrupting = null;
    this.activeJob = null;
    this.chainOutputs = new Map(); // chainId:nodeId -> { url, lastFrameUrl, kind }
    this.loadState();

    // Mirror real-time ComfyUI WebSocket progress directly into job records
    this.comfyBridge.onStageUpdate = (promptId, patch) => {
      const target = this.jobs.find((j) => j.promptId === promptId && j.status === 'running');
      if (!target || target.status !== 'running') return;
      if(!patch.heartbeat && ((patch.progress||0)>target.progress||patch.message!==target.message))target.stageAt=new Date().toISOString();
      const run=this.upscaleRuns.get(target.id);
      if(run){
        if(run.stopRequested)return;
        if(!patch.heartbeat)run.detail=patch.message;
        const label=patch.heartbeat?[run.detail,patch.message].filter(Boolean).join(' · '):patch.message;
        return run.stage?.(patch.progress || 0,label);
      }
      if (patch.live) {
        target.live = patch.live;
        target.stageAt = new Date(patch.live.updatedAt).toISOString();
        target.progress = patch.progress;
        target.indeterminate = patch.indeterminate;
      } else if (typeof patch.progress === 'number') {
        target.progress = Math.max(target.progress || 12, Math.min(98, patch.progress));
      }
      if (patch.message) target.message = patch.message;
      this.broadcastQueue('queue_update', { activeJob: target });
    };
  }

  loadState() {
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(raw?.jobs) || raw.jobs.some(j=>!j || !j.id || !j.status)) throw Error('队列格式异常');
      this.paused=!!raw.paused;this.resumeAt=raw.resumeAt;
      if (Array.isArray(raw.jobs)) {
        this.jobs = visibleJobs(raw.jobs).map((j) =>
          j.status === 'running' || j.status === 'queued'
            ? {
                ...j,
                uncertain:!!j.uncertain || (j.status==='running'&&!j.promptId&&!j.qutuTask),
                status: 'paused_recovery',
                progress: 0,
                message: '上次服务重启中断，点击队列顶部「恢复中断任务」继续渲染',
              }
            : j
        );
      }
      for (const job of this.jobs) {
        if (job.status==='paused_recovery' && job.uncertain && this.isApiJob(job) && !job.qutuTask && !this.isLocalGpuApiJob(job)) {
          // No provider receipt. Never let bulk recovery place a second order.
          job.status='failed';
          job.message=job.error='上次请求未收到订单号，可能已扣费。请先核对渠道订单，批量恢复不会重新下单。';
        }
      }
      // An interrupted paid step may still finish remotely. Don't advance its chain by accident.
      const blocked=new Map();
      for (const job of this.jobs) if(job.chainId && job.uncertain && job.status==='failed')
        blocked.set(job.chainId, Math.min(blocked.get(job.chainId)??Infinity,job.chainIndex));
      for (const job of this.jobs) {
        if (job.status==='paused_recovery' && job.chainIndex>blocked.get(job.chainId) && !job.qutuTask && !job.promptId) {
          job.status='failed';
          job.message=job.error='上游订单状态未知，未续跑。核对上游结果后可手动重试。';
        }
      }
      if (raw.chainOutputs && typeof raw.chainOutputs === 'object') {
        Object.entries(raw.chainOutputs).forEach(([k, v]) => this.chainOutputs.set(k, v));
        // Older snapshots keyed outputs by node only. Only reuse results with a proven chain match.
        for (const job of this.jobs) {
          if (job.chainId && job.status === 'completed' && job.result?.url) {
            this.chainOutputs.set(job.chainId + ':' + job.nodeId, {url:job.result.url,lastFrameUrl:job.result.lastFrameUrl,kind:job.kind});
          }
        }
      }
    } catch {
      this.jobs=[];
      this.chainOutputs.clear();
      try {
        const backup='queue_state.damaged-'+Date.now()+'-'+uuidv4().slice(0,8)+'.json';
        fs.renameSync(this.persistPath,path.join(this.assetStore.dataDir,backup));
        this.recoveryNotice='队列文件损坏，已保留原文件 '+backup+'。请核对未完成的订单后再操作。';
      } catch {
        this.stateReadError='无法读取或备份原队列，已暂停写入。请检查数据目录后重新启动工作台。';
      }
    }
  }

  get running() {
    return this.comfyRunning || this.runningApiJobs.size > 0;
  }

  set running(v) {
    this.comfyRunning = Boolean(v);
  }

  getApiConcurrencyLimit() {
    const raw = this.assetStore?.getMediaApiConfig?.()?.concurrency;
    return Math.max(1, Math.min(8, Math.round(Number(raw || 3))));
  }

  getConcurrencyStatus() {
    return {
      apiMax: this.getApiConcurrencyLimit(),
      apiRunning: this.runningApiJobs.size,
      storageWarning:this.stateReadError || this.writeError || this.recoveryNotice,
      comfyRunning: this.comfyRunning,
    };
  }

  isApiJob(j) {
    return isExternalApiPreset(j?.spec?.modelPreset || j?.modelPreset);
  }

  getApiProviderForJob(j) {
    const parsed = parseExternalApiPreset(j?.spec?.modelPreset || j?.modelPreset);
    if (!parsed) return null;
    const providers = this.assetStore?.getMediaApiConfig?.()?.providers || [];
    return providers.find((p) => p.id === parsed.providerId) || null;
  }

  isLocalGpuApiJob(j) {
    return this.isApiJob(j) && isLocalTelaProvider(this.getApiProviderForJob(j));
  }

  serializeJob(j, includeStop = false) {
    if (!j) return null;
    const res = j.result
      ? {
          outputs:j.result.outputs,
          url: j.result.url || null,
          lastFrameUrl: j.result.lastFrameUrl || null,
          sourceMediaUrl: j.result.sourceMediaUrl || null,
          mediaMeta: j.result.mediaMeta
            ? {
                width: j.result.mediaMeta.width,
                height: j.result.mediaMeta.height,
                duration: j.result.mediaMeta.duration,
              }
            : null,
          meta: j.result.meta
            ? {
                width: j.result.meta.width,
                height: j.result.meta.height,
                durationSec: j.result.meta.durationSec,
                engine: j.result.meta.engine,
              }
            : null,
        }
      : null;
    return {
      workload:j.spec ? JSON.stringify([j.spec.resolution,j.spec.aspect,j.spec.steps,j.spec.duration,
        j.spec.batchSize,j.spec.upscaleScale,j.spec.latentUpscale,j.spec.nativeAudio]) : j.workload,
      resumeOnly:!!j.qutuTask && j.status!=='completed',downloadReady:!!j.downloadReady,
      uncertainOrder:['failed','cancelled'].includes(j.status) && !!j.uncertain && !j.qutuTask && this.isApiJob(j) && !this.isLocalGpuApiJob(j),
      live:j.status==='running'?j.live:undefined,
      stopState:includeStop && j.status==='cancelled' ? j.stopState : undefined,
      savedParts:j.savedParts||0,indeterminate:!!j.indeterminate, stageAt:j.stageAt||j.startedAt,
      needsImageHost:j.status==='failed'&&!j.qutuTask&&j.kind==='video'&&!!j.spec&&
        isQutuVideo(this.getApiProviderForJob(j),parseExternalApiPreset(j.spec.modelPreset)?.modelId)&&
        (!!j.spec.chainInputs?.length||[...(j.spec.refImageUrls||[]),j.spec.firstFrameUrl,j.spec.lastFrameUrl].some(u=>u&&!/^https?:\/\//i.test(u))),
      peakMB:j.peakMB,attempts:j.attempts,retryable:Boolean(j.spec),modelPreset:j.spec?.modelPreset||j.modelPreset,renderMode:j.spec?.mode||j.renderMode,
      engineType: isExternalApiPreset(j.spec?.modelPreset || j.modelPreset) ? 'external_api' : 'comfy',
      id: j.id,
      chainId: j.chainId,
      chainIndex: j.chainIndex,
      chainTotal: j.chainTotal,
      nodeId: j.nodeId,
      projectId: j.spec?.projectId || j.projectId,
      canvasId: j.spec?.canvasId || j.canvasId,
      kind: j.kind,
      title: j.title,
      status: j.status,
      progress: j.progress,
      message: j.message,
      createdAt: j.createdAt,
      startedAt: j.startedAt || null,
      finishedAt: j.finishedAt || null,
      elapsedSec: typeof j.elapsedSec === 'number' ? j.elapsedSec : null,
      estimatedSec: typeof j.estimatedSec === 'number' ? j.estimatedSec : null,
      etaErrorSec: typeof j.etaErrorSec === 'number' ? j.etaErrorSec : null,
      promptId: j.promptId,
      error: j.error || null,
      result: res,
    };
  }

  broadcastQueue(type, extra = {}) {
    const payload = { type, jobs: this.list(), concurrency: this.getConcurrencyStatus(), ...extra };
    if (extra.activeJob) payload.activeJob = this.serializeJob(extra.activeJob);
    if (extra.job) payload.job = this.serializeJob(extra.job);
    this.broadcast(payload);
  }

  saveState(required = false) {
    try {
      if (this.stateReadError) throw Error(this.stateReadError);
      // A failed step can still be retried. Keep its completed inputs until the retry record is cleared.
      const retained = visibleJobs(this.jobs);
      const activeChains = new Set(retained.filter(j=>j.chainId && (['running','queued','paused_recovery'].includes(j.status)||j.status==='failed'&&j.spec)).map(j=>j.chainId));
      const outputs = [...this.chainOutputs].filter(([key])=>activeChains.has(key.split(':')[0]));
      const snapshot = {
        paused:!!this.paused,resumeAt:this.resumeAt,
        savedAt: new Date().toISOString(),
        jobs: retained.map((j) => {
          if ((j.status==='cancelled'&&(j.qutuTask||j.savedParts||j.uncertain))||j.status === 'failed'||j.status === 'queued' || j.status === 'running' || j.status === 'paused_recovery') {
            // Persist resumable spec without any huge compiled ComfyUI graph blobs
            const slimSpec = j.spec ? { ...j.spec } : null;
            if (slimSpec) {
              delete slimSpec.compiledPrompt;
              delete slimSpec.promptGraph;
            }
            return {
              ...this.serializeJob(j),live:undefined,segmented:j.segmented,endpoint:j.endpoint,uncertain:j.uncertain,qutuTask:j.qutuTask,qutuOrigin:j.qutuOrigin,
              channelFingerprint:j.channelFingerprint,
              spec: slimSpec,
            };
          }
          return this.serializeJob(j);
        }),
        chainOutputs: Object.fromEntries(outputs),
      };
      const tmp = `${this.persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot), 'utf8');
      fs.renameSync(tmp, this.persistPath);
      // Keep RAM aligned with the existing on-disk history window. A power plan
      // needs the identity of every job it observed until its final check.
      if(retained.length<this.jobs.length && !this.hasPowerPlan?.())this.jobs=retained;
      for (const key of this.chainOutputs.keys()) {
        if (!activeChains.has(key.split(':')[0])) this.chainOutputs.delete(key);
      }
      this.writeError = undefined;
    } catch {
      this.writeError=this.stateReadError || '队列写入失败，请检查剩余磁盘空间和数据目录权限。';
      if (required) throw Error(this.writeError);
    }
  }

  getRenderTargetLabel() {
    const rawName = this.comfyBridge?.remoteGpu?.name || '';
    const shortGpu = rawName && !/unknown|remote gpu/i.test(rawName)
      ? rawName.replace(/^NVIDIA\s+(GeForce\s+)?/i, '').trim()
      : '';
    if (this.comfyBridge?.mode === 'cloud') {
      const profileName = this.comfyBridge.getActiveProfile?.()?.name || '云端算力';
      return shortGpu ? `云端 ${shortGpu}` : `云端 (${profileName})`;
    }
    return shortGpu ? `本地 ${shortGpu}` : '本地 GPU';
  }

  resumeRecovered() {
    let count = 0;
    const previous = this.jobs;
    this.jobs = previous.map(j=>j.status==='paused_recovery'?{...j}:j);
    const targetLabel = this.getRenderTargetLabel();
    for (const j of this.jobs) {
      if (j.status === 'paused_recovery') {
        j.status = 'queued';
        j.progress = 0;
        j.message = j.qutuTask ? '已恢复排队，等待查询原订单…' :
          this.isApiJob(j) ? '已恢复排队，等待 API 执行…' : '已恢复排队，等待'+targetLabel+'渲染…';
        count += 1;
      }
    }
    try { this.saveState(true); } catch(err) { this.jobs=previous; throw err; }
    this.broadcastQueue('queue_update', { activeJob: this.activeJob });
    if (count > 0) this.pump();
    return { resumed: count, jobs: this.list() };
  }

  discardSegments(job){
    if(job?.segmented&&!this.upscaleRuns.has(job.id))void clearSegments(this.assetStore.mediaDir,job.id).catch(()=>{});
  }

  removeRecords(match) {
    const previous=this.jobs;
    const removed=previous.filter(match);
    const targets=new Set(removed);
    this.jobs=previous.filter(j=>!targets.has(j));
    try { this.saveState(true); } catch(err) { this.jobs=previous; throw err; }
    for (const job of removed) this.discardSegments(job);
    this.broadcastQueue('queue_update', { activeJob: this.activeJob });
    return { removed: removed.length, jobs: this.list() };
  }

  clearFinished() {
    return this.removeRecords(j=>['completed','failed','cancelled'].includes(j.status));
  }

  list() {
    return visibleJobs(this.jobs).map((j) => this.serializeJob(j,true));
  }

  normalizeSpec(spec) {
    return normalizedVideoSpec(spec, this.getApiProviderForJob({ spec }));
  }

  submittedSpec(spec) {
    const projectId=this.assetStore.currentProjectId?.();
    if (spec.projectId && projectId && spec.projectId!==projectId) throw Error('项目已切换，未提交任务。请刷新项目后重试。');
    return {...this.normalizeSpec(spec),projectId:projectId||spec.projectId};
  }

  commitJobs(created) {
    if(this.comfyBridge?.maintenance && created.some(j=>!isExternalApiPreset(j.spec?.modelPreset)))throw Error('正在维护 ComfyUI，请完成后再提交本地任务');
    if(!created.length) return;
    for(const job of created) if(this.isApiJob(job)){
      job.channelFingerprint=channelFingerprint(this.getApiProviderForJob(job));
    }
    const count=this.jobs.length;
    this.jobs.push(...created);
    try { this.saveState(true); } catch(err) { this.jobs.length=count; throw err; }
    this.disarm?.();
  }

  enqueue(jobSpec) {
    return this.enqueueBatch([jobSpec])[0];
  }

  enqueueBatch(specs) {
    const created=specs.map(jobSpec=>this.createJob(jobSpec));
    this.commitJobs(created);
    if (created.length) this.broadcastQueue('queue_update',{activeJob:created[0]});
    this.pump();
    return created.map(job=>this.serializeJob(job));
  }

  createJob(jobSpec) {
    const isApi = isExternalApiPreset(jobSpec?.modelPreset);
    const job = {
      id: `job-${uuidv4().slice(0, 8)}`,
      nodeId: jobSpec.nodeId,
      kind: jobSpec.kind || 'video',
      title: jobSpec.title || '未命名任务',
      status: 'queued',
      progress: 0,
      message: isApi ? '排队等待商业 API 并发执行…' : `排队等待${this.getRenderTargetLabel()}渲染…`,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      elapsedSec: null,
      promptId: null,
      spec: this.submittedSpec(jobSpec),
      result: null,
      error: null,
    };
    return job;
  }

  enqueueChain(steps = []) {
    const chainId = `chain-${uuidv4().slice(0, 8)}`;
    const created = [];
    steps.forEach((step, idx) => {
      const job = {
        id: `job-${uuidv4().slice(0, 8)}`,
        chainId,
        chainIndex: idx + 1,
        chainTotal: steps.length,
        nodeId: step.nodeId,
        kind: step.kind || 'video',
        title: step.title || `串行镜头 ${idx + 1}`,
        status: 'queued',
        progress: 0,
        message: `串行链路 ${idx + 1}/${steps.length} · 排队等待…`,
        createdAt: new Date().toISOString(),
        startedAt: null,
        finishedAt: null,
        elapsedSec: null,
        promptId: null,
        spec: this.submittedSpec(step),
        result: null,
        error: null,
      };
      created.push(job);
    });
    this.commitJobs(created);
    this.broadcastQueue('queue_update', { activeJob: this.activeJob || created[0] });
    this.pump();
    return { chainId, jobs: created.map((j) => this.serializeJob(j)) };
  }

  async cancel({ jobId, nodeId, cancelAll } = {}) {
    if(!cancelAll&&!jobId&&!nodeId)throw Error('请指定任务');
    if (!cancelAll && !jobId) {
      const targets = this.jobs.filter(j=>j.nodeId===nodeId && ['running','queued','paused_recovery'].includes(j.status));
      const canvases = new Set(targets.map(j=>JSON.stringify([j.spec?.projectId||j.projectId,j.spec?.canvasId||j.canvasId])));
      if (canvases.size > 1) throw Error('不同项目或画布存在同名节点，请按任务编号停止');
    }
    let interruptedRunning = false;
    const stopped=[];
    const abortedApi=[];
    for (const j of this.jobs) {
      if (!cancelAll) {
        if (jobId && j.id !== jobId) continue;
        if (!jobId && nodeId && j.nodeId !== nodeId) continue;
      }
      const run=this.upscaleRuns.get(j.id);
      if(j.status==='running' && run && (run.submitting || j.promptId)){
        run.stopRequested=true;
        j.message='正在停止超分，等待 ComfyUI 确认…';
        if(j.promptId)stopped.push(j);
        this.broadcastQueue('queue_update',{activeJob:j});
        continue;
      }
      if(j.promptId&&['queued','running','paused_recovery'].includes(j.status))stopped.push(j);
      if (j.status === 'queued' || j.status === 'paused_recovery') {
        if (this.waitingRetryJob === j.id) {
          clearTimeout(this.waitingRetry);
          this.waitingRetry = this.waitingRetryJob = null;
        }
        j.status = 'cancelled';
        j.finishedAt = new Date().toISOString();
        j.progress = 0;
        j.message = '已取消排队';
        this.broadcastQueue('job_cancelled', { job: j });
      } else if (j.status === 'running') {
        j.status = 'cancelled';
        j.progress = 0;
        j.finishedAt = new Date().toISOString();
        j.elapsedSec = calcElapsedSec(j.startedAt);
        this.upscaleRuns.get(j.id)?.controller.abort();
        this.comfyDownloads.get(j.id)?.abort();
        j.message = j.elapsedSec ? `已手动停止渲染 · 已运行 ${formatElapsedZh(j.elapsedSec)}` : '已手动停止渲染';
        interruptedRunning = true;
        if (this.runningApiJobs.has(j.id)) {
          if(!this.isLocalGpuApiJob(j)&&!j.qutuTask)j.uncertain=true;
          if(!this.isLocalGpuApiJob(j))j.message=j.qutuTask
            ? '已停止本地等待，云端可能仍在运行，可继续查询原订单'
            : '已停止本地等待，尚未收到订单号，请核对渠道记录';
          abortedApi.push(j.id);
        }
        if (this.activeJob && this.activeJob.id === j.id) {
          this.activeJob = null;
        }
        this.broadcastQueue('job_cancelled', { job: j });
      }
    }
    for (const id of abortedApi) {
      const ctrl = this.runningApiJobs.get(id);
      try { ctrl?.abort('user_cancelled'); } catch {}
    }
    this.saveState();
    this.broadcastQueue('queue_update', { activeJob: this.activeJob });
    await Promise.all(stopped.map(job=>this.stopEngine(job)));
    this.pump();
    const stopping=this.jobs.some(j=>j.status==='running' && this.upscaleRuns.get(j.id)?.stopRequested &&
      (cancelAll || (jobId?j.id===jobId:j.nodeId===nodeId)));
    return { ok: true, interruptedRunning, stopping, jobs: this.list() };
  }

  // A local cancel releases the canvas immediately. Confirm departure separately,
  // without preventing new submissions or issuing a second interrupt.
  observeStop(job, id, endpoint) {
    const bridge = this.comfyBridge;
    const current = () => this.jobs.includes(job) && job.status==='cancelled' && job.promptId===id;
    if (!current() || bridge.mode!=='local' || !endpoint || endpoint!==bridge.baseUrl || !bridge.engineQueue) return;
    const report = state => {
      if (current() && job.stopState !== state) {
        job.stopState = state;
        this.broadcastQueue('queue_update');
      }
    };
    report('requested');
    const until = Date.now() + 3600000;
    const poll = async () => {
      if (!current()) return;
      if (endpoint!==bridge.baseUrl || bridge.mode!=='local' || Date.now()>until) return report('unknown');
      const queue = await bridge.engineQueue().catch(()=>null);
      if (!current()) return;
      if (endpoint!==bridge.baseUrl || bridge.mode!=='local') return report('unknown');
      if (!queue) report('unknown');
      else if (queue.running.includes(id) || queue.pending.includes(id)) report('draining');
      else return report('released');
      setTimeout(poll,4000).unref();
    };
    setTimeout(poll,600).unref();
  }

  stopEngine(job) {
    if(!job?.promptId)return;
    const {promptId,endpoint}=job;
    this.observeStop(job,promptId,endpoint);
    const stop = Promise.resolve(this.interrupting)
      .then(() => this.comfyBridge.interrupt(promptId,endpoint))
      .then(sent=>{
        if(!sent)throw Error('未发出停止请求');
        if(job.status==='cancelled' && this.lastLocal?.id===promptId && this.comfyBridge.mode==='local'){
          this.cancelledModel = {...this.lastLocal, endpoint, at:Date.now()};
        }
        return true;
      })
      .catch(() => {
        if(this.upscaleRuns.get(job.id)?.stopRequested && job.promptId===promptId){
          job.message='引擎尚未确认停止，请重试停止超分';
          this.broadcastQueue('queue_update',{activeJob:job});
        }
        return false;
      })
      .finally(() => {
        if (this.interrupting !== stop) return;
        this.interrupting = null;
        this.pump();
      });
    this.interrupting = stop;
    return stop;
  }

  isChainReady(j) {
    if (!j.chainId) return true;
    return !this.jobs.some(
      (x) =>
        x.chainId === j.chainId &&
        x.chainIndex < j.chainIndex &&
        (['queued', 'running', 'paused_recovery'].includes(x.status)||this.runningApiJobs.has(x.id))
    );
  }

  computeEstimatedSec(next) {
    const jobKey = (j) => {
      const wl = j.spec
        ? JSON.stringify([j.spec.resolution, j.spec.aspect, j.spec.steps, j.spec.duration, j.spec.batchSize, j.spec.upscaleScale, j.spec.latentUpscale, j.spec.nativeAudio])
        : j.workload;
      return JSON.stringify([j.kind, j.spec?.modelPreset || j.modelPreset, j.spec?.mode || j.renderMode, wl]);
    };
    const k = jobKey(next);
    const samples = this.jobs
      .filter((j) => j.status === 'completed' && typeof j.elapsedSec === 'number' && j.elapsedSec > 0 && jobKey(j) === k)
      .map((j) => j.elapsedSec)
      .sort((a, b) => a - b);
    if (!samples.length) return null;
    const half = Math.floor(samples.length / 2);
    return Number(((samples[half] + samples[Math.floor((samples.length - 1) / 2)]) / 2).toFixed(1));
  }

  pump() {
    if (this.paused) return;

    // Lane 1: Local GPU serial lane (Local/Remote ComfyUI OR Local 127.0.0.1 Tela — strictly 1 at a time to prevent VRAM OOM!)
    if (!this.waitingRetry && !this.comfyRunning && !this.interrupting) {
      const nextLocal = this.jobs.find(
        (j) => j.status === 'queued' && (!this.isApiJob(j) || this.isLocalGpuApiJob(j)) && this.isChainReady(j)
      );
      if (nextLocal) {
        this.comfyRunning = true;
        this.activeJob = nextLocal;
        if (this.isLocalGpuApiJob(nextLocal)) {
          const ctrl = new AbortController();
          this.runningApiJobs.set(nextLocal.id, ctrl);
          nextLocal.status = 'running';
          nextLocal.startedAt = new Date().toISOString();
          nextLocal.finishedAt = null;
          nextLocal.elapsedSec = null;
          nextLocal.etaErrorSec = null;
          nextLocal.estimatedSec = this.computeEstimatedSec(nextLocal);
          nextLocal.indeterminate = true;
          nextLocal.progress = 0;
          nextLocal.stageAt = nextLocal.startedAt;
          nextLocal.message = '本机 Tela 极速引擎独占 GPU 准备中…';
          void this.runApiJob(nextLocal, ctrl, { ownsLocalGpuLock: true });
        } else {
          void this.runComfyJob(nextLocal);
        }
      }
    }

    // Lane 2: Remote / Cloud External API pool (1..8 concurrent slots, zero local GPU impact!)
    const maxApi = this.getApiConcurrencyLimit();
    const remoteRunningCount = () =>
      [...this.runningApiJobs.keys()].filter((id) => {
        const job = this.jobs.find((j) => j.id === id);
        return job && !this.isLocalGpuApiJob(job);
      }).length;

    while (remoteRunningCount() < maxApi) {
      const nextApi = this.jobs.find(
        (j) => j.status === 'queued' && this.isApiJob(j) && !this.isLocalGpuApiJob(j) && this.isChainReady(j)
      );
      if (!nextApi) break;
      const ctrl = new AbortController();
      this.runningApiJobs.set(nextApi.id, ctrl);
      nextApi.status = 'running';
      nextApi.startedAt = new Date().toISOString();
      nextApi.finishedAt = null;
      nextApi.elapsedSec = null;
      nextApi.etaErrorSec = null;
      nextApi.estimatedSec = this.computeEstimatedSec(nextApi);
      nextApi.indeterminate = true;
      nextApi.progress = 0;
      nextApi.stageAt = nextApi.startedAt;
      nextApi.message = `商业 API 并发执行中 (${remoteRunningCount()}/${maxApi})…`;
      void this.runApiJob(nextApi, ctrl, { ownsLocalGpuLock: false });
    }
  }

  async waitForLocalVlm(job) {
    if(localVlm.busy) {
      job.message='等待当前本地识图或文本任务结束…';
      this.broadcastQueue('queue_update',{activeJob:job});
      const until=Date.now()+120000;
      while(localVlm.busy && job.status==='running'){
        if(Date.now()>=until)throw Error('本地视觉语言模型仍忙，已保留正在执行的任务，请稍后重试');
        await new Promise(resolve=>setTimeout(resolve,250));
      }
    }
    if(job.status==='running')await localVlm.unload().catch(()=>{});
  }

  async runApiJob(next, abortCtrl, { ownsLocalGpuLock = false } = {}) {
    let resolvedProvider = null;
    try {
      this.saveState(true);
      this.broadcastQueue('queue_update', { activeJob: next });
      if (next.uncertain && !next.qutuTask && !ownsLocalGpuLock)
        throw Error('上次请求未收到订单号，请先核对渠道订单。没有重新提交。');
      if(!next.qutuTask && next.chainId && this.jobs.some(j=>j.chainId===next.chainId && j.chainIndex<next.chainIndex && j.uncertain && !j.qutuTask))
        throw Error('上游订单状态未知，本步骤未提交。请先核对上游任务。');
      const verifyChannel=provider=>{
        if(next.channelFingerprint && next.channelFingerprint!==channelFingerprint(provider))
          throw Error('排队期间渠道地址或协议已改变，未提交任务。请恢复原渠道后重试。');
      };
      verifyChannel(this.getApiProviderForJob(next));
      const spec = { ...(next.qutuTask ? next.spec : this.normalizeSpec(next.spec)) };
      if (ownsLocalGpuLock) {
        await this.waitForLocalVlm(next);
        if(abortCtrl.signal.aborted)return;
        if (this.comfyBridge?.mode !== 'cloud' && this.comfyBridge?.connected) {
          const endpoint=this.comfyBridge.baseUrl;
          const state=await this.comfyBridge.engineQueue?.().catch(()=>null);
          if(!state||state.running.length||state.pending.length||this.comfyBridge.mode==='cloud'||endpoint!==this.comfyBridge.baseUrl)
            throw Error('本机 ComfyUI 尚未确认空闲，未启动 Tela。请稍后重试');
          if(abortCtrl.signal.aborted)return;
          await this.comfyBridge.freeVram({ unloadModels: true, freeMemory: true }).catch(() => {});
        }
      }
      if (next.qutuTask) {
        // Existing remote jobs need no local inputs when resuming a poll or download.
      } else if (next.chainId && Array.isArray(spec.chainInputs)) {
        const qutu=spec.kind==='video'&&isQutuVideo(this.getApiProviderForJob(next),parseExternalApiPreset(spec.modelPreset)?.modelId);
        resolveChainInputs(spec, (id) => this.chainOutputs.get(next.chainId + ':' + id),qutu);
      } else if (Array.isArray(spec.dependsOnNodeIds) && spec.dependsOnNodeIds.length > 0) {
        const refs = [...(spec.refImageUrls || [])];
        for (const depId of spec.dependsOnNodeIds) {
          const out = this.chainOutputs.get(next.chainId ? next.chainId + ':' + depId : depId);
          if (!out) throw Error('上游任务未成功生成，已停止本节点，请检查上游并重新提交');
          if (out.kind === 'image' && out.url) {
            if (!spec.firstFrameUrl) spec.firstFrameUrl = out.url;
            if (!refs.includes(out.url)) refs.push(out.url);
          } else if (out.kind === 'video' && out.lastFrameUrl) {
            if (!spec.firstFrameUrl) spec.firstFrameUrl = out.lastFrameUrl;
            if (!refs.includes(out.lastFrameUrl)) refs.push(out.lastFrameUrl);
            if (spec.mode === 't2v') spec.mode = 'i2v';
          }
        }
        spec.refImageUrls = refs;
      }

      const parsed = parseExternalApiPreset(spec.modelPreset);
      if (!parsed) throw new Error(`无效的外部模型标识: ${spec.modelPreset}`);
      const cfg = this.assetStore.getMediaApiConfig();
      const provider = cfg.providers.find((p) => p.id === parsed.providerId);
      verifyChannel(provider);
      resolvedProvider = provider;
      if (!provider) throw new Error('未找到对应的外部 API / Tela 渠道配置，请先在左侧「商业 API」中添加');

      if (next.qutuTask && new URL(provider.baseUrl).origin !== (next.qutuOrigin || 'https://api.qutu.ltd')) {
        throw Error('此订单来自另一个站点，请恢复原渠道后查询。未重新提交');
      }
      if (abortCtrl.signal.aborted) return;
      const primary = await executeMediaApiJob({
        remoteTask: next.qutuTask,
        onUncertainOrder: () => { next.uncertain=true; },
        onRemoteTask: id => {
          next.qutuTask=id;
          next.uncertain=false;
          next.downloadReady=false;
          next.qutuOrigin=id ? new URL(provider.baseUrl).origin : undefined;
          this.saveState();
        },
        provider,
        modelId: parsed.modelId,
        spec,
        assetStore: this.assetStore,
        signal: abortCtrl.signal,
        onProgress: (progress, message) => {
          if (next.status !== 'running') return;
          const measured=Number.isFinite(progress) && progress>=0 && progress<100;
          const value=measured ? progress : 0;
          if (next.progress!==value || next.message!==message) next.stageAt=new Date().toISOString();
          next.indeterminate = !measured;
          next.progress = value;
          if(next.qutuTask && /下载|保存.*(?:视频|图片)/.test(message||'')&&!next.downloadReady){
            next.downloadReady=true;
            this.saveState();
          }
          if (message) next.message = message;
          this.broadcastQueue('queue_update', { activeJob: next });
        },
      });
      // A direct response without an order ID may already have been billed. A later
      // local storage error must never turn this into an unguarded re-submission.
      if(!next.qutuTask&&!ownsLocalGpuLock)next.uncertain=true;
      if (next.status === 'cancelled' || abortCtrl.signal.aborted) {
        this.saveState();
        return;
      }

      let mediaMeta = null;
      let lastFrameUrl = null;
      if (primary.mediaType === 'video') {
        try {
          mediaMeta = primary.mediaMeta || await probeMedia(primary.fullPath);
          const lf = await extractLastFrame(primary.fullPath, this.assetStore.mediaDir);
          lastFrameUrl = `/media/${lf.filename}`;
        } catch {
          // non-fatal
        }
      } else if (primary.width > 0 && primary.height > 0) {
        mediaMeta = { width: primary.width, height: primary.height };
      }

      const resLabel = mediaMeta?.width ? `${mediaMeta.width}×${mediaMeta.height}` : (spec.resolution || 'API');
      const engineLabel = `${provider.name} · ${parsed.modelId}`;
      if (next.status === 'cancelled' || abortCtrl.signal.aborted) return;
      const savedAsset = this.assetStore.addAsset({
        projectId: spec.projectId,
        shotTags:spec.shotTags,recipeId:next.id, sourceNodeId:next.nodeId, sourceCanvasId:spec.canvasId,
        projectName: spec.projectName,
        name: `${next.title} · ${resLabel}`,
        type: primary.mediaType,
        url: primary.url,
        lastFrameUrl,
        generation:generationSummary(spec),
        source: `api:${provider.protocol}`,
        prompt: spec.prompt,
        resolution: resLabel,
        duration: mediaMeta?.duration || Number(spec.duration || 0),
        hasAudio: Boolean(mediaMeta?.hasAudio),
      });

      if (next.status === 'cancelled' || abortCtrl.signal.aborted) return;
      next.uncertain=false;
      next.status = 'completed';
      next.indeterminate = false;
      next.progress = 100;
      next.finishedAt = new Date().toISOString();
      next.elapsedSec = calcElapsedSec(next.startedAt);
      next.etaErrorSec =
        typeof next.estimatedSec === 'number' && typeof next.elapsedSec === 'number'
          ? Number((next.elapsedSec - next.estimatedSec).toFixed(1))
          : null;
      next.message = next.elapsedSec
        ? `商业 API 完成 (${parsed.modelId}) · 耗时 ${formatElapsedZh(next.elapsedSec)}`
        : `商业 API 完成 (${parsed.modelId})`;
      next.result = {
        outputs: [{ url: primary.url, nodeId: 'api', mediaType: primary.mediaType }],
        url: primary.url,
        lastFrameUrl,
        sourceMediaUrl: spec.sourceMediaUrl || spec.firstFrameUrl || null,
        asset: savedAsset,
        meta: {
          width: mediaMeta?.width || 0,
          height: mediaMeta?.height || 0,
          durationSec: mediaMeta?.duration || Number(spec.duration || 0),
          engine: engineLabel,
        },
        mediaMeta,
      };
      if (next.nodeId && next.chainId) {
        this.chainOutputs.set(next.chainId + ':' + next.nodeId, { url: primary.url, lastFrameUrl, kind: next.kind });
      }
      this.saveState();
      this.broadcastQueue('job_completed', { job: next });
    } catch (err) {
      if (next.status === 'cancelled' || abortCtrl.signal.aborted) {
        this.saveState();
        this.broadcastQueue('job_cancelled', { job: next });
      } else {
        next.status = 'failed';
        next.finishedAt = new Date().toISOString();
        next.elapsedSec = calcElapsedSec(next.startedAt);
        next.error = (err?.message || String(err)) + (next.qutuTask?' · 订单已保留，可继续查询或下载，无需重新生成':
          next.uncertain?' · 未确认是否已扣费，请先核对渠道订单':'');
        next.message = next.error;
        this.saveState();
        this.broadcastQueue('job_failed', { job: next });
      }
    } finally {
      if (ownsLocalGpuLock) {
        const nextIsAlsoLocalTela = this.jobs.some((j) => j.status === 'queued' && this.isLocalGpuApiJob(j));
        if (resolvedProvider && !nextIsAlsoLocalTela && next.spec?.autoFreeVram !== false) {
          await freeTelaVram(resolvedProvider).catch(() => {});
        }
        this.comfyRunning = false;
        if (this.activeJob && this.activeJob.id === next.id) this.activeJob = null;
      }
      if (this.runningApiJobs.get(next.id)===abortCtrl) this.runningApiJobs.delete(next.id);
      queueMicrotask(()=>this.pump());
    }
  }

  async clearStoppedVideoCache(job,endpoint,lastPromptId){
    const bridge=this.comfyBridge;
    const policy=this.assetStore.getCacheSettings?.();
    if(!lastPromptId || bridge.mode==='cloud' || !policy?.autoClearAfterVideo || job.spec?.autoFreeVram===false)return;
    // execution_interrupted can arrive just before the prompt leaves queue_running.
    for(let attempt=0;attempt<4;attempt++){
      if(attempt)await new Promise(resolve=>setTimeout(resolve,250));
      if(bridge.baseUrl!==endpoint || this.jobs.some(j=>j.id!==job.id && ['running','queued'].includes(j.status)))return;
      const q=await bridge.engineQueue();
      if(q.pending.length || q.running.some(id=>id!==lastPromptId))return;
      if(!q.running.length){
        const options={unloadModels:Boolean(policy.unloadModelsOnClear),freeMemory:true};
        const requested=await bridge.freeVram(options);
        // The first GC can still see the just-interrupted decoder's tensors.
        // Recheck both queues before a second sweep, without holding up subsequent jobs.
        if(requested && options.unloadModels){
          setTimeout(async()=>{
            try{
              if(bridge.baseUrl!==endpoint || bridge.mode==='cloud' || bridge.engineBusy ||
                 this.jobs.some(j=>['running','queued'].includes(j.status)))return;
              const state=await bridge.engineQueue();
              if(!state.running.length && !state.pending.length && !bridge.engineBusy && bridge.baseUrl===endpoint &&
                 !this.jobs.some(j=>['running','queued'].includes(j.status)))await bridge.freeVram(options);
            }catch{} // Disconnection during idle cleanup should not change the job result.
          },2500).unref();
        }
        return;
      }
    }
  }

  async runVideoWindows(job,spec,compiled,source){
    const bridge=this.comfyBridge;
    const endpoint=bridge.baseUrl;
    if(bridge.segmentEndpoint)throw Error('上一条视频超分尚未结束');
    bridge.segmentEndpoint=endpoint;
    const run={controller:new AbortController()};
    this.upscaleRuns.set(job.id,run);
    const {signal}=run.controller;
    const id='vsr_'+uuidv4();
    const managed=bridge.mode!=='cloud' && bridge.activeChild?.exitCode===null && bridge.projectRoot;
    const onProgress=(p,message)=>{
      if(job.status!=='running')return;
      if(p>job.progress)job.stageAt=new Date().toISOString();
      job.progress=Math.max(job.progress,Math.min(98,p));
      job.message=message;
      this.broadcastQueue('queue_update',{activeJob:job});
    };
    try{
      return await segmentedVideo({source,mediaDir:this.assetStore.mediaDir,signal,
        jobId:job.id,identity:[spec.modelPreset,spec.creativity,spec.colorCorrection,spec.workflowControls,compiled.meta?.unetFile],
        onCheckpoint:count=>{job.savedParts=count;this.saveState();},
        scale:spec.upscaleScale,gpu:bridge.remoteGpu,onProgress,mode:spec.mode,
        release:()=>bridge.freeVram({unloadModels:true,freeMemory:true}).catch(()=>{}),
        render:async({input,work,stage,tiledDecode})=>{
          signal.throwIfAborted();
          if(bridge.baseUrl!==endpoint)throw Error('超分期间引擎地址发生变化，请重新提交');
          run.stage=stage;
          run.detail='';
          if(!bridge.connected)await bridge.probe(endpoint);
          signal.throwIfAborted();
          if(bridge.baseUrl!==endpoint)throw Error('超分期间引擎地址发生变化，已停止发送片段');
          const name=await bridge.uploadFileToComfy(input);
          try {
            signal.throwIfAborted();
            const graph=structuredClone(compiled.prompt);
            for(const node of Object.values(graph)){
              if(node.class_type==='LoadVideo')node.inputs.file=name;
              if(node.class_type==='SaveVideo')node.inputs.filename_prefix='LibTV-H3/'+id+'/part';
              if(node.class_type==='CreateVideo')delete node.inputs.audio;
              if(node.class_type==='KandinskyVideoSRUpscale' && tiledDecode)node.inputs.stitch='pixels';
            }
            run.submitting=true;
            const result=await bridge.queueAndWait(graph,{downloadDir:work,segment:true,onPromptId:pid=>{
              run.submitting=false;
              run.lastPromptId=pid;
              job.promptId=pid;
              job.endpoint=endpoint;
              this.saveState();
              if(run.stopRequested)this.stopEngine(job);
              else stage(0,tiledDecode?'已提交 · 分块解码':'已提交至 ComfyUI');
            }});
            if(run.stopRequested)throw Error('已停止超分');
            const video=result.files.find(f=>f.mediaType==='video');
            if(!video)throw Error('ComfyUI 未返回超分视频片段');
            return video.fullPath;
          }catch(error){
            // Preserve an unknown engine state through segmentedVideo's abort check.
            if(run.submitting && (error.name==='TimeoutError' || error.name==='TypeError' || error.name==='SyntaxError')){
              error=Object.assign(Error('未收到超分任务编号，请先核对 ComfyUI 队列，避免重复提交'),{unconfirmed:true});
            }
            if(run.stopRequested)run.controller.abort(error);
            throw error;
          }finally{
            run.submitting=false;
            job.promptId=null;
            if(managed && /^libtv_[0-9a-f]{8}\.mp4$/.test(name))
              await fs.promises.unlink(path.join(managed,'data','comfy_input',name)).catch(()=>{});
          }
        }});
    }catch(error){
      if(run.stopRequested && !error.unconfirmed){
        job.status='cancelled';
        job.progress=0;
        job.finishedAt=new Date().toISOString();
        job.elapsedSec=calcElapsedSec(job.startedAt);
        job.message='已停止超分';
      }
      if(!error.unconfirmed)await this.clearStoppedVideoCache(job,endpoint,run.lastPromptId).catch(()=>{});
      throw error;
    }finally{
      this.upscaleRuns.delete(job.id);
      bridge.segmentEndpoint=null;
      if(managed)await fs.promises.rm(path.join(managed,'data','comfy_output','LibTV-H3',id),{recursive:true,force:true}).catch(()=>{});
    }
  }

  async clearAfterRender(job,spec) {
    const bridge=this.comfyBridge, endpoint=bridge.baseUrl;
    const policy=this.assetStore.getCacheSettings?.() ?? {autoClearAfterVideo:true};
    if(spec.autoFreeVram===false||!policy.autoClearAfterVideo)return;
    // Both local and cloud ComfyUI may be shared. Recheck the queue after the request:
    // another job can arrive during the network round trip.
    const moreWork=()=>!this.paused && !!spec.modelPreset && this.jobs.find(j=>
      j.status==='queued' && (!this.isApiJob(j)||this.isLocalGpuApiJob(j)) && this.isChainReady(j)
    )?.spec?.modelPreset===spec.modelPreset;
    if(moreWork())return;
    if(bridge.engineQueue){
      const state=await bridge.engineQueue();
      if(state.running.length||state.pending.length||bridge.baseUrl!==endpoint||moreWork())return;
    }
    const unloadModels=bridge.mode==='cloud'&&this.assetStore.smallGpu
      ? Boolean(this.assetStore.db?.cacheSettings?.unloadModelsOnClear)
      : Boolean(policy.unloadModelsOnClear);
    const cleared=await bridge.freeVram({unloadModels,freeMemory:true});
    if(bridge.mode!=='cloud' && !localVlm.busy)await localVlm.unload().catch(()=>{});
    if(cleared===true && this.jobs.includes(job)){
      job.message+=unloadModels?' · 已请求卸载模型并清缓存':' · 已请求清理缓存';
      this.broadcastQueue('queue_update');
    }
  }

  async runComfyJob(next) {
    let submitted=false,releaseEngine;
    const endPeak=measurePeak(next,this.comfyBridge)
    next.status = 'running';
    next.startedAt = new Date().toISOString();
    next.finishedAt = null;
    next.elapsedSec = null;
    next.etaErrorSec = null;
    next.estimatedSec = this.computeEstimatedSec(next);
    next.stageAt=new Date().toISOString();
    next.live = undefined;
    next.indeterminate = true;
    next.progress = 0;
    next.message = this.comfyBridge?.mode === 'cloud' ? '校验云端 ComfyUI 与模型状态…' : '校验本地 ComfyUI 与模型状态…';
    try {
      this.saveState(true);
      this.broadcastQueue('queue_update', { activeJob: next });
      // Unload local Qwen2.5-VL and park local Tela VRAM before ComfyUI renders so local GPU gets full VRAM!
      if (this.comfyBridge?.mode !== 'cloud') {
        await this.waitForLocalVlm(next);
        if(next.status==='cancelled')return;
        await freeLocalTelaProviders(this.assetStore).catch(() => {});
      }

      const probe = await this.comfyBridge.probe();
      if (!probe.connected) {
        throw new Error(
          this.comfyBridge?.mode === 'cloud'
            ? `云端 ComfyUI (${this.comfyBridge.baseUrl}) 未连通，请在左侧「云端算力」检查实例状态或切换算力节点。`
            : '本地 ComfyUI 服务尚未启动，请点击顶部「启动 ComfyUI」或运行一键启动脚本。'
        );
      }
      if (next.status === 'cancelled') return;

      releaseEngine=this.comfyBridge.beginEngineUse?.();
      const recordDir=path.join(this.assetStore.dataDir,'recipes');
      fs.mkdirSync(recordDir,{recursive:true});
      const recipe=path.join(recordDir,path.basename(next.id)+'.json');
      let compiled,skillCompileInfo=null,segmentSource;
      const videoUpscale=next.kind==='video' && ['upscale_seedvr2','upscale_kandinsky','upscale_relayvsr'].includes(next.spec.mode);
      const spec = { ...this.normalizeSpec(next.spec) };
      // A recovered segment is never a complete video. Rebuild the windows on manual recovery.
      if(videoUpscale && next.segmented){
        if(next.promptId && next.endpoint===this.comfyBridge.baseUrl){
          const status=await this.comfyBridge.locate(next.promptId);
          if(['queued','pending','running'].includes(status))throw Error('上次超分片段仍在引擎中，请等待其结束后重试');
        }
        next.promptId=null;
        next.uncertain=false;
      }
      if(next.uncertain){next.uncertain=false;throw Error('上次提交没有任务编号，请核对原引擎队列后手动重试')}
      if(next.promptId){
        if(!next.endpoint){next.promptId=null;throw Error('旧任务未记录引擎地址，请核对原队列后手动重试')}
        if(next.endpoint!==this.comfyBridge.baseUrl)throw Error('原任务端点未知或已切换，未重复提交。确认后可重试');
        const state=await this.comfyBridge.locate(next.promptId);
        if(state==='missing'||state==='error')throw Error('引擎中任务已失败或不存在，未自动重复提交，可手动重试');
        const archived=JSON.parse(fs.readFileSync(recipe,'utf8'));
        compiled=archived.compiled;
        Object.assign(spec,archived.spec);
      }else{

      // Dynamic Chain Dependency Resolution: inject newly rendered upstream Image or Video Last-Frame automatically!
      if (next.chainId && Array.isArray(spec.chainInputs)) {
        resolveChainInputs(spec,id => this.chainOutputs.get(next.chainId + ':' + id));
      } else if (Array.isArray(spec.dependsOnNodeIds) && spec.dependsOnNodeIds.length > 0) {
        const refs = [...(spec.refImageUrls || [])];
        for (const depId of spec.dependsOnNodeIds) {
          const out = this.chainOutputs.get(next.chainId ? next.chainId + ':' + depId : depId);
          if (!out) throw Error('上游任务未成功生成，已停止本节点，请检查上游并重新提交');
          if (spec.mode === 'upscale_seedvr2' || spec.mode === 'upscale_kandinsky' || spec.mode === 'upscale_relayvsr') {
            if (out.url && out.kind === next.kind) spec.sourceMediaUrl = out.url;
          } else if (out.kind === 'image' && out.url) {
            if (!spec.firstFrameUrl) spec.firstFrameUrl = out.url;
            if (!refs.includes(out.url)) refs.push(out.url);
          } else if (out.kind === 'video') {
            if(!spec.refVideoUrl)spec.refVideoUrl=out.url;
            if(!out.lastFrameUrl)continue;
            if (!spec.firstFrameUrl) spec.firstFrameUrl = out.lastFrameUrl;
            if (!refs.includes(out.lastFrameUrl)) refs.push(out.lastFrameUrl);
            if (spec.mode === 't2v') spec.mode = 'i2v';
          }
        }
        spec.refImageUrls = refs;
      }
      let firstFrameComfyName = null;
      let lastFrameComfyName = null;
      const refImageComfyNames = [];
      let refAudioComfyName = null;
      let sourceComfyName = null;
      let depthMapComfyName = null;
      let controlImageComfyName = null;

      // Multiple ports can reference the very same file. Preserve every slot
      // but reuse the upload within this job only, never across engines or jobs.
      const uploaded=new Map();
      const upload=async file=>{
        if(next.status==='cancelled')throw Error('任务已取消');
        if(!uploaded.has(file))uploaded.set(file,await this.comfyBridge.uploadFileToComfy(file));
        return uploaded.get(file);
      };

      // Upload source media for upscale modes (SeedVR2 / Kandinsky SR / RelayVSR)
      if (spec.mode === 'upscale_seedvr2' || spec.mode === 'upscale_kandinsky' || spec.mode === 'upscale_relayvsr') {
        const srcUrl = videoUpscale ? spec.sourceMediaUrl || spec.refVideoUrl : spec.sourceMediaUrl || spec.firstFrameUrl || (spec.refImageUrls || [])[0];
        if (srcUrl) {
          const p = this.assetStore.resolveMediaPath(srcUrl);
          if (p) {
            next.progress = 0;
            next.message = '正在上传源素材至本地 ComfyUI 超分引擎…';
            this.broadcastQueue('queue_update', { activeJob: next });
            if(videoUpscale){
              segmentSource=p;
              sourceComfyName='segment.mp4';
              next.segmented=true;
              spec.seed??=Math.floor(Math.random()*1e9);
              spec.upscaleScale=spec.mode!=='upscale_relayvsr' && Number(spec.upscaleScale)===4?4:2;
            }else sourceComfyName = await upload(p);
            spec.sourceMediaUrl = srcUrl;
          }
        }
        if(!sourceComfyName) throw Error('未找到超分源文件，请重新上传或连接源素材');
      } else {
        const uploadControlFitted = async (localPath) => {
          if (typeof this.comfyBridge.uploadBufferToComfy === 'function') {
            try {
              const [targetW, targetH] = resolveDimensions(
                spec.aspect || (next.kind === 'image' ? '1:1' : '16:9'),
                spec.resolution || (next.kind === 'video' ? '544P' : '1K')
              );
              const fitted = await fitControlImageToAspect(localPath, targetW, targetH);
              return await this.comfyBridge.uploadBufferToComfy(fitted.buffer, '.png');
            } catch {
              // Fallback to raw file upload if sharp cannot decode or bridge mock differs
            }
          }
          return upload(localPath);
        };
        if (spec.depthMapUrl) {
          const p = this.assetStore.resolveMediaPath(spec.depthMapUrl);
          if (p) depthMapComfyName = await uploadControlFitted(p);
        }
        if (spec.controlImageUrl) {
          const p = this.assetStore.resolveMediaPath(spec.controlImageUrl);
          if (p) controlImageComfyName = await uploadControlFitted(p);
        }
        if (spec.firstFrameUrl) {
          const p = this.assetStore.resolveMediaPath(spec.firstFrameUrl);
          if (p) firstFrameComfyName = await upload(p);
        }
        if (spec.lastFrameUrl) {
          const p = this.assetStore.resolveMediaPath(spec.lastFrameUrl);
          if (p) lastFrameComfyName = await upload(p);
        }
        for (const u of spec.refImageUrls || []) {
          const p = this.assetStore.resolveMediaPath(u);
          if(!p&&spec.modelPreset?.startsWith('custom:'))throw Error('参考图文件不存在，请核对连线和资产目录');
          if (p) refImageComfyNames.push(await upload(p));
        }
        if (spec.refAudioUrl) {
          const p = this.assetStore.resolveMediaPath(spec.refAudioUrl);
          if (p) refAudioComfyName = await upload(p);
        }
      }

      if (next.status === 'cancelled') return;

      // Apply connected upstream Skill nodes (prompt rules + LLM rewrite + LoRA/CFG/Steps/Shift overrides)
      let effectiveSpec = { ...spec };

      if (!videoUpscale && this.skillManager && Array.isArray(spec.skillRefs) && spec.skillRefs.length > 0) {
        next.progress = 0;
        next.message = `正在注入 ${spec.skillRefs.length} 个 Skill 技能规则…`;
        this.broadcastQueue('queue_update', { activeJob: next });
        const compiledSkills = await this.skillManager.compileForGeneration({
          basePrompt: spec.prompt || '',
          negativePrompt: spec.negativePrompt || '',
          kind: next.kind,
          mode: spec.mode || (next.kind === 'image' ? 't2i' : 't2v'),
          duration: Number(spec.duration || 5),
          refImageCount: refImageComfyNames.length,
          skillRefs: spec.skillRefs,
          llmConfig: this.assetStore.getLlmConfig(),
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
        skillCompileInfo = {
          appliedSkills: compiledSkills.appliedSkills,
          compilerMode: compiledSkills.compilerMode,
          compiledPrompt: compiledSkills.prompt,
        };
        // CRITICAL: Skill LLM rewrite may have loaded local Qwen2.5-VL (~7.5GB VRAM)!
        // Immediately unload VLM from VRAM BEFORE ComfyUI starts MiniMax H3 so GPU has full 16GB!
        if(this.comfyBridge.mode!=='cloud')await this.waitForLocalVlm(next);
      }

      if (next.status === 'cancelled') return;

      const isCustomWorkflow =
        this.customWorkflowStore &&
        !effectiveSpec.mode?.startsWith('upscale_') &&
        typeof effectiveSpec.modelPreset === 'string' &&
        effectiveSpec.modelPreset.startsWith('custom:');

      delete effectiveSpec.h3ContextComfyName;
      if(effectiveSpec.h3ContextUrl){
        if(this.comfyBridge.mode!=='local'||next.kind!=='video'||!effectiveSpec.modelPreset?.startsWith('h3-')||
           !['t2v','ref2va'].includes(effectiveSpec.mode))throw Error('片段续接仅支持本地 H3 多图参考或文生视频');
        const source=this.assetStore.resolveMediaPath(effectiveSpec.h3ContextUrl);
        if(!source)throw Error('H3 续接找不到上一段视频，请先生成或恢复上一段');
        next.message='H3 续接 · 提取上段末尾 22 帧';
        this.broadcastQueue('queue_update',{activeJob:next});
        const clip=await h3ContextClip(source);
        if(next.status==='cancelled')return;
        effectiveSpec.h3ContextComfyName=await this.comfyBridge.uploadBufferToComfy(clip,'.mp4');
      }

      compiled = isCustomWorkflow
        ? this.customWorkflowStore.buildPrompt(
            effectiveSpec.modelPreset,
            {
              ...effectiveSpec,
              firstFrameComfyName,
              lastFrameComfyName,
              refImageComfyNames,
              refAudioComfyName,
            },
            this.comfyBridge.availableModels
          )
        : next.kind === 'image'
          ? buildImageApiPrompt({ ...effectiveSpec, refImageComfyNames, sourceComfyName, depthMapComfyName }, this.comfyBridge.availableModels)
          : buildVideoApiPrompt(
              { ...effectiveSpec, firstFrameComfyName, lastFrameComfyName, refImageComfyNames, refAudioComfyName, sourceComfyName, controlImageComfyName: controlImageComfyName || depthMapComfyName },
              this.comfyBridge.availableModels
            );
      if(!videoUpscale)applyControls(compiled,effectiveSpec);
      if(!videoUpscale&&!isCustomWorkflow)applyPorts(compiled.prompt,effectiveSpec);
      if(isCustomWorkflow){
        let refVideoComfyName;
        if(Object.values(spec.workflowControls?.values||{}).includes('video')&&spec.refVideoUrl?.startsWith('/media/')){
          const file=this.assetStore.resolveMediaPath(spec.refVideoUrl);
          if(file)refVideoComfyName=await upload(file);
        }
        applyPorts(compiled.prompt,{...effectiveSpec,firstFrameComfyName,lastFrameComfyName,refImageComfyNames,refAudioComfyName,refVideoComfyName,depthMapComfyName,controlImageComfyName,requirePorts:true});
        const report=await inspectGraph(compiled.prompt,this.comfyBridge);
        if(report.errors.length){
          const preErr=Error('本地预检未通过 · '+report.errors.join('；'));
          if(report.missingModels?.length)preErr.missingModels=resolvePreflightMissingModels(report.missingModels);
          throw preErr;
        }
      }
      if(!isCustomWorkflow && this.comfyBridge.connected && this.comfyBridge.mode!=='cloud' && typeof this.comfyBridge.getRequestHeaders==='function'){
        next.message='本地预检 · 核对模型和节点…';
        this.broadcastQueue('queue_update',{activeJob:next});
        const report=await inspectGraph(compiled.prompt,this.comfyBridge);
        // Only definite missing dependencies block a built-in graph. Some extensions use dynamic aliases.
        const failures=report.errors.filter(x=>/缺少节点|未找到上游|模型未匹配/.test(x));
        if(failures.length){
          const preErr=Error('本地预检未通过 · '+failures.join('；'));
          if(report.missingModels?.length)preErr.missingModels=resolvePreflightMissingModels(report.missingModels);
          throw preErr;
        }
      }
      if (skillCompileInfo) {
        compiled.meta.appliedSkills = skillCompileInfo.appliedSkills;
        compiled.meta.skillCompiler = skillCompileInfo.compilerMode;
        compiled.meta.compiledPromptText = skillCompileInfo.compiledPrompt;
      }

      fs.writeFileSync(recipe+'.tmp',JSON.stringify({compiled,spec}));
      fs.renameSync(recipe+'.tmp',recipe);
      }
      const model = modelIdentity(compiled.prompt);
      const previous = this.cancelledModel;
      this.cancelledModel = undefined;
      if (!segmentSource && !next.promptId && previous && model.guanlan) {
        const endpoint = this.comfyBridge.baseUrl;
        await prepareGuanlan({
          bridge:this.comfyBridge, previous, model,
          policy:()=>this.assetStore.getCacheSettings?.(),
          current:()=>next.status==='running' && this.comfyBridge.baseUrl===endpoint,
          notify:message=>{
            next.message=message;
            next.stageAt=new Date().toISOString();
            this.broadcastQueue('queue_update',{activeJob:next});
          },
        });
        if (next.status==='cancelled') return;
        if (endpoint!==this.comfyBridge.baseUrl) throw Error('换模期间引擎地址已切换，未提交任务');
      }
      const skillSuffix = skillCompileInfo?.appliedSkills?.length
        ? ` · Skill×${skillCompileInfo.appliedSkills.length}`
        : '';
      const loraSuffix = compiled.meta.appliedLoras?.length
        ? ` · LoRA×${compiled.meta.appliedLoras.length}`
        : '';
      next.indeterminate = !segmentSource;
      next.progress = segmentSource ? 12 : 0;
      next.stageAt = new Date().toISOString();
      next.message = segmentSource?'正在规划超分片段…':`等待 ComfyUI 回报 (${compiled.meta.engine || '工作流'}${loraSuffix}${skillSuffix} · ${compiled.meta.width}×${compiled.meta.height}, ${compiled.meta.steps}步)…`;
      this.broadcastQueue('queue_update', { activeJob: next });

      // No artificial hard timeout cutoff: let slow/long renders finish unless the user manually clicks Stop
      if (next.status === 'cancelled') return;
      submitted=true
      const download=segmentSource ? null : new AbortController();
      if(download)this.comfyDownloads.set(next.id,download);
      const execRes = segmentSource
        ? await this.runVideoWindows(next,spec,compiled,segmentSource)
        : await this.comfyBridge.queueAndWait(compiled.prompt, {
        timeoutMs: 0,resumeId:next.promptId,signal:download.signal,
        onPromptId: (pid) => {
          next.promptId = pid;
          this.lastLocal = this.comfyBridge.mode==='local' ? {id:pid,primary:model.primary,auto:spec.autoFreeVram!==false} : undefined;
          next.endpoint=this.comfyBridge.baseUrl;
          this.broadcastQueue("queue_update",{activeJob:next});
          this.saveState();
          if (next.status === 'cancelled') {
            // The engine accepted the submission after cancellation was requested.
            this.stopEngine(next);
            throw Error('已取消提交');
          }
        },
      });
      if (next.status === 'cancelled') return;

      if(segmentSource){
        Object.assign(compiled.meta,execRes.meta);
        spec.duration=execRes.meta.durationSec;
        spec.resolution=execRes.meta.width+'×'+execRes.meta.height;
        Object.assign(next.spec,{duration:spec.duration,resolution:spec.resolution});
        fs.writeFileSync(recipe+'.tmp',JSON.stringify({compiled,spec}));
        fs.renameSync(recipe+'.tmp',recipe);
      }
      if(!segmentSource) this.comfyBridge.onStageUpdate?.(next.promptId,outputPhase('store','写入本地素材库…'));
      const outputs=execRes.files.filter(f=>f.itemType==='output');
      const files=outputs.length?outputs:execRes.files;
      const primary = files.find(f=>f.nodeId===(spec.workflowControls?.values?.$output||spec.outputNode))||files.find(f=>f.mediaType===next.kind)||files[0];
      if (!primary) throw new Error('ComfyUI 已完成执行但未返回可读取的输出文件');

      let mediaMeta = null;
      let lastFrameUrl = null;
      if (primary.mediaType === 'video') {
        try {
          mediaMeta = primary.mediaMeta || await probeMedia(primary.fullPath);
          if(next.status==='cancelled')return;
          const lf = await extractLastFrame(primary.fullPath, this.assetStore.mediaDir);
          lastFrameUrl = `/media/${lf.filename}`;
        } catch {
          // non-fatal
        }
      } else if (primary.mediaType === 'image' && primary.width > 0 && primary.height > 0) {
        mediaMeta = { width: primary.width, height: primary.height };
      }

      const resLabel = mediaMeta?.width
        ? `${mediaMeta.width}×${mediaMeta.height}`
        : `${compiled.meta.width}×${compiled.meta.height}`;

      if(next.status==='cancelled')return;
      const generation=generationSummary(spec,compiled.prompt);
      const assets=files.filter(f=>f!==primary).map(f=>({
        generation,projectId:spec.projectId,recipeId:next.id,sourceNodeId:next.nodeId,
        sourceCanvasId:spec.canvasId,outputNode:f.nodeId,projectName:spec.projectName,
        name:next.title+' · #'+f.nodeId+' '+f.originalFilename,type:f.mediaType,url:f.url,
        source:compiled.meta.engine,prompt:spec.prompt
      }));
      assets.push({
        shotTags:spec.shotTags,projectId:spec.projectId,recipeId:next.id, sourceNodeId:next.nodeId, sourceCanvasId:spec.canvasId,outputNode:primary.nodeId,
        projectName: spec.projectName,
        name: `${next.title} · ${resLabel}`,
        type: primary.mediaType,
        url: primary.url,
        lastFrameUrl,
        generation,
        source: compiled.meta.engine || 'comfy-h3',
        prompt: spec.prompt,
        resolution: resLabel,
        duration: mediaMeta?.duration || compiled.meta.durationSec || 0,
        hasAudio: Boolean(mediaMeta?.hasAudio ?? spec.nativeAudio),
      });

      // Publish the batch and its terminal state in a single turn. Model cleanup can
      // await I/O, so it cannot run between a successful commit and completion.
      const savedAsset=(this.assetStore.addAssets
        ? this.assetStore.addAssets(assets)
        : assets.map(asset=>this.assetStore.addAsset(asset))).at(-1);
      next.status = 'completed';
      next.indeterminate = false;
      next.progress = 100;
      next.finishedAt = new Date().toISOString();
      next.elapsedSec = calcElapsedSec(next.startedAt);
      next.etaErrorSec =
        typeof next.estimatedSec === 'number' && typeof next.elapsedSec === 'number'
          ? Number((next.elapsedSec - next.estimatedSec).toFixed(1))
          : null;
      next.message = next.elapsedSec
        ? `生成完成 · 耗时 ${formatElapsedZh(next.elapsedSec)}`
        : '生成完成';
      next.result = {
        outputs:files.map(({url,nodeId,mediaType})=>({url,nodeId,mediaType})),
        url: primary.url,
        lastFrameUrl,
        sourceMediaUrl: spec.sourceMediaUrl || spec.firstFrameUrl || null,
        asset: savedAsset,
        meta: compiled.meta,
        mediaMeta,
      };
      if (next.nodeId && next.chainId) {
        this.chainOutputs.set(next.chainId + ':' + next.nodeId, { url: primary.url, lastFrameUrl, kind: next.kind });
      }
      this.saveState();
      this.broadcastQueue('job_completed', { job: next });
      // A stale or unavailable cleanup endpoint must not fail a completed render.
      await this.clearAfterRender(next,spec).catch(()=>{});
    } catch (err) {
      if (next.status === 'cancelled') {
        this.saveState();
        this.broadcastQueue('job_cancelled', { job: next });
      } else {
        if(retryTransient(this,next,err,submitted))return
        next.status = 'failed';
        next.finishedAt = new Date().toISOString();
        next.elapsedSec = calcElapsedSec(next.startedAt);
        next.error = err.message || String(err);
        next.message = next.error;
        if (Array.isArray(err.missingModels) && err.missingModels.length) {
          next.missingModels = err.missingModels;
        }
        this.saveState();
        this.broadcastQueue('job_failed', { job: next });
      }
    } finally {
      this.comfyDownloads.delete(next.id);
      releaseEngine?.();
      endPeak()
      this.comfyRunning = false;
      if (this.activeJob && this.activeJob.id === next.id) this.activeJob = null;
      this.pump();
    }
  }
}
