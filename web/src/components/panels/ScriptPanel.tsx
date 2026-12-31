import { AdvancedOptions, AdvancedToggle, useAdvancedOptions } from '../AdvancedOptions';
import { allowH3, planStoryRefs, storyboardInput, shotInputMode, hardCutPrompt, displayLens } from '../../data/storyRefs';
import { guideToStoryboard } from '../StoryGuide';
import {modelDefault,modelItems} from '../../data/modelDefaults';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Sparkles,
  Wand2,
  Plus,
  Trash2,
  Loader2,
  Film,
  Users,
  FileUp,
  FileSpreadsheet,
  FileText,
  PenLine,
  UsersRound,
  Download,
  Brain,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Bot,
  Plug,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  AlertCircle,
  Undo2,
  Check,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Square,
  Upload,
  AlignLeft,
  Table2,
  Palette,
  MapPin,
} from 'lucide-react';
import type {
  CanvasNode,
  ScriptBible,
  ScriptBibleCharacter,
  ScriptBibleLocation,
  ScriptShot,
  StoryboardAgentHistoryItem,
  StoryboardAuditReport,
  VideoGenMode,
} from '../../types/canvas';
import { videoLimit } from '../../data/videoDuration';
import { useStudioStore } from '../../store/studioStore';
import { api } from '../../services/api';
import { ShotComposer } from './ShotComposer';
import './storyEntries.css';
import {StoryTools,examples,type OpenTools,type ToolPage} from './StoryTools';
import {localScope,readLocal,writeLocal,revisions,useFormDraft} from './storyLocal';
import {resolveRender,type Board,type Plan} from '../../data/storyTools';
import type { Draft } from '../../data/shotDraft';
import { NewBadge } from '../NewBadge';

interface Props {
  node: CanvasNode;
  onClose: () => void;
}

import {StoryPreview} from './StoryPreview';
import {patchShot,shotPrompt,splitForModel} from '../../data/storyboard';
type ScriptViewTab = 'script' | 'cast' | 'table' | 'preview';
const entryPoints = [
  {id:'script', label:'剧本生成', detail:'从创意或完整剧本拆解分镜', icon:FileText},
  {id:'cast', label:'角色生成', detail:'选择人物和场景，生成分镜草稿', icon:UsersRound},
  {id:'manual', label:'手写分镜', detail:'逐行编写，或粘贴分镜 JSON', icon:PenLine},
] as const;
type StoryEntry = (typeof entryPoints)[number]['id'];

const SCRIPT_LLM_PRESETS = [
  { label: 'DeepSeek V4.1 Flash', providerName: 'DeepSeek V4.1', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
  { label: 'DeepSeek V4 Pro', providerName: 'DeepSeek V4 Pro', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' },
  { label: '硅基流动 V4.1', providerName: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4.1-Flash' },
  { label: '通义千问 Qwen4', providerName: 'Qwen DashScope', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen4-max' },
  { label: '豆包 Seed 2.1', providerName: 'Volcengine Ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-pro-260915' },
  { label: 'MiniMax M4', providerName: 'MiniMax', baseUrl: 'https://api.minimax.chat/v1', model: 'MiniMax-M4' },
  { label: 'OpenAI / 中转', providerName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6' },
];

const AGENT_WELCOME_MSG: StoryboardAgentHistoryItem = {
  id: 'sb-welcome',
  role: 'assistant',
  text: '我是你的「分镜Agent」。\n• 点上方「连接 API」接入 DeepSeek V4.1 / Qwen4 / 豆包 / OpenAI 等模型，思考过程实时流式输出。\n• 你可以让我从零拆解剧本、补全角色与画风设定、精修任意单镜，或一键修复出片体检发现的问题。',
};

function createEmptyBible(fallbackCharName = '主角'): ScriptBible {
  return {
    visualStyle: '35mm 变形宽银幕电影实拍质感，自然浅景深与细腻胶片颗粒',
    colorPalette: '电影青橙冷暖反差，高质感阴影层次',
    audioTone: '32kHz 立体声真实空间底噪、清晰材质拟音与克制电影配乐',
    characters: [
      {
        slot: 1,
        name: fallbackCharName,
        appearanceLock: '固定年龄、发型发色与唯一标志性服装配饰',
        anchorPrompt: `${fallbackCharName}，电影级角色定妆剧照，35mm 镜头清晰五官与服饰纹理，自然方向性主光与柔和轮廓光`,
        voiceHint: '沉稳自然',
      },
    ],
    locations: [
      {
        name: '核心主场景',
        lighting: '自然方向性主光叠加环境暖点光源',
        atmosphere: '空气纵深层次与真实材质反光',
      },
    ],
  };
}

function renumberShots(list: ScriptShot[]): ScriptShot[] {
  return list.map((s, idx) => ({
    ...s,
    shotNumber: idx + 1,
  }));
}

/**
 * UI-Decoupled Storyboard Workstation (`脚本 NEW` & `脚本（旧版） Beta`)
 * Clean 3-tab architecture matching the 3 entries on the Script node card:
 *   1) 剧本拆镜 (script) — story + skill + roomy storyboard table
 *   2) 角色与画风 (cast) — dedicated uncluttered space for character/style/location locks
 *   3) 分镜表 (table) — distraction-free full-height manual/fine-tune editor
 * Floating bottom-right `[🔵 分镜Agent]` capsule opens an overlay drawer only on demand.
 */
export const ScriptPanel: React.FC<Props> = props=>{
  const project=useStudioStore(s=>s.projectId),canvas=useStudioStore(s=>s.activeCanvasId);
  return <ScriptEditor key={localScope(project,canvas,props.node.id)} {...props}/>;
};
const ScriptEditor: React.FC<Props> = ({ node, onClose }) => {
  const updateNode = useStudioStore((s) => s.updateNode);
  const linkedNodes = useStudioStore((s) => s.nodes);
  const channels = useStudioStore((s) => s.mediaApiConfig);
  const project=useStudioStore(s=>s.projectId),canvas=useStudioStore(s=>s.activeCanvasId);
  const jobs=useStudioStore(s=>s.queueJobs);
  const scope=localScope(project,canvas,node.id);
  const scriptParams = useAdvancedOptions('story-generation');
  const [simple,simplify]=useState(()=>readLocal('qiyu.story.simple.v1',true));
  const [picked,pick]=useState<string[]>([]);
  const [previewSelection,selectPreview]=useState<string[]>([]);
  const [tools,showTools]=useState<{page:ToolPage;ids?:string[];initial:typeof node.scriptData}|null>(null);
  const [jumpKey,remount]=useState(0);
  const shotLimits = new Map<string, number>();
  for (const n of linkedNodes) {
    if (n.kind !== 'video' || n.shotLink?.script !== node.id) continue;
    const id = n.shotLink.shot;
    shotLimits.set(id, Math.min(shotLimits.get(id) ?? 60, videoLimit(n.modelPreset, channels, n.resolutionTier)));
  }
  const characters = useStudioStore((s) => s.characters);
  const promptSkills = useStudioStore((s) => s.promptSkills);
  const refreshPromptSkills = useStudioStore((s) => s.refreshPromptSkills);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const saveLlmConfig = useStudioStore((s) => s.saveLlmConfig);
  const spawnStoryboardPipeline = useStudioStore((s) => s.spawnStoryboardPipeline);
  const pushToast = useStudioStore((s) => s.pushToast);

  const isLegacy = node.kind === 'script_legacy';
  const scriptData = node.scriptData || { story: '', targetDurationSec: 60, shotCount: 6, shots: [] };

  const [mode,setMode]=useState(scriptData.inputMode||'script');
  const workflows=useStudioStore(s=>s.customWorkflows);
  const available=modelItems('video',workflows,channels);
  const preferred=modelDefault('video',available).model;
  const [follow,setFollow]=useState(!!scriptData.followVideoDefault);
  const [selectedPreset,setPreset]=useState(scriptData.videoPreset||'');
  const preset=follow?preferred.id:selectedPreset;
  const h3Context=!!scriptData.h3Context;
  const h3MultiShot=!!scriptData.h3MultiShot;
  const [aspect,setAspect]=useState(scriptData.frameAspect||'16:9');
  const [tier,setTier]=useState(scriptData.tier||'480P');
  const assets=useStudioStore(s=>s.assets);
  const limit=videoLimit(preset,channels,tier);
  const [activeView, setActiveView] = useState<ScriptViewTab>(scriptData.activeView || 'script');
  const [story, setStory] = useState(scriptData.story || '');
  const [recovered,offer]=useState(()=>{
    const saved=readLocal<string|null>(scope+'.script',null);
    return saved&&typeof saved==='string'&&saved!==story?saved:null;
  });
  const storyCache=useFormDraft(isLegacy?undefined:scope+'.script',story);
  const [targetSec, setTargetSec] = useState(scriptData.targetDurationSec || 60);
  const [shotCount, setShotCount] = useState(scriptData.shotCount || 6);
  const [shots, setShots] = useState<ScriptShot[]>(scriptData.shots || []);
  useEffect(()=>{if(node.scriptData?.shots)setShots(node.scriptData.shots)},[node.scriptData?.shots])
  const [bible, setBible] = useState<ScriptBible | null>(scriptData.bible || null);
  const references = useMemo(()=>planStoryRefs(shots,bible,characters),[shots,bible,characters]);
  useEffect(()=>{
    const current=useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData;
    if(current&&!isLegacy&&(current.inputMode!==mode||current.videoPreset!==preset||Boolean(current.followVideoDefault)!==follow||current.frameAspect!==aspect||current.tier!==tier||current.shotCount!==shotCount||current.targetDurationSec!==targetSec))
      updateNode(node.id,{scriptData:{...current,inputMode:mode,videoPreset:preset,followVideoDefault:follow,frameAspect:aspect,tier,shotCount,targetDurationSec:targetSec}});
  },[mode,preset,follow,aspect,tier,targetSec,shotCount]);
  const [selectedSkillId, setSelectedSkillId] = useState<string>(
    scriptData.selectedSkillId || 'storyboard_cinema_h3'
  );
  const [uploadingSkill, setUploadingSkill] = useState(false);

  type Backup={shots:ScriptShot[];bible:ScriptBible|null};
  const [prevBackup, storeBackup] = useState<(Backup&{story:string;targetSec:number;shotCount:number;mode:typeof mode})|null>(null);
  const setPrevBackup=(snapshot:Backup|null)=>storeBackup(snapshot?{...snapshot,story,targetSec,shotCount,mode}:null);
  const board:Board={story,bible,shots,targetSec,shotCount,mode};
  const plan:Plan={preset,tier,aspect,channels,models:available,prior:new Map()};
  const images=new Map<string,string>();
  for(const n of linkedNodes){
    if(n.kind==='video'&&n.shotLink?.script===node.id)plan.prior.set(n.shotLink.shot,n);
    if(n.kind==='image'&&n.scriptOwner===node.id&&n.anchorName&&n.mediaUrl)
      images.set((n.anchorKind||'character')+':'+n.anchorName,n.mediaUrl);
  }
  for(const s of shots)if(s.render||preset)shotLimits.set(s.id,resolveRender(s,plan).limit);
  const ceilingFor=(s:ScriptShot)=>shotLimits.get(s.id)??limit;
  const [previewStart,setPreviewStart]=useState(0);
  const [composer,setComposer]=useState<{kind:'cast'|'manual'; initial:typeof node.scriptData}|null>(null);
  // Entry selection and uncommitted drafts belong to this editor session only.
  useEffect(()=>{pick(prev=>prev.some(id=>!shots.some(s=>s.id===id))?prev.filter(id=>shots.some(s=>s.id===id)):prev)},[shots]);
  const [entry,setEntry]=useState<StoryEntry>('script');
  const [visited,setVisited]=useState<Partial<Record<StoryEntry,boolean>>>({});
  const entryId=React.useId();
  const [directorThinking, setDirectorThinking] = useState<string>(scriptData.thinking || '');
  const [breakdownProvider, setBreakdownProvider] = useState<string>(scriptData.provider || '');
  const [usedFallback, setUsedFallback] = useState<boolean>(Boolean(scriptData.usedFallback));
  const [fallbackReason, setFallbackReason] = useState<string>(scriptData.fallbackReason || '');
  const [thinkingPopoverOpen, setThinkingPopoverOpen] = useState<boolean>(false);
  const [breaking, setBreaking] = useState(false);
  const [importingDoc, setImportingDoc] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<null | 'xlsx' | 'docx' | 'pdf'>(null);
  const [importedBadge, setImportedBadge] = useState<string>('');
  const [dragOverDoc, setDragOverDoc] = useState(false);
  const docFileInputRef = useRef<HTMLInputElement>(null);
  const skillFileInputRef = useRef<HTMLInputElement>(null);

  // Compact table-header Quality Check (出片体检) popover state
  const [auditReport, setAuditReport] = useState<StoryboardAuditReport | null>(null);
  const [auditPopoverOpen, setAuditPopoverOpen] = useState<boolean>(false);
  const [auditing, setAuditing] = useState<boolean>(false);

  // Floating Bottom-Right Storyboard Agent Drawer (collapsed by default — opens on user click!)
  const [agentPaneOpen, setAgentPaneOpen] = useState<boolean>(false);
  const [agentTab, setAgentTab] = useState<'chat' | 'api'>('chat');
  const [agentMessages, setAgentMessages] = useState<StoryboardAgentHistoryItem[]>(() =>
    Array.isArray(scriptData.agentHistory) && scriptData.agentHistory.length > 0
      ? scriptData.agentHistory
      : [AGENT_WELCOME_MSG]
  );
  const [agentInput, setAgentInput] = useState('');
  const [agentBusy, setAgentBusy] = useState(false);
  const busyWithScript=breaking||agentBusy||importingDoc;
  const selectEntry=(next:StoryEntry)=>{
    if (next!=='script' && busyWithScript) return;
    setEntry(next);
    if(next!=='script' && !visited[next])setVisited(v=>({...v,[next]:true}));
  };
  const openTools:OpenTools=(page,ids)=>{
    if(busyWithScript)return pushToast('请等待本次分镜操作完成','info');
    showTools({page,ids:ids||(activeView==='preview'?previewSelection:picked).filter(id=>shots.some(s=>s.id===id)),initial:node.scriptData});
  };
  const savePoint=(title:string)=>{
    if(isLegacy||(!shots.length&&!story.trim()&&!bible))return;
    void revisions(scope,{board,title}).catch(()=>pushToast('未能保存本机版本，请检查磁盘空间','error'));
  };
  const inEditor=!isLegacy&&(activeView==='script'||(activeView==='preview'&&!shots.length));
  const [streamStatus, setStreamStatus] = useState<string>('');
  const [streamThinking, setStreamThinking] = useState<string>('');
  const [streamChars, setStreamChars] = useState<number>(0);
  const [autoApplyAgent, setAutoApplyAgent] = useState(false);
  const [collapsedAgentThink, setCollapsedAgentThink] = useState<Record<string, boolean>>({});
  const agentMsgEndRef = useRef<HTMLDivElement>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  // Inline API Configuration State (synced globally with llmConfig)
  const [cfgEnabled, setCfgEnabled] = useState(Boolean(llmConfig?.enabled));
  const [cfgProvider, setCfgProvider] = useState(llmConfig?.providerName || 'DeepSeek V4.1');
  const [cfgBaseUrl, setCfgBaseUrl] = useState(llmConfig?.baseUrl || 'https://api.deepseek.com/v1');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgModel, setCfgModel] = useState(llmConfig?.model || 'deepseek-flash');
  const [testingApi, setTestingApi] = useState(false);
  const [savingApi, setSavingApi] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [apiTestResult, setApiTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Partition skills so dedicated storyboard skills show first
  const { storyboardSkills, otherSkills, activeSkillObj } = useMemo(() => {
    const sb = promptSkills.filter(
      (s) =>
        s.id.startsWith('storyboard_') ||
        (Array.isArray(s.targets) && (s.targets.includes('storyboard') || s.targets.includes('script')))
    );
    sb.sort((a, b) => {
      if (a.id === 'storyboard_cinema_h3') return -1;
      if (b.id === 'storyboard_cinema_h3') return 1;
      return a.name.localeCompare(b.name);
    });
    const sbIds = new Set(sb.map((s) => s.id));
    const others = promptSkills.filter((s) => !sbIds.has(s.id));
    const found =
      selectedSkillId === 'none'
        ? null
        : promptSkills.find((s) => s.id === selectedSkillId) || sb[0] || null;
    return { storyboardSkills: sb, otherSkills: others, activeSkillObj: found };
  }, [promptSkills, selectedSkillId]);

  const issuesByShot = useMemo(() => {
    const map = new Map<number, StoryboardAuditReport['issues']>();
    if (!auditReport?.issues?.length) return map;
    for (const issue of auditReport.issues) {
      const targets = issue.shotNumbers?.length
        ? issue.shotNumbers
        : issue.shotNumber
          ? [issue.shotNumber]
          : [];
      for (const n of targets) {
        const arr = map.get(n) || [];
        arr.push(issue);
        map.set(n, arr);
      }
    }
    return map;
  }, [auditReport]);

  useEffect(() => {
    if (!llmConfig) return;
    setCfgEnabled(Boolean(llmConfig.enabled));
    setCfgProvider(llmConfig.providerName || 'DeepSeek V4.1');
    setCfgBaseUrl(llmConfig.baseUrl || 'https://api.deepseek.com/v1');
    setCfgApiKey('');
    setCfgModel(llmConfig.model || 'deepseek-flash');
  }, [llmConfig]);

  useEffect(() => {
    agentMsgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [agentMessages, agentBusy, streamThinking, streamStatus]);

  useEffect(() => {
    return () => {
      streamAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (auditPopoverOpen) {
        setAuditPopoverOpen(false);
      } else if (thinkingPopoverOpen) {
        setThinkingPopoverOpen(false);
      } else if (agentPaneOpen) {
        setAgentPaneOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [auditPopoverOpen, thinkingPopoverOpen, agentPaneOpen]);

  // Debounced background quality check whenever shots or character/style lock changes
  useEffect(() => {
    if (isLegacy) return;
    if (!shots.length) {
      setAuditReport(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAuditing(true);
      try {
        const rep = await api.auditStoryboard({ shots, bible, story });
        if (!cancelled) setAuditReport(rep);
      } catch {
        if(!cancelled)setAuditReport(null);
      } finally {
        if (!cancelled) setAuditing(false);
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shots, bible, isLegacy,story]);

  const syncData = (
    nextShots: ScriptShot[],
    nextStory = story,
    nextTarget = targetSec,
    nextCount = shotCount,
    extra?: {
      activeView?: ScriptViewTab;
      bible?: ScriptBible | null;
      selectedSkillId?: string;
      agentHistory?: StoryboardAgentHistoryItem[];
      thinking?: string;
      provider?: string;
      usedFallback?: boolean;
      fallbackReason?: string | null;
    }
  ) => {
    setShots(nextShots);
    const nextView = extra?.activeView !== undefined ? extra.activeView : activeView;
    const nextBible = extra?.bible !== undefined ? extra.bible : bible;
    const nextSkill = extra?.selectedSkillId !== undefined ? extra.selectedSkillId : selectedSkillId;
    const nextHist = extra?.agentHistory !== undefined ? extra.agentHistory : agentMessages;
    updateNode(node.id, {
      scriptData: {
        ...scriptData,inputMode:mode,videoPreset:preset,followVideoDefault:follow,frameAspect:aspect,tier,story: nextStory,
        targetDurationSec: nextTarget,
        shotCount: nextCount,
        shots: nextShots,
        activeView: nextView,
        bible: nextBible,
        selectedSkillId: nextSkill,
        agentHistory: nextHist.slice(-30),
        thinking: extra?.thinking !== undefined ? extra.thinking : directorThinking,
        provider: extra?.provider !== undefined ? extra.provider : breakdownProvider,
        usedFallback: extra?.usedFallback !== undefined ? extra.usedFallback : usedFallback,
        fallbackReason: extra?.fallbackReason !== undefined ? extra.fallbackReason : fallbackReason,
      },
    });
  };

  const switchView = (nextView: ScriptViewTab) => {
    setPreviewStart(0);
    setActiveView(nextView);
    setAuditPopoverOpen(false);
    setThinkingPopoverOpen(false);
    if (nextView === 'cast' && !bible) {
      const seeded = createEmptyBible(characters[0]?.name || '主角');
      setBible(seeded);
      syncData(shots, story, targetSec, shotCount, { activeView: nextView, bible: seeded });
      return;
    }
    syncData(shots, story, targetSec, shotCount, { activeView: nextView });
  };

  const handleUploadSkill = async (file: File) => {
    setUploadingSkill(true);
    try {
      const res = await api.uploadPromptSkill(file);
      await refreshPromptSkills();
      if (res.skill?.id) {
        setSelectedSkillId(res.skill.id);
        syncData(shots, story, targetSec, shotCount, { selectedSkillId: res.skill.id });
        pushToast(`已上传并切换导演模板「${res.skill.name}」`, 'success');
      }
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setUploadingSkill(false);
    }
  };

  const handleFetchRemoteModels = async () => {
    setFetchingModels(true);
    setApiTestResult(null);
    try {
      const res = await api.fetchLlmModels({
        baseUrl: cfgBaseUrl.trim(),
        ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
      });
      if (res.ok && res.models.length > 0) {
        setRemoteModels(res.models);
        pushToast(`已从接口实时拉取 ${res.models.length} 个可用模型`, 'success');
      } else {
        setApiTestResult({ ok: false, msg: res.error || '该接口未返回模型列表，可直接在下方手动输入模型名' });
      }
    } catch (err) {
      setApiTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setFetchingModels(false);
    }
  };

  const isApiConnected = Boolean(llmConfig?.enabled && (llmConfig?.hasApiKey || cfgApiKey.trim()));

  const openApiConfigTab = () => {
    setAgentPaneOpen(true);
    setAgentTab('api');
  };

  const handleSaveApiConfig = async (clearKey = false) => {
    setSavingApi(true);
    try {
      await saveLlmConfig({
        enabled: clearKey ? false : cfgEnabled,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        ...(clearKey ? { clearApiKey: true, apiKey: '' } : cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
        model: cfgModel.trim(),
      });
      setCfgApiKey('');
      pushToast(
        clearKey ? '已清除保存的 API Key' : `已保存大模型 API（${cfgModel.trim()}），立即生效`,
        'success'
      );
      if (!clearKey && cfgEnabled) setAgentTab('chat');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setSavingApi(false);
    }
  };

  const handleTestApiConfig = async () => {
    setTestingApi(true);
    setApiTestResult(null);
    try {
      const res = await api.testLlmConnection({
        enabled: true,
        providerName: cfgProvider,
        baseUrl: cfgBaseUrl.trim(),
        ...(cfgApiKey.trim() ? { apiKey: cfgApiKey.trim() } : {}),
        model: cfgModel.trim(),
      });
      if (res.ok) {
        setApiTestResult({ ok: true, msg: `${res.provider} 连接成功 (${res.latencyMs}ms)` });
      } else {
        setApiTestResult({ ok: false, msg: res.error || '连接失败，请检查 URL / Key / 模型名' });
      }
    } catch (err) {
      setApiTestResult({ ok: false, msg: (err as Error).message });
    } finally {
      setTestingApi(false);
    }
  };

  const effectiveBible = bible || createEmptyBible(characters[0]?.name || '主角');

  const updateBible = (nextBible: ScriptBible | null) => {
    setBible(nextBible);
    syncData(shots.map(s=>s.manualPrompt?s:{...s,h3Prompt:shotPrompt(s,nextBible)}), story, targetSec, shotCount, { bible: nextBible });
  };

  const imagePicker=(value:string|undefined,change:(v:string)=>void,title:string)=><select aria-label={title} value={value||''} onChange={e=>change(e.target.value)} className="w-full rounded-lg bg-zinc-800 p-2 text-xs">
    <option value="">{title} · 从资产选择</option>
    {assets.filter(a=>a.type==='image').map(a=><option key={a.id} value={a.url}>{a.name}</option>)}
  </select>;
  const importFromCharacterLibrary = () => {
    if (!characters.length) {
      pushToast('画布角色库暂无角色，请先在角色库添加或手动新增', 'info');
      return;
    }
    const base = effectiveBible;
    const importedChars: ScriptBibleCharacter[] = characters.slice(0, 6).map((c, idx) => ({
      slot: idx + 1,
      name: c.name,
      appearanceLock: c.description || '固定发型、面容与标志性服装',
      anchorPrompt: c.prompt || `${c.name}，电影级角色定妆剧照，35mm 人像中近景，自然主光`,
      voiceHint: c.voiceHint || '自然沉稳',
    }));
    updateBible({ ...base, characters: importedChars });
    pushToast(`已从角色库导入 ${importedChars.length} 位角色设定`, 'success');
  };

  const updateBibleCharacter = (idx: number, patch: Partial<ScriptBibleCharacter>) => {
    const base = effectiveBible;
    const nextChars = base.characters.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    updateBible({ ...base, characters: nextChars });
  };

  const addBibleCharacter = () => {
    const base = effectiveBible;
    const nextSlot = base.characters.reduce((max, c) => Math.max(max, Number(c.slot) || 0), 0) + 1;
    updateBible({
      ...base,
      characters: [
        ...base.characters,
        {
          slot: nextSlot,
          name: `角色 ${nextSlot}`,
          appearanceLock: '固定发型、面容与服装材质特征',
          anchorPrompt: `角色 ${nextSlot}，电影实拍定妆剧照，35mm 人像中近景，自然方向性主光与柔和轮廓光`,
          voiceHint: '自然清晰',
        },
      ],
    });
  };

  const removeBibleCharacter = (idx: number) => {
    const base = effectiveBible;
    const nextChars = base.characters
      .filter((_, i) => i !== idx)
      .map((c, i) => ({ ...c, slot: i + 1 }));
    updateBible({ ...base, characters: nextChars });
  };

  const updateBibleLocation = (idx: number, patch: Partial<ScriptBibleLocation>) => {
    const base = effectiveBible;
    const nextLocs = base.locations.map((l, i) => (i === idx ? { ...l, ...patch } : l));
    updateBible({ ...base, locations: nextLocs });
  };

  const addBibleLocation = () => {
    const base = effectiveBible;
    updateBible({
      ...base,
      locations: [
        ...base.locations,
        { name: `场景 ${base.locations.length + 1}`, lighting: '自然主光与轮廓光', atmosphere: '真实空间材质与环境氛围' },
      ],
    });
  };

  const removeBibleLocation = (idx: number) => {
    const base = effectiveBible;
    updateBible({ ...base, locations: base.locations.filter((_, i) => i !== idx) });
  };

  const applyAgentResultToTable = (
    payload: {
      operation?: 'none' | 'replace_all' | 'patch_shots' | 'append_shots';
      shots?: ScriptShot[];
      patches?: Array<Partial<ScriptShot> & { shotNumber: number }>;
      bible?: ScriptBible | null;
      audit?: StoryboardAuditReport | null;
      updatedStory?: string | null;
      thinking?: string;
      provider?: string;
      usedFallback?: boolean;
      fallbackReason?: string | null;
    },
    nextHistoryOverride?: StoryboardAgentHistoryItem[]
  ) => {
    const op = payload.operation || 'none';
    if (op === 'none' && !payload.updatedStory && !payload.bible) return false;

    const nextStory = payload.updatedStory ? payload.updatedStory : story;
    if (payload.updatedStory) setStory(payload.updatedStory);

    const nextBible = payload.bible ? payload.bible : bible;
    if (payload.bible) setBible(payload.bible);

    let nextShots = shots;
    if (op === 'replace_all' && Array.isArray(payload.shots) && payload.shots.length > 0) {
      setPrevBackup({ shots: [...shots], bible });
      nextShots = renumberShots(payload.shots).map((s,i)=>({...s,id:shots[i]?.id||crypto.randomUUID()}));
    } else if (op === 'append_shots' && Array.isArray(payload.shots) && payload.shots.length > 0) {
      setPrevBackup({ shots: [...shots], bible });
      const offset = shots.length;
      const appended = payload.shots.map((s, i) => ({
        ...s,
        id: crypto.randomUUID(),
        shotNumber: offset + i + 1,
      }));
      nextShots = renumberShots([...shots, ...appended]);
    } else if (op === 'patch_shots' && Array.isArray(payload.patches) && payload.patches.length > 0) {
      setPrevBackup({ shots: [...shots], bible });
      const patchMap = new Map<number, Partial<ScriptShot>>();
      for (const p of payload.patches) {
        patchMap.set(Number(p.shotNumber), p);
      }
      nextShots = shots.map((s, idx) => {
        const num = s.shotNumber || idx + 1;
        const patch = patchMap.get(num);
        if(!patch)return s;
        if(s.manualPrompt&&!window.confirm('第 '+num+' 镜有手改提示词，用精修结果替换？取消将保留本镜。'))return s;
        const updated=patchShot(s,{...patch,manualPrompt:false,shotNumber:num,repairNeeded:false},nextBible);
        return {...updated,manualPrompt:false};
      });
    } else if (payload.bible) {
      setPrevBackup({ shots: [...shots], bible });
    }

    const nextTotalSec = nextShots.reduce((acc, s) => acc + Number(s.duration || 5), 0) || targetSec;
    setTargetSec(nextTotalSec);
    setShotCount(nextShots.length || shotCount);
    if (payload.thinking) setDirectorThinking(payload.thinking);
    if (payload.provider) setBreakdownProvider(payload.provider);
    if (payload.usedFallback !== undefined) setUsedFallback(Boolean(payload.usedFallback));
    if (payload.fallbackReason !== undefined) setFallbackReason(payload.fallbackReason || '');
    if (payload.audit) setAuditReport(payload.audit);

    syncData(nextShots, nextStory, nextTotalSec, nextShots.length || shotCount, {
      bible: nextBible,
      agentHistory: nextHistoryOverride,
      thinking: payload.thinking || directorThinking,
      provider: payload.provider || breakdownProvider,
      usedFallback: payload.usedFallback !== undefined ? payload.usedFallback : usedFallback,
      fallbackReason: payload.fallbackReason !== undefined ? payload.fallbackReason : fallbackReason,
    });
    return true;
  };

  const handleStopStreaming = () => {
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setAgentBusy(false);
    setStreamStatus('');
    pushToast('已中止本次分镜推演', 'info');
  };

  const handleSendAgentMsg = async (presetText?: string, focusShot?:ScriptShot, draftOnly=false) => {
    const startingData=useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData;
    const text = (presetText ?? agentInput).trim();
    if (!text || agentBusy) return;

    setAgentPaneOpen(true);
    setAgentTab('chat');
    setAuditPopoverOpen(false);

    const historyPayload = agentMessages
      .filter((m) => m.id !== 'sb-welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    const userMsg: StoryboardAgentHistoryItem = { id: `su-${Date.now()}`, role: 'user', text };
    const nextWithUser = [...agentMessages, userMsg];
    setAgentInput('');
    setAgentMessages(nextWithUser);
    setAgentBusy(true);
    setStreamStatus('正在连接分镜Agent…');
    setStreamThinking('');
    setStreamChars(0);

    const ac = new AbortController();
    streamAbortRef.current = ac;

    try {
      let receivedDone = false;
      await api.scriptAgentChatStream(
        {
          message: text,
          history: historyPayload,
          story,
          shots: shots as unknown as Array<Record<string, unknown>>,
          bible,
          storyboardSkillId: selectedSkillId,h3Context:h3Context&&allowH3(preset),h3MultiShot:h3MultiShot&&allowH3(preset),
          targetDurationSec: targetSec,
          shotCount,
          maxSeconds:focusShot?ceilingFor(focusShot):limit,
        },
        {
          signal: ac.signal,
          onStatus: (statusText) => setStreamStatus(statusText),
          onThinkingDelta: (delta) => setStreamThinking((prev) => prev + delta),
          onProgress: (chars) => setStreamChars(chars),
          onError: (errMsg) => pushToast(errMsg, 'error'),
          onDone: (res) => {
            receivedDone = true;
            if(draftOnly){
              res={...res,operation:'none',shots:[],patches:[],bible:null,updatedStory:null,audit:null};
            }
            if(focusShot){
              const patch=res.patches?.find(p=>Number(p.shotNumber)===focusShot.shotNumber);
              res={...res,operation:patch?'patch_shots':'none',shots:[],patches:patch?[patch]:[],bible:null,updatedStory:null,audit:null,
                reply:patch?res.reply:'本次没有返回第 '+focusShot.shotNumber+' 镜的局部修改，原分镜已保留。'+(res.fallbackReason||'')};
            }
            const parsedShots = (res.shots || []) as unknown as ScriptShot[];
            const parsedPatches = (res.patches || []) as unknown as Array<Partial<ScriptShot> & { shotNumber: number }>;
            const hasMutation =
              (res.operation === 'replace_all' && parsedShots.length > 0) ||
              (res.operation === 'append_shots' && parsedShots.length > 0) ||
              (res.operation === 'patch_shots' && parsedPatches.length > 0) ||
              Boolean(res.updatedStory) ||
              Boolean(res.bible);

            const assistantMsg: StoryboardAgentHistoryItem = {
              id: `sa-${Date.now()}`,
              role: 'assistant',
              text: res.reply,
              thinking: res.thinking,
              provider: res.provider,
              usedFallback: res.usedFallback,
              operation: res.operation,
              shots: parsedShots,
              patches: parsedPatches,
              bible: res.bible || null,
              audit: res.audit || null,
              skillUsed: res.skillUsed || null,
              updatedStory: res.updatedStory,
              applied: false,
            };

            let finalMessages = [...nextWithUser, assistantMsg];

            const latest=useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData;
            if(latest!==startingData){
              if(latest)updateNode(node.id,{scriptData:{...latest,agentHistory:finalMessages.slice(-30)}});
              pushToast('等待期间分镜已变化，已保留最新编辑，请手动核对建议','info');
            } else if (hasMutation && autoApplyAgent && selectedSkillId!=='storyboard_cinematic_screenwriter') {
              assistantMsg.applied = true;
              finalMessages = [...nextWithUser, assistantMsg];
              const didApply = applyAgentResultToTable(
                {
                  operation: res.operation,
                  shots: parsedShots,
                  patches: parsedPatches,
                  bible: res.bible,
                  audit: res.audit,
                  updatedStory: res.updatedStory,
                  thinking: res.thinking,
                  provider: res.provider,
                  usedFallback: res.usedFallback,
                  fallbackReason: res.fallbackReason,
                },
                finalMessages
              );
              if (didApply) {
                const actionHint =
                  res.operation === 'patch_shots'
                    ? `已精修 ${parsedPatches.length} 个镜头`
                    : res.operation === 'append_shots'
                      ? `已追加 ${parsedShots.length} 个镜头`
                      : res.operation === 'replace_all'
                        ? `已更新角色设定与全部 ${parsedShots.length} 个分镜`
                        : '已更新角色与画风设定';
                const scoreSuffix = res.audit ? ` · 规则检查 ${res.audit.issues.length} 项提醒` : '';
                pushToast(`分镜Agent：${actionHint}${scoreSuffix}`, res.usedFallback ? 'info' : 'success');
              }
            } else {
              syncData(shots, story, targetSec, shotCount, { agentHistory: finalMessages });
            }

            setAgentMessages(finalMessages);
          },
        }
      );
      if (!receivedDone && !ac.signal.aborted) {
        pushToast('流式连接提前结束，未收到完整回复', 'error');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        pushToast((err as Error).message, 'error');
      }
    } finally {
      streamAbortRef.current = null;
      setAgentBusy(false);
      setStreamStatus('');
      setStreamThinking('');
      setStreamChars(0);
    }
  };

  const handleRefineSingleShot = (shot: ScriptShot) => {
    const shotIssues = issuesByShot.get(shot.shotNumber) || [];
    const issueHints = shotIssues.length
      ? `\n请同步修复该镜头的体检告警：${shotIssues.map((it) => `${it.title}（${it.suggestion}）`).join('；')}`
      : '';
    const prompt = `请单独精修第 ${shot.shotNumber} 镜（严格使用 patch_shots，只修改第 ${shot.shotNumber} 镜，保持其它镜头不动）：提升画面电影质感、动作物理合理性、32kHz 立体声拟音与前后镜衔接，确保纯正向无否定词并严格遵守 MiniMax H3 三段式格式。${issueHints}`;
    handleSendAgentMsg(prompt,shot);
  };

  const handleImportDocFile = async (file: File) => {
    setImportingDoc(true);
    try {
      if(shots.length&&!confirm('导入将替换当前分镜。原有画布素材会保留，继续？'))return;
      if(shots.length)setPrevBackup({shots,bible});
      const res = await api.importScriptDoc(file);
      if (res.mode === 'storyboard_table' && res.shots.length > 0) {
        const parsedShots = (res.shots as unknown as ScriptShot[]).map(s=>({...s,id:crypto.randomUUID()}));
        setMode('table');
        const totalDur = res.totalDurationSec || parsedShots.reduce((a, b) => a + Number(b.duration || 5), 0);
        setStory(res.story);
        setTargetSec(totalDur);
        setShotCount(parsedShots.length);
        savePoint('导入分镜前');
        setActiveView('table');
        syncData(parsedShots, res.story, totalDur, parsedShots.length, { activeView: 'table' });
        setImportedBadge(`${res.filename} · ${parsedShots.length} 镜`);
      } else {
        const nextCount = res.recommendedShotCount || shotCount;
        const nextDur = res.recommendedDurationSec || targetSec;
        setStory(res.story);
        setShotCount(nextCount);
        setTargetSec(nextDur);
        setEntry('script');setActiveView('script');setMode('script');
        if(shots.length)setPrevBackup({shots,bible});
        syncData([], res.story, nextDur, nextCount, { activeView: 'script' });
        setImportedBadge(`${res.filename} · ${res.pageCount}页`);
      }
      pushToast(res.summary, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setImportingDoc(false);
    }
  };

  const handleExportDoc = async (fmt: 'xlsx' | 'docx' | 'pdf') => {
    if (!shots.length && !story.trim()) {
      pushToast('请先输入剧本或生成分镜后再导出', 'info');
      return;
    }
    setExportingFmt(fmt);
    try {
      await api.exportScriptDoc(fmt, {
        title: node.title || 'Qiyu_Studio_分镜表',
        story,
        shots: shots as unknown as Array<Record<string, unknown>>,
      });
      pushToast(`已导出 ${fmt.toUpperCase()} 分镜文档`, 'success');
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setExportingFmt(null);
    }
  };

  const handleBreakdown = async () => {
    if(mode==='table'){if(shots.length)switchView('preview');else pushToast('请先导入已有分镜表','info');return}
    if(!story.trim()&&!bible?.characters?.length)return pushToast('请先输入剧本或添加角色','info');
    if(shots.length&&!window.confirm('重新拆镜会替换当前分镜，保留原节点成片。继续？'))return;
    const count=Math.max(Math.ceil(targetSec/limit),shotCount);
    const initial=useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData;
    if(count>120)return pushToast('超过 120 镜，请按章节拆分','error');
    if(count>shotCount&&!window.confirm('每镜最多 '+limit+' 秒，目标需至少 '+count+' 镜。按 '+count+' 镜拆分？'))return;
    if(count>targetSec)return pushToast('目标时长过短，每个镜头至少需要 1 秒','error');
    setBreaking(true);
    try {
      const castStoryHint =
        !story.trim() && bible?.characters?.length
          ? `围绕角色「${bible.characters.map((c) => c.name).join('、')}」展开的电影短片，风格：${bible.visualStyle || '电影实拍'}`
          : story;
      const res = await api.breakdownScript({
        story:castStoryHint,
        targetDurationSec: targetSec,
        shotCount:count,inputMode:mode,maxSeconds:limit,
        bible,
        storyboardSkillId: selectedSkillId,h3Context:h3Context&&allowH3(preset),h3MultiShot:h3MultiShot&&allowH3(preset),
      });
      const live=useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData;
      if(live!==initial&&!window.confirm('拆镜期间原稿或设置已改动。仍要使用先前请求的结果吗？取消将保留当前编辑。'))return;
      const parsed = renumberShots((res.shots || []) as unknown as ScriptShot[]).map((s,i)=>({...s,id:shots[i]?.id||crypto.randomUUID()}));
      if(parsed.length!==count&&!window.confirm('为避免跨场混剪，实际拆出 '+parsed.length+' 镜，原计划 '+count+' 镜。使用这版分镜？'))return;
      setShotCount(parsed.length);setTargetSec(res.totalDurationSec);
      const nextThinking = res.thinking || '';
      const nextProvider = res.provider || '';
      const nextFallback = Boolean(res.usedFallback);
      const nextReason = res.fallbackReason || '';
      const nextBible = res.bible || bible;
      if(nextBible&&bible){
        for(const c of nextBible.characters){
          const match=bible.characters.find(a=>a.name===c.name);
          if(match){c.referenceUrl=match.referenceUrl;c.variants=match.variants}
        }
        for(const l of nextBible.locations)l.referenceUrl=bible.locations.find(a=>a.name===l.name)?.referenceUrl;
      }
      const nextView: ScriptViewTab = 'preview';
      savePoint('重新拆镜前');
      setPrevBackup(shots.length ? { shots: [...shots], bible } : null);
      setDirectorThinking(nextThinking);
      setBreakdownProvider(nextProvider);
      setUsedFallback(nextFallback);
      setFallbackReason(nextReason);
      if (nextBible) setBible(nextBible);
      if (res.audit) setAuditReport(res.audit);
      setActiveView(nextView);
      syncData(parsed, story || res.title, res.totalDurationSec, parsed.length, {
        activeView: nextView,
        bible: nextBible,
        thinking: nextThinking,
        provider: nextProvider,
        usedFallback: nextFallback,
        fallbackReason: nextReason,
      });
      const auditTag = res.audit ? ` · 规则检查 ${res.audit.issues.length} 项提醒` : '';
      pushToast(
        nextFallback
          ? `${nextProvider||'离线拆镜'} · ${parsed.length} 镜${auditTag}`
          : `已拆解 ${parsed.length} 个分镜（${res.totalDurationSec}s${auditTag}）`,
        nextFallback ? 'info' : 'success'
      );
    } catch (err) {
      pushToast((err as Error).message, 'error');
    } finally {
      setBreaking(false);
    }
  };

  const updateShot = (idx: number, patch: Partial<ScriptShot>) => {
    const current=shots[idx];
    const content=Object.keys(patch).some(k=>['visual','location','character','scale','camera','dialogueAudio','transitionNote'].includes(k));
    if(content&&current.manualPrompt){
      if(!window.confirm('本镜有手改提示词。用更新后的分镜重新生成提示词？取消将保留原内容。'))return;
      patch={...patch,manualPrompt:false};
    }
    if(current.manualPrompt&&patch.manualPrompt===false)setPrevBackup({shots,bible});
    const next=shots.map((s,i)=>i===idx?patchShot(s,patch,bible):s);
    syncData(next);
  };

  const openComposer=(kind:'cast'|'manual')=>{
    if (breaking || agentBusy || importingDoc) return pushToast('请等待当前分镜操作完成','info');
    setComposer({kind,initial:useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData});
  };
  const appendDraft=(draft:Draft,initial:typeof node.scriptData,submitted?:'manual'|'cast')=>{
    const current=useStudioStore.getState().nodes.find(n=>n.id===node.id);
    if(!current||current.scriptData!==initial)throw Error('原稿或设置已改动，请返回修改后重新预览，原有分镜已保留。');
    const next=[...shots,...draft.shots.map((s,i)=>({...s,shotNumber:shots.length+i+1}))];
    const total=next.reduce((sum,s)=>sum+s.duration,0);
    const source=story||(!shots.length?draft.source:'');
    savePoint('追加前');
    setPrevBackup({shots,bible});
    setPreviewStart(shots.length);
    setStory(source);setBible(draft.bible);setTargetSec(total);setShotCount(next.length);
    if(draft.provider!==undefined)setBreakdownProvider(draft.provider);
    if(draft.usedFallback!==undefined)setUsedFallback(draft.usedFallback);
    if(draft.fallbackReason!==undefined)setFallbackReason(draft.fallbackReason);
    setActiveView('preview');
    syncData(next,source,total,next.length,{
      bible:draft.bible,activeView:'preview',
      ...(draft.provider!==undefined?{provider:draft.provider}:{}),
      ...(draft.usedFallback!==undefined?{usedFallback:draft.usedFallback}:{}),
      ...(draft.fallbackReason!==undefined?{fallbackReason:draft.fallbackReason}:{}),
    });
    if(submitted){
      setVisited(v=>({...v,[submitted]:false}));
      setEntry('script');
    }
    setComposer(null);
    pushToast('已'+(shots.length?'追加':'写入')+draft.shots.length+' 镜，可撤回','success');
  };
  const restoreBackup=()=>{
    if(!prevBackup)return;
    const saved=prevBackup;
    setStory(saved.story);setMode(saved.mode);setTargetSec(saved.targetSec);setShotCount(saved.shotCount);
    setBible(saved.bible);setPrevBackup(null);
    const view=saved.shots.length?activeView:'script';
    setActiveView(view);
    syncData(saved.shots,saved.story,saved.targetSec,saved.shotCount,{bible:saved.bible,activeView:view});
  };

  const moveShot = (idx: number, delta: -1 | 1) => {
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= shots.length) return;
    setPrevBackup({shots,bible});
    const copy = [...shots];
    const [item] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, item);
    syncData(renumberShots(copy));
  };

  const deleteShot = (idx: number) => {
    const dependencies=linkedNodes.filter(n=>n.shotLink?.script===node.id&&n.shotLink.shot===shots[idx].id);
    if(node.lockedContent||dependencies.some(n=>n.lockedContent||n.activeJobId))return pushToast('脚本或镜头已锁定，或正在生成，请稍后再试。','info');
    if(!window.confirm('删除第 '+shots[idx].shotNumber+' 镜？关联 '+dependencies.length+' 个节点，'+dependencies.filter(n=>n.mediaUrl).length+' 份成片将保留并在同步后归档。'))return;
    setPrevBackup({shots,bible});
    savePoint('删除镜头前');
    if(shots.length===1){setActiveView('table');syncData([],story,targetSec,shotCount,{activeView:'table'});return}
    syncData(renumberShots(shots.filter((_, i) => i !== idx)));
  };

  const addManualShot = () => {
    const num = shots.length + 1;
    const primaryChar = bible?.characters?.[0]?.name || characters[0]?.name || '主角';
    const lastLoc = shots[shots.length - 1]?.location || bible?.locations?.[0]?.name || '核心主场景';
    const item: ScriptShot = {
      id: `shot-${Date.now()}`,
      shotNumber: num,
      arc: '推进镜头',
      location: lastLoc,
      scale: num % 3 === 1 ? '全景 Wide' : num % 3 === 2 ? '中景 Medium' : '特写 Close-Up',
      camera: '缓慢推镜 Slow Push-In',
      duration: 5,
      character: primaryChar,
      recommendedMode: num === 1 ? 'ref2va' : 'flf2v',
      transitionNote: num === 1 ? '开场建立角色与空间主光' : '承接上一镜尾帧站位与光线，顺接动作推进',
      visual: `镜头 ${num} 画面描述...`,
      dialogueAudio: '真实空间环境底噪与自然对白',
      h3Prompt: [
        'integrated_multimodal_description:',
        `[Shot 1] 35mm live-action cinema photography, natural volumetric lighting, <Picture 1> (${primaryChar}) in clear optical focus, smooth camera movement.`,
        'overall_soundscape: Natural spatial ambience and crisp tactile foley.',
        'non_diegetic_music: Subtle atmospheric cinematic score.',
      ].join('\n'),
    };
    setPrevBackup({shots,bible});
    syncData([...shots, {...item,h3Prompt:shotPrompt(item,bible)}]);
  };

  const models=channels.providers.filter(p=>p.enabled).flatMap(p=>p.videoModels.map(m=>({value:'api:'+p.id+':'+m.id,label:p.name+' · '+m.label,model:m})));
  const tiers=models.find(m=>m.value===preset)?.model.resolutions;
  const conflicts=shots.filter(s=>s.duration>ceilingFor(s));
  const seconds=shots.reduce((sum,s)=>sum+Number(s.duration||0),0);
  const price=models.find(m=>m.value===preset)?.model.pricePerSecond;
  const localShot=(shot:ScriptShot)=>allowH3(resolveRender(shot,plan).model);
  const hasOverrides=shots.some(s=>s.render&&Object.keys(s.render).length>0);
  const useContext=(i:number)=>!!(h3Context&&i>0&&localShot(shots[i])&&localShot(shots[i-1]));
  if(tools)plan.modes=new Map(shots.map((s,i)=>[s.id,shotInputMode(s,shots[i-1],references.byShot[i],useContext(i)).mode]));
  const settings=<div className="flex flex-wrap items-center gap-1 text-xs">
    <select aria-label="目标视频渠道" className="min-w-0 flex-1 bg-zinc-800 rounded-lg p-1.5" value={follow?'$default':preset} onChange={e=>{
      const useDefault=e.target.value==='$default',id=useDefault?preferred.id:e.target.value;
      setFollow(useDefault);setPreset(id);
      setTier(models.find(m=>m.value===id)?.model.resolutions?.[0]||'480P')
    }}>
      <option value="">本地 H3 / 保留已选模型</option>
      <option value="$default">跟随默认 · {preferred.label}{preferred.isApi?'（API）':''}</option>{models.map(m=><option key={m.value} value={m.value}>{m.label}</option>)}
    </select>
    <select aria-label="分镜画幅" className="bg-zinc-800 rounded-lg p-1.5" value={aspect} onChange={e=>setAspect(e.target.value)}>{['16:9','9:16','1:1','21:9'].map(a=><option key={a}>{a}</option>)}</select>
    <select aria-label="分镜分辨率" className="bg-zinc-800 rounded-lg p-1.5" value={tier} onChange={e=>setTier(e.target.value)}>{(tiers?.length?tiers:['384P','480P','544P','768P','1080P']).map(a=><option key={a}>{a}</option>)}</select>
    {allowH3(preset)&&<div className="basis-full flex flex-wrap gap-x-3 gap-y-1 py-1 text-[11px] text-zinc-300">
      <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" className="accent-sky-400" checked={h3Context}
        onChange={e=>updateNode(node.id,{scriptData:{...scriptData,h3Context:e.target.checked}})}/>同场景 H3 续接</label>
      <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" className="accent-sky-400" checked={h3MultiShot}
        onChange={e=>updateNode(node.id,{scriptData:{...scriptData,h3MultiShot:e.target.checked}})}/>段内多 Shot 硬切</label>
      {h3Context&&<div className="basis-full text-sky-300">本地 H3 · 同场景承接上段 22 帧。换场、指定首帧、超过 14 秒沿用常规方式。需 MiniMaxH3AddGuide。</div>}
      {h3MultiShot&&<div className="basis-full text-zinc-400">5 秒起建议一次硬切，保留手写、多 Shot 和一镜到底提示词。实际切点由模型决定。</div>}
      {(h3Context||h3MultiShot)&&shots.length>0&&<span className="text-zinc-300">建节点时生效 · {shots.filter((shot,i)=>shotInputMode(shot,shots[i-1],references.byShot[i],useContext(i)).context).length} 段续接 · {shots.filter(shot=>hardCutPrompt(shot,h3MultiShot&&localShot(shot))!==shot.h3Prompt).length} 段补切镜</span>}
    </div>}
    {!!shots.length&&<div className="basis-full text-[11px] text-zinc-400 leading-5">
      开拍检查 · {shots.length} 镜 / {seconds} 秒 · {references.cast.length} 位角色 · {references.places.length} 个场景
      {hasOverrides&&<button type="button" className="text-sky-300" onClick={()=>openTools('batch')}> · 含单镜设置</button>}
      {!hasOverrides&&preset.startsWith('api:')&&(price!=null?' · 视频估算 ¥'+(seconds*price).toFixed(2):' · 单价未知，以渠道结算为准')}
      {conflicts.length>0&&<button className="ml-2 text-amber-300" onClick={()=>{
        const next=splitForModel(shots,ceilingFor,bible);
        if(next.length>120)return pushToast('拆分后镜头过多，请分章节处理','info');
        if(confirm('拆分为 '+next.length+' 镜并重建超长镜头的提示词？已生成的视频保留。'))syncData(next,story,targetSec,next.length,{activeView:'preview'});
      }}>{conflicts.length} 镜超长 · 自动拆镜</button>}
      {shots.some(s=>!s.h3Prompt?.trim())&&<span className="ml-2 text-amber-300">含空提示词</span>}
      {shots.some(s=>s.recommendedMode==='ref2va'&&!s.still)&&!bible?.characters?.length&&!bible?.locations?.length&&<span className="ml-2 text-amber-300">请检查多图参考素材</span>}
    </div>}
  </div>;
  const viewSettings=simple?<div className="story-view-info">
    <span>{available.find(m=>m.id===preset)?.label||(preset?'原渠道不可用':'本地 H3 / 保留已选模型')} · {aspect} · {tier}</span>
    <span>{shots.length} 镜 · {seconds} 秒{hasOverrides?' · 含单镜设置':''}</span>
    <button type="button" onClick={()=>{simplify(false);writeLocal('qiyu.story.simple.v1',false)}}>{conflicts.length?conflicts.length+' 镜超长 · 处理':'进入专业模式'}</button>
  </div>:settings;
  const spawn=(fork=false,selected?:string[])=>{
    if(!shots.length)return pushToast('请先生成分镜','info');
    for(const s of shots){
      if(!s.render)continue;
      const info=resolveRender(s,plan,fork);
      if(info.missing||info.badTier)return pushToast('请在批量编辑里检查第 '+s.shotNumber+' 镜的模型和分辨率','error');
    }
    if(shots.some(s=>!s.render?.tier&&!s.render?.model)&&tiers?.length&&!tiers.includes(tier))return pushToast('目标模型分辨率已更改，请重选分辨率','error');
    if(shots.some(s=>!Number.isFinite(s.duration)||s.duration<1))return pushToast('镜头时长必须为正数','error');
    if(preset&&shots.some(s=>!s.render?.model)&&!available.some(m=>m.id===preset))return pushToast('原渠道不可用，请重选','error');
    const existing=linkedNodes.filter(n=>n.shotLink?.script===node.id&&n.kind==='video');
    const ceiling=(s:ScriptShot)=>fork?resolveRender(s,plan,true).limit:ceilingFor(s);
    const over=shots.filter(s=>s.duration>ceiling(s));
    if(over.length){
      const total=shots.reduce((a,s)=>a+Math.ceil(s.duration/ceiling(s)),0);
      if(total>120)return pushToast('拆分后超过 120 镜，请分章节处理','error');
      if(window.confirm('超出模型上限。'+over.map(s=>'第'+s.shotNumber+'镜 '+s.duration+'s → '+Math.ceil(s.duration/ceiling(s))+'镜（每镜最多 '+ceiling(s)+' 秒）').join('，')+'。只拆分超长镜头，重新生成其提示词。先预览，再同步？')){
        const next=splitForModel(shots,ceiling,bible);
        setPrevBackup({shots,bible});setActiveView('preview');setShotCount(next.length);
        syncData(next,story,targetSec,next.length,{activeView:'preview'});
      }
      return;
    }
    const data={...scriptData,inputMode:mode,videoPreset:preset,followVideoDefault:follow,frameAspect:aspect,tier,story,shots,bible,shotCount:shots.length,targetDurationSec:targetSec};
    if(!fork&&existing.length){
      const reused=existing.filter(n=>shots.some(s=>s.id===n.shotLink?.shot)).length;
      if(!window.confirm('同步 '+reused+' 镜，新增 '+Math.max(0,shots.length-reused)+' 镜，归档 '+(existing.length-reused)+' 镜。将关联 '+references.cast.length+' 位角色、'+references.places.length+' 个场景。已生成素材保留，锁定和生成中的镜头跳过。继续？'))return;
    }
    if(!fork)updateNode(node.id,{scriptData:data});
    const spawnedId = spawnStoryboardPipeline(story,shots,fork?undefined:node.id,bible,data) || node.id;
    const state=useStudioStore.getState();
    if(selected?.length){
      const requested=state.nodes.filter(n=>n.kind==='video'&&n.shotLink?.script===spawnedId&&selected.includes(n.shotLink.shot));
      if(requested.some(n=>n.lockedContent||n.lockedGeneration||n.activeJobId))return pushToast('勾选的镜头已锁定或正在生成，请先取消勾选这些镜头','info');
      const ids=new Set(requested.map(n=>n.id));
      const extra:string[]=[];
      for(const id of ids){
        const target=state.nodes.find(n=>n.id===id);
        for(const edge of state.edges){
          if(edge.targetId!==id||!storyboardInput(edge,target)||(!['first_frame','ref_image'].includes(edge.role||'')&&edge.storyLink!=='guide'&&edge.storyLink!=='h3_context')||target?.fixedInputs?.[edge.sourceId]||ids.has(edge.sourceId))continue;
          const src=state.nodes.find(n=>n.id===edge.sourceId);
          if(!src||!['image','video'].includes(src.kind))continue;
          if(src.kind==='image'||edge.storyLink==='h3_context'?src.mediaUrl:src.lastFrameUrl)continue;
          if(src.activeJobId||src.lockedGeneration||src.mediaUrl)return pushToast('请先检查上游素材或尾帧：'+src.title,'info');
          ids.add(src.id);extra.push(src.title);
        }
      }
      if(extra.length&&!window.confirm('已同步到画布。试渲还需先生成 '+extra.length+' 个上游素材：\n'+extra.join('\n')+'\n一起加入提交预览？取消将保留节点，不提交任务。')){
        onClose();
        requestAnimationFrame(()=>guideToStoryboard(spawnedId));
        return;
      }
      void state.runSelectedChain([...ids]);
      onClose();
      return;
    }
    onClose();
    requestAnimationFrame(()=>guideToStoryboard(spawnedId));
  };
  const handleSpawnCanvas=()=>spawn();
  const applyBoard=async(next:Board,title:string)=>{
    const stale=()=>useStudioStore.getState().nodes.find(n=>n.id===node.id)?.scriptData!==tools?.initial;
    if(stale())throw Error('原稿已变化，请重新打开分镜工具。');
    const changedIds=new Set([...shots,...next.shots].filter(s=>!shots.includes(s)||!next.shots.includes(s)).map(s=>s.id));
    const checkLocks=()=>{
      const current=useStudioStore.getState().nodes;
      if(current.some(n=>n.id===node.id?n.lockedContent:n.shotLink?.script===node.id&&changedIds.has(n.shotLink.shot)&&(n.activeJobId||n.lockedContent)))
        throw Error('脚本或所选镜头已锁定，或正在生成，请稍后再试。');
    };
    checkLocks();
    try{await revisions(scope,{board,title:title+'前'})}catch{throw Error('本机备份失败，未改动原稿。请检查磁盘空间。')}
    if(stale())throw Error('操作期间原稿发生变化，请重新打开分镜工具。');
    checkLocks();
    setPrevBackup({shots,bible});setStory(next.story);setBible(next.bible);setMode(next.mode);
    setTargetSec(next.targetSec);setShotCount(next.shotCount);
    const view=next.shots.length?activeView:'script';
    setActiveView(view);
    syncData(next.shots,next.story,next.targetSec,next.shotCount,{bible:next.bible,activeView:view});
    pick([]);showTools(null);
    pushToast(title+'完成，原稿已备份','success');
  };
  const setSample=(index:number)=>{
    if(!examples[index])return;
    if(story.trim()&&!confirm('用示例替换输入区文字？已有分镜、角色和成片会保留。'))return;
    savePoint('载入示例前');
    const sample=examples[index][1];
    setMode(index===2?'ad':'script');setStory(sample);
    syncData(shots,sample);
  };
  const characterOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ value: string; label: string }> = [];
    for (const bc of bible?.characters || []) {
      const name = bc.name.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      opts.push({ value: name, label: `<Pic ${bc.slot}> ${name}` });
    }
    for (const c of characters) {
      const name = c.name.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      opts.push({ value: name, label: name });
    }
    return opts;
  }, [bible, characters]);

  const auditPillStyle = !auditReport
    ? 'border-white/10 bg-white/[0.04] text-zinc-400'
    : auditReport.score >= 92
      ? 'border-emerald-400/35 bg-emerald-500/[0.12] text-emerald-200 hover:bg-emerald-500/20'
      : auditReport.score >= 75
        ? 'border-sky-400/35 bg-sky-500/[0.12] text-sky-200 hover:bg-sky-500/20'
        : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25';

  // Reusable spacious Storyboard Table component (used in both `script` and `table` tabs)
  const renderStoryboardTable = (showSpawnInHeader = false) => (
    <div className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-white/[0.07] bg-[#161618]">
      {/* Slim Table Header Bar (includes compact 出片体检 pill + 思考过程 pill) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-2 text-[11.5px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-zinc-200 shrink-0">分镜表 ({shots.length} 镜)</span>
          <span className="text-zinc-500 shrink-0">
            {shots.reduce((a, b) => a + Number(b.duration || 5), 0)}s
          </span>

          {/* Compact Character & Style Lock Pill (jumps directly to the spacious Cast & Style view) */}
          <button
            type="button"
            onClick={() => switchView('cast')}
            className="flex items-center gap-1 rounded-full border border-indigo-400/30 bg-indigo-500/[0.12] px-2.5 py-0.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/[0.22] transition-colors shrink-0"
            title="点击查看或编辑全片角色外观、定妆提示词与场景光线设定"
          >
            <Users className="h-3 w-3 shrink-0" />
            <span>角色设定 ({bible?.characters?.length || 0})</span>
          </button>

          {/* Compact Quality Check Pill (出片体检) */}
          {shots.length > 0 && auditReport && (
            <div className="relative flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setAuditPopoverOpen((v) => !v);
                  setThinkingPopoverOpen(false);
                }}
                className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${auditPillStyle}`}
                title="点击查看出片前防踩坑检查明细"
              >
                {auditReport.errorCount > 0 ? (
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  规则检查
                  {auditReport.issues.length > 0 ? ` · ${auditReport.issues.length}项待修` : ''}
                </span>
                {auditing && <Loader2 className="h-2.5 w-2.5 animate-spin opacity-70" />}
              </button>
              {auditReport.issues.length > 0 && (
                <button
                  type="button"
                  disabled={agentBusy}
                  onClick={() => handleSendAgentMsg(auditReport.fixPrompt)}
                  className="rounded-full border border-violet-400/40 bg-violet-500/20 px-2 py-0.5 text-[10.5px] font-medium text-violet-100 hover:bg-violet-500/35 disabled:opacity-40"
                  title="让分镜Agent自动修复全部检查告警"
                >
                  ✨ 一键修
                </button>
              )}

              {/* Floating Audit Popover (zero vertical clutter when closed!) */}
              {auditPopoverOpen && (
                <div
                  className="absolute left-0 top-8 z-40 w-[460px] max-w-[80vw] overflow-hidden rounded-2xl border border-white/[0.12] bg-[#18181d]/[0.92] shadow-[0_20px_60px_rgba(0,0,0,0.75)] backdrop-blur-xl"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-white/[0.08] px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] font-medium text-white">
                      {auditReport.errorCount > 0 ? (
                        <ShieldAlert className="h-4 w-4 text-amber-300" />
                      ) : (
                        <ShieldCheck className="h-4 w-4 text-emerald-300" />
                      )}
                      <span>
                        文本和参数规则检查（通过 {auditReport.passedCount}/{auditReport.totalShots} 镜）
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAuditPopoverOpen(false)}
                      className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-[260px] divide-y divide-white/[0.06] overflow-y-auto px-3.5 py-2 text-[11px]">
                    {auditReport.issues.length === 0 ? (
                      <div className="py-4 text-center text-emerald-300">
                        规则检查未发现问题。画面、音色与表演效果需试渲确认。
                      </div>
                    ) : (
                      auditReport.issues.map((it) => (
                        <div key={it.id} className="flex items-start justify-between gap-2.5 py-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.2 text-[9.5px] font-semibold ${
                                  it.severity === 'error'
                                    ? 'bg-rose-500/25 text-rose-200'
                                    : 'bg-amber-500/20 text-amber-200'
                                }`}
                              >
                                {it.severity === 'error' ? '必改' : '建议'}
                              </span>
                              <span className="font-medium text-zinc-100">{it.title}</span>
                              {it.shotNumbers?.length > 0 && (
                                <span className="text-[10px] text-sky-300">#{it.shotNumbers.join(', #')}</span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-zinc-300">{it.detail}</div>
                            <div className="text-[10px] text-zinc-500">做法：{it.suggestion}</div>
                          </div>
                          {it.shotNumber && (
                            <button
                              type="button"
                              disabled={agentBusy}
                              onClick={() => {
                                const targetShot = shots.find((x) => x.shotNumber === it.shotNumber);
                                if (targetShot) handleRefineSingleShot(targetShot);
                              }}
                              className="shrink-0 rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                            >
                              修第 #{it.shotNumber} 镜
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {auditReport.issues.length > 0 && (
                    <div className="flex justify-end border-t border-white/[0.08] bg-black/25 px-3.5 py-2">
                      <button
                        type="button"
                        disabled={agentBusy}
                        onClick={() => handleSendAgentMsg(auditReport.fixPrompt)}
                        className="flex items-center gap-1.5 rounded-lg bg-violet-500/85 px-3 py-1 text-[11px] font-medium text-white hover:bg-violet-500 disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>让分镜Agent 一键全部修复</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Compact Director Thinking Pill */}
          {directorThinking && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setThinkingPopoverOpen((v) => !v);
                  setAuditPopoverOpen(false);
                }}
                className="flex items-center gap-1 rounded-full border border-violet-400/25 bg-violet-500/10 px-2.5 py-0.5 text-[10.5px] text-violet-200 hover:bg-violet-500/20"
              >
                <Brain className="h-3 w-3" />
                <span>导演构思</span>
              </button>
              {thinkingPopoverOpen && (
                <div
                  className="absolute left-0 top-8 z-40 w-[440px] max-w-[78vw] overflow-hidden rounded-2xl border border-violet-400/25 bg-[#181720]/[0.92] shadow-[0_20px_60px_rgba(0,0,0,0.75)] backdrop-blur-xl"
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-white/[0.08] px-3.5 py-2 text-[11.5px] text-violet-200">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Brain className="h-3.5 w-3.5" />
                      <span>导演构思记录 {breakdownProvider ? `· ${breakdownProvider}` : ''}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setThinkingPopoverOpen(false)}
                      className="rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-[240px] overflow-y-auto px-3.5 py-2.5 text-[11px] leading-relaxed text-violet-100/85 whitespace-pre-wrap select-text">
                    {directorThinking}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Table Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {prevBackup && (
            <button
              type="button"
              onClick={() => {
                restoreBackup();
                pushToast('已恢复上一版分镜', 'info');
              }}
              className="flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-500/[0.12] px-2 py-1 text-[10.5px] text-amber-200 hover:bg-amber-500/[0.22]"
            >
              <Undo2 className="h-3 w-3" />
              撤销
            </button>
          )}
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => handleExportDoc('xlsx')}
            className="flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/[0.12] px-2 py-1 text-[10.5px] text-emerald-200 hover:bg-emerald-500/[0.22] disabled:opacity-50"
          >
            {exportingFmt === 'xlsx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileSpreadsheet className="h-3 w-3" />}
            Excel
          </button>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => handleExportDoc('docx')}
            className="flex items-center gap-1 rounded-lg border border-sky-400/30 bg-sky-500/[0.12] px-2 py-1 text-[10.5px] text-sky-200 hover:bg-sky-500/[0.22] disabled:opacity-50"
          >
            {exportingFmt === 'docx' ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
            Word
          </button>
          <button
            type="button"
            disabled={exportingFmt !== null}
            onClick={() => handleExportDoc('pdf')}
            className="flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/[0.12] px-2 py-1 text-[10.5px] text-rose-200 hover:bg-rose-500/[0.22] disabled:opacity-50"
          >
            {exportingFmt === 'pdf' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
            PDF
          </button>
          {showSpawnInHeader&&<button type="button" className="rounded-lg bg-white/[0.07] px-2 py-1 text-[11px] hover:bg-white/[0.14]" onClick={()=>openComposer('manual')}>手写分镜</button>}
          <button
            type="button"
            onClick={addManualShot}
            className="flex items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.14]"
          >
            <Plus className="h-3 w-3" /> 新增镜头
          </button>
          {(showSpawnInHeader || (entry!=='script' && shots.length>0)) && (
            <button
              type="button"
              onClick={handleSpawnCanvas}
              className="flex items-center gap-1 rounded-lg bg-zinc-100 px-3 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-white"
            >
              <Wand2 className="h-3 w-3" /> 一键批量建节点 ({shots.length})
            </button>
          )}
        </div>
      </div>

      {/* Table Body */}
      <div className="flex-1 overflow-y-auto pb-16">
        {shots.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center text-[12.5px] text-zinc-500">
            <Film className="mb-2.5 h-8 w-8 text-zinc-700" />
            <div>{showSpawnInHeader?'点击「新增镜头」逐镜编辑，或用「手写分镜」批量录入':entry==='manual'?'预览并确认写入后，镜头会显示在这里':entry==='cast'?'选定出场角色，生成草稿后预览并写入分镜表':'输入故事后点击「AI 自动拆解分镜」，也可以用分镜 Agent 一起写'}</div>
            {entry==='script' && activeSkillObj && (
              <div className="mt-2 max-w-xl rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-1.5 text-[11px] text-zinc-400">
                当前题材模板：{activeSkillObj.name}
              </div>
            )}
          </div>
        ) : (
          <table className="story-shot-table w-full border-collapse text-left text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-[#1B1B1D] text-[10.5px] text-zinc-400">
              <tr className="border-b border-white/[0.07]">
                <th className="w-12 px-2.5 py-2">#</th>
                <th className="w-44 px-2 py-2">场景 / 景别 / 运镜</th>
                <th className="px-2 py-2">{simple?'画面与动作':'画面与 MiniMax H3 提示词（含首尾帧衔接）'}</th>
                <th className="w-52 px-2 py-2">{simple?'对白与声音':'对白 / 32kHz 音效'}</th>
                <th className="w-44 px-2 py-2">角色 / 模式</th>
                <th className="w-16 px-1.5 py-2">时长</th>
                <th className="w-16 px-2 py-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {shots.map((s, idx) => {
                const maxSeconds = ceilingFor(s);
                const duration = Number(s.duration || 5);
                const rowIssues = issuesByShot.get(s.shotNumber) || [];
                const hasErr = rowIssues.some((it) => it.severity === 'error');
                const hasWarn = rowIssues.length > 0 && !hasErr;
                const needsTransitionHint = s.recommendedMode === 'flf2v' && !s.transitionNote?.trim();
                return (
                  <tr key={s.id} className="hover:bg-white/[0.02]">
                    <td className="px-2.5 py-2.5 align-top">
                      <div className="flex flex-col items-center gap-1">
                        <div className="flex items-center gap-1">
                          <input type="checkbox" aria-label={'勾选第'+s.shotNumber+'镜'} className="accent-sky-400" checked={picked.includes(s.id)}
                            onChange={e=>pick(e.target.checked?[...picked,s.id]:picked.filter(id=>id!==s.id))}/>
                          <span className="font-semibold text-sky-400">#{s.shotNumber}</span>
                          {rowIssues.length > 0 && (
                            <span
                              title={rowIssues.map((it) => `[${it.title}] ${it.detail}`).join('\n')}
                              className={`h-2 w-2 rounded-full ${hasErr ? 'bg-rose-400' : 'bg-amber-400'}`}
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveShot(idx, -1)}
                            title="上移"
                            className="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200 disabled:opacity-25"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === shots.length - 1}
                            onClick={() => moveShot(idx, 1)}
                            title="下移"
                            className="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200 disabled:opacity-25"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 align-top space-y-1">
                      <input
                        value={s.location || ''}
                        onChange={(e) => updateShot(idx, { location: e.target.value })}
                        placeholder="所在场景名"
                        className="w-full rounded-md border border-indigo-400/20 bg-indigo-500/[0.07] px-2 py-1 text-[10.5px] text-indigo-100 placeholder-indigo-300/40 outline-none select-text"
                      />
                      <input
                        value={simple ? displayLens(s.scale) : s.scale}
                        onChange={(e) => updateShot(idx, { scale: e.target.value })}
                        placeholder="景别"
                        className="w-full rounded-md bg-white/[0.05] px-2 py-1 text-[10.5px] text-zinc-200 outline-none select-text"
                      />
                      <input
                        value={simple ? displayLens(s.camera) : s.camera}
                        onChange={(e) => updateShot(idx, { camera: e.target.value })}
                        placeholder="运镜"
                        className="w-full rounded-md bg-white/[0.05] px-2 py-1 text-[10.5px] text-zinc-400 outline-none select-text"
                      />
                    </td>
                    <td className="px-2 py-2.5 align-top space-y-1">
                      <textarea
                        rows={4}
                        aria-label={'第 '+s.shotNumber+' 镜'+(simple&&!s.manualPrompt?'画面与动作':'生成提示词')}
                        value={simple&&!s.manualPrompt?s.visual:s.h3Prompt}
                        onChange={(e) => updateShot(idx,simple&&!s.manualPrompt?{visual:e.target.value}:{h3Prompt:e.target.value})}
                        className={`w-full resize-none rounded-lg border p-2 text-[11px] leading-snug text-zinc-200 outline-none select-text ${
                          hasErr
                            ? 'border-rose-400/35 bg-rose-500/[0.05]'
                            : hasWarn
                              ? 'border-amber-400/25 bg-white/[0.04]'
                              : 'border-transparent bg-white/[0.04]'
                        }`}
                      />
                      {s.manualPrompt&&<small className="block text-amber-200">已手改提示词</small>}
                      {s.render&&Object.keys(s.render).length>0&&<button type="button" className="block text-sky-300" onClick={()=>openTools('batch',[s.id])}>
                        {[resolveRender(s,plan).label,s.render.aspect,s.render.tier].filter(Boolean).join(' · ')}</button>}
                      <input
                        value={s.transitionNote || ''}
                        onChange={(e) => updateShot(idx, { transitionNote: e.target.value })}
                        placeholder={
                          needsTransitionHint
                            ? '建议填写首尾帧姿态衔接（承接上镜 → 本镜收尾定格）'
                            : '转场 / 姿态衔接备注（可选）'
                        }
                        className={`w-full rounded-md px-2 py-1 text-[10px] outline-none select-text ${
                          needsTransitionHint
                            ? 'border border-amber-400/35 bg-amber-500/[0.08] text-amber-100 placeholder-amber-300/60'
                            : 'bg-white/[0.03] text-zinc-400 placeholder-zinc-600'
                        }`}
                      />
                    </td>
                    <td className="px-2 py-2.5 align-top">
                      <textarea
                        rows={5}
                        aria-label={'第 '+s.shotNumber+' 镜对白与声音'}
                        value={s.dialogueAudio}
                        onChange={(e) => updateShot(idx, { dialogueAudio: e.target.value })}
                        className="w-full resize-none rounded-lg bg-white/[0.04] p-2 text-[11px] leading-snug text-zinc-300 outline-none select-text"
                      />
                    </td>
                    <td className="px-2 py-2.5 align-top space-y-1.5">
                      <div className="flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[10.5px] text-zinc-200">
                        <Users className="h-3 w-3 text-sky-400 shrink-0" />
                        <select
                          aria-label={'分镜表角色 · 第 '+s.shotNumber+' 镜'}
                          value={s.character}
                          onChange={(e) => updateShot(idx, { character: e.target.value })}
                          className="w-full truncate bg-transparent outline-none"
                        >
                          {characterOptions.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-[#1e1e1f]">
                              {opt.label}
                            </option>
                          ))}
                          {!characterOptions.some((o) => o.value === s.character) && (
                            <option value={s.character} className="bg-[#1e1e1f]">
                              {s.character}
                            </option>
                          )}
                        </select>
                      </div>
                      <select
                        aria-label={'第 '+s.shotNumber+' 镜生成模式'}
                        value={s.recommendedMode}
                        onChange={(e) => updateShot(idx, { recommendedMode: e.target.value as VideoGenMode })}
                        className="w-full rounded-md bg-sky-500/15 px-2 py-1 text-[10.5px] text-sky-300 outline-none"
                      >
                        <option value="ref2va" className="bg-[#1e1e1f]">{simple?'多图锚点':'Ref2VA 多图锚点'}</option>
                        <option value="flf2v" className="bg-[#1e1e1f]">{simple?'首尾帧续接':'FLF2V 首尾帧续接'}</option>
                        <option value="i2v" className="bg-[#1e1e1f]">{simple?'首帧驱动':'I2V 首帧驱动'}</option>
                        <option value="t2v" className="bg-[#1e1e1f]">{simple?'文生视频':'T2V 文生视频'}</option>
                      </select>
                      <input
                        value={s.arc}
                        onChange={(e) => updateShot(idx, { arc: e.target.value })}
                        placeholder="剧情节点"
                        className="w-full rounded-md bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-400 outline-none select-text"
                      />
                    </td>
                    <td className="px-1.5 py-2.5 align-top">
                      <select
                        aria-label={'第 '+s.shotNumber+' 镜时长'}
                        value={duration}
                        onChange={(e) => updateShot(idx, { duration: Number(e.target.value) })}
                        className="w-full rounded-md bg-white/[0.06] px-1 py-1 text-[11px] text-zinc-100 outline-none"
                      >
                        {Array.from(new Set([...Array.from({length:maxSeconds},(_,i)=>i+1),duration]))
                          .sort((a, b) => a - b)
                          .map((d) => (
                            <option key={d} value={d} className="bg-[#1e1e1f]">
                              {d}s{d>maxSeconds?" · 超限":""}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="px-2 py-2.5 align-top">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          disabled={agentBusy}
                          onClick={() => handleRefineSingleShot(s)}
                          title="让分镜Agent 单独精修这一镜"
                          className="rounded-md bg-violet-500/15 p-1 text-violet-300 hover:bg-violet-500/30 hover:text-white disabled:opacity-40"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteShot(idx)}
                          title="删除此镜"
                          className="rounded-md p-1 text-zinc-500 hover:bg-white/[0.07] hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/[0.72] p-4 sm:p-5 backdrop-blur-sm"
      onMouseDown={() => {
        if (agentPaneOpen) {
          setAgentPaneOpen(false);
          return;
        }
        onClose();
      }}
    >
      <div
        className={`relative flex h-[88vh] w-full max-w-[1400px] flex-col rounded-[20px] libtv-glass overflow-hidden ${
          dragOverDoc ? 'ring-2 ring-sky-400/70' : ''
        }`}
        onMouseDown={(e) => {
          e.stopPropagation();
          if (auditPopoverOpen) setAuditPopoverOpen(false);
          if (thinkingPopoverOpen) setThinkingPopoverOpen(false);
          if (agentPaneOpen) setAgentPaneOpen(false);
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragOverDoc(true);
          }
        }}
        onDragLeave={() => setDragOverDoc(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverDoc(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleImportDocFile(f);
        }}
      >
        <input
          ref={docFileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,.docx,.pdf,.txt,.md"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportDocFile(f);
            e.target.value = '';
          }}
        />
        <input
          ref={skillFileInputRef}
          type="file"
          accept=".md,.txt,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleUploadSkill(f);
            e.target.value = '';
          }}
        />

        <div className="story-panel-header flex items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[14px] font-medium text-white">{node.title}</span>
              {isLegacy ? (
                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-white/10 text-zinc-400">旧版 Beta</span>
              ) : (
                <NewBadge />
              )}
            </div>

            {!isLegacy && (
              <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-black/35 p-0.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => switchView('script')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-colors ${
                    activeView === 'script'
                      ? 'bg-white/[0.12] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <AlignLeft className="h-3.5 w-3.5" />
                  <span>剧本拆镜</span>
                </button>
                {activeView==='preview'&&<button className="rounded-lg px-2 py-1 text-sky-300" onClick={()=>setAgentPaneOpen(v=>!v)}>{agentBusy?'思考中…':'分镜Agent'}</button>}
                <button className={'rounded-lg px-3 py-1 '+(activeView==='preview'?'bg-sky-500/20 text-sky-200':'text-zinc-400')} disabled={!shots.length} onClick={()=>switchView('preview')}>分镜预演</button>
                <button
                  type="button"
                  onClick={() => switchView('cast')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-colors ${
                    activeView === 'cast'
                      ? 'bg-white/[0.12] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  <span>角色与画风</span>
                  {(bible?.characters?.length || 0) > 0 && (
                    <span className="rounded-full bg-indigo-500/30 px-1.5 py-0.2 text-[10px] text-indigo-200">
                      {bible?.characters?.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => switchView('table')}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-colors ${
                    activeView === 'table'
                      ? 'bg-white/[0.12] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span>纯分镜表</span>
                  {shots.length > 0 && (
                    <span className="rounded-full bg-sky-500/25 px-1.5 py-0.2 text-[10px] text-sky-200">
                      {shots.length}
                    </span>
                  )}
                </button>
              </div>
            )}

            {importedBadge && (
              <span className="hidden md:inline-block rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-200 shrink-0">
                {importedBadge}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isLegacy && (
              <>
                {inEditor&&<button type="button" className="story-agent-toggle" aria-expanded={agentPaneOpen}
                  onMouseDown={e=>e.stopPropagation()} onClick={()=>setAgentPaneOpen(v=>!v)}>
                  <span className={`agent-orb h-3.5 w-3.5 ${agentBusy?'animate-pulse':''}`} />
                  {agentBusy?'分镜Agent 思考中…':'分镜Agent'}
                </button>}
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={openApiConfigTab}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    isApiConnected
                      ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                      : 'border-amber-400/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                  }`}
                  title="配置大模型 API（DeepSeek V4.1 / 通义千问 / 豆包 / OpenAI 等）"
                >
                  <Plug className="h-3.5 w-3.5" />
                  <span>
                    {isApiConnected ? `API 已连 · ${(llmConfig?.model || cfgModel).slice(0, 14)}` : '连接 API'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={importingDoc}
                  onClick={() => docFileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11.5px] text-zinc-200 hover:bg-white/[0.1] disabled:opacity-50"
                  title="导入 .xlsx / .docx / .pdf / .md 剧本或分镜表（也可直接拖入窗口）"
                >
                  {importingDoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                  <span>{importingDoc ? '解析中…' : '导入文档'}</span>
                </button>
              </>
            )}
            <button type="button" aria-label="关闭脚本生成器" onClick={onClose} className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.08] hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {!isLegacy&&<div className="story-bar">
          {activeView!=='cast'&&<div className="story-switch">{[true,false].map(v=><button key={String(v)} type="button" aria-pressed={simple===v}
            onClick={()=>{simplify(v);writeLocal('qiyu.story.simple.v1',v)}}>{v?'简易':'专业'}</button>)}</div>}
          <span className="story-next">{activeView==='preview'&&shots.length?'核对镜头后同步到画布，勾选镜头可局部调整':
            activeView==='cast'?'确认人物和场景，已有参考图会优先复用':activeView==='table'?'勾选左侧镜号，可统一修改参数或局部重写':
            entry==='cast'?'选择出场人物和场景，再生成草稿':entry==='manual'?'填写镜头，预览后再追加':
            shots.length?'核对分镜后批量建节点，不会自动渲染':story.trim()?'设置时长和镜数，再拆解分镜':'写下故事，或选择示例开始'}</span>
          {inEditor&&entry==='script'&&<select aria-label="载入示例" value="" onChange={e=>setSample(Number(e.target.value))}>
            <option value="" disabled>示例剧本</option>{examples.map(([name],i)=><option key={name} value={i}>{name}</option>)}</select>}
          {shots.length>0&&activeView!=='preview'&&activeView!=='cast'&&<>
            <button onClick={()=>openTools('batch')}>批量编辑{picked.length?' ('+picked.length+')':''}</button>
            <button onClick={()=>openTools('rewrite')}>局部重写</button>
          </>}
          {!!shots.length&&<><button onClick={()=>openTools('check')}>连续性检查</button>
          <button onClick={()=>openTools('cost')}>开拍预估</button></>}
          <button onClick={()=>openTools('history')}>版本记录</button>
        </div>}
        {/* Main Content Area — 100% Full Width! */}
        {isLegacy ? (
          <div className="flex flex-1 flex-col gap-3 p-5">
            <div className="flex items-center justify-between text-[12px] text-zinc-400">
              <span>自由文本剧本模式（旧版兼容）— 可直接作为上游文本输入给图片/视频节点</span>
              <button
                type="button"
                onClick={() =>
                  updateNode(node.id, {
                    kind: 'script',
                    scriptData: { story: node.text || '', targetDurationSec: 60, shotCount: 6, shots: [], activeView: 'script' },
                  })
                }
                className="rounded-lg bg-sky-500/20 px-3 py-1 text-sky-300 hover:bg-sky-500/30"
              >
                升级为「脚本 NEW」结构化分镜
              </button>
            </div>
            <textarea
              value={node.text || ''}
              onChange={(e) => updateNode(node.id, { text: e.target.value })}
              placeholder="在此自由撰写剧本、对白与场次说明..."
              className="flex-1 resize-none rounded-2xl border border-white/[0.08] bg-[#161618] p-4 text-[13.5px] leading-relaxed text-zinc-100 outline-none select-text"
            />
          </div>
        ) : activeView === 'cast' ? (
          /* TAB 2: Dedicated Spacious Character, Visual Style & Location Lock View */
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5 pb-20">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#171719] px-4 py-3">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 text-[13px] font-medium text-white">
                  <Palette className="h-4 w-4 text-indigo-300" />
                  <span>角色与画风锁定</span>
                </div>
                <div className="text-[11.5px] text-zinc-400">
                  「一键批量建节点」会为角色和场景分别建图，按分镜关联。同名场景共用一张图，已有参考图直接复用。建节点不会自动开始渲染。
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={importFromCharacterLibrary}
                  className="rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.1]"
                >
                  从角色库导入
                </button>
                <button
                  type="button"
                  disabled={agentBusy}
                  onClick={() =>
                    handleSendAgentMsg(
                      '请根据当前故事大纲，帮我生成或完善「角色与画风锁定 (bible)」，包括全片视觉风格、色调、声音基调、每位出场角色的 <Picture N> 不可变外观与定妆生图提示词、以及主要场景光线。'
                    )
                  }
                  className="flex items-center gap-1.5 rounded-xl border border-violet-400/35 bg-violet-500/15 px-3 py-1.5 text-[11.5px] text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>AI 生成角色与场景设定</span>
                </button>
                <button
                  type="button"
                  disabled={breaking}
                  onClick={() => openComposer('cast')}
                  className="flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
                >
                  {breaking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                  <span>{breaking ? '生成分镜中…' : '按这些角色生成分镜 →'}</span>
                </button>
              </div>
            </div>

<AdvancedOptions area="story-style" label="全片风格" summary={`画风、色调与声音 · 已设置 ${[effectiveBible.visualStyle,effectiveBible.colorPalette,effectiveBible.audioTone].filter(x=>x?.trim()).length} / 3`}>
            {/* Global Style Row */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="rounded-2xl border border-white/[0.07] bg-[#171719] p-3.5">
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">全片画风与镜头质感</div>
                <input
                  value={effectiveBible.visualStyle || ''}
                  onChange={(e) => updateBible({ ...effectiveBible, visualStyle: e.target.value })}
                  placeholder="如：35mm 变形宽银幕电影实拍，自然浅景深"
                  className="w-full rounded-xl border border-white/[0.08] bg-black/35 px-3 py-2 text-[12px] text-zinc-100 outline-none focus:border-indigo-400/50 select-text"
                />
              </label>
              <label className="rounded-2xl border border-white/[0.07] bg-[#171719] p-3.5">
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">全片色彩与影调</div>
                <input
                  value={effectiveBible.colorPalette || ''}
                  onChange={(e) => updateBible({ ...effectiveBible, colorPalette: e.target.value })}
                  placeholder="如：电影青橙冷暖反差，暗部细节干净"
                  className="w-full rounded-xl border border-white/[0.08] bg-black/35 px-3 py-2 text-[12px] text-zinc-100 outline-none focus:border-indigo-400/50 select-text"
                />
              </label>
              <label className="rounded-2xl border border-white/[0.07] bg-[#171719] p-3.5">
                <div className="mb-1.5 text-[11px] font-medium text-zinc-400">全片音效与配乐基调</div>
                <input
                  value={effectiveBible.audioTone || ''}
                  onChange={(e) => updateBible({ ...effectiveBible, audioTone: e.target.value })}
                  placeholder="如：32kHz 立体声环境雨声、材质拟音与克制弦乐"
                  className="w-full rounded-xl border border-white/[0.08] bg-black/35 px-3 py-2 text-[12px] text-zinc-100 outline-none focus:border-indigo-400/50 select-text"
                />
              </label>
            </div>
</AdvancedOptions>

            {/* Characters + Locations 2-Column Layout */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Characters */}
              <div className="lg:col-span-7 flex flex-col rounded-2xl border border-white/[0.07] bg-[#161618] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-100">
                    <Users className="h-4 w-4 text-sky-400" />
                    <span>出场角色锁定 ({effectiveBible.characters.length})</span>
                    <span className="text-[11px] font-normal text-zinc-500">按出场角色关联定妆图，同名角色共用</span>
                  </div>
                  <button
                    type="button"
                    onClick={addBibleCharacter}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.15]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 添加角色
                  </button>
                </div>

                <div className="space-y-2.5">
                  {effectiveBible.characters.map((ch, idx) => (
                    <div key={idx} className="rounded-xl border border-white/[0.07] bg-black/25 p-3 space-y-2">
                      {imagePicker(ch.referenceUrl,v=>updateBibleCharacter(idx,{referenceUrl:v}),'角色定妆图')}
                      <div className="flex flex-wrap gap-1">
                        {ch.referenceUrl&&<img className="h-12 w-12 rounded object-cover" src={ch.referenceUrl} alt={ch.name}/>}
                        {ch.variants?.map((v,j)=><button className="rounded bg-sky-900/40 p-2 text-xs" key={j} onClick={()=>updateBibleCharacter(idx,{referenceUrl:v.url})}>{v.label}</button>)}
                        {ch.referenceUrl&&<button className="p-2 text-xs text-sky-200" onClick={()=>{const label=window.prompt('造型名称，例如 少年 · 冬装 · 侧面')?.trim();if(label)updateBibleCharacter(idx,{variants:[...(ch.variants||[]),{label,url:ch.referenceUrl!}]})}}>保存造型</button>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-sky-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
                          &lt;Picture {ch.slot}&gt;
                        </span>
                        <input
                          value={ch.name}
                          onChange={(e) => updateBibleCharacter(idx, { name: e.target.value })}
                          placeholder="角色名"
                          className="w-36 rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-1 text-[12px] font-medium text-white outline-none select-text"
                        />
                        <input
                          value={ch.voiceHint || ''}
                          onChange={(e) => updateBibleCharacter(idx, { voiceHint: e.target.value })}
                          placeholder="声线语气（如：清冷克制女声）"
                          className="flex-1 rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-1 text-[11.5px] text-zinc-300 outline-none select-text"
                        />
                        <button
                          type="button"
                          onClick={() => removeBibleCharacter(idx)}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-rose-400"
                          title="删除角色"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <input
                        value={ch.appearanceLock}
                        onChange={(e) => updateBibleCharacter(idx, { appearanceLock: e.target.value })}
                        placeholder="外观锁定（年龄、发型发色、唯一标志性衣服与配饰）"
                        className="w-full rounded-lg border border-white/[0.07] bg-black/35 px-2.5 py-1.5 text-[11.5px] text-zinc-200 outline-none select-text"
                      />
                      <textarea
                        rows={2}
                        value={ch.anchorPrompt}
                        onChange={(e) => updateBibleCharacter(idx, { anchorPrompt: e.target.value })}
                        placeholder="角色定妆图生图提示词（一键建节点时自动填入对应图片节点）"
                        className="w-full resize-none rounded-lg border border-white/[0.07] bg-black/35 px-2.5 py-1.5 text-[11px] text-zinc-300 outline-none select-text"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Locations */}
              <div className="lg:col-span-5 flex flex-col rounded-2xl border border-white/[0.07] bg-[#161618] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-100">
                    <MapPin className="h-4 w-4 text-emerald-400" />
                    <span>主要场景与光线 ({effectiveBible.locations.length})</span>
                  </div>
                  <button
                    type="button"
                    onClick={addBibleLocation}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.15]"
                  >
                    <Plus className="h-3.5 w-3.5" /> 添加场景
                  </button>
                </div>

                <div className="space-y-2.5">
                  {effectiveBible.locations.map((loc, idx) => (
                    <div key={idx} className="rounded-xl border border-white/[0.07] bg-black/25 p-3 space-y-2">
                      {imagePicker(loc.referenceUrl,v=>updateBibleLocation(idx,{referenceUrl:v}),'场景参考图')}
                      <div className="flex items-center gap-2">
                        <input
                          value={loc.name}
                          onChange={(e) => updateBibleLocation(idx, { name: e.target.value })}
                          placeholder="场景名称（如：雨夜旧巷）"
                          className="flex-1 rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-1 text-[12px] font-medium text-white outline-none select-text"
                        />
                        <button
                          type="button"
                          onClick={() => removeBibleLocation(idx)}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-rose-400"
                          title="删除场景"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <input
                        value={loc.lighting}
                        onChange={(e) => updateBibleLocation(idx, { lighting: e.target.value })}
                        placeholder="光线方向与色温（如：冷蓝霓虹背光 + 暖街灯侧光）"
                        className="w-full rounded-lg border border-white/[0.07] bg-black/35 px-2.5 py-1.5 text-[11.5px] text-zinc-200 outline-none select-text"
                      />
                      <input
                        value={loc.atmosphere}
                        onChange={(e) => updateBibleLocation(idx, { atmosphere: e.target.value })}
                        placeholder="环境材质与氛围（如：湿润青石板反光、细雨薄雾）"
                        className="w-full rounded-lg border border-white/[0.07] bg-black/35 px-2.5 py-1.5 text-[11.5px] text-zinc-300 outline-none select-text"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : activeView === 'preview'&&shots.length ? (
          <StoryPreview key={jumpKey} simple={simple} openTools={openTools} onPick={selectPreview} plan={plan} initialIndex={previewStart} useContext={useContext} useCuts={shot=>h3MultiShot&&localShot(shot)} shots={shots} story={story} scriptId={node.id} bible={bible} report={auditReport} limit={limit} limits={shotLimits} aspect={aspect} settings={viewSettings}
            guide={breakdownProvider||(usedFallback?'离线拆解':'手动分镜')}
            update={updateShot} refine={handleRefineSingleShot} remove={deleteShot} sync={spawn}
            undo={prevBackup?restoreBackup:undefined}
            reorder={(a,b)=>{const list=[...shots];if(!list[a]||a===b)return;setPrevBackup({shots,bible});list.splice(b,0,list.splice(a,1)[0]);syncData(renumberShots(list))}}/>
        ) : activeView === 'table' ? (
          /* TAB 3: Distraction-Free Full-Height Storyboard Editor */
          <div className="flex flex-1 flex-col overflow-hidden p-4">
            {viewSettings}{renderStoryboardTable(true)}
          </div>
        ) : null}
        {/* Keep unfinished inputs while checking the cast, table or preview. Only mount one shot table. */}
        {(inEditor||visited.cast||visited.manual)&&(
          <div className="story-workspace" hidden={!inEditor}>
            <div className="story-entries" role="tablist" aria-label="分镜创作方式">
              {entryPoints.map(({id,label,detail,icon:Icon},index)=>(
                <button type="button" key={id} id={entryId+'-'+id} role="tab" aria-selected={entry===id}
                  aria-controls={entryId+'-panel-'+id} tabIndex={entry===id?0:-1} aria-label={label}
                  disabled={id!=='script'&&busyWithScript}
                  onKeyDown={e=>{
                    const step=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;
                    if(!step&&e.key!=='Home'&&e.key!=='End')return;
                    e.preventDefault();e.stopPropagation();
                    const options=entryPoints.length;
                    const idx=e.key==='Home'?0:e.key==='End'?options-1:(index+step+options)%options;
                    const next=entryPoints[idx].id;
                    const target=document.getElementById(entryId+'-'+next);
                    if(!target?.matches(':disabled')){selectEntry(next);target?.focus()}
                  }}
                  onClick={()=>selectEntry(id)}>
                  <Icon className="story-entry-icon" aria-hidden="true" strokeWidth={1.65}/>
                  <span><strong>{label}</strong><small>{detail}</small></span>
                  {entry===id&&<CheckCircle2 className="story-entry-check" size={16} aria-hidden="true"/>}
                </button>
              ))}
            </div>
            <div id={entryId+'-panel-script'} role="tabpanel" aria-labelledby={entryId+'-script'} hidden={entry!=='script'} className="story-entry-panel">
              <div className="story-entry-editor">
                <div className="story-script-modes">
                  <div className="flex flex-wrap gap-1">{Object.entries({idea:'一句话创意',script:'完整剧本',table:'已有分镜表',ad:'产品广告'}).map(([k,v])=><button type="button" key={k} aria-pressed={k===mode} onClick={()=>{setMode(k);if(k==='table'&&!shots.length)pushToast('点击上方导入文档，保留原镜号和时长','info')}}>{v}</button>)}</div>
                  <span title="支持拖拽 .xlsx / .docx / .pdf / .md 进窗口">支持拖入剧本或分镜表</span>
                </div>
                {recovered&&<div className="story-recover"><span>本机另有一份剧本草稿 · {recovered.slice(0,28)}</span>
                  <button type="button" onClick={()=>{savePoint('恢复草稿前');setStory(recovered);syncData(shots,recovered);offer(null)}}>恢复草稿</button>
                  <button type="button" onClick={()=>{writeLocal(scope+'.script',story);offer(null)}}>保留当前</button></div>}
                {storyCache.failed&&<small role="alert">本机草稿保存失败，请保存工程。</small>}
                <textarea
                  aria-label="故事大纲 / 剧本输入"
                  rows={3}
                  value={story}
                  onChange={(e) => {
                    const val = e.target.value;
                    if(recovered)offer(null);
                    setStory(val);
                    syncData(shots, val, targetSec, shotCount);
                  }}
                  placeholder={mode==='table'?'将分镜表拖入窗口，或点击右上角「导入文档」':mode==='idea'?'用一句话写下故事的起点…':mode==='ad'?'描述产品、受众和想要展示的卖点…':'在这里输入剧本，或将文档直接拖入窗口…'}
                  className="story-entry-text"
                />
              </div>

              <div className="story-entry-settings">
                {simple&&<div className="story-basic">
                  <div><strong>生成设置</strong><AdvancedToggle {...scriptParams} label="剧本生成" /></div>
                  <p>{available.find(m=>m.id===preset)?.label||(preset?'原渠道不可用':'本地 H3 / 保留已选模型')} · {aspect} · {tier} · 单镜 ≤ {limit} 秒</p>
                  <p>{isApiConnected?'当前编剧模型 · '+llmConfig?.model+'，调用可能计费':'优先使用本地编剧模型，不可用时使用离线规则'}</p>
                </div>}
                <div className="story-advanced" hidden={simple && !scriptParams.open}>
                {/* Director Skill Picker */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">题材与导演模板</span>
                    <button
                      type="button"
                      disabled={uploadingSkill}
                      onClick={() => skillFileInputRef.current?.click()}
                      className="flex items-center gap-1 text-[10.5px] text-sky-300 hover:text-sky-200 disabled:opacity-50"
                    >
                      {uploadingSkill ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                      <span>上传模板</span>
                    </button>
                  </div>
                  <select
                    value={selectedSkillId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedSkillId(val);
                      syncData(shots, story, targetSec, shotCount, { selectedSkillId: val });
                    }}
                    className="w-full rounded-xl border border-white/[0.1] bg-[#222227] px-2.5 py-1.5 text-[11.5px] text-zinc-100 outline-none"
                  >
                    {storyboardSkills.length > 0 && (
                      <optgroup label="分镜导演模板" className="bg-[#1b1b20]">
                        {storyboardSkills.map((sk) => (
                          <option key={sk.id} value={sk.id} className="bg-[#1b1b20]">
                            {sk.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {otherSkills.length > 0 && (
                      <optgroup label="其它自定义模板" className="bg-[#1b1b20]">
                        {otherSkills.map((sk) => (
                          <option key={sk.id} value={sk.id} className="bg-[#1b1b20]">
                            {sk.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="none" className="bg-[#1b1b20]">
                      通用基础模式（不挂载专项模板）
                    </option>
                  </select>
                </div>

                {selectedSkillId==='storyboard_cinematic_screenwriter'&&<div className="space-y-2 text-[11px] text-zinc-400">
                  <div>编剧共创 · 分阶段讨论，草稿只发到对话。也可以直接拆镜。</div>
                  <div className="flex flex-wrap gap-1">
                    {[
                      ['破题','先问我至多三个影响剧情走向的关键问题。'],
                      ['剧情梗概','结合已确认的内容，写出主角目标、阻力、转折和结尾，按时长分配情节。'],
                      ['纯台词','根据上文梗概，按人物分别写出纯台词稿，口语自然，保留原文指定台词。'],
                      ['导演稿','根据上文写完整导演稿，保留台词，注明场景、走位、视线、声音和所需的角色与场景参考图。']
                    ].map(([name,task])=><button type="button" key={name} disabled={agentBusy}
                      className="rounded-lg bg-sky-400/10 text-sky-200 px-2 py-1 hover:bg-sky-400/20"
                      onClick={()=>handleSendAgentMsg('【编剧草稿】'+task+' 只在 reply 中给出本阶段内容，operation 选 none。',undefined,true)}>{name}</button>)}
                    <button type="button" className="rounded-lg bg-white/10 px-2 py-1 text-zinc-100" disabled={agentBusy}
                      onClick={()=>handleSendAgentMsg('按已确认的导演稿和台词生成完整分镜及角色场景设定，保留原稿，使用 replace_all。',undefined,false)}>导演稿转分镜</button>
                  </div>
                </div>}
                {inEditor&&entry==='script'&&settings}
                <div className="text-xs text-zinc-400">{isApiConnected?'文字模型 · '+llmConfig?.model:'未配置文字 API · 优先本地模型，失败后使用离线规则'} · 每镜 ≤ {limit}s</div>
                </div>
                {/* Duration + Count */}
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <label className="block">
                    <span className="text-zinc-400">目标成片时长</span>
                    <select
                      value={targetSec}
                      onChange={(e) => {
                        const sec = Number(e.target.value);
                        setTargetSec(sec);
                        setShotCount(Math.min(120, Math.max(4, Math.round(sec / 5))));
                      }}
                      className="mt-0.5 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2 py-1.5 text-zinc-100 outline-none"
                    >
                      {![20, 30, 60, 120, 180].includes(targetSec) && (
                        <option value={targetSec}>{targetSec} 秒 (当前总计)</option>
                      )}
                      <option value={20}>20 秒 (4 镜样片)</option>
                      <option value={30}>30 秒 (6 镜短片)</option>
                      <option value={60}>1 分钟 (12 镜完整)</option>
                      <option value={120}>2 分钟 (24 镜长剧)</option>
                      <option value={180}>3 分钟 (36 镜微电影)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-zinc-400">拆解镜头数</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={shotCount}
                      onChange={(e) => setShotCount(Math.max(1, Math.min(120, Math.round(Number(e.target.value)) || 1)))}
                      className="mt-0.5 w-full rounded-xl border border-white/[0.08] bg-[#222225] px-2.5 py-1.5 text-zinc-100 outline-none select-text"
                    />
                  </label>
                </div>

                {/* Actions */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={breaking}
                    onClick={handleBreakdown}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-[12px] disabled:opacity-50 ${
                      shots.length === 0
                        ? 'bg-sky-300 font-semibold text-zinc-950 hover:bg-sky-200'
                        : 'bg-sky-500/20 border border-sky-400/40 font-medium text-sky-200 hover:bg-sky-500/30 hover:text-white'
                    }`}
                  >
                    {breaking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    <span>{breaking ? 'AI 拆镜中…' : mode==='table'?'打开预演':'AI 自动拆解分镜'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!shots.length}
                    onClick={handleSpawnCanvas}
                    className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-1.5 text-[12px] font-semibold disabled:opacity-40 ${
                      shots.length > 0
                        ? 'bg-zinc-100 text-zinc-950 hover:bg-white'
                        : 'border border-white/10 bg-white/[0.05] text-zinc-400'
                    }`}
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>一键批量建节点 ({shots.length})</span>
                  </button>
                </div>
              </div>
            </div>

            {(['cast','manual'] as const).map(kind=>(
              <div id={entryId+'-panel-'+kind} key={kind} role="tabpanel" aria-labelledby={entryId+'-'+kind}
                hidden={entry!==kind} className="story-entry-panel">
                {visited[kind]&&<ShotComposer kind={kind} bible={bible} library={characters} shots={shots}
                  seconds={targetSec} count={shotCount} limit={limit} h3Context={h3Context&&allowH3(preset)}
                  connected={isApiConnected} localKey={scope+'.'+kind} images={images}
                  h3MultiShot={h3MultiShot&&allowH3(preset)} embedded={{settings:inEditor&&entry===kind&&!simple&&settings,busy:busyWithScript,simple}}
                  onApply={draft=>appendDraft(draft,node.scriptData,kind)}/>}
              </div>
            ))}
            {entry==='script'&&usedFallback && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="truncate">
                    当前使用离线基础模板{fallbackReason ? `（${fallbackReason}）` : ''} — 连接大模型 API 解锁真实思考拆镜。
                  </span>
                </div>
                <button
                  type="button"
                  onClick={openApiConfigTab}
                  className="shrink-0 rounded-lg border border-amber-300/45 bg-amber-400/20 px-2 py-0.5 text-[10.5px] font-medium text-amber-100 hover:bg-amber-400/30"
                >
                  连接 API →
                </button>
              </div>
            )}

            {inEditor&&renderStoryboardTable(false)}
          </div>
        )}

        {tools&&<StoryTools start={tools.page} ids={tools.ids} board={board} scope={scope} plan={plan} jobs={jobs}
          library={characters} skill={selectedSkillId} close={()=>showTools(null)} apply={applyBoard}
          jump={i=>{showTools(null);switchView('preview');setPreviewStart(i);remount(x=>x+1)}}/>}
        {composer&&<ShotComposer connected={isApiConnected} localKey={scope+'.dialog.'+composer.kind} images={images} kind={composer.kind} bible={bible} library={characters} shots={shots}
          seconds={targetSec} count={shotCount} limit={limit} h3Context={h3Context&&allowH3(preset)}
          h3MultiShot={h3MultiShot&&allowH3(preset)} onApply={draft=>appendDraft(draft,composer.initial)} onClose={()=>setComposer(null)}/>}
        {/* Floating Overlay Storyboard Agent Drawer (only shown when user opens it — zero layout squeeze!) */}
        {!isLegacy && agentPaneOpen && (
          <aside
            className="absolute right-5 bottom-[72px] top-[62px] z-30 flex w-[400px] max-w-[calc(100%-2.5rem)] flex-col overflow-hidden rounded-2xl border border-white/[0.11] bg-[#141418]/[0.92] shadow-[0_24px_70px_rgba(0,0,0,0.78)] backdrop-blur-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {/* Sub-header tabs */}
            <div className="flex items-center justify-between border-b border-white/[0.07] px-3 py-2.5">
              <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] p-0.5">
                <button
                  type="button"
                  onClick={() => setAgentTab('chat')}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    agentTab === 'chat'
                      ? 'bg-violet-500/25 text-violet-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span>导演对话</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAgentTab('api')}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    agentTab === 'api'
                      ? 'bg-sky-500/25 text-sky-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Plug className="h-3.5 w-3.5" />
                  <span>连接 API</span>
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isApiConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center gap-1">
                {agentTab === 'chat' && agentMessages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const reset = [AGENT_WELCOME_MSG];
                      setAgentMessages(reset);
                      syncData(shots, story, targetSec, shotCount, { agentHistory: reset });
                    }}
                    title="清空对话"
                    className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAgentPaneOpen(false)}
                  title="收起分镜Agent"
                  className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {agentTab === 'api' ? (
              <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-[12px]">
                <div className="rounded-2xl border border-white/[0.08] bg-black/35 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-white">连接外部大模型 API（OpenAI 兼容）</span>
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
                  <div className="text-[10.5px] leading-relaxed text-zinc-400">
                    保存后将同时驱动自动拆镜、分镜Agent 与画布创作Agent。
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {SCRIPT_LLM_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setCfgEnabled(true);
                          setCfgProvider(p.providerName);
                          setCfgBaseUrl(p.baseUrl);
                          setCfgModel(p.model);
                          setApiTestResult(null);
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
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-400">
                        <span>API Key（仅存本机后端）</span>
                        {llmConfig?.hasApiKey && (
                          <button
                            type="button"
                            onClick={() => handleSaveApiConfig(true)}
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
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11.5px] text-white outline-none focus:border-sky-400/60 select-text"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[10.5px] text-zinc-400">
                        <span>模型名称 Model</span>
                        <button
                          type="button"
                          disabled={fetchingModels}
                          onClick={handleFetchRemoteModels}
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
                        className="w-full rounded-lg border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-sky-400/60 select-text"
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

                  {apiTestResult && (
                    <div
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                        apiTestResult.ok ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
                      }`}
                    >
                      {apiTestResult.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="break-words">{apiTestResult.msg}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={testingApi}
                      onClick={handleTestApiConfig}
                      className="rounded-lg border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11.5px] text-zinc-200 hover:bg-white/[0.12] disabled:opacity-50"
                    >
                      {testingApi ? '测试中…' : '测试连接'}
                    </button>
                    <button
                      type="button"
                      disabled={savingApi}
                      onClick={() => handleSaveApiConfig(false)}
                      className="rounded-lg bg-sky-500 px-3.5 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      {savingApi ? '保存中…' : '保存并生效'}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="border-b border-white/[0.06] px-3 py-2 space-y-2">
                  {activeSkillObj && (
                    <div className="flex items-center justify-between gap-1.5 rounded-lg border border-violet-400/20 bg-violet-500/[0.08] px-2 py-1 text-[10.5px] text-violet-200">
                      <span className="truncate">模板：{activeSkillObj.name}</span>
                      <span className="shrink-0 text-[9.5px] text-violet-300/75">流式思考</span>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {[
                      {
                        label: '按剧本深度拆镜',
                        prompt:
                          '请按当前模板先统一角色与画风设定，再拆解完整高质量分镜表与 MiniMax H3 三段式提示词。',
                      },
                      {
                        label: '优化景别与防崩',
                        prompt:
                          '请审阅现有全部镜头，优化景别交替节奏、压缩过载动作、补全首尾帧衔接并清除所有否定词。',
                      },
                      {
                        label: '补齐对白与音效',
                        prompt: '请为每个镜头补全更沉浸的中文对白、空间环境声与 32kHz 材质拟音。',
                      },
                      {
                        label: '强化开场与高潮',
                        prompt: '请强化第 1 镜的视觉钩子以及中后段高潮情绪与特写张力。',
                      },
                    ].map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        disabled={agentBusy}
                        onClick={() => handleSendAgentMsg(q.prompt)}
                        className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-300 hover:border-violet-400/45 hover:bg-violet-500/15 hover:text-white disabled:opacity-40"
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                  <label className="flex cursor-pointer items-center justify-between text-[10.5px] text-zinc-400">
                    <span>{selectedSkillId==='storyboard_cinematic_screenwriter'?'编剧共创须手动应用分镜':'AI 生成后自动同步到分镜表'}</span>
                    <input
                      type="checkbox"
                      disabled={selectedSkillId==='storyboard_cinematic_screenwriter'}
                      checked={selectedSkillId!=='storyboard_cinematic_screenwriter'&&autoApplyAgent}
                      onChange={(e) => setAutoApplyAgent(e.target.checked)}
                      className="accent-violet-400"
                    />
                  </label>
                </div>

                {/* Chat Message Feed */}
                <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3 text-[12px]">
                  {agentMessages.map((m) => {
                    const thinkOpen = !collapsedAgentThink[m.id];
                    const hasApplyable =
                      (m.operation === 'replace_all' && (m.shots?.length || 0) > 0) ||
                      (m.operation === 'append_shots' && (m.shots?.length || 0) > 0) ||
                      (m.operation === 'patch_shots' && (m.patches?.length || 0) > 0) ||
                      Boolean(m.updatedStory) ||
                      Boolean(m.bible);
                    return (
                      <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                        {m.role === 'assistant' && m.thinking && (
                          <div className="mb-1.5 w-[96%] overflow-hidden rounded-xl border border-violet-400/20 bg-violet-500/[0.07]">
                            <button
                              type="button"
                              onClick={() =>
                                setCollapsedAgentThink((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                              }
                              className="flex w-full items-center justify-between px-2.5 py-1 text-[10.5px] text-violet-200 hover:bg-violet-500/10"
                            >
                              <span className="flex items-center gap-1 font-medium">
                                <Brain className="h-3 w-3 text-violet-300" />
                                <span>导演思考过程</span>
                              </span>
                              {thinkOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                            </button>
                            {thinkOpen && (
                              <div className="max-h-[145px] overflow-y-auto border-t border-violet-400/15 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-violet-100/80 whitespace-pre-wrap select-text">
                                {m.thinking}
                              </div>
                            )}
                          </div>
                        )}

                        <div
                          className={`max-w-[96%] whitespace-pre-wrap rounded-2xl px-3 py-2 leading-relaxed select-text ${
                            m.role === 'user'
                              ? 'border border-sky-400/25 bg-sky-500/20 text-sky-100'
                              : 'border border-white/[0.07] bg-white/[0.05] text-zinc-200'
                          }`}
                        >
                          {m.text}
                          {m.role === 'assistant' && ((m.provider && m.provider !== 'system') || m.audit) && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-1 text-[10px]">
                              {m.provider && m.provider !== 'system' && (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    m.usedFallback
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-emerald-500/[0.12] text-emerald-300'
                                  }`}
                                >
                                  {m.provider}
                                </span>
                              )}
                              {m.audit && m.audit.totalShots > 0 && (
                                <span
                                  className={`rounded px-1.5 py-0.5 ${
                                    m.audit.score >= 90
                                      ? 'bg-emerald-500/15 text-emerald-200'
                                      : m.audit.score >= 75
                                        ? 'bg-sky-500/15 text-sky-200'
                                        : 'bg-amber-500/15 text-amber-200'
                                  }`}
                                >
                                  规则检查 {m.audit.issues?.length || 0} 项提醒
                                </span>
                              )}
                              {m.usedFallback && (
                                <button
                                  type="button"
                                  onClick={() => setAgentTab('api')}
                                  className="text-sky-300 underline decoration-sky-400/40 hover:text-sky-200"
                                >
                                  连接 API →
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {hasApplyable && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextMsgs = agentMessages.map((x) => (x.id === m.id ? { ...x, applied: true } : x));
                              const ok = applyAgentResultToTable(
                                {
                                  operation: m.operation,
                                  shots: m.shots,
                                  patches: m.patches,
                                  bible: m.bible,
                                  audit: m.audit,
                                  updatedStory: m.updatedStory,
                                  thinking: m.thinking,
                                  provider: m.provider,
                                  usedFallback: m.usedFallback,
                                },
                                nextMsgs
                              );
                              if (ok) {
                                setAgentMessages(nextMsgs);
                                pushToast('已将方案同步到分镜表', 'success');
                              }
                            }}
                            className={`mt-1.5 flex w-[96%] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                              m.applied
                                ? 'border-emerald-400/35 bg-emerald-500/[0.12] text-emerald-200 hover:bg-emerald-500/20'
                                : 'border-violet-400/45 bg-violet-500/20 text-violet-100 hover:bg-violet-500/30'
                            }`}
                          >
                            {m.applied ? <Check className="h-3.5 w-3.5" /> : <Wand2 className="h-3.5 w-3.5" />}
                            <span>
                              {m.applied
                                ? '已同步（点此重新应用）'
                                : m.operation === 'patch_shots'
                                  ? `应用精修到 ${m.patches?.length || 0} 个镜头`
                                  : m.operation === 'append_shots'
                                    ? `追加 ${m.shots?.length || 0} 个镜头`
                                    : m.operation === 'replace_all'
                                      ? `应用全部 ${m.shots?.length || 0} 个分镜`
                                      : '同步更新角色与画风设定'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {/* Live Streaming Thinking Card */}
                  {agentBusy && (
                    <div className="w-[96%] overflow-hidden rounded-2xl border border-violet-400/30 bg-violet-500/[0.08] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-violet-200">
                        <span className="flex items-center gap-1.5 font-medium min-w-0">
                          <Brain className="h-3.5 w-3.5 shrink-0 animate-pulse text-violet-300" />
                          <span className="truncate">{streamStatus || '分镜Agent 正在实时思考…'}</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {streamChars > 0 && (
                            <span className="font-mono text-[10px] text-violet-300/80">
                              {streamChars} 字
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleStopStreaming}
                            className="flex items-center gap-1 rounded-full border border-rose-400/50 bg-rose-500/85 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500"
                            title="立刻停止生成"
                          >
                            <Square className="h-2.5 w-2.5 fill-current" />
                            <span>停止</span>
                          </button>
                        </div>
                      </div>
                      {streamThinking && (
                        <div className="max-h-[160px] overflow-y-auto rounded-lg border border-violet-400/15 bg-black/30 p-2 text-[10.5px] leading-relaxed text-violet-100/85 whitespace-pre-wrap select-text">
                          {streamThinking}
                          <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-violet-300 align-middle" />
                        </div>
                      )}
                    </div>
                  )}
                  <div ref={agentMsgEndRef} />
                </div>

                {/* Input Box */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendAgentMsg();
                  }}
                  className="flex items-center gap-2 border-t border-white/[0.07] bg-black/30 px-3 py-2.5"
                >
                  <input
                    value={agentInput}
                    onChange={(e) => setAgentInput(e.target.value)}
                    placeholder="指挥分镜Agent，如“把第3镜改成雨夜特写”..."
                    className="w-full bg-transparent text-[12px] text-zinc-100 placeholder-zinc-500 outline-none select-text"
                  />
                  {agentBusy ? (
                    <button
                      type="button"
                      onClick={handleStopStreaming}
                      title="停止本次推演"
                      className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-rose-500 px-2.5 text-[11px] font-medium text-white shadow-[0_0_12px_rgba(244,63,94,0.4)] hover:bg-rose-400"
                    >
                      <Square className="h-2.5 w-2.5 fill-current" />
                      <span>停止</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!agentInput.trim()}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-400 text-zinc-950 hover:bg-violet-300 disabled:bg-white/10 disabled:text-zinc-500"
                    >
                      <ArrowUp className="h-3.5 w-3.5 stroke-[2.2]" />
                    </button>
                  )}
                </form>
              </>
            )}
          </aside>
        )}

        {/* Bottom-Right Floating `分镜Agent` Glowing Orb Capsule (matches Canvas `创作Agent`!) */}
        {!isLegacy && !inEditor && activeView!=='preview' && (
          <button
            type="button"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => setAgentPaneOpen((v) => !v)}
            className={`absolute bottom-4 right-5 z-30 flex items-center gap-2.5 rounded-full border px-4 py-2 text-[13px] font-medium transition-all duration-200 ${
              agentPaneOpen
                ? 'border-sky-400/50 bg-[#1D242E]/95 text-white shadow-[0_14px_40px_rgba(14,165,233,0.3)]'
                : 'border-white/[0.12] bg-[#1E1E20]/95 text-zinc-100 shadow-[0_14px_38px_rgba(0,0,0,0.62)] hover:border-white/[0.22] hover:bg-[#252529]'
            }`}
          >
            <span className={`agent-orb h-5 w-5 ${agentBusy ? 'animate-pulse' : ''}`} />
            <span>{agentBusy ? '分镜Agent 思考中…' : '分镜Agent'}</span>
          </button>
        )}
      </div>
    </div>
  );
};
