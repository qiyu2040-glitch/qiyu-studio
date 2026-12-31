import {useEffect,useMemo,useRef,useState} from 'react';
import {Check, X, ArrowRight, History, Wand2, Layers3, ScanLine, Timer} from 'lucide-react';
import type {QueueJobItem,ScriptShot,CharacterItem} from '../../types/canvas';
import {batchShots,continuity,defaultTiers,formats,estimate,modelOf,resolveRender,rewriteSelection,type Board,type Plan,type Render} from '../../data/storyTools';
import {mergeDraft,textBible} from '../../data/shotDraft';
import {api} from '../../services/api';
import {revisions,type Revision} from './storyLocal';
import './storyTools.css';

const pages=[
  {key:'batch',title:'批量编辑',icon:Layers3},{key:'rewrite',title:'局部重写',icon:Wand2},
  {key:'check',title:'连续性检查',icon:ScanLine},{key:'cost',title:'开拍预估',icon:Timer},
  {key:'history',title:'版本记录',icon:History}
] as const;
export type ToolPage=typeof pages[number]['key'];
export type OpenTools=(page:ToolPage,ids?:string[])=>void;
export const examples=[
  ['情感短剧','雨夜，旧车站即将关闭。林夏匆忙赶到检票口，把一张旧车票递给小满。小满翻过车票，看见背面写着十年前的约定。两人抬头相视，末班车驶过。'],
  ['动漫冒险','清晨，纸片小狐狸在屋顶捡到一颗星星。它追着风穿过晾满床单的小巷，跑到灯塔顶。星星升空，小狐狸的影子越变越长。'],
  ['产品广告','一盏便携露营灯。傍晚，一双手展开提把，将它挂在帐篷门口。按一下开关，暖光铺满桌面。特写旋钮调光，最后定格在灯与远方的山影。'],
  ['电影片段','深夜的修表铺。老周戴上目镜，夹起一枚微小的齿轮。窗外雷光亮起，他停下手，倾听门外的脚步。门开了，一只熟悉的怀表被放在柜台上。']
];
const labels=[['location','场景'],['character','角色'],['visual','画面'],['camera','运镜'],['scale','景别'],['transitionNote','衔接'],['dialogueAudio','对白与声音'],['duration','时长'],['arc','节拍'],['recommendedMode','模式'],['render','生成设置'],['h3Prompt','提示词'],['still','静帧']] as const;
function display(value:unknown){
  if(typeof value==='object'&&value)return Object.values(value).join(' · ')||'跟随全局';
  return String(value??'')||'—';
}
function Differences({a,b}:{a?:ScriptShot;b?:ScriptShot}){
  if(!a||!b)return <p>{a?'当前独有':'历史独有'} · {(b||a)?.visual}</p>;
  return <>{labels.map(([k,name])=>JSON.stringify(a[k])!==JSON.stringify(b[k])&&
    <div className="st-diff" key={k}><small>{name}</small><div>{display(a[k])}</div><ArrowRight size={14}/><div>{display(b[k])}</div></div>)}</>;
}

type Props={
  scope:string;board:Board;plan:Plan;jobs:QueueJobItem[];library:CharacterItem[];start:ToolPage;ids?:string[];skill:string;
  close:()=>void;apply:(board:Board,title:string)=>Promise<void>;jump:(index:number)=>void
};
export function StoryTools({scope,board,plan,jobs,library,start,ids,skill,close,apply,jump}:Props){
  const {shots,bible}=board;
  const [page,show]=useState(start);
  const [picked,pick]=useState(()=>new Set(ids||[]));
  const selected=shots.filter(s=>picked.has(s.id));
  const [message,tell]=useState(''),[busy,wait]=useState(false);
  const [model,setModel]=useState(''),[tier,setTier]=useState(''),[aspect,setAspect]=useState(''),[seconds,setSeconds]=useState('');
  const [reset,setReset]=useState(false);
  const [timing,measure]=useState('');
  const [instruction,describe]=useState('');
  useEffect(()=>{tell('')},[model,tier,aspect,seconds,reset,instruction]);
  const [proposal,propose]=useState<ScriptShot[]>();
  const [manual,write]=useState(false);
  const [history,list]=useState<Revision[]>([]),[version,compare]=useState('');
  const [title,name]=useState('');
  const [loading,load]=useState(true);
  const dialog=useRef<HTMLDialogElement>(null);
  const cancelled=useRef(false);
  const old=history.find(h=>h.id===version)||history[0];
  const findings=useMemo(()=>continuity(shots,bible),[shots,bible]);
  const costs=useMemo(()=>estimate(shots,plan,jobs),[shots,plan,jobs]);
  useEffect(()=>{
    const el=dialog.current!;el.showModal();cancelled.current=false;
    return ()=>{el.close();cancelled.current=true};
  },[]);
  useEffect(()=>{
    if(page!=='history')return;
    let stopped=false;load(true);
    revisions(scope).then(rows=>{if(!stopped)list(rows)}).catch(()=>tell('读取本地版本失败，请检查磁盘空间。'))
      .finally(()=>{if(!stopped)load(false)});
    return ()=>{stopped=true};
  },[scope,page]);
  const run=async(fn:()=>Promise<void>)=>{
    if(busy)return;
    wait(true);tell('');
    try{await fn()}catch(e){tell(e instanceof Error?e.message:'操作未完成，原稿已保留。')}finally{wait(false)}
  };
  const select=(set:Set<string>)=>{pick(set);tell('');propose(undefined);write(false)};
  const choose=(p:ToolPage)=>{show(p);tell('')};
  const commit=(next:ScriptShot[],action:string)=>apply({...board,shots:next,shotCount:next.length,
    targetSec:next.reduce((n,s)=>n+s.duration,0)},action);
  const pendingSettings=()=>{
    const options:Render={};
    if(model)options.model=model;
    if(aspect)options.aspect=aspect;
    if(tier)options.tier=tier;
    return options;
  };
  const batch=()=>{
    const options=pendingSettings();
    if(!reset&&!Object.keys(options).length&&!seconds)throw Error('请选择需要修改的参数。');
    return commit(batchShots(shots,picked,options,!reset&&seconds?Number(seconds):undefined,plan,reset),'批量编辑');
  };
  const rewrite=async()=>{
    if(!picked.size||!instruction.trim())throw Error('请勾选镜头并写下修改要求。');
    const where=selected.map(s=>s.shotNumber).join('、');
    const response=await api.scriptAgentChat({
      message:'请使用 patch_shots，仅改第 '+where+' 镜。只改 visual、camera、scale、dialogueAudio、transitionNote。保留原演员、场景、镜号与时长。修改要求：'+instruction,
      history:[],story:board.story,shots:shots.map(({shotNumber,visual,location,character,dialogueAudio,scale,camera,duration,transitionNote})=>
        ({shotNumber,visual,location,character,dialogueAudio,scale,camera,duration,transitionNote})),
      bible:bible?textBible(bible):null,storyboardSkillId:skill,targetDurationSec:board.targetSec,shotCount:shots.length
    });
    if(cancelled.current)return;
    if(response.usedFallback||response.operation!=='patch_shots'||!Array.isArray(response.patches))
      throw Error('编剧没有返回局部改写。已保留原稿，可直接手动修改。');
    propose(rewriteSelection(shots,picked,response.patches,bible));write(false);
  };
  const restoreSingle=(previous:ScriptShot)=>{
    const now=shots.find(s=>s.id===previous.id);
    if(!confirm(now?'只恢复第 '+now.shotNumber+' 镜？保留当前排序和其他镜头。':'找回已移除的第 '+previous.shotNumber+' 镜？将插入原位置，其他镜头依次顺延。'))return;
    return run(async()=>{
      const merged=mergeDraft(bible,shots,{shots:[previous],source:'',bible:old.board.bible},library);
      const next=shots.map(s=>s===now?{...merged.shots[0],shotNumber:s.shotNumber}:s);
      if(!now){
        if(shots.length>=120)throw Error('已达到 120 镜上限。');
        const index=Math.max(0,Math.min(next.length,previous.shotNumber-1));
        next.splice(index,0,merged.shots[0]);
        for(let i=index;i<next.length;i++)next[i]={...next[i],shotNumber:i+1};
      }
      await apply({...board,bible:merged.bible,shots:next,shotCount:next.length,targetSec:next.reduce((n,s)=>n+s.duration,0)},'恢复单镜');
    });
  };
  const changes=proposal?.filter((s,i)=>s!==shots[i])||[];
  const editing=page==='rewrite'||page==='batch';
  const tiers=modelOf(model,plan.channels)?.resolutions;
  const dismiss=()=>{if(!busy||page==='rewrite'&&!proposal)close()};
  return <dialog className="st-dialog" ref={dialog} aria-label="分镜工具" onMouseDown={e=>e.stopPropagation()}
    onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();dismiss()}}>
    <header>
      <nav>{pages.map(({key,title,icon:Icon})=><button type="button" key={key} aria-pressed={page===key} disabled={busy}
        onClick={()=>choose(key)}><Icon size={15}/>{title}</button>)}</nav>
      <button aria-label="关闭分镜工具" onClick={dismiss}><X size={17}/></button>
    </header>
    <div className="st-body" onWheel={e=>e.stopPropagation()}>
      {editing&&<aside>
        <div className="st-line"><strong>已选 {selected.length} / {shots.length}</strong>
          <button disabled={busy} onClick={()=>select(new Set(picked.size===shots.length?[]:shots.map(s=>s.id)))}>
            {picked.size===shots.length?'取消全选':'全选'}</button></div>
        {shots.map(s=><label key={s.id} className="st-pick"><input type="checkbox" checked={picked.has(s.id)}
          disabled={busy} aria-label={'选择第'+s.shotNumber+'镜'} onChange={()=>{const next=new Set(picked);if(next.has(s.id))next.delete(s.id);else next.add(s.id);select(next)}}/>
          <span>{s.shotNumber} · {s.location||s.arc}<small>{s.visual||s.character}</small></span>{s.duration}s</label>)}
      </aside>}
      <main key={page}>
        {page==='batch'&&<>
          <h3>只修改勾选镜头</h3><p>留空的参数保持原值。模型、画幅和分辨率将在同步画布时生效。</p>
          <fieldset disabled={reset||busy} className="st-grid">
            <label>视频模型<select value={model} onChange={e=>{setModel(e.target.value);const choices=modelOf(e.target.value,plan.channels)?.resolutions;setTier(choices?.length===1?choices[0]:'')}}>
              <option value="">保持原模型</option>
              {plan.models.map(m=><option key={m.id} value={m.id}>{m.label}{m.isApi?' · '+m.tag:''}</option>)}</select></label>
            <label>画幅<select value={aspect} onChange={e=>setAspect(e.target.value)}><option value="">保持原画幅</option>
              {formats.map(a=><option key={a}>{a}</option>)}</select></label>
            <label>分辨率<select value={tier} onChange={e=>setTier(e.target.value)}><option value="">保持原分辨率</option>
              {(tiers?.length?tiers:model?[...defaultTiers]:[...new Set([...defaultTiers,...plan.channels.providers.filter(p=>p.enabled).flatMap(p=>p.videoModels.flatMap(m=>m.resolutions||[]))])]).map(t=><option key={t}>{t}</option>)}</select></label>
            <label>单镜时长（秒）<input type="number" min={1} max={60} value={seconds} placeholder="保持原时长" onChange={e=>setSeconds(e.target.value)}/></label>
          </fieldset>
          <label className="st-line"><input type="checkbox" checked={reset} onChange={e=>setReset(e.target.checked)}/>清除单镜设置，重新跟随全局，保留时长</label>
          {selected.length>0&&<small>改动预览 · 当前设置 → 应用后</small>}
          {selected.map(s=>{
            const r=resolveRender(s,plan);
            const after=resolveRender({...s,render:reset?undefined:{...s.render,...pendingSettings()}},plan);
            const duration=!reset&&seconds?Number(seconds):s.duration;
            return <div className="st-diff" key={s.id}><small>#{s.shotNumber}</small>
              <div>{r.label} · {r.aspect} · {r.tier} · {s.duration} 秒</div><ArrowRight size={14}/>
              <div>{after.label} · {after.aspect} · {after.tier} · {duration} 秒
                {(after.missing||after.badTier||duration>after.limit||duration<1)&&<p className="st-warning">{after.badTier?'请检查分辨率':after.missing?'请重新选择模型':'时长上限 '+after.limit+' 秒'}</p>}</div>
            </div>
          })}
        </>}
        {page==='rewrite'&&<>
          <h3>重写选中的镜头</h3>
          <p>保留角色、场景、时长和手改提示词。核对差异后再写入。生成预览会将剧本与分镜文字提交给编剧模型，商业模型可能计费。手动修改免费。</p>
          {!proposal&&!manual&&<>
            <textarea placeholder="例如，保留对白，改用特写表现人物的犹豫" rows={4}
              value={instruction} onChange={e=>describe(e.target.value)} disabled={busy}/>
            <div className="st-line">
              <button disabled={busy||!picked.size} onClick={()=>write(true)}>手动改画面</button>
              <button className="st-primary" disabled={busy||!instruction.trim()||!picked.size} onClick={()=>run(rewrite)}>生成改写预览</button>
            </div>
            <small>使用当前编剧模型，提交剧本与分镜文字，不发送图片。商业模型可能计费。</small>
          </>}
          {manual&&selected.map(s=><label key={s.id}>第 {s.shotNumber} 镜
            <textarea rows={3} value={proposal?.find(a=>a.id===s.id)?.visual??s.visual}
            onChange={e=>{const list=(proposal||shots).map(a=>({shotNumber:a.shotNumber,visual:a.id===s.id?e.target.value:a.visual}));
              propose(shots.map((a,i)=>list[i].visual===a.visual?a:{...a,visual:list[i].visual}))}}/></label>)}
          {(manual||proposal)&&<button disabled={busy} onClick={()=>{propose(undefined);write(false)}}>返回修改要求</button>}
          {proposal&&<><p>预计变更 {changes.length} / {selected.length} 镜 · 其余保持不变</p>
            {changes.map(s=><div key={s.id} className="st-version"><strong>第 {s.shotNumber} 镜</strong>
              {s.manualPrompt&&<p>保留自定义提示词，需自行核对。</p>}
              <Differences a={shots.find(a=>a.id===s.id)} b={s}/></div>)}</>}
        </>}
        {page==='check'&&<>
          <h3>连续性检查 · {findings.length} 项提示</h3>
          <p>本地文字规则检查角色、服装颜色、场景、动作方向和镜头衔接。仅供复核，不分析成片也不自动改稿。</p>
          {!findings.length&&<p>{shots.length?'未发现明确冲突。':'写入分镜后即可检查。'}</p>}
          {findings.map(({index,reason},i)=><div className="st-version" key={i}>
            <div className="st-line"><strong>第 {index+1} 镜</strong>{reason}<button onClick={()=>jump(index)}>定位镜头</button></div>
            <p>{index>0&&shots[index-1].visual+' → '}{shots[index].visual}</p>
          </div>)}
        </>}
        {page==='cost'&&<>
          <h3>视频生成预估 · {shots.length} 镜 / {shots.reduce((n,s)=>n+s.duration,0)} 秒</h3>
          {!shots.length?<p>写入分镜后可按模型估算。</p>:<>
          <div className="st-grid">
            <div>本地 H3 预计峰值<strong>{costs.peak?'约 '+costs.peak.toFixed(1)+' GB':costs.unknownMemory?'暂无估算':'云端渲染'}</strong>
            <small>{costs.unknownMemory?'有 '+costs.unknownMemory+' 镜无法估算。':''}按视频节点参数估算，按串行取峰值。</small></div>
            <div>视频 API 费用<strong>{costs.unknownPrice&&!costs.fee?'待补充报价':(costs.unknownPrice?'已知部分 ':'')+'¥'+costs.fee.toFixed(2)}</strong>
              <small>{costs.unknownPrice?costs.unknownPrice+' 镜缺报价，未计入。':'据渠道配置的每秒价格估算。'}以实际结算为准。</small></div>
            <div>串行生成用时<strong>{costs.timed?(costs.timed<shots.length?'已知部分 ':'')+'约 '+Math.ceil(costs.time/60)+' 分钟':'缺少同规格记录'}</strong>
              <small>{costs.timed}/{shots.length} 镜有同模型、画幅、分辨率和时长的历史样本，取中位数。</small></div>
          </div>
          {costs.unmeasuredSeconds>0&&<label>补充估算 · 未匹配到记录的 {costs.unmeasuredSeconds} 秒视频
            <div className="st-line mt-1"><input type="number" min={0} value={timing} placeholder="每生成 1 秒视频需要的秒数（选填）" onChange={e=>measure(e.target.value)}/>
              {Number(timing)>0&&<strong>按输入速度合计约 {Math.ceil((costs.time+Number(timing)*costs.unmeasuredSeconds)/60)} 分钟</strong>}</div></label>}
          <p>按每镜生成一次计算，不含排队、编剧、参考图与后期。多路并发时实际用时会变化。</p>
          {shots.map(s=>{const r=resolveRender(s,plan);return <div key={s.id} className="st-summary">#{s.shotNumber}　{r.label} · {r.tier} · {r.aspect} · {s.duration} 秒
            {r.missing?' · 不可用':r.local?' · 本地':r.price==null?' · 价格未知':' · ¥'+(r.price*s.duration).toFixed(2)}</div>})}</>}
        </>}
        {page==='history'&&<>
          <h3>分镜版本 · 本机保留最近 20 版</h3>
          <p>保存剧本文字、角色场景设定和分镜，不复制媒体文件。左侧为当前内容，右侧为历史版本。</p>
          <div className="st-line"><input placeholder="版本名（可选）" maxLength={60} value={title} onChange={e=>name(e.target.value)}/>
            <button disabled={busy||loading} onClick={()=>run(async()=>{const rows=await revisions(scope,{title:title.trim()||'手动保存',board});list(rows);compare(rows[0].id);name('')})}>
              保存当前版本</button></div>
          {old&&<>
            <select aria-label="对比版本" value={old.id} onChange={e=>compare(e.target.value)}>
              {history.map(h=><option key={h.id} value={h.id}>{new Date(h.created).toLocaleString()} · {h.title} · {h.board.shots.length} 镜</option>)}
            </select>
            {old.board.story!==board.story&&<details><summary>剧本文字已修改</summary>
              <div className="st-diff"><small>剧本</small><div>{board.story}</div><ArrowRight size={14}/><div>{old.board.story}</div></div></details>}
            {JSON.stringify(old.board.bible)!==JSON.stringify(bible)&&<p>角色或场景设定存在差异。恢复单镜时沿用当前同名角色与场景。</p>}
            {old.board.shots.map(s=>{
              const now=shots.find(a=>a.id===s.id);
              const same=JSON.stringify(now)===JSON.stringify(s);
              return <details key={s.id} open={!same} className="st-version">
                <summary>历史第 {s.shotNumber} 镜 · {s.location} · {same?'一致':now?'当前第 '+now.shotNumber+' 镜':'当前已移除'}</summary>
                {same?<p>{s.visual}</p>:<Differences a={now} b={s}/>}
                {!same&&<button disabled={busy} onClick={()=>restoreSingle(s)}>{now?'恢复第 '+now.shotNumber+' 镜':'找回第 '+s.shotNumber+' 镜'}</button>}
              </details>
            })}
            {shots.filter(s=>!old.board.shots.some(a=>a.id===s.id)).map(s=><p key={s.id}>当前新增 · 第 {s.shotNumber} 镜 · {s.visual}</p>)}
          </>}
        </>}
      </main>
    </div>
    <footer>
      {message?<span role="alert">{message}</span>:<small>{busy?'处理中，请稍候…':page==='history'?'整稿恢复前会保存当前版本，节点和成片不会被删除。':editing?'确认后可撤销。不启动渲染。':'仅检查，不启动生成。'}</small>}
      {page==='batch'&&<button className="st-primary" disabled={busy||!picked.size} onClick={()=>run(batch)}>应用到 {selected.length} 镜</button>}
      {page==='rewrite'&&proposal&&<button className="st-primary" disabled={busy||!changes.length}
        onClick={()=>run(async()=>{
          if(manual&&changes.some(s=>!s.visual.trim()))throw Error('请补全画面描述。');
          const next=manual?rewriteSelection(shots,picked,changes.map(s=>({shotNumber:s.shotNumber,visual:s.visual})),bible):proposal;
          await commit(next,'局部重写');
        })}>确认改写 {changes.length} 镜</button>}
      {page==='history'&&old&&<button disabled={busy||loading} onClick={()=>{if(confirm('恢复这版剧本、分镜与设定？当前内容会先备份。'))void run(()=>apply(old.board,'整稿恢复'))}}>恢复整稿</button>}
    </footer>
  </dialog>;
}
