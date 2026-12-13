import {useEffect,useRef,useState} from 'react'
import {Download,ArrowUpRight,History,X} from 'lucide-react'
type Entry={url:string;name:string;time:number;dest?:string}
const key='qiyu.media-downloads.v1'
function read():Entry[]{
 try{return JSON.parse(localStorage.getItem(key)||'[]').filter((e:Entry)=>/^\/(media|exports)\//.test(e.url))}catch{return []}
}
export function recordDownload(a:HTMLAnchorElement,dest?:string){
 try{
   const entry={url:a.pathname,name:dest?.split(/[\\/]/).pop()||a.download||decodeURIComponent(a.pathname.split('/').pop()!),time:Date.now(),dest}
   localStorage.setItem(key,JSON.stringify([entry,...read()].slice(0,100)))
   window.dispatchEvent(new Event('studio-download'))
 }catch{}
}
export function DownloadHistory(){
 const [open,show]=useState(false)
 const [items,set]=useState(read)
 const [search,filter]=useState('')
 const matches=items.filter(e=>(e.name+' '+(e.dest||'')).toLowerCase().includes(search.trim().toLowerCase()))
 function remove(entry:Entry){
   const rest=items.filter(e=>e!==entry)
   localStorage.setItem(key,JSON.stringify(rest))
   set(rest)
 }
 const wrap=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const refresh=()=>{set(read());filter('')}
   const outside=(e:PointerEvent)=>{if(!wrap.current?.contains(e.target as Node))show(false)}
   const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')show(false)}
   window.addEventListener('studio-download',refresh)
   window.addEventListener('pointerdown',outside,true)
   window.addEventListener('keydown',escape)
   return ()=>{window.removeEventListener('studio-download',refresh);window.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',escape)}
 },[])
 return <div className="relative shrink-0" ref={wrap}>
 <button type="button" title="素材下载记录" aria-expanded={open} className="flex h-7 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 text-xs text-zinc-300 hover:text-sky-300" onClick={()=>show(!open)}><History size={15}/><span className="hidden xl:inline">下载</span></button>
 {open&&<section className="absolute right-0 top-9 z-50 w-[344px] rounded-2xl border border-white/10 bg-[#1c1c1e] p-2 text-xs font-normal text-zinc-200 shadow-2xl" onWheel={e=>e.stopPropagation()}>
 <div className="flex items-center justify-between px-2 py-2 font-medium">素材下载记录<button title="关闭记录" onClick={()=>show(false)}><X size={16}/></button></div>
 {!!items.length&&<input aria-label="搜索下载" type="search" placeholder="搜索文件名或目录" className="mb-2 w-full rounded-lg bg-black/30 p-2 outline-none focus:ring-1 focus:ring-sky-500" value={search} onChange={e=>filter(e.target.value)}/>}
 {!!items.length&&!matches.length&&<p className="p-2">没有匹配的记录</p>}
 <div className="max-h-[48vh] overflow-auto">{matches.map((e,i)=><div key={i} className="flex items-center gap-3 rounded-xl p-2 hover:bg-white/5">
 <a className="min-w-0 flex-1" target="_blank" rel="noreferrer" href={e.url} title={e.dest||e.name}><div className="truncate">{e.name}</div><div className="mt-1 text-[11px] text-zinc-400">{new Date(e.time).toLocaleString()} · {e.dest?'已保存':'已交给浏览器'}</div></a>
 <a href={e.url} title="打开源素材" target="_blank" rel="noreferrer"><ArrowUpRight size={16}/></a>
 <a href={e.url} download={e.name} title="再次下载"><Download size={15}/></a><button title="移除记录，保留文件" onClick={()=>remove(e)}><X size={14}/></button></div>)}</div>
 {!items.length&&<p className="p-4 text-center text-zinc-400">暂无记录 · 从本次更新开始记录</p>}
 <div className="flex justify-between border-t border-white/10 px-2 pt-2 text-[11px] text-zinc-400">浏览器下载历史　Ctrl + J
 {!!items.length&&<button onClick={()=>{if(confirm('清空所有下载记录？已下载的文件会保留。')){localStorage.removeItem(key);set([]);filter('')}}}>清空记录</button>}</div>
 </section>}</div>
}
