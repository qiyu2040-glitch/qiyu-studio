import {useId,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,GripVertical,Copy,Plus,Trash2} from 'lucide-react';

export type Card={id:string;visual:string;character:string;location:string;duration:string;dialogueAudio:string;scale?:string;camera?:string;customDuration?:boolean};
export const blankCard=(seconds:number):Card=>({id:crypto.randomUUID(),visual:'',character:'',location:'',scale:'中景',camera:'固定机位',duration:String(seconds),dialogueAudio:''});

export function ShotCards({id,cards,change,actors,places,seconds,limit,remaining}:{
  id:string;cards:Card[];change:(rows:Card[])=>void;actors:string[];places:string[];seconds:number;limit:number;remaining:number
}){
  const key=useId(),list=useRef<HTMLDivElement>(null),drag=useRef('');
  const [inherit,setInherit]=useState(true);
  const insert=(at:number,copy=false)=>{
    if(cards.length>=remaining)return;
    const previous=cards[at],row=blankCard(seconds);
    if(copy)Object.assign(row,{...previous,id:row.id,customDuration:previous.customDuration});
    else if(inherit)Object.assign(row,{character:previous.character,location:previous.location});
    const next=cards.slice();next.splice(at+1,0,row);change(next);
    requestAnimationFrame(()=>{
      const item=list.current?.children[at+1];
      item?.scrollIntoView({block:'nearest'});
      const area=item?.querySelector('textarea');
      area?.focus({preventScroll:true});if(copy)area?.select();
    });
  };
  const move=(from:number,to:number)=>{
    if(from<0||to<0||to>=cards.length||from===to)return;
    const copy=[...cards];copy.splice(to,0,copy.splice(from,1)[0]);change(copy);
    requestAnimationFrame(()=>list.current?.children[to]?.scrollIntoView({block:'nearest'}));
  };
  return <>
    <datalist id={key+'cast'}>{actors.map(n=><option key={n} value={n}/>)}</datalist>
    <datalist id={key+'scene'}>{places.map(n=><option key={n} value={n}/>)}</datalist>
    <datalist id={key+'scale'}>{['大远景','远景','全景','中景','中近景','近景','特写','大特写'].map(v=><option key={v} value={v}/>)}</datalist>
    <datalist id={key+'camera'}>{['固定机位','缓慢推近','拉远','横移','跟拍','环绕','摇镜'].map(v=><option key={v} value={v}/>)}</datalist>
    <div className="shot-cards" ref={list}>
      {cards.map((c,i)=>{
        const set=(k:keyof Card,v:string)=>change(cards.map(card=>card.id===c.id?{...card,[k]:v,...(k==='duration'?{customDuration:true}:{})}:card));
        const label='第 '+(i+1)+' 镜';
        return <section key={c.id} id={id+'-card-'+c.id} onDragOver={e=>{if(drag.current)e.preventDefault()}}
          onDrop={e=>{if(!drag.current)return;e.preventDefault();e.stopPropagation();move(cards.findIndex(a=>a.id===drag.current),i);drag.current=''}}>
          <div className="shot-actions">
            <span className="shot-grab" title="拖动排序" draggable onDragStart={e=>{drag.current=c.id;e.dataTransfer.setData('text/shot-card',c.id)}} onDragEnd={()=>drag.current=''}>
              <GripVertical size={15}/>{label}</span>
            <input aria-label={label+'时长'} type="number" min={1} max={limit} value={c.duration} onChange={e=>set('duration',e.target.value)}/>秒
            <button type="button" aria-label={'复制'+label} disabled={cards.length>=remaining} onClick={()=>insert(i,true)}><Copy size={13}/>复制</button>
            <button type="button" aria-label={label+'上移'} disabled={!i} onClick={()=>move(i,i-1)}><ArrowUp size={14}/></button>
            <button type="button" aria-label={label+'下移'} disabled={i===cards.length-1} onClick={()=>move(i,i+1)}><ArrowDown size={14}/></button>
            <button type="button" aria-label={label+'移除'} onClick={()=>{
              if([c.visual,c.dialogueAudio,c.character,c.location].some(Boolean)&&!confirm('移除这张手写草稿卡片？已写入的镜头不变。'))return;
              change(cards.length>1?cards.filter(k=>k.id!==c.id):[blankCard(seconds)]);
            }}><Trash2 size={14}/></button>
          </div>
          <div className="shot-cast-fields">
            <input list={key+'cast'} aria-label={label+'角色'} placeholder="角色，多人用顿号分开" value={c.character} onChange={e=>set('character',e.target.value)}/>
            <input list={key+'scene'} aria-label={label+'场景'} placeholder="场景" value={c.location} onChange={e=>set('location',e.target.value)}/>
          </div>
          <div className="shot-cast-fields">
            <label>景别<input list={key+'scale'} aria-label={label+'景别'} value={c.scale??'中景'} onChange={e=>set('scale',e.target.value)}/></label>
            <label>运镜<input list={key+'camera'} aria-label={label+'运镜'} value={c.camera??'固定机位'} onChange={e=>set('camera',e.target.value)}/></label>
          </div>
          <textarea aria-label={label+'画面'} placeholder="这个镜头里发生了什么？" rows={2} value={c.visual} onChange={e=>set('visual',e.target.value)}/>
          <input aria-label={label+'声音'} placeholder="对白或环境声（可选）" value={c.dialogueAudio} onChange={e=>set('dialogueAudio',e.target.value)}/>
        </section>
      })}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="story-add-card" disabled={cards.length>=remaining} onClick={()=>insert(cards.length-1)}><Plus size={14}/>再加一镜</button>
      <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300"><input type="checkbox" checked={inherit} onChange={e=>setInherit(e.target.checked)}/>沿用上一镜的角色和场景</label>
    </div>
  </>;
}
