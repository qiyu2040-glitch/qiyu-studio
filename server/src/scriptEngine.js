import {storyUnits,timedBeats,scenes,actors,allocate,castForBeat,shortName} from './storyBeats.js'
import { direct, framePrompt } from './director.js';
/**
 * Script breakdown, prompt enhancement, ZH<->EN optimization, and Creation Agent action engine.
 * Automatically leverages local Ollama (if running on 127.0.0.1:11434) and falls back cleanly
 * to a deterministic cinematic MiniMax H3 storyboard planner so every action works offline reliably.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { localVlm } from './localVlmService.js';
import { STUDIO_CONFIG } from './config.js';
import { auditStoryboardForH3 } from './storyboardAudit.js';

const execFileAsync = promisify(execFile);
const PYTHON_EXE = STUDIO_CONFIG.toolsPython;

const SHOT_SCALES = ['远景 Establishing', '全景 Wide', '中景 Medium', '中近景 Medium Close-Up', '特写 Close-Up', '推轨跟拍 Tracking'];
const CAMERA_MOVES = [
  '缓慢推镜 Slow Push-In',
  '横移跟拍 Lateral Tracking',
  '低机位仰拍 Low-Angle Hero',
  '环绕运镜 Orbit 45°',
  '手持呼吸感 Handheld Subtle',
  '拉远收束 Slow Pull-Out',
];

function splitThinkTags(rawText = '') {
  const s = String(rawText || '');
  const thinkMatches = [];
  const cleaned = s
    .replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner) => {
      if (inner && inner.trim()) thinkMatches.push(inner.trim());
      return '';
    })
    .trim();
  return { text: cleaned, extractedThink: thinkMatches.join('\n\n') };
}

function extractJsonObject(rawText = '') {
  const s = String(rawText || '').trim();
  if (!s) return null;
  try {
    const obj = JSON.parse(s);
    if (obj && typeof obj === 'object') return obj;
  } catch {
    // continue
  }
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) {
    try {
      const obj = JSON.parse(fence[1].trim());
      if (obj && typeof obj === 'object') return obj;
    } catch {
      // continue
    }
  }
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const obj = JSON.parse(s.slice(start, end + 1));
      if (obj && typeof obj === 'object') return obj;
    } catch {
      // ignore
    }
  }
  return null;
}

function requestTimeout(ms, signal) {
  const timeout = AbortSignal.timeout(ms);
  return signal && AbortSignal.any ? AbortSignal.any([signal,timeout]) : timeout;
}

async function tryOllamaChatMessages(messages, { timeoutMs = 90000, fast = false, signal, quickPrompt = false } = {}) {
  try {
    const tagsRes = await fetch('http://127.0.0.1:11434/api/tags', { signal: requestTimeout(1200, signal) });
    if (!tagsRes.ok) return null;
    const tags = await tagsRes.json();
    const candidates = (tags?.models || []).filter(
      (m) => m?.name && !/embed|bge|mxbai|rerank|nomic/i.test(String(m.name))
    );
    if (!candidates.length) return null;
    const sorted = fast
      ? [...candidates].sort((a, b) => (Number(a.size) || Number.MAX_SAFE_INTEGER) - (Number(b.size) || Number.MAX_SAFE_INTEGER))
      : candidates;
    const model = sorted[0]?.name;
    if (!model) return null;

    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        ...(fast ? { think: false, options: { num_predict: 1024 } } : {}),
        keep_alive: 0, // Immediately unload from VRAM so ComfyUI keeps full GPU clean!
        messages,
      }),
      signal: requestTimeout(timeoutMs, signal),
    });
    if (!res.ok) { if (quickPrompt) return {apiError:'Ollama 返回 HTTP '+res.status}; return null; }
    const data = await res.json();
    const rawContent = data?.message?.content || '';
    const { text, extractedThink } = splitThinkTags(rawContent);
    const reasoning = [data?.message?.thinking, extractedThink].filter(Boolean).join('\n\n').trim();
    return { text, reasoning, provider: `Ollama (${model})` };
  } catch (err) {
    if (quickPrompt && err.name === 'TimeoutError') return {apiError:'Ollama 响应超时，请检查模型是否可用'};
    return null;
  }
}

async function tryCustomLlmChatMessages(llmConfig, messages, { timeoutMs = 120000, maxTokens, fast = false, signal } = {}) {
  if (!llmConfig?.enabled || !llmConfig?.baseUrl || !llmConfig?.apiKey || !llmConfig?.model) {
    return { result: null, error: null };
  }
  const base = String(llmConfig.baseUrl).replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const modelId = String(llmConfig.model);
  const isDeepSeekV4 = /deepseek-(flash|v4)/i.test(modelId);
  const isReasonerModel = /(deepseek-r1|deepseek-v4|deepseek-flash|reasoner|o1|o3|qwq|thinking)/i.test(modelId);
  const body = {
    model: modelId,
    messages,
    ...(isDeepSeekV4 ? { reasoning_effort: fast ? 'low' : 'high' } : {}),
    ...(isReasonerModel ? {} : { temperature: Number(llmConfig.temperature ?? 0.7) }),
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
  };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${llmConfig.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: requestTimeout(timeoutMs, signal),
    });
    const rawBody = await res.text();
    if (!res.ok) {
      return {
        result: null,
        error: `大模型 API 返回 HTTP ${res.status}: ${rawBody.slice(0, 180)}`,
      };
    }
    const data = JSON.parse(rawBody);
    const msg = data?.choices?.[0]?.message || {};
    const rawContent = typeof msg.content === 'string' ? msg.content : '';
    const nativeReasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim() : '';
    const { text, extractedThink } = splitThinkTags(rawContent);
    const reasoning = [nativeReasoning, extractedThink].filter(Boolean).join('\n\n').trim();
    if (!text) {
      return { result: null, error: '大模型 API 返回内容为空' };
    }
    return {
      result: {
        text,
        reasoning,
        provider: `${llmConfig.providerName || 'Custom LLM'} (${llmConfig.model})`,
      },
      error: null,
    };
  } catch (err) {
    return {
      result: null,
      error: `调用大模型 API 失败: ${err?.name === 'TimeoutError' ? `请求超时 (${Math.round(timeoutMs / 1000)}s)` : err?.message || String(err)}`,
    };
  }
}

async function tryCustomLlmChatMessagesStream(
  llmConfig,
  messages,
  { timeoutMs = 180000, maxTokens = 6144, signal, onReasoningDelta, onContentDelta } = {}
) {
  if (!llmConfig?.enabled || !llmConfig?.baseUrl || !llmConfig?.apiKey || !llmConfig?.model) {
    return { result: null, error: null };
  }
  if (signal?.aborted) {
    return { result: null, error: '已手动停止推演', aborted: true };
  }
  const base = String(llmConfig.baseUrl).replace(/\/+$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const modelId = String(llmConfig.model);
  const isDeepSeekV4 = /deepseek-(flash|v4)/i.test(modelId);
  const isReasonerModel = /(deepseek-r1|deepseek-v4|deepseek-flash|reasoner|o1|o3|qwq|thinking)/i.test(modelId);
  const body = {
    model: modelId,
    messages,
    stream: true,
    ...(isDeepSeekV4 ? { reasoning_effort: 'high' } : {}),
    ...(isReasonerModel ? {} : { temperature: Number(llmConfig.temperature ?? 0.7) }),
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
  };

  try {
    const fetchSignal =
      signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal])
        : signal || AbortSignal.timeout(timeoutMs);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
        Authorization: `Bearer ${llmConfig.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: fetchSignal,
    });

    if (!res.ok) {
      const rawErr = await res.text().catch(() => '');
      return {
        result: null,
        error: `大模型 API 返回 HTTP ${res.status}: ${rawErr.slice(0, 180)}`,
      };
    }

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    // Some OpenAI-compatible proxies ignore stream:true and return plain JSON
    if (!contentType.includes('text/event-stream') && !res.body) {
      const rawBody = await res.text();
      const data = JSON.parse(rawBody);
      const msg = data?.choices?.[0]?.message || {};
      const rawContent = typeof msg.content === 'string' ? msg.content : '';
      const nativeReasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim() : '';
      const { text, extractedThink } = splitThinkTags(rawContent);
      const reasoning = [nativeReasoning, extractedThink].filter(Boolean).join('\n\n').trim();
      if (reasoning) onReasoningDelta?.(reasoning);
      if (text) onContentDelta?.(text);
      if (!text) return { result: null, error: '大模型 API 返回内容为空' };
      return {
        result: {
          text,
          reasoning,
          provider: `${llmConfig.providerName || 'Custom LLM'} (${llmConfig.model})`,
        },
        error: null,
      };
    }

    // If server returned JSON despite stream:true (with body present)
    if (contentType.includes('application/json')) {
      const rawBody = await res.text();
      const data = JSON.parse(rawBody);
      const msg = data?.choices?.[0]?.message || {};
      const rawContent = typeof msg.content === 'string' ? msg.content : '';
      const nativeReasoning = typeof msg.reasoning_content === 'string' ? msg.reasoning_content.trim() : '';
      const { text, extractedThink } = splitThinkTags(rawContent);
      const reasoning = [nativeReasoning, extractedThink].filter(Boolean).join('\n\n').trim();
      if (reasoning) onReasoningDelta?.(reasoning);
      if (text) onContentDelta?.(text);
      if (!text) return { result: null, error: '大模型 API 返回内容为空' };
      return {
        result: {
          text,
          reasoning,
          provider: `${llmConfig.providerName || 'Custom LLM'} (${llmConfig.model})`,
        },
        error: null,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuffer = '';
    let nativeReasoningAcc = '';
    let rawContentAcc = '';
    // Track inline <think>...</think> state for live reasoning stream on models without reasoning_content
    let insideThink = false;
    let pendingTagBuf = '';

    const handleContentChunk = (piece) => {
      rawContentAcc += piece;
      pendingTagBuf += piece;
      while (pendingTagBuf.length > 0) {
        if (!insideThink) {
          const openIdx = pendingTagBuf.search(/<think>/i);
          if (openIdx >= 0) {
            const before = pendingTagBuf.slice(0, openIdx);
            if (before) onContentDelta?.(before);
            pendingTagBuf = pendingTagBuf.slice(openIdx + 7);
            insideThink = true;
          } else {
            // Keep tail <= 6 chars in case '<think' spans chunk boundary
            const safeLen = Math.max(0, pendingTagBuf.length - 6);
            if (safeLen > 0) {
              onContentDelta?.(pendingTagBuf.slice(0, safeLen));
              pendingTagBuf = pendingTagBuf.slice(safeLen);
            }
            break;
          }
        } else {
          const closeIdx = pendingTagBuf.search(/<\/think>/i);
          if (closeIdx >= 0) {
            const inside = pendingTagBuf.slice(0, closeIdx);
            if (inside) onReasoningDelta?.(inside);
            pendingTagBuf = pendingTagBuf.slice(closeIdx + 8);
            insideThink = false;
          } else {
            const safeLen = Math.max(0, pendingTagBuf.length - 7);
            if (safeLen > 0) {
              onReasoningDelta?.(pendingTagBuf.slice(0, safeLen));
              pendingTagBuf = pendingTagBuf.slice(safeLen);
            }
            break;
          }
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      lineBuffer += decoder.decode(value, { stream: true });
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload);
          const delta = chunk?.choices?.[0]?.delta || {};
          const rDelta =
            typeof delta.reasoning_content === 'string'
              ? delta.reasoning_content
              : typeof delta.reasoning === 'string'
                ? delta.reasoning
                : '';
          if (rDelta) {
            nativeReasoningAcc += rDelta;
            onReasoningDelta?.(rDelta);
          }
          if (typeof delta.content === 'string' && delta.content) {
            handleContentChunk(delta.content);
          }
        } catch {
          // Ignore malformed keep-alive chunk
        }
      }
    }

    if (pendingTagBuf) {
      if (insideThink) onReasoningDelta?.(pendingTagBuf);
      else onContentDelta?.(pendingTagBuf);
    }

    const { text, extractedThink } = splitThinkTags(rawContentAcc);
    const reasoning = [nativeReasoningAcc.trim(), extractedThink].filter(Boolean).join('\n\n').trim();
    if (!text) {
      return { result: null, error: '大模型流式 API 返回内容为空' };
    }
    return {
      result: {
        text,
        reasoning,
        provider: `${llmConfig.providerName || 'Custom LLM'} (${llmConfig.model})`,
      },
      error: null,
    };
  } catch (err) {
    if (signal?.aborted) {
      return { result: null, error: '已手动停止推演', aborted: true };
    }
    return {
      result: null,
      error: `流式调用大模型 API 失败: ${err?.name === 'TimeoutError' ? '请求超时 (180s)' : err?.message || String(err)}`,
    };
  }
}

export async function callConfiguredLlmMessagesStream(llmConfig, messages, options = {}, callbacks = {}) {
  let apiError = null;
  if (options.signal?.aborted) {
    return { text: '', reasoning: '', provider: null, apiError: '已手动停止推演', aborted: true };
  }
  if (llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.apiKey && llmConfig?.model) {
    callbacks.onStatus?.(`正在连接 ${llmConfig.providerName || '大模型 API'} (${llmConfig.model})…`);
    const custom = await tryCustomLlmChatMessagesStream(llmConfig, messages, {
      ...options,
      onReasoningDelta: callbacks.onReasoningDelta,
      onContentDelta: callbacks.onContentDelta,
    });
    if (custom.aborted || options.signal?.aborted) {
      return { text: '', reasoning: '', provider: null, apiError: '已手动停止推演', aborted: true };
    }
    if (custom.result) return { ...custom.result, apiError: null };
    if (custom.error) apiError = custom.error;
  }

  if (options.signal?.aborted) {
    return { text: '', reasoning: '', provider: null, apiError: '已手动停止推演', aborted: true };
  }
  callbacks.onStatus?.('正在尝试本机 Ollama…');
  const ollama = await tryOllamaChatMessages(messages, options);
  if (options.signal?.aborted) {
    return { text: '', reasoning: '', provider: null, apiError: '已手动停止推演', aborted: true };
  }
  if (ollama?.text) {
    if (ollama.reasoning) callbacks.onReasoningDelta?.(ollama.reasoning);
    callbacks.onContentDelta?.(ollama.text);
    return { ...ollama, apiError };
  }

  if (options.signal?.aborted) {
    return { text: '', reasoning: '', provider: null, apiError: '已手动停止推演', aborted: true };
  }
  try {
    callbacks.onStatus?.('正在使用本地离线语义引擎推演…');
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    const usr = messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n');
    const vlmText = await localVlm.chatText(sys, messages.length===2&&messages[1].role==='user'?messages[1].content:usr, { maxTokens: options.localMaxTokens || 1024 });
    if (vlmText?.text) {
      const { text, extractedThink } = splitThinkTags(vlmText.text);
      if (extractedThink) callbacks.onReasoningDelta?.(extractedThink);
      callbacks.onContentDelta?.(text);
      return { text, reasoning: extractedThink, provider: vlmText.provider, apiError };
    }
  } catch {
    // Graceful fallback
  }
  return { text: '', reasoning: '', provider: null, apiError };
}

export async function callConfiguredLlmMessages(llmConfig, messages, options = {}) {
  let apiError = null;
  const custom = await tryCustomLlmChatMessages(llmConfig, messages, options);
  if (custom.result) return { ...custom.result, apiError: null };
  if (custom.error) apiError = custom.error;
  if (options.quickPrompt && (apiError || options.signal?.aborted)) return { text: "", apiError };

  const ollama = await tryOllamaChatMessages(messages, {
    signal: options.signal, quickPrompt: options.quickPrompt,
    timeoutMs: options.ollamaTimeoutMs || options.timeoutMs || 90000,
    fast: Boolean(options.fast),
  });
  if (ollama?.text) return { ...ollama, apiError };
  if (options.quickPrompt && (ollama?.apiError || options.signal?.aborted || !localVlm.loaded)) {
    return {text:"", apiError:ollama?.apiError || apiError};
  }

  // Local Qwen2.5-VL-3B-Instruct offline semantic engine fallback
  try {
    const sys = messages.find((m) => m.role === 'system')?.content || '';
    const usr = messages
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n\n');
    const vlmText = await localVlm.chatText(sys, usr, {
      maxTokens: options.localMaxTokens || 768,
      timeoutMs: options.localTimeoutMs || 90000,
    });
    if (vlmText?.text) {
      const { text, extractedThink } = splitThinkTags(vlmText.text);
      return { text, reasoning: extractedThink, provider: vlmText.provider, apiError };
    }
  } catch {
    // Graceful fallback
  }
  return { text: '', reasoning: '', provider: null, apiError };
}

export async function callConfiguredLLM(llmConfig, systemPrompt, userPrompt, options = {}) {
  const res = await callConfiguredLlmMessages(
    llmConfig,
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    options
  );
  if (res.text) return res;
  if (options.returnError) return res;
  return null;
}

export async function fetchLlmModels(llmConfig) {
  if (!llmConfig?.baseUrl || !llmConfig?.apiKey) {
    return { ok: false, models: [], error: '请先填写 API Base URL 与 API Key' };
  }
  const rawBase = String(llmConfig.baseUrl).replace(/\/+$/, '');
  const base = rawBase.replace(/\/chat\/completions$/i, '');
  const endpoint = base.endsWith('/models') ? base : `${base}/models`;
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${llmConfig.apiKey}`,
      },
      signal: AbortSignal.timeout(15000),
    });
    const textBody = await res.text();
    if (!res.ok) {
      return { ok: false, models: [], error: `HTTP ${res.status}: ${textBody.slice(0, 160)}` };
    }
    const data = JSON.parse(textBody);
    const list = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.models)
        ? data.models
        : [];
    const ids = Array.from(
      new Set(
        list
          .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
          .map((s) => String(s).trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    return { ok: true, models: ids, count: ids.length };
  } catch (err) {
    return { ok: false, models: [], error: err.message || '拉取模型列表失败' };
  }
}

export async function testLlmConnection(llmConfig) {
  const t0 = Date.now();
  if (llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.apiKey && llmConfig?.model) {
    const base = String(llmConfig.baseUrl).replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const isDeepSeekV4 = /deepseek-(flash|v4)/i.test(String(llmConfig.model));
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: llmConfig.model,
          ...(isDeepSeekV4 ? { reasoning_effort: 'low' } : {}),
          max_tokens: 256,
          messages: [{ role: 'user', content: '请回复：连接成功' }],
        }),
        signal: AbortSignal.timeout(25000),
      });
      const textBody = await res.text();
      if (!res.ok) {
        return { ok: false, latencyMs: Date.now() - t0, error: `HTTP ${res.status}: ${textBody.slice(0, 180)}` };
      }
      const data = JSON.parse(textBody);
      const msgObj = data?.choices?.[0]?.message || {};
      const reply = msgObj.content || msgObj.reasoning_content || 'OK';
      return {
        ok: true,
        provider: `${llmConfig.providerName || 'OpenAI 兼容 API'} (${llmConfig.model})`,
        latencyMs: Date.now() - t0,
        sampleReply: String(reply).trim().slice(0, 80),
      };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, error: err.message };
    }
  }
  const ollama = await tryOllamaChatMessages(
    [
      { role: 'system', content: 'Reply briefly in Chinese.' },
      { role: 'user', content: '测试连接，请回复连接成功' },
    ],
    { timeoutMs: 20000 }
  );
  if (ollama?.text) {
    return { ok: true, provider: ollama.provider, latencyMs: Date.now() - t0, sampleReply: ollama.text.slice(0, 80) };
  }
  return {
    ok: false,
    latencyMs: Date.now() - t0,
    error: '未启用自定义大模型 API，且本机 Ollama (11434) 未运行。填入 Base URL + API Key + Model 即可连接满血大模型。',
  };
}

function normalizeBible(rawBible, existingBible = null, fallbackCharacters = []) {
  const src = rawBible && typeof rawBible === 'object' ? rawBible : null;
  const prev = existingBible && typeof existingBible === 'object' ? existingBible : null;
  if (!src && !prev) return null;

  const base = src || prev;
  const rawChars = Array.isArray(src?.characters)
    ? src.characters
    : Array.isArray(prev?.characters)
      ? prev.characters
      : [];
  const cleanChars = rawChars
    .filter((c) => c && (c.name || c.appearanceLock || c.anchorPrompt))
    .slice(0, 8)
    .map((c, idx) => {
      const slot = Math.max(1, Math.min(8, Math.round(Number(c.slot) || idx + 1)));
      const name = String(c.name || `角色${slot}`).trim();
      const appearanceLock = String(c.appearanceLock || c.appearance || c.description || '').trim();
      const anchorPrompt = String(
        c.anchorPrompt ||
          c.portraitPrompt ||
          (appearanceLock ? `${name}，${appearanceLock}，电影实拍定妆剧照，35mm 镜头清晰面部细节，自然棚拍轮廓光` : '')
      ).trim();
      const voiceHint = String(c.voiceHint || c.voice || '').trim();
      return { slot, name, appearanceLock, anchorPrompt, voiceHint };
    });

  // If still empty and global library characters exist, seed from library
  const finalChars =
    cleanChars.length > 0
      ? cleanChars
      : (fallbackCharacters || []).slice(0, 4).map((c, idx) => ({
          slot: idx + 1,
          name: String(c.name || `角色${idx + 1}`).trim(),
          appearanceLock: String(c.description || c.prompt || '').trim(),
          anchorPrompt: String(c.prompt || c.description || '').trim(),
          voiceHint: '',
        }));

  const rawLocs = Array.isArray(src?.locations)
    ? src.locations
    : Array.isArray(prev?.locations)
      ? prev.locations
      : [];
  const cleanLocs = rawLocs
    .filter((l) => l && (l.name || l.lighting || l.atmosphere))
    .slice(0, 120)
    .map((l, idx) => ({
      name: String(l.name || `场景${idx + 1}`).trim(),
      lighting: String(l.lighting || '').trim(),
      atmosphere: String(l.atmosphere || '').trim(),
    }));

  return {
    visualStyle: String(src?.visualStyle ?? prev?.visualStyle ?? base?.visualStyle ?? '').trim(),
    colorPalette: String(src?.colorPalette ?? prev?.colorPalette ?? base?.colorPalette ?? '').trim(),
    audioTone: String(src?.audioTone ?? prev?.audioTone ?? base?.audioTone ?? '').trim(),
    characters: finalChars,
    locations: cleanLocs,
  };
}

function normalizeShotItem(rawShot, idx, fallbackDuration, fallbackChar, limit=15) {
  const dur = Math.max(Math.min(3,limit), Math.min(limit, Math.round(Number(rawShot?.duration) || fallbackDuration || 5)));
  const modeRaw = String(rawShot?.recommendedMode || '').toLowerCase();
  const mode = ['t2v', 'i2v', 'flf2v', 'ref2va'].includes(modeRaw)
    ? modeRaw
    : idx === 0
      ? 'ref2va'
      : 'flf2v';
  const visual = String(rawShot?.visual || '').trim();
  const audio = String(rawShot?.dialogueAudio || rawShot?.audio || '自然空间环境声与材质拟音').trim();
  const location = String(rawShot?.location || rawShot?.scene || '').trim();
  const transitionNote = String(rawShot?.transitionNote || rawShot?.transition || '').trim();
  let h3Prompt = String(rawShot?.h3Prompt || '').trim();
  if (!h3Prompt) {
    h3Prompt=framePrompt([location,rawShot?.scale,rawShot?.camera,visual].filter(Boolean).join('。'),audio);
  }
  return {
    id: `shot-${idx + 1}`,
    shotNumber: idx + 1,
    arc: String(rawShot?.arc || `第 ${idx + 1} 幕`).trim(),
    location,
    scale: String(rawShot?.scale || SHOT_SCALES[idx % SHOT_SCALES.length]).trim(),
    camera: String(rawShot?.camera || CAMERA_MOVES[idx % CAMERA_MOVES.length]).trim(),
    duration: dur,
    character: String(rawShot?.character || fallbackChar || '主角').trim(),
    recommendedMode: mode,
    transitionNote,
    visual: visual || `镜头 ${idx + 1}`,
    dialogueAudio: audio,
    h3Prompt,
  };
}

function formatBibleForPrompt(bible) {
  if (!bible || typeof bible !== 'object') return '（尚未建立制作圣经，请在本次拆镜时先建立完整的 bible：统一视觉风格、色调、音景基调、角色 <Picture N> 锚点及主要场景光影）';
  const lines = [];
  if (bible.visualStyle) lines.push(`- 视觉风格：${bible.visualStyle}`);
  if (bible.colorPalette) lines.push(`- 色彩影调：${bible.colorPalette}`);
  if (bible.audioTone) lines.push(`- 声音基调：${bible.audioTone}`);
  if (Array.isArray(bible.characters) && bible.characters.length) {
    lines.push('- 角色锚点表：');
    for (const c of bible.characters) {
      lines.push(`  * <Picture ${c.slot}> ${c.name}: 外观锁定=${c.appearanceLock || '未填'}${c.voiceHint ? ` | 声线=${c.voiceHint}` : ''}`);
    }
  }
  if (Array.isArray(bible.locations) && bible.locations.length) {
    lines.push('- 场景光影表：');
    for (const l of bible.locations) {
      lines.push(`  * ${l.name}: 光影=${l.lighting || '未填'} | 氛围=${l.atmosphere || '未填'}`);
    }
  }
  return lines.length ? lines.join('\n') : '（制作圣经内容为空，请补全）';
}

export async function breakdownScript(options={}) {
  const limit=Math.min(60,Math.max(1,Math.round(+options.maxSeconds||15)));
  const target=Math.max(1,Math.min(7200,Math.round(+options.targetDurationSec||60)));
  const units=storyUnits(String(options.story||''));
  const requested=Math.max(1,Math.min(120,Math.round(+options.shotCount||target/5)));
  const count=Math.max(requested,scenes(units).length,Math.ceil(target/limit));
  if(count>target)throw Error('场次或镜头数超过总秒数，请增加时长，每镜至少 1 秒');
  if(count>120)throw Error('需要超过 120 镜，请按章节分别拆镜');
  const result=await planScript({...options,targetDurationSec:target,shotCount:count,limit});
  const durations=allocate(result.shots.map(s=>s.duration),target,Math.min(limit,Math.max(1,Math.min(3,Math.floor(target/result.shots.length)))),limit);
  const beats=timedBeats(units,result.shots.length,target,limit);
  const source=String(options.story||'').split(/\r?\n/);
  const shots=result.shots.map((s,i)=>{
    const original=s.sourceText?.split('\n')[0];
    const expected=beats[i]?.sourceLine;
    const matched=original&&source[expected-1]?.includes(original)?expected:original?source.findIndex(t=>t.includes(original))+1:0;
    return {...s,duration:durations[i],sourceText:s.sourceText||beats[i]?.sourceText,sourceLine:matched||expected,estimatedSource:!s.sourceText||!matched};
  });
  const bible=result.bible;
  if(bible)for(const u of units)if(u.scene&&!bible.locations.some(l=>l.name===u.scene))bible.locations.push({name:u.scene,lighting:'',atmosphere:''});
  return {...result,shots,totalDurationSec:durations.reduce((a,b)=>a+b,0),audit:auditStoryboardForH3({shots,bible,story:options.story})};
}
async function planScript({
  limit=15, inputMode='script', previousShot='', castOnly=false,
  story = '',
  targetDurationSec = 60,
  shotCount,
  characters = [],
  bible = null,
  storyboardSkill = null,
  llmConfig = null,
  activeSkills = [],
}) {
  const rawInput = story.trim() || '雨夜霓虹下的都市，主角在黎明前完成一场关键抉择。';
  // Explicit selection overrides library order and partial name matches.
  if (castOnly === true) {
    if(!Array.isArray(bible?.characters)||!bible.characters.length||bible.characters.length>8)
      throw Error('请选定 1 到 8 位出场角色');
    characters = bible.characters.map(c=>({name:c.name,description:c.appearanceLock,prompt:c.anchorPrompt,slot:c.slot}));
  } else {
    characters = characters.filter(c => c.name && rawInput.includes(c.name));
  }
  const theme = rawInput
    .replace(/^(请|帮我|给我|我想|需要)?(写|生成|做|创作)?(一个|一部|一段)?(\d+\s*(分钟|分|秒))?(的)?/g, '')
    .replace(/(长视频|短片|微电影)?(剧本|分镜)?(并|然后)?(搭建|搭|生成)?(画布)?(流水线|工作流)?$/g, '')
    .trim() || '原创短片';

  const resolvedCount=shotCount;
  // Split on sentence boundaries and carry the production bible across requests.
  const units=storyUnits(rawInput);
  if (resolvedCount>12 && units.length>=Math.ceil(resolvedCount/12)) {
    const sentences=units;
    const batches=Math.ceil(resolvedCount/12);
    const parts=[], shots=[];
    let shared=bible;
    for(let i=0;i<batches;i++){
      const take=n=>Math.floor(n*(i+1)/batches)-Math.floor(n*i/batches);
      const start=Math.floor(sentences.length*i/batches);
      const section=sentences.slice(start,start+take(sentences.length)).map((u,j,a)=>(u.scene&&u.scene!==a[j-1]?.scene?'场景：'+u.scene+'\n':'')+u.text).join('\n');
      const count=take(resolvedCount);
      const last=shots.at(-1);
      const part=await planScript({story:section,limit,inputMode,castOnly,previousShot:last?[last.location,last.character,last.visual,last.transitionNote].join(' / '):'',shotCount:Math.max(count,scenes(storyUnits(section)).length),targetDurationSec:Math.round((targetDurationSec||resolvedCount*5)*(shots.length+count)/resolvedCount)-Math.round((targetDurationSec||resolvedCount*5)*shots.length/resolvedCount),characters,bible:shared,storyboardSkill,llmConfig,activeSkills});
      parts.push(part);
      const cast=[...(shared?.characters||[])];
      const slots=new Map();
      for(const actor of part.bible?.characters||[]){
        let known=cast.find(c=>c.name===actor.name);
        if(!known && cast.length<4){
          known={...actor,slot:[1,2,3,4].find(n=>!cast.some(c=>Number(c.slot)===n))};
          cast.push(known);
        }
        slots.set(Number(actor.slot),known?'<Picture '+known.slot+'>':actor.name);
      }
      shared={...(shared||part.bible),characters:cast};
      const remap=value=>String(value||'').replace(/<Picture\s+(\d+)>/gi,(_,n)=>slots.get(+n)||'');
      for(const shot of part.shots){
        const h3Prompt=remap(shot.h3Prompt);
        shots.push({...shot,h3Prompt,visual:remap(shot.visual),id:'shot-'+(shots.length+1),shotNumber:shots.length+1,
          recommendedMode:shot.recommendedMode==='ref2va'&&!h3Prompt.includes('<Picture ')?'t2v':shot.recommendedMode});
      }
    }
    const offline=parts.find(p=>p.usedFallback);
    if(shared)shared.locations=[...new Map(parts.flatMap(p=>p.bible?.locations||[]).map(l=>[l.name,l])).values()];
    return {...parts[0],shots,bible:shared,shotCount:shots.length,totalDurationSec:shots.reduce((n,v)=>n+v.duration,0),
      audit:auditStoryboardForH3({shots,bible:shared}),usedFallback:Boolean(offline),fallbackReason:offline?.fallbackReason||null,
      provider:[...new Set(parts.map(p=>p.provider))].join(' / ')};
  }
  const perShotSec = Math.max(1, Math.min(limit, Math.round(targetDurationSec/resolvedCount)));

  const charListText = (characters || []).length
    ? characters.map((c, i) => `<Picture ${castOnly === true ? c.slot : i + 1}> ${c.name}: ${c.description || c.prompt || ''}`).join('\n')
    : '（角色库暂无固定角色，请根据故事在 bible.characters 中设计角色外观锚点并分配 <Picture 1>, <Picture 2>...）';

  const primarySkillBlock = storyboardSkill
    ? `\n\n【主挂载分镜导演 Skill：${storyboardSkill.name}】\n${String(storyboardSkill.body || storyboardSkill.description || '').slice(0, 3200)}`
    : '';

  const extraSkillsText = (activeSkills || [])
    .filter((s) => s && s.id !== storyboardSkill?.id)
    .map((s) => `[Skill: ${s.name}] ${s.promptPrefix || ''} ${s.promptSuffix || ''} ${(s.body || '').slice(0, 500)}`.trim())
    .join('\n');

  // 1. REAL LLM Film Director Storyboard Breakdown (with Production Bible + explicit reasoning + structured JSON)
  const sysPrompt = `你是顶级电影导演兼 AI 视频分镜总监（精通 MiniMax H3 音画同步工作流）。
逐镜提取原文事件，禁止加入无关角色。对白逐字归属说话人；把抽象心理转为停顿、视线和动作结果。连续对话维持轴线，给出听者反应，切换地点先交代空间。根据对白字数和动作节奏分配1到${limit}秒，不要机械等分；短镜只做一个动作。请先在脑中建立整片的「制作圣经 (bible)」（固定全片画风、色调、声音基调、每位出场角色的 <Picture N> 不可变外观锚点与主要场景光影），再严格按用户故事拆解出 ${resolvedCount} 个连贯镜头（总时长约 ${targetDurationSec} 秒，每镜最长 ${limit} 秒，紧扣用户故事）。${primarySkillBlock}

MiniMax H3 硬性防崩规范（后续将由自动质检引擎逐条打分）：
1. **绝对禁止否定词（CFG=1）**：h3Prompt 中严禁出现“不要/禁止/切勿/避免/没有/无水印/no/without/don't/never/avoid”；无配乐仅在 \`non_diegetic_music:\` 填 \`N/A\`。
2. **官方三段式结构**：每条 \`h3Prompt\` 必须包含 \`integrated_multimodal_description:\`、\`[Shot 1]\`（可选 1 次 \`[Shot 2]\` 切镜）、\`overall_soundscape:\`、\`non_diegetic_music:\`。
3. **单镜动作密度上限**：5 秒镜头只放 1 个核心物理动作 + 最多 1 次切镜，绝不堆砌一长串连续大事件。
4. **景别交替律**：严禁连续 3 镜使用同一类型景别（如连续 3 个中景）。
5. **角色锚点锁死**：所有 \`ref2va\` 镜头及出场角色的镜头，必须在 \`h3Prompt\` 中显式写入对应 \`<Picture N>\`。
6. **首尾帧转场纪律**：第 1 镜和跨场景切换的第 1 镜强制用 \`ref2va\`；同场景连续动作用 \`flf2v\` 且必须在 \`transitionNote\` 写清承接与收尾姿态。

只输出一个严格合法的 JSON 对象（不要输出多余解释），结构如下：
{
  "thinking": "导演深度构思（150-320字中文）：1) 情绪弧光与节奏；2) 视觉/角色/光影锚点统一策略；3) 景别交替与 ref2va/flf2v 分工；4) 32kHz 声景设计",
  "title": "贴合本故事的短片片名",
  "bible": {
    "visualStyle": "全片摄影机/镜头/画面质感基调（如 35mm 变形宽银幕电影实拍，柔和胶片颗粒）",
    "colorPalette": "主色调与冷暖对比方案",
    "audioTone": "全片环境声与配乐基调",
    "characters": [
      {
        "slot": 1,
        "name": "角色名",
        "appearanceLock": "年龄、脸型、发型发色、唯一标志性服装与配饰（全片严格不变）",
        "anchorPrompt": "可直接用于生图节点的高精度定妆照正向提示词（中英均可，无否定词）",
        "voiceHint": "声线与情绪语气提示"
      }
    ],
    "locations": [
      { "name": "主要场景名", "lighting": "固定光源方向与色温", "atmosphere": "环境材质、天气与细节元素" }
    ]
  },
  "shots": [
    {
      "arc": "本镜剧情节点（4-8字）",
      "location": "所在场景名（需与 bible.locations 对应）",
      "scale": "景别（如：远景 Establishing / 中景 Medium / 中近景 MCU / 特写 Close-Up）",
      "camera": "运镜（如：缓慢推镜 Slow Push-In / 横移跟拍）",
      "duration": ${perShotSec},
      "character": "本镜出场角色名",
      "recommendedMode": "ref2va 或 flf2v 或 i2v 或 t2v",
      "transitionNote": "与上一镜的衔接逻辑及本镜结尾定格姿态（flf2v 必填）",
      "visual": "中文分镜画面与动作说明（纯正向可见描写）",
      "dialogueAudio": "中文对白、空间底噪、拟音与配乐设计",
      "h3Prompt": "完整的 MiniMax H3 官方三段式正向提示词（显式含 <Picture N>）"
    }
  ]
}`;

  const userPrompt = `【输入类型】${({idea:'将一句话展开为起因、行动、结果，给出可拍的视听细节，补写标注为导演建议',ad:'广告片。锁定产品形状和颜色，按需求、操作、卖点证据、使用结果和口播拆解。禁止虚构参数。产品和卖点不是人物。',table:'按原表顺序保留镜号、时长和对白，不改写台词。'})[inputMode]||'完整剧本。不得改词、合并场次、虚构新剧情。'}
每镜另返回 suggestion 布尔值标明补写，sourceText 字段逐字摘录对应原句。对白仅放说话人和原句，音效另写进提示词。上段收尾状态：${previousShot||'开场'}。
【用户故事 / 创意需求】
${rawInput}

【目标参数】
- 镜头数：${resolvedCount} 个
- 目标总时长：约 ${targetDurationSec} 秒（单镜约 ${perShotSec} 秒）

【已有制作圣经参考】
${formatBibleForPrompt(bible)}

【已有角色锚点库】
${charListText}${extraSkillsText ? `\n\n【附加外部 Skill 规范】\n${extraSkillsText}` : ''}`;

  const llmRes = await callConfiguredLlmMessages(
    llmConfig,
    [
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userPrompt },
    ],
    { timeoutMs: 150000, maxTokens: Math.min(16384,2048+resolvedCount*500), localMaxTokens: Math.min(8192,1024+resolvedCount*350) }
  );

  const parsed=llmRes.text?extractJsonObject(llmRes.text):null;
  const valid=s=>s&&[s.h3Prompt,s.visual].some(t=>typeof t==='string'&&t.trim());
  const partial=new Map();
  if(Array.isArray(parsed?.shots)){
    parsed.shots.forEach((s,i)=>{
      const n=Number(s?.shotNumber)||i+1;
      if(valid(s)&&Number.isInteger(n)&&n>=1&&n<=resolvedCount&&!partial.has(n))partial.set(n,s);
    });
    if(partial.size===resolvedCount){
      const normalizedBible = normalizeBible(parsed.bible, bible, characters);
      const defaultChar = normalizedBible?.characters?.[0]?.name || characters[0]?.name || '主角';
      const normalizedShots=Array.from({length:resolvedCount},(_,idx)=>{
        const s=partial.get(idx+1);
        return {...normalizeShotItem(s,idx,perShotSec,defaultChar,limit),suggestion:s.suggestion===true||inputMode==='idea',sourceText:typeof s.sourceText==='string'&&rawInput.includes(s.sourceText)?s.sourceText:''};
      });
      const combinedThinking = [llmRes.reasoning, parsed.thinking].filter(Boolean).join('\n\n').trim();
      const audit = auditStoryboardForH3({ shots: normalizedShots, bible: normalizedBible });
      return {
        title: String(parsed.title || `${theme.slice(0, 16)}`).trim(),
        thinking: combinedThinking,
        bible: normalizedBible,
        audit,
        skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
        totalDurationSec: normalizedShots.reduce((acc, s) => acc + s.duration, 0),
        shotCount: normalizedShots.length,
        provider: llmRes.provider,
        usedFallback: false,
        fallbackReason: null,
        shots: normalizedShots,
      };
    }
  }

  // 2. Honest Offline Fallback (only when no LLM API / Ollama is configured or call failed)
  let fallbackReason = llmRes.apiError
    ? llmRes.apiError
    : !llmConfig?.enabled || !llmConfig?.apiKey
      ? '尚未配置大模型 API（且未检测到本机 Ollama），当前使用离线基础模板拆解'
      : '大模型返回内容未能解析为标准分镜 JSON，已降级为离线基础模板';

  const isGuofeng = /古风|仙侠|水墨|江湖|剑|武侠|长安|东方/i.test(rawInput);
  const isScifi = /科幻|太空|星际|飞船|火星|机甲/i.test(rawInput);

  const mainLoc = units[0].scene || bible?.locations?.[0]?.name || '';
  const lockedNames=[...new Set([...(bible?.characters||[]),...characters].map(c=>c.name))];
  const speakers=actors(units).filter(n=>!lockedNames.some(k=>shortName(k)===n));
  const portrait=(name,description)=>[name,description,
    isGuofeng?'东方古装写实摄影':isScifi?'科幻电影写实摄影':'写实电影摄影',
    '单人定妆照，正面半身，视线平齐，面部和服装细节清晰，柔和侧光，素色背景'].filter(Boolean).join('，');
  if(partial.size&&parsed.bible)bible=normalizeBible(parsed.bible,bible,characters);
  const fallbackBible = normalizeBible(
    bible || {
      visualStyle: isGuofeng
        ? '35mm 东方写实电影质感，自然柔光与水墨雾气层次'
        : isScifi
          ? '65mm 宽银幕科幻写实摄影，精密金属反光与冷暖体积光'
          : '35mm 变形宽银幕实拍电影质感，浅景深自然胶片颗粒',
      colorPalette: isGuofeng ? '青黛墨绿配暖金灯火与朱红点缀' : isScifi ? '深空冷青蓝配控制台琥珀警报光' : '电影青橙冷暖高质感对比',
      audioTone: '32kHz 立体声真实空间底噪、清晰材质拟音与克制电影配乐',
      characters: [...new Set([...speakers,...characters.map(c=>c.name)])].slice(0,8).map((name,i)=>{
        const match=characters.find(c=>c.name===name);
        return {slot:i+1,name,appearanceLock:match?.description||'',anchorPrompt:match?.prompt||portrait(name,match?.description)};
      }),
      locations: mainLoc ? [
        {
          name: mainLoc,
          lighting: isGuofeng ? '晨雾漫射天光叠加灯笼暖点光源' : isScifi ? '冷白舱顶柔光叠加仪表盘微光' : '自然主光叠加环境轮廓反光',
          atmosphere: isGuofeng ? '薄雾轻绕、青石板湿润反光' : isScifi ? '金属舱壁、微粒浮尘与玻璃倒影' : '真实空间纵深与空气微粒质感',
        },
      ] : [],
    },
    null,
    characters
  );

  if (fallbackBible && bible && castOnly !== true) {
    for (const name of [...speakers,...characters.map(c=>c.name)]) {
      const cast=fallbackBible.characters;
      if(cast.length>=8 || cast.some(c=>c.name===name))continue;
      const slot=[1,2,3,4,5,6,7,8].find(n=>!cast.some(c=>Number(c.slot)===n));
      cast.push({slot,name,appearanceLock:'',anchorPrompt:portrait(name,fallbackBible.visualStyle),voiceHint:''});
    }
  }
  if (fallbackBible) {
    const locs = fallbackBible.locations || (fallbackBible.locations = []);
    const seenLocs = new Set(locs.map(l => String(l.name || '').trim()).filter(Boolean));
    for (const u of units) {
      const loc = String(u.scene || '').trim();
      if (!loc || loc === '原剧本场景' || seenLocs.has(loc)) continue;
      seenLocs.add(loc);
      locs.push({
        name: loc,
        lighting: isGuofeng ? '晨雾漫射天光叠加灯笼暖点光源' : isScifi ? '冷白舱顶柔光叠加仪表盘微光' : '自然主光叠加环境轮廓反光',
        atmosphere: isGuofeng ? '薄雾轻绕、青石板湿润反光' : isScifi ? '金属舱壁、微粒浮尘与玻璃倒影' : '真实空间纵深与空气微粒质感',
      });
    }
  }
  // With no model and only a cast, offer a clearly labeled, editable sample story.
  // Creative instructions must never become shot descriptions.
  let offlineUnits=units;
  if(castOnly===true && !partial.size && units.length===1 &&
      units[0].text===characters.map(c=>c.name).join('、')) {
    const [lead,...others]=characters.map(c=>c.name);
    const witness=others.join('、');
    const steps=witness ? [
      lead+'攥着一封旧信停下脚步。', witness+'认出信封上的字迹。', lead+'伸手递过信封。',
      others[0]+'迟疑片刻才伸出右手。', others[0]+'接过信封。', lead+'松开手转身离开。'
    ] : [
      lead+'从衣袋里拿出一封旧信。', lead+'低头辨认信封上的字迹。', lead+'的手指停在封口处。',
      lead+'沿封口小心拆开信封。',lead+'取出一张空白信纸。',lead+'望着白纸缓缓笑了。'
    ];
    offlineUnits=steps.map(text=>({...units[0],text}));
    fallbackReason='已用「旧信」示例展示选角与调度。可返回填写自己的剧情。'+fallbackReason;
  }
  const userBeats=timedBeats(offlineUnits,resolvedCount,targetDurationSec||resolvedCount*5,limit);
  const arcLabels = ['开场定调', '人物登场', '细节特写', '节奏推进', '冲突揭示', '情绪对峙', '高潮转折', '余韵收束'];

  const shots = [];
  let recentCast=[];
  for (let i = 0; i < resolvedCount; i++) {
    const {beat,location,cut,visual,audio,spoken:dialogue,reaction,duration}=userBeats[i];
    if(partial.has(i+1)){
      const raw=partial.get(i+1);
      shots.push({...normalizeShotItem(raw,i,perShotSec,'',limit),suggestion:raw.suggestion===true||inputMode==='idea',
        sourceText:typeof raw.sourceText==='string'&&rawInput.includes(raw.sourceText)?raw.sourceText:''});
      continue;
    }
    const arc = arcLabels[Math.min(arcLabels.length - 1, Math.floor((i / resolvedCount) * arcLabels.length))];
    const people=fallbackBible?.characters||[];
    const action=userBeats[i].castText;
    if(cut)recentCast=[];
    let cast=castForBeat(action,people);
    // Only resolve collective pronouns when the pair is unambiguous in this scene.
    if(/(?:两人|二人|两位|他俩|她俩|他们俩|她们俩)/.test(action)){
      const pair=recentCast.length===2?recentCast:people.length===2?people:[];
      if(pair.length&&cast.every(c=>pair.includes(c)))cast=pair;
    }else if(!cut && /^(?:把|将|递给|交给|送给|交还给|还给)/.test(action.trim()) &&
      userBeats[i-1]?.sourceLine===userBeats[i].sourceLine && userBeats[i-1]?.sourceText===userBeats[i].sourceText){
      // A split clause can name only the receiver. Keep the unambiguous subject of this same sentence.
      const previous=castForBeat(shots.at(-1)?.character||'',people);
      if(previous.length===1)cast=[...new Set([...previous,...cast])];
    }else if(!cast.length&&!cut&&(/^(她|他)(?!们)/.test(action.trim())||
      userBeats[i-1]?.sourceLine===userBeats[i].sourceLine&&userBeats[i-1]?.sourceText===userBeats[i].sourceText)){
      cast=castForBeat(shots.at(-1)?.character||'',people);
    }
    if(cast.length)recentCast=[...new Set([...recentCast,...cast])];
    const boundChar = cast.map(c=>c.name).join('、') || '';
    const motion = /奔跑|疾驰|坠|追逐|冲出/.test(beat);
    const scale = motion?'全景':dialogue?(cast.length>1?'双人中景':'近景'):SHOT_SCALES[i % SHOT_SCALES.length];
    const camera = motion?'跟随主体运动，保留前方空间':dialogue?'保持视线轴线，焦点跟随说话者':CAMERA_MOVES[i % CAMERA_MOVES.length];
    const resolvedLocation = location || mainLoc;
    const mode = (cast.length || resolvedLocation) ? 'ref2va' : cut ? 't2v' : 'i2v';
    const transitionNote = mode==='i2v'?'承接上镜尾帧':'建立人物和空间关系';
    const visualPrompt=[location&&!visual.includes(location)?location:'',visual].filter(Boolean).join('。')||'保持场景构图';
    const audioDesc = audio||'与画面动作同步的现场环境声';
    const fullH3Prompt = framePrompt([cast.map(c=>'<Picture '+c.slot+'> '+c.name).join('，'),scale,camera,visualPrompt].filter(Boolean).join('。'),audioDesc);

    shots.push({
      id: `shot-${i + 1}`,
      shotNumber: i + 1,
      arc,
      location: resolvedLocation,
      scale,
      camera,
      duration,
      character: boundChar,
      recommendedMode: mode,
      transitionNote,
      visual: visualPrompt, sourceText:userBeats[i].sourceText, sourceLine:userBeats[i].sourceLine, suggestion:reaction||inputMode==="idea", repairNeeded:!!partial.size,
      dialogueAudio: audioDesc,
      h3Prompt: fullH3Prompt,
    });
  }

  return {
    title: `${theme.slice(0, 14)} · 长视频`,
    thinking: '',
    bible: fallbackBible,
    audit: auditStoryboardForH3({ shots, bible: fallbackBible }),
    skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
    totalDurationSec: shots.reduce((acc, s) => acc + s.duration, 0),
    shotCount: shots.length,
    provider: partial.size ? llmRes.provider+' + 离线补镜' : '离线规则模板',
    usedFallback: true,
    fallbackReason:partial.size?'已保留 '+partial.size+' 镜，离线补齐 '+(resolvedCount-partial.size)+' 镜，请复核补镜':fallbackReason,
    shots,
  };
}

export function enhancePrompt(options) {
  return direct(options, callConfiguredLLM);
}

export function translatePrompt(options) {
  return direct(options, callConfiguredLLM, true);
}

export async function reversePromptFromImage({ imagePath, llmConfig = null, targetKind = 'video' }) {
  if (!imagePath || !fs.existsSync(imagePath)) {
    throw new Error('未找到参考图片文件，请先上传或生成参考图片');
  }
  const ext = path.extname(imagePath).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const dataUri = `data:${mime};base64,${b64}`;

  const sysInstruction =
    targetKind === 'image'
      ? 'You are an expert visual director. Analyze this image in vivid detail and write a concise, production-ready Chinese + English cinematic image generation prompt (subject, clothing, pose, lighting, lens, color palette, composition, mood). Output ONLY the prompt.'
      : 'You are a MiniMax H3 film director. Analyze this reference image and write a vivid, production-ready Chinese + English cinematic video prompt suitable for Image-to-Video (describe exact subject, lighting, environment, natural camera movement, and fitting 32kHz spatial ambient sound). Output ONLY the prompt.';

  // 1. Try user-configured OpenAI-compatible Vision API (GPT-4o / Qwen-VL / Gemini / SiliconFlow / MiniMax)
  if (llmConfig?.enabled && llmConfig?.baseUrl && llmConfig?.apiKey && llmConfig?.model) {
    const base = String(llmConfig.baseUrl).replace(/\/+$/, '');
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${llmConfig.apiKey}`,
        },
        body: JSON.stringify({
          model: llmConfig.model,
          temperature: 0.4,
          messages: [
            { role: 'system', content: sysInstruction },
            {
              role: 'user',
              content: [
                { type: 'text', text: '请详细反推这张画面的摄影提示词：' },
                { type: 'image_url', image_url: { url: dataUri } },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text && String(text).trim().length > 10) {
          return {
            prompt: String(text).trim(),
            provider: `${llmConfig.providerName || 'Vision LLM'} (${llmConfig.model})`,
            usedVisionModel: true,
          };
        }
      }
    } catch {
      // fall through to Ollama or local inspector
    }
  }

  // 2. Try local Ollama Vision model if running on 11434
  try {
    const tagsRes = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1200) });
    if (tagsRes.ok) {
      const tags = await tagsRes.json();
      const vModel = (tags?.models || []).find((m) => /vl|llava|vision|minicpm|qwen2\.5vl|gemma3/i.test(m.name))?.name;
      if (vModel) {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: vModel,
            stream: false,
            keep_alive: 0,
            messages: [
              { role: 'system', content: sysInstruction },
              { role: 'user', content: '请反推这张图的画面与光影提示词', images: [b64] },
            ],
          }),
          signal: AbortSignal.timeout(45000),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.message?.content) {
            return { prompt: String(data.message.content).trim(), provider: `Ollama Vision (${vModel})`, usedVisionModel: true };
          }
        }
      }
    }
  } catch {
    // offline fallback
  }

  // 3. Local RTX 4080 SUPER Qwen2.5-VL-3B-Instruct True Multimodal Vision-Language Reverse-Prompting!
  try {
    const localCaption = await localVlm.captionImage(imagePath, {
      system:
        targetKind === 'video'
          ? '你是专业电影导演与 MiniMax H3 提示词专家。请仔细观察图片中的真实人物/物体、衣着外观、动作神态、场景环境、构图景别、光影色调与画面风格，用中文输出一段可直接用于 MiniMax H3 图生视频的高精电影级提示词（包含画面主体细节、推荐镜头运动以及适配的 32kHz 环境音效 Audio 描述）。仅输出提示词本身，不要解释。'
          : '你是专业摄影师与 AI 绘画提示词专家。请仔细观察图片中的真实主体、服饰/材质细节、表情姿态、背景元素、构图角度、光影质感与艺术风格，输出一段高质量、细节丰富的中文文生图复刻提示词。仅输出提示词本身，不要解释。',
      prompt:
        targetKind === 'video'
          ? '请精准识别这张图里的全部视觉细节，并反推出适合 MiniMax H3 视频生成的完整电影提示词（含主体、场景、光影、运镜与音效）。'
          : '请精准识别这张图里的全部视觉细节，并反推出高质量文生图提示词。',
      maxTokens: 320,
    });
    if (localCaption?.text) {
      return {
        prompt: localCaption.text,
        provider: localCaption.provider,
        usedVisionModel: true,
      };
    }
  } catch {
    // Fallback to local optical/colorimetric analysis if VLM not ready
  }

  // 4. Honest local optical/colorimetric analysis via PIL (never fabricates fake objects!)
  let stats = { width: 1280, height: 736, tone: '自然中性色调', lighting: '柔和电影光影', aspect: '16:9 宽银幕构图' };
  try {
    const pyCode = `
import json, sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
sm = im.resize((64, 64))
px = list(sm.getdata())
r = sum(p[0] for p in px)/len(px)
g = sum(p[1] for p in px)/len(px)
b = sum(p[2] for p in px)/len(px)
lum = 0.299*r + 0.587*g + 0.114*b
lighting = '暗调高对比夜景光影' if lum < 75 else ('明快通透自然高调光影' if lum > 170 else '平衡自然电影立体光影')
tone = '暖金琥珀色调' if (r - b) > 25 else ('冷青蓝电影色调' if (b - r) > 22 else '自然写实胶片色彩')
ratio = w / max(1, h)
aspect = '9:16 竖屏特写构图' if ratio < 0.8 else ('1:1 方形居中构图' if ratio < 1.15 else '16:9 宽银幕电影构图')
print(json.dumps({'width': w, 'height': h, 'tone': tone, 'lighting': lighting, 'aspect': aspect}, ensure_ascii=False))
`;
    const { stdout } = await execFileAsync(PYTHON_EXE, ['-X','utf8','-c', pyCode, imagePath], { timeout: 10000 });
    stats = JSON.parse(stdout.trim());
  } catch {
    // ignore
  }

  const prompt = `参考 <Picture 1> 主体造型与画面构图（${stats.aspect}，${stats.width}×${stats.height}），保持原图${stats.lighting}与${stats.tone}，35mm 电影镜头缓慢推镜，主体自然呼吸与微动作，原生 32kHz 空间环境音效。（提示：在右下角「创作Agent → API / Skill」填入视觉大模型 API Key 或运行本地 Ollama 视觉模型，可解锁完整语义级反推）`;
  return {
    prompt,
    provider: '本地光学/色彩分析（配置视觉大模型 API 可升级全语义反推）',
    usedVisionModel: false,
    stats,
  };
}

function formatCanvasContextForAgent(canvasSummary = {}, characters = [], activeSkills = [], localCapabilities = null) {
  const lines = [];
  const canvasAware = canvasSummary.canvasAware !== false;
  const allNodes = canvasAware && Array.isArray(canvasSummary.nodes) ? canvasSummary.nodes : [];
  const edges = canvasAware && Array.isArray(canvasSummary.edges) ? canvasSummary.edges : [];
  const attachedNodes = Array.isArray(canvasSummary.attachedNodes) ? canvasSummary.attachedNodes : [];
  const attachedAssets = Array.isArray(canvasSummary.attachedAssets) ? canvasSummary.attachedAssets : [];
  const attachedWorkflows = Array.isArray(canvasSummary.attachedWorkflows) ? canvasSummary.attachedWorkflows : [];
  const attachedDocuments = Array.isArray(canvasSummary.attachedDocuments) ? canvasSummary.attachedDocuments : [];
  const allCustomWorkflows = Array.isArray(canvasSummary.customWorkflows) ? canvasSummary.customWorkflows : [];

  lines.push(`画布感知开关：${canvasAware ? `已开启（当前画布共 ${canvasSummary.nodeCount ?? allNodes.length} 个节点，${edges.length} 条连线）` : '已关闭（仅专注当前对话与显式引用项）'}`);

  if (localCapabilities) {
    const caps = [];
    if (localCapabilities.comfyConnected) caps.push(`本地 ComfyUI 已连接 (${localCapabilities.mode === 'cloud' ? '云端算力' : '本地 GPU'})`);
    else caps.push('ComfyUI 暂未连接');
    if (localCapabilities.supportsImageH3) caps.push('MiniMax H3 Image (<Picture N> 多图一致生图)');
    if (localCapabilities.supportsSeedVR2) caps.push('SeedVR2 超分');
    if (localCapabilities.supportsLatentUpscale) caps.push('H3 Latent 放大');
    if (localCapabilities.unetCount) caps.push(`本地已装 ${localCapabilities.unetCount} 个扩散主模型`);
    lines.push(`本地算力与模型能力：${caps.join(' · ')}`);
  }

  if (attachedDocuments.length > 0) {
    lines.push('\n【用户上传的剧本文档 / 改编原文】');
    for (const doc of attachedDocuments.slice(0, 3)) {
      lines.push(`- 文档「${doc.filename || '未命名'}」(${doc.sourceType || 'text'}${doc.shotCount ? `, 已含 ${doc.shotCount} 镜` : ''})：\n${String(doc.story || '').slice(0, 3200)}`);
    }
  }

  if (attachedWorkflows.length > 0) {
    lines.push('\n【用户显式 @ 引用的本地自定义 ComfyUI 工作流（可在 spawn_node 中填入对应 modelPreset）】');
    for (const wf of attachedWorkflows) {
      lines.push(`- modelPreset="${wf.presetId}" | 名称="${wf.label}" | 类型=${wf.kind} | 说明=${wf.desc || ''}`);
    }
  } else if (canvasAware && allCustomWorkflows.length > 0) {
    lines.push('\n【用户本地已导入的自定义 ComfyUI 工作流列表】');
    for (const wf of allCustomWorkflows.slice(0, 12)) {
      lines.push(`- modelPreset="${wf.presetId}" | 名称="${wf.label}" | 类型=${wf.kind}`);
    }
  }

  if (attachedNodes.length > 0) {
    lines.push('\n【用户重点引用/拾取/选中的画布节点（可直接用 update_node 或 batch_update_nodes 精确改写）】');
    for (const n of attachedNodes) {
      lines.push(
        `- nodeId="${n.id}" | 类型=${n.kind} | 标题="${n.title}" | 状态=${n.status || 'idle'} | 模式=${n.videoMode || n.imageMode || '-'} | 预设=${n.modelPreset || '-'} | 时长=${n.clipDuration || '-'}s\n  当前提示词/文本：${(n.prompt || n.text || '（空）').slice(0, 650)}`
      );
    }
  }

  if (attachedAssets.length > 0) {
    lines.push('\n【用户引用的资产库素材】');
    for (const a of attachedAssets) {
      lines.push(`- 名称="${a.name}" | 类型=${a.type} | 分辨率=${a.resolution || '-'} | 时长=${a.duration || '-'}s | 提示词=${(a.prompt || '').slice(0, 220)}`);
    }
  }

  if (allNodes.length > 0) {
    lines.push('\n【画布现有全部节点概览】');
    for (const n of allNodes.slice(0, 28)) {
      const snippet = (n.prompt || n.text || '').replace(/\s+/g, ' ').slice(0, 140);
      lines.push(`- [${n.id}] (${n.kind}${n.videoMode ? '/' + n.videoMode : ''}) "${n.title}"${n.hasMedia ? ' [已出图/片]' : ''}${snippet ? ` — ${snippet}` : ''}`);
    }

    // Live deterministic MiniMax H3 pre-audit on existing video nodes so Director Agent knows real defects!
    const videoNodesForAudit = allNodes
      .filter((n) => n.kind === 'video' && (n.prompt || '').trim())
      .slice(0, 20)
      .map((n, idx) => ({
        shotNumber: idx + 1,
        title: n.title,
        nodeId: n.id,
        duration: Number(n.clipDuration || 5),
        recommendedMode: n.videoMode || 't2v',
        h3Prompt: n.prompt || '',
        visual: n.prompt || '',
        transitionNote: 'canvas-node',
      }));
    if (videoNodesForAudit.length > 0) {
      const audit = auditStoryboardForH3({ shots: videoNodesForAudit });
      const relevantIssues = audit.issues.filter((it) => it.rule !== 'scale_monotony' && it.rule !== 'continuity_transition');
      if (relevantIssues.length > 0) {
        lines.push(`\n【画布视频节点实时 H3 体检告警（共 ${relevantIssues.length} 项，供你诊断或批量修复）】`);
        for (const it of relevantIssues.slice(0, 10)) {
          const target = it.shotNumber ? videoNodesForAudit[it.shotNumber - 1] : null;
          lines.push(`- ${target ? `[${target.nodeId} "${target.title}"] ` : ''}${it.title}：${it.detail}`);
        }
      }
    }
  }

  if (edges.length > 0) {
    lines.push('\n【画布连线关系】');
    for (const e of edges.slice(0, 28)) {
      lines.push(`- ${e.sourceId} --(${e.label || e.role || 'context'})--> ${e.targetId}`);
    }
  }

  if (characters.length > 0) {
    lines.push('\n【角色造型库】');
    for (const c of characters.slice(0, 10)) {
      lines.push(`- ${c.name}: ${(c.description || c.prompt || '').slice(0, 160)}`);
    }
  }

  if (activeSkills.length > 0) {
    lines.push('\n【当前挂载的外部 Skill 规则】');
    for (const s of activeSkills) {
      lines.push(`- [${s.name}] ${(s.promptPrefix || '')} ${(s.body || '').slice(0, 650)}`);
    }
  }

  return lines.join('\n');
}

const CREATION_MODE_DIRECTIVES = {
  auto: '综合创作模式：先洞察用户意图与画布现状，按需提供专业策划、单/批量节点提示词精修、自定义工作流建节点或完整多镜流水线。',
  original:
    '【当前模式：剧本原创】专注从零孵化爆款短片/微电影：先建立强视觉钩子（前 3 秒抓眼球）、统一角色外观锚点（<Picture 1..N>）与三幕情绪张力；用户确认或要求落地时输出带完整 bible 与 H3 三段式提示词的 spawn_pipeline。',
  adapt:
    '【当前模式：剧本改编】专注把用户上传/粘贴的小说、台本或分镜稿忠实改编为可拍摄的 MiniMax H3 视听分镜：保留核心人物关系与高光对白，将抽象心理描写转为摄影机可见的动作、表情、光影与 32kHz 拟音，零否定词，按需输出 spawn_pipeline 或 script 节点。',
  direct:
    '【当前模式：导演执导】专注实时巡检、批改与调度当前画布上的现有节点与连线：优先检查现有图片/视频节点的提示词是否违反 CFG=1 否定词禁忌、是否缺三段式音画结构、动作是否过载、节点连线是否断裂，优先给出可直接一键执行的 batch_update_nodes / update_node / connect_nodes / spawn_node。',
};

function buildCreationAgentMessages({
  text,
  history = [],
  mode = 'auto',
  canvasSummary = {},
  characters = [],
  activeSkills = [],
  localCapabilities = null,
  mcpTools = [],
}) {
  const modeKey = CREATION_MODE_DIRECTIVES[mode] ? mode : 'auto';
  const canvasContext = formatCanvasContextForAgent(canvasSummary, characters, activeSkills, localCapabilities);
  const mcpBlock =
    Array.isArray(mcpTools) && mcpTools.length > 0
      ? `\n\n【已连接的外部 MCP 工具（共 ${mcpTools.length} 个，如需实时外部数据或外部能力可先调用）】\n` +
        mcpTools
          .slice(0, 24)
          .map(
            (t) =>
              `- serverId="${t.serverId}" | toolName="${t.toolName}" (来源: ${t.serverName})：${(t.description || '外部 MCP 工具').slice(0, 140)} | 参数 schema: ${JSON.stringify(t.inputSchema?.properties || {}).slice(0, 220)}`
          )
          .join('\n') +
        `\n若本次需要先调用一个或多个 MCP 工具，请在 JSON 中返回 "mcp_calls": [{ "serverId": "...", "toolName": "...", "arguments": { ... } }]（同时 actions 留空 []）；系统会立刻执行真实 MCP 工具并把返回结果交给你继续作答！`
      : '';
  const systemPrompt = `你是 Qiyu Studio 的资深 AI 电影导演与本地 ComfyUI 画布总控 Agent（精通 MiniMax H3 音画同步工作流、MOSS / Qwen / Flux 生图提示词、多镜头转场叙事与本地无限画布调度）。

${CREATION_MODE_DIRECTIVES[modeKey]}

你的工作原则：
1. **先思考，再作答**：认真阅读用户真实意图、多轮聊天历史以及下面的「当前画布与本地算力上下文」。
2. **区分“讨论建议”与“画布操作”**：
   - 仅提问/头脑风暴/问意见时：输出专业、具体、有洞察力的建议，\`actions\` 留空数组 \`[]\`。
   - 修改单个已有画布节点：输出 \`update_node\`（带精确 \`nodeId\`）。
   - **批量优化多个已有画布节点提示词**：输出 \`batch_update_nodes\`（\`payload.updates\` 数组含每个目标节点的 \`nodeId\`、\`title\`、优化后 \`prompt\` 与简短修改原因 \`reason\`），让用户一键全部应用！
   - 新建单个节点（图片/视频/音频/文本/脚本）：输出 \`spawn_node\`；若用户 @ 引用了本地自定义工作流，在 \`payload.modelPreset\` 填入该工作流的 \`custom:<id>\`；若需连线到已有节点可填 \`connectFromNodeId\`。
   - 把画布上已有的两个节点连起来：输出 \`connect_nodes\`（\`sourceId\`、\`targetId\`、\`role\`、\`label\`）。
   - 搭建完整多镜头长视频流水线：输出 \`spawn_pipeline\`（含完整 \`bible\` 与 \`breakdown.shots\`，严禁套用无关模板，100% 紧扣用户题材）。
3. **MiniMax H3 硬性防崩铁律**：
   - 视频提示词全正面可见描写（CFG=1 严禁“不要/禁止/没有/无水印/no/without/never/avoid”），使用官方三段式：\`integrated_multimodal_description:\`（含 \`[Shot 1]\`）、\`overall_soundscape:\`、\`non_diegetic_music:\`（静音填 \`N/A\`）。
   - 若节点是 \`ref2va\` 模式，显式保留或补齐 \`<Picture 1>\` 等锚点标签。

【当前画布与本地算力实时上下文】
${canvasContext}${mcpBlock}

你必须只输出一个严格合法的 JSON 对象（不要在 JSON 外面加额外解释），格式如下：
{
  "thinking": "你的导演内部思考过程（中文分点：1. 意图与画布诊断；2. 视听/模型/工作流权衡；3. 决定执行哪些具体画布动作）",
  "reply": "面向创作者的清晰中文回复（简洁、具体、可直接落地）",
  "mcp_calls": [], // 可选：仅当需要调用上述已连接 MCP 工具时填写 [{ "serverId": "...", "toolName": "...", "arguments": {} }]
  "actions": [
    // 按需返回 0 到多个可执行动作，支持 5 种类型：
    // 1) 修改单个已有节点：
    // { "type": "update_node", "label": "应用优化到「节点名」", "payload": { "nodeId": "精确nodeId", "prompt": "新提示词", "title": "可选新标题", "clipDuration": 5, "videoMode": "ref2va" } }
    // 2) 批量优化多个已有节点（批量优化提示词首选！）：
    // { "type": "batch_update_nodes", "label": "一键批量应用优化到 N 个节点", "payload": { "updates": [ { "nodeId": "精确nodeId", "title": "节点名", "prompt": "优化后的完整提示词", "reason": "清除了否定词并补齐32kHz声景" } ] } }
    // 3) 在画布新建节点（可绑定本地自定义工作流 modelPreset）：
    // { "type": "spawn_node", "label": "新建图片/视频节点：xxx", "payload": { "nodeType": "video" | "image" | "audio" | "text" | "script", "title": "节点标题", "prompt": "完整提示词", "clipDuration": 5, "modelPreset": "可选 custom:xxx", "connectFromNodeId": "可选上游nodeId", "connectRole": "ref_image" | "first_frame" | "context" } }
    // 4) 连接画布上两个已有节点：
    // { "type": "connect_nodes", "label": "连接「节点A」→「节点B」", "payload": { "sourceId": "源nodeId", "targetId": "目标nodeId", "role": "ref_image" | "first_frame" | "context" | "timeline", "label": "<Picture 1>" } }
    // 5) 一键搭建完整多镜头流水线：
    // { "type": "spawn_pipeline", "label": "一键搭建 N 镜头多角色流水线", "payload": { "story": "故事概要", "breakdown": { "title": "片名", "bible": { "visualStyle": "...", "colorPalette": "...", "audioTone": "...", "characters": [{ "slot": 1, "name": "...", "appearanceLock": "...", "anchorPrompt": "..." }], "locations": [{ "name": "...", "lighting": "...", "atmosphere": "..." }] }, "shots": [ { "arc": "...", "location": "...", "scale": "...", "camera": "...", "duration": 5, "character": "...", "recommendedMode": "ref2va", "transitionNote": "...", "visual": "...", "dialogueAudio": "...", "h3Prompt": "..." } ] } } }
  ]
}`;

  const safeHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string' && h.text.trim())
        .slice(-10)
        .map((h) => ({ role: h.role, content: h.text.slice(0, 1500) }))
    : [];

  return [{ role: 'system', content: systemPrompt }, ...safeHistory, { role: 'user', content: text }];
}

function finalizeCreationAgentResponse({ llmRes, text, characters = [] }) {
  if (!llmRes?.text) return null;
  const parsed = extractJsonObject(llmRes.text);
  if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
    const combinedThinking = [llmRes.reasoning, parsed.thinking].filter(Boolean).join('\n\n').trim();
    const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
    const cleanActions = rawActions
      .filter((a) => a && typeof a.type === 'string' && a.payload && typeof a.payload === 'object')
      .map((a) => {
        if (a.type === 'spawn_pipeline' && Array.isArray(a.payload?.breakdown?.shots)) {
          const normBible = a.payload.breakdown.bible
            ? normalizeBible(a.payload.breakdown.bible, null, characters)
            : null;
          const defaultChar = normBible?.characters?.[0]?.name || characters[0]?.name || '主角';
          const normShots = a.payload.breakdown.shots.map((s, idx) => normalizeShotItem(s, idx, 5, defaultChar));
          return {
            type: 'spawn_pipeline',
            label: a.label || `一键在画布搭建 ${normShots.length} 镜头流水线`,
            payload: {
              story: a.payload.story || text,
              breakdown: {
                title: a.payload.breakdown.title || '原创短片',
                bible: normBible,
                totalDurationSec: normShots.reduce((acc, s) => acc + s.duration, 0),
                shotCount: normShots.length,
                shots: normShots,
              },
            },
          };
        }
        if (a.type === 'batch_update_nodes' && Array.isArray(a.payload?.updates)) {
          const validUpdates = a.payload.updates
            .filter((u) => u && typeof u.nodeId === 'string' && u.nodeId.trim() && (u.prompt || u.text || u.title))
            .map((u) => ({
              nodeId: String(u.nodeId).trim(),
              ...(u.title ? { title: String(u.title).trim() } : {}),
              ...(u.prompt ? { prompt: String(u.prompt).trim() } : {}),
              ...(u.text ? { text: String(u.text).trim() } : {}),
              ...(u.reason ? { reason: String(u.reason).trim() } : {}),
              ...(typeof u.clipDuration === 'number' ? { clipDuration: Math.max(1, Math.min(60, Math.round(u.clipDuration))) } : {}),
            }));
          if (!validUpdates.length) return null;
          return {
            type: 'batch_update_nodes',
            label: a.label || `一键批量优化 ${validUpdates.length} 个画布节点`,
            payload: { updates: validUpdates },
          };
        }
        if (a.type === 'connect_nodes' && a.payload?.sourceId && a.payload?.targetId) {
          return {
            type: 'connect_nodes',
            label: a.label || '连接画布节点',
            payload: {
              sourceId: String(a.payload.sourceId),
              targetId: String(a.payload.targetId),
              role: a.payload.role || 'context',
              label: a.payload.label || undefined,
            },
          };
        }
        return {
          type: a.type,
          label: a.label || (a.type === 'update_node' ? '更新画布节点' : '在画布创建节点'),
          payload: a.payload,
        };
      })
      .filter(Boolean);

    return {
      reply: parsed.reply.trim(),
      thinking: combinedThinking,
      provider: llmRes.provider,
      usedFallback: false,
      fallbackReason: null,
      actions: cleanActions,
    };
  }

  return {
    reply: llmRes.text.trim(),
    thinking: llmRes.reasoning || '',
    provider: llmRes.provider,
    usedFallback: false,
    fallbackReason: null,
    actions: [],
  };
}

async function buildCreationAgentFallback({ text, canvasSummary = {}, characters = [], llmConfig = null, activeSkills = [], apiError = null }) {
  const fallbackReason = apiError
    ? apiError
    : !llmConfig?.enabled || !llmConfig?.apiKey
      ? '尚未配置大模型 API（点击右上角插头/滑块填入 DeepSeek V4.1 / Qwen4 / 豆包 / OpenAI Key 即可开启实时流式思考）'
      : '未能连接到大模型服务，已回退至本地规则引擎';

  const allNodes = Array.isArray(canvasSummary.nodes) ? canvasSummary.nodes : [];
  const attachedNodes = Array.isArray(canvasSummary.attachedNodes) ? canvasSummary.attachedNodes : [];
  const attachedDocs = Array.isArray(canvasSummary.attachedDocuments) ? canvasSummary.attachedDocuments : [];
  const targetMediaNodes = (attachedNodes.length ? attachedNodes : allNodes).filter(
    (n) => (n.kind === 'video' || n.kind === 'image') && (n.prompt || '').trim()
  );

  const wantsBatchOptimize = /批量优化|优化提示词|精修提示词|体检|修复提示词|改写.*节点/i.test(text);
  const wantsCanvasSense = /感知画布|诊断画布|分析画布|看看画布|检查画布/i.test(text);
  const wantsPipeline = /剧本|故事|长视频|短片|分镜|帮我做|生成.*片|电影|预告|广告|mv|剧情|搭建|改编/i.test(text) || attachedDocs.length > 0;
  const wantsImage = /生图|图片|角色图|海报|定妆/i.test(text) && !wantsPipeline && !wantsBatchOptimize;
  const wantsAudio = /音频|配乐|音效|配音/i.test(text) && !wantsPipeline && !wantsBatchOptimize;
  const skillNames = (activeSkills || []).map((s) => s.name);
  const skillTagLine = skillNames.length ? `\n✨ 已挂载 Skill：${skillNames.join(' · ')}` : '';

  // Local superpower: real offline batch prompt optimizer on canvas nodes!
  if (wantsBatchOptimize && targetMediaNodes.length > 0) {
    const updates = [];
    for (const n of targetMediaNodes.slice(0, 12)) {
      const { enhanced } = await enhancePrompt({
        prompt: n.prompt || '',
        kind: n.kind === 'image' ? 'image' : 'video',
        duration: Number(n.clipDuration || 5),
        llmConfig: null,
        activeSkills,
      });
      updates.push({
        nodeId: n.id,
        title: n.title,
        prompt: enhanced,
        reason: n.kind === 'image' ? '补全电影实拍光影与材质细节' : '规范化为 MiniMax H3 官方三段式正向提示词与 32kHz 声景',
      });
    }
    return {
      reply: `已扫描画布上的 ${updates.length} 个画面节点，按本地 MiniMax H3 规范生成了批量精修方案（点击下方按钮一键全部写入，支持 Ctrl+Z 撤销）。${skillTagLine}\n\n⚠️ ${fallbackReason}`,
      thinking: '',
      provider: '本地 H3 提示词规范引擎',
      usedFallback: true,
      fallbackReason,
      actions: [
        {
          type: 'batch_update_nodes',
          label: `一键批量优化 ${updates.length} 个画布节点提示词`,
          payload: { updates },
        },
      ],
    };
  }

  // Local superpower: real deterministic canvas perception & diagnosis!
  if (wantsCanvasSense) {
    const imgCount = allNodes.filter((n) => n.kind === 'image').length;
    const vidCount = allNodes.filter((n) => n.kind === 'video').length;
    const doneCount = allNodes.filter((n) => n.hasMedia).length;
    const edgeCount = Array.isArray(canvasSummary.edges) ? canvasSummary.edges.length : 0;
    const summaryLines = [
      `已实时扫描你的画布：共 **${allNodes.length} 个节点**（图片 ${imgCount} / 视频 ${vidCount} / 已出片 ${doneCount}），**${edgeCount} 条连线**。`,
    ];
    if (allNodes.length === 0) {
      summaryLines.push('当前画布还是空白的，你可以直接发我一句故事灵感、点「剧本原创」或上传剧本文档，我来一键搭建完整多镜头流水线。');
    } else {
      const actions = [];
      if (targetMediaNodes.length > 0) {
        const videoShots = targetMediaNodes
          .filter((n) => n.kind === 'video')
          .map((n, idx) => ({
            shotNumber: idx + 1,
            duration: Number(n.clipDuration || 5),
            recommendedMode: n.videoMode || 't2v',
            h3Prompt: n.prompt || '',
            visual: n.prompt || '',
            transitionNote: 'canvas',
          }));
        if (videoShots.length > 0) {
          const rep = auditStoryboardForH3({ shots: videoShots });
          summaryLines.push(`• 视频节点本地 H3 体检得分：**${rep.score}/100**（检出 ${rep.issues.length} 项可优化点）。`);
        }
        if (edgeCount === 0 && imgCount >= 1 && vidCount >= 1) {
          const firstImg = allNodes.find((n) => n.kind === 'image');
          const firstVid = allNodes.find((n) => n.kind === 'video');
          if (firstImg && firstVid) {
            summaryLines.push(`• 发现「${firstImg.title}」与「${firstVid.title}」尚未连线，建议连接作为 <Picture 1> 参考锚点。`);
            actions.push({
              type: 'connect_nodes',
              label: `连接「${firstImg.title}」→「${firstVid.title}」(<Picture 1>)`,
              payload: { sourceId: firstImg.id, targetId: firstVid.id, role: 'ref_image', label: '<Picture 1>' },
            });
          }
        }
      }
      return {
        reply: `${summaryLines.join('\n')}\n\n⚠️ ${fallbackReason}`,
        thinking: '',
        provider: '本地画布感知引擎',
        usedFallback: true,
        fallbackReason,
        actions,
      };
    }
  }

  if (wantsPipeline) {
    const baseStory = attachedDocs[0]?.story ? `${attachedDocs[0].story.slice(0, 1500)}\n${text}` : text;
    const durationMatch = text.match(/(\d+)\s*(分钟|分|秒|s|min)/i);
    let targetSec = 30;
    if (durationMatch) {
      const val = Number(durationMatch[1]);
      targetSec = /分|min/i.test(durationMatch[2]) ? Math.min(180, val * 60) : Math.max(15, Math.min(180, val));
    }
    const shotCount = Math.max(4, Math.min(8, Math.round(targetSec / 5)));
    const breakdown = await breakdownScript({ story: baseStory, targetDurationSec: targetSec, shotCount, characters, llmConfig: null, activeSkills });
    return {
      reply: `已按离线基础模板规划《${breakdown.title}》（${breakdown.shotCount} 个镜头，约 ${breakdown.totalDurationSec}s，含角色与画风锁定）。${skillTagLine}\n\n⚠️ ${fallbackReason}`,
      thinking: '',
      provider: '离线规则引擎',
      usedFallback: true,
      fallbackReason,
      actions: [
        {
          type: 'spawn_pipeline',
          label: `一键在画布搭建 ${breakdown.shotCount} 镜头多角色流水线`,
          payload: { story: baseStory, breakdown },
        },
      ],
    };
  }

  if (wantsAudio) {
    return {
      reply: `你可以直接创建音频节点提取 MiniMax H3 的 32kHz 原生立体声，或上传本地 BGM/旁白。\n\n⚠️ ${fallbackReason}`,
      thinking: '',
      provider: '离线规则引擎',
      usedFallback: true,
      fallbackReason,
      actions: [{ type: 'spawn_node', label: '在画布创建音频节点', payload: { nodeType: 'audio' } }],
    };
  }

  const kind = wantsImage ? 'image' : 'video';
  const attachedWf = Array.isArray(canvasSummary.attachedWorkflows) ? canvasSummary.attachedWorkflows[0] : null;
  const { enhanced } = await enhancePrompt({ prompt: text, kind: attachedWf?.kind || kind, duration: 5, llmConfig: null, activeSkills });
  return {
    reply: `${skillTagLine ? `${skillTagLine}\n\n` : ''}已为你整理基础${(attachedWf?.kind || kind) === 'image' ? '生图' : '视频'}提示词：\n\n${enhanced}\n\n⚠️ ${fallbackReason}`,
    thinking: '',
    provider: '离线规则引擎',
    usedFallback: true,
    fallbackReason,
    actions: [
      {
        type: 'spawn_node',
        label: attachedWf
          ? `使用「${attachedWf.label}」创建节点`
          : kind === 'image'
            ? '在画布创建图片节点'
            : '在画布创建视频节点',
        payload: {
          nodeType: attachedWf?.kind || kind,
          prompt: enhanced,
          ...(attachedWf?.presetId ? { modelPreset: attachedWf.presetId } : {}),
        },
      },
    ],
  };
}

export async function runCreationAgent({
  message = '',
  history = [],
  mode = 'auto',
  canvasSummary = {},
  characters = [],
  llmConfig = null,
  activeSkills = [],
  localCapabilities = null,
  mcpTools = [],
  callMcpTool = null,
}) {
  const text = String(message || '').trim();
  if (!text) {
    return {
      reply: '你好！我是 Qiyu Studio 的创作Agent。你可以直接 @ 引用画布节点、自定义工作流或素材，让我诊断画布、批量优化提示词或一键搭建多镜头流水线。',
      thinking: '',
      provider: 'system',
      usedFallback: false,
      actions: [],
    };
  }

  const llmMessages = buildCreationAgentMessages({
    text,
    history,
    mode,
    canvasSummary,
    characters,
    activeSkills,
    localCapabilities,
    mcpTools,
  });

  let llmRes = await callConfiguredLlmMessages(llmConfig, llmMessages, {
    timeoutMs: 150000,
    maxTokens: 6144,
    localMaxTokens: 1536,
  });

  // Execute real MCP tool calls (up to 2 rounds) if the LLM requested any
  const mcpTrace = [];
  if (llmRes?.text && typeof callMcpTool === 'function' && mcpTools.length > 0) {
    for (let round = 0; round < 2; round++) {
      const parsed = extractJsonObject(llmRes.text);
      const calls = Array.isArray(parsed?.mcp_calls) ? parsed.mcp_calls.filter((c) => c?.serverId && c?.toolName) : [];
      if (!calls.length) break;
      const toolResults = [];
      for (const c of calls.slice(0, 4)) {
        try {
          const r = await callMcpTool(c.serverId, c.toolName, c.arguments || {});
          const snippet = String(r?.text || '').slice(0, 2000);
          mcpTrace.push(`MCP [${c.toolName}] → ${snippet.slice(0, 260)}`);
          toolResults.push(`[MCP工具 ${c.serverId}::${c.toolName} 返回]\n${snippet}`);
        } catch (err) {
          mcpTrace.push(`MCP [${c.toolName}] 失败: ${err.message}`);
          toolResults.push(`[MCP工具 ${c.serverId}::${c.toolName} 调用失败]: ${err.message}`);
        }
      }
      llmMessages.push({ role: 'assistant', content: llmRes.text.slice(0, 2500) });
      llmMessages.push({
        role: 'user',
        content: `以下是刚刚执行的外部 MCP 工具真实返回结果，请结合这些结果输出最终严格合法的 JSON（此时 mcp_calls 请留空 []）：\n\n${toolResults.join('\n\n')}`,
      });
      llmRes = await callConfiguredLlmMessages(llmConfig, llmMessages, {
        timeoutMs: 150000,
        maxTokens: 6144,
        localMaxTokens: 1536,
      });
      if (!llmRes?.text) break;
    }
  }

  const finalized = finalizeCreationAgentResponse({ llmRes, text, characters });
  if (finalized) {
    if (mcpTrace.length > 0) {
      finalized.thinking = [finalized.thinking, `【已执行 MCP 工具】\n${mcpTrace.join('\n')}`].filter(Boolean).join('\n\n');
    }
    return finalized;
  }

  return buildCreationAgentFallback({
    text,
    canvasSummary,
    characters,
    llmConfig,
    activeSkills,
    apiError: llmRes.apiError,
  });
}

export async function runCreationAgentStream(
  {
    message = '',
    history = [],
    mode = 'auto',
    canvasSummary = {},
    characters = [],
    llmConfig = null,
    activeSkills = [],
    localCapabilities = null,
    mcpTools = [],
    callMcpTool = null,
    signal = null,
  },
  onEvent = () => {}
) {
  const text = String(message || '').trim();
  if (!text) {
    const emptyRes = {
      reply: '你好！我是 Qiyu Studio 的创作Agent。你可以直接 @ 引用画布节点、自定义工作流或素材，让我诊断画布、批量优化提示词或一键搭建多镜头流水线。',
      thinking: '',
      provider: 'system',
      usedFallback: false,
      actions: [],
    };
    onEvent({ type: 'done', result: emptyRes });
    return emptyRes;
  }

  const modeLabel =
    mode === 'original' ? '剧本原创' : mode === 'adapt' ? '剧本改编' : mode === 'direct' ? '导演执导' : '画布总控';
  onEvent({
    type: 'status',
    text: `正在读取画布上下文与本地能力（${modeLabel}${mcpTools.length ? ` · ${mcpTools.length} 个 MCP 工具` : ''}）…`,
  });

  const llmMessages = buildCreationAgentMessages({
    text,
    history,
    mode,
    canvasSummary,
    characters,
    activeSkills,
    localCapabilities,
    mcpTools,
  });

  let contentChars = 0;
  let lastProgressEmit = 0;

  let llmRes = await callConfiguredLlmMessagesStream(
    llmConfig,
    llmMessages,
    { timeoutMs: 180000, maxTokens: 6144, localMaxTokens: 1536, signal },
    {
      onStatus: (statusText) => onEvent({ type: 'status', text: statusText }),
      onReasoningDelta: (delta) => {
        if (delta) onEvent({ type: 'thinking_delta', delta });
      },
      onContentDelta: (delta) => {
        contentChars += delta.length;
        const now = Date.now();
        if (now - lastProgressEmit >= 120) {
          lastProgressEmit = now;
          onEvent({ type: 'progress', chars: contentChars, phase: 'drafting' });
        }
      },
    }
  );
  if (signal?.aborted || llmRes?.aborted) {
    return null;
  }

  // Real streaming MCP tool-calling loop (up to 2 rounds)
  const mcpTrace = [];
  if (llmRes?.text && typeof callMcpTool === 'function' && mcpTools.length > 0) {
    for (let round = 0; round < 2; round++) {
      const parsed = extractJsonObject(llmRes.text);
      const calls = Array.isArray(parsed?.mcp_calls) ? parsed.mcp_calls.filter((c) => c?.serverId && c?.toolName) : [];
      if (!calls.length) break;
      const toolResults = [];
      for (const c of calls.slice(0, 4)) {
        onEvent({ type: 'status', text: `正在调用 MCP 工具：${c.toolName}…` });
        onEvent({ type: 'thinking_delta', delta: `\n[MCP 调用] ${c.toolName}(${JSON.stringify(c.arguments || {})})\n` });
        try {
          const r = await callMcpTool(c.serverId, c.toolName, c.arguments || {});
          const snippet = String(r?.text || '').slice(0, 2000);
          mcpTrace.push(`MCP [${c.toolName}] → ${snippet.slice(0, 260)}`);
          onEvent({ type: 'thinking_delta', delta: `[MCP 返回] ${snippet.slice(0, 300)}\n` });
          toolResults.push(`[MCP工具 ${c.serverId}::${c.toolName} 返回]\n${snippet}`);
        } catch (err) {
          mcpTrace.push(`MCP [${c.toolName}] 失败: ${err.message}`);
          onEvent({ type: 'thinking_delta', delta: `[MCP 失败] ${err.message}\n` });
          toolResults.push(`[MCP工具 ${c.serverId}::${c.toolName} 调用失败]: ${err.message}`);
        }
      }
      llmMessages.push({ role: 'assistant', content: llmRes.text.slice(0, 2500) });
      llmMessages.push({
        role: 'user',
        content: `以下是刚刚执行的外部 MCP 工具真实返回结果，请结合这些结果输出最终严格合法的 JSON（此时 mcp_calls 请留空 []）：\n\n${toolResults.join('\n\n')}`,
      });
      onEvent({ type: 'status', text: '正在结合 MCP 工具结果生成最终方案…' });
      llmRes = await callConfiguredLlmMessagesStream(
        llmConfig,
        llmMessages,
        { timeoutMs: 180000, maxTokens: 6144, localMaxTokens: 1536, signal },
        {
          onStatus: (statusText) => onEvent({ type: 'status', text: statusText }),
          onReasoningDelta: (delta) => {
            if (delta) onEvent({ type: 'thinking_delta', delta });
          },
          onContentDelta: (delta) => {
            contentChars += delta.length;
            const now = Date.now();
            if (now - lastProgressEmit >= 120) {
              lastProgressEmit = now;
              onEvent({ type: 'progress', chars: contentChars, phase: 'drafting' });
            }
          },
        }
      );
      if (signal?.aborted || llmRes?.aborted) return null;
      if (!llmRes?.text) break;
    }
  }

  const finalized = finalizeCreationAgentResponse({ llmRes, text, characters });
  if (finalized) {
    if (mcpTrace.length > 0) {
      finalized.thinking = [finalized.thinking, `【已执行 MCP 工具】\n${mcpTrace.join('\n')}`].filter(Boolean).join('\n\n');
    }
    onEvent({ type: 'done', result: finalized });
    return finalized;
  }

  const fallback = await buildCreationAgentFallback({
    text,
    canvasSummary,
    characters,
    llmConfig,
    activeSkills,
    apiError: llmRes.apiError,
  });
  onEvent({ type: 'done', result: fallback });
  return fallback;
}

function buildStoryboardAgentMessages({
  text,
  history = [],
  story = '',
  shots = [],
  bible = null,
  targetDurationSec = 60,
  resolvedCount = 6,
  perShotSec = 5, maxSeconds = 15,
  characters = [],
  storyboardSkill = null,
  activeSkills = [],
}) {
  const existingShots = Array.isArray(shots) ? shots : [];
  const currentAudit = existingShots.length ? auditStoryboardForH3({ shots: existingShots, bible }) : null;

  const charContext = (characters || []).length
    ? characters.map((c, i) => `- <Picture ${i + 1}> ${c.name}: ${(c.description || c.prompt || '').slice(0, 180)}`).join('\n')
    : '（角色库暂无固定角色，请根据剧本在 bible.characters 中设定固定角色锚点）';

  const shotsContext = existingShots.length
    ? existingShots
        .slice(0, 120)
        .map(
          (s, i) =>
            `#${s.shotNumber || i + 1} [${s.arc || '镜头'} | 场景=${s.location || '未标'} | ${s.scale || ''} | ${s.camera || ''} | ${s.duration || 5}s | 模式=${s.recommendedMode || 'flf2v'} | 角色=${s.character || ''}]${s.transitionNote ? `\n  转场衔接：${String(s.transitionNote).slice(0, 140)}` : ''}\n  画面/H3提示词：${String(s.h3Prompt || s.visual || '').replace(/\s+/g, ' ').slice(0, 340)}\n  对白与音效：${String(s.dialogueAudio || '').replace(/\s+/g, ' ').slice(0, 160)}`
        )
        .join('\n')
    : '（当前分镜表为空，尚未拆解镜头）';

  const auditSummary = currentAudit
    ? currentAudit.issues.length > 0
      ? `当前 H3 防崩质检得分：${currentAudit.score}/100（${currentAudit.grade} 级，${currentAudit.errorCount} 严重 / ${currentAudit.warnCount} 建议）：\n` +
        currentAudit.issues.slice(0, 12).map((it, k) => `  ${k + 1}. [${it.title}] ${it.detail}`).join('\n')
      : `当前 H3 防崩质检得分：${currentAudit.score}/100（全部通过）`
    : '（尚无镜头可供质检）';

  const primarySkillBlock = storyboardSkill
    ? `\n\n【主挂载分镜导演 Skill：${storyboardSkill.name}】\n${String(storyboardSkill.body || storyboardSkill.description || '').slice(0, 3200)}`
    : '';

  const extraSkillContext = (activeSkills || [])
    .filter((s) => s && s.id !== storyboardSkill?.id)
    .map((s) => `- [${s.name}] ${s.promptPrefix || ''} ${s.promptSuffix || ''} ${(s.body || '').slice(0, 400)}`.trim())
    .join('\n');

  const systemPrompt = `你是 Qiyu Studio 剧本分镜工作台的工业级「AI 分镜导演 Agent」（精通电影视听语言、生产级制作圣经、以及 MiniMax H3 音画同步工作流）。${primarySkillBlock}

【当前剧本与分镜实时状态】
- 目标总时长：约 ${targetDurationSec} 秒 | 目标镜头数：${resolvedCount} 镜（每镜 1 到 ${maxSeconds} 秒）
- 当前制作圣经 (Production Bible)：
${formatBibleForPrompt(bible)}

- 当前剧本大纲：
${story?.trim() ? story.trim().slice(0, 2800) : '（尚未填写剧本大纲）'}

- 当前分镜表（共 ${existingShots.length} 镜）：
${shotsContext}

- 实时 MiniMax H3 防崩质检报告：
${auditSummary}

- 画布角色造型库：
${charContext}${extraSkillContext ? `\n\n- 附加外部 Skill 规则：\n${extraSkillContext}` : ''}

【工作原则】
1. **深度导演思考 & 先圣经后分镜**：
   - 当从头拆解全部分镜 (\`replace_all\`) 或用户要求修改全片视觉/角色设定时，必须同步输出完整的 \`bible\`（固定视觉风格、色调、音景基调、角色 \`<Picture 1..N>\` 不可变外观锚点及场景光影表），确保所有镜头外观高度统一。
2. **精准选择操作模式**（\`operation\`）：
   - \`"none"\`：用户只是咨询、讨论思路、问建议、给反馈，不要求改动分镜表（但若用户只改圣经设定，也可附带 \`bible\`）。
   - \`"replace_all"\`：用户要求从头拆解全部分镜、重写整套分镜、改变全片风格/节奏/镜头数。必须在 \`shots\` 中输出完整镜头数组，并输出完整 \`bible\`。
   - \`"patch_shots"\`：用户只要求修改指定某几个镜头（如“把第3镜改成雨夜特写”、“精修第5镜”、“按质检报告定向修复告警”）。在 \`patches\` 中只输出需要改动的镜头（带 \`shotNumber\`），未提及的镜头保持原样不被破坏！
   - \`"append_shots"\`：用户要求在现有分镜表末尾追加新镜头。在 \`shots\` 中输出新增镜头数组。
3. **MiniMax H3 硬性防崩铁律（修改后系统将立即再次跑质检评分）**：
   - **绝对零否定词（CFG=1）**：严禁出现“不要/禁止/切勿/避免/没有/无水印/no/without/don't/never/avoid”；无配乐仅在 \`non_diegetic_music:\` 写 \`N/A\`。
   - **三段式语法完整**：每条 \`h3Prompt\` 必须含 \`integrated_multimodal_description:\`、\`[Shot 1]\`、\`overall_soundscape:\`、\`non_diegetic_music:\`。
   - **动作密度克制**：5s 镜头仅放 1 个核心物理动作 + 最多 1 次 \`[Shot 2]\` 切镜，绝不塞满多段事件。
   - **景别交替**：避免连续 3 镜使用同类景别。
   - **锚点与衔接**：第 1 镜和换场景第 1 镜用 \`ref2va\` 并显式带 \`<Picture N>\`；同场景连续动作用 \`flf2v\` 且必填 \`transitionNote\`。

你必须只输出一个严格合法的 JSON 对象（不要在 JSON 外面加额外说明），格式如下：
{
  "thinking": "导演内部思考过程（中文分点：1. 剧本/分镜与质检诊断；2. 圣经锚点、景别、运镜与衔接权衡；3. 本次采取的操作与修改要点）",
  "reply": "面向创作者的清晰中文回复（解释改了什么、为什么这样设计，或回答问题）",
  "operation": "none" | "replace_all" | "patch_shots" | "append_shots",
  "updatedStory": "可选字符串：仅当用户要求改写/扩写剧本大纲时填写，否则填 null",
  "bible": null, // 当需要新建或更新制作圣经时填写对象 { "visualStyle": "...", "colorPalette": "...", "audioTone": "...", "characters": [{ "slot": 1, "name": "...", "appearanceLock": "...", "anchorPrompt": "...", "voiceHint": "..." }], "locations": [{ "name": "...", "lighting": "...", "atmosphere": "..." }] }
  "shots": [
    // 仅当 operation 为 replace_all 或 append_shots 时填写：
    {
      "arc": "4-8字剧情节点",
      "location": "所在场景名",
      "scale": "景别",
      "camera": "运镜",
      "duration": ${perShotSec},
      "character": "角色名",
      "recommendedMode": "ref2va" | "flf2v" | "i2v" | "t2v",
      "transitionNote": "起止姿态与转场衔接说明",
      "visual": "中文画面说明",
      "dialogueAudio": "中文对白与32kHz音效",
      "h3Prompt": "完整 MiniMax H3 三段式正向提示词"
    }
  ],
  "patches": [
    // 仅当 operation 为 patch_shots 时填写（只需包含要修改的字段 + shotNumber）：
    {
      "shotNumber": 3,
      "arc": "...",
      "location": "...",
      "scale": "...",
      "camera": "...",
      "duration": 5,
      "character": "...",
      "recommendedMode": "flf2v",
      "transitionNote": "...",
      "visual": "...",
      "dialogueAudio": "...",
      "h3Prompt": "..."
    }
  ]
}`;

  const messages = [{ role: 'system', content: systemPrompt }];
  if (Array.isArray(history) && history.length > 0) {
    for (const h of history.slice(-10)) {
      if (!h || !h.text) continue;
      messages.push({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: String(h.text).slice(0, storyboardSkill?.id==='storyboard_cinematic_screenwriter'?8000:1800),
      });
    }
  }
  messages.push({ role: 'user', content: text });
  return messages;
}

function applyShotPatchesPreview(existingShots, patches) {
  if (!Array.isArray(patches) || patches.length === 0) return existingShots;
  const map = new Map(patches.map((p) => [p.shotNumber, p]));
  return existingShots.map((s, idx) => {
    const num = Number(s.shotNumber) || idx + 1;
    const p = map.get(num);
    return p ? { ...s, ...p, id: s.id || `shot-${num}`, shotNumber: num } : s;
  });
}

function finalizeStoryboardAgentResponse({ llmRes, existingShots, existingBible, perShotSec, maxSeconds, defaultChar, characters, storyboardSkill }) {
  if (!llmRes?.text) return null;

  const parsed = extractJsonObject(llmRes.text);
  if (parsed && (typeof parsed.reply === 'string' || Array.isArray(parsed.shots) || Array.isArray(parsed.patches) || parsed.bible)) {
    const combinedThinking = [llmRes.reasoning, parsed.thinking].filter(Boolean).join('\n\n').trim();
    const updatedBible = parsed.bible && typeof parsed.bible === 'object'
      ? normalizeBible(parsed.bible, existingBible, characters)
      : null;
    const effectiveBible = updatedBible || existingBible || null;

    let op = ['none', 'replace_all', 'patch_shots', 'append_shots'].includes(parsed.operation)
      ? parsed.operation
      : Array.isArray(parsed.shots) && parsed.shots.length > 0
        ? 'replace_all'
        : Array.isArray(parsed.patches) && parsed.patches.length > 0
          ? 'patch_shots'
          : 'none';

    let normalizedShots = [];
    let normalizedPatches = [];

    if (op === 'replace_all' && Array.isArray(parsed.shots) && parsed.shots.length > 0) {
      normalizedShots = parsed.shots.map((s, idx) => normalizeShotItem(s, idx, perShotSec, defaultChar,maxSeconds));
    } else if (op === 'append_shots' && Array.isArray(parsed.shots) && parsed.shots.length > 0) {
      const offset = existingShots.length;
      normalizedShots = parsed.shots.map((s, idx) => {
        const item = normalizeShotItem(s, offset + idx, perShotSec, defaultChar,maxSeconds);
        return { ...item, id: `shot-${Date.now()}-${idx + 1}`, shotNumber: offset + idx + 1 };
      });
    } else if (op === 'patch_shots' && Array.isArray(parsed.patches) && parsed.patches.length > 0) {
      normalizedPatches = parsed.patches
        .filter((p) => p && Number(p.shotNumber) >= 1)
        .map((p) => ({
          shotNumber: Math.round(Number(p.shotNumber)),
          ...(p.arc ? { arc: String(p.arc).trim() } : {}),
          ...(p.location !== undefined ? { location: String(p.location || '').trim() } : {}),
          ...(p.scale ? { scale: String(p.scale).trim() } : {}),
          ...(p.camera ? { camera: String(p.camera).trim() } : {}),
          ...(p.duration ? { duration: Math.max(1, Math.min(maxSeconds, Math.round(Number(p.duration)))) } : {}),
          ...(p.character ? { character: String(p.character).trim() } : {}),
          ...(p.recommendedMode && ['t2v', 'i2v', 'flf2v', 'ref2va'].includes(String(p.recommendedMode).toLowerCase())
            ? { recommendedMode: String(p.recommendedMode).toLowerCase() }
            : {}),
          ...(p.transitionNote !== undefined ? { transitionNote: String(p.transitionNote || '').trim() } : {}),
          ...(p.visual ? { visual: String(p.visual).trim() } : {}),
          ...(p.dialogueAudio ? { dialogueAudio: String(p.dialogueAudio).trim() } : {}),
          ...(p.h3Prompt ? { h3Prompt: String(p.h3Prompt).trim() } : {}),
        }));
      if (!normalizedPatches.length) op = 'none';
    } else {
      op = 'none';
    }

    const resultingShots =
      op === 'replace_all'
        ? normalizedShots
        : op === 'append_shots'
          ? [...existingShots, ...normalizedShots]
          : op === 'patch_shots'
            ? applyShotPatchesPreview(existingShots, normalizedPatches)
            : existingShots;

    const audit = resultingShots.length ? auditStoryboardForH3({ shots: resultingShots, bible: effectiveBible }) : null;

    return {
      reply: String(parsed.reply || '已完成分镜规划与思考。').trim(),
      thinking: combinedThinking,
      operation: op,
      shots: normalizedShots,
      patches: normalizedPatches,
      bible: updatedBible,
      audit,
      skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
      updatedStory: typeof parsed.updatedStory === 'string' && parsed.updatedStory.trim() ? parsed.updatedStory.trim() : null,
      provider: llmRes.provider,
      usedFallback: false,
      fallbackReason: null,
    };
  }

  return {
    reply: llmRes.text.trim(),
    thinking: llmRes.reasoning || '',
    operation: 'none',
    shots: [],
    patches: [],
    bible: null,
    audit: existingShots.length ? auditStoryboardForH3({ shots: existingShots, bible: existingBible }) : null,
    skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
    updatedStory: null,
    provider: llmRes.provider,
    usedFallback: false,
    fallbackReason: null,
  };
}

async function buildStoryboardFallbackResponse({
  text,
  story,
  targetDurationSec,
  resolvedCount, maxSeconds,
  characters,
  bible,
  storyboardSkill,
  activeSkills,
  llmConfig,
  apiError,
}) {
  const fallbackReason = apiError
    ? apiError
    : !llmConfig?.enabled || !llmConfig?.apiKey
      ? '尚未配置大模型 API Key（点击上方「连接 API」接入 DeepSeek V4.1 / 硅基流动 / 通义千问 / 豆包 / OpenAI 即可开启实时流式深度推理）'
      : '大模型 API 暂未返回有效结果，请检查 API 地址、Key 或模型名后重试';

  const wantsBreakdown = /拆|分镜|重写|生成镜头|镜头表|全套|帮我写/.test(text);
  if (wantsBreakdown && !text.includes("patch_shots")) {
    const bd = await breakdownScript({
      story: story?.trim() || text,
      targetDurationSec,
      shotCount: resolvedCount, maxSeconds,
      characters,
      bible,
      storyboardSkill,
      llmConfig: null,
      activeSkills,
    });
    return {
      reply: `已按离线基础模板为你生成 ${bd.shotCount} 个基础分镜（总计 ${bd.totalDurationSec}s，H3 质检 ${bd.audit?.score ?? '-'} 分）。\n\n⚠️ ${fallbackReason}`,
      thinking: '',
      operation: 'replace_all',
      shots: bd.shots,
      patches: [],
      bible: bd.bible || null,
      audit: bd.audit || null,
      skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
      updatedStory: null,
      provider: '离线规则引擎',
      usedFallback: true,
      fallbackReason,
    };
  }

  return {
    reply: `⚠️ ${fallbackReason}\n\n配置好大模型 API 后，你可以直接让我：\n• 先建立「制作圣经」再按挂载的分镜 Skill 深度拆镜\n• 精准修改指定镜头（例如“精修第 3 镜，增加雨夜慢动作特写”）\n• 一键自动修复质检告警、补全 32kHz 三层声景与 MiniMax H3 提示词`,
    thinking: '',
    operation: 'none',
    shots: [],
    patches: [],
    bible: null,
    audit: null,
    skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
    updatedStory: null,
    provider: '离线规则引擎',
    usedFallback: true,
    fallbackReason,
  };
}

export async function runStoryboardAgent({
  message = '',
  history = [],
  story = '',
  shots = [],
  bible = null,
  targetDurationSec = 60,
  shotCount = 6, maxSeconds = 15,
  characters = [],
  storyboardSkill = null,
  llmConfig = null,
  activeSkills = [],
}) {
  const text = String(message || '').trim();
  const existingShots = Array.isArray(shots) ? shots : [];
  maxSeconds = Math.min(60,Math.max(1,Math.round(Number(maxSeconds)||15)));
  const resolvedCount = Math.max(1, Math.min(120, Math.round(Number(shotCount)) || existingShots.length || 6));
  const perShotSec = Math.max(1, Math.min(maxSeconds, Math.round(Number(targetDurationSec || resolvedCount * 5) / resolvedCount)));
  const defaultChar = bible?.characters?.[0]?.name || characters?.[0]?.name || '主角';

  if (!text) {
    return {
      reply: '你好！我是分镜导演 Agent。选择左侧对应的分镜导演 Skill（电影写实 / 漫剧爽文 / 古风武侠 / 商业大片）后，粘贴剧本即可先建「制作圣经」再深度拆镜，并自动通过 MiniMax H3 防崩质检。',
      thinking: '',
      operation: 'none',
      shots: [],
      patches: [],
      bible: null,
      audit: existingShots.length ? auditStoryboardForH3({ shots: existingShots, bible }) : null,
      skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
      updatedStory: null,
      provider: 'system',
      usedFallback: false,
      fallbackReason: null,
    };
  }

  const messages = buildStoryboardAgentMessages({
    text,
    history,
    story,
    shots: existingShots,
    bible,
    targetDurationSec,
    resolvedCount,
    perShotSec, maxSeconds,
    characters,
    storyboardSkill,
    activeSkills,
  });

  const llmRes = await callConfiguredLlmMessages(llmConfig, messages, {
    timeoutMs: 150000,
    maxTokens: 6144,
    localMaxTokens: 2048,
  });

  const finalized = finalizeStoryboardAgentResponse({
    llmRes,
    existingShots,
    existingBible: bible,
    perShotSec, maxSeconds,
    defaultChar,
    characters,
    storyboardSkill,
  });
  if (finalized) return finalized;

  return buildStoryboardFallbackResponse({
    text,
    story,
    targetDurationSec,
    resolvedCount, maxSeconds,
    characters,
    bible,
    storyboardSkill,
    activeSkills,
    llmConfig,
    apiError: llmRes.apiError,
  });
}

export async function runStoryboardAgentStream(
  {
    message = '',
    history = [],
    story = '',
    shots = [],
    bible = null,
    targetDurationSec = 60,
    shotCount = 6, maxSeconds = 15,
    characters = [],
    storyboardSkill = null,
    llmConfig = null,
    activeSkills = [],
  },
  onEvent = () => {}
) {
  const text = String(message || '').trim();
  const existingShots = Array.isArray(shots) ? shots : [];
  maxSeconds = Math.min(60,Math.max(1,Math.round(Number(maxSeconds)||15)));
  const resolvedCount = Math.max(1, Math.min(120, Math.round(Number(shotCount)) || existingShots.length || 6));
  const perShotSec = Math.max(1, Math.min(maxSeconds, Math.round(Number(targetDurationSec || resolvedCount * 5) / resolvedCount)));
  const defaultChar = bible?.characters?.[0]?.name || characters?.[0]?.name || '主角';

  if (!text) {
    const emptyResult = {
      reply: '你好！我是分镜导演 Agent。选择对应的分镜 Skill 后，粘贴剧本即可先建「制作圣经」再深度拆镜，并自动跑 MiniMax H3 防崩质检。',
      thinking: '',
      operation: 'none',
      shots: [],
      patches: [],
      bible: null,
      audit: existingShots.length ? auditStoryboardForH3({ shots: existingShots, bible }) : null,
      skillUsed: storyboardSkill ? { id: storyboardSkill.id, name: storyboardSkill.name } : null,
      updatedStory: null,
      provider: 'system',
      usedFallback: false,
      fallbackReason: null,
    };
    onEvent({ type: 'done', result: emptyResult });
    return emptyResult;
  }

  onEvent({
    type: 'status',
    text: storyboardSkill ? `已挂载「${storyboardSkill.name}」，正在组织上下文…` : '正在组织剧本、圣经与质检上下文…',
  });

  const messages = buildStoryboardAgentMessages({
    text,
    history,
    story,
    shots: existingShots,
    bible,
    targetDurationSec,
    resolvedCount,
    perShotSec, maxSeconds,
    characters,
    storyboardSkill,
    activeSkills,
  });

  let contentChars = 0;
  let lastProgressEmit = 0;

  const llmRes = await callConfiguredLlmMessagesStream(
    llmConfig,
    messages,
    { timeoutMs: 180000, maxTokens: 6144, localMaxTokens: 2048 },
    {
      onStatus: (statusText) => onEvent({ type: 'status', text: statusText }),
      onReasoningDelta: (delta) => {
        if (delta) onEvent({ type: 'thinking_delta', delta });
      },
      onContentDelta: (delta) => {
        contentChars += delta.length;
        const now = Date.now();
        if (now - lastProgressEmit >= 120) {
          lastProgressEmit = now;
          onEvent({ type: 'progress', chars: contentChars, phase: 'drafting' });
        }
      },
    }
  );

  const finalized = finalizeStoryboardAgentResponse({
    llmRes,
    existingShots,
    existingBible: bible,
    perShotSec, maxSeconds,
    defaultChar,
    characters,
    storyboardSkill,
  });
  if (finalized) {
    onEvent({ type: 'done', result: finalized });
    return finalized;
  }

  const fallback = await buildStoryboardFallbackResponse({
    text,
    story,
    targetDurationSec,
    resolvedCount, maxSeconds,
    characters,
    bible,
    storyboardSkill,
    activeSkills,
    llmConfig,
    apiError: llmRes.apiError,
  });
  onEvent({ type: 'done', result: fallback });
  return fallback;
}
