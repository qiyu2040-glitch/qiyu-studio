import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { STUDIO_CONFIG } from './config.js';

const execFileAsync = promisify(execFile);

const MODELS_ROOTS = [STUDIO_CONFIG.modelsRoot].filter(Boolean);

let prevCpuSnapshot = null;
let cachedLocalModels = null;
let cachedLocalModelsAt = 0;
const LOCAL_MODELS_CACHE_TTL_MS = 30_000;

function getCachedLocalModels() {
  const now = Date.now();
  if (cachedLocalModels && now - cachedLocalModelsAt < LOCAL_MODELS_CACHE_TTL_MS) {
    return cachedLocalModels;
  }
  cachedLocalModels = {
    diffusion: scanModelDir('diffusion_models').filter((m) => /minimax|h3|moss|seedvr|kandinsky/i.test(m.name)),
    textEncoders: scanModelDir('text_encoders').filter((m) => /qwen3|minimax|h3|moss/i.test(m.name)),
    vaes: scanModelDir('vae').filter((m) => /minimax|h3|flux2|qwen|seedvr|kandinsky|^ae\./i.test(m.basename)),
    loras: scanModelDir('loras').filter((m) => /minimax|h3|moss/i.test(m.name)),
    latentUpscalers: scanModelDir('latent_upscale_models'),
    embeddings: scanModelDir('embeddings').filter((m) => /minimax|h3/i.test(m.name)),
  };
  cachedLocalModelsAt = now;
  return cachedLocalModels;
}

function readCpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total, count: cpus.length, model: cpus[0]?.model?.trim() || 'Unknown CPU' };
}

async function sampleCpuUsagePct() {
  if (!prevCpuSnapshot) {
    prevCpuSnapshot = readCpuTotals();
    await new Promise((r) => setTimeout(r, 120));
  }
  const now = readCpuTotals();
  const dTotal = now.total - prevCpuSnapshot.total;
  const dIdle = now.idle - prevCpuSnapshot.idle;
  prevCpuSnapshot = now;
  if (dTotal <= 0) return { usagePct: 0, count: now.count, model: now.model };
  const usagePct = Math.max(0, Math.min(100, Math.round(((dTotal - dIdle) / dTotal) * 100)));
  return { usagePct, count: now.count, model: now.model };
}

function scanModelDir(subDir) {
  const results = [];
  const seen = new Set();
  for (const root of MODELS_ROOTS) {
    const full = path.join(root, subDir);
    if (!fs.existsSync(full)) continue;
    function walk(dir, relBase = '') {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        const rel = relBase ? `${relBase}\\${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(abs, rel);
        } else if (/\.(safetensors|pt|pth|ckpt|gguf|bin)$/i.test(entry.name)) {
          const key = rel.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          const stat = fs.statSync(abs);
          results.push({
            name: rel,
            basename: entry.name,
            sizeGB: Number((stat.size / 1024 ** 3).toFixed(2)),
          });
        }
      }
    }
    walk(full);
  }
  return results;
}

// Multiple tabs can poll in the same event loop turn. Only share an active
// sample, never a previous result (e.g. before/after a manual VRAM release).
let collecting;
export function getHardwareTelemetry() {
  if (!collecting) collecting = sampleHardware().finally(() => { collecting = null; });
  return collecting;
}

async function sampleHardware() {
  let gpu = {
    detected: false,
    name: '',
    vramTotalMB: 0,
    vramUsedMB: 0,
    vramFreeMB: 0,
    utilizationPct: 0,
    temperatureC: 0,
    driver: '',
    computeCap: '',
  };

  try {
    const { stdout } = await execFileAsync('nvidia-smi', [
      '--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu,driver_version,compute_cap',
      '--format=csv,noheader,nounits',
    ], { timeout: 4000, windowsHide: true });
    const line = stdout.trim().split(/\r?\n/)[0];
    if (line) {
      const [name, total, used, free, util, temp, driver, cap] = line.split(',').map((s) => s.trim());
      const vramTotalMB = Number(total) || 0;
      gpu = {
        detected: Boolean(name && vramTotalMB > 0),
        name: name || '',
        vramTotalMB,
        vramUsedMB: Number(used) || 0,
        vramFreeMB: Number(free) || 0,
        utilizationPct: Number(util) || 0,
        temperatureC: Number(temp) || 0,
        driver: driver || '',
        computeCap: cap || '',
      };
    }
  } catch {
    // Fallback if nvidia-smi unavailable (CPU-only host, non-NVIDIA GPU, or driver missing)
  }

  const cpuSample = await sampleCpuUsagePct();
  const totalRamGB = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const freeRamGB = Number((os.freemem() / 1024 ** 3).toFixed(1));
  const usedRamGB = Number(Math.max(0, totalRamGB - freeRamGB).toFixed(1));
  const ramUsagePct = totalRamGB > 0 ? Math.max(0, Math.min(100, Math.round((usedRamGB / totalRamGB) * 100))) : 0;
  const vramUsagePct =
    gpu.vramTotalMB > 0 ? Math.max(0, Math.min(100, Math.round((gpu.vramUsedMB / gpu.vramTotalMB) * 100))) : 0;

  const shortGpu = gpu.detected && gpu.name
    ? gpu.name.replace(/^NVIDIA\s+(GeForce\s+)?/i, '').trim()
    : '';
  const vramGB = Math.round(gpu.vramTotalMB / 1024);
  const tier =
    gpu.vramTotalMB >= 24000
      ? `${shortGpu} · ${vramGB}GB 高显存满血适配`
      : gpu.vramTotalMB >= 15000
        ? `${shortGpu} · ${vramGB}GB VRAM 黄金适配`
        : gpu.vramTotalMB > 0
          ? `${shortGpu} · ${vramGB}GB Low-VRAM Offload`
          : '未检测到本地 NVIDIA GPU（可切换云端算力）';

  return {
    gpu: {
      ...gpu,
      vramUsagePct,
    },
    cpu: {
      model: cpuSample.model,
      threads: cpuSample.count,
      usagePct: cpuSample.usagePct,
    },
    ram: {
      totalGB: totalRamGB,
      freeGB: freeRamGB,
      usedGB: usedRamGB,
      usagePct: ramUsagePct,
    },
    tier,
    recommended: {
      videoModel: 'MiniMax-H3\\minimax_h3_fl2va_pruned_int8_convrot.safetensors',
      refModel: 'MiniMax-H3\\minimax_h3_ref2va_pruned_int8_convrot.safetensors',
      imageModel: 'MiniMax-H3\\minimax_h3_image_pruned_int8_convrot.safetensors',
      textEncoder: 'MiniMax-H3\\qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
      videoVae: 'MiniMax-H3\\minimax_h3_video_vae_int8_convrot.safetensors',
      audioVae: 'MiniMax-H3\\minimax_h3_audio_vae_fp32.safetensors',
      imageVae: 'MiniMax-H3\\minimax_h3_image_vae_fp16.safetensors',
      turboLora8: 'MiniMax-H3\\minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',
      turboLora4: 'MiniMax-H3\\minimax_h3_fl2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors',
      refTurboLora4: 'MiniMax-H3\\minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors',
      latentUpscaler: 'minimax_h3_latent_upscaler_3d_fp16.safetensors',
      seedvr2Upscaler: 'seedvr2_3b_int8_convrot.safetensors',
      kandinskyImageSR: 'kandinsky-sr\\kandinsky_image_sr_2.0_int8_convrot.safetensors',
      kandinskyVideoSR: 'kandinsky-sr\\kandinsky6_vsr_2.0_distilled2steps_int8_convrot.safetensors',
      defaultResolution: '960x544',
      defaultSteps: 8,
      reserveVramGB: 1.5,
      vramHeadroomGB: 2.5,
      asyncOffload: 2,
    },
    localModels: getCachedLocalModels(),
  };
}

function quickFileFingerprint(filePath, size) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const chunk = Math.min(65536, size);
    const head = Buffer.alloc(chunk);
    const tail = Buffer.alloc(chunk);
    fs.readSync(fd, head, 0, chunk, 0);
    if (size > chunk) {
      fs.readSync(fd, tail, 0, chunk, Math.max(0, size - chunk));
    }
    return crypto.createHash('sha256').update(String(size)).update(head).update(tail).digest('hex').slice(0, 16);
  } finally {
    fs.closeSync(fd);
  }
}

export function scanDuplicateModels() {
  const root = MODELS_ROOTS[0];
  if (!fs.existsSync(root)) return { root, groups: [], totalReclaimableGB: 0 };

  const byKey = new Map();
  const scanDirs = ['diffusion_models', 'text_encoders', 'vae', 'loras', 'latent_upscale_models', 'model_patches'];
  for (const sub of scanDirs) {
    const baseDir = path.join(root, sub);
    if (!fs.existsSync(baseDir)) continue;
    function walk(dir) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
        } else if (/\.(safetensors|pt|pth|ckpt|gguf|bin)$/i.test(entry.name)) {
          const stat = fs.statSync(abs);
          if (stat.size < 1024 * 1024) continue;
          const k = `${sub}|${entry.name.toLowerCase()}|${stat.size}`;
          if (!byKey.has(k)) byKey.set(k, []);
          byKey.get(k).push({
            abs,
            rel: path.relative(root, abs),
            category: sub,
            basename: entry.name,
            sizeBytes: stat.size,
            sizeGB: Number((stat.size / 1024 ** 3).toFixed(2)),
          });
        }
      }
    }
    walk(baseDir);
  }

  const groups = [];
  let totalReclaimableBytes = 0;

  for (const [, files] of byKey.entries()) {
    if (files.length < 2) continue;
    // Verify identical head+tail SHA-256 fingerprint before declaring true duplicate
    const byHash = new Map();
    for (const f of files) {
      const fp = quickFileFingerprint(f.abs, f.sizeBytes);
      if (!byHash.has(fp)) byHash.set(fp, []);
      byHash.get(fp).push(f);
    }
    for (const [fp, sameFiles] of byHash.entries()) {
      if (sameFiles.length < 2) continue;
      // Prefer keeping canonical MiniMax-H3/subfolder path, mark shallower/duplicate paths as removable candidates
      const sorted = [...sameFiles].sort((a, b) => {
        const score = (p) => (/MiniMax-H3|MOSS-Image|kandinsky-sr/i.test(p.rel) ? 0 : 1);
        return score(a) - score(b) || a.rel.length - b.rel.length;
      });
      const keep = sorted[0];
      const duplicates = sorted.slice(1);
      duplicates.forEach((d) => {
        totalReclaimableBytes += d.sizeBytes;
      });
      groups.push({
        fingerprint: fp,
        basename: keep.basename,
        category: keep.category,
        sizeGB: keep.sizeGB,
        keep: { rel: keep.rel, sizeGB: keep.sizeGB },
        duplicates: duplicates.map((d) => ({ rel: d.rel, sizeGB: d.sizeGB })),
      });
    }
  }

  groups.sort((a, b) => b.sizeGB - a.sizeGB);
  return {
    root,
    groups,
    totalReclaimableGB: Number((totalReclaimableBytes / 1024 ** 3).toFixed(2)),
  };
}

export function removeVerifiedDuplicates(relPaths = []) {
  const root = path.resolve(MODELS_ROOTS[0]);
  const audit = scanDuplicateModels();
  const allowedRemovals = new Set();
  audit.groups.forEach((g) => g.duplicates.forEach((d) => allowedRemovals.add(d.rel.toLowerCase())));

  const deleted = [];
  let freedBytes = 0;
  for (const rel of relPaths) {
    const norm = String(rel || '').trim();
    if (!allowedRemovals.has(norm.toLowerCase())) continue; // Safety guard: NEVER delete unique files or keep copies!
    const abs = path.resolve(root, norm);
    if (!abs.startsWith(root) || !fs.existsSync(abs)) continue;
    const size = fs.statSync(abs).size;
    fs.unlinkSync(abs);
    deleted.push(norm);
    freedBytes += size;
  }
  return {
    deleted,
    freedGB: Number((freedBytes / 1024 ** 3).toFixed(2)),
  };
}
