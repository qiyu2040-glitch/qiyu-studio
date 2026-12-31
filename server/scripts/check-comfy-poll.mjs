/**
 * Verifies ComfyBridge.queueAndWait does NOT falsely abort running renders on
 * transient /history timeouts while ComfyUI is still alive/computing, and DOES
 * abort cleanly when the engine is genuinely unreachable or lost the task.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComfyBridge } from '../src/comfyBridge.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-poll-'));
const originalFetch = global.fetch;

function makeBridge() {
  const b = new ComfyBridge({
    dataDir: tmpDir,
    mediaDir: tmpDir,
    broadcast: () => {},
  });
  b.mode = 'local';
  b.baseUrl = 'http://127.0.0.1:18189';
  b.connected = true;
  b.ensureWebSocket = () => {};
  return b;
}

try {
  // Scenario 1: /history fails 6x with TimeoutError, /queue confirms promptId still running -> completes!
  {
    const b = makeBridge();
    let histCalls = 0;
    let queueCalls = 0;
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/history/p-running')) {
        histCalls++;
        if (histCalls <= 6) {
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'TimeoutError';
          throw err;
        }
        return new Response(
          JSON.stringify({ 'p-running': { status: { completed: true, status_str: 'success' }, outputs: {} } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.endsWith('/queue')) {
        queueCalls++;
        return new Response(
          JSON.stringify({ queue_running: [[0, 'p-running']], queue_pending: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Unexpected URL: ' + s);
    };
    const res = await b.queueAndWait({}, { resumeId: 'p-running', pollIntervalMs: 10 });
    assert.ok(histCalls >= 7);
    assert.equal(queueCalls, 6);
    assert.equal(b.connected, true);
    assert.deepEqual(res.files, []);
    console.log('PASS 1/5 history timeouts while /queue shows running do NOT false-abort');
  }

  // Scenario 2: /history and /queue both fail, /system_stats stays OK -> stays connected & completes!
  {
    const b = makeBridge();
    let histCalls = 0;
    let statsCalls = 0;
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/history/p-busy')) {
        histCalls++;
        if (histCalls <= 5) throw new Error('timeout');
        return new Response(
          JSON.stringify({ 'p-busy': { status: { completed: true }, outputs: {} } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (s.endsWith('/queue')) throw new Error('timeout');
      if (s.endsWith('/system_stats')) {
        statsCalls++;
        return new Response(JSON.stringify({ system: {} }), { status: 200 });
      }
      throw new Error('Unexpected URL: ' + s);
    };
    await b.queueAndWait({}, { resumeId: 'p-busy', pollIntervalMs: 10 });
    assert.equal(statsCalls, 5);
    assert.equal(b.connected, true);
    console.log('PASS 2/5 /system_stats liveness prevents false disconnect during heavy stall');
  }

  // Scenario 3: recent WebSocket activity prevents disconnect even if /history errors
  {
    const b = makeBridge();
    let histCalls = 0;
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/history/p-ws')) {
        histCalls++;
        if (histCalls <= 5) {
          b.lastWsActivityAt = Date.now();
          throw new Error('history transient error');
        }
        return new Response(
          JSON.stringify({ 'p-ws': { status: { completed: true }, outputs: {} } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Should not hit fallback URL while WS active: ' + s);
    };
    await b.queueAndWait({}, { resumeId: 'p-ws', pollIntervalMs: 10 });
    assert.equal(b.connected, true);
    console.log('PASS 3/5 recent WS activity protects running prompt from transient history failure');
  }

  // Scenario 4: empty /history and absent from /queue 6x -> fails with lost-task message instead of hanging
  {
    const b = makeBridge();
    global.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/history/p-lost')) {
        return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (s.endsWith('/queue')) {
        return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }), { status: 200 });
      }
      throw new Error('Unexpected URL: ' + s);
    };
    await assert.rejects(
      () => b.queueAndWait({}, { resumeId: 'p-lost', pollIntervalMs: 10 }),
      /未找到该任务/
    );
    assert.equal(b.connected, true);
    console.log('PASS 4/5 missing prompt in both /history and /queue fails cleanly after confirmation');
  }

  // Scenario 5: hard ECONNREFUSED on /history + /queue + /system_stats -> aborts after 4 sequential polls
  {
    const b = makeBridge();
    let histCalls = 0;
    const makeRefused = () => {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNREFUSED' };
      return err;
    };
    global.fetch = async (url) => {
      if (String(url).includes('/history/p-dead')) histCalls++;
      throw makeRefused();
    };
    await assert.rejects(
      () => b.queueAndWait({}, { resumeId: 'p-dead', pollIntervalMs: 10 }),
      /连接已断开/
    );
    assert.equal(histCalls, 4);
    assert.equal(b.connected, false);
    console.log('PASS 5/5 real ECONNREFUSED across all endpoints aborts cleanly after 4 checks');
  }

  console.log('ALL_COMFY_POLL_CHECKS_PASSED');
} finally {
  global.fetch = originalFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
