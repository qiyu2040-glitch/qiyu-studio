/**
 * Real Model Context Protocol (MCP) Client Manager for Qiyu Studio.
 * Supports both Streamable HTTP/SSE MCP servers and local Stdio MCP servers
 * using standard JSON-RPC 2.0 (initialize -> notifications/initialized -> tools/list -> tools/call).
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { v4 as uuidv4 } from 'uuid';

const PROTOCOL_VERSION = '2025-03-26';

function maskHeaderValue(val = '') {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 10) return '••••••••';
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

function sanitizeHeaders(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || '').trim();
    const val = String(v || '').trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function parseSseJsonRpc(rawText = '') {
  const results = [];
  const frames = String(rawText || '').split(/\r?\n\r?\n/);
  for (const frame of frames) {
    const dataLines = frame
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim());
    if (!dataLines.length) continue;
    const joined = dataLines.join('\n');
    try {
      results.push(JSON.parse(joined));
    } catch {
      // ignore non-json SSE comment/keepalive
    }
  }
  return results;
}

class StdioMcpConnection {
  constructor(cfg) {
    this.cfg = cfg;
    this.proc = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  start() {
    if (!this.cfg.command || !String(this.cfg.command).trim()) {
      throw new Error('Stdio MCP 缺少 command 启动命令');
    }
    const args = Array.isArray(this.cfg.args) ? this.cfg.args.map((a) => String(a)) : [];
    const env = {
      ...process.env,
      ...(this.cfg.env && typeof this.cfg.env === 'object' ? this.cfg.env : {}),
    };
    const isWin = process.platform === 'win32';
    this.proc = spawn(String(this.cfg.command).trim(), args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: isWin && /^(npx|npm|uvx|python|node)$/i.test(String(this.cfg.command).trim()),
      env,
      windowsHide: true,
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buf += chunk;
      const lines = this.buf.split(/\r?\n/);
      this.buf = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.id !== undefined && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else entry.resolve(msg.result);
          }
        } catch {
          // ignore non-JSON stdout logs from child process
        }
      }
    });

    this.proc.on('exit', (code) => {
      this.closed = true;
      for (const [, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`Stdio MCP 进程已退出 (code=${code})`));
      }
      this.pending.clear();
    });
    this.proc.on('error', (err) => {
      this.closed = true;
      for (const [, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(err);
      }
      this.pending.clear();
    });
  }

  request(method, params = {}, timeoutMs = 20000) {
    if (!this.proc || this.closed || !this.proc.stdin?.writable) {
      return Promise.reject(new Error('Stdio MCP 未连接'));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP 请求超时 (${method})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.proc.stdin.write(payload, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  notify(method, params = {}) {
    if (!this.proc || this.closed || !this.proc.stdin?.writable) return;
    try {
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n', 'utf8');
    } catch {
      // ignore
    }
  }

  close() {
    this.closed = true;
    for (const [, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('MCP 连接已主动断开'));
    }
    this.pending.clear();
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.kill();
      } catch {}
    }
    this.proc = null;
  }
}

class HttpMcpConnection {
  constructor(cfg) {
    this.cfg = cfg;
    this.sessionId = null;
    this.nextId = 1;
  }

  async request(method, params = {}, timeoutMs = 20000) {
    const url = String(this.cfg.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('HTTP MCP 地址必须以 http:// 或 https:// 开头');
    }
    const id = this.nextId++;
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(this.cfg.headers || {}),
      ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
    };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const newSid = res.headers.get('mcp-session-id');
    if (newSid) this.sessionId = newSid;

    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) throw new Error('HTTP '+res.status+' '+res.statusText);
    if (ct.includes('text/event-stream') && res.body) {
      const reader=res.body.getReader();
      const decoder=new TextDecoder();
      let buffer='';
      try {
        while(true){
          const {value,done}=await reader.read();
          buffer+=decoder.decode(value,{stream:!done});
          const frames=buffer.split(/\r?\n\r?\n/);
          buffer=done?'':frames.pop()||'';
          for(const frame of frames){
            const matched=parseSseJsonRpc(frame).find(m=>m.id===id);
            if(!matched)continue;
            if(matched.error)throw Error(matched.error.message||'MCP 请求失败');
            return matched.result;
          }
          if(done)throw Error('MCP 流已结束，未收到本次请求的结果');
        }
      } finally {await reader.cancel().catch(()=>{});}
    }
    const data=await res.json();
    if(data?.id!==id)throw Error('MCP 返回了其他请求的结果');
    if (data?.error) throw new Error(data.error.message || JSON.stringify(data.error));
    return data?.result;
  }

  async notify(method, params = {}) {
    const url = String(this.cfg.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return;
    try {
      await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(this.cfg.headers || {}),
          ...(this.sessionId ? { 'Mcp-Session-Id': this.sessionId } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      // notifications are best-effort
    }
  }

  close() {
    this.sessionId = null;
  }
}

export class McpClientManager {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, 'mcp_servers.json');
    this.servers = this.loadConfigs();
    this.runtime = new Map(); // id -> { conn, connected, tools, serverInfo, error, lastConnectedAt }
  }

  loadConfigs() {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // fallback empty
    }
    return [];
  }

  saveConfigs() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.configPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.servers, null, 2), 'utf8');
      fs.renameSync(tmp, this.configPath);
    } catch {
      // non-fatal
    }
  }

  serializePublicServer(srv) {
    const rt = this.runtime.get(srv.id) || {};
    const headers = srv.headers || {};
    const maskedHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      maskedHeaders[k] = /auth|token|key|secret/i.test(k) ? maskHeaderValue(v) : v;
    }
    return {
      id: srv.id,
      name: srv.name,
      transport: srv.transport,
      url: srv.url || '',
      command: srv.command || '',
      args: Array.isArray(srv.args) ? srv.args : [],
      enabled: srv.enabled !== false,
      hasHeaders: Object.keys(headers).length > 0,
      headerPreview: maskedHeaders,
      connected: Boolean(rt.connected),
      tools: Array.isArray(rt.tools) ? rt.tools : [],
      serverInfo: rt.serverInfo || null,
      error: rt.error || null,
      lastConnectedAt: rt.lastConnectedAt || null,
    };
  }

  listPublicServers() {
    return this.servers.map((s) => this.serializePublicServer(s));
  }

  upsertServer(input = {}) {
    const id = input.id ? String(input.id).trim() : `mcp-${uuidv4().slice(0, 8)}`;
    const existing = this.servers.find((s) => s.id === id);
    const transport = (input.transport??existing?.transport) === 'stdio' ? 'stdio' : 'http';

    let nextHeaders = existing?.headers ? { ...existing.headers } : {};
    if (input.clearHeaders) {
      nextHeaders = {};
    } else if (input.headers && typeof input.headers === 'object') {
      nextHeaders = { ...nextHeaders, ...sanitizeHeaders(input.headers) };
    }
    if (typeof input.bearerToken === 'string' && input.bearerToken.trim()) {
      nextHeaders.Authorization = `Bearer ${input.bearerToken.trim()}`;
    }

    const args = Array.isArray(input.args)
      ? input.args.map((a) => String(a).trim()).filter(Boolean)
      : typeof input.args === 'string'
        ? input.args
            .split(/\s+/)
            .map((a) => a.trim())
            .filter(Boolean)
        : existing?.args || [];

    const entry = {
      id,
      name: String(input.name || existing?.name || '未命名 MCP 服务').trim(),
      transport,
      url: transport === 'http' ? String(input.url ?? existing?.url ?? '').trim() : '',
      command: transport === 'stdio' ? String(input.command ?? existing?.command ?? '').trim() : '',
      args: transport === 'stdio' ? args : [],
      headers: transport === 'http' ? nextHeaders : {},
      env: input.env && typeof input.env === 'object' ? input.env : existing?.env || {},
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : existing?.enabled ?? true,
      updatedAt: new Date().toISOString(),
    };

    const idx = this.servers.findIndex((s) => s.id === id);
    if (idx >= 0) this.disconnectServer(id);
    if (idx >= 0) this.servers[idx] = entry;
    else this.servers.push(entry);
    this.saveConfigs();
    return this.serializePublicServer(entry);
  }

  deleteServer(id) {
    this.disconnectServer(id);
    const before = this.servers.length;
    this.servers = this.servers.filter((s) => s.id !== id);
    this.runtime.delete(id);
    this.saveConfigs();
    return this.servers.length < before;
  }

  disconnectServer(id) {
    const rt = this.runtime.get(id);
    if (rt?.conn) {
      try {
        rt.conn.close();
      } catch {}
    }
    this.runtime.set(id, {
      conn: null,
      connected: false,
      tools: [],
      serverInfo: null,
      error: null,
      lastConnectedAt: rt?.lastConnectedAt || null,
    });
    const srv = this.servers.find((s) => s.id === id);
    return srv ? this.serializePublicServer(srv) : null;
  }

  disconnectAll() {
    for (const s of this.servers) {
      this.disconnectServer(s.id);
    }
  }

  async connectServer(id) {
    const srv = this.servers.find((s) => s.id === id);
    if (!srv) throw new Error(`未找到 MCP 服务 (${id})`);
    this.disconnectServer(id);

    const conn = srv.transport === 'stdio' ? new StdioMcpConnection(srv) : new HttpMcpConnection(srv);
    try {
      if (srv.transport === 'stdio') conn.start();
      const initRes = await conn.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'Qiyu Studio', version: '1.1.0' },
      });
      await conn.notify('notifications/initialized', {});

      const listRes = await conn.request('tools/list', {});
      if(this.servers.find(item=>item.id===id)!==srv)throw Error('服务配置已更改，请重连');
      const rawTools = Array.isArray(listRes?.tools) ? listRes.tools : [];
      const tools = rawTools.map((t) => ({
        name: String(t.name || ''),
        description: String(t.description || ''),
        inputSchema: t.inputSchema || { type: 'object', properties: {} },
      }));

      this.runtime.set(id, {
        conn,
        connected: true,
        tools,
        serverInfo: initRes?.serverInfo || null,
        error: null,
        lastConnectedAt: new Date().toISOString(),
      });
      return this.serializePublicServer(srv);
    } catch (err) {
      try {
        conn.close();
      } catch {}
      this.runtime.set(id, {
        conn: null,
        connected: false,
        tools: [],
        serverInfo: null,
        error: err?.message || String(err),
        lastConnectedAt: null,
      });
      return this.serializePublicServer(srv);
    }
  }

  getEnabledTools() {
    const out = [];
    for (const srv of this.servers) {
      if (srv.enabled === false) continue;
      const rt = this.runtime.get(srv.id);
      if (!rt?.connected || !Array.isArray(rt.tools)) continue;
      for (const t of rt.tools) {
        out.push({
          serverId: srv.id,
          serverName: srv.name,
          toolName: t.name,
          qualifiedName: `${srv.id}::${t.name}`,
          description: t.description,
          inputSchema: t.inputSchema,
        });
      }
    }
    return out;
  }

  async callTool(serverId, toolName, args = {}) {
    const srv = this.servers.find((s) => s.id === serverId);
    if (!srv) throw new Error(`未找到 MCP 服务 (${serverId})`);
    if(!srv.enabled)throw Error('该 MCP 服务已停用');
    let rt = this.runtime.get(serverId);
    if (!rt?.connected || !rt.conn) {
      await this.connectServer(serverId);
      rt = this.runtime.get(serverId);
    }
    if (!rt?.connected || !rt.conn) {
      throw new Error(rt?.error || `MCP 服务「${srv.name}」未连接`);
    }
    const result = await rt.conn.request(
      'tools/call',
      {
        name: toolName,
        arguments: args && typeof args === 'object' ? args : {},
      },
      30000
    );
    const contentBlocks = Array.isArray(result?.content) ? result.content : [];
    const textOutput = contentBlocks
      .map((b) => (b?.type === 'text' ? b.text : JSON.stringify(b)))
      .filter(Boolean)
      .join('\n')
      .trim();
    return {
      ok: !result?.isError,
      isError: Boolean(result?.isError),
      text: textOutput || JSON.stringify(result || {}),
      raw: result,
    };
  }
}
