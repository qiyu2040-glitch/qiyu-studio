/**
 * Persistent Local Qwen2.5-VL-3B-Instruct Worker Manager.
 * - Keeps worker warm for instant (<2s) Vision Reverse-Prompting & Local Offline LLM rewriting
 * - Automatically unloads VRAM after 90s idle AND immediately before any ComfyUI render job starts!
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { STUDIO_CONFIG } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.resolve(__dirname, '../scripts/local_vlm.py');
const PYTHON_EXE = STUDIO_CONFIG.pythonExe;

const HF_CACHE_DIR = STUDIO_CONFIG.hfHome;
const DIRECT_LOCAL_DIR = STUDIO_CONFIG.localVlmDir;
const MODEL_CACHE_MARKER = path.join(HF_CACHE_DIR, 'hub', 'models--Qwen--Qwen2.5-VL-3B-Instruct', 'snapshots');

class LocalVlmService {
  constructor() {
    this.proc = null;
    this.pending = new Map();
    this.reqSeq = 1;
    this.readyPromise = null;
    this.idleTimer = null;
    this.idleMs=90000;
    this.loaded = false;
    this.modelName = 'Qwen/Qwen2.5-VL-3B-Instruct';
  }

  isModelDownloaded() {
    try {
      if (DIRECT_LOCAL_DIR) {
        const s1 = path.join(DIRECT_LOCAL_DIR, 'model-00001-of-00002.safetensors');
        const s2 = path.join(DIRECT_LOCAL_DIR, 'model-00002-of-00002.safetensors');
        const cfg = path.join(DIRECT_LOCAL_DIR, 'config.json');
        if (fs.existsSync(cfg) && fs.existsSync(s1) && fs.existsSync(s2)) {
          if (fs.statSync(s1).size > 3_500_000_000 && fs.statSync(s2).size > 3_200_000_000) {
            return true;
          }
        }
      }
      if (!fs.existsSync(MODEL_CACHE_MARKER)) return false;
      const snaps = fs.readdirSync(MODEL_CACHE_MARKER);
      if (!snaps.length) return false;
      const snapDir = path.join(MODEL_CACHE_MARKER, snaps[0]);
      const files = fs.readdirSync(snapDir);
      return files.includes('config.json') && files.filter((f) => f.endsWith('.safetensors')).length >= 2;
    } catch {
      return false;
    }
  }

  get busy() {
    return this.pending.size > 0 || !!(this.starting && this.starting === this.proc);
  }

  getStatus() {
    const downloaded = this.isModelDownloaded();
    const workerAlive = Boolean(this.proc && !this.proc.killed);
    return {
      model: this.modelName,
      downloaded,
      downloading: Boolean(!downloaded && workerAlive && !this.loaded),
      workerAlive,
      loadedInVram: this.loaded,
    };
  }

  scheduleIdleUnload() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size) return this.scheduleIdleUnload();
      if (this.proc) {
        this.unload().catch(() => {});
      }
    }, this.idleMs);
  }

  ensureWorker() {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }
    this.readyPromise = new Promise((resolve, reject) => {
      const proc = spawn(PYTHON_EXE, ['-u', WORKER_SCRIPT], {
        env: {
          ...process.env,
          HF_HOME: HF_CACHE_DIR,
          ...(DIRECT_LOCAL_DIR ? { LOCAL_VLM_DIR: DIRECT_LOCAL_DIR } : {}),
          LOCAL_VLM_MODEL: STUDIO_CONFIG.localVlmModel,
          PYTHONIOENCODING: 'utf-8',
        },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.proc = proc;
      this.starting = proc;
      let resolved = false;

      const rl = readline.createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) return;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.event === 'ready') {
            if (!resolved) {
              resolved = true;
              if (this.starting === proc) this.starting = null;
              clearTimeout(startup);
              resolve(true);
            }
            return;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: resFn, reject: rejFn, timer } = this.pending.get(msg.id);
            clearTimeout(timer);
            this.pending.delete(msg.id);
            if (msg.ok) resFn(msg);
            else rejFn(new Error(msg.error || 'Local VLM error'));
          }
        } catch {
          // ignore non-json stdout noise
        }
      });

      const ended = () => {
        if (this.starting === proc) this.starting = null;
        clearTimeout(startup);
        if (!resolved) reject(new Error('本地语言模型未能启动，请检查 Python 环境'));
        if(this.proc===proc){
          clearTimeout(this.idleTimer);
          this.proc = null;
          this.loaded = false;
          this.readyPromise = null;
        }
        for (const [id, entry] of this.pending.entries()) {
          if(entry.owner!==proc)continue;
          this.pending.delete(id);
          clearTimeout(entry.timer);
          entry.reject(new Error('Local VLM worker exited'));
        }
      };
      proc.once('exit',ended);
      proc.once('error',ended);
      proc.stdin.on('error',()=>{if(!proc.killed)proc.kill()});
      const startup=setTimeout(() => {
        if (!resolved) {
          resolved = true;
          if(!proc.killed)proc.kill();
          reject(new Error('Local VLM worker startup timeout'));
        }
      }, 25000);
    });
    return this.readyPromise;
  }

  async send(payload, timeoutMs = 90000) {
    clearTimeout(this.idleTimer);
    await this.ensureWorker();
    const owner=this.proc;
    if(!owner||owner.killed)throw Error('本地语言模型正在释放显存，请重试');
    const id = `vlm-${this.reqSeq++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if(!this.pending.size&&!owner.killed)owner.kill();
        reject(new Error('Local VLM request timeout'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, owner });
      if(payload.cmd!=='unload')this.scheduleIdleUnload();
      try {
        this.proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async captionImage(imagePath, { system, prompt, maxTokens = 320 } = {}) {
    if (!this.isModelDownloaded()) return null;
    const res = await this.send({ cmd: 'vision', imagePath, system, prompt, maxTokens }, 90000);
    this.loaded = true;
    this.scheduleIdleUnload();
    return { text: res.text, provider: `本地视觉大脑 (${this.modelName})` };
  }

  async chatText(system, prompt, { maxTokens = 512, timeoutMs = 90000 } = {}) {
    if (!this.isModelDownloaded()) return null;
    const res = await this.send({ cmd: 'text', system, prompt, maxTokens }, timeoutMs);
    this.loaded = true;
    this.scheduleIdleUnload();
    return { text: res.text, provider: `本地大脑 (${this.modelName})` };
  }

  async unload({ terminate = true } = {}) {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const proc = this.proc;
    if (!proc || proc.killed) {
      this.proc = null;
      this.readyPromise = null;
      this.loaded = false;
      return { ok: true, loaded: false };
    }
    if (this.loaded && !terminate) {
      try {
        await this.send({ cmd: 'unload' }, 10000);
      } catch {
        // proceed to terminate
      }
    }
    if (terminate) {
      // Fully terminate the Python worker process so PyTorch releases 100% of CUDA context (~1-2GB) before ComfyUI renders!
      await new Promise((resolve) => {
        let done = false;
        let timer;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          proc.removeListener('exit',finish);
          resolve();
        };
        proc.once('exit', finish);
        try {
          proc.kill();
        } catch {
          finish();
        }
        if (!done) timer = setTimeout(() => {
          try { proc.kill('SIGKILL'); } catch {}
          finish();
        }, 2000);
      });
      if(this.proc&&this.proc!==proc)return {ok:true,loaded:this.loaded};
      this.proc=null;
      this.readyPromise = null;
    }
    this.loaded = false;
    return { ok: true, loaded: false };
  }
}

export const localVlm = new LocalVlmService();
