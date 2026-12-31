import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  ArrowUp,
  ArrowRight,
  Sparkles,
  Loader2,
  Wand2,
  Upload,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ScrollText,
  Brain,
  ChevronDown,
  ChevronRight,
  Trash2,
  Edit3,
  MessageSquarePlus,
  Network,
  SlidersHorizontal,
  Plug,
  PanelRight,
  Minus,
  Plus,
  Box,
  ImagePlus,
  Hand,
  Clapperboard,
  FileText,
  Square,
  Check,
  Undo2,
  Link2,
  Layers,
  Film,
  Image as ImageIcon,
  AudioLines,
  Workflow,
  Copy,
  Server,
  Terminal,
  Play,
} from 'lucide-react';
import { useStudioStore } from '../store/studioStore';
import { api, type AgentTaskResult } from '../services/api';
import type { CustomWorkflowItem, McpServerItem, ScriptBible, ScriptShot } from '../types/canvas';

type AgentCreativeMode = 'auto' | 'original' | 'adapt' | 'direct';
type DrawerSubView = 'chat' | 'api' | 'skills';

interface AgentActionItem {
  type: string;
  label: string;
  payload: Record<string, unknown>;
}

interface ChatMsg {
  id: string;
  taskId?: string;
  role: 'user' | 'assistant';
  text: string;
  thinking?: string;
  provider?: string;
  usedFallback?: boolean;
  fallbackReason?: string | null;
  actions?: AgentActionItem[];
  appliedKeys?: Record<number, boolean>;
}

interface AgentSession {
  id: string;
  title: string;
  mode: AgentCreativeMode;
  updatedAt: number;
  messages: ChatMsg[];
}

interface AttachedDocument {
  id: string;
  filename: string;
  sourceType: string;
  story: string;
  shotCount?: number;
}

interface MentionCandidate {
  key: string;
  category: 'node' | 'workflow' | 'asset' | 'skill';
  id: string;
  label: string;
  sub: string;
  thumbUrl?: string;
  mediaKind?: 'image' | 'video' | 'audio' | 'other';
}

const SESSIONS_STORAGE_KEY = 'qiyu_creation_agent_sessions_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'qiyu_creation_agent_active_session_v1';
const ACTIVE_TASK_STORAGE_KEY = 'qiyu_creation_agent_active_task_v1';
const DOCKED_STORAGE_KEY = 'qiyu_creation_agent_docked_v1';

const LLM_PRESETS = [
  { label: 'DeepSeek V4.1 Flash', providerName: 'DeepSeek V4.1', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  { label: 'DeepSeek V4 Pro', providerName: 'DeepSeek V4 Pro', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
  { label: '硅基流动 V4.1', providerName: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash' },
  { label: '通义千问 Qwen4', providerName: 'Qwen DashScope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen4-max' },
  { label: '豆包 Seed 2.1', providerName: 'Volcengine Ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-pro-260915' },
  { label: 'MiniMax M4', providerName: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-M4' },
  { label: 'OpenAI / 中转', providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6' },
];

const VIRAL_ORIGINAL_PRESETS = [
  {
    skillId: 'storyboard_cinema_h3',
    label: '电影写实短片',
    desc: '35mm 电影质感 · 三幕弧光与声画同步',
    prompt: '请按电影写实叙事风格，帮我原创一部 30 秒（6 镜）高质感悬疑短片：先设定统一主角与场景光影，再生成可直接一键搭建画布的 MiniMax H3 分镜流水线。主题：',
  },
  {
    skillId: 'storyboard_manju_fast',
    label: '漫剧 / 爽文快切',
    desc: '前 3 秒黄金钩子 · 强情绪反转节奏',
    prompt: '请按漫剧爽文快切节奏，帮我原创一段 30 秒（6–8 镜）高反转短剧剧本：前 3 秒强视觉钩子 + 结尾强悬念，并输出一键画布流水线。题材：',
  },
  {
    skillId: 'storyboard_wuxia_action',
    label: '古风武侠打斗',
    desc: '四拍拆招防糊化 · 水墨意境兵器拟音',
    prompt: '请按古风武侠动作规范（起势/发力/碰撞/余韵四拍拆解），帮我原创一段 30 秒（6 镜）江湖对决短片并输出一键画布流水线。场景与招式：',
  },
  {
    skillId: 'storyboard_commercial_tvc',
    label: '高端商业 TVC',
    desc: '棚拍微距材质 · 高级节拍质感大片',
    prompt: '请按高端商业大片 TVC 规范，帮我策划一条 20 秒（4 镜）产品/品牌视觉广告分镜并输出一键画布流水线。产品主题：',
  },
];

function createFreshSession(mode: AgentCreativeMode = 'auto'): AgentSession {
  return {
    id: `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: '新对话',
    mode,
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadSavedSessions(): AgentSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [createFreshSession()];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.slice(0, 25);
    }
  } catch {
    // ignore corrupted local storage
  }
  return [createFreshSession()];
}

function formatSessionTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export const AgentDrawer: React.FC = () => {
  const agentOpen = useStudioStore((s) => s.agentOpen);
  const setAgentOpen = useStudioStore((s) => s.setAgentOpen);
  const setAgentRunning = useStudioStore((s) => s.setAgentRunning);
  const agentPickMode = useStudioStore((s) => s.agentPickMode);
  const setAgentPickMode = useStudioStore((s) => s.setAgentPickMode);
  const nodes = useStudioStore((s) => s.nodes);
  const edges = useStudioStore((s) => s.edges);
  const selectedNodeIds = useStudioStore((s) => s.selectedNodeIds);
  const assets = useStudioStore((s) => s.assets);
  const customWorkflows = useStudioStore((s) => s.customWorkflows);
  const comfy = useStudioStore((s) => s.comfy);
  const agentAttachedNodeIds = useStudioStore((s) => s.agentAttachedNodeIds);
  const agentAttachedAssets = useStudioStore((s) => s.agentAttachedAssets);
  const attachNodesToAgent = useStudioStore((s) => s.attachNodesToAgent);
  const toggleAttachedNodeForAgent = useStudioStore((s) => s.toggleAttachedNodeForAgent);
  const attachAssetToAgent = useStudioStore((s) => s.attachAssetToAgent);
  const removeAttachedAsset = useStudioStore((s) => s.removeAttachedAsset);
  const clearAgentAttachments = useStudioStore((s) => s.clearAgentAttachments);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const skillsDir = useStudioStore((s) => s.skillsDir);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const refreshAssets = useStudioStore((s) => s.refreshAssets);
  const addNode = useStudioStore((s) => s.addNode);
  const updateNode = useStudioStore((s) => s.updateNode);
  const addEdge = useStudioStore((s) => s.addEdge);
  const focusNode = useStudioStore((s) => s.focusNode);
  const pushHistory = useStudioStore((s) => s.pushHistory);
  const undo = useStudioStore((s) => s.undo);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const pushToast = useStudioStore((s) => s.pushToast);

  // Multi-session state (persisted in localStorage)
  const [sessions, setSessions] = useState<AgentSession[]>(() => loadSavedSessions());
  const [activeSessionId, setActiveSessionId] = useState<string>(() => {
    const saved = loadSavedSessions();
    try {
      const remembered = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (remembered && saved.some((s) => s.id === remembered)) return remembered;
    } catch {
      // ignore
    }
    return saved[0]?.id || '';
  });
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);

  // Layout & awareness controls
  const [docked, setDocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DOCKED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [canvasAware, setCanvasAware] = useState<boolean>(true);
  const [subView, setSubView] = useState<DrawerSubView>('chat');
  const [showPresetPicker, setShowPresetPicker] = useState(false);

  // Local explicit attachments (workflows, skills, uploaded story documents)
  const [attachedWorkflowIds, setAttachedWorkflowIds] = useState<string[]>([]);
  const [attachedSkillIds, setAttachedSkillIds] = useState<string[]>([]);
  const [attachedDocs, setAttachedDocs] = useState<AttachedDocument[]>([]);
  const [uploadingAttach, setUploadingAttach] = useState(false);

  // Composer & @ mention popover state
  const [input, setInput] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionStartIdx, setMentionStartIdx] = useState<number | null>(null);
  const [mentionCursor, setMentionCursor] = useState(0);

  // Streaming & persistent background task state (survives F5 page reload!)
  const [busy, setBusy] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeTaskSessionId, setActiveTaskSessionId] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState('');
  const [streamThinking, setStreamThinking] = useState('');
  const [streamChars, setStreamChars] = useState(0);
  const [collapsedThinking, setCollapsedThinking] = useState<Record<string, boolean>>({});
  const streamAbortRef = useRef<AbortController | null>(null);
  const activeTaskIdRef = useRef<string | null>(null);
  const sessionsRef = useRef<AgentSession[]>(sessions);
  sessionsRef.current = sessions;

  // API & Skill Config state
  const [cfgEnabled, setCfgEnabled] = useState(false);
  const [cfgProvider, setCfgProvider] = useState('DeepSeek V4.1');
  const [cfgBaseUrl, setCfgBaseUrl] = useState('https://api.deepseek.com/v1');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgModel, setCfgModel] = useState('deepseek-flash');
  const [activeSkillIds, setActiveSkillIds] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // MCP Client Server Management state
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpBusyId, setMcpBusyId] = useState<string | null>(null);
  const [mcpExpandedId, setMcpExpandedId] = useState<string | null>(null);
  const [mcpTestBusyKey, setMcpTestBusyKey] = useState<string | null>(null);
  const [mcpTestOutput, setMcpTestOutput] = useState<{ key: string; ok: boolean; text: string } | null>(null);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'http' | 'stdio'>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpAuthToken, setMcpAuthToken] = useState('');
  const [mcpCommand, setMcpCommand] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpSaving, setMcpSaving] = useState(false);

  const drawerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const msgEndRef = useRef<HTMLDivElement>(null);
  const skillUploadRef = useRef<HTMLInputElement>(null);
  const universalUploadRef = useRef<HTMLInputElement>(null);
  const storyUploadRef = useRef<HTMLInputElement>(null);

  // Ensure active session always resolves cleanly
  const activeSession = useMemo(() => {
    return sessions.find((s) => s.id === activeSessionId) || sessions[0] || createFreshSession();
  }, [sessions, activeSessionId]);

  const messages = activeSession.messages;
  const activeMode = activeSession.mode;

  const attachedNodes = useMemo(
    () => nodes.filter((n) => agentAttachedNodeIds.includes(n.id)),
    [nodes, agentAttachedNodeIds]
  );
  const attachedWorkflows = useMemo(
    () => customWorkflows.filter((w) => attachedWorkflowIds.includes(w.id)),
    [customWorkflows, attachedWorkflowIds]
  );
  const attachedMentionSkills = useMemo(
    () => promptSkills.filter((s) => attachedSkillIds.includes(s.id)),
    [promptSkills, attachedSkillIds]
  );

  // Persist sessions & docked state
  useEffect(() => {
    try {
      const compact = sessions.slice(0, 25).map((s) => ({
        ...s,
        messages: s.messages.slice(-40),
      }));
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore quota error
    }
  }, [sessions]);

  useEffect(() => {
    try {
      if (activeSessionId) localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSessionId);
    } catch {}
  }, [activeSessionId]);

  useEffect(() => {
    setAgentRunning(busy);
  }, [busy, setAgentRunning]);

  useEffect(() => {
    try {
      localStorage.setItem(DOCKED_STORAGE_KEY, docked ? '1' : '0');
    } catch {}
  }, [docked]);

  useEffect(() => {
    if (!llmConfig) return;
    setCfgEnabled(Boolean(llmConfig.enabled));
    setCfgProvider(llmConfig.providerName || 'DeepSeek V4.1');
    setCfgBaseUrl(llmConfig.baseUrl || 'https://api.deepseek.com/v1');
    setCfgApiKey('');
    setCfgModel(llmConfig.model || 'deepseek-flash');
    setActiveSkillIds(Array.isArray(llmConfig.activeAgentSkillIds) ? llmConfig.activeAgentSkillIds : []);
  }, [llmConfig]);

  // Outside click & Escape handling (disabled when docked or in Canvas Pick Mode!)
  useEffect(() => {
    if (!agentOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (drawerRef.current?.contains(target)) return;
      if (target?.closest('[data-agent-toggle]') || target?.closest('[data-keep-agent]')) return;
      if (sessionMenuOpen) setSessionMenuOpen(false);
      if (mentionOpen) setMentionOpen(false);
      if (docked || agentPickMode) return;
      setAgentOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mentionOpen) {
        setMentionOpen(false);
      } else if (sessionMenuOpen) {
        setSessionMenuOpen(false);
      } else if (agentPickMode) {
        setAgentPickMode(false);
      } else if (subView !== 'chat') {
        setSubView('chat');
      } else if (!docked) {
        setAgentOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [agentOpen, docked, agentPickMode, subView, mentionOpen, sessionMenuOpen, setAgentOpen, setAgentPickMode]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy, streamThinking, streamStatus]);

  useEffect(() => {
    return () => {
      // Only close local browser SSE listener on unmount/refresh; NEVER cancel the server task!
      streamAbortRef.current?.abort();
    };
  }, []);

  const appendAssistantResultToSession = useCallback(
    (targetSessionId: string, taskId: string, res: AgentTaskResult) => {
      setSessions((prev) => {
        const hasTarget = prev.some((s) => s.id === targetSessionId);
        const resolvedId = hasTarget ? targetSessionId : prev[0]?.id;
        if (!resolvedId) return prev;
        return prev.map((s) => {
          if (s.id !== resolvedId) return s;
          if (taskId && s.messages.some((m) => m.taskId === taskId)) return s;
          const assistantMsg: ChatMsg = {
            id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            taskId,
            role: 'assistant',
            text: res.reply,
            thinking: res.thinking,
            provider: res.provider,
            usedFallback: res.usedFallback,
            fallbackReason: res.fallbackReason,
            actions: res.actions || [],
            appliedKeys: {},
          };
          return {
            ...s,
            updatedAt: Date.now(),
            messages: [...s.messages, assistantMsg],
          };
        });
      });
    },
    []
  );

  const attachToTask = useCallback(
    async (taskId: string, targetSessionId: string, options?: { isRecovery?: boolean }) => {
      streamAbortRef.current?.abort();
      const ac = new AbortController();
      streamAbortRef.current = ac;
      activeTaskIdRef.current = taskId;
      setActiveTaskId(taskId);
      setActiveTaskSessionId(targetSessionId);
      setBusy(true);
      setStreamStatus(options?.isRecovery ? '正在续接后台创作Agent 推演…' : '正在连接创作Agent…');
      if (!options?.isRecovery) {
        setStreamThinking('');
        setStreamChars(0);
      }
      try {
        localStorage.setItem(
          ACTIVE_TASK_STORAGE_KEY,
          JSON.stringify({ taskId, sessionId: targetSessionId, updatedAt: Date.now() })
        );
      } catch {}

      let terminalReached = false;
      try {
        await api.attachAgentTaskStream(taskId, {
          signal: ac.signal,
          onSnapshot: (task) => {
            if (task.streamStatus) setStreamStatus(task.streamStatus);
            setStreamThinking(task.thinking || '');
            setStreamChars(Number(task.chars || 0));
          },
          onStatus: (st) => setStreamStatus(st),
          onThinkingDelta: (delta) => setStreamThinking((prev) => prev + delta),
          onProgress: (chars) => setStreamChars(chars),
          onCancelled: () => {
            terminalReached = true;
            try {
              localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
            } catch {}
          },
          onError: (errMsg) => {
            terminalReached = true;
            try {
              localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
            } catch {}
            pushToast(errMsg, 'error');
          },
          onDone: (res) => {
            terminalReached = true;
            appendAssistantResultToSession(targetSessionId, taskId, res);
            try {
              localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
            } catch {}
            if (!options?.isRecovery) {
              clearAgentAttachments();
              setAttachedWorkflowIds([]);
              setAttachedDocs([]);
            }
          },
        });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          pushToast((err as Error).message, 'error');
        }
      } finally {
        if (streamAbortRef.current === ac) {
          streamAbortRef.current = null;
          if (!ac.signal.aborted || terminalReached) {
            activeTaskIdRef.current = null;
            setActiveTaskId(null);
            setActiveTaskSessionId(null);
            setBusy(false);
            setStreamStatus('');
            setStreamThinking('');
            setStreamChars(0);
          }
        }
      }
    },
    [appendAssistantResultToSession, clearAgentAttachments, pushToast]
  );

  // Seamless Reload Recovery: reconnect to any running background Agent task OR recover replies completed while refreshing!
  useEffect(() => {
    let disposed = false;
    const recoverTasks = async () => {
      try {
        const res = await api.listAgentTasks();
        if (disposed || !Array.isArray(res.tasks) || res.tasks.length === 0) return;

        let savedTracker: { taskId?: string; sessionId?: string } | null = null;
        try {
          const raw = localStorage.getItem(ACTIVE_TASK_STORAGE_KEY);
          if (raw) savedTracker = JSON.parse(raw);
        } catch {}

        const currentSessions = sessionsRef.current;
        const sessionIds = new Set(currentSessions.map((s) => s.id));

        // 1. Recover any task that finished while the page was refreshing!
        let recoveredCompleted = 0;
        for (const task of res.tasks) {
          if (task.status !== 'completed' || !task.result) continue;
          const matchesSaved = savedTracker?.taskId === task.id;
          const matchesKnownSession = Boolean(task.sessionId && sessionIds.has(task.sessionId));
          if (!matchesSaved && !matchesKnownSession) continue;

          const targetSessId =
            (task.sessionId && sessionIds.has(task.sessionId) ? task.sessionId : null) ||
            (savedTracker?.sessionId && sessionIds.has(savedTracker.sessionId) ? savedTracker.sessionId : null) ||
            currentSessions[0]?.id;
          if (!targetSessId) continue;

          const sessObj = currentSessions.find((s) => s.id === targetSessId);
          if (sessObj && sessObj.messages.some((m) => m.taskId === task.id)) continue;

          appendAssistantResultToSession(targetSessId, task.id, task.result);
          recoveredCompleted += 1;
          if (matchesSaved) {
            try {
              localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
            } catch {}
          }
        }
        if (recoveredCompleted > 0) {
          pushToast(`已自动恢复刷新期间完成的 ${recoveredCompleted} 条创作Agent 回复`, 'success');
        }

        // 2. Re-attach immediately to any still-running background task (zero interruption on F5!)
        const runningTask =
          (savedTracker?.taskId && res.tasks.find((t) => t.id === savedTracker?.taskId && t.status === 'running')) ||
          res.tasks.find((t) => t.status === 'running');

        if (runningTask && !disposed) {
          const targetSessId =
            (runningTask.sessionId && sessionIds.has(runningTask.sessionId) ? runningTask.sessionId : null) ||
            (savedTracker?.sessionId && sessionIds.has(savedTracker.sessionId) ? savedTracker.sessionId : null) ||
            currentSessions[0]?.id ||
            '';
          if (targetSessId && sessionIds.has(targetSessId)) {
            setActiveSessionId(targetSessId);
          }
          setAgentOpen(true);
          pushToast('已自动续接后台运行中的创作Agent 推演', 'info');
          attachToTask(runningTask.id, targetSessId, { isRecovery: true });
        }
      } catch {
        // Backend still starting up or unreachable; non-fatal
      }
    };
    recoverTasks();
    return () => {
      disposed = true;
    };
  }, [appendAssistantResultToSession, attachToTask, pushToast, setAgentOpen]);

  const refreshMcpServers = async () => {
    setMcpLoading(true);
    try {
      const res = await api.getMcpServers();
      setMcpServers(res.servers || []);
    } catch {
      // keep existing list
    } finally {
      setMcpLoading(false);
    }
  };

  useEffect(() => {
    if (agentOpen) {
      refreshMcpServers();
    }
  }, [agentOpen, subView]);

  const totalConnectedMcpTools = useMemo(
    () => mcpServers.reduce((sum, srv) => sum + (srv.connected && srv.enabled ? srv.tools.length : 0), 0),
    [mcpServers]
  );

  const qiyuMcpEndpointUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/api/mcp/endpoint`;
    }
    return 'http://127.0.0.1:3090/api/mcp/endpoint';
  }, []);

  const handleSaveMcpServer = async () => {
    const cleanName = mcpName.trim();
    if (!cleanName) {
      pushToast('请填写 MCP 服务名称', 'error');
      return;
    }
    if (mcpTransport === 'http' && !/^https?:\/\//i.test(mcpUrl.trim())) {
      pushToast('HTTP MCP 地址需以 http:// 或 https:// 开头', 'error');
      return;
    }
    if (mcpTransport === 'stdio' && !mcpCommand.trim()) {
      pushToast('Stdio MCP 请填写可执行命令（如 npx / python / node）', 'error');
      return;
    }
    setMcpSaving(true);
    try {
      const parsedArgs = mcpArgs
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const res = await api.saveMcpServer({
        name: cleanName,
        transport: mcpTransport,
        enabled: true,
        autoConnect: true,
        ...(mcpTransport === 'http'
          ? {
              url: mcpUrl.trim(),
              ...(mcpAuthToken.trim()
                ? { bearerToken: mcpAuthToken.trim().replace(/^Bearer\s+/i, '') }
                : {}),
            }
          : { command: mcpCommand.trim(), args: parsedArgs }),
      });
      await refreshMcpServers();
      setMcpFormOpen(false);
      setMcpName('');
      setMcpUrl('');
      setMcpAuthToken('');
      setMcpCommand('');
      setMcpArgs('');
      if (res.server?.connected) {
        setMcpExpandedId(res.server.id);
        pushToast(`MCP「${res.server.name}」已连接，发现 ${res.server.tools.length} 个工具`, 'success');
      } else {
        const errMsg = res.server?.error;
        pushToast(
          errMsg
            ? `已保存 MCP，但连接失败：${errMsg}`
            : `已保存 MCP「${cleanName}」`,
          errMsg ? 'error' : 'info'
        );
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setMcpSaving(false);
    }
  };

  const handleToggleMcpConnect = async (srv: McpServerItem) => {
    setMcpBusyId(srv.id);
    try {
      if (srv.connected) {
        await api.disconnectMcpServer(srv.id);
        pushToast(`已断开 MCP「${srv.name}」`, 'info');
      } else {
        const res = await api.connectMcpServer(srv.id);
        setMcpExpandedId(srv.id);
        pushToast(`已连接 MCP「${srv.name}」，可用 ${res.server?.tools?.length || 0} 个工具`, 'success');
      }
      await refreshMcpServers();
    } catch (err) {
      pushToast(`MCP 操作失败：${(err as Error).message}`, 'error');
      await refreshMcpServers();
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleToggleMcpEnabled = async (srv: McpServerItem) => {
    setMcpBusyId(srv.id);
    try {
      await api.saveMcpServer({ id: srv.id, name: srv.name, transport: srv.transport, enabled: !srv.enabled, autoConnect: !srv.enabled });
      await refreshMcpServers();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleDeleteMcpServer = async (srv: McpServerItem) => {
    setMcpBusyId(srv.id);
    try {
      await api.deleteMcpServer(srv.id);
      await refreshMcpServers();
      pushToast(`已删除 MCP「${srv.name}」`, 'info');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setMcpBusyId(null);
    }
  };

  const handleTestMcpTool = async (serverId: string, toolName: string) => {
    const key = `${serverId}:${toolName}`;
    setMcpTestBusyKey(key);
    setMcpTestOutput(null);
    try {
      const res = await api.callMcpTool(serverId, toolName, {});
      setMcpTestOutput({
        key,
        ok: true,
        text: (res.text || JSON.stringify(res.raw || {}, null, 2)).slice(0, 800),
      });
    } catch (err) {
      setMcpTestOutput({
        key,
        ok: false,
        text: (err as Error).message,
      });
    } finally {
      setMcpTestBusyKey(null);
    }
  };

  // Build searchable @ mention candidates across Nodes, Custom Workflows, Assets, Skills
  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    const q = mentionQuery.trim().toLowerCase();
    const list: MentionCandidate[] = [];

    for (const n of nodes) {
      const label = n.title || n.kind;
      const sub = `${n.kind}${n.clipDuration ? ` · ${n.clipDuration}s` : ''}`;
      if (!q || label.toLowerCase().includes(q) || n.kind.toLowerCase().includes(q)) {
        list.push({
          key: `node:${n.id}`,
          category: 'node',
          id: n.id,
          label,
          sub,
          thumbUrl: n.mediaUrl || undefined,
          mediaKind: n.kind === 'image' ? 'image' : n.kind === 'video' ? 'video' : n.kind === 'audio' ? 'audio' : 'other',
        });
      }
    }

    for (const wf of customWorkflows) {
      if (!q || wf.label.toLowerCase().includes(q) || wf.kind.toLowerCase().includes(q)) {
        list.push({
          key: `wf:${wf.id}`,
          category: 'workflow',
          id: wf.id,
          label: wf.label,
          sub: `自定义${wf.kind === 'video' ? '视频' : '生图'}工作流`,
        });
      }
    }

    for (const a of assets.slice(0, 20)) {
      if (!q || a.name.toLowerCase().includes(q) || a.type.toLowerCase().includes(q)) {
        list.push({
          key: `asset:${a.id}`,
          category: 'asset',
          id: a.id,
          label: a.name,
          sub: `资产 · ${a.type}${a.resolution ? ` ${a.resolution}` : ''}`,
          thumbUrl: a.type === 'image' || a.type === 'video' ? a.url : undefined,
          mediaKind: a.type,
        });
      }
    }

    for (const sk of promptSkills) {
      if (!q || sk.name.toLowerCase().includes(q) || sk.description.toLowerCase().includes(q)) {
        list.push({
          key: `skill:${sk.id}`,
          category: 'skill',
          id: sk.id,
          label: sk.name,
          sub: '导演/提示词 Skill',
        });
      }
    }

    return list.slice(0, 28);
  }, [nodes, customWorkflows, assets, promptSkills, mentionQuery]);

  useEffect(() => {
    if (mentionCursor >= mentionCandidates.length) {
      setMentionCursor(0);
    }
  }, [mentionCandidates.length, mentionCursor]);

  if (!agentOpen) return null;

  const isApiConnected = Boolean(llmConfig?.enabled && (llmConfig?.hasApiKey || cfgApiKey.trim()));

  const updateCurrentSession = (updater: (prev: AgentSession) => AgentSession) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? updater(s) : s))
    );
  };

  const handleNewSession = () => {
    const fresh = createFreshSession('auto');
    setSessions((prev) => [fresh, ...prev].slice(0, 25));
    setActiveSessionId(fresh.id);
    setSubView('chat');
    setSessionMenuOpen(false);
    setShowPresetPicker(false);
    setAttachedWorkflowIds([]);
    setAttachedSkillIds([]);
    setAttachedDocs([]);
    clearAgentAttachments();
  };

  const handleDeleteSession = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== id);
      if (remaining.length === 0) {
        const fresh = createFreshSession();
        setActiveSessionId(fresh.id);
        return [fresh];
      }
      if (activeSession.id === id) {
        setActiveSessionId(remaining[0].id);
      }
      return remaining;
    });
  };

  const setCreativeMode = (nextMode: AgentCreativeMode) => {
    updateCurrentSession((s) => ({
      ...s,
      mode: s.mode === nextMode ? 'auto' : nextMode,
    }));
  };

  const handleSaveSettings = async (clearKey = false) => {
    try {
      await saveLlmConfig({
        enabled: clearKey ? false : cfgEnabled,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        ...(clearKey ? { clearApiKey: true, apiKey: '' } : cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
        model: cfgModel.trim(),
        activeAgentSkillIds: activeSkillIds,
      });
      setCfgApiKey('');
      pushToast(clearKey ? '已清除保存的 API Key' : `已保存模型配置（${cfgModel.trim()}）`, 'success');
      if (!clearKey && cfgEnabled) setSubView('chat');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setTestResult(null);
    try {
      const res = await api.fetchLlmModels({
        baseUrl: cfgBaseUrl.trim(),
        ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
      });
      if (res.ok && res.models.length > 0) {
        setRemoteModels(res.models);
        pushToast(`已从接口实时拉取 ${res.models.length} 个可用模型`, 'success');
      } else {
        setTestResult({ ok: false, msg: res.error || '未能拉取模型列表，可直接手动填写模型名' });
      }
    } catch (err) {
      setTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestLlm = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testLlmConnection({
        enabled: true,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
        model: cfgModel.trim(),
      });
      if (res.ok) {
        setTestResult({ ok: true, msg: `${res.provider} 连接成功 (${res.latencyMs}ms)` });
      } else {
        setTestResult({ ok: false, msg: res.error || '连接失败' });
      }
    } catch (err) {
      setTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const toggleAgentSkill = async (id: string) => {
    const next = activeSkillIds.includes(id) ? activeSkillIds.filter((x) => x !== id) : [...activeSkillIds, id];
    setActiveSkillIds(next);
    await saveLlmConfig({ activeAgentSkillIds: next }).catch(() => {});
  };

  const handleUploadAttachment = async (file: File, forceAdaptMode = false) => {
    setUploadingAttach(true);
    try {
      const ext = file.name.toLowerCase().split('.').pop() || '';
      const isDoc = ['xlsx', 'xls', 'csv', 'docx', 'pdf', 'txt', 'md'].includes(ext);
      if (isDoc) {
        const res = await api.importScriptDoc(file);
        const docItem: AttachedDocument = {
          id: `doc-${Date.now()}`,
          filename: res.filename || file.name,
          sourceType: res.sourceType || ext,
          story: res.story || '',
          shotCount: res.shots?.length || 0,
        };
        setAttachedDocs((prev) => [...prev.filter((d) => d.filename !== docItem.filename), docItem]);
        if (forceAdaptMode) {
          updateCurrentSession((s) => ({ ...s, mode: 'adapt' }));
          if (!input.trim()) {
            setInput(`请将我上传的《${docItem.filename.replace(/\.[^.]+$/, '')}》改编为连贯的 MiniMax H3 电影级分镜，并给出可直接搭建画布的流水线。`);
          }
        }
        pushToast(`已解析并挂载文档「${docItem.filename}」`, 'success');
      } else {
        const original=useStudioStore.getState();
        const res = await api.uploadFile(file);
        await refreshAssets();
        if(original.projectId!==useStudioStore.getState().projectId||original.activeCanvasId!==useStudioStore.getState().activeCanvasId)
          throw Error('画布已切换，请在原项目核对上传素材');
        if (res.asset) {
          attachAssetToAgent(res.asset);
        }
      }
      textareaRef.current?.focus();
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setUploadingAttach(false);
    }
  };

  const selectMentionCandidate = (cand: MentionCandidate) => {
    if (cand.category === 'node') {
      if (!agentAttachedNodeIds.includes(cand.id)) {
        attachNodesToAgent([cand.id]);
      }
    } else if (cand.category === 'workflow') {
      setAttachedWorkflowIds((prev) => (prev.includes(cand.id) ? prev : [...prev, cand.id]));
    } else if (cand.category === 'asset') {
      const found = assets.find((a) => a.id === cand.id);
      if (found) attachAssetToAgent(found);
    } else if (cand.category === 'skill') {
      setAttachedSkillIds((prev) => (prev.includes(cand.id) ? prev : [...prev, cand.id]));
    }

    const token = `@${cand.label} `;
    if (mentionStartIdx !== null) {
      const el = textareaRef.current;
      const endPos = el ? el.selectionStart : input.length;
      const nextText = `${input.slice(0, mentionStartIdx)}${token}${input.slice(endPos)}`;
      setInput(nextText);
      window.requestAnimationFrame(() => {
        if (el) {
          const pos = mentionStartIdx + token.length;
          el.focus();
          el.setSelectionRange(pos, pos);
        }
      });
    } else {
      setInput((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${token}`);
      textareaRef.current?.focus();
    }
    setMentionOpen(false);
    setMentionQuery('');
    setMentionStartIdx(null);
  };

  const handleInputChange = (val: string, caretPos: number) => {
    setInput(val);
    const before = val.slice(0, caretPos);
    const match = before.match(/(?:^|[\s，。；：！？])@([^\s@]{0,24})$/);
    if (match) {
      const atIdx = before.lastIndexOf('@');
      setMentionStartIdx(atIdx);
      setMentionQuery(match[1] || '');
      setMentionOpen(true);
      setMentionCursor(0);
    } else if (mentionOpen && mentionStartIdx !== null) {
      setMentionOpen(false);
      setMentionStartIdx(null);
      setMentionQuery('');
    }
  };

  const handleStopStream = async () => {
    const taskId = activeTaskIdRef.current || activeTaskId;
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    activeTaskIdRef.current = null;
    setActiveTaskId(null);
    setActiveTaskSessionId(null);
    setBusy(false);
    setStreamStatus('');
    setStreamThinking('');
    setStreamChars(0);
    try {
      localStorage.removeItem(ACTIVE_TASK_STORAGE_KEY);
    } catch {}
    if (taskId) {
      try {
        await api.cancelAgentTask(taskId);
      } catch {
        // ignore if already finished
      }
    }
    pushToast('已中止本次创作Agent 推演', 'info');
  };

  const send = async (
    presetText?: string,
    overrides?: {
      mode?: AgentCreativeMode;
      extraNodeIds?: string[];
      extraSkillIds?: string[];
      forceCanvasAware?: boolean;
    }
  ) => {
    const raw = (presetText ?? input).trim();
    if (!raw || busy) return;

    const effectiveMode = overrides?.mode || activeMode;
    const effectiveAware = overrides?.forceCanvasAware ?? canvasAware;
    const mergedNodeIds = Array.from(new Set([...agentAttachedNodeIds, ...(overrides?.extraNodeIds || [])]));
    const effectiveAttachedNodes = nodes.filter((n) => mergedNodeIds.includes(n.id));
    const effectiveExtraSkillIds = Array.from(new Set([...attachedSkillIds, ...(overrides?.extraSkillIds || [])]));

    const contextLabels: string[] = [];
    if (effectiveAttachedNodes.length) {
      contextLabels.push(`[引用节点: ${effectiveAttachedNodes.map((n) => `@${n.title}`).join(', ')}]`);
    }
    if (attachedWorkflows.length) {
      contextLabels.push(`[引用本地工作流: ${attachedWorkflows.map((w) => `@${w.label}`).join(', ')}]`);
    }
    if (agentAttachedAssets.length) {
      contextLabels.push(`[引用素材: ${agentAttachedAssets.map((a) => `@${a.name}`).join(', ')}]`);
    }
    if (attachedDocs.length) {
      contextLabels.push(`[挂载文档: ${attachedDocs.map((d) => d.filename).join(', ')}]`);
    }

    const displayUserText = raw;
    const backendMessage = contextLabels.length ? `${contextLabels.join('\n')}\n${raw}` : raw;
    const historyPayload = messages.slice(-10).map((m) => ({ role: m.role, text: m.text }));

    const userMsg: ChatMsg = { id: `u-${Date.now()}`, role: 'user', text: displayUserText };
    const nextTitle =
      activeSession.messages.length === 0
        ? raw.replace(/\s+/g, ' ').slice(0, 16)
        : activeSession.title;

    updateCurrentSession((s) => ({
      ...s,
      title: nextTitle,
      mode: effectiveMode,
      updatedAt: Date.now(),
      messages: [...s.messages, userMsg],
    }));

    setInput('');
    setMentionOpen(false);
    setShowPresetPicker(false);
    setSubView('chat');
    setBusy(true);
    setStreamStatus('正在连接创作Agent…');
    setStreamThinking('');
    setStreamChars(0);

    const targetSessionId = activeSession.id;
    try {
      const started = await api.startAgentTask({
        sessionId: targetSessionId,
        userMessageId: userMsg.id,
        displayMessage: displayUserText,
        message: backendMessage,
        mode: effectiveMode,
        extraSkillIds: effectiveExtraSkillIds,
        history: historyPayload,
        canvasSummary: {
          canvasAware: effectiveAware,
          nodeCount: nodes.length,
          nodes: effectiveAware
            ? nodes.slice(0, 30).map((n) => ({
                id: n.id,
                kind: n.kind,
                title: n.title,
                status: n.status || 'idle',
                videoMode: n.videoMode,
                imageMode: n.imageMode,
                modelPreset: n.modelPreset,
                clipDuration: n.clipDuration,
                hasMedia: Boolean(n.mediaUrl),
                prompt: (n.prompt || '').slice(0, 500),
                text: (n.text || '').slice(0, 400),
              }))
            : [],
          edges: effectiveAware
            ? edges.slice(0, 30).map((e) => ({
                sourceId: e.sourceId,
                targetId: e.targetId,
                role: e.role,
                label: e.label,
              }))
            : [],
          customWorkflows: customWorkflows.slice(0, 12).map((w) => ({
            id: w.id,
            presetId: w.presetId,
            label: w.label,
            kind: w.kind,
            desc: w.desc,
          })),
          attachedNodes: effectiveAttachedNodes.map((n) => ({
            id: n.id,
            title: n.title,
            kind: n.kind,
            status: n.status,
            videoMode: n.videoMode,
            imageMode: n.imageMode,
            modelPreset: n.modelPreset,
            clipDuration: n.clipDuration,
            prompt: n.prompt,
            text: n.text,
          })),
          attachedWorkflows: attachedWorkflows.map((w) => ({
            id: w.id,
            presetId: w.presetId,
            label: w.label,
            kind: w.kind,
            desc: w.desc,
          })),
          attachedAssets: agentAttachedAssets.map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            url: a.url,
            duration: a.duration,
            resolution: a.resolution,
            prompt: a.prompt,
          })),
          attachedDocuments: attachedDocs.map((d) => ({
            filename: d.filename,
            sourceType: d.sourceType,
            story: d.story,
            shotCount: d.shotCount,
          })),
        },
      });
      await attachToTask(started.task.id, targetSessionId, { isRecovery: false });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        pushToast((err as Error).message, 'error');
      }
      setBusy(false);
      setStreamStatus('');
    }
  };

  // 4 Real Empty-State Starter Handlers
  const handleSenseCanvasEntry = () => {
    setCanvasAware(true);
    updateCurrentSession((s) => ({ ...s, mode: 'direct' }));
    send(
      nodes.length > 0
        ? '请全面感知我当前画布上的全部节点、连线和本地模型能力：1) 诊断当前提示词和连线有没有 H3 踩坑或断裂；2) 给出最值得立刻执行的下一步优化方案和可执行动作。'
        : '当前画布还是空白的，请结合我本地已安装的模型能力，给我 3 个最有出片感的短片起步方案（含画面质感与镜头规划），我选一个你直接帮我搭流水线。',
      { mode: 'direct', forceCanvasAware: true }
    );
  };

  const handleBatchOptimizeEntry = () => {
    const mediaTargets = (
      selectedNodeIds.length > 0
        ? nodes.filter((n) => selectedNodeIds.includes(n.id))
        : nodes
    ).filter((n) => n.kind === 'video' || n.kind === 'image');

    if (mediaTargets.length === 0) {
      pushToast('当前画布暂无图片或视频节点可优化，请先创建节点或让我为你搭建流水线', 'info');
      return;
    }
    setCanvasAware(true);
    send(
      `请逐一审阅画布上这 ${mediaTargets.length} 个图片/视频节点的提示词，清除所有 CFG=1 否定词、补齐 MiniMax H3 三段式结构与 32kHz 声景（图片节点强化光影材质），并使用 batch_update_nodes 一次性输出所有修改供我一键批量应用！`,
      {
        mode: 'direct',
        extraNodeIds: mediaTargets.map((n) => n.id),
        forceCanvasAware: true,
      }
    );
  };

  const handleCaptureSelectedNodes = () => {
    if (selectedNodeIds.length > 0) {
      attachNodesToAgent(selectedNodeIds);
      return;
    }
    const mediaNodes = nodes.filter((n) => n.kind === 'image' || n.kind === 'video' || n.kind === 'script');
    if (mediaNodes.length > 0) {
      attachNodesToAgent(mediaNodes.slice(0, 8).map((n) => n.id));
    } else {
      pushToast('画布上暂无可选节点，请先在画布添加节点', 'info');
    }
  };

  const markActionApplied = (msgId: string, actionIdx: number) => {
    updateCurrentSession((s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === msgId ? { ...m, appliedKeys: { ...(m.appliedKeys || {}), [actionIdx]: true } } : m
      ),
    }));
  };

  const executeAction = (msgId: string, actionIdx: number, act: AgentActionItem) => {
    if (act.type === 'spawn_pipeline') {
      pushHistory();
      const bd = act.payload.breakdown as { shots: ScriptShot[]; bible?: ScriptBible | null };
      spawnStoryboardPipeline(String(act.payload.story || ''), bd?.shots || [], undefined, bd?.bible || null);
      markActionApplied(msgId, actionIdx);
    } else if (act.type === 'batch_update_nodes') {
      const updates = Array.isArray(act.payload.updates)
        ? (act.payload.updates as Array<{
            nodeId: string;
            title?: string;
            prompt?: string;
            text?: string;
            clipDuration?: number;
          }>)
        : [];
      if (!updates.length) return;
      pushHistory();
      let appliedCount = 0;
      for (const u of updates) {
        const target = nodes.find((n) => n.id === u.nodeId);
        if (!target) continue;
        const patch: Record<string, unknown> = {};
        if (typeof u.prompt === 'string' && u.prompt.trim()) {
          if (target.kind === 'text') patch.text = u.prompt.trim();
          else patch.prompt = u.prompt.trim();
        } else if (typeof u.text === 'string' && u.text.trim()) {
          patch.text = u.text.trim();
        }
        if (typeof u.title === 'string' && u.title.trim()) patch.title = u.title.trim();
        if (typeof u.clipDuration === 'number' && u.clipDuration >= 1 && u.clipDuration <= 60) {
          patch.clipDuration = Math.round(u.clipDuration);
        }
        updateNode(u.nodeId, patch);
        appliedCount += 1;
      }
      if (appliedCount > 0) {
        markActionApplied(msgId, actionIdx);
        pushToast(`已一次性批量更新 ${appliedCount} 个画布节点（支持 Ctrl+Z 撤销）`, 'success');
      } else {
        pushToast('未匹配到可更新的画布节点（可能已被删除）', 'error');
      }
    } else if (act.type === 'update_node') {
      const nodeId = String(act.payload.nodeId || '');
      const target = nodes.find((n) => n.id === nodeId);
      if (!target) {
        pushToast(`未找到目标节点 (${nodeId})，可能已被删除`, 'error');
        return;
      }
      pushHistory();
      const patch: Record<string, unknown> = {};
      if (typeof act.payload.prompt === 'string' && act.payload.prompt.trim()) {
        if (target.kind === 'text') patch.text = act.payload.prompt;
        else patch.prompt = act.payload.prompt;
      }
      if (typeof act.payload.title === 'string' && act.payload.title.trim()) {
        patch.title = act.payload.title.trim();
      }
      if (typeof act.payload.clipDuration === 'number' && act.payload.clipDuration >= 1 && act.payload.clipDuration <= 60) {
        patch.clipDuration = Math.round(act.payload.clipDuration);
      }
      if (typeof act.payload.videoMode === 'string' && ['t2v', 'i2v', 'flf2v', 'ref2va'].includes(act.payload.videoMode)) {
        patch.videoMode = act.payload.videoMode;
      }
      updateNode(nodeId, patch);
      focusNode(nodeId);
      markActionApplied(msgId, actionIdx);
      pushToast(`已更新节点「${(patch.title as string) || target.title}」`, 'success');
    } else if (act.type === 'connect_nodes') {
      const srcId = String(act.payload.sourceId || '');
      const dstId = String(act.payload.targetId || '');
      if (!nodes.some((n) => n.id === srcId) || !nodes.some((n) => n.id === dstId)) {
        pushToast('源节点或目标节点已不存在，无法连线', 'error');
        return;
      }
      pushHistory();
      const role = (act.payload.role as 'context' | 'first_frame' | 'ref_image' | 'timeline') || 'context';
      addEdge(srcId, dstId, role, typeof act.payload.label === 'string' ? act.payload.label : undefined);
      markActionApplied(msgId, actionIdx);
      pushToast('已自动完成画布节点连线', 'success');
    } else if (act.type === 'spawn_node') {
      pushHistory();
      const kind = (act.payload.nodeType as 'video' | 'image' | 'audio' | 'text' | 'script') || 'video';
      const customPreset =
        typeof act.payload.modelPreset === 'string' && act.payload.modelPreset.trim()
          ? act.payload.modelPreset.trim()
          : undefined;
      const created = addNode(kind, 220 + nodes.length * 42, 160 + nodes.length * 32, {
        ...(typeof act.payload.title === 'string' && act.payload.title.trim() ? { title: act.payload.title.trim() } : {}),
        ...(kind === 'text'
          ? { text: String(act.payload.prompt || act.payload.text || '') }
          : kind === 'script'
            ? { scriptData: { story: String(act.payload.prompt || ''), targetDurationSec: 30, shotCount: 6, shots: [] } }
            : { prompt: String(act.payload.prompt || '') }),
        ...(typeof act.payload.clipDuration === 'number'
          ? { clipDuration: Math.max(1, Math.min(60, Math.round(act.payload.clipDuration))) }
          : {}),
        ...(customPreset ? { modelPreset: customPreset } : {}),
      });
      if (created?.id) {
        const upstreamId = typeof act.payload.connectFromNodeId === 'string' ? act.payload.connectFromNodeId : '';
        if (upstreamId && nodes.some((n) => n.id === upstreamId)) {
          const connectRole = (act.payload.connectRole as 'ref_image' | 'first_frame' | 'context') || 'context';
          addEdge(upstreamId, created.id, connectRole);
        }
        focusNode(created.id);
      }
      markActionApplied(msgId, actionIdx);
      pushToast(
        customPreset ? `已绑定工作流并在画布创建节点` : '创作Agent 已在画布创建节点',
        'success'
      );
    }
  };

  const hasContextChips =
    attachedNodes.length > 0 ||
    attachedWorkflows.length > 0 ||
    agentAttachedAssets.length > 0 ||
    attachedMentionSkills.length > 0 ||
    attachedDocs.length > 0;

  return (
    <div
      ref={drawerRef}
      className={`fixed z-[44] flex flex-col overflow-hidden transition-all duration-200 libtv-glass ${
        docked
          ? 'top-[48px] bottom-0 right-0 w-[440px] max-w-[92vw] rounded-none border-l border-white/[0.09]'
          : 'bottom-20 right-5 h-[660px] max-h-[calc(100vh-110px)] w-[452px] max-w-[calc(100vw-2.5rem)] rounded-[22px]'
      }`}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {/* Hidden File Inputs */}
      <input
        ref={skillUploadRef}
        type="file"
        accept=".md,.txt,.json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const { skill } = await api.uploadPromptSkill(f);
            await refreshPromptSkills();
            const next = [...new Set([...activeSkillIds, skill.id])];
            setActiveSkillIds(next);
            await saveLlmConfig({ activeAgentSkillIds: next });
            pushToast(`已上传并启用外部 Skill「${skill.name}」`, 'success');
          } catch (err) {
            pushToast((err as Error).message, 'error');
          }
          e.target.value = '';
        }}
      />
      <input
        ref={universalUploadRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.mp4,.mp3,.wav,.docx,.pdf,.xlsx,.xls,.csv,.txt,.md"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadAttachment(f, false);
          e.target.value = '';
        }}
      />
      <input
        ref={storyUploadRef}
        type="file"
        accept=".docx,.pdf,.xlsx,.xls,.csv,.txt,.md"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadAttachment(f, true);
          e.target.value = '';
        }}
      />

      {/* Minimalist Top Bar (Matches Reference Aesthetic — Every Icon 100% Real!) */}
      <div className="relative flex items-center justify-between border-b border-white/[0.07] px-3.5 py-2.5">
        {/* Left: Multi-Session Dropdown (`新对话 v`) */}
        <div className="relative min-w-0">
          <button
            type="button"
            onClick={() => setSessionMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-medium text-zinc-100 hover:bg-white/[0.06] transition-colors max-w-[190px]"
            title="切换历史对话或新建会话"
          >
            <span className="truncate">{activeSession.title || '新对话'}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          </button>

          {sessionMenuOpen && (
            <div className="absolute left-0 top-9 z-50 w-[268px] overflow-hidden rounded-2xl border border-white/[0.11] bg-[#18181d]/[0.92] shadow-[0_20px_60px_rgba(0,0,0,0.8)] backdrop-blur-xl">
              <div className="flex items-center justify-between border-b border-white/[0.07] px-3 py-2">
                <span className="text-[11px] font-medium text-zinc-400">历史会话 ({sessions.length})</span>
                <button
                  type="button"
                  onClick={handleNewSession}
                  className="flex items-center gap-1 rounded-md bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-medium text-sky-200 hover:bg-sky-500/30"
                >
                  <Plus className="h-3 w-3" /> 新对话
                </button>
              </div>
              <div className="max-h-[260px] divide-y divide-white/[0.05] overflow-y-auto py-1">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    onClick={() => {
                      setActiveSessionId(s.id);
                      setSessionMenuOpen(false);
                      setSubView('chat');
                    }}
                    className={`group flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[11.5px] transition-colors ${
                      s.id === activeSession.id
                        ? 'bg-sky-500/15 text-white'
                        : 'text-zinc-300 hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium">{s.title || '新对话'}</div>
                      <div className="text-[10px] text-zinc-500">
                        {s.messages.length} 条消息 · {formatSessionTime(s.updatedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteSession(s.id, e)}
                      className="rounded p-1 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-white/10 hover:text-rose-400"
                      title="删除会话"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: 6 Real Minimalist Icon Controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleNewSession}
            title="新建对话"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <MessageSquarePlus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !canvasAware;
              setCanvasAware(next);
              pushToast(
                next ? `已开启画布感知（实时读取 ${nodes.length} 个节点与连线）` : '已关闭画布感知（纯自由对话模式）',
                'info'
              );
            }}
            title={canvasAware ? `画布感知：已开启（读取 ${nodes.length} 节点），点击切换` : '画布感知：已关闭，点击开启'}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              canvasAware
                ? 'bg-sky-500/[0.18] text-sky-300 hover:bg-sky-500/[0.28]'
                : 'text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200'
            }`}
          >
            <Network className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setSubView((v) => (v === 'api' ? 'chat' : 'api'))}
            title={isApiConnected ? `大模型 API 已连 (${llmConfig?.model || cfgModel})` : '配置大模型 API（DeepSeek / Qwen / 豆包 / OpenAI）'}
            className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              subView === 'api'
                ? 'bg-sky-500/[0.22] text-sky-200'
                : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span
              className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${
                isApiConnected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => setSubView((v) => (v === 'skills' ? 'chat' : 'skills'))}
            title={`MCP 工具与外部 Skill 接入（已连 ${totalConnectedMcpTools} 个 MCP 工具 · ${activeSkillIds.length} 个 Skill）`}
            className={`relative flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              subView === 'skills'
                ? 'bg-violet-500/[0.22] text-violet-200'
                : totalConnectedMcpTools > 0
                  ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                  : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <Plug className="h-4 w-4" />
            {(activeSkillIds.length + totalConnectedMcpTools) > 0 && (
              <span
                className={`absolute right-0.5 top-0.5 flex h-3 min-w-[12px] items-center justify-center rounded-full px-0.5 text-[8px] font-bold text-zinc-950 ${
                  totalConnectedMcpTools > 0 ? 'bg-emerald-400' : 'bg-violet-400'
                }`}
              >
                {activeSkillIds.length + totalConnectedMcpTools}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setDocked((v) => !v)}
            title={docked ? '切换为右下角悬浮窗' : '停靠为右侧全高边栏'}
            className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              docked
                ? 'bg-white/[0.12] text-white'
                : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
            }`}
          >
            <PanelRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setAgentOpen(false)}
            title="收起创作Agent"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <Minus className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Sub-View: API Config */}
      {subView === 'api' ? (
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-white">外部大模型 API 配置（OpenAI 兼容）</span>
            <button
              type="button"
              onClick={() => setSubView('chat')}
              className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
            >
              返回对话
            </button>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-zinc-300">启用自定义云端推理（实时 SSE 流式思考）</span>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={cfgEnabled}
                  onChange={(e) => setCfgEnabled(e.target.checked)}
                  className="accent-sky-400"
                />
                启用
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LLM_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setCfgEnabled(true);
                    setCfgProvider(p.providerName);
                    setCfgBaseUrl(p.baseUrl);
                    setCfgModel(p.model);
                    setTestResult(null);
                  }}
                  className={`rounded-lg border px-2 py-1 text-[10.5px] transition-colors ${
                    cfgBaseUrl === p.baseUrl && cfgModel === p.model
                      ? 'border-sky-400/55 bg-sky-500/20 text-sky-100'
                      : 'border-white/[0.08] bg-white/[0.04] text-zinc-300 hover:border-sky-400/40 hover:text-white'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="space-y-2 pt-0.5">
              <div>
                <div className="mb-1 text-[10.5px] text-zinc-400">API Base URL</div>
                <input
                  value={cfgBaseUrl}
                  onChange={(e) => setCfgBaseUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-400">
                  <span>API Key（仅存本机后端，不明文下发）</span>
                  {llmConfig?.hasApiKey && (
                    <button
                      type="button"
                      onClick={() => handleSaveSettings(true)}
                      className="text-[10px] text-rose-300/80 hover:text-rose-200 hover:underline"
                    >
                      清除密钥
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={cfgApiKey}
                  onChange={(e) => setCfgApiKey(e.target.value)}
                  placeholder={
                    llmConfig?.hasApiKey
                      ? `已保存 (${llmConfig.apiKeyPreview || '••••••••'})，留空保持不变`
                      : 'sk-...'
                  }
                  className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-400">
                  <span>模型名称 Model</span>
                  <button
                    type="button"
                    disabled={fetchingModels}
                    onClick={handleFetchModels}
                    className="flex items-center gap-1 text-[10px] text-sky-300 hover:text-sky-200 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-2.5 w-2.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                    <span>{fetchingModels ? '拉取中…' : '拉取最新模型'}</span>
                  </button>
                </div>
                <input
                  value={cfgModel}
                  onChange={(e) => setCfgModel(e.target.value)}
                  placeholder="deepseek-flash / deepseek-v4-pro / qwen4-max"
                  className="w-full rounded-lg border border-white/10 bg-black/45 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
                />
                {remoteModels.length > 0 && (
                  <select
                    value={remoteModels.includes(cfgModel) ? cfgModel : ''}
                    onChange={(e) => {
                      if (e.target.value) setCfgModel(e.target.value);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-sky-400/30 bg-[#181a22] px-2 py-1 font-mono text-[11px] text-sky-100 outline-none"
                  >
                    <option value="">— 从接口实时返回的 {remoteModels.length} 个模型中选择 —</option>
                    {remoteModels.map((m) => (
                      <option key={m} value={m} className="bg-[#181a22]">
                        {m}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {testResult && (
              <div
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                  testResult.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
                }`}
              >
                {testResult.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <AlertCircle className="h-3.5 w-3.5 shrink-0" />}
                <span className="break-words">{testResult.msg}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={testing}
                onClick={handleTestLlm}
                className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50"
              >
                {testing ? '测试中…' : '测试连接'}
              </button>
              <button
                type="button"
                onClick={() => handleSaveSettings(false)}
                className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400"
              >
                保存并生效
              </button>
            </div>
          </div>
        </div>
      ) : subView === 'skills' ? (
        /* Sub-View: MCP Servers + External Skills & Local Engine Capabilities */
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-white">MCP 工具接入 & 外部 Skill 规则库</span>
            <button
              type="button"
              onClick={() => setSubView('chat')}
              className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.12] hover:text-white"
            >
              返回对话
            </button>
          </div>

          {/* Real MCP Client & Built-in MCP Server Section */}
          <div className="rounded-2xl border border-emerald-400/25 bg-black/35 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-medium text-white">
                <Server className="h-3.5 w-3.5 text-emerald-400" />
                <span>MCP 服务器 (Model Context Protocol)</span>
                {totalConnectedMcpTools > 0 && (
                  <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    {totalConnectedMcpTools} 工具在线
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => refreshMcpServers()}
                  disabled={mcpLoading}
                  title="刷新 MCP 服务器状态"
                  className="rounded-md bg-white/[0.05] p-1 text-zinc-400 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${mcpLoading ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setMcpFormOpen((v) => !v)}
                  className="flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-1 text-[10.5px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                >
                  <Plus className="h-3 w-3" /> {mcpFormOpen ? '收起' : '添加 MCP'}
                </button>
              </div>
            </div>

            <div className="text-[10.5px] leading-relaxed text-zinc-400">
              接入标准 HTTP/SSE 或本地 Stdio MCP 服务后，创作Agent 对话时将自动调用其工具（如检索文档、读写文件、查询系统、执行外部 API）。
            </div>

            {/* Collapsible Add MCP Server Form */}
            {mcpFormOpen && (
              <div className="rounded-xl border border-white/10 bg-[#14161b] p-3 space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMcpName('本机 弃淤画布 MCP');
                      setMcpTransport('http');
                      setMcpUrl(qiyuMcpEndpointUrl);
                      setMcpAuthToken('');
                    }}
                    className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/25"
                  >
                    ⚡ 一键填：本机 Qiyu 自检 MCP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMcpName('本地文件系统 MCP');
                      setMcpTransport('stdio');
                      setMcpCommand('npx');
                      setMcpArgs('-y @modelcontextprotocol/server-filesystem .');
                    }}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.1]"
                  >
                    📁 模板：Filesystem (Stdio)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMcpName('自定义 HTTP MCP');
                      setMcpTransport('http');
                      setMcpUrl('http://127.0.0.1:8000/mcp');
                      setMcpAuthToken('');
                    }}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/[0.1]"
                  >
                    🌐 模板：远程 HTTP/SSE
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <div className="mb-1 text-[10px] text-zinc-400">服务名称</div>
                    <input
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="例如：本机 Qiyu MCP / Notion / Fetch"
                      className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-emerald-400/50 select-text"
                    />
                  </div>
                  <div>
                    <div className="mb-1 text-[10px] text-zinc-400">传输协议</div>
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as 'http' | 'stdio')}
                      className="w-full rounded-lg border border-white/10 bg-black/60 px-2 py-1.5 text-[11px] text-white outline-none"
                    >
                      <option value="http" className="bg-[#16181e]">HTTP / SSE</option>
                      <option value="stdio" className="bg-[#16181e]">Stdio 本地进程</option>
                    </select>
                  </div>
                </div>

                {mcpTransport === 'http' ? (
                  <div className="space-y-2">
                    <div>
                      <div className="mb-1 text-[10px] text-zinc-400">MCP Endpoint URL</div>
                      <input
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        placeholder="http://127.0.0.1:3090/api/mcp/endpoint"
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-emerald-400/50 select-text"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-[10px] text-zinc-400">Authorization Token（可选）</div>
                      <input
                        type="password"
                        value={mcpAuthToken}
                        onChange={(e) => setMcpAuthToken(e.target.value)}
                        placeholder="留空或填写 Bearer Token"
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-emerald-400/50 select-text"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div>
                      <div className="mb-1 text-[10px] text-zinc-400">启动命令 Command</div>
                      <input
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder="npx / node / python / uvx"
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-emerald-400/50 select-text"
                      />
                    </div>
                    <div>
                      <div className="mb-1 text-[10px] text-zinc-400">命令行参数 Args（空格分隔）</div>
                      <input
                        value={mcpArgs}
                        onChange={(e) => setMcpArgs(e.target.value)}
                        placeholder="-y @modelcontextprotocol/server-filesystem ."
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-emerald-400/50 select-text"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setMcpFormOpen(false)}
                    className="rounded-lg bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.12]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={mcpSaving}
                    onClick={handleSaveMcpServer}
                    className="flex items-center gap-1 rounded-lg bg-emerald-400 px-3 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50"
                  >
                    {mcpSaving && <Loader2 className="h-3 w-3 animate-spin" />}
                    保存并连接
                  </button>
                </div>
              </div>
            )}

            {/* Configured MCP Servers List */}
            {mcpServers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-3 py-3 text-center text-[11px] text-zinc-500">
                暂未接入外部 MCP 服务，点击右上角「添加 MCP」接入 HTTP 或 Stdio MCP 工具
              </div>
            ) : (
              <div className="space-y-1.5">
                {mcpServers.map((srv) => {
                  const isBusy = mcpBusyId === srv.id;
                  const isExpanded = mcpExpandedId === srv.id;
                  return (
                    <div
                      key={srv.id}
                      className={`rounded-xl border p-2.5 transition-colors ${
                        srv.connected
                          ? 'border-emerald-400/35 bg-emerald-500/[0.07]'
                          : 'border-white/[0.08] bg-white/[0.025]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={srv.enabled}
                            disabled={isBusy}
                            onChange={() => handleToggleMcpEnabled(srv)}
                            className="accent-emerald-400 shrink-0"
                            title="启用 / 停用该 MCP"
                          />
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              srv.connected ? 'bg-emerald-400' : srv.error ? 'bg-rose-400' : 'bg-zinc-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-[11.5px] font-medium text-zinc-100">{srv.name}</span>
                              <span className="shrink-0 rounded bg-white/10 px-1 py-0.2 text-[9px] uppercase text-zinc-400">
                                {srv.transport}
                              </span>
                            </div>
                            <div className="truncate font-mono text-[10px] text-zinc-500">
                              {srv.transport === 'http'
                                ? srv.url
                                : `${srv.command || ''} ${(srv.args || []).join(' ')}`.trim()}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleMcpConnect(srv)}
                            className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition-colors disabled:opacity-45 ${
                              srv.connected
                                ? 'bg-white/[0.08] text-zinc-200 hover:bg-rose-500/20 hover:text-rose-200'
                                : 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
                            }`}
                          >
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : srv.connected ? '断开' : '连接'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeleteMcpServer(srv)}
                            title="删除该 MCP 服务"
                            className="rounded-lg p-1 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {srv.error && !srv.connected && (
                        <div className="mt-1.5 rounded-lg bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200 break-words">
                          错误：{srv.error}
                        </div>
                      )}

                      {srv.connected && srv.tools.length > 0 && (
                        <div className="mt-2 border-t border-white/[0.06] pt-1.5">
                          <button
                            type="button"
                            onClick={() => setMcpExpandedId(isExpanded ? null : srv.id)}
                            className="flex w-full items-center justify-between text-[10.5px] text-emerald-200/90 hover:text-emerald-100"
                          >
                            <span>已发现 {srv.tools.length} 个可调用工具</span>
                            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                          {isExpanded && (
                            <div className="mt-1.5 space-y-1">
                              {srv.tools.map((tool) => {
                                const tKey = `${srv.id}:${tool.name}`;
                                const tBusy = mcpTestBusyKey === tKey;
                                return (
                                  <div
                                    key={tool.name}
                                    className="rounded-lg border border-white/[0.06] bg-black/35 px-2 py-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="truncate font-mono text-[10.5px] font-medium text-sky-200">
                                        {tool.name}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={tBusy}
                                        onClick={() => handleTestMcpTool(srv.id, tool.name)}
                                        className="flex shrink-0 items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] text-zinc-200 hover:bg-sky-500/25 hover:text-sky-100"
                                      >
                                        {tBusy ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Play className="h-2.5 w-2.5" />}
                                        试调
                                      </button>
                                    </div>
                                    {tool.description && (
                                      <div className="mt-0.5 text-[10px] text-zinc-400">{tool.description}</div>
                                    )}
                                    {mcpTestOutput?.key === tKey && (
                                      <pre
                                        className={`mt-1.5 max-h-[110px] overflow-auto rounded bg-black/60 p-1.5 font-mono text-[9.5px] whitespace-pre-wrap select-text ${
                                          mcpTestOutput.ok ? 'text-emerald-200' : 'text-rose-300'
                                        }`}
                                      >
                                        {mcpTestOutput.text}
                                      </pre>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Built-in 弃淤画布 MCP Server Endpoint for External Clients */}
            <div className="rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-[10.5px] font-medium text-sky-200">
                  <Terminal className="h-3 w-3 text-sky-400" />
                  本机内置 Qiyu MCP Server（供 Cursor / Claude / Antigravity 接入）
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(qiyuMcpEndpointUrl).catch(() => {});
                    pushToast('已复制 Qiyu MCP Endpoint 地址', 'success');
                  }}
                  className="flex shrink-0 items-center gap-1 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/35"
                >
                  <Copy className="h-2.5 w-2.5" /> 复制
                </button>
              </div>
              <div className="truncate rounded-md bg-black/45 px-2 py-1 font-mono text-[10px] text-zinc-300 select-text">
                {qiyuMcpEndpointUrl}
              </div>
              <div className="text-[10px] text-zinc-400">
                在「设置 → MCP 与 CLI」管理本机访问权限、复制接入配置或测试连接。
              </div>
            </div>
          </div>

          {/* Local ComfyUI Superpower Status */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-200">本地 ComfyUI 与工作流引擎</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] ${comfy.connected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`}>
                {comfy.connected ? `已连接 · ${comfy.mode === 'cloud' ? '云端算力' : '本地 GPU'}` : '未连接'}
              </span>
            </div>
            <div className="text-zinc-400 leading-relaxed">
              Agent 已自动感知：本地 {comfy.availableModels?.unets?.length || 0} 个主模型 · {customWorkflows.length} 个已导入自定义工作流 ·{' '}
              {comfy.availableModels?.supportsImageH3 ? '支持 H3 多图一致生图' : '标准生图'} ·{' '}
              {comfy.availableModels?.supportsSeedVR2 ? '支持 SeedVR2 超分' : '标准分辨率'}
            </div>
          </div>

          {/* Hot-Reload External Skills */}
          <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-medium text-white">
                <ScrollText className="h-3.5 w-3.5 text-emerald-400" />
                <span>外部 Skill 规则库 ({promptSkills.length})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => refreshPromptSkills()}
                  className="rounded-md bg-white/[0.05] p-1 text-zinc-400 hover:text-white"
                  title="刷新 skills/ 目录"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => skillUploadRef.current?.click()}
                  className="flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/30"
                >
                  <Upload className="h-3 w-3" /> 上传 Skill
                </button>
              </div>
            </div>
            <div className="text-[10px] text-zinc-500">
              目录：<span className="font-mono text-zinc-400">{skillsDir || 'skills/'}</span>（勾选即全局生效，也可在对话框里用 <span className="text-sky-300">@</span> 单次引用）
            </div>
            <div className="space-y-1.5 max-h-[260px] overflow-y-auto">
              {promptSkills.map((sk) => {
                const checked = activeSkillIds.includes(sk.id);
                return (
                  <label
                    key={sk.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2 transition-colors ${
                      checked
                        ? 'border-emerald-400/40 bg-emerald-500/10'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleAgentSkill(sk.id)}
                      className="mt-0.5 accent-emerald-400"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11.5px] font-medium text-zinc-100">{sk.name}</div>
                      <div className="line-clamp-1 text-[10px] text-zinc-400">{sk.description}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Main Chat View */
        <>
          {busy && activeTaskSessionId && activeTaskSessionId !== activeSession.id && (
            <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded-xl border border-violet-400/35 bg-violet-500/15 px-3 py-1.5 text-[11px] text-violet-100">
              <span className="flex items-center gap-1.5 truncate">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-violet-300" />
                <span className="truncate">{streamStatus || '后台会话正在推演中…'}</span>
              </span>
              <button
                type="button"
                onClick={() => setActiveSessionId(activeTaskSessionId)}
                className="shrink-0 rounded-md bg-violet-500/30 px-2 py-0.5 text-[10.5px] font-medium text-white hover:bg-violet-500/45"
              >
                切回查看
              </button>
            </div>
          )}
          <div className="flex-1 overflow-y-auto px-4 py-3 text-[12.5px]">
            {messages.length === 0 ? (
              /* Clean Centered Empty State matching Reference Design — Every Entry 100% Real! */
              <div className="flex h-full flex-col justify-center py-4">
                <div className="mb-7 flex flex-col items-center text-center">
                  <div className="agent-orb mb-4 h-14 w-14 shadow-[0_0_40px_rgba(56,189,248,0.38)]" />
                  <h3 className="text-[16px] font-semibold tracking-tight text-white">
                    让 创作Agent 辅助你的无限创意
                  </h3>
                  <p className="mt-1.5 text-[11px] text-zinc-500">
                    {isApiConnected
                      ? `已连 ${llmConfig?.model || cfgModel} · ${canvasAware ? `感知画布 ${nodes.length} 节点` : '自由对话'}${totalConnectedMcpTools > 0 ? ` · ${totalConnectedMcpTools} 个 MCP 工具` : ''}`
                      : `本地画布引擎就绪（${nodes.length} 节点）${totalConnectedMcpTools > 0 ? ` · ${totalConnectedMcpTools} 个 MCP 工具` : ''} · 点右上角接入满血 API`}
                  </p>
                </div>

                <div className="space-y-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSenseCanvasEntry}
                    className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
                  >
                    <span className="flex items-center gap-3">
                      <Network className="h-4 w-4 text-zinc-400 group-hover:text-sky-300" />
                      <span>感知画布开始创作</span>
                      {nodes.length > 0 && (
                        <span className="rounded-full bg-white/[0.06] px-1.5 py-0.2 text-[10px] text-zinc-400">
                          {nodes.length} 节点
                        </span>
                      )}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                  </button>

                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowPresetPicker((v) => !v)}
                      className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
                    >
                      <span className="flex items-center gap-3">
                        <ScrollText className="h-4 w-4 text-zinc-400 group-hover:text-violet-300" />
                        <span>从爆款预设开始剧本原创</span>
                      </span>
                      <ArrowRight
                        className={`h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:text-zinc-300 ${
                          showPresetPicker ? 'rotate-90 text-violet-300' : 'group-hover:translate-x-0.5'
                        }`}
                      />
                    </button>
                    {showPresetPicker && (
                      <div className="mt-1 mb-1.5 grid grid-cols-2 gap-1.5 px-2">
                        {VIRAL_ORIGINAL_PRESETS.map((p) => (
                          <button
                            key={p.skillId}
                            type="button"
                            onClick={() => {
                              updateCurrentSession((s) => ({ ...s, mode: 'original' }));
                              setAttachedSkillIds((prev) => (prev.includes(p.skillId) ? prev : [...prev, p.skillId]));
                              setInput(p.prompt);
                              setShowPresetPicker(false);
                              window.requestAnimationFrame(() => textareaRef.current?.focus());
                            }}
                            className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-2 text-left transition-colors hover:border-violet-400/45 hover:bg-violet-500/[0.12]"
                          >
                            <div className="text-[11.5px] font-medium text-zinc-100">{p.label}</div>
                            <div className="mt-0.5 text-[10px] text-zinc-500">{p.desc}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busy || uploadingAttach}
                    onClick={() => storyUploadRef.current?.click()}
                    className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
                  >
                    <span className="flex items-center gap-3">
                      <Edit3 className="h-4 w-4 text-zinc-400 group-hover:text-emerald-300" />
                      <span>上传故事来改编</span>
                      <span className="text-[10px] text-zinc-500">.docx / .pdf / .xlsx / .txt</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleBatchOptimizeEntry}
                    className="group flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
                  >
                    <span className="flex items-center gap-3">
                      <Clapperboard className="h-4 w-4 text-zinc-400 group-hover:text-amber-300" />
                      <span>批量优化提示词</span>
                      {nodes.filter((n) => n.kind === 'video' || n.kind === 'image').length > 0 && (
                        <span className="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] text-amber-200">
                          {nodes.filter((n) => n.kind === 'video' || n.kind === 'image').length} 镜头
                        </span>
                      )}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
                  </button>
                </div>
              </div>
            ) : (
              /* Conversation Feed */
              <div className="space-y-3">
                {messages.map((m) => {
                  const isThinkingOpen = !collapsedThinking[m.id];
                  return (
                    <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                      {m.role === 'assistant' && m.thinking && (
                        <div className="mb-1.5 w-[95%] overflow-hidden rounded-xl border border-violet-400/20 bg-violet-500/[0.07]">
                          <button
                            type="button"
                            onClick={() =>
                              setCollapsedThinking((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                            }
                            className="flex w-full items-center justify-between px-2.5 py-1.5 text-[11px] text-violet-200/90 hover:bg-violet-500/10"
                          >
                            <span className="flex items-center gap-1.5 font-medium">
                              <Brain className="h-3.5 w-3.5 text-violet-300" />
                              <span>导演思考过程</span>
                            </span>
                            {isThinkingOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 text-violet-300/80" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 text-violet-300/80" />
                            )}
                          </button>
                          {isThinkingOpen && (
                            <div className="max-h-[160px] overflow-y-auto border-t border-violet-400/15 px-3 py-2 text-[11px] leading-relaxed text-violet-100/80 whitespace-pre-wrap select-text">
                              {m.thinking}
                            </div>
                          )}
                        </div>
                      )}

                      <div
                        className={`max-w-[95%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 leading-relaxed select-text ${
                          m.role === 'user'
                            ? 'border border-sky-400/25 bg-sky-500/[0.18] text-sky-50'
                            : 'border border-white/[0.07] bg-white/[0.045] text-zinc-200'
                        }`}
                      >
                        {m.text}
                        {m.role === 'assistant' && m.provider && m.provider !== 'system' && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-1.5 text-[10px]">
                            <span
                              className={`rounded px-1.5 py-0.5 ${
                                m.usedFallback
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-emerald-500/[0.12] text-emerald-300'
                              }`}
                            >
                              {m.provider}
                            </span>
                            {m.usedFallback && (
                              <button
                                type="button"
                                onClick={() => setSubView('api')}
                                className="text-sky-300 underline decoration-sky-400/40 hover:text-sky-200"
                              >
                                配置大模型 API 解锁实时深度推理 →
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Real Executable Canvas Action Cards */}
                      {m.actions && m.actions.length > 0 && (
                        <div className="mt-2 flex w-[95%] flex-col gap-1.5">
                          {m.actions.map((act, idx) => {
                            const isApplied = Boolean(m.appliedKeys?.[idx]);
                            const batchList =
                              act.type === 'batch_update_nodes' && Array.isArray(act.payload.updates)
                                ? (act.payload.updates as Array<{ nodeId: string; title?: string; reason?: string }>)
                                : [];
                            return (
                              <div
                                key={idx}
                                className="overflow-hidden rounded-xl border border-white/[0.09] bg-black/30"
                              >
                                {batchList.length > 0 && (
                                  <div className="max-h-[110px] divide-y divide-white/[0.05] overflow-y-auto px-3 py-1.5 text-[10.5px]">
                                    {batchList.map((u, ui) => (
                                      <div key={ui} className="flex items-center justify-between gap-2 py-1">
                                        <span className="truncate font-medium text-zinc-200">
                                          {u.title || u.nodeId}
                                        </span>
                                        {u.reason && (
                                          <span className="truncate text-[10px] text-zinc-400">{u.reason}</span>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <div className="flex items-center gap-1.5 p-1.5">
                                  <button
                                    type="button"
                                    onClick={() => executeAction(m.id, idx, act)}
                                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium transition-all ${
                                      isApplied
                                        ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                                        : act.type === 'batch_update_nodes' || act.type === 'update_node'
                                          ? 'border-emerald-400/40 bg-gradient-to-r from-emerald-500/20 to-teal-500/20 text-emerald-100 hover:from-emerald-500/30 hover:to-teal-500/30'
                                          : 'border-sky-400/40 bg-gradient-to-r from-sky-500/[0.22] to-blue-500/[0.22] text-sky-100 hover:from-sky-500/[0.32] hover:to-blue-500/[0.32]'
                                    }`}
                                  >
                                    {isApplied ? (
                                      <Check className="h-3.5 w-3.5" />
                                    ) : act.type === 'batch_update_nodes' ? (
                                      <Layers className="h-3.5 w-3.5" />
                                    ) : act.type === 'update_node' ? (
                                      <Edit3 className="h-3.5 w-3.5" />
                                    ) : act.type === 'connect_nodes' ? (
                                      <Link2 className="h-3.5 w-3.5" />
                                    ) : (
                                      <Wand2 className="h-3.5 w-3.5" />
                                    )}
                                    <span>{isApplied ? `已执行 · ${act.label}` : act.label}</span>
                                  </button>
                                  {isApplied && (
                                    <button
                                      type="button"
                                      onClick={() => undo()}
                                      title="撤销本次画布修改 (Ctrl+Z)"
                                      className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/[0.12] px-2 py-1.5 text-[11px] text-amber-200 hover:bg-amber-500/[0.22]"
                                    >
                                      <Undo2 className="h-3 w-3" />
                                      撤销
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Live SSE Streaming Thinking Box */}
                {busy && (!activeTaskSessionId || activeTaskSessionId === activeSession.id) && (
                  <div className="w-[95%] overflow-hidden rounded-2xl border border-violet-400/30 bg-violet-500/[0.08] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-violet-200">
                      <span className="flex items-center gap-1.5 font-medium min-w-0">
                        <Brain className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-300" />
                        <span className="truncate">{streamStatus || '创作Agent 正在深度思考…'}</span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {streamChars > 0 && (
                          <span className="font-mono text-[10px] text-violet-300/80">
                            {streamChars} 字
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={handleStopStream}
                          className="flex items-center gap-1 rounded-full border border-rose-400/50 bg-rose-500/85 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500 transition-colors"
                          title="立刻停止本次生成"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          <span>停止</span>
                        </button>
                      </div>
                    </div>
                    {streamThinking && (
                      <div className="max-h-[165px] overflow-y-auto rounded-lg border border-violet-400/15 bg-black/30 p-2 text-[10.5px] leading-relaxed text-violet-100/85 whitespace-pre-wrap select-text">
                        {streamThinking}
                        <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-violet-300 align-middle" />
                      </div>
                    )}
                  </div>
                )}
                <div ref={msgEndRef} />
              </div>
            )}
          </div>

          {/* Bottom Composer Area (3 Mode Pills + Context Chips + @ Mention Popover + Multi-line Box) */}
          <div className="relative px-3.5 pb-3 pt-1.5 space-y-2">
            {/* Floating @ Mention Popover */}
            {mentionOpen && (
              <div className="absolute left-3.5 right-3.5 bottom-[158px] z-50 overflow-hidden rounded-2xl border border-white/[0.12] bg-[#18181d]/[0.92] shadow-[0_20px_60px_rgba(0,0,0,0.85)] backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-white/[0.07] px-3 py-1.5 text-[10.5px] text-zinc-400">
                  <span>
                    @ 引用画布节点 / 本地工作流 / 资产 / Skill
                    {mentionQuery ? `（筛选：“${mentionQuery}”）` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setMentionOpen(false)}
                    className="rounded p-0.5 text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <div className="max-h-[220px] overflow-y-auto p-1.5">
                  {mentionCandidates.length === 0 ? (
                    <div className="py-5 text-center text-[11px] text-zinc-500">
                      未匹配到节点、工作流或素材
                    </div>
                  ) : (
                    mentionCandidates.map((c, idx) => (
                      <button
                        key={c.key}
                        type="button"
                        onMouseEnter={() => setMentionCursor(idx)}
                        onClick={() => selectMentionCandidate(c)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[11.5px] transition-colors ${
                          idx === mentionCursor ? 'bg-sky-500/20 text-white' : 'text-zinc-300 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-black/40">
                          {c.thumbUrl && c.mediaKind === 'image' ? (
                            <img src={c.thumbUrl} alt="" className="h-full w-full object-cover" />
                          ) : c.thumbUrl && c.mediaKind === 'video' ? (
                            <video src={c.thumbUrl} muted className="h-full w-full object-cover" />
                          ) : c.category === 'workflow' ? (
                            <Workflow className="h-3.5 w-3.5 text-amber-300" />
                          ) : c.category === 'skill' ? (
                            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
                          ) : c.mediaKind === 'audio' ? (
                            <AudioLines className="h-3.5 w-3.5 text-emerald-300" />
                          ) : c.mediaKind === 'video' ? (
                            <Film className="h-3.5 w-3.5 text-sky-300" />
                          ) : (
                            <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{c.label}</div>
                          <div className="truncate text-[10px] text-zinc-500">{c.sub}</div>
                        </div>
                        <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[9.5px] text-zinc-400">
                          {c.category === 'node'
                            ? '节点'
                            : c.category === 'workflow'
                              ? '工作流'
                              : c.category === 'asset'
                                ? '素材'
                                : 'Skill'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* 3 Creative Mode Pills above Composer (Matches Reference Layout!) */}
            <div className="flex items-center gap-1.5">
              {(
                [
                  { id: 'original', label: '剧本原创', icon: ScrollText },
                  { id: 'adapt', label: '剧本改编', icon: Edit3 },
                  { id: 'direct', label: '导演执导', icon: Clapperboard },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = activeMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCreativeMode(m.id)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      active
                        ? 'border-sky-400/50 bg-sky-500/[0.18] text-sky-100'
                        : 'border-white/[0.08] bg-white/[0.03] text-zinc-300 hover:border-white/[0.18] hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Attached Context Chips (Nodes / Custom Workflows / Assets / Skills / Uploaded Docs) */}
            {hasContextChips && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5">
                {attachedNodes.map((n) => (
                  <span
                    key={n.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-1.5 py-0.5 text-[10.5px] text-sky-100"
                  >
                    <span>@{n.title}</span>
                    <button
                      type="button"
                      onClick={() => toggleAttachedNodeForAgent(n.id)}
                      className="text-sky-300/70 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {attachedWorkflows.map((wf: CustomWorkflowItem) => (
                  <span
                    key={wf.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] text-amber-100"
                  >
                    <Workflow className="h-2.5 w-2.5" />
                    <span>{wf.label}</span>
                    <button
                      type="button"
                      onClick={() => setAttachedWorkflowIds((prev) => prev.filter((id) => id !== wf.id))}
                      className="text-amber-300/70 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {attachedMentionSkills.map((sk) => (
                  <span
                    key={sk.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-violet-400/35 bg-violet-500/15 px-1.5 py-0.5 text-[10.5px] text-violet-100"
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    <span className="max-w-[110px] truncate">{sk.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachedSkillIds((prev) => prev.filter((id) => id !== sk.id))}
                      className="text-violet-300/70 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {agentAttachedAssets.map((a) => (
                  <span
                    key={a.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-400/30 bg-black/45 py-0.5 pl-1 pr-1.5 text-[10.5px] text-sky-100"
                  >
                    {a.type === 'image' ? (
                      <img src={a.url} alt="" className="h-3.5 w-3.5 rounded object-cover" />
                    ) : a.type === 'video' ? (
                      <video src={a.url} muted className="h-3.5 w-3.5 rounded object-cover" />
                    ) : (
                      <span className="text-[9px]">♪</span>
                    )}
                    <span className="max-w-[95px] truncate">{a.name}</span>
                    <button
                      type="button"
                      onClick={() => removeAttachedAsset(a.id)}
                      className="text-zinc-400 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {attachedDocs.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] text-emerald-100"
                  >
                    <FileText className="h-2.5 w-2.5" />
                    <span className="max-w-[120px] truncate">{d.filename}</span>
                    <button
                      type="button"
                      onClick={() => setAttachedDocs((prev) => prev.filter((x) => x.id !== d.id))}
                      className="text-emerald-300/70 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Rounded Multi-Line Composer Card (Matches Reference Bottom Composer!) */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#19191d]/90 p-2.5 transition-colors focus-within:border-white/[0.22]">
              <textarea
                ref={textareaRef}
                rows={3}
                value={input}
                onChange={(e) => handleInputChange(e.target.value, e.target.selectionStart)}
                onKeyDown={(e) => {
                  if (mentionOpen && mentionCandidates.length > 0) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionCursor((c) => (c + 1) % mentionCandidates.length);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionCursor((c) => (c - 1 + mentionCandidates.length) % mentionCandidates.length);
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      selectMentionCandidate(mentionCandidates[mentionCursor]);
                      return;
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setMentionOpen(false);
                      return;
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="开始你的创作，或者 @ 引用工作流/节点/资源"
                className="w-full resize-none bg-transparent px-1 text-[12.5px] leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none select-text"
              />

              {/* Bottom Tool Row: + | ⬡ | ImageCapture | ✋ PickMode     [↑ / ■] */}
              <div className="mt-1.5 flex items-center justify-between">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={uploadingAttach}
                    onClick={() => universalUploadRef.current?.click()}
                    title="上传参考图片、音频或剧本文档 (.docx / .pdf / .xlsx / .txt)"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
                  >
                    {uploadingAttach ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMentionStartIdx(null);
                      setMentionQuery('');
                      setMentionOpen((v) => !v);
                    }}
                    title="引用画布节点 / 本地自定义工作流 / 资产 / Skill (也可直接输入 @)"
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                      mentionOpen
                        ? 'bg-sky-500/[0.22] text-sky-200'
                        : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <Box className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCaptureSelectedNodes}
                    title={
                      selectedNodeIds.length > 0
                        ? `一键抓取当前选中的 ${selectedNodeIds.length} 个画布节点到上下文`
                        : '一键抓取画布上的图片/视频/脚本节点到上下文'
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.08] hover:text-white"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !agentPickMode;
                      setAgentPickMode(next);
                      if (next) {
                        pushToast('已开启画布拾取模式：直接点击画布上的任意节点即可加入对话', 'info');
                      }
                    }}
                    title={agentPickMode ? '退出画布点选拾取模式' : '画布点选拾取模式：点一下画布任意节点直接加入上下文'}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                      agentPickMode
                        ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                        : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <Hand className="h-4 w-4" />
                  </button>
                </div>

                {busy ? (
                  <button
                    type="button"
                    onClick={handleStopStream}
                    title="停止本次 Agent 生成"
                    className="flex h-8 items-center gap-1.5 rounded-full bg-rose-500 px-3 text-[11.5px] font-medium text-white shadow-[0_0_16px_rgba(244,63,94,0.4)] hover:bg-rose-400 transition-colors"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>停止</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!input.trim()}
                    onClick={() => send()}
                    title="发送 (Enter 发送，Shift+Enter 换行)"
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-zinc-950 transition-colors hover:bg-white disabled:bg-white/[0.12] disabled:text-zinc-500"
                  >
                    <ArrowUp className="h-4 w-4 stroke-[2.2]" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
