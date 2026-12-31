import { useEffect, useState } from 'react'
import { Check, Copy, Loader2, Plug, Terminal } from 'lucide-react'

type Mode = 'off' | 'read' | 'edit'
type Info = {mode: Mode; windows:number; endpoint:string; cli:string; node:string; port:number}
const modes = [
  ['off','关闭','拒绝外部访问'],
  ['read','只读','查看画布和队列'],
  ['edit','允许编辑','创建、修改和连线'],
] as const
const panel='space-y-3 rounded-xl border border-white/[.08] bg-black/20 p-4'
const button='flex items-center gap-1.5 rounded-lg bg-white/[.06] px-2.5 py-1.5 text-zinc-200 hover:bg-white/10 disabled:opacity-50'

async function request(path:string, body?:object) {
  const response=await fetch(path,{method:body?'POST':'GET',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Qiyu-Settings':'canvas-control'},
    body:body && JSON.stringify(body)})
  const data=await response.json().catch(()=>null)
  if (!response.ok || !data || data.error) throw Error(data?.error?.message || data?.error || '请重启工作台后台以加载新版服务')
  return data
}

function Snippet({label,value}:{label:string;value:string}) {
  const [copy,set]=useState('')
  return <div className="space-y-1.5">
    <div className="flex items-center justify-between text-zinc-400">{label}
      <button type="button" className="flex items-center gap-1 text-sky-300 hover:text-sky-100" onClick={async()=>{
        try {await navigator.clipboard.writeText(value);set('已复制')} catch {set('请手动复制')}
        setTimeout(()=>set(''),1800)
      }}>{copy==='已复制'?<Check size={13}/>:<Copy size={13}/>}{copy||'复制'}</button>
    </div>
    <pre className="select-text whitespace-pre-wrap break-all rounded-lg bg-black/30 px-3 py-2 font-mono text-[11px] leading-[18px] text-zinc-200">{value}</pre>
  </div>
}

export function CanvasControlSettings() {
  const [info,setInfo]=useState<Info>()
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [protocol,setProtocol]=useState<'http'|'stdio'>('http')
  const path='/api/canvas-control'
  async function refresh(mode?:Mode,test=false) {
    setBusy(true); setError(''); setMessage('')
    try {
      const next:Info=await request(path,mode?{mode}:undefined)
      setInfo(next)
      if (test && next.mode!=='off') {
        const rpc=async (id:number,method:string,params:object={})=>
          (await request('/api/mcp/endpoint',{jsonrpc:'2.0',id,method,params})).result
        await rpc(1,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'Qiyu',version:'1'}})
        const {tools}=await rpc(2,'tools/list')
        const result=await rpc(3,'tools/call',{name:'qiyu_list_canvas_nodes',arguments:{}})
        if (result.isError) throw Error(result.content[0].text)
        const data=JSON.parse(result.content[0].text)
        const active=data.canvases.find((c:{id:string})=>c.id===data.canvasId)
        setMessage([tools.length+' 个工具',data.live?'实时画布':'已保存快照',active?.name,data.nodeCount+' 个节点'].filter(Boolean).join(' · '))
      }
    } catch (err) { setError((err as Error).message) }
    finally {setBusy(false)}
  }
  useEffect(()=>{ void refresh() },[])
  const disabled=info?.mode==='off'
  const quote=(value:string)=>"'"+value.replace(/'/g,"''")+"'"
  const command=info?"& "+quote(info.node)+" "+quote(info.cli)+" --port "+info.port+" ":""
  const config=JSON.stringify({mcpServers:{qiyu:protocol==='http'?{type:'http',url:info?.endpoint}:{command:info?.node,args:[info?.cli,'--port',String(info?.port),'mcp']}}},null,2)
  return <div className="space-y-3 text-xs text-zinc-300">
    <section className={panel}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-white">MCP 与 CLI</h3>
        <button type="button" className={button} disabled={busy||disabled} onClick={()=>refresh(undefined,true)}>
          {busy?<Loader2 className="animate-spin" size={13}/>:<Plug size={13}/>}测试连接
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="本机接入权限">
        {modes.map(([value,title,sub])=><button key={value} type="button" disabled={busy}
          aria-pressed={info?.mode===value} onClick={()=>refresh(value)}
          className="min-w-0 rounded-lg border border-white/10 bg-white/[.025] p-2.5 text-left hover:bg-white/[.07] aria-pressed:border-sky-400/45 aria-pressed:bg-sky-400/10 aria-pressed:text-sky-200">
          <span className="block font-medium">{title}</span><span className="mt-1 block text-[11px] text-zinc-400">{sub}</span>
        </button>)}
      </div>
      <div aria-live="polite" className="space-y-1 leading-5">
        {info && <div className={disabled?'text-zinc-400':info.windows===1?'text-emerald-300':'text-amber-300'}>
          {disabled?'外部接入已关闭':info.windows===1?'● 已连接当前画布':info.windows?'多个窗口已连接，请只保留目标画布窗口':'未检测到实时画布，请刷新窗口'}{message && ' · '+message}
        </div>}
        {error&&<p role="alert" className="text-red-300">{error}</p>}
        <p className="text-zinc-400">{disabled?'画布和本地 ComfyUI 仍可照常使用。':'本机客户端可读取当前项目的节点内容和提示词。'}{info?.mode==='edit'?'允许保存当前项目和释放显存。节点编辑可撤销，不会自动生成或扣费。':''}</p>
      </div>
    </section>
    {info && <>
      <section className={panel}>
        <div className="flex items-center justify-between">
          <h3 className="font-medium text-white">MCP 客户端接入</h3>
          <div className="flex gap-1 rounded-lg bg-black/30 p-1">{(['http','stdio'] as const).map(p=>
            <button key={p} type="button" aria-pressed={protocol===p} onClick={()=>setProtocol(p)}
              className="rounded-md px-3 py-1 text-zinc-400 aria-pressed:bg-white/10 aria-pressed:text-sky-200">{p==='http'?'HTTP':'Stdio'}</button>)}</div>
        </div>
        {protocol==='http'&&<Snippet label="本机服务地址" value={info.endpoint}/>}
        <details key={protocol} open={protocol==='stdio'} className="space-y-2">
          <summary className="cursor-pointer text-sky-300">查看 {protocol==='http'?'HTTP':'Stdio'} 配置</summary>
          <Snippet label="客户端配置示例" value={config}/>
          <p className="leading-5 text-zinc-400">切换权限后，请在客户端刷新工具列表。要给创作 Agent 接入其他服务，请使用 Agent 面板的 MCP 管理。</p>
        </details>
      </section>
      <section className={panel}>
        <h3 className="flex items-center gap-2 font-medium text-white"><Terminal size={15} className="text-sky-300"/>命令行 CLI</h3>
        <p className="text-zinc-400">在本机 PowerShell 运行，保持工作台开启。命令输出为 JSON。</p>
        <Snippet label="查看当前画布" value={command+'nodes'}/>
        <Snippet label="查看全部命令" value={command+'--help'}/>
        {info.mode==='edit' && <Snippet label="新建一个文本节点" value={command+'create text --title "第一镜" --prompt "雨后街道，远处车灯亮起"'}/>}
      </section>
    </>}
  </div>
}
