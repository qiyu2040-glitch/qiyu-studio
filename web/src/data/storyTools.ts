import type {ScriptShot, ScriptBible, CanvasNode, MediaApiConfig,QueueJobItem} from '../types/canvas';
import {patchShot} from './storyboard.ts';
import {videoPolicy} from './videoDuration.ts';
import {storyVram} from './storyVram.ts';
import {storyKey} from './storyRefs.ts';

export type Board={shots:ScriptShot[];story:string;bible:ScriptBible|null;targetSec:number;shotCount:number;mode:string};
export type Render=NonNullable<ScriptShot['render']>;
export type VideoOption={id:string;label:string;isCustom?:boolean;isApi?:boolean;tag?:string};
export type Plan={preset:string;tier:string;aspect:string;channels:MediaApiConfig;models:VideoOption[];prior:Map<string,CanvasNode>;modes?:Map<string,string>};
export const defaultTiers=['384P','480P','544P','768P','1080P'];
export const formats=['16:9','9:16','1:1','21:9'];
export const modelOf=(id:string,config:MediaApiConfig)=>config.providers.filter(p=>p.enabled)
  .flatMap(p=>p.videoModels?.filter(m=>'api:'+p.id+':'+m.id===id)||[])[0];
export function resolveRender(s:ScriptShot,p:Plan,fork=false){
  const old=fork?undefined:p.prior.get(s.id);
  const model=s.render?.model||p.preset||(!old?.boardAuto&&old?.modelPreset)||'';
  const tier=s.render?.tier||p.tier;
  const aspect=s.render?.aspect||p.aspect;
  const choice=p.models.find(m=>m.id===model);
  const caps=modelOf(model,p.channels);
  const {limit,local}=videoPolicy(model,p.channels,tier);
  const missing=!!model&&!choice;
  const badTier=!!caps?.resolutions?.length&&!caps.resolutions.includes(tier);
  return {model,tier,aspect,limit,local,missing,badTier,price:caps?.pricePerSecond,label:choice?.label||(missing?'渠道不可用':'本地 H3 自动')};
}
export function batchShots(shots:ScriptShot[],picked:Set<string>,values:Render,seconds:number|undefined,plan:Plan,reset=false){
  if(!picked.size)throw Error('请先勾选镜头。');
  return shots.map(s=>{
    if(!picked.has(s.id))return s;
    const next={...s,render:reset?undefined:{...s.render,...values},duration:seconds??s.duration};
    const r=resolveRender(next,plan),prefix='第 '+s.shotNumber+' 镜';
    if(r.missing)throw Error(prefix+'的模型不可用，请重新选择。');
    if(r.badTier)throw Error(prefix+'不支持 '+r.tier+'，请改选分辨率。');
    if(!Number.isInteger(next.duration)||next.duration<1||next.duration>r.limit)
      throw Error(prefix+'在此模型下需为 1–'+r.limit+' 整秒。');
    return next;
  });
}

// Keep stable IDs, source lines, duration, stills, model and user-authored prompts.
// Never apply a full replacement or patches outside the requested selection.
export function rewriteSelection(shots:ScriptShot[],picked:Set<string>,patches:Record<string,unknown>[],bible:Board['bible']){
  const changes=new Map<number,Partial<ScriptShot>>();
  for(const item of patches){
    const n=Number(item.shotNumber);
    const match=shots.find(s=>s.shotNumber===n);
    if(!match||!picked.has(match.id))continue;
    if(changes.has(n))throw Error('第 '+n+' 镜收到多组改写，未应用。');
    const fields:Partial<ScriptShot>={};
    for(const k of ['visual','camera','scale','dialogueAudio','transitionNote'] as const){
      const value=item[k];
      if(typeof value==='string'&&value.trim()&&value.trim()!==match[k])fields[k]=value.trim();
    }
    if(Object.keys(fields).length)changes.set(n,fields);
  }
  if(!changes.size)throw Error('未收到选中镜头的有效改写，原稿未变。可以切换为手动修改。');
  return shots.map(s=>changes.has(s.shotNumber)?patchShot(s,changes.get(s.shotNumber)!,bible):s);
}

export type Finding={index:number;reason:string};
export function continuity(shots:ScriptShot[],bible:Board['bible']){
  const out:Finding[]=[];
  const color=(t:string)=>t.match(/(?:黑|白|红|蓝|绿|灰|黄|紫|棕|粉)(?:色)?(?:的)?(?:长裙|连衣裙|大衣|外套|风衣|衬衫|夹克|上衣|短裙|制服)/)?.[0];
  const people=bible?.characters||[],places=bible?.locations||[];
  shots.forEach((s,index)=>{
    const warn=(reason:string)=>out.push({index,reason});
    const prev=shots[index-1],now=storyKey(s.location);
    const sceneChange=!!(prev&&now&&storyKey(prev.location)&&storyKey(prev.location)!==now);
    const cut=/转场|切换|跳切|闪回|次日|换装|换衣|多年后|另起/.test((s.transitionNote||'')+s.visual);
    const cast=people.filter(c=>c.name&&s.character?.includes(c.name));
    if(!now)warn('未填场景，无法核对场景衔接。');
    if(now&&places.length&&!places.some(l=>storyKey(l.name)===now))warn('场景「'+s.location+'」没有同名场景设定。');
    for(const c of people){
      if(c.name&&s.visual?.includes(c.name)&&!cast.includes(c))warn('画面写到「'+c.name+'」，请核对出场角色。');
    }
    if(s.character&&people.length&&!cast.length&&!/空镜|无人|无角色|^无$/.test(s.character))warn('出场角色与现有角色设定没有匹配。');
    if(sceneChange&&!cut&&!s.transitionNote?.trim())warn('从「'+prev.location+'」换到「'+s.location+'」，请确认转场或补充过渡。');
    if(cast.length===1&&!cut){
      const current=color(s.visual||''),before=color(cast[0].appearanceLock||'')||
        (!sceneChange&&prev?.character===s.character?color(prev.visual||''):undefined);
      if(current&&before&&current[0]!==before[0])warn(cast[0].name+'的服装由「'+before+'」变为「'+current+'」，请核对。');
    }
    if(prev&&!sceneChange&&!cut&&s.character&&s.character===prev.character){
      if((/向左|往左/.test(prev.visual)&&/向右|往右/.test(s.visual)||/向右|往右/.test(prev.visual)&&/向左|往左/.test(s.visual))
        &&!/转身|折返|掉头|回头|转向/.test(s.visual))warn('连续镜头的动作方向反转，检查是否缺少转身或越轴交代。');
      if(/坐下|坐在/.test(prev.visual)&&/站在|站立|奔跑/.test(s.visual)&&!/起身|站起/.test(s.visual))warn('人物从坐姿变为站立或奔跑，检查起身动作。');
    }
    if(s.recommendedMode==='flf2v'&&!s.transitionNote?.trim())warn('首尾帧模式缺少衔接说明。');
  });
  return out;
}

export function estimate(shots:ScriptShot[],plan:Plan,jobs:QueueJobItem[]){
  let fee=0,unknownPrice=0,cloud=0,peak=0,unknownMemory=0,time=0,timed=0;
  const samplesBySpec=new Map<string,number[]>();
  for(const job of jobs){
    if(job.kind!=='video'||job.status!=='completed'||!(Number(job.elapsedSec)>0)||!job.workload)continue;
    try{
      const [tier,aspect,,duration,batch]=JSON.parse(job.workload);
      if(Number(batch)>1)continue;
      const k=JSON.stringify([job.modelPreset,tier,aspect,Number(duration)]);
      const samples=samplesBySpec.get(k)||[];
      samples.push(job.elapsedSec!);
      samplesBySpec.set(k,samples);
    }catch{continue}
  }
  let unmeasuredSeconds=0;
  for(const s of shots){
    const r=resolveRender(s,plan);
    if(r.missing){unknownPrice++;unknownMemory++;unmeasuredSeconds+=s.duration;continue}
    const mode=plan.modes?.get(s.id)||s.recommendedMode;
    const id=r.model||(mode==='ref2va'?'h3-ref2va-turbo4':'h3-fl2va-turbo8');
    const samples=samplesBySpec.get(JSON.stringify([id,r.tier,r.aspect,s.duration]))||[];
    if(samples.length){
      samples.sort((a,b)=>a-b);
      time+=(samples[Math.floor((samples.length-1)/2)]+samples[Math.floor(samples.length/2)])/2;
      timed++;
    }else unmeasuredSeconds+=s.duration;
    if(!r.local){
      cloud++;
      if(typeof r.price==='number'&&Number.isFinite(r.price)&&r.price>=0)fee+=r.price*s.duration;
      else unknownPrice++;
    }else if(id.startsWith('h3-')&&defaultTiers.includes(r.tier)){
      peak=Math.max(peak,Number(storyVram({modelPreset:id,resolutionTier:r.tier,clipDuration:s.duration,videoMode:mode})));
    }else unknownMemory++;
  }
  return {fee,unknownPrice,cloud,peak,unknownMemory,time,timed,unmeasuredSeconds};
}
