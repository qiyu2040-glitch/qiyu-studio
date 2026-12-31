import type {CanvasNode,CustomWorkflowItem,MediaApiConfig} from '../types/canvas';
import {IMAGE_MODEL_PRESETS,VIDEO_MODEL_PRESETS} from './presets';

export type ModelKind = 'image'|'video';
export type ModelItem = {
  id:string; label:string; desc:string; tag?:string; steps:number;
  isCustom:boolean; isApi?:boolean; featured?:boolean; protocol?:string;
  resolution?:CanvasNode['resolutionTier']; modes?:string[];
};

export function modelItems(kind:ModelKind, custom:CustomWorkflowItem[], mediaApiConfig:MediaApiConfig):ModelItem[]{
  const isVideo=kind==='video';
  const out:ModelItem[]=(isVideo?VIDEO_MODEL_PRESETS:IMAGE_MODEL_PRESETS)
    .map(m=>({...m,isCustom:false,isApi:false}));
  for (const p of mediaApiConfig.providers) {
    if (!p.enabled) continue;
    const isLocalTela = p.protocol === 'tela' && /\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(p.baseUrl || '');
    const list = isVideo ? p.videoModels || [] : p.imageModels || [];
    for (const m of list) {
      if (!m?.id) continue;
      out.push({
        id: `api:${p.id}:${m.id}`,
        label: m.label || m.id,
        tag: isVideo && m.maxDurationSec ? p.name + ' · ≤' + m.maxDurationSec + 's' : p.name,
        steps: p.protocol === 'tela' ? 8 : 1,
        desc:
          p.protocol === 'tela'
            ? isLocalTela
              ? 'Tela 极速 H3 引擎 · 本机 GPU 串行（免 ComfyUI）'
              : 'Tela 极速 H3 引擎 · 远程多并发（0 本地显存）'
            : `商业 API (${p.protocol}) · 0 显存 · 支持多并发`,
        isCustom: false,
        isApi: true,
        protocol: p.protocol,
        resolution: m.resolutions?.[0] as CanvasNode['resolutionTier'],
        modes: m.modes,
      });
    }
  }
  for(const w of custom){
    if(w.kind!==kind)continue;
    out.push({id:w.presetId,label:w.label,tag:w.tag||'自定义',steps:w.defaultSteps||20,
      desc:w.desc||`自定义 ComfyUI 工作流（${w.nodeCount} 节点）`,isCustom:true,isApi:false});
  }
  return out;
}

export const menuKey=(kind:ModelKind)=>'qiyu.workflow-menu.'+kind;

// Only model IDs are stored. A deliberately selected desk preset takes precedence
// until the user chooses another default in the model menu.
export function saveModelDefault(kind:ModelKind,id?:string){
  const key=menuKey(kind)+'.default';
  if(id)localStorage.setItem(key,id);
  else localStorage.removeItem(key);
  localStorage.removeItem('desk.presets.'+kind+'.default');
}

export function modelDefault(kind:ModelKind,items:ModelItem[]){
  const key=menuKey(kind);
  const desk='desk.presets.'+kind;
  let hidden:string[]=[], id:string|null=null, preset:Partial<CanvasNode>|undefined;
  try{
    const layout=JSON.parse(localStorage.getItem(key)||'{}');
    if(Array.isArray(layout?.hidden))hidden=layout.hidden;
  }catch{}
  try{
    id=localStorage.getItem(key+'.default');
    const chosen=localStorage.getItem(desk+'.default');
    if(chosen)preset=JSON.parse(localStorage.getItem(desk)||'{}')?.[chosen];
  }catch{}
  const visible=items.filter(m=>!hidden.includes(m.id));
  const fromDesk=visible.find(m=>m.id===preset?.modelPreset);
  const selected=visible.find(m=>m.id===id);
  // Never silently switch to a paid provider when the chosen model disappears.
  const fallback=visible.find(m=>!m.isApi&&!m.isCustom)??items[0];
  return {
    model:fromDesk??selected??fallback,
    preset:fromDesk?preset:undefined,
    hasOverride:!!(id||preset?.modelPreset),
  };
}
