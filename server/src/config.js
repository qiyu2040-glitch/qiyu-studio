/**
 * Centralized zero-dependency `.env` & path configuration for Qiyu Studio.
 * Loads `<project_root>/.env` into `process.env` (without overriding existing OS env vars)
 * and resolves ComfyUI, Python, Models, FFmpeg, and Local VLM paths portably across OSes.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && (process.env[key] === undefined || process.env[key] === '')) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore malformed .env
  }
}

loadDotEnv(path.join(PROJECT_ROOT, '.env'));

function resolvePythonExe() {
  if (process.env.COMFYUI_PYTHON && fs.existsSync(process.env.COMFYUI_PYTHON)) {
    return process.env.COMFYUI_PYTHON;
  }
  const comfyDir = process.env.COMFYUI_DIR || '';
  if (comfyDir) {
    const candidates = [
      path.join(comfyDir, 'venv', 'Scripts', 'python.exe'),
      path.join(comfyDir, 'venv', 'bin', 'python'),
      path.join(comfyDir, '.venv', 'Scripts', 'python.exe'),
      path.join(comfyDir, '.venv', 'bin', 'python'),
      path.join(comfyDir, '..', 'python_embeded', 'python.exe'),
      path.join(comfyDir, '..', 'venv', 'Scripts', 'python.exe'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

function resolveModelsRoot() {
  if (process.env.COMFY_MODELS_ROOT && fs.existsSync(process.env.COMFY_MODELS_ROOT)) {
    return process.env.COMFY_MODELS_ROOT;
  }
  if (process.env.COMFYUI_DIR) {
    const nested = path.join(process.env.COMFYUI_DIR, 'models');
    if (fs.existsSync(nested)) return nested;
  }
  return process.env.COMFY_MODELS_ROOT || '';
}

function resolveBinary(envKey, fallbackCmd) {
  const custom = process.env[envKey];
  if (custom && fs.existsSync(custom)) return custom;
  return fallbackCmd;
}

export const STUDIO_CONFIG = {
  projectRoot: PROJECT_ROOT,
  port: Number(process.env.PORT || 3090),
  comfyUrl: process.env.COMFYUI_URL || '',
  comfyDir: process.env.COMFYUI_DIR || '',
  pythonExe: resolvePythonExe(),
  modelsRoot: resolveModelsRoot(),
  ffmpegPath: resolveBinary('FFMPEG_PATH', 'ffmpeg'),
  ffprobePath: resolveBinary('FFPROBE_PATH', 'ffprobe'),
  hfHome: process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'),
  torchHome: process.env.TORCH_HOME || path.join(os.homedir(), '.cache', 'torch'),
  localVlmDir: process.env.LOCAL_VLM_DIR || '',
  localVlmModel: process.env.LOCAL_VLM_MODEL || process.env.QIYU_LOCAL_VLM_MODEL || 'Qwen/Qwen2.5-VL-3B-Instruct',
};
