import {WorkflowSettings} from './WorkflowSettings';
import type {CanvasNode,WorkflowValues} from '../types/canvas';
import {useEffect,useRef,useState} from 'react';
import {ChevronDown,GripVertical,Plus} from 'lucide-react';

import {useStudioStore} from '../store/studioStore';

export type Item={id:string;label:string;desc:string;tag?:string;steps:number;isCustom:boolean;featured?:boolean};
type Layout={order:string[];hidden:string[]};
function load(key:string):Layout{
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if(Array.isArray(value?.order)&&Array.isArray(value?.hidden))return value;
  }catch{}
  return {order:[],hidden:[]};
}
export function WorkflowPicker({video,items,active,pick,manage,direction,node,spec}:{
  video:boolean;items:Item[];active:string;node:CanvasNode;spec:()=>Record<string,unknown>;pick:(m:Item,values?:WorkflowValues)=>void;manage:()=>void;direction:string
}){
  const key='qiyu.workflow-menu.'+(video?'video':'image');
  const [layout,setLayout]=useState(()=>load(key));
  const history=useStudioStore(s=>s.queueJobs)
  const recent=[...history].reverse().filter(j=>j.status==='completed'&&j.modelPreset)
  const [query,search]=useState('');
  const [stars,star]=useState<string[]>(()=>localStorage.getItem(key+'.stars')?.split('|')||[]);
  const match=(m:Item)=>(m.label+' '+m.desc+' '+m.id).toLowerCase().includes(query.trim().toLowerCase())
  const [expanded,expand]=useState(false);
  const [menu,setMenu]=useState<Item>();
  const box=useRef<HTMLDivElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const cancel=useRef<()=>void>(()=>{});
  const suppress=useRef(false);
  const toast=useStudioStore(s=>s.pushToast);
  useEffect(()=>()=>cancel.current(),[]);
  function save(next:Layout){
    setLayout(next);
    try{localStorage.setItem(key,JSON.stringify(next))}catch{toast('无法记住列表设置，本次调整仅临时生效','error')}
  }
  const rank=(m:Item)=>{const i=layout.order.indexOf(m.id);return i<0?Infinity:i};
  const sorted=items.filter(m=>!layout.hidden.includes(m.id)).sort((a,b)=>rank(a)-rank(b));
  const built=sorted.filter(m=>!m.isCustom&&match(m)), custom=sorted.filter(m=>m.isCustom&&match(m));
  const first=layout.order.some(id=>built.some(m=>m.id===id))?built.slice(0,2):built.filter(m=>m.featured).slice(0,2);
  const top=first.length===2?first:built.slice(0,2);
  const compact=built.filter(m=>top.includes(m)||m.id===active);
  const hidden=items.filter(m=>layout.hidden.includes(m.id));

  function press(e:React.PointerEvent<HTMLButtonElement>,item:Item){
    if(e.button!==0 || !e.isPrimary)return;
    cancel.current();
    suppress.current=false;
    const el=e.currentTarget, panel=scroll.current!, pointer=e.pointerId;
    const x=e.clientX, y=e.clientY;
    let at=y,drag=false,frame=0,target:HTMLElement|undefined;
    el.setPointerCapture(pointer);
    function mark(){
      const rect=panel.getBoundingClientRect();
      if(at<rect.top+28)panel.scrollTop-=7;
      if(at>rect.bottom-28)panel.scrollTop+=7;
      const rows=Array.from(panel.querySelectorAll<HTMLElement>('[data-group="'+String(item.isCustom)+'"]'));
      const next=rows.find(r=>at<r.getBoundingClientRect().bottom)||rows[rows.length-1];
      if(next!==target){
        if(target)target.style.boxShadow='';
        target=next;
        if(target&&target!==el)target.style.boxShadow='inset 0 '+(rows.indexOf(target)>rows.indexOf(el)?'-3px':'3px')+' #38bdf8';
      }
      frame=requestAnimationFrame(mark);
    }
    const timer=window.setTimeout(()=>{
      drag=true;suppress.current=true;
      el.style.opacity='.55';el.style.cursor='grabbing';
      mark();
    },320);
    function move(ev:PointerEvent){
      if(ev.pointerId!==pointer)return;
      at=ev.clientY;
      if(!drag && Math.hypot(ev.clientX-x,at-y)>8){clearTimeout(timer);suppress.current=true}
      if(drag)ev.preventDefault();
    }
    function stop(){
      clearTimeout(timer);cancelAnimationFrame(frame);
      el.style.opacity='';el.style.cursor='';
      if(target)target.style.boxShadow='';
      el.removeEventListener('pointermove',move);
      el.removeEventListener('pointerup',drop);
      el.removeEventListener('pointercancel',stop);
      el.removeEventListener('lostpointercapture',stop);
      window.removeEventListener('blur',stop);
      if(el.hasPointerCapture(pointer))el.releasePointerCapture(pointer);
      cancel.current=()=>{};
    }
    function drop(ev:PointerEvent){
      if(ev.pointerId!==pointer)return;
      if(drag){at=ev.clientY;cancelAnimationFrame(frame);mark()}
      stop();
      if(!drag||!target||target===el)return;
      if(!item.isCustom)expand(true);
      const group=item.isCustom?custom:built;
      const ids=group.map(m=>m.id),to=ids.indexOf(target.dataset.workflow!);
      if(to<0)return;
      ids.splice(ids.indexOf(item.id),1);ids.splice(to,0,item.id);
      // In a filtered result keep all hidden and nonmatching slots in place.
      const order=items.slice().sort((a,b)=>rank(a)-rank(b)).map(m=>m.id);
      const participating=new Set(ids);
      let next=0;
      save({...layout,order:order.map(id=>participating.has(id)?ids[next++]:id)});
    }
    cancel.current=stop;
    el.addEventListener('pointermove',move);
    el.addEventListener('pointerup',drop);
    el.addEventListener('pointercancel',stop);
    el.addEventListener('lostpointercapture',stop);
    window.addEventListener('blur',stop);
  }

  function row(m:Item){
    return <button type="button" key={m.id} data-workflow={m.id} data-group={String(m.isCustom)}
      onPointerDown={e=>press(e,m)}
      onContextMenu={e=>{
        e.preventDefault();e.stopPropagation();cancel.current();
        setMenu(m);
      }}
      onClick={e=>{if(e.detail && suppress.current){e.preventDefault();return}pick(m)}}
      className={'mb-0.5 flex w-full touch-pan-y select-none items-center gap-1 rounded-xl py-2 pl-1 pr-2 text-left text-zinc-200 hover:bg-white/[.07] '+(m.id===active?(m.isCustom?'bg-emerald-500/20':'bg-sky-500/[.18]'):'')}>
      {recent.find(j=>j.modelPreset===m.id&&j.kind==='image'&&j.result?.url)&&<img loading="lazy" className="h-10 w-10 rounded-lg object-cover" src={recent.find(j=>j.modelPreset===m.id&&j.kind==='image'&&j.result?.url )?.result?.url||undefined}/>}
      <GripVertical size={13} className="shrink-0 cursor-grab touch-none text-zinc-500"/>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2 text-xs font-medium"><span className="truncate">{m.label}</span>
        <span className={'shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] '+(m.isCustom?'text-emerald-300':'text-sky-300')}>{m.tag}</span></span>
        <span className="mt-0.5 block text-[10.5px] text-zinc-400">{m.desc}</span>
      </span>
      <span title="收藏工作流" className="p-1 text-base text-amber-200" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();const next=stars.includes(m.id)?stars.filter(x=>x!==m.id):[...stars,m.id];star(next);localStorage.setItem(key+'.stars',next.join('|'))}}>{stars.includes(m.id)?'★':'☆'}</span>
      <span title="参数与管理" className="p-1" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setMenu(m)}}>···</span>
    </button>
  }
  return <div ref={box} className={'absolute '+direction+' left-0 z-50 flex max-h-[min(430px,70vh)] w-[316px] flex-col rounded-[14px] libtv-glass p-1.5'} onContextMenu={e=>e.preventDefault()}>
    <input className="rounded-lg bg-black/20 p-2 text-xs text-white" placeholder="搜索工作流" value={query} onChange={e=>search(e.target.value)} onKeyDown={e=>e.stopPropagation()}/>
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
      {!query&&recent.some(j=>sorted.some(m=>m.id===j.modelPreset))&&<div className="p-1 text-[11px] text-zinc-400">最近使用　{[...new Set(recent.map(j=>j.modelPreset))].map(id=>sorted.find(m=>m.id===id)).filter((m):m is Item=>!!m).slice(0,3).map(m=><button key={m.id} className="mr-1 max-w-24 truncate rounded bg-white/5 p-1" onClick={()=>pick(m)}>{m.label}</button>)}</div>}
      {sorted.filter(m=>stars.includes(m.id)&&match(m)).map(m=><button key={m.id} className="block w-full truncate p-2 text-left text-xs text-amber-200" onClick={()=>pick(m)}>★ {m.label}</button>)}
      <div className="flex justify-between px-2 py-1 text-[11px] text-zinc-400">内置{video?'视频':'生图'}工作流<span>长按排序 · 右键管理</span></div>
      {(expanded||query?built:compact).map(row)}
      {!built.length&&!custom.length&&query&&<p className="p-3 text-xs text-zinc-400">未找到工作流　<button onClick={()=>search('')} className="text-sky-300">清空搜索</button></p>}
      {!query&&built.length>2&&<button className="flex w-full items-center justify-between px-2 py-2 text-[11px] text-zinc-400" onClick={()=>expand(!expanded)}>
        {expanded?'收起额外内置预设':'展开更多内置预设 ('+(built.length-top.length)+')'}<ChevronDown size={13}/></button>}
      {!!custom.length&&<><div className="border-t border-white/10 px-2 py-2 text-[11px] text-emerald-300">我的自定义工作流 ({custom.length})</div>{custom.map(row)}</>}
      {!!hidden.length&&<details className="p-2 text-[11px] text-zinc-400"><summary className="cursor-pointer">已从列表删除 ({hidden.length})</summary>
        {hidden.map(m=><button key={m.id} className="flex w-full justify-between gap-2 py-2" onClick={()=>{save({...layout,hidden:layout.hidden.filter(id=>id!==m.id)});expand(true)}}><span className="truncate">{m.label}</span><span className="shrink-0 text-sky-300">恢复</span></button>)}
      </details>}
    </div>
    <button onClick={manage} className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-400/35 bg-sky-500/10 py-1.5 text-xs text-sky-200"><Plus size={14}/>导入 / 管理自定义工作流</button>
    {menu&&<WorkflowSettings item={menu} node={node} active={active===menu.id} spec={spec} close={()=>setMenu(undefined)}
      apply={values=>pick(menu,values)} hide={()=>{
        save({...layout,hidden:[...layout.hidden,menu.id]});setMenu(undefined);
        toast('已从列表删除，可在底部恢复','info');
      }}/>}
  </div>
}
