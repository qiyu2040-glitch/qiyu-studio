import {blankCard, ShotCards, type Card} from './ShotCards';
import {readLocal,writeLocal,useFormDraft} from './storyLocal';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Loader2, PenLine, Plus, UsersRound, X } from 'lucide-react';
import type { CharacterItem, ScriptBible, ScriptShot } from '../../types/canvas';
import { api } from '../../services/api';
import { castOptions, manualDraft, mergeDraft, restoreCast, selectedBible, textBible, withAnchors, type Draft } from '../../data/shotDraft';
import { storyKey, actorAlias, examplePortrait, displayLens } from '../../data/storyRefs';

const field='rounded-lg bg-black/25 px-3 py-2 text-sm text-zinc-100 border border-white/10 outline-none focus:border-sky-400/70 placeholder:text-zinc-500';
const small='rounded-lg px-3 py-2 text-zinc-300 hover:bg-white/10 disabled:opacity-40';
const primary='inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-300 px-4 py-2 font-medium text-zinc-950 hover:bg-sky-200 disabled:opacity-40';

// Adapted from StoryBored's MentionTextarea, now using local characters, scenes and IME input.
// Full credits and license in public/licenses/storyboard.txt.
function mentionAt(value:string,caret:number) {
  const m=/(^|[\s，、,])([@＠#＃])([^\s，,、。；;：:！？@＠#＃【】]*)$/u.exec(value.slice(0,caret));
  return m ? {start:caret-m[3].length-1, end:caret, query:storyKey(m[3]), cast:/[@＠]/.test(m[2])} : null;
}

function ShotText({value,onChange,actors,places}:{
  value:string; onChange:(v:string)=>void; actors:string[]; places:string[];
}) {
  const ref=useRef<HTMLTextAreaElement>(null);
  const [mention,setMention]=useState<ReturnType<typeof mentionAt>>(null);
  const [highlight,setHighlight]=useState(0);
  const matches=mention?(mention.cast?actors:places).filter(n=>storyKey(n).includes(mention.query)).slice(0,7):[];
  function refresh(el:HTMLTextAreaElement) {
    setMention(el.selectionStart===el.selectionEnd?mentionAt(el.value,el.selectionStart):null);
    setHighlight(0);
  }
  function insert(name:string) {
    if(!mention||!name)return;
    const token=(mention.cast?'@':'#')+(/[\s，,、。；;：:！？@＠#＃]/.test(name)?'【'+name+'】':name)+' ';
    onChange(value.slice(0,mention.start)+token+value.slice(mention.end));
    const caret=mention.start+token.length;
    setMention(null);
    requestAnimationFrame(()=>{ref.current?.focus();ref.current?.setSelectionRange(caret,caret)});
  }
  return <div className="story-shot-text">
    <textarea ref={ref} aria-label="手写镜头内容" rows={7} className={field+' w-full leading-7 resize-y'}
      placeholder={'4s @林夏 #站台 收起车票，回头看向站台尽头。 | 林夏：走吧。\n6s #站台 空镜，车门关上。'}
      value={value} onChange={e=>{onChange(e.target.value);refresh(e.target)}}
      onClick={e=>refresh(e.currentTarget)} onBlur={()=>setMention(null)}
      onKeyUp={e=>{if(['ArrowLeft','ArrowRight','End','Home'].includes(e.key)) refresh(e.currentTarget)}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing||e.keyCode===229||!matches.length)return;
        if(['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key)){
          e.preventDefault();e.stopPropagation();
          if(e.key==='Escape')setMention(null);
          else if(e.key==='Enter'||e.key==='Tab')insert(matches[highlight]);
          else setHighlight(i=>(i+(e.key==='ArrowUp'?-1:1)+matches.length)%matches.length);
        }
      }}/>
    {matches.length>0&&<div className="flex flex-wrap items-center gap-1 mt-1 text-xs">
      {matches.map((name,i)=><button type="button" key={name} onMouseDown={e=>e.preventDefault()} onClick={()=>insert(name)}
        className={'rounded-lg px-2 py-1 '+(i===highlight?'bg-sky-400/20 text-sky-200':'bg-white/5 hover:bg-white/10')}>{mention?.cast?'@':'#'}{name}</button>)}
      <span className="text-zinc-400">↑ ↓ 选择 · Enter 插入 · Esc 收起</span>
    </div>}
  </div>;
}

type InputDraft={extra:string[];names:string[];newName:string;place:string;text:string;count:number;seconds:number;cards:Card[];useCards:boolean};
function Portrait({src,name,scene=false}:{src?:string;name:string;scene?:boolean}){
  const [failed,fail]=useState('');
  return <span aria-hidden className={scene?'story-portrait is-scene':'story-portrait'}>
    {src&&failed!==src?<img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>fail(src)}/>:name.slice(0,1)}
  </span>;
}

type Props={
  kind:'cast'|'manual'; bible:ScriptBible|null; library:CharacterItem[]; shots:ScriptShot[];
  seconds:number; count:number; limit:number; h3Context:boolean; h3MultiShot:boolean;
  onApply:(draft:Draft)=>void;
  embedded?:{settings:React.ReactNode; busy:boolean;simple:boolean};
  connected?:boolean; localKey?:string; images?:Map<string,string>;
  onClose?:()=>void;
};
export function ShotComposer(props:Props) {
  const {kind,bible,library,shots,limit,onApply,onClose,embedded}=props;
  const applyPreview=useRef(onApply);
  const dialog=useRef<HTMLDialogElement>(null);
  const pending=useRef<AbortController|null>(null);
  const manual=kind==='manual';
  const locationsId=useId();
  const remaining=120-shots.length;
  const base=useMemo(()=>withAnchors(bible,shots,library),[bible,shots,library]);
  const draftKey=props.localKey;
  const [saved]=useState(()=>draftKey?readLocal<InputDraft|null>(draftKey,null):null);
  const [extra,setExtra]=useState<string[]>(saved?.extra||[]);
  const actors=useMemo(()=>{
    const existing=castOptions(base,library);
    return [...existing,...extra.filter(n=>!existing.some(c=>storyKey(c.name)===storyKey(n)))
      .map(name=>({name,slot:0,appearanceLock:'',anchorPrompt:'',referenceUrl:undefined}))];
  },[base,library,extra]);
  const [names,setNames]=useState(()=>saved?.names||base.characters.slice(0,8).map(c=>c.name));
  const [newName,setNewName]=useState(saved?.newName||'');
  const [place,setPlace]=useState(()=>saved?.place??(base.locations.length===1?base.locations[0].name:''));
  const [text,setText]=useState(saved?.text||'');
  const [count,setCount]=useState(saved?.count??Math.min(props.count,remaining));
  const [seconds,setSeconds]=useState(saved?.seconds??(manual?Math.min(5,limit):Math.min(props.seconds,Math.max(1,remaining)*limit)));
  const [useCards,showCards]=useState(saved?.useCards??!!embedded?.simple);
  const [cards,changeCards]=useState<Card[]>(()=>saved?.cards||[blankCard(seconds)]);
  const inputs={names,extra,newName,place,text,count,seconds,cards,useCards};
  const cache=useFormDraft(draftKey,inputs);
  const finish=()=>{
    cache.clear();
    if(!draftKey||!manual)return;
    // Two independent inputs. Keep a non-empty alternative draft after submitting one.
    if(useCards&&text.trim())writeLocal(draftKey,{...inputs,useCards:false,cards:[blankCard(seconds)]});
    if(!useCards&&cards.some(c=>c.visual||c.character||c.location||c.dialogueAudio))
      writeLocal(draftKey,{...inputs,useCards:true,text:''});
  };
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [preview,setPreview]=useState<{draft:Draft; note:string; fallback:boolean}|null>(null);
  const countNeeded=Math.max(count,Math.ceil(seconds/limit));
  const showDialog=!embedded||busy||!!preview;
  useEffect(()=>{
    const el=dialog.current;
    if(!showDialog||!el)return;
    el.showModal();
    return ()=>el.close();
  },[showDialog]);
  useEffect(()=>()=>pending.current?.abort(),[]);
  function dismiss(){
    if(busy)return;
    if(embedded){setPreview(null);setError('')}
    else onClose?.();
  }
  const toggle=(name:string)=>setNames(old=>old.includes(name)?old.filter(n=>n!==name):[...old,name]);
  function addName(){
    const name=newName.trim();
    if(!name)return;
    if(/[,，、;；|/【】@#]/.test(name)){setError('请一次添加一个名字，去掉分隔符。');return}
    const exact=actors.find(c=>storyKey(c.name)===storyKey(name));
    const matches=actors.filter(c=>actorAlias(c.name)===storyKey(name));
    if(!exact&&matches.length>1){setError('有多个同名角色，请从上方选择完整名称。');return}
    const existing=exact||matches[0];
    if(!existing)setExtra(old=>[...old,name]);
    if(!names.includes(existing?.name||name))toggle(existing?.name||name);
    setNewName('');setError('');
  }
  async function prepare(){
    if(busy||embedded?.busy)return;
    // Check the script revision captured before any async work, never the latest render.
    applyPreview.current=onApply;
    setError('');
    try {
      if(manual){
        if(useCards){
          const invalid=cards.findIndex(c=>!c.duration||!Number.isInteger(+c.duration)||+c.duration<1||+c.duration>limit);
          if(invalid>=0)throw Error('第 '+(invalid+1)+' 镜需填写 1–'+limit+' 整秒。');
        }
        const draft=manualDraft(useCards?JSON.stringify(cards):text,seconds,limit,base,remaining,library);
        setPreview({draft:{...draft,provider:'手写分镜',usedFallback:false},note:'本地解析完成',fallback:false});return;
      }
      let activeActors=actors, activeNames=names;
      const pendingName=newName.trim();
      if(pendingName){
        if(/[,，、;；|/【】@#]/.test(pendingName))throw Error('请一次添加一个名字，去掉分隔符。');
        const exact=actors.find(c=>storyKey(c.name)===storyKey(pendingName));
        const matches=actors.filter(c=>actorAlias(c.name)===storyKey(pendingName));
        if(!exact&&matches.length>1)throw Error('有多个同名角色，请从上方选择完整名称。');
        const existing=exact||matches[0];
        const resolvedName=existing?.name||pendingName;
        if(!existing){
          activeActors=[...actors,{name:pendingName,slot:0,appearanceLock:'',anchorPrompt:'',referenceUrl:undefined}];
          setExtra(old=>old.some(n=>storyKey(n)===storyKey(pendingName))?old:[...old,pendingName]);
        }
        if(!activeNames.includes(resolvedName)){
          activeNames=[...activeNames,resolvedName];
          setNames(activeNames);
        }
        setNewName('');
      }
      const picked=activeActors.filter(c=>activeNames.includes(c.name)).sort((a,b)=>activeNames.indexOf(a.name)-activeNames.indexOf(b.name));
      if(picked.length!==activeNames.length){setNames(picked.map(c=>c.name));throw Error('角色列表已变化，请重新确认出场角色。')}
      if(!picked.length||picked.length>8)throw Error('请选定 1 到 8 位出场角色。');
      if(!Number.isInteger(seconds)||!Number.isInteger(count)||count<1||countNeeded>remaining||seconds<countNeeded)
        throw Error('请填写整秒和镜数，每镜至少 1 秒。本次最多可追加 '+remaining+' 镜。');
      const chosen=selectedBible(base,picked,place.trim());
      const idea=text.trim();
      const subject=activeNames.join('、');
      const story=idea ? (activeNames.some(n=>idea.includes(n)||idea.toLowerCase().includes(actorAlias(n)))?idea:subject+'，'+idea) : subject;
      const source=(place.trim()?'场景：'+place.trim()+'\n':'')+story;
      setBusy(true);
      const request=new AbortController();
      pending.current=request;
      const result=await api.breakdownScript({castOnly:true,inputMode:'idea',story:source,shotCount:countNeeded,targetDurationSec:seconds,
        maxSeconds:limit,bible:textBible(chosen),storyboardSkillId:'storyboard_director_continuity',
        h3Context:props.h3Context,h3MultiShot:props.h3MultiShot},request.signal);
      if(request.signal.aborted)return;
      if(!result.shots?.length||result.shots.length>remaining)throw Error('模型返回的镜数不适用，请调整镜数后再试。');
      const generated=(result.shots as unknown as ScriptShot[]).map(({sourceText,sourceLine,...s},i)=>{
        if(!Number.isInteger(s.duration)||s.duration<1||s.duration>limit)throw Error('第 '+(i+1)+' 镜时长超出模型范围。');
        return {...s,...(sourceText&&source.includes(sourceText)?{sourceText,sourceLine}:{}),id:crypto.randomUUID(),shotNumber:i+1};
      });
      const draft=mergeDraft(base,shots,{
        shots:generated,source,bible:restoreCast(result.bible,chosen),
        provider:result.provider,usedFallback:Boolean(result.usedFallback),fallbackReason:result.fallbackReason||'',
      },library);
      setPreview({draft,note:result.usedFallback?'含离线模板镜头，请复核剧情和动作。'+(result.fallbackReason||''):result.provider,
        fallback:!!result.usedFallback});
    }catch(err){
      setError(pending.current?.signal.aborted?'已停止等待。已提交的模型请求可能仍在运行并计费。':
        err instanceof Error?err.message:'未能生成草稿，请检查输入。');
    }finally{pending.current=null;setBusy(false)}
  }
  const duration=preview?.draft.shots.reduce((total,s)=>total+s.duration,0);
  const manualFields=<div className={embedded?'story-entry-editor story-manual':'space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="story-switch">{[true,false].map(flag=><button type="button" key={String(flag)} aria-pressed={useCards===flag}
          onClick={()=>{showCards(flag);setError('')}}>{flag?'镜头卡片':'文本 / JSON'}</button>)}</div>
        <label className="text-zinc-400">默认时长 <input className={field+' w-20'} type="number" min={1} max={limit} value={seconds||''} onChange={e=>{
          const next=+e.target.value;setSeconds(next);
          if(Number.isInteger(next)&&next>0&&next<=limit)changeCards(rows=>rows.map(row=>
            !row.customDuration?{...row,duration:String(next)}:row));
        }}/> 秒</label>
      </div>
      {useCards?<ShotCards id={locationsId} cards={cards} change={changeCards} actors={actors.map(c=>c.name)} places={base.locations.map(l=>l.name)}
        limit={limit} seconds={seconds} remaining={remaining}/>:<ShotText value={text} onChange={setText} actors={actors.map(c=>c.name)} places={base.locations.map(l=>l.name)}/>}
      {!useCards&&<small className="text-zinc-400">一行一镜，也可粘贴分镜 JSON</small>}
      {!embedded&&!useCards&&<p className="text-xs leading-5 text-zinc-400">时长、@角色、#场景与动作之间用空格分隔，竖线后写对白或声音。每镜 1–{limit} 秒。<br/>只在本地解析，不调用 AI。</p>}
  </div>;
  const pickActors=<>
      <div className="flex items-center justify-between"><span>出场角色 <span className="text-sky-300">{names.length} / 8</span></span>
        <button type="button" className="text-xs text-zinc-400 hover:text-white" onClick={()=>setNames([])}>取消选择</button></div>
      {actors.length>0&&<div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
        {actors.map(c=><button key={c.name} type="button" aria-pressed={names.includes(c.name)} onClick={()=>toggle(c.name)}
          className={'flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-2 '+(names.includes(c.name)?'bg-sky-400/10 border-sky-400/50 text-sky-200':'bg-white/5 border-white/5 hover:border-white/20')}>
          <Portrait src={c.referenceUrl||props.images?.get('character:'+c.name)||examplePortrait(c.name,library)} name={c.name}/>
          <span className="truncate">{c.name}</span>{names.includes(c.name)&&<Check size={14}/>}</button>)}
      </div>}
      <div className="flex gap-2">
        <input aria-label="新角色名" className={field+' min-w-0 flex-1'} placeholder="输入新角色名，回车添加" value={newName}
          onChange={e=>setNewName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();addName()}}}/>
        <button type="button" className={small+' flex items-center gap-1 bg-white/5'} onClick={addName}><Plus size={15}/>添加角色</button>
      </div>
  </>;
  const framing=<>
      <div className="flex flex-wrap gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1">场景
          <input list={locationsId} className={field+' min-w-0'} placeholder="可选，如夜间站台" value={place} onChange={e=>setPlace(e.target.value)}/>
          <datalist id={locationsId}>{base.locations.map(l=><option key={l.name} value={l.name}/>)}</datalist>
        </label>
        <label className="flex flex-col gap-1">新增时长（秒）<input className={field+' w-28'} min={1} max={remaining*limit} type="number" value={seconds||''} onChange={e=>setSeconds(+e.target.value)}/></label>
        <label className="flex flex-col gap-1">新增镜数<input className={field+' w-24'} min={1} max={remaining} type="number" value={count||''} onChange={e=>setCount(+e.target.value)}/></label>
      </div>
      {!!base.locations.length&&<div className="story-places">{base.locations.map(l=>
        <button type="button" key={l.name} aria-pressed={place===l.name} onClick={()=>setPlace(place===l.name?'':l.name)}>
          <Portrait src={l.referenceUrl||props.images?.get('scene:'+l.name)} name={l.name} scene/>{l.name}
        </button>)}</div>}
  </>;
  const idea=<label className="flex flex-col gap-1.5">故事想法（可选）<textarea className={field} rows={3} placeholder="她想要什么？谁挡住了她？可直接粘贴整段剧情。" value={text} onChange={e=>setText(e.target.value)}/></label>;
  const castNote=<p className="text-xs leading-5 text-zinc-400">{props.connected?'将提交文字设定和剧情，商业模型可能计费。':'优先使用本地编剧。没有模型时，填写剧情可离线拆镜，留空将演示「旧信」。'}仅提交文字，内置头像仅供辨认。{countNeeded>count&&<span className="text-amber-300"> 单镜上限 {limit} 秒，将按 {countNeeded} 镜拆分。</span>}</p>;
  const feedback=<>{cache.failed?<p role="alert" className="text-amber-300">本地草稿写入失败，请先复制当前输入。</p>:
    saved&&<small className="text-sky-300">已恢复本机草稿</small>}{(error||remaining<1)&&<p role="alert" className="text-rose-300">{remaining<1?'当前剧本已达 120 镜，请新建剧本。':error}</p>}</>;
  const destination=<span className="mr-auto text-xs text-zinc-400">{shots.length?'已保留原有 '+shots.length+' 镜，将追加到末尾':'确认后写入分镜表，不会启动渲染'}</span>;
  const prepareButton=<button type="button" className={primary} disabled={busy||embedded?.busy||remaining<1||(manual?(useCards?!cards.some(c=>c.visual.trim()||c.dialogueAudio.trim()):!text.trim()):!names.length&&!newName.trim())} onClick={prepare}>{busy?<><Loader2 size={15} className="animate-spin"/>编剧生成中…</>:manual?'预览分镜':'生成分镜草稿'}</button>;
  return <>
    {embedded&&<>
      {manual?manualFields:<div className="story-entry-editor story-cast">{pickActors}{idea}</div>}
      <div className="story-entry-settings">
        {manual?<div className="story-manual-help">
          {useCards?<><div>按拍摄顺序填写镜头</div><p>拖动镜号排序，也可以用 ↑ ↓ 调整顺序。每镜 1–{limit} 秒。</p><p>卡片和文本草稿分别保留，仅预览当前页，不调用 AI。</p>
            <strong className="mt-2">草稿顺序 · {cards.length} 镜 / {cards.reduce((n,c)=>n+(Number(c.duration)||0),0)} 秒</strong>
            <div className="story-order">{cards.map((c,i)=><button type="button" key={c.id} onClick={()=>{
              const el=document.getElementById(locationsId+'-card-'+c.id);
              el?.scrollIntoView({block:'nearest'});el?.querySelector('textarea')?.focus({preventScroll:true});
            }}><span>{String(i+1).padStart(2,'0')}</span><span>{c.visual||c.location||'待填写画面'}</span><small>{c.duration||'—'}s</small></button>)}</div>
          </>:<>
          <div>书写格式</div>
          <p><span>时长</span> <span>@角色</span> <span>#场景</span> 动作描述 <span>|</span> 对白或声音</p>
          <p>各项用空格分开，每镜 1–{limit} 秒。仅在本地解析，不调用 AI。</p></>}
        </div>:framing}
        {embedded.settings}
        {!manual&&castNote}
        {!showDialog&&feedback}
        <div className="mt-auto flex flex-wrap items-center gap-2">{destination}{prepareButton}</div>
      </div>
    </>}
    {showDialog&&<dialog ref={dialog} aria-labelledby="shot-composer-title"
    className="m-auto w-[680px] max-w-[94vw] max-h-[88vh] overflow-hidden rounded-2xl border border-white/10 bg-[#19191d] p-0 text-[13px] text-zinc-200 shadow-2xl backdrop:bg-black/65"
    onMouseDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
    onCancel={e=>{e.preventDefault();dismiss()}}>
    <div className="flex max-h-[87vh] flex-col">
      <header className="flex items-center justify-between border-b border-white/[.07] px-5 py-3">
        <h3 id="shot-composer-title" className="flex items-center gap-2 text-[15px] font-semibold text-white">
          {manual?<PenLine size={17} className="text-sky-300"/>:<UsersRound size={18} className="text-sky-300"/>}
          {manual?'手写分镜':'从角色生成分镜'}
        </h3>
        <button type="button" aria-label="关闭分镜草稿" disabled={busy} className="rounded-md p-1 hover:bg-white/10 disabled:opacity-30" onClick={dismiss}><X size={17}/></button>
      </header>
      <div className="space-y-4 overflow-y-auto px-5 py-4" onWheel={e=>e.stopPropagation()}>
        {preview?<div className="space-y-3">
          <div className="flex flex-wrap gap-2"><strong className="text-sky-200">预览 · {preview.draft.shots.length} 镜 / {duration} 秒</strong>
            <span className={preview.fallback?'text-amber-300':'text-zinc-400'}>{preview.note}</span></div>
          <ol className="divide-y divide-white/5">{preview.draft.shots.map((shot,i)=>
            <li key={shot.id} className="flex gap-4 py-3">
              <span className="w-10 flex-none text-center tabular-nums text-zinc-400">{String(i+shots.length+1).padStart(2,'0')}<br/><span className="text-sky-300">{shot.duration}s</span></span>
              <div className="min-w-0 break-words leading-6"><p className="text-xs text-zinc-400 mb-1">{[shot.character,shot.location,embedded?.simple?displayLens(shot.scale):shot.scale,embedded?.simple?displayLens(shot.camera):shot.camera].filter(Boolean).join(' · ')}</p>
                <p>{shot.visual}</p>{shot.dialogueAudio&&<p className="text-zinc-400">{shot.dialogueAudio}</p>}</div>
            </li>)}</ol>
        </div>:embedded?<p role="status" className="text-zinc-300">正在根据出场角色和故事想法编写分镜…</p>
          :manual?manualFields:<fieldset disabled={busy} className="min-w-0 space-y-4">
            {pickActors}{framing}{idea}{castNote}
          </fieldset>}
        {feedback}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-white/[.07] px-5 py-3">
        {destination}
        {busy&&<button type="button" className={small} title="已提交的模型请求可能仍会计费" onClick={()=>pending.current?.abort()}>停止等待</button>}
        {preview?<><button type="button" className={small+' flex items-center gap-1'} onClick={()=>{setPreview(null);setError('')}}><ArrowLeft size={14}/>返回修改</button>
          <button type="button" className={primary} onClick={()=>{try{applyPreview.current(preview.draft);finish()}catch(e){setError(e instanceof Error?e.message:'保存失败')}}}>{shots.length?'追加':'写入'} {preview.draft.shots.length} 镜</button></>:
          prepareButton}
      </footer>
    </div>
  </dialog>}
  </>;
}
