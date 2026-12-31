/**
 * Centralized zero-dependency `.env` & path configuration for Qiyu Studio.
 * Loads `<project_root>/.env` into `process.env` (without overriding existing OS env vars)
 * and resolves ComfyUI, Python, Models, FFmpeg, and Local VLM paths portably across OSes.
 */
import { applyProfiles } from './localProfiles.js';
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

const configuredDir = process.env.COMFYUI_DIR || '';
const comfyDir = configuredDir && !fs.existsSync(path.join(configuredDir,'main.py')) && fs.existsSync(path.join(configuredDir,'ComfyUI','main.py'))
  ? path.join(configuredDir,'ComfyUI') : configuredDir;

function resolvePythonExe() {
  if (process.env.COMFYUI_PYTHON && fs.existsSync(process.env.COMFYUI_PYTHON)) {
    return process.env.COMFYUI_PYTHON;
  }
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
  if (comfyDir) {
    const nested = path.join(comfyDir, 'models');
    if (fs.existsSync(nested)) return nested;
  }
  return process.env.COMFY_MODELS_ROOT || '';
}

function resolveBinary(envKey, fallbackCmd) {
  const custom = process.env[envKey];
  if (custom && fs.existsSync(custom)) return custom;
  const exe = process.platform === 'win32' ? fallbackCmd + '.exe' : fallbackCmd;
  const dirs = [path.join(PROJECT_ROOT,'runtime','ffmpeg','bin'),path.join(PROJECT_ROOT,'ffmpeg','bin'),path.join(PROJECT_ROOT,'ffmpeg'),
    process.env.FFMPEG_PATH && path.dirname(process.env.FFMPEG_PATH),
    comfyDir && path.join(comfyDir,'ffmpeg','bin'),comfyDir && path.join(comfyDir,'..','ffmpeg','bin'),comfyDir && path.dirname(comfyDir)];
  for (const dir of dirs.filter(Boolean)) {
    const file = path.join(dir,exe);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return fallbackCmd;
}

export const STUDIO_CONFIG = {
  projectRoot: PROJECT_ROOT,
  port: Number(process.env.PORT || 3090),
  comfyUrl: process.env.COMFYUI_URL || '',
  comfyDir,
  comfyExtraArgs: process.env.COMFYUI_EXTRA_ARGS || '',
  pythonExe: resolvePythonExe(),
  toolsPython: fs.existsSync(path.join(PROJECT_ROOT,'runtime','python','python.exe')) ? path.join(PROJECT_ROOT,'runtime','python','python.exe') : resolvePythonExe(),
  modelsRoot: resolveModelsRoot(),
  ffmpegPath: resolveBinary('FFMPEG_PATH', 'ffmpeg'),
  ffprobePath: resolveBinary('FFPROBE_PATH', 'ffprobe'),
  hfHome: process.env.HF_HOME || path.join(os.homedir(), '.cache', 'huggingface'),
  torchHome: process.env.TORCH_HOME || path.join(os.homedir(), '.cache', 'torch'),
  localVlmDir: process.env.LOCAL_VLM_DIR || '',
  localVlmModel: process.env.LOCAL_VLM_MODEL || process.env.QIYU_LOCAL_VLM_MODEL || 'Qwen/Qwen2.5-VL-3B-Instruct',
};
applyProfiles(STUDIO_CONFIG);
