import { useStudioStore } from '../store/studioStore';

export type VersionPolicy = 'replace'|'append'|'keep';
export function VersionChoices({choose}:{choose:(policy:VersionPolicy)=>void}){
  return <>
    <p className="text-zinc-400">同步会更新同源镜头，保留字幕和变速，裁剪范围会适配新时长。</p>
    <button className="py-2 bg-sky-400/15 text-sky-300 rounded-lg" onClick={()=>choose('replace')}>同步到节点当前版本</button>
    <button onClick={()=>choose('append')}>追加为新片段</button>
    <button onClick={()=>choose('keep')}>保留原版，只添加新镜头</button>
  </>;
}

export function EditorTransfer(){
  const data=useStudioStore(s=>s.editorTransfer);
  const canvas=useStudioStore(s=>s.activeCanvasId);
  const nodes=useStudioStore(s=>s.nodes);
  if(!data || data.canvas!==canvas)return null;
  const close=()=>useStudioStore.setState({editorTransfer:undefined});
  const send=(id:string,policy?:'replace'|'append'|'keep')=>{
    close();
    useStudioStore.getState().sendSelectedToEditor(data.ids,data.open,id,policy);
  };
  const target=data.target;
  return <div className="fixed inset-0 z-[10050] bg-black/60 grid place-items-center" onMouseDown={close}
    onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')close()}}>
    <div role="dialog" aria-modal="true" className="bg-[#1e1e21] border border-white/10 shadow-2xl rounded-2xl p-5 w-[410px] grid gap-3 text-sm"
      onMouseDown={e=>e.stopPropagation()}>
      <strong>{target?'时间线中已有其他版本':'选择要汇入的剪辑器'}</strong>
      {target?<VersionChoices choose={policy=>send(target,policy)}/>:
        nodes.filter(n=>n.kind==='editor').map((n,i)=><button key={n.id} className="text-left rounded-lg hover:bg-white/5 p-2" onClick={()=>send(n.id)}>{i+1} · {n.editorData?.projectTitle||n.title} · {n.editorData?.clips.length||0} 段</button>)}
      <button autoFocus className="text-zinc-400" onClick={close}>取消</button>
    </div>
  </div>
}
