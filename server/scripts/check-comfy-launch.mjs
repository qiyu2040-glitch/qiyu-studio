// Run with the configured ComfyUI Python. No model, GPU or live HTTP server needed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComfyBridge } from '../src/comfyBridge.js';
import { STUDIO_CONFIG } from '../src/config.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qiyu-comfy-launch-'));
const ready = path.join(root, 'ready.json');
const stop = path.join(root, 'finished');
const original = { ...STUDIO_CONFIG };
let bridge;
try {
  // Test the actual venv launcher and log redirection, not just the spawn options.
  fs.writeFileSync(path.join(root, 'main.py'), `
import ctypes, json, os, pathlib, sys, time
console = None
if os.name == 'nt':
    console = bool(ctypes.windll.kernel32.GetConsoleWindow())
print('输出正常', flush=True)
print('错误流正常', file=sys.stderr, flush=True)
pathlib.Path('ready.tmp').write_text(json.dumps({'console': console}))
os.replace('ready.tmp', 'ready.json')
for _ in range(200):
    if pathlib.Path('finished').exists():
        break
    time.sleep(0.05)
`);
  Object.assign(STUDIO_CONFIG, {
    comfyDir: root, comfyUrl: 'http://127.0.0.1:8189', comfyExtraArgs: '',
  });
  bridge = new ComfyBridge({ projectRoot: root, dataDir: root, broadcast: () => {} });
  bridge.probe = async () => ({ connected: fs.existsSync(ready) });
  const [a, b] = await Promise.all([bridge.startLocalComfy(), bridge.startLocalComfy()]);
  assert.equal(a.started, true);
  assert.equal(a.alreadyRunning, false);
  assert.strictEqual(a, b);
  const child = bridge.activeChild;
  assert.ok(child?.pid);
  const report = JSON.parse(fs.readFileSync(ready, 'utf8'));
  if (process.platform === 'win32') assert.equal(report.console, false, 'Python received a console');
  assert.equal((await bridge.startLocalComfy()).alreadyRunning, true);
  assert.strictEqual(bridge.activeChild, child);
  const log = name => fs.readFileSync(path.join(root, 'data', 'logs', name), 'utf8');
  assert.match(log('comfyui_out.log'), /输出正常/);
  assert.match(log('comfyui_err.log'), /错误流正常/);
  console.log('PASS: Python console =', report.console, '| UTF-8 logs | single startup | reuse');
} finally {
  Object.assign(STUDIO_CONFIG, original);
  const child = bridge?.activeChild;
  if (child?.pid && child.exitCode === null && !child.signalCode) {
    child.ref();
    const exit = once(child, 'exit');
    fs.writeFileSync(stop, '');
    await exit;
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
