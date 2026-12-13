import {useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Menu, X, Layers} from 'lucide-react';
import {api} from '../services/api';
import {useStudioStore} from '../store/studioStore';

type View='list'|'create'|'delete'|'refresh';
type Project=Awaited<ReturnType<typeof api.listProjects>>['projects'][number];
const row='block w-full rounded-lg px-3 py-2.5 text-left hover:bg-white/10 focus-visible:bg-white/10';
const titles={list:'全部项目',create:'创建新项目',delete:'删除当前项目',refresh:'刷新当前项目'};

export function ProjectMenu(){
 const [open,setOpen]=useState(false);
 const [view,setView]=useState<View>();
 const [order,reorder]=useState(0);
 const [archived,archive]=useState(false);
 const flag=(id:string,type:string)=>!!localStorage.getItem(type+':'+id);
 const toggle=(id:string,type:string)=>{const k=type+':'+id;flag(id,type)?localStorage.removeItem(k):localStorage.setItem(k,'1');reorder(order+1)};
 const [projects,setProjects]=useState<Project[]>([]);
 const [name,setName]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const projectName=useStudioStore(s=>s.projectName);
 const count=useStudioStore(s=>s.canvases.length);
 function close(){
   if(busy)return;
   setOpen(false);setView(undefined);trigger.current?.focus();
 }
 async function run(action:'create'|'switch'|'delete'|'refresh',id?:string){
   const s=useStudioStore.getState();
   setBusy(true);setError('');
   try{
     if(s.saveStatus!=='saved' && !await s.saveToServer(true))throw Error('当前项目未保存，操作已取消。请稍后重试。');
     if(action!=='refresh')await api.changeProject({action,id,currentId:s.projectId,name:name.trim()});
     await s.bootstrap(true);
     setView(undefined);
     s.pushToast(action==='delete'?'已删除项目，保留了素材和自动保存快照':'已加载「'+useStudioStore.getState().projectName+'」','success');
   }catch(err){setError((err as Error).message)}
   finally{setBusy(false)}
 }
 async function show(next:View){
   setOpen(false);setName('');setView(next);setError('');
   if(next==='refresh')return run('refresh');
   if(next!=='list')return;
   setBusy(true);
   try{setProjects((await api.listProjects()).projects)}
   catch(err){setError((err as Error).message)}
   finally{setBusy(false)}
 }
 return <div className="relative shrink-0" onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close()}}
   onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false)}}>
   <button ref={trigger} type="button" title="项目菜单" aria-label="项目菜单" aria-expanded={open}
     onClick={()=>setOpen(!open)} className={'group grid h-8 w-8 place-items-center rounded-lg hover:bg-white/[.07] '+(open?'bg-white/[.07]':'')}>
     <img alt="" src="/app-icon-512.png?v=4" className={'h-7 w-7 rounded-lg '+(open?'hidden':'group-hover:hidden')}/>
     <Menu size={17} className={open?'':'hidden group-hover:block'}/>
   </button>
   {open&&<>
     <div className="fixed inset-0 top-12" onPointerDown={close}/>
     <nav aria-label="项目操作" className="absolute -left-1 top-10 z-10 w-[216px] rounded-2xl border border-white/10 bg-[#202022] p-1.5 text-[13px] font-medium text-zinc-100 shadow-2xl">
       <button className={row} onClick={()=>{close();window.dispatchEvent(new Event('studio-home'))}}>回到主页</button>
       <button className={row} onClick={()=>show('list')}>全部项目</button>
       <div className="my-1 border-t border-white/10"/>
       <button className={row} onClick={()=>show('create')}>创建新项目</button>
       <div className="my-1 border-t border-white/10"/>
       <button className={row} onClick={()=>show('refresh')}>刷新当前项目</button>
       <button className={row+' text-red-400'} onClick={()=>show('delete')}>删除当前项目</button>
     </nav>
   </>}
   {view&&createPortal(<div className="fixed inset-0 z-[310] grid place-items-center bg-black/60" onMouseDown={e=>{e.stopPropagation();if(e.target===e.currentTarget)close()}} onWheel={e=>e.stopPropagation()}>
     <section role="dialog" aria-modal="true" aria-label={titles[view]} className="max-h-[80vh] w-[410px] max-w-[92vw] overflow-auto rounded-2xl border border-white/10 bg-[#1e1e21] p-5 text-sm text-zinc-100 shadow-2xl">
       <header className="mb-4 flex items-center justify-between font-semibold">{titles[view]}<button autoFocus={view!=='create'} disabled={busy} aria-label="关闭" onClick={close}><X size={17}/></button></header>
       {view==='list'&&<button className="mb-3 text-xs text-sky-300" onClick={()=>archive(!archived)}>{archived?'返回项目列表':'查看归档'}</button>}
       {view==='list'&&projects.filter(p=>flag(p.id,'archive')===archived).sort((a,b)=>Number(flag(b.id,'pin'))-Number(flag(a.id,'pin'))).map(p=><div key={p.id} className="flex items-center gap-2"><button disabled={busy} onClick={()=>p.active?close():run('switch',p.id)}
         className={'mb-1 flex w-full items-center gap-3 rounded-lg p-3 text-left hover:bg-white/10 '+(p.active?'bg-sky-400/10 text-sky-300':'')}>
         <Layers size={16}/><span className="flex-1 truncate">{p.active?projectName:p.name}</span>
         <span className="text-xs">{p.active?'当前 · ':''}{p.active?count:p.count} 张画布</span></button><button title="置顶" onClick={()=>toggle(p.id,'pin')}>{flag(p.id,'pin')?'★':'☆'}</button><button className="shrink-0 text-xs text-zinc-400" onClick={()=>toggle(p.id,'archive')}>{archived?'移出':'归档'}</button></div>)}
       {view==='create'&&<form onSubmit={e=>{e.preventDefault();if(!busy&&name.trim())run('create')}}>
         <input autoFocus maxLength={80} placeholder="输入项目名称" className="mb-4 w-full select-text rounded-lg border border-white/10 bg-black/25 p-3 outline-none focus:border-sky-400" value={name} onChange={e=>setName(e.target.value)}/>
         <button disabled={!name.trim()||busy} className="w-full rounded-lg bg-sky-500 py-2 text-white disabled:opacity-40">创建项目</button>
       </form>}
       {view==='delete'&&<><p className="break-words leading-6 text-zinc-300">将删除「{projectName}」和其中的 {count} 张画布。素材、生成记录和已有快照会保留。可在创作台的项目页恢复最近 10 个已删除项目。</p>
         <div className="mt-5 flex justify-end gap-3"><button disabled={busy} onClick={close}>取消</button><button disabled={busy} className="rounded-lg bg-red-600 px-4 py-2" onClick={()=>run('delete')}>确认删除</button></div></>}
       {busy&&<p className="mt-3 text-zinc-400">正在加载项目…</p>}
       {error&&<p role="alert" className="mt-3 text-rose-300">{error}</p>}
     </section>
   </div>,document.body)}
 </div>
}
