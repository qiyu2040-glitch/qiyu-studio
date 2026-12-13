import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {useStudioStore} from '../store/studioStore';

type Action = 'gallery'|'expressions'|'check'|'repair'|'update'|'rollback';
type State = {
  current:string; portable:boolean; windows:boolean; rollback:boolean; busy:boolean;
  gallery:boolean; personalGallery:boolean; expressions:boolean; connected:boolean;
  checks:Record<string,boolean|null>;
  progress:{phase:string; message?:string; latest?:string; action?:Action; percent?:number};
};
const button='rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-200 hover:bg-white/10 disabled:opacity-40';
const section='rounded-2xl border border-white/10 bg-black/20 p-4 space-y-3';
const replacing=(a?:Action)=>a==='update'||a==='repair'||a==='rollback';
async function request(action?:Action):Promise<State>{
  const response=await fetch('/api/v2/maintenance',action?{
    method:'POST',headers:{'Content-Type':'application/json','X-Qiyu-Studio':'2'},body:JSON.stringify({action})
  }:{cache:'no-store',signal:AbortSignal.timeout(5000)});
  const value=await response.json();
  if(!response.ok) throw Error(value.error||'请使用本机工作台地址打开设置');
  return value;
}
function useMaintenance(onDone?:()=>void){
  const [data,setData]=useState<State>();
  const [pending,setPending]=useState<Action>();
  const [error,setError]=useState('');
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    if(!replacing(pending))return;
    const block=(e:KeyboardEvent)=>{e.stopImmediatePropagation();e.preventDefault()};
    window.addEventListener("keydown",block,true);
    return ()=>window.removeEventListener("keydown",block,true);
  },[pending]);
  useEffect(()=>{
    let disposed=false,timer:number,offlineSince=0;
    async function poll(){
      try{
        const next=await request();
        if(disposed)return;
        setData(next);
        offlineSince=0;
        setOffline(false);
        const p=next.progress;
        if(pending && p.phase!=='busy' && p.action===pending){
          setPending(undefined);
          if(p.phase==='done'){
            if(replacing(pending) && p.percent===100){window.location.reload();return}
            if(pending==='expressions'){
              try{
                const r=await fetch('/api/expressions/repair',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
                if(!r.ok) throw Error();
              }catch{setError('表情包已下载，请到表情与图库点击「补齐内置缺图」。');return}
            }
            onDone?.();
          }
        }
        timer=window.setTimeout(poll,p.phase==='busy'||pending?900:4500);
      }catch(e){
        if(disposed)return;
        if(!offlineSince)offlineSince=Date.now();
        setOffline(true);
        if(Date.now()-offlineSince>(pending==='rollback'?12000:90000)){
          setError(pending==='rollback'?'后台已关闭，请稍后双击「启动工作台」确认回退后的版本。':'服务已断开。请重新启动工作台，若启动失败，请双击根目录的「更新与修复」。');
          setPending(undefined);return;
        }
        timer=window.setTimeout(poll,1600);
      }
    }
    void poll();
    return ()=>{disposed=true;clearTimeout(timer)};
  },[pending]);
  async function start(action:Action){
    setError('');
    if(replacing(action)){
      if(!confirm(action==='rollback'?'恢复上一版程序，保留当前数据。回退后请重新启动工作台。':'将保存当前工程并备份程序和配置，完成后自动刷新。请先保存并关闭其他窗口，更新期间请勿退出。'))return;
      if(!await useStudioStore.getState().saveToServer(true))return;
    }
    try{await request(action);setPending(action)}catch(e){setError((e as Error).message)}
  }
  const busy=!!pending||data?.progress.phase==='busy';
  const message=error||(offline?'正在等待工作台重新连接…':data?.progress.message);
  return {data,busy,pending,message,start,error};
}

export function PackButton({action,onDone}:{action:'gallery'|'expressions';onDone:()=>void}){
  const {data,busy,pending,message,start,error}=useMaintenance(onDone);
  if(!data?.windows || data[action]&&!pending&&!error)return null;
  return <div className="flex flex-wrap items-center gap-2 text-xs text-sky-300">
    <button className={button} disabled={busy} onClick={()=>start(action)}>
      {action==='gallery'?'下载并安装图库 · 1.1 GB':'下载并安装表情包 · 56 MB'}
    </button>
    {(error||pending||data.progress.action===action)&&<span role="status">{message}</span>}
  </div>
}

export function Maintenance(){
  const {data:d,busy,pending,message,start,error}=useMaintenance();
  if(!d)return <p className="p-4 text-sm text-zinc-400">{message||'正在检查本机环境…'}</p>;
  const p=d.progress;
  const blocked=busy||!d.windows;
  const needsRepair=Object.values(d.checks).includes(false);
  return <div className="space-y-4 text-xs leading-relaxed text-zinc-400">
    <section className={section}>
      <h3 className="text-base font-medium text-zinc-100">弃淤画布 {d.current} · {d.portable?'Windows 整合版':'源码版'}</h3>
      <p>检查 GitHub 稳定版。升级会备份旧程序、项目索引和配置，保留本地作品、模型与个人设置。</p>
      {!d.windows&&<p>自动安装和更新目前支持 Windows x64。</p>}
      {d.busy&&<p className="text-amber-300">请等待渲染队列与创作任务完成后再更新。</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={blocked} onClick={()=>start('check')}>检查更新</button>
        <button className={button+' text-sky-300'} disabled={blocked||d.busy} onClick={()=>start('update')}>一键更新</button>
        <button className={button} disabled={blocked||d.busy} onClick={()=>start('repair')}>{d.portable?'修复程序与组件':'切换到整合版'}</button>
        {d.rollback&&<button className={button} disabled={blocked||d.busy} onClick={()=>start('rollback')}>回退上一版</button>}
      </div>
      {message&&<p role="status" className={error||p.phase==='error'?'text-amber-300':'text-sky-300'}>{message}</p>}
    </section>
    <section className={section}>
      <h3 className="text-sm font-medium text-zinc-100">本机环境</h3>
      {Object.entries({ffmpeg:'视频合成 · FFmpeg',ffprobe:'媒体分析 · FFprobe',documents:'文档读写 · 独立 Python'}).map(([k,label])=>
        <div key={k} className="flex justify-between">{label}<span className={d.checks[k]?'text-emerald-300':'text-amber-300'}>{d.checks[k]===null?'检查中':d.checks[k]?'已就绪':'需修复'}</span></div>)}
      {needsRepair&&<p className="text-amber-300">可在上方安装整合版组件，无需修改 ComfyUI 的 Python 环境。</p>}
      <div className="flex justify-between">ComfyUI<span>{d.connected?'已连接':'请启动自己的 ComfyUI 或设置引擎路径'}</span></div>
    </section>
    <section className={section}>
      <h3 className="text-sm font-medium text-zinc-100">内置素材</h3>
      {(['gallery','expressions'] as const).map(a=><div key={a} className="flex flex-wrap items-center justify-between gap-2">
        <span>{a==='gallery'?'参考图库 · 1.1 GB':'表情包 · 56 MB'} · {a==='gallery'&&d.personalGallery?'使用个人图库':d[a]?'已安装':'未安装'}</span>
        <button className={button} disabled={blocked} onClick={()=>start(a)}>{d[a]?'修复内置素材':'一键安装'}</button>
      </div>)}
      <p>优先显示个人图库。表情按组和序号补缺，已有词条和图片保留。</p>
    </section>
    {replacing(pending)&&createPortal(<dialog open className="fixed inset-0 z-[99999] m-0 flex h-screen w-screen items-center justify-center bg-black/80 text-sm text-white" onKeyDown={e=>e.stopPropagation()}>
      <div className="rounded-2xl border border-white/10 bg-zinc-900 p-6" role="status">{message||'正在准备…'}<p className="mt-2 text-xs text-zinc-400">请勿关闭窗口或重复启动工作台。</p></div>
    </dialog>,document.body)}
  </div>
}
