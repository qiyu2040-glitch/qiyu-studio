import { openHub } from '../services/workflowHub';
import { useEffect, useRef, useState } from 'react'
import { Check, LoaderCircle, Download, File, FileArchive, FileText, Folder, FolderOpen, History, Image, Film, Music, Search, X } from 'lucide-react'
import { currentDownloads, legacyEntries, removeDownloads, requestDownload, type DownloadEntry } from '../services/downloads'
import { previewUrl } from './PreviewTile'

type HistoryData = { entries: DownloadEntry[]; directory: string }
const action = 'grid h-7 w-7 shrink-0 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-zinc-100 focus-visible:text-sky-300'
function sizeLabel(bytes: number) {
  const index = Math.min(3, Math.max(0, Math.floor(Math.log2(bytes || 1) / 10)))
  return (bytes / 1024 ** index).toFixed(index ? 1 : 0) + ' ' + ['B','KB','MB','GB'][index]
}

function FileIcon({entry}: {entry: DownloadEntry}) {
  const thumb = entry.url && previewUrl(entry.url)
  const [failed, setFailed] = useState(false)
  const name = entry.name
  const Icon = /\.(png|webp|gif|avif|jpe?g)$/i.test(name) ? Image : /\.(mp4|webm|mov|mkv)$/i.test(name) ? Film :
    /\.(mp3|wav|flac|ogg)$/i.test(name) ? Music : /\.zip$/i.test(name) ? FileArchive :
    /\.(json|xlsx|docx|pdf)$/i.test(name) ? FileText : File
  return <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-white/[.06] bg-white/5 text-zinc-400">
    {thumb && !failed ? <img className="h-full w-full object-cover" src={thumb} alt="" loading="lazy" onError={() => setFailed(true)}/> : <Icon size={19}/>}
  </div>
}

export function DownloadHistory() {
  const [open, show] = useState(false)
  const [items, setItems] = useState<DownloadEntry[]>([])
  const [search, filter] = useState('')
  const [dir, setDir] = useState('')
  const [message, setMessage] = useState('')
  const [changed, setChanged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const matches = items.filter(e => (e.name + ' ' + (e.dest || '')).toLowerCase().includes(search.trim().toLowerCase()))
  const removable = items.filter(e => !e.pending)

  useEffect(() => {
    let revision = 0
    let timer: ReturnType<typeof setTimeout>
    let feedback: ReturnType<typeof setTimeout>
    const refresh = (event?: Event) => {
      setSaving(currentDownloads().some(e => e.pending))
      clearTimeout(feedback)
      setSaved(event instanceof CustomEvent && event.detail === 'saved')
      feedback = setTimeout(() => setSaved(false), 2000)
      const current = ++revision
      clearTimeout(timer)
      if (!open) { setChanged(true); return }
      timer = setTimeout(async () => {
        try {
          const data = await requestDownload<HistoryData>('/api/downloads')
          if (revision !== current) return
          setDir(data.directory)
          setItems([...currentDownloads(), ...data.entries, ...legacyEntries()].sort((a,b) => b.time - a.time))
        } catch (err) {
          if (revision !== current) return
          setItems([...currentDownloads(), ...legacyEntries()])
          setMessage((err as Error).message)
        }
      }, 60)
    }
    setSaved(false)
    setSaving(currentDownloads().some(e => e.pending))
    if (open) { setChanged(false); setMessage(''); refresh() }
    const outside = (e:PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) show(false) }
    const escape = (e:KeyboardEvent) => { if (e.key === 'Escape') show(false) }
    window.addEventListener('studio-download', refresh)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape)
    return () => {
      revision++
      clearTimeout(timer)
      clearTimeout(feedback)
      window.removeEventListener('studio-download', refresh)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  async function run(task: Promise<unknown>) {
    setMessage('')
    try { await task } catch (err) { setMessage((err as Error).message) }
  }
  function locate(e?: DownloadEntry) {
    const legacy = e?.legacy ? { name:e.name, url:decodeURIComponent(e.url!), time:e.time, previousDest:e.dest } : undefined
    void run(requestDownload('/api/downloads/show', e ? { id:e.id, legacy } : {folder:true}))
  }

  return <div className="relative shrink-0" ref={wrap}>
    <button type="button" title="下载记录" aria-expanded={open} className="relative flex h-7 items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 text-xs text-zinc-300 hover:text-sky-300 aria-expanded:border-sky-400/30 aria-expanded:bg-sky-400/10 aria-expanded:text-sky-300"
      onClick={() => { filter(''); show(!open) }}>
      {saving ? <LoaderCircle size={15} className="animate-spin text-sky-300" aria-label="保存中"/> :
        saved ? <Check size={15} className="text-emerald-300" aria-label="已保存"/> : <History size={15}/>}
      <span className="hidden xl:inline">下载</span>
      {changed && <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-sky-400"/>}
    </button>
    {open && <section aria-label="下载记录" className="absolute right-0 top-9 z-50 w-[408px] max-w-[90vw] rounded-2xl border border-white/10 bg-[#1c1c1e] p-2 text-xs font-normal text-zinc-200 shadow-2xl" onWheel={e => e.stopPropagation()}>
      <div className="flex items-center gap-1 px-2 pb-2 pt-1">
        <span className="text-sm font-medium text-zinc-100">下载记录</span>
        <span className="mr-auto ml-1 text-zinc-500">{items.length || ''}</span>
        <button className="rounded-lg px-2 py-1.5 text-sky-300 hover:bg-white/10" onClick={()=>{show(false);openHub({page:'models'})}}>模型下载</button>
        <button className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-zinc-300 hover:bg-white/10" title={dir || '打开下载目录'} onClick={() => locate()}><FolderOpen size={15}/>打开下载目录</button>
        <button className={action} title="关闭记录" onClick={() => show(false)}><X size={16}/></button>
      </div>
      {!!items.length && <label className="mx-1 mb-2 flex items-center gap-2 rounded-lg border border-transparent bg-black/25 px-2.5 text-zinc-400 focus-within:border-sky-400/40">
        <Search size={14}/><input aria-label="搜索下载" type="search" placeholder="搜索文件名或目录" className="min-w-0 flex-1 bg-transparent py-2 text-zinc-200 outline-none" value={search} onChange={e => filter(e.target.value)}/>
      </label>}
      {message && <p role="alert" className="whitespace-normal break-words px-2 py-2 text-amber-300">{message}</p>}
      <div className="max-h-[52vh] overflow-y-auto overscroll-contain">
        {!matches.length && <p className="p-6 text-center text-zinc-400">{items.length ? '没有匹配的记录' : '暂无下载记录'}</p>}
        {matches.map(e => {
          const status = e.pending ? '保存中…' : e.error ? '失败' : e.dest ? '已保存' : '浏览器下载'
          const source = e.url && /^\/(media|exports)\//.test(e.url) ? (e.legacy ? e.url : encodeURI(e.url).replace(/#/g,'%23')) : undefined
          const detail = <div className="truncate font-medium text-zinc-100">{e.name}</div>
          return <div key={e.id} className="flex items-center gap-2 rounded-xl px-2 py-2.5 hover:bg-white/[.05]">
            <FileIcon entry={e}/>
            <div className="min-w-0 flex-1" title={e.dest || e.name}>
              {source ? <a href={source} target="_blank" rel="noreferrer" title={'打开源素材 · ' + (e.dest || e.name)} className="hover:underline">{detail}</a> : detail}
              <div className="mt-1 flex gap-1.5 whitespace-nowrap text-[11px] text-zinc-400">
                <span className={e.error ? 'text-red-300' : e.pending ? 'text-sky-300' : ''}>{status}</span>
                {e.size != null && <span>{sizeLabel(e.size)}</span>}
                <time className="truncate" title={new Date(e.time).toLocaleString()}>{new Date(e.time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</time>
              </div>
              {e.error && <p className="mt-1 whitespace-normal break-words text-red-300">{e.error}</p>}
            </div>
            {!e.pending && <div className="flex items-center">
              {source && <a href={source} download={e.name} className={action} title="再次下载"><Download size={15}/></a>}
              {!e.error && <button className={action + ' hover:text-sky-300'} aria-label="在文件夹中显示" title="在文件夹中显示" onClick={() => locate(e)}><Folder size={16}/></button>}
              <button className={action} title="移除记录，保留文件" onClick={() => run(removeDownloads([e]))}><X size={15}/></button>
            </div>}
          </div>
        })}
      </div>
      {!!removable.length && <div className="flex justify-between border-t border-white/10 px-2 pt-2 pb-1 text-[11px] text-zinc-400">
        <span>移除记录会保留本地文件</span>
        <button className="hover:text-white" onClick={() => {
          if (confirm('清空所有下载记录？本地文件和正在下载的任务会保留。')) {
            filter('')
            void run(removeDownloads(removable))
          }
        }}>清空记录</button>
      </div>}
    </section>}
  </div>
}
