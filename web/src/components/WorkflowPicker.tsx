import {WorkflowSettings} from './WorkflowSettings';
import type {CanvasNode,WorkflowValues} from '../types/canvas';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Check,ChevronDown,GripVertical,Plus,RotateCcw,SlidersHorizontal,Zap} from 'lucide-react';
import {menuKey,modelDefault,saveModelDefault,type ModelItem} from '../data/modelDefaults';

import {useStudioStore} from '../store/studioStore';

export type Item=ModelItem;
type Layout={order:string[];hidden:string[]};
function load(key:string):Layout{
  try{
    const value=JSON.parse(localStorage.getItem(key)||'null');
    if(Array.isArray(value?.order)&&Array.isArray(value?.hidden))return value;
  }catch{}
  return {order:[],hidden:[]};
}
export function WorkflowPicker({video,items,active,pick,manage,manageApis,direction,node,spec}:{
  video:boolean;items:Item[];active:string;node:CanvasNode;spec:()=>Record<string,unknown>;pick:(m:Item,values?:WorkflowValues)=>void;manage:()=>void;manageApis?:()=>void;direction:string
}){
  const kind=video?'video':'image';
  const key=menuKey(kind);
  const defaults=modelDefault(kind,items);
  const defaultId=defaults.model.id;
  const [actions,setActions]=useState<{item:Item;x:number;y:number}>();
  const actionClass='flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-white/10 focus-visible:bg-white/10 disabled:text-zinc-500';
  const [layout,setLayout]=useState(()=>load(key));
  const comfy=useStudioStore(s=>s.comfy);
  const history=useStudioStore(s=>s.queueJobs)
  const recent=[...history].reverse().filter(j=>j.status==='completed'&&j.modelPreset)
  const [query,search]=useState('');
  const [stars,setStars]=useState<string[]>(()=>{
    try{return (localStorage.getItem(key+'.stars')||'').split('|').filter(Boolean)}catch{return []}
  });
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
  const starred=new Set(stars);
  const favorites=sorted.filter(m=>starred.has(m.id)&&match(m)).sort((a,b)=>stars.indexOf(a.id)-stars.indexOf(b.id));
  const remaining=sorted.filter(m=>!starred.has(m.id));
  const built=remaining.filter(m=>!m.isCustom&&!m.isApi&&match(m)), apiItems=remaining.filter(m=>m.isApi&&match(m)), custom=remaining.filter(m=>m.isCustom&&match(m));
  const first=layout.order.some(id=>built.some(m=>m.id===id))?built.slice(0,2):built.filter(m=>m.featured).slice(0,2);
  const top=first.length===2?first:built.slice(0,2);
  const compact=!video?built:built.filter(m=>top.includes(m)||m.id===active||m.id===defaultId);
  const hidden=items.filter(m=>layout.hidden.includes(m.id));

  function saveStars(next:string[]){
    setStars(next);
    try{localStorage.setItem(key+'.stars',next.join('|'))}catch{toast('无法保存收藏，本次调整仅临时生效','error')}
  }
  function toggleStar(m:Item){
    if(starred.has(m.id)){
      saveStars(stars.filter(id=>id!==m.id));
      if(!m.isApi&&!m.isCustom)expand(true);
    }else{
      saveStars([m.id,...stars]);
      if(scroll.current)scroll.current.scrollTop=0;
    }
  }
  const groupFor=(m:Item)=>starred.has(m.id)?'favorites':m.isApi?'api':m.isCustom?'custom':'built';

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
      const groupKey=groupFor(item);
      const rows=Array.from(panel.querySelectorAll<HTMLElement>('[data-group="'+groupKey+'"]'));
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
      const pinned=starred.has(item.id);
      if(!pinned&&!item.isCustom&&!item.isApi)expand(true);
      const group=pinned?favorites:item.isApi?apiItems:item.isCustom?custom:built;
      const ids=group.map(m=>m.id),to=ids.indexOf(target.dataset.workflow!);
      if(to<0)return;
      ids.splice(ids.indexOf(item.id),1);ids.splice(to,0,item.id);
      // In a filtered result keep all hidden and nonmatching slots in place.
      const order=pinned?stars:items.slice().sort((a,b)=>rank(a)-rank(b)).map(m=>m.id);
      const participating=new Set(ids);
      let next=0;
      const reordered=order.map(id=>participating.has(id)?ids[next++]:id);
      if(pinned)saveStars(reordered);
      else save({...layout,order:reordered});
    }
    cancel.current=stop;
    el.addEventListener('pointermove',move);
    el.addEventListener('pointerup',drop);
    el.addEventListener('pointercancel',stop);
    el.addEventListener('lostpointercapture',stop);
    window.addEventListener('blur',stop);
  }

  function showActions(e:React.MouseEvent,m:Item){
    e.preventDefault();
    e.stopPropagation();
    cancel.current();
    const rect=e.currentTarget.getBoundingClientRect();
    setActions({item:m,x:e.clientX||rect.left,y:e.clientY||rect.bottom});
  }

  function chooseDefault(m?:Item){
    try{
      saveModelDefault(kind,m?.id);
      const label=video?'视频':'图片';
      toast(m?'新建'+label+'节点默认使用「'+m.label+'」':'已恢复'+label+'系统默认模型','success');
      setActions(undefined);
    }catch{toast('无法保存默认模型，请检查本地存储','error')}
  }

  function row(m:Item){
    const groupKey=groupFor(m);
    const rd=!m.isCustom&&!m.isApi&&comfy.connected&&comfy.mode!=='cloud'?comfy.presetReadiness?.[m.id]:undefined;
    const missingCount=rd&&!rd.ready?rd.missing.length:0;
    const missingTip=missingCount>0
      ? ` · 缺少 ${missingCount} 个权重：${rd!.missing.map(x=>x.filename).join('、')}${rd!.totalMissingSizeLabel?`（约 ${rd!.totalMissingSizeLabel}）`:''}`
      : '';
    return <button type="button" key={m.id} data-workflow={m.id} data-group={groupKey}
      onPointerDown={e=>press(e,m)}
      onContextMenu={e=>showActions(e,m)}
      title={m.label+' · 右键设置默认模型'+missingTip}
      onClick={e=>{if(e.detail && suppress.current){e.preventDefault();return}pick(m)}}
      className={'mb-0.5 flex w-full touch-pan-y select-none items-center gap-1 rounded-xl py-2 pl-1 pr-2 text-left text-zinc-200 hover:bg-white/[.07] '+(m.id===active?(m.isApi?'bg-amber-500/20':m.isCustom?'bg-emerald-500/20':'bg-sky-500/[.18]'):'')}>
      <GripVertical size={13} className="shrink-0 cursor-grab touch-none text-zinc-500"/>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-1.5 text-xs font-medium"><span className="truncate">{m.label}</span>
        <span className="flex shrink-0 items-center gap-1">
          {missingCount>0&&(
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300" title={missingTip.slice(3)}>
              缺 {missingCount} 权重
            </span>
          )}
          {m.id===defaultId
            ? <span className="rounded bg-sky-400/15 px-1.5 py-0.5 text-[10px] text-sky-300" title={m.tag}>默认</span>
            : <span className={'max-w-[92px] truncate rounded bg-white/10 px-1.5 py-0.5 text-[10px] '+(m.isApi?'text-amber-300':m.isCustom?'text-emerald-300':'text-sky-300')}>{m.tag}</span>}
        </span></span>
        <span className="mt-0.5 block text-[10.5px] text-zinc-400">{m.desc}</span>
      </span>
      <span title={starred.has(m.id)?'取消收藏':'收藏并置顶'} className="p-1 text-base text-amber-200"
        onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();toggleStar(m)}}>{starred.has(m.id)?'★':'☆'}</span>
      <span title={m.isApi?'更多操作':'参数与管理'} className="p-1" onPointerDown={e=>e.stopPropagation()}
        onClick={e=>{e.stopPropagation();if(m.isApi)showActions(e,m);else setMenu(m)}}>···</span>
    </button>
  }
  return <div ref={box} className={'absolute '+direction+' left-0 z-50 flex max-h-[min(450px,72vh)] w-[328px] flex-col rounded-[14px] libtv-glass p-1.5'} onContextMenu={e=>e.preventDefault()}>
    <input className="rounded-lg bg-black/20 p-2 text-xs text-white" placeholder="搜索本地模型 / 商业 API / 工作流" value={query} onChange={e=>search(e.target.value)} onKeyDown={e=>e.stopPropagation()}/>
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5 [overflow-anchor:none]">
      {!!favorites.length&&<div className="mb-1 border-b border-white/10 pb-1">
        <div className="flex justify-between px-2 py-1 text-[11px] text-amber-200">我的收藏 ({favorites.length})<span className="text-zinc-400">长按排序</span></div>
        {favorites.map(row)}
      </div>}
      {!query&&recent.some(j=>remaining.some(m=>m.id===j.modelPreset))&&<div className="p-1 text-[11px] text-zinc-400">最近使用　{[...new Set(recent.map(j=>j.modelPreset))].map(id=>remaining.find(m=>m.id===id)).filter((m):m is Item=>!!m).slice(0,3).map(m=><button key={m.id} className="mr-1 max-w-24 truncate rounded bg-white/5 p-1" onContextMenu={e=>showActions(e,m)} onClick={()=>pick(m)}>{m.label}</button>)}</div>}
      {!!built.length&&<div className="flex justify-between px-2 py-1 text-[11px] text-zinc-400">本地开源{video?'视频':'生图'}引擎<span>长按排序 · 右键管理</span></div>}
      {(expanded||query?built:compact).map(row)}
      {!favorites.length&&!built.length&&!apiItems.length&&!custom.length&&query&&<p className="p-3 text-xs text-zinc-400">未找到模型或工作流　<button onClick={()=>search('')} className="text-sky-300">清空搜索</button></p>}
      {!query&&built.length>compact.length&&<button className="flex w-full items-center justify-between px-2 py-2 text-[11px] text-zinc-400" onClick={()=>expand(!expanded)}>
        {expanded?'收起额外本地预设':'展开更多本地预设 ('+(built.length-compact.length)+')'}<ChevronDown size={13}/></button>}
      {!!apiItems.length&&<><div className="mt-1 flex items-center justify-between border-t border-white/10 px-2 py-2 text-[11px] text-amber-300"><span className="flex items-center gap-1"><Zap size={12}/>商业闭源 API ({apiItems.length})</span><span className="text-[10px] text-zinc-400">0 显存 · 多并发</span></div>{apiItems.map(row)}</>}
      {!!custom.length&&<><div className="mt-1 border-t border-white/10 px-2 py-2 text-[11px] text-emerald-300">我的自定义工作流 ({custom.length})</div>{custom.map(row)}</>}
      {!!hidden.length&&<details className="p-2 text-[11px] text-zinc-400"><summary className="cursor-pointer">已从列表删除 ({hidden.length})</summary>
        {hidden.map(m=><button key={m.id} className="flex w-full justify-between gap-2 py-2" onClick={()=>{save({...layout,hidden:layout.hidden.filter(id=>id!==m.id)});expand(true)}}><span className="truncate">{m.label}</span><span className="shrink-0 text-sky-300">恢复</span></button>)}
      </details>}
    </div>
    <div className="mt-1 grid grid-cols-2 gap-1.5">
      {manageApis&&<button onClick={manageApis} className="flex items-center justify-center gap-1 rounded-xl border border-dashed border-amber-400/40 bg-amber-500/10 py-1.5 text-[11.5px] text-amber-200 hover:bg-amber-500/20"><Zap size={13}/>配置商业 API</button>}
      <button onClick={manage} className={'flex items-center justify-center gap-1 rounded-xl border border-dashed border-sky-400/35 bg-sky-500/10 py-1.5 text-[11.5px] text-sky-200 hover:bg-sky-500/20 '+(manageApis?'':'col-span-2')}><Plus size={13}/>自定义工作流</button>
    </div>
    {actions&&createPortal(<div data-console-pop="model" className="fixed inset-0 z-[360]"
      onPointerDown={e=>e.stopPropagation()} onMouseDown={e=>e.stopPropagation()} onWheel={e=>e.stopPropagation()}
      onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)setActions(undefined)}}
      onContextMenu={e=>{e.preventDefault();e.stopPropagation();setActions(undefined)}}
      onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')setActions(undefined)}}>
      <div role="menu" aria-label={actions.item.label} className="absolute w-52 rounded-xl border border-white/10 bg-[#202024] p-1.5 text-zinc-100 shadow-2xl"
        style={{left:Math.max(8,Math.min(actions.x,window.innerWidth-216)),top:Math.max(8,Math.min(actions.y,window.innerHeight-170))}}>
        <p className="truncate px-3 py-1.5 text-[11px] text-zinc-400">{actions.item.label}</p>
        <button type="button" role="menuitem" autoFocus={actions.item.id!==defaultId||!!defaults.preset}
          disabled={actions.item.id===defaultId&&!defaults.preset} className={actionClass+' text-sky-300'} onClick={()=>chooseDefault(actions.item)}>
          <Check size={14}/>{actions.item.id===defaultId&&!defaults.preset?'已是默认模型':'设为默认'+(video?'视频':'图片')+'模型'}
        </button>
        {defaults.hasOverride&&<button type="button" role="menuitem" className={actionClass} onClick={()=>chooseDefault()}>
          <RotateCcw size={14}/>恢复系统默认</button>}
        <button type="button" role="menuitem" autoFocus={actions.item.id===defaultId&&!defaults.preset} className={actionClass}
          onClick={()=>{setActions(undefined);if(actions.item.isApi)manageApis?.();else setMenu(actions.item)}}>
          <SlidersHorizontal size={14}/>{actions.item.isApi?'配置商业 API':'参数与管理'}
        </button>
      </div>
    </div>,document.body)}
    {menu&&<WorkflowSettings item={menu} node={node} active={active===menu.id} spec={spec} close={()=>setMenu(undefined)}
      apply={values=>pick(menu,values)} hide={()=>{
        save({...layout,hidden:[...layout.hidden,menu.id]});setMenu(undefined);
        toast('已从列表删除，可在底部恢复','info');
      }}/>}
  </div>
}
