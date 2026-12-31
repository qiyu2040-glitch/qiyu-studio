import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';

const MAX_STORED_TASKS = 30;
const MAX_THINKING_CHARS = 120000;

function serializeTask(task) {
  if (!task) return null;
  return {
    id: task.id,
    sessionId: task.sessionId || '',
    userMessageId: task.userMessageId || '',
    promptPreview: task.promptPreview || '',
    status: task.status,
    streamStatus: task.streamStatus || '',
    thinking: task.thinking || '',
    chars: Number(task.chars || 0),
    phase: task.phase || 'thinking',
    result: task.result || null,
    error: task.error || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    finishedAt: task.finishedAt || null,
  };
}

export class AgentTaskManager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.persistPath = path.join(dataDir, 'agent_tasks.json');
    this.tasks = [];
    this.controllers = new Map(); // taskId -> AbortController
    this.subscribers = new Map(); // taskId -> Set<ServerResponse>
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf8'));
      if (!Array.isArray(raw?.tasks) || raw.tasks.some(t => !t || typeof t.id !== 'string')) throw Error('invalid tasks');
      const now = Date.now();
      this.tasks = raw.tasks.filter((t,i) => i < MAX_STORED_TASKS || t.status === 'running').map((t) => {
        if (t && t.status === 'running') {
          return {
            ...t,
            status: 'error',
            error: '后台服务已重启，上次创作Agent 推演已中断，请重新发送',
            finishedAt: now,
            updatedAt: now,
          };
        }
        return t;
      });
    } catch {
      this.tasks = [];
      this.journalError = '创作Agent任务记录损坏，已保留原文件，请先恢复任务记录';
    }
  }

  saveDisk(required = false) {
    if (this.journalError) throw Error(this.journalError);
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const snapshot = {
        savedAt: new Date().toISOString(),
        tasks: this.tasks.filter((t,i)=>i<MAX_STORED_TASKS||t.status==='running').map(serializeTask),
      };
      const tmp = `${this.persistPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch (error) {
      if (required) throw Error('创作Agent任务未提交，请检查磁盘空间及任务记录写入权限', { cause:error });
      console.warn('[Agent] 任务状态仅在本次运行中可用，写入记录失败', error.code || '');
    }
  }

  getTask(taskId) {
    return this.tasks.find((t) => t.id === taskId) || null;
  }

  listTasks({ sessionId, includeRecentMs = 30 * 60 * 1000 } = {}) {
    const cutoff = Date.now() - includeRecentMs;
    return this.tasks
      .filter((t) => {
        if (sessionId && t.sessionId !== sessionId) return false;
        if (t.status === 'running') return true;
        return Number(t.updatedAt || t.createdAt || 0) >= cutoff;
      })
      .map(serializeTask);
  }

  broadcast(taskId, payload) {
    const subs = this.subscribers.get(taskId);
    if (!subs || subs.size === 0) return;
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of Array.from(subs)) {
      if (res.writableEnded) {
        subs.delete(res);
        continue;
      }
      try {
        res.write(line);
      } catch {
        subs.delete(res);
      }
    }
  }

  closeSubscribers(taskId) {
    const subs = this.subscribers.get(taskId);
    if (!subs) return;
    for (const res of Array.from(subs)) {
      try {
        if (!res.writableEnded) res.end();
      } catch {
        // ignore
      }
    }
    subs.clear();
    this.subscribers.delete(taskId);
  }

  startTask({ sessionId = '', userMessageId = '', promptPreview = '', runner }) {
    if (sessionId && userMessageId) {
      const existing = this.tasks.find(t => t.status === 'running' && t.sessionId === String(sessionId) && t.userMessageId === String(userMessageId));
      if (existing) return serializeTask(existing);
    }
    const now = Date.now();
    const task = {
      id: `agt-${uuidv4().slice(0, 8)}`,
      sessionId: String(sessionId || ''),
      userMessageId: String(userMessageId || ''),
      promptPreview: String(promptPreview || '').slice(0, 140),
      status: 'running',
      streamStatus: '正在连接创作Agent…',
      thinking: '',
      chars: 0,
      phase: 'thinking',
      result: null,
      error: null,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
    };

    const previous = this.tasks;
    this.tasks = [task,...previous];
    if (this.tasks.length > MAX_STORED_TASKS) {
      this.tasks = this.tasks.filter((t,i)=>i<MAX_STORED_TASKS||t.status==='running');
    }

    try { this.saveDisk(true); }
    catch (error) { this.tasks = previous; throw error; }

    const controller = new AbortController();
    this.controllers.set(task.id, controller);
    this.subscribers.set(task.id, new Set());

    const onEvent = (ev) => {
      if (!ev || typeof ev !== 'object') return;
      if (task.status !== 'running') return;
      task.updatedAt = Date.now();

      if (ev.type === 'status' && typeof ev.text === 'string') {
        task.streamStatus = ev.text;
        this.broadcast(task.id, { type: 'status', taskId: task.id, text: ev.text });
      } else if (ev.type === 'thinking_delta' && typeof ev.delta === 'string') {
        if (task.thinking.length < MAX_THINKING_CHARS) {
          task.thinking += ev.delta.slice(0, MAX_THINKING_CHARS - task.thinking.length);
        }
        this.broadcast(task.id, { type: 'thinking_delta', taskId: task.id, delta: ev.delta });
      } else if (ev.type === 'progress') {
        task.chars = Number(ev.chars || 0);
        if (ev.phase) task.phase = String(ev.phase);
        this.broadcast(task.id, {
          type: 'progress',
          taskId: task.id,
          chars: task.chars,
          phase: task.phase,
        });
      } else if (ev.type === 'done' && ev.result) {
        task.status = 'completed';
        task.result = ev.result;
        task.finishedAt = Date.now();
        task.updatedAt = task.finishedAt;
        this.controllers.delete(task.id);
        this.saveDisk();
        this.broadcast(task.id, { type: 'done', taskId: task.id, result: ev.result });
        this.closeSubscribers(task.id);
      } else if (ev.type === 'error') {
        task.status = 'error';
        task.error = String(ev.error || '创作Agent 流式推演失败');
        task.finishedAt = Date.now();
        task.updatedAt = task.finishedAt;
        this.controllers.delete(task.id);
        this.saveDisk();
        this.broadcast(task.id, { type: 'error', taskId: task.id, error: task.error });
        this.closeSubscribers(task.id);
      }
    };

    // Execute detached from HTTP lifecycle so browser refresh NEVER cancels the task!
    Promise.resolve()
      .then(() => controller.signal.aborted ? undefined : runner(onEvent, controller.signal))
      .then((fallbackRet) => {
        if (task.status !== 'running') return;
        if (controller.signal.aborted) {
          task.status = 'cancelled';
          task.finishedAt = Date.now();
          task.updatedAt = task.finishedAt;
          this.controllers.delete(task.id);
          this.saveDisk();
          this.broadcast(task.id, { type: 'cancelled', taskId: task.id });
          this.closeSubscribers(task.id);
          return;
        }
        if (fallbackRet && typeof fallbackRet === 'object' && typeof fallbackRet.reply === 'string') {
          onEvent({ type: 'done', result: fallbackRet });
        } else {
          onEvent({ type: 'error', error: '创作Agent 执行完成但未返回结果' });
        }
      })
      .catch((err) => {
        if (task.status !== 'running') return;
        if (controller.signal.aborted || err?.name === 'AbortError') {
          task.status = 'cancelled';
          task.finishedAt = Date.now();
          task.updatedAt = task.finishedAt;
          this.controllers.delete(task.id);
          this.saveDisk();
          this.broadcast(task.id, { type: 'cancelled', taskId: task.id });
          this.closeSubscribers(task.id);
          return;
        }
        onEvent({ type: 'error', error: err?.message || '创作Agent 流式推演失败' });
      });

    return serializeTask(task);
  }

  cancelTask(taskId) {
    const task = this.getTask(taskId);
    if (!task) return null;
    if (task.status === 'running') {
      task.status = 'cancelled';
      task.finishedAt = Date.now();
      task.updatedAt = task.finishedAt;
      const controller = this.controllers.get(taskId);
      if (controller) {
        try {
          controller.abort();
        } catch {
          // ignore
        }
        this.controllers.delete(taskId);
      }
      this.saveDisk();
      this.broadcast(taskId, { type: 'cancelled', taskId });
      this.closeSubscribers(taskId);
    }
    return serializeTask(task);
  }

  subscribe(taskId, res) {
    const task = this.getTask(taskId);
    if (!task) {
      res.status(404).json({ error: '未找到对应的创作Agent 任务' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEv = (payload) => {
      if (res.writableEnded) return;
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // ignore
      }
    };

    // Instant snapshot replay so refreshed tabs immediately catch up with accumulated thinking/status!
    writeEv({ type: 'snapshot', taskId: task.id, task: serializeTask(task) });

    if (task.status === 'completed' && task.result) {
      writeEv({ type: 'done', taskId: task.id, result: task.result });
      if (!res.writableEnded) res.end();
      return;
    }
    if (task.status === 'error') {
      writeEv({ type: 'error', taskId: task.id, error: task.error || '创作Agent 执行失败' });
      if (!res.writableEnded) res.end();
      return;
    }
    if (task.status === 'cancelled') {
      writeEv({ type: 'cancelled', taskId: task.id });
      if (!res.writableEnded) res.end();
      return;
    }

    let subs = this.subscribers.get(task.id);
    if (!subs) {
      subs = new Set();
      this.subscribers.set(task.id, subs);
    }
    subs.add(res);

    const heartbeat = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(heartbeat);
        subs.delete(res);
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        subs.delete(res);
      }
    }, 15000);

    // IMPORTANT: closing the browser SSE stream (e.g. F5 refresh) ONLY detaches this listener!
    // The underlying background task keeps running uninterrupted until completion or explicit cancelTask().
    res.on('close', () => {
      clearInterval(heartbeat);
      subs.delete(res);
    });
  }
}
