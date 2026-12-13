import {Ports,type Report} from './LocalStudio';
import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {X,SlidersHorizontal} from 'lucide-react';
import type {CanvasNode,WorkflowValues,CustomWorkflowItem} from '../types/canvas';
import type {Item} from './WorkflowPicker';
import {useStudioStore} from '../store/studioStore';

type Field={id:string;semantic:string;type:string;key:string;value:number|string;range?:number[];options?:string[]};
type Plan={files:{file:string;size:number;matched?:boolean;shared:string[]}[];token:string;unresolved:string[]};
const labels:Record<string,string>={steps:'采样步数',cfg:'CFG 引导强度',sampler_name:'采样器',scheduler:'调度器',denoise:'降噪强度',seed:'种子',noise_seed:'噪声种子',strength_model:'模型强度',strength_clip:'CLIP 强度',fps:'帧率',frame_rate:'帧率',width:'宽度',height:'高度',length:'帧数',batch_size:'批量大小',shift_video:'视频偏移',shift_audio:'音频偏移',guidance:'引导强度',start_at_step:'起始步',end_at_step:'结束步',add_noise:'添加噪声',return_with_leftover_noise:'保留剩余噪声'};
const fieldId=(f:Field)=>JSON.stringify([f.id,f.type,f.key]);
const control='w-full min-w-0 rounded-lg border border-white/10 bg-[#141416] px-2 py-2 outline-none focus:border-sky-400';
const red='rounded-lg bg-red-500/15 px-3 py-2 text-red-400 hover:bg-red-500/25 disabled:opacity-40';
async function request<T>(url:string,payload:unknown):Promise<T>{
 const res=await fetch('/api/workflow-'+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 if(!res.headers.get('content-type')?.includes('application/json'))throw Error('本地画布后端未更新或接口不可用（HTTP '+res.status+'）。请等队列空闲后重新运行启动器，再打开工作流参数。');
 const data=await res.json();
 if(!res.ok)throw Error(data.error||'操作失败');
 return data;
}
export function WorkflowSettings({node,item,active,spec,apply,hide,close}:{
 node:CanvasNode;item:Item;active:boolean;spec:()=>Record<string,unknown>;apply:(v:WorkflowValues)=>void;hide:()=>void;close:()=>void
}){
 const id=item.id;
 const [report,setReport]=useState<Report>();
 const [fields,setFields]=useState<Field[]>([]);
 const [values,setValues]=useState<WorkflowValues>(node.advanced?.workflowValues?.[id]||{});
 const [manual,setManual]=useState(false);
 const [plan,setPlan]=useState<Plan>();
 const [selected,select]=useState<number[]>([]);
 const [confirm,ask]=useState(false);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState('');
 const [loaded,setLoaded]=useState(false);
 const [attempt,retry]=useState(0);
 const [base]=useState(()=>{
   const payload=spec();
   return {...payload,modelPreset:id,workflowControls:undefined,
     ...(!active?{steps:item.steps,cfg:id.startsWith('moss')?3:1,mode:id.includes('ref2va')?'ref2va':payload.mode}:{}),
     ...(!node.advanced?.seedLocked?{seed:undefined}:{})};
 });
 useEffect(()=>{
   let alive=true;setError('');setBusy(true);
   request<{fields:Field[];manual:boolean;report:Report}>('fields',{id,spec:base}).then(r=>{
     if(!Array.isArray(r?.fields)||r.fields.some(f=>!f||typeof f.key!=='string'||!f.type))throw Error('工作流参数数据不完整，请检查本地服务后重试');
     if(alive){setReport(r.report);setFields(r.fields);setManual(r.manual);setLoaded(true)}
   }).catch(e=>{if(alive)setError(e.message)}).finally(()=>{if(alive)setBusy(false)});
   return ()=>{alive=false};
 },[id,base,attempt]);
 async function inspect(){
   setBusy(true);setError('');
   try{
     const p=await request<Plan>('removal',{id});
     if(!Array.isArray(p?.files)||p.files.some(f=>!Array.isArray(f?.shared)))throw Error('文件清单不完整，已取消删除');
     setPlan(p);select(p.files.flatMap((f,i)=>f.shared.length||f.matched?[]:[i]));
   }catch(e){setError((e as Error).message)}
   finally{setBusy(false)}
 }
 async function destroy(){
   setBusy(true);
   try{
     const r=await request<{deleted:string[];workflows:CustomWorkflowItem[]}>('removal',{id,selected,token:plan?.token,confirm:'DELETE'});
     useStudioStore.setState({customWorkflows:r.workflows});
     if(item.isCustom)close();else hide();
     useStudioStore.getState().pushToast('已删除 '+r.deleted.length+' 个本地文件','info');
   }catch(e){ask(false);setPlan(undefined);setError((e as Error).message)}
   finally{setBusy(false)}
 }
 const size=plan?.files.reduce((n,f,i)=>n+(selected.includes(i)?f.size:0),0)||0;
 return createPortal(<div data-console-pop="model" className="fixed inset-0 z-[350] grid place-items-center bg-black/65 text-xs text-zinc-200"
   onMouseDown={e=>{e.stopPropagation();if(e.target===e.currentTarget&&!busy)close()}} onPointerDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}>
 <section role="dialog" aria-label="工作流参数" className="flex max-h-[85vh] w-[560px] max-w-[94vw] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1e1e21] shadow-2xl">
  <header className="flex items-center gap-2 border-b border-white/10 p-4 text-sm font-medium"><SlidersHorizontal size={17} className="text-sky-300"/><span className="flex-1 truncate">{item.label}</span><button aria-label="关闭参数" disabled={busy} onClick={close}><X size={17}/></button></header>
  {error&&<div className="p-3 text-rose-300">{error}{!busy&&!loaded&&<button className="ml-2 text-sky-300" type="button" onClick={()=>retry(n=>n+1)}>重新读取</button>}</div>}
  {busy&&<div className="p-4">正在读取或处理工作流…</div>}
  {!plan?<form className="flex min-h-0 flex-col" onSubmit={e=>{e.preventDefault();apply(values)}}>
    <div className="overflow-y-auto p-4">
      <p className="leading-5 text-zinc-400">参数保存在当前画布节点中。蓝色字段优先于高级设置，点击字段旁的恢复可取消覆盖。内置工作流未锁定种子时随机取值。自定义工作流映射的种子可能随机，编辑后固定。</p>
      {report&&<Ports custom={item.isCustom} report={report} values={values} change={setValues}/>}
      {manual&&<p className="mt-2 text-amber-300">此工作流使用固定噪声序列，步数由序列决定。</p>}
      {loaded&&!fields.length&&<p className="py-3">没有识别到可直接编辑的采样参数。</p>}
      {[...new Set(fields.map(f=>f.id))].map(n=><div key={n}>
        <h4 className="mb-2 mt-4 text-sky-300">#{n} · {fields.find(f=>f.id===n)?.type}</h4>
        <div className="grid grid-cols-2 gap-3">{fields.filter(f=>f.id===n).map(f=>{
          const k=fieldId(f),changed=values[k]!==undefined;
          const random=['seed','noise_seed'].includes(f.key)&&!item.isCustom&&!node.advanced?.seedLocked&&!changed;
          const change=(v:string|number)=>setValues({...values,[k]:v});
          return <div key={k}><div className="mb-1 flex justify-between">
            <label htmlFor={k} className={changed?'text-sky-300':''}>{labels[f.semantic]||f.key}</label>
            {changed&&<button type="button" onClick={()=>{const next={...values};delete next[k];setValues(next)}}>恢复</button>}</div>
            {f.options?<select id={k} className={control} value={values[k]??f.value} onChange={e=>change(e.target.value)}>{[...new Set([...f.options,String(values[k]??f.value)])].map(o=><option key={o}>{o}</option>)}</select>:
            <input id={k} className={control} type="number" placeholder={random?'随机':''} required={!random} min={f.range?.[0]} max={f.range?.[1]} step={f.range?.[2]===1?1:'any'} value={random?'':values[k]??f.value} onChange={e=>change(e.target.value===''?'':Number(e.target.value))}/>}
          </div>
        })}</div>
      </div>)}
    </div>
    <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 p-3">
      <button type="button" onClick={hide} className="rounded-lg px-2 py-2 hover:bg-white/10">从列表删除</button>
      <button type="button" className={red} disabled={busy} onClick={inspect}>彻底删除</button>
      <button type="button" className="ml-auto text-zinc-400" onClick={()=>setValues({})}>恢复全部</button>
      <button disabled={busy||!loaded} className="rounded-lg bg-sky-500 px-3 py-2 font-medium text-white disabled:opacity-40">{active?'应用参数':'应用并切换'}</button>
    </footer>
  </form>:<>
    <div className="space-y-3 overflow-y-auto p-4">
      <h3 className="text-sm font-medium text-red-400">彻底删除 · 本地文件清单</h3>
      <p className="leading-5">将{item.isCustom?'删除工作流库记录':'从列表移除内置预设'}，并永久删除勾选文件。核对已注册工作流默认依赖及本机默认工作流目录中的文件名引用，共享文件默认保留。插件目录、运行环境及未定位文件不会被删除。</p>
      {active&&<p className="text-amber-300">当前节点正在使用此工作流，请先切换到其他工作流后再彻底删除。</p>}
      {plan.files.map((f,i)=><label key={f.file} className="flex items-start gap-3 rounded-lg bg-black/20 p-3">
       <input type="checkbox" checked={selected.includes(i)} onChange={e=>select(e.target.checked?[...selected,i]:selected.filter(j=>j!==i))}/>
       <span className="min-w-0 break-all">{f.file}<span className="mt-1 block text-zinc-400">{(f.size/1048576).toFixed(1)} MB</span>
       {f.matched&&<span className="block text-amber-300">自动匹配的替代模型 · 请核对路径</span>}
       {!!f.shared.length&&<span className="text-amber-300">共享 · {f.shared.join('、')}</span>}</span>
      </label>)}
      {!plan.files.length&&<p>没有定位到可删除的本地文件。</p>}
      {plan.unresolved.map(f=><p key={f} className="break-all text-zinc-400">未定位 · {f}</p>)}
    </div>
    <footer className="flex items-center justify-between border-t border-white/10 p-4"><button disabled={busy} onClick={()=>setPlan(undefined)}>返回</button>
      <button className={red} disabled={active||busy||(!item.isCustom&&!selected.length)} onClick={()=>ask(true)}>彻底删除 · {selected.length} 个文件 · {(size/1073741824).toFixed(2)} GB</button></footer>
    {confirm&&<div className="fixed inset-0 grid place-items-center bg-black/75"><div role="alertdialog" className="w-96 max-w-[90vw] rounded-2xl border border-red-400/30 bg-zinc-900 p-5">
      <h3 className="text-base font-semibold text-red-400">其他工作流可能会缺失文件</h3>
      <p className="my-4 break-words text-sm leading-6">确认彻底删除「{item.label}」和勾选的 {selected.length} 个文件？共享这些模型的其他工作流可能无法运行。删除不经过回收站，无法撤销。</p>
      <div className="flex justify-end gap-4"><button autoFocus disabled={busy} onClick={()=>ask(false)}>取消</button><button disabled={busy} className={red} onClick={destroy}>确认永久删除</button></div>
    </div></div>}
  </>}
 </section></div>,document.body)
}
