import {useEffect,useState} from 'react';
import {X,Scan,ChevronRight} from 'lucide-react';
import {useStudioStore} from '../store/studioStore';
import type {CanvasNode} from '../types/canvas';

function frame(nodes:CanvasNode[]){
 if(!nodes.length)return;
 const x=Math.min(...nodes.map(n=>n.x)),y=Math.min(...nodes.map(n=>n.y));
 const w=Math.max(...nodes.map(n=>n.x+n.width))-x,h=Math.max(...nodes.map(n=>n.y+n.height))-y;
 const left=94,top=153,right=34,bottom=100;
 const width=window.innerWidth-left-right,height=window.innerHeight-top-bottom;
 const z=Math.max(.2,Math.min(1.1,width/(w+90),height/(h+95)));
 useStudioStore.getState().setViewport(left+(width-w*z)/2-x*z,top+(height-h*z)/2-y*z,z);
}

export function StoryGuide(){
 const [owner,show]=useState('');
 const [step,setStep]=useState(0);
 const nodes=useStudioStore(s=>owner?s.nodes:null);
 const hidden=useStudioStore(s=>!!s.expandedPanelNodeId||!!s.activeSidebarTab||s.agentOpen||s.editorDockOpen);
 useEffect(()=>{
  function focus(e:Event){show((e as CustomEvent<string>).detail);setStep(0)}
  window.addEventListener('story-ready',focus);return ()=>window.removeEventListener('story-ready',focus);
 },[]);
 useEffect(()=>{if(owner&&!nodes?.some(n=>n.id===owner))show('')},[owner,nodes]);
 if(!owner||!nodes||hidden)return null;
 const state=useStudioStore.getState();
 const related=nodes.filter(n=>n.id===owner||n.shotLink?.script===owner||n.scriptOwner===owner&&!n.storyboardDraft);
 const anchors=related.filter(n=>n.kind==='image'),missing=anchors.filter(n=>!n.mediaUrl);
 const shots=related.filter(n=>n.kind==='video'&&n.shotLink?.script===owner);
 const editor=related.find(n=>n.kind==='editor');
 if(!shots.length)return null;
 const readyShots=shots.filter(n=>!n.mediaUrl&&!n.activeJobId&&!n.lockedGeneration&&!n.lockedContent);
 const actions=[
  {label:'参考图 '+(anchors.length-missing.length)+'/'+anchors.length,help:missing.length>1?'已选 '+missing.length+' 张待出图素材，确认后点下方蓝色「串行渲染」。':missing.length===1?'已定位待出图素材，点节点下方「生成」按钮出图。':'已就绪。可检查参考图，或直接试渲一镜。',go:()=>{
    const list=missing.length?missing:anchors;
    if(list.length===1){state.focusNode(list[0].id);state.selectNodes([list[0].id]);return;}
    frame(list);state.selectNodes(list.map(n=>n.id));
  }},
  {label:'试渲一镜',help:'已定位第一镜，核对参考图与参数后再点「生成」。',go:()=>{const target=shots.find(n=>!n.mediaUrl)||shots[0];state.focusNode(target.id);state.selectNodes([target.id])}},
  {label:'整组渲染',help:readyShots.length>1?'仅选中 '+readyShots.length+' 个待生成镜头，核对数量和费用后点下方蓝色「串行渲染」。':readyShots.length===1?'只有 1 个待生成镜头，点节点下方「生成」即可。':'没有待生成的可用镜头。',go:()=>{
    if(!readyShots.length)return state.pushToast('没有待生成的可用镜头','info');
    if(readyShots.length===1){state.focusNode(readyShots[0].id);state.selectNodes([readyShots[0].id]);return;}
    frame(readyShots);state.selectNodes(readyShots.map(n=>n.id));
  }},
  {label:'剪辑',help:'在剪辑器中编排镜头并导出。',go:()=>editor&&state.setExpandedPanelNode(editor.id)}
 ];
 return <aside aria-label="分镜下一步" className="fixed top-[62px] left-1/2 -translate-x-1/2 z-[45] rounded-xl border border-white/10 bg-[#19191df5] p-1.5 text-xs text-zinc-300 shadow-xl">
   <div className="flex items-center whitespace-nowrap gap-1">
    <button className="inline-flex items-center gap-1 p-1.5 text-sky-300" onClick={()=>{state.selectNodes([]);frame(related);setStep(0)}}><Scan size={14}/>看全组</button>
    {actions.map(({label,go},i)=><span key={i} className="inline-flex items-center">
      <ChevronRight size={12} className="text-zinc-500"/><button disabled={i===0&&!anchors.length||i===3&&!editor} className={'px-2 py-1.5 rounded-lg disabled:opacity-40 hover:bg-white/10 '+(step===i+1?'bg-sky-400/10 text-sky-200':'')} onClick={()=>{setStep(i+1);go()}}>{label}</button></span>)}
    <button className="p-1.5" onClick={()=>show('')} aria-label="关闭分镜引导"><X size={14}/></button>
   </div>
   <p className="text-center text-[11px] text-zinc-400 pb-0.5">{step?actions[step-1].help:'已建好 '+shots.length+' 镜 · 点步骤定位，不会自动提交渲染'}</p>
 </aside>;
}

export function guideToStoryboard(id:string){
 const nodes=useStudioStore.getState().nodes;
 frame(nodes.filter(n=>n.id===id||n.shotLink?.script===id||n.scriptOwner===id&&!n.storyboardDraft));
 window.dispatchEvent(new CustomEvent('story-ready',{detail:id}));
}
