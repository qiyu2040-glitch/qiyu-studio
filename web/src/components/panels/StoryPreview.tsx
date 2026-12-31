import {hardCutPrompt,planStoryRefs,storyKey,shotInputMode,displayLens} from '../../data/storyRefs';
import React,{useEffect,useRef,useState} from 'react';
import {Play,Pause,Image,ArrowUp,ArrowDown,Trash2,Clapperboard} from 'lucide-react';
import {useStudioStore} from '../../store/studioStore';
import type {ScriptShot,ScriptBible,StoryboardAuditReport,CanvasNode} from '../../types/canvas';
import {voiceLines} from '../../data/storyboard';
import './storyPreview.css';

import {resolveRender,type Plan} from '../../data/storyTools';
import type {OpenTools} from './StoryTools';
type Props={simple?:boolean;onPick:(ids:string[])=>void;plan:Plan;openTools:OpenTools;useContext:(index:number)=>boolean;useCuts:(shot:ScriptShot)=>boolean;shots:ScriptShot[];story:string;scriptId:string;bible:ScriptBible|null;report:StoryboardAuditReport|null;
  update:(i:number,p:Partial<ScriptShot>)=>void; reorder:(a:number,b:number)=>void; remove:(i:number)=>void;
  refine:(s:ScriptShot)=>void; sync:(fork:boolean,selected?:string[])=>void;settings:React.ReactNode;
  initialIndex?:number;limit:number;limits?:Map<string,number>;aspect:string;undo?:()=>void;guide:string;};
export function StoryPreview({simple,openTools,onPick,plan,initialIndex=0,useContext,useCuts,shots,story,scriptId,bible,report,update,reorder,remove,refine,sync,settings,limit:baseLimit,limits,aspect,undo,guide}:Props){
 const nodes=useStudioStore(s=>s.nodes),assets=useStudioStore(s=>s.assets);
 const library=useStudioStore(s=>s.characters);
 const refs=React.useMemo(()=>planStoryRefs(shots,bible,library),[shots,bible,library]);
 const [index,setIndex]=useState(initialIndex),[playing,play]=useState(false),[speak,setSpeak]=useState(false),[picked,pick]=useState<string[]>([]);
 const [tick,time]=useState(0);
 useEffect(()=>{onPick(picked)},[picked,onPick]);
 const i=Math.min(index,shots.length-1),shot=shots[i];
 const total=shots.reduce((n,s)=>n+s.duration,0);
 const cursor=shots.slice(0,i).reduce((n,s)=>n+s.duration,0);
 const list=useRef<HTMLDivElement>(null),source=useRef<HTMLDivElement>(null);
 const jump=(idx:number)=>{setIndex(idx);time(0)};
 useEffect(()=>{
   list.current?.children[i]?.scrollIntoView({block:'nearest'});
   source.current?.querySelector('mark')?.scrollIntoView({block:'nearest'});
 },[i]);
 useEffect(()=>{
   if(!playing||!shot)return;
   const start=performance.now();
   const speech=window.speechSynthesis;
   if(speak&&speech)for(const line of voiceLines(shot)){
      const u=new SpeechSynthesisUtterance(line.text);u.lang='zh-CN';
      const voice=speech.getVoices().find(v=>v.localService&&v.lang.startsWith('zh'));
      if(voice){u.voice=voice;speech.speak(u)}
   }
   const t=window.setInterval(()=>{
     const elapsed=(performance.now()-start)/1000;time(elapsed);
     if(elapsed>=shot.duration){if(i+1<shots.length)jump(i+1);else{play(false);jump(0)}}
   },100);
   return ()=>{clearInterval(t);if(speak)speech?.cancel()};
 },[playing,i,shot,speak,shots.length]);
 if(!shot)return null;
 const input=shotInputMode(shot,shots[i-1],refs.byShot[i],useContext(i));
 const planned=hardCutPrompt(shot,useCuts(shot));
 const state=useStudioStore.getState();
 const video=(s:ScriptShot)=>nodes.find(n=>n.kind==='video'&&n.shotLink?.script===scriptId&&n.shotLink.shot===s.id);
 const draft=(s:ScriptShot)=>nodes.find(n=>n.storyboardDraft&&n.scriptOwner===scriptId&&n.draftShot===s.id);
 const photo=(s:ScriptShot)=>s.still||draft(s)?.mediaUrl||video(s)?.lastFrameUrl;
 const chosen=shots.filter(s=>picked.includes(s.id));
 const rendered=resolveRender(shot,plan);
 const targets=(chosen.length?chosen:[shot]).map(s=>s.id);
 const makeDrafts=()=>{
   const items=(chosen.length?chosen:[shot]).filter(s=>!draft(s)?.activeJobId);
   const ids:string[]=[];
   state.batchEdit(()=>{
    let y=Math.max(0,...nodes.map(n=>n.y+n.height))+160;
    items.forEach((s,j)=>{
      const old=draft(s);
      const prompt=[bible?.visualStyle,bible?.colorPalette,s.location,s.scale,s.visual,...(bible?.characters.filter(c=>s.character?.includes(c.name)).map(c=>c.name+c.appearanceLock)||[])].filter(Boolean).join('。');
      if(old){state.updateNode(old.id,{prompt,aspect:(s.render?.aspect||aspect) as CanvasNode['aspect']});ids.push(old.id)}
      else ids.push(state.addNode('image',100+400*(j%4),y+Math.floor(j/4)*460,{title:'分镜草图 · '+s.shotNumber,scriptOwner:scriptId,draftShot:s.id,storyboardDraft:true,prompt,aspect:(s.render?.aspect||aspect) as CanvasNode['aspect'],resolutionTier:'384P',modelPreset:'moss-sft-int8'}).id);
    });
   });
   if(ids.length)void state.runSelectedChain(ids);
 };
 const speakReady=!!window.speechSynthesis?.getVoices().some(v=>v.localService&&v.lang.startsWith('zh'));
 const limit=limits?.get(shot.id)??baseLimit;
 const start=shot.sourceLine?story.split('\n').slice(0,shot.sourceLine-1).reduce((n,v)=>n+v.length+1,0):0;
 const key=shot.sourceText||'';
 const match=key?story.indexOf(key,start):-1;
 const idx=match<0&&key?story.indexOf(key):match;
 const still=photo(shot);
 const row=(label:string,key:'visual'|'dialogueAudio'|'h3Prompt'|'location'|'character'|'camera'|'scale',lines=1)=>{
  const raw=shot[key]||'';
  const val=simple&&(key==='scale'||key==='camera')?displayLens(raw):raw;
  return <label>{label}
   <textarea rows={lines} value={val} onChange={e=>update(i,{[key]:e.target.value})}/></label>;
 };
 const shotListLabel=(s:ScriptShot)=>{
  const who=(s.character||'').split(/[、，,]/)[0].trim();
  let snippet=(s.visual||'').trim();
  if(s.location&&snippet.startsWith(s.location))snippet=snippet.slice(s.location.length).replace(/^[。，、\s:：]+/,'');
  if(who&&snippet.startsWith(who))snippet=snippet.slice(who.length).replace(/^[，、\s]+/,'');
  if(who&&snippet)return who+' · '+snippet;
  return snippet||who||s.location||s.arc;
 };
 return <div className="story-preview">
 <section>
  <strong>原文对照</strong><small>{shot.estimatedSource?'按顺序估计 · 请核对':shot.sourceLine?'原文第 '+shot.sourceLine+' 行':'手动分镜'}</small>
  <div ref={source} className="sp-source">{idx>=0?<>{story.slice(0,idx)}<mark>{shot.sourceText}</mark>{story.slice(idx+shot.sourceText!.length)}</>:story}</div>
  <strong>镜头清单 · {shots.length}</strong>
  <div className="sp-list" ref={list}>{shots.map((s,k)=><div key={s.id} className={i===k?'current':''} draggable onDragStart={e=>e.dataTransfer.setData('text/shot',String(k))} onDragOver={e=>e.preventDefault()} onDrop={e=>{const a=e.dataTransfer.getData('text/shot');if(a){reorder(+a,k);jump(k)}}}>
    <input aria-label={'勾选第'+s.shotNumber+'镜'} type="checkbox" checked={picked.includes(s.id)} onChange={e=>pick(e.target.checked?[...picked,s.id]:picked.filter(x=>x!==s.id))}/>
    <button title={shotListLabel(s)} onClick={()=>jump(k)}>{s.shotNumber}　{shotListLabel(s)}</button><small>{s.duration}s</small></div>)}</div>
  <button onClick={()=>pick(chosen.length?[]:shots.map(s=>s.id))}>{chosen.length?'取消选择':'全选'}</button>
  <div className="sp-line">
    <button onClick={()=>openTools('batch',targets)}>批量编辑 ({targets.length})</button>
    <button onClick={()=>openTools('rewrite',targets)}>局部重写</button>
  </div>
 </section>
 <section>
  <div className="sp-line"><strong>第 {shot.shotNumber} 镜　{simple?displayLens(shot.scale):shot.scale}</strong><small>{simple?displayLens(shot.camera):shot.camera}</small></div>
  <div className="sp-frame" style={{aspectRatio:rendered.aspect.replace(':','/')}}>
   {still?<img src={still} alt="预演静帧"/>:<><Clapperboard size={28}/><p>{shot.visual}</p><small>文字预演 · 可选资产或生成草图</small></>}
   <b>{voiceLines(shot).map(l=>l.text).join(' ')}</b>
  </div>
  <div className="sp-line">
    <button onClick={()=>{time(0);play(!playing)}}>{playing?<Pause size={14}/>:<Play size={14}/>}{playing?'停止':'播放预演'}</button>
    <small>{Math.min(total,cursor+Math.floor(tick))} / {total} 秒</small>
    <button title="使用系统离线中文语音" onClick={()=>speakReady?setSpeak(!speak):state.pushToast('系统没有可用的本地中文语音','info')}>{speak?'试读已开':'开启试读'}</button>
  </div>
  <div className="sp-track">{shots.map((s,k)=><button key={s.id} onClick={()=>jump(k)} style={{flex:s.duration}} className={k===i?'current':''} title={'第 '+s.shotNumber+' 镜 · '+s.duration+' 秒'}>{s.shotNumber}</button>)}</div>
  <div className="sp-line"><button onClick={makeDrafts}><Image size={14}/>MOSS 草图 × {chosen.length||1}</button>
  <button disabled={!i} onClick={()=>{reorder(i,i-1);jump(i-1)}}><ArrowUp size={14}/>上移</button><button disabled={i===shots.length-1} onClick={()=>{reorder(i,i+1);jump(i+1)}}><ArrowDown size={14}/>下移</button>
  <button onClick={()=>remove(i)}><Trash2 size={14}/>删除</button></div>
  <small>{guide}{shot.suggestion?' · 导演建议，请核对':''}{shot.repairNeeded?' · 此镜待复核':''}</small>
  <div className="sp-line"><button className="primary" onClick={()=>sync(false)}>同步到画布</button><button onClick={()=>sync(true)}>另建一版</button>
  <button onClick={()=>sync(false,chosen.length?chosen.map(s=>s.id):[shot.id])}>试渲 {chosen.length||1} 镜</button>{undo&&<button onClick={undo}>撤销修改</button>}</div>
 </section>
 <section>
  <strong>全局生成设置</strong>{settings}
  {shot.render&&<small>本镜单独设置 · {rendered.label} · {rendered.aspect} · {rendered.tier}</small>}
  <small>本镜最多 {limit} 秒 · 总计 {total} 秒</small>
  <label>单镜秒数<input type="number" min="1" max={Math.max(limit,shot.duration)} value={shot.duration} onChange={e=>update(i,{duration:Math.max(1,Math.min(limit,Math.round(+e.target.value)))})}/></label>
  <select aria-label="参考首帧" value={shot.still||''} onChange={e=>update(i,{still:e.target.value})}><option value="">选择资产作为首帧</option>{draft(shot)?.mediaUrl&&<option value={draft(shot)?.mediaUrl}>使用当前草图</option>}{assets.filter(a=>a.type==='image').map(a=><option key={a.id} value={a.url}>{a.name}</option>)}</select>
  {row('画面','visual',3)}{row('对白与声音','dialogueAudio',2)}{row('角色','character')}{row('场景','location')}{row('景别','scale')}{row('运镜','camera')}
  <details><summary>专业提示词{shot.manualPrompt?' · 已手改':''}</summary>{row('生成内容','h3Prompt',8)}</details>
  <button onClick={()=>refine(shot)}>单镜 AI 精修</button>
  {shot.repairNeeded&&<button onClick={()=>update(i,{repairNeeded:false})}>确认补镜</button>}
  {planned!==shot.h3Prompt&&<details><summary>段内硬切 · 建节点提示词预览</summary><div className="whitespace-pre-wrap text-xs text-zinc-300">{planned}</div></details>}
  <strong>素材就绪</strong>
  <small>{shot.still?'指定首帧':input.context?'H3 续接 · 上段末尾 22 帧':input.continuing?'接上镜尾帧':refs.byShot[i].length?'多图参考':'文生视频'}
    {refs.byShot[i].length>0&&input.frameDriven?' · 下列图片作为备用参考':''}</small>
  <small>{shots.filter(s=>video(s)?.mediaUrl).length} / {shots.length} 镜已有视频 · {shots.filter(s=>photo(s)).length} 镜有预演图</small>
  {refs.byShot[i].map(ref=>{
    const anchor=nodes.find(n=>n.scriptOwner===scriptId&&(n.anchorKind||'character')===ref.kind&&storyKey(n.anchorName)===storyKey(ref.name));
    const label=ref.kind==='scene'?'场景':'角色';
    return <small key={ref.kind+ref.name}>{label} · {ref.name} · {ref.url||anchor?.mediaUrl?'参考图就绪':anchor?'待出图':'待建节点'}</small>
  })}
  <strong>检查 · {report?report.issues.length+' 项提醒':'未检查'}</strong>
  {report?.issues.map(issue=><button className="sp-issue" key={issue.id} title={issue.detail+' '+issue.suggestion} onClick={()=>{const index=shots.findIndex(s=>s.shotNumber===issue.shotNumbers[0]);if(index>=0)jump(index);else source.current?.scrollTo(0,0)}}>{issue.shotNumbers.length?'#'+issue.shotNumbers.join('、'):'原文'} {issue.title}<br/>{issue.detail}</button>)}
  <small>仅检查文本与参数，成片表现待试渲。</small>
 </section>
 </div>
}
