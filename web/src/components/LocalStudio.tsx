import {useEffect,useState} from 'react';
import {openHub} from '../services/workflowHub'
import { saveJSON } from '../services/downloads';
import {useStudioStore, findOpenCanvasSpot} from '../store/studioStore';
import type {AssetItem,CanvasNode,WorkflowValues} from '../types/canvas';

async function local<T>(route:string,body?:object):Promise<T>{
 const res=await fetch('/api/local/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 if(!res.headers.get('content-type')?.includes('json'))throw Error('请重新启动画布服务');
 const data=await res.json();
 if(!res.ok)throw Error(data.error||'操作失败');
 return data;
}
const warn=(e:Error)=>useStudioStore.getState().pushToast(e.message,'error');
const btn='rounded-lg bg-white/[.06] px-2 py-1.5 text-[11px] text-zinc-300 hover:bg-white/10';
type Status={manualEngine?:boolean;resumeAt?:number;enginePreview:boolean;paused:boolean;externalRunning?:number;externalPending?:number};
const pendingActions=new Set<string>();
export async function queueAction(action:string,id?:string,before?:string,qutuImageHost?:string,confirmNewOrder=false){
 const key=JSON.stringify([action,id,before]);
 if(pendingActions.has(key))return;
 pendingActions.add(key);
 try{
   await local('queue',{action,id,before,qutuImageHost,...(confirmNewOrder?{confirmNewOrder:true}:{})});
   await useStudioStore.getState().refreshQueue();
   window.dispatchEvent(new Event('local-queue'));
 }catch(e){warn(e as Error)}finally{pendingActions.delete(key)}
}
export function QueueTools({ advanced = true }: { advanced?: boolean }){
 const [at,time]=useState("");
 const [status,set]=useState<Status>();
 const [preview,toggle]=useState(localStorage.getItem('studio.live')!=='off');
 useEffect(()=>{
   let sequence=0;
   const load=async()=>{
     const ticket=++sequence;
     try{const result=await local<Status>('queue');if(ticket===sequence)set(result)}
     catch{if(ticket===sequence)set(undefined)}
   };
   load();const timer=setInterval(load,5000);window.addEventListener('local-queue',load);
   return ()=>{sequence++;clearInterval(timer);window.removeEventListener('local-queue',load)};
 },[]);
 return <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2 text-[11px] text-zinc-400">
  <button className={btn} title="只影响画布后续任务，正在运行的任务不会停止" onClick={()=>queueAction(status?.paused?'resume':'pause')}>{status?.paused?'继续派发':'暂停派发'}</button>
{status?.resumeAt && !advanced && <span className="text-amber-300">定时继续 · {new Date(status.resumeAt).toLocaleString()}</span>}
{advanced && <>
  <button className={btn} onClick={()=>{if(confirm('按工作流合并排序独立等待任务？保留串行链的位置及内部顺序。'))queueAction('group')}}>同工作流优先</button>
  <details className="w-full"><summary className="cursor-pointer">{status?.resumeAt?'定时派发 · '+new Date(status.resumeAt).toLocaleString():'定时派发'}</summary>
  <input className="bg-zinc-800 p-1" type="datetime-local" value={at} onChange={e=>time(e.target.value)}/>
  <button className={btn} disabled={!at} onClick={()=>queueAction('schedule',undefined,String(new Date(at).getTime()))}>暂停并定时继续</button>
  <p>仅影响等待任务，需保持电脑和服务运行。点击继续派发可取消定时。</p></details>
  <label><input type="checkbox" checked={preview} onChange={()=>{localStorage.setItem('studio.live',preview?'off':'on');toggle(!preview);window.dispatchEvent(new Event('live-view'))}}/> 采样预览</label>
  {status?.manualEngine!==undefined&&<label title="下次使用启动器仅打开画布，需要生成时点顶部启动 ComfyUI。不会停止已运行的引擎"><input type="checkbox" checked={status.manualEngine} onChange={async e=>{try{await local('manual-engine',{enabled:e.target.checked});window.dispatchEvent(new Event('local-queue'))}catch(err){warn(err as Error)}}}/> 启动时仅开画布</label>}
  <label title="由画布启动的本地 ComfyUI 下次启动时生效，外部启动需自行开启预览"><input type="checkbox" checked={!!status?.enginePreview} onChange={async e=>{try{await local('preview-setting',{enabled:e.target.checked});window.dispatchEvent(new Event('local-queue'))}catch(err){warn(err as Error)}}}/> 下次启动引擎启用预览</label>
</>}
  <span>{status?.externalRunning===undefined?'引擎队列不可用':'其他任务 · 运行 '+status.externalRunning+' / 等待 '+status.externalPending}</span>
 </div>
}
export function PreviewFrame({id,jobId}:{id:string;jobId:string}){
 const [src,set]=useState('');
 useEffect(()=>{
   let current='',alive=true,request:AbortController|undefined;
   const clear=()=>{
     request?.abort();request=undefined;
     if(current){URL.revokeObjectURL(current);current='';if(alive)set('')}
   };
   const poll=async()=>{
     if(!alive)return;
     if(localStorage.getItem('studio.live')==='off'){clear();return}
     if(request||document.hidden)return;
     const controller=new AbortController();
     request=controller;
     const timeout=setTimeout(()=>controller.abort(),7000);
     try{
       const res=await fetch('/api/local/preview/'+encodeURIComponent(id)+'?jobId='+encodeURIComponent(jobId),{signal:controller.signal,cache:'no-store'});
       if(!res.ok||request!==controller)return;
       if(res.status===204){clear();return}
       if(!res.headers.get('content-type')?.startsWith('image/'))return;
       const blob=await res.blob();if(!alive||request!==controller||controller.signal.aborted)return;
       if(current)URL.revokeObjectURL(current);
       current=URL.createObjectURL(blob);set(current);
     }catch{}finally{clearTimeout(timeout);if(request===controller)request=undefined}
   };
   const timer=setInterval(poll,1400);window.addEventListener('live-view',poll);
   return ()=>{alive=false;clearInterval(timer);window.removeEventListener('live-view',poll);clear()};
 },[id,jobId]);
 return src?<img alt="采样预览" className="pointer-events-none absolute inset-0 -z-10 h-full w-full object-contain opacity-50" src={src}/>:null;
}
type Report={bindings?:{id:string;type:string;key:string;port:string}[];errors:string[];notes:string[];models:{id:string;type:string;key:string;value:string;options:string[]}[];inputs:{id:string;type:string;key:string;file:string}[];outputs:{id:string;type:string}[]};
export function Health({id}:{id:string}){
 const [report,set]=useState<Report>();
 const [error,fail]=useState('');
 useEffect(()=>{
   let alive=true;
   const load=()=>local<Report>('health/'+encodeURIComponent(id)).then(r=>{if(alive){set(r);fail('')}}).catch(e=>{if(alive)fail(e.message)});
   load();window.addEventListener('models-updated',load);
   return ()=>{alive=false;window.removeEventListener('models-updated',load)};
 },[id]);
 if(error||!report)return <div className="text-[10px] text-zinc-400">{error||'检查本地依赖中…'}</div>;
 return <details className="my-1 break-words text-[11px] text-zinc-400"><summary className={'cursor-pointer '+(report.errors.length?'text-red-300':report.notes.length?'text-amber-300':'text-emerald-300')}>{report.errors.length?'预检异常 · '+report.errors.length:report.notes.length?'需核对 · '+report.notes.length:'节点与模型匹配'}</summary>
 {[...report.errors,...report.notes].map((v,i)=><p key={i}>{v}</p>)}</details>
}
export type {Report};
export function Ports({report,values,change,custom}:{report:Report;values:WorkflowValues;change:(v:WorkflowValues)=>void;custom:boolean}){
 const put=(key:string,value:string)=>{const next={...values};if(value==='')delete next[key];else next[key]=value;change(next)};
 const style='mt-1 w-full rounded-lg border border-white/10 bg-[#141416] p-2';
 return <div className="mt-3 space-y-2">
 {report.errors.map((v,i)=><p key={i} className="break-all text-red-300">{v}</p>)}
 {report.notes.map((v,i)=><p key={i} className="text-amber-300">{v}</p>)}
 {custom&&<label className="block">负向提示词 · 需工作流映射<textarea className={style} value={values.$negative??''} placeholder="留空沿用原工作流" onChange={e=>put('$negative',e.target.value)}/></label>}
 {custom&&!!report.bindings?.length&&<details open><summary className="cursor-pointer text-sky-300">画布参数绑定 · 仅本节点生效</summary>
 <p>同步会替换对应输入连线。H3 时长按 24 fps 换算，其他帧率请沿用工作流。</p>
 {report.bindings.map(i=>{
 const key='bind:'+JSON.stringify([i.id,i.type,i.key]);
 return <label key={key} className="block mt-2">#{i.id} · {i.type} / {i.key}
 <select className={style} value={values[key]??''} onChange={e=>put(key,e.target.value)}>
 <option value="">沿用工作流及原映射</option>
 {i.port==='text'?<><option value="prompt">使用画布提示词</option><option value="negative">使用负向提示词</option></>:<option value="sync">{i.port==='audio'?'跟随画布静音':i.port==='duration'?'同步 H3 时长':i.port==='width'?'同步宽度':'同步高度'}</option>}
 </select></label>})}</details>}
 {report.outputs.length>1&&<label className="block">主输出 · 用于画布和下游<select className={style} value={values.$output??''} onChange={e=>put('$output',e.target.value)}><option value="">自动选择</option>{report.outputs.map(o=><option key={o.id} value={o.id}>#{o.id} · {o.type}</option>)}</select></label>}
 {!!report.inputs.length&&custom&&<details open><summary className="cursor-pointer text-sky-300">有效素材输入 · 按画布连线顺序</summary>
 {report.inputs.map(i=>{
   const key=JSON.stringify([i.id,i.type,i.key]);
   return <label className="mt-2 block truncate" key={key}>#{i.id} {i.type} · {i.file}<select className={style} value={values[key]??''} onChange={e=>put(key,e.target.value)}>
   <option value="">沿用现有映射或原值</option>
   {i.key==='audio'?<option value="audio">参考音频</option>:i.key==='video'?<option value="video">上游视频</option>:<>
   <option value="first">首帧</option><option value="last">尾帧</option><option value="depth">深度图</option><option value="control">控制图</option>
   {Array.from({length:Math.max(12,report.inputs.length)},(_,j)=><option key={j} value={j}>参考图 {j+1}</option>)}</>}
   </select></label>
 })}</details>}
 {!!report.models.length&&<details><summary className="cursor-pointer text-sky-300">模型和 LoRA · {report.models.length} 个加载项</summary>
 {report.models.map(m=>{
   const key=JSON.stringify([m.id,m.type,m.key]);
   return <label key={key} className="mt-2 block">#{m.id} · {m.key}<select className={style} value={values[key]??''} onChange={e=>put(key,e.target.value)}>
    <option value="">默认 · {m.value}</option>{m.options.map(o=><option key={o}>{o}</option>)}
   </select></label>
 })}</details>}
 </div>
}

export function ModelIndex(){
 type Model={name:string;category:string;size?:number;thumb?:string;users:string[]};
 const [models,set]=useState<Model[]>([]);
 const [query,search]=useState('');
 const [category,filter]=useState('');
 const [busy,loading]=useState(false);
 const refresh=async()=>{
   loading(true);
   try{set(await local<Model[]>('models',{}));window.dispatchEvent(new Event('models-updated'));await useStudioStore.getState().refreshComfy()}
   catch(e){warn(e as Error)}finally{loading(false)}
 };
 const shown=models.filter(m=>(!category||m.category===category)&&m.name.toLowerCase().includes(query.toLowerCase()));
 return <details className="border-b border-white/10 p-3 text-xs text-zinc-300" onToggle={e=>{if(e.currentTarget.open&&!models.length&&!busy)refresh()}}>
   <summary className="cursor-pointer text-sky-300">本地模型管理 · {models.length||'读取索引'}</summary>
   <div className="my-2 flex gap-1"><input className="min-w-0 flex-1 rounded bg-black/30 p-1" placeholder="搜索模型" value={query} onChange={e=>search(e.target.value)}/>
   <select className="max-w-24 bg-zinc-900" value={category} onChange={e=>filter(e.target.value)}><option value="">全部类型</option>{[...new Set(models.map(m=>m.category))].map(c=><option key={c}>{c}</option>)}</select>
   <button className={btn} disabled={busy} onClick={refresh}>{busy?'读取中':'刷新'}</button></div>
   <div className="max-h-52 overflow-auto">{shown.map(m=><div key={m.category+m.name} className="flex gap-2 border-t border-white/5 py-2">
     {m.thumb&&<img loading="lazy" alt="" src={m.thumb} className="h-10 w-10 rounded object-cover"/>}
     <div className="min-w-0 break-all">{m.name}<div className="text-[10px] text-zinc-400">{m.category} · {m.size? (m.size/1048576).toFixed(1)+' MB':'路径未定位'} · {m.users.join('、')||'未发现默认引用'}</div></div>
   </div>)}</div></details>
}
export function RecipeActions({asset,close,onRestored}:{asset:AssetItem;close:()=>void;onRestored?:()=>void}){
 async function restore(download:boolean,inspect=false){
   try{
     const {spec,compiled}=await local<{spec:Record<string,any>;compiled:{prompt:object}}>('recipe/'+asset.recipeId);
     if(inspect){
       if(!compiled?.prompt)throw Error('这条记录不含本地工作流');
       close();openHub({raw:compiled.prompt,label:asset.name});return;
     }
     if(download){
       await saveJSON('ComfyUI-'+asset.recipeId+'.json',new Blob([JSON.stringify(compiled.prompt,null,2)],{type:'application/json'}));
     }else{
       const s=useStudioStore.getState(),kind=spec.kind==='video'?'video':'image';
       const modelPreset=spec.modelPreset;
       const [spotX,spotY]=findOpenCanvasSpot(s.nodes,(innerWidth/2-s.panX)/s.zoom-140,(innerHeight/2-s.panY)/s.zoom-100);
       const added=s.addNode(kind,spotX,spotY,{
         pinnedRefUrls:[...new Set<string>([...(spec.refImageUrls||[]),spec.firstFrameUrl,spec.lastFrameUrl].filter(Boolean))].map((url,i)=>({url,label:'参考图 '+(i+1),role:url===spec.firstFrameUrl?'first':url===spec.lastFrameUrl?'last':'ref'})),
         title:'复现 · '+asset.name,modelPreset,prompt:spec.prompt,aspect:spec.aspect,resolutionTier:spec.resolution,clipDuration:spec.duration,nativeAudio:spec.nativeAudio,
         ...(kind==='video'?{videoMode:spec.mode}:{imageMode:spec.mode}),sourceMediaUrl:spec.sourceMediaUrl,
         controlImageUrl:spec.controlImageUrl,depthMapUrl:spec.depthMapUrl
       } as Partial<CanvasNode>);
       s.updateNode(added.id,{advanced:{...added.advanced!,...Object.fromEntries(['steps','cfg','seed','shiftVideo','shiftAudio','loraName','loraStrength','latentUpscale','upscaleTarget','upscaleScale'].filter(k=>spec[k]!=null).map(k=>[k,spec[k]])),seedLocked:spec.seed!=null,autoFreeVram:spec.autoFreeVram!==false,seedvrColorCorrection:spec.colorCorrection,kandinskyCreativity:spec.creativity,workflowValues:{[modelPreset]:spec.workflowControls?.values||{}}}});
       let y=added.y;
       function attach(type:'audio'|'video'|'lora',data:Partial<CanvasNode>){
         const input=s.addNode(type,added.x-510,y,data);
         s.addEdge(input.id,added.id);
         y+=390;
         return input;
       }
       if(spec.refAudioUrl){
         const audio=attach('audio',{title:'参考音频'});
         s.updateNode(audio.id,{audioData:{...audio.audioData!,url:spec.refAudioUrl,name:'参考音频'}});
       }
       if(spec.refVideoUrl)attach('video',{mediaUrl:spec.refVideoUrl,title:'参考视频'});
       for(const l of spec.extraLoras||[])attach('lora',{loraData:{loraName:l.name,strength:l.strength,triggerWord:l.triggerWord||'',enabled:l.enabled!==false}});
       s.focusNode(added.id);onRestored?.();
     }
     close();
   }catch(e){warn(e as Error)}
 }
 return <>
 {asset.recipeId&&!asset.source?.startsWith('api:')&&<><button className="block w-full p-2 text-left" onClick={()=>restore(false,true)}>查看并复用实际工作流</button><button className="block w-full p-2 text-left text-sky-300" onClick={()=>restore(false)}>还原为新节点</button><button className="block w-full p-2 text-left" onClick={()=>restore(true)}>导出实际工作流 JSON</button></>}
 <button className="block w-full p-2 text-left" onClick={()=>local('reveal',{id:asset.id}).then(close).catch(warn)}>定位本地文件</button>
 </>
}
