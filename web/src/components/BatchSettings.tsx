import React,{useState} from 'react';
import {createPortal} from 'react-dom';
import {useStudioStore} from '../store/studioStore';
import type {CanvasNode} from '../types/canvas';
import {modelItems} from '../data/modelDefaults';
import {modelInfo,videoLimit,videoMinimum} from '../data/videoDuration';

export function BatchSettings({nodes}:{nodes:CanvasNode[]}){
  const [open,show]=useState(false);
  const [video,chooseVideo]=useState('');
  const [image,chooseImage]=useState('');
  const [seconds,time]=useState('');
  const [size,setSize]=useState('');
  const [pixels,setPixels]=useState('');
  const [ratio, setRatio] = useState({image:'',video:''});
  const reset = () => {
    chooseVideo(''); chooseImage(''); time(''); setSize(''); setPixels('');
    setRatio({image:'',video:''});
  };
  const config=useStudioStore(s=>s.mediaApiConfig);
  const custom=useStudioStore(s=>s.customWorkflows);
  const editable=nodes.filter(n=>['video','image'].includes(n.kind)&&!n.lockedContent&&!n.lockedGeneration&&
    !n.activeJobId&&!['running','queued'].includes(n.status||'')&&!(n.kind==='image'?n.imageMode:n.videoMode)?.startsWith('upscale_'));
  if(!editable.length)return null;
  const lists={video:modelItems('video',custom,config),image:modelItems('image',custom,config)};
  const edits:{id:string;patch:Partial<CanvasNode>}[]=[];
  const errors:string[]=[];
  for(const n of editable){
    const isVideo=n.kind==='video';
    const list=isVideo?lists.video:lists.image;
    const id=isVideo?video:image;
    const aspect=isVideo?ratio.video:ratio.image;
    const resolution=isVideo?size:pixels;
    const model=list.find(m=>m.id===id);
    if(!id&&!resolution&&!aspect&&!(isVideo&&seconds))continue;
    if(id&&!model){errors.push('模型列表已变化，请重选');continue}
    const patch:Partial<CanvasNode>={};
    if(model&&model.id!==n.modelPreset){
      patch.modelPreset=model.id;
      patch.advanced={...n.advanced!,steps:model.steps,experiment:undefined,
        ...(!model.isApi&&!model.isCustom?{cfg:id.startsWith('moss')?3:1}:{}),
        ...(/quality20|cinema-pro/.test(id)?{loraName:''}:{})};
      if(isVideo&&id.includes('ref2va')&&!model.isApi&&!model.isCustom)patch.videoMode='ref2va';
    }
    if(aspect && n.aspect!==aspect) patch.aspect=aspect as CanvasNode['aspect'];
    if(resolution&&resolution!==n.resolutionTier)patch.resolutionTier=resolution as CanvasNode['resolutionTier'];
    if(isVideo&&(id||resolution||seconds)){
      const preset=id||n.modelPreset;
      const tier=resolution||n.resolutionTier;
      const caps=modelInfo(preset,config);
      const duration=Number(seconds||n.clipDuration||5);
      const max=videoLimit(preset,config,tier),min=videoMinimum(preset,config);
      if(caps?.resolutions?.length&&!caps.resolutions.includes(tier||''))errors.push(n.title+' 请选择 '+caps.resolutions.join('/'));
      if(caps?.modes?.length&&!caps.modes.includes(patch.videoMode||n.videoMode||'t2v'))errors.push(n.title+' 不支持当前生成模式');
      if(!Number.isInteger(duration)||duration<min||duration>max)errors.push(n.title+' 时长应为 '+min+'–'+max+' 秒');
      if(seconds&&duration!==n.clipDuration)patch.clipDuration=duration;
    }
    if(Object.keys(patch).length)edits.push({id:n.id,patch});
  }
  const apply=()=>{
    const st=useStudioStore.getState();
    st.batchEdit(()=>edits.forEach(({id,patch})=>st.updateNode(id,patch)));
    st.pushToast('已修改 '+edits.length+' 个节点，可按 Ctrl+Z 撤销','success');
    show(false);
  };
  return <>
    <button className="shrink-0 rounded-full hover:bg-white/10 px-2 py-2" onClick={()=>{reset();show(true)}}>批量设置</button>
    {open&&createPortal(<div className="fixed inset-0 z-[9990] bg-black/60 grid place-items-center" onMouseDown={e=>{e.stopPropagation();show(false)}} onKeyDown={e=>{e.stopPropagation();if(e.key==='Escape')show(false)}}>
      <section role="dialog" aria-modal="true" className="w-[405px] max-h-[85vh] overflow-y-auto bg-[#1e1e21] border border-white/10 rounded-2xl shadow-2xl p-5 grid gap-4 text-sm text-zinc-200" onMouseDown={e=>e.stopPropagation()}>
        <strong>批量设置 · 可编辑 {editable.length} / {nodes.length}</strong>
        {(['image','video'] as const).map(kind=>editable.some(n=>n.kind===kind)&&
          <div key={kind} className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-sky-300">{kind==='image'?'图片':'视频'}</span>
              {editable.filter(n=>n.kind===kind).length>1 &&
                <select aria-label={kind+' 套用节点参数'} value="" className="max-w-[75%] rounded-md bg-zinc-900 px-2 py-1 text-xs text-sky-200"
                  onChange={e=>{
                    const source=editable.find(n=>n.kind===kind && n.id===e.target.value);
                    if(!source)return;
                    if (source.modelPreset && !lists[kind].some(m=>m.id===source.modelPreset)) {
                      useStudioStore.getState().pushToast('来源模型不可用，请先检查模型设置','info');
                      return;
                    }
                    const tier=source.resolutionTier||'';
                    if (kind==='video') {
                      chooseVideo(source.modelPreset||'');
                      setSize(tier);
                      time(source.clipDuration ? String(source.clipDuration) : '');
                    } else {
                      chooseImage(source.modelPreset||'');
                      setPixels(tier);
                    }
                    setRatio(r=>({...r,[kind]:source.aspect||'16:9'}));
                  }}>
                  <option value="">从节点套用参数…</option>
                  {editable.filter(n=>n.kind===kind).map((n,i)=><option key={n.id} value={n.id}>{i+1} · {n.title}</option>)}
                </select>}
            </div>
            <select aria-label={kind+' 模型'} className="w-full p-2 rounded-lg bg-zinc-900" value={kind==='video'?video:image}
              onChange={e=>(kind==='video'?chooseVideo:chooseImage)(e.target.value)}>
              <option value="">保留各自模型</option>
              {lists[kind].map(m=><option key={m.id} value={m.id}>{m.isApi?'API · ':''}{m.label}</option>)}
            </select>
            <select aria-label={kind+' 画幅比例'} className="p-2 rounded-lg bg-zinc-900" value={ratio[kind]}
              onChange={e=>setRatio({...ratio,[kind]:e.target.value})}>
              <option value="">保留各自画幅比例</option>
              {['Auto','16:9','9:16','1:1','21:9'].map(v=><option key={v} value={v}>{v==='Auto'?'自动':v}</option>)}
            </select>
            <select aria-label={kind+' 分辨率'} className="p-2 rounded-lg bg-zinc-900" value={kind==='video'?size:pixels}
              onChange={e=>(kind==='video'?setSize:setPixels)(e.target.value)}>
              <option value="">保留各自分辨率</option>
              {Array.from(new Set([
                ...(kind==='video'?['384P','480P','544P','720P','768P','1080P']:['384P','1K','2K','4K']),
                ...editable.filter(n=>n.kind===kind && n.resolutionTier).map(n=>n.resolutionTier!)
              ])).map(v=><option key={v}>{v}</option>)}
            </select>
            {kind==='video'&&<label className="flex items-center gap-3 text-xs text-zinc-400">
              视频时长
              <input type="number" min={1} max={60} step={1} className="min-w-0 flex-1 p-2 rounded-lg bg-zinc-900 text-sm text-zinc-100"
                placeholder="保留各自时长" value={seconds} onChange={e=>time(e.target.value)}/> 秒
            </label>}
          </div>)}
        <p className="text-xs text-zinc-400">保留各自的提示词、素材和连线。跳过锁定、排队、运行中和超分节点，不提交生成。关联镜头的时长将同步到剧本。</p>
        {errors.length>0&&<p className="text-xs text-amber-300">{errors[0]}（共 {errors.length} 项冲突）</p>}
        <div className="flex justify-end gap-4"><button onClick={()=>show(false)}>取消</button><button disabled={!!errors.length||!edits.length} className="px-4 py-2 rounded-lg bg-sky-400 text-black disabled:opacity-40" onClick={apply}>应用到 {edits.length} 个节点</button></div>
      </section></div>,document.body)}
  </>;
}
