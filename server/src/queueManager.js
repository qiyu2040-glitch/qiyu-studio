import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { buildVideoApiPrompt, buildImageApiPrompt } from './workflowBuilder.js';
import { extractLastFrame, probeMedia } from './ffmpegService.js';
import { callConfiguredLLM } from './scriptEngine.js';
import { localVlm } from './localVlmService.js';

export class QueueManager {
  constructor({ comfyBridge, assetStore, skillManager, customWorkflowStore, broadcast }) {
    this.comfyBridge = comfyBridge;
    this.assetStore = assetStore;
    this.skillManager = skillManager;
    this.customWorkflowStore = customWorkflowStore;
    this.broadcast = broadcast;
    this.persistPath = path.join(assetStore.dataDir, 'queue_state.json');
    this.jobs = [];
    this.running = false;
    this.activeJob = null;
    this.chainOutputs = new Map(); // nodeId -> { url, lastFrameUrl, kind }
    this.loadState();

    // Mirror real-time ComfyUI WebSocket progress directly into job records
    this.comfyBridge.onStageUpdate = (promptId, patch) => {
      const target = this.jobs.find((j) => j.promptId === promptId && j.status === 'running') || this.activeJob;
      if (!target || target.status !== 'running') return;
      if (typeof patch.progress === 'number') {
        target.progress = Math.max(target.progress || 12, Math.min(98, patch.progress));
      }
      if (patch.message) target.message = patch.message;
      this.broadcastQueue('queue_update', { activeJob: target });
    };
  }

  loadState() {
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf8'));
      if (Array.isArray(raw.jobs)) {
        this.jobs = raw.jobs.slice(-40).map((j) =>
          j.status === 'running' || j.status === 'queued'
            ? {
                ...j,
                status: 'paused_recovery',
                progress: 0,
                message: '上次服务重启中断，点击队列顶部「恢复中断任务」继续渲染',
              }
            : j
        );
      }
      if (raw.chainOutputs && typeof raw.chainOutputs === 'object') {
        Object.entries(raw.chainOutputs).forEach(([k, v]) => this.chainOutputs.set(k, v));
      }
    } catch {
      // ignore corrupted queue file
    }
  }

  serializeJob(j) {
    if (!j) return null;
    const res = j.result
      ? {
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
      id: j.id,
      chainId: j.chainId,
      chainIndex: j.chainIndex,
      chainTotal: j.chainTotal,
      nodeId: j.nodeId,
      kind: j.kind,
      title: j.title,
      status: j.status,
      progress: j.progress,
      message: j.message,
      createdAt: j.createdAt,
      promptId: j.promptId,
      error: j.error || null,
      result: res,
    };
  }

  broadcastQueue(type, extra = {}) {
    const payload = { type, jobs: this.list(), ...extra };
    if (extra.activeJob) payload.activeJob = this.serializeJob(extra.activeJob);
    if (extra.job) payload.job = this.serializeJob(extra.job);
    this.broadcast(payload);
  }

  saveState() {
    try {
      const snapshot = {
        savedAt: new Date().toISOString(),
        jobs: this.jobs.slice(-40).map((j) =>
          j.status === 'queued' || j.status === 'running' || j.status === 'paused_recovery'
            ? j
            : this.serializeJob(j)
        ),
        chainOutputs: Object.fromEntries(this.chainOutputs.entries()),
      };
      const tmp = `${this.persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch {
      // non-fatal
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
    const targetLabel = this.getRenderTargetLabel();
    for (const j of this.jobs) {
      if (j.status === 'paused_recovery') {
        j.status = 'queued';
        j.progress = 0;
        j.message = `已恢复排队，等待${targetLabel}渲染…`;
        count += 1;
      }
    }
    this.saveState();
    this.broadcastQueue('queue_update', { activeJob: this.activeJob });
    if (count > 0) this.pump();
    return { resumed: count, jobs: this.list() };
  }

  clearFinished() {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((j) => j.status === 'running' || j.status === 'queued' || j.status === 'paused_recovery');
    this.saveState();
    this.broadcastQueue('queue_update', { activeJob: this.activeJob });
    return { removed: before - this.jobs.length, jobs: this.list() };
  }

  list() {
    return this.jobs.slice(-40).map((j) => this.serializeJob(j));
  }

  enqueue(jobSpec) {
    const job = {
      id: `job-${uuidv4().slice(0, 8)}`,
      nodeId: jobSpec.nodeId,
      kind: jobSpec.kind || 'video',
      title: jobSpec.title || '未命名任务',
      status: 'queued',
      progress: 0,
      message: `排队等待${this.getRenderTargetLabel()}渲染…`,
      createdAt: new Date().toISOString(),
      promptId: null,
      spec: jobSpec,
      result: null,
      error: null,
    };
    this.jobs.push(job);
    this.saveState();
    this.broadcastQueue('queue_update', { activeJob: job });
    this.pump();
    return this.serializeJob(job);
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
        promptId: null,
        spec: step,
        result: null,
        error: null,
      };
      this.jobs.push(job);
      created.push(job);
    });
    this.saveState();
    this.broadcastQueue('queue_update', { activeJob: this.activeJob || created[0] });
    this.pump();
    return { chainId, jobs: created.map((j) => this.serializeJob(j)) };
  }

  async cancel({ jobId, nodeId, cancelAll } = {}) {
    let interruptedRunning = false;
    for (const j of this.jobs) {
      if (!cancelAll) {
        if (jobId && j.id !== jobId) continue;
        if (!jobId && nodeId && j.nodeId !== nodeId) continue;
      }
      if (j.status === 'queued' || j.status === 'paused_recovery') {
        j.status = 'cancelled';
        j.progress = 0;
        j.message = '已取消排队';
        this.broadcastQueue('job_cancelled', { job: j });
      } else if (j.status === 'running') {
        j.status = 'cancelled';
        j.progress = 0;
        j.message = '已手动停止渲染';
        interruptedRunning = true;
        this.broadcastQueue('job_cancelled', { job: j });
      }
    }
    this.saveState();
    if (interruptedRunning || cancelAll || (!jobId && !nodeId)) {
      await this.comfyBridge.interrupt();
    }
    return { ok: true, interruptedRunning };
  }

  async pump() {
    if (this.running) return;
    const next = this.jobs.find((j) => j.status === 'queued');
    if (!next) return;

    this.running = true;
    this.activeJob = next;
    next.status = 'running';
    next.progress = 5;
    next.message = '校验本地 ComfyUI 与模型状态…';
    this.broadcastQueue('queue_update', { activeJob: next });

    try {
      // Unload local Qwen2.5-VL from VRAM before ComfyUI renders so MiniMax H3 gets full 16GB!
      await localVlm.unload().catch(() => {});

      const probe = await this.comfyBridge.probe();
      if (!probe.connected) {
        throw new Error('本地 ComfyUI 服务尚未启动，请点击顶部「启动 ComfyUI」或运行一键启动脚本。');
      }
      if (next.status === 'cancelled') return;

      const spec = { ...next.spec };

      // Dynamic Chain Dependency Resolution: inject newly rendered upstream Image or Video Last-Frame automatically!
      if (Array.isArray(spec.dependsOnNodeIds) && spec.dependsOnNodeIds.length > 0) {
        const refs = [...(spec.refImageUrls || [])];
        for (const depId of spec.dependsOnNodeIds) {
          const out = this.chainOutputs.get(depId);
          if (!out) continue;
          if (spec.mode === 'upscale_seedvr2' || spec.mode === 'upscale_kandinsky' || spec.mode === 'upscale_relayvsr') {
            if (!spec.sourceMediaUrl && out.url) spec.sourceMediaUrl = out.url;
          } else if (out.kind === 'image' && out.url) {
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
      let firstFrameComfyName = null;
      let lastFrameComfyName = null;
      const refImageComfyNames = [];
      let refAudioComfyName = null;
      let sourceComfyName = null;
      let depthMapComfyName = null;
      let controlImageComfyName = null;

      // Upload source media for upscale modes (SeedVR2 / Kandinsky SR / RelayVSR)
      if (spec.mode === 'upscale_seedvr2' || spec.mode === 'upscale_kandinsky' || spec.mode === 'upscale_relayvsr') {
        const srcUrl = spec.sourceMediaUrl || spec.firstFrameUrl || (spec.refImageUrls || [])[0];
        if (srcUrl) {
          const p = this.assetStore.resolveMediaPath(srcUrl);
          if (p) {
            next.progress = 9;
            next.message = '正在上传源素材至本地 ComfyUI 超分引擎…';
            this.broadcastQueue('queue_update', { activeJob: next });
            sourceComfyName = await this.comfyBridge.uploadFileToComfy(p);
          }
        }
      } else {
        if (spec.depthMapUrl) {
          const p = this.assetStore.resolveMediaPath(spec.depthMapUrl);
          if (p) depthMapComfyName = await this.comfyBridge.uploadFileToComfy(p);
        }
        if (spec.controlImageUrl) {
          const p = this.assetStore.resolveMediaPath(spec.controlImageUrl);
          if (p) controlImageComfyName = await this.comfyBridge.uploadFileToComfy(p);
        }
        if (spec.firstFrameUrl) {
          const p = this.assetStore.resolveMediaPath(spec.firstFrameUrl);
          if (p) firstFrameComfyName = await this.comfyBridge.uploadFileToComfy(p);
        }
        if (spec.lastFrameUrl) {
          const p = this.assetStore.resolveMediaPath(spec.lastFrameUrl);
          if (p) lastFrameComfyName = await this.comfyBridge.uploadFileToComfy(p);
        }
        for (const u of spec.refImageUrls || []) {
          const p = this.assetStore.resolveMediaPath(u);
          if (p) refImageComfyNames.push(await this.comfyBridge.uploadFileToComfy(p));
        }
        if (spec.refAudioUrl) {
          const p = this.assetStore.resolveMediaPath(spec.refAudioUrl);
          if (p) refAudioComfyName = await this.comfyBridge.uploadFileToComfy(p);
        }
      }

      if (next.status === 'cancelled') return;

      // Apply connected upstream Skill nodes (prompt rules + LLM rewrite + LoRA/CFG/Steps/Shift overrides)
      let effectiveSpec = { ...spec };
      let skillCompileInfo = null;
      if (this.skillManager && Array.isArray(spec.skillRefs) && spec.skillRefs.length > 0) {
        next.progress = 10;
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
        await localVlm.unload().catch(() => {});
      }

      if (next.status === 'cancelled') return;

      const isCustomWorkflow =
        this.customWorkflowStore &&
        typeof effectiveSpec.modelPreset === 'string' &&
        effectiveSpec.modelPreset.startsWith('custom:');

      const compiled = isCustomWorkflow
        ? this.customWorkflowStore.buildPrompt(effectiveSpec.modelPreset, {
            ...effectiveSpec,
            firstFrameComfyName,
            lastFrameComfyName,
            refImageComfyNames,
            refAudioComfyName,
          })
        : next.kind === 'image'
          ? buildImageApiPrompt({ ...effectiveSpec, refImageComfyNames, sourceComfyName, depthMapComfyName }, this.comfyBridge.availableModels)
          : buildVideoApiPrompt(
              { ...effectiveSpec, firstFrameComfyName, lastFrameComfyName, refImageComfyNames, refAudioComfyName, sourceComfyName, controlImageComfyName: controlImageComfyName || depthMapComfyName },
              this.comfyBridge.availableModels
            );
      if (skillCompileInfo) {
        compiled.meta.appliedSkills = skillCompileInfo.appliedSkills;
        compiled.meta.skillCompiler = skillCompileInfo.compilerMode;
        compiled.meta.compiledPromptText = skillCompileInfo.compiledPrompt;
      }

      const skillSuffix = skillCompileInfo?.appliedSkills?.length
        ? ` · Skill×${skillCompileInfo.appliedSkills.length}`
        : '';
      const loraSuffix = compiled.meta.appliedLoras?.length
        ? ` · LoRA×${compiled.meta.appliedLoras.length}`
        : '';
      next.progress = 12;
      next.message = `已提交至 ComfyUI (${compiled.meta.engine || 'MiniMax-H3'}${loraSuffix}${skillSuffix} · ${compiled.meta.width}×${compiled.meta.height}, ${compiled.meta.steps}步)…`;
      this.broadcastQueue('queue_update', { activeJob: next });

      const dynamicTimeoutMs =
        next.kind === 'video' && (Number(effectiveSpec.duration || 5) >= 10 || effectiveSpec.resolution === '768P')
          ? 28 * 60 * 1000
          : 15 * 60 * 1000;
      const execRes = await this.comfyBridge.queueAndWait(compiled.prompt, {
        timeoutMs: dynamicTimeoutMs,
        onPromptId: (pid) => { next.promptId = pid; },
      });
      if (next.status === 'cancelled') return;

      const primary = execRes.files[0];
      if (!primary) throw new Error('ComfyUI 已完成执行但未返回可读取的输出文件');

      let mediaMeta = null;
      let lastFrameUrl = null;
      if (primary.mediaType === 'video') {
        try {
          mediaMeta = await probeMedia(primary.fullPath);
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

      const savedAsset = this.assetStore.addAsset({
        name: `${next.title} · ${resLabel}`,
        type: primary.mediaType,
        url: primary.url,
        lastFrameUrl,
        source: compiled.meta.engine || 'comfy-h3',
        prompt: spec.prompt,
        resolution: resLabel,
        duration: mediaMeta?.duration || compiled.meta.durationSec || 0,
        hasAudio: Boolean(mediaMeta?.hasAudio ?? spec.nativeAudio),
      });

      if (spec.autoFreeVram !== false) {
        await this.comfyBridge.freeVram({ unloadModels: false, freeMemory: true });
      }

      next.status = 'completed';
      next.progress = 100;
      next.message = '生成完成，已清理显存缓存';
      next.result = {
        url: primary.url,
        lastFrameUrl,
        sourceMediaUrl: spec.sourceMediaUrl || spec.firstFrameUrl || null,
        asset: savedAsset,
        meta: compiled.meta,
        mediaMeta,
        compiledPrompt: compiled.prompt,
      };
      if (next.nodeId) {
        this.chainOutputs.set(next.nodeId, { url: primary.url, lastFrameUrl, kind: next.kind });
      }
      this.saveState();
      this.broadcastQueue('job_completed', { job: next });
    } catch (err) {
      if (next.status === 'cancelled') {
        this.saveState();
        this.broadcastQueue('job_cancelled', { job: next });
      } else {
        next.status = 'failed';
        next.error = err.message || String(err);
        next.message = next.error;
        this.saveState();
        this.broadcastQueue('job_failed', { job: next });
      }
    } finally {
      this.running = false;
      this.activeJob = null;
      this.pump();
    }
  }
}
