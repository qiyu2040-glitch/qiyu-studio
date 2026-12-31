import type { StudioState } from './studioStore'
import type { CanvasNode } from '../types/canvas'
import { NODE_DEFAULTS } from '../data/presets'

type Args = {
  projectId: string; canvasId: string; nodeId: string; kind: 'text'|'script'|'image'|'video'
  title?: string; prompt?: string; x?: number; y?: number; sourceId: string; targetId: string
}
type Command = {id:string; name:string; args:Args; expires:number}

function content(kind: CanvasNode['kind'], args: Args, node?: CanvasNode): Partial<CanvasNode> {
  const patch: Partial<CanvasNode> = {}
  if (args.title !== undefined) patch.title = args.title.trim()
  if (args.prompt !== undefined) {
    if (kind === 'text' || kind === 'script_legacy') patch.text = args.prompt
    else if (kind === 'script') patch.scriptData = {
      ...(node?.scriptData || {shots:[], shotCount:6, targetDurationSec:30}), story:args.prompt
    }
    else if (kind === 'image' || kind === 'video') patch.prompt = args.prompt
    else throw Error('此类节点不支持提示词编辑')
  }
  return patch
}

function position(s:StudioState, a:Args) {
  const {width,height} = NODE_DEFAULTS[a.kind]
  let x = a.x ?? Math.round((window.innerWidth / 2 - s.panX) / s.zoom - width / 2)
  let y = a.y ?? Math.round((window.innerHeight / 2 - s.panY) / s.zoom - height / 2)
  if (a.x === undefined || a.y === undefined) {
    for (let i=0; i<s.nodes.length; i++) {
      const hit=s.nodes.find(n=>n.x<x+width+30 && n.x+n.width+30>x && n.y<y+height+50 && n.y+n.height+50>y)
      if (!hit) break
      if (a.x === undefined) x=hit.x+hit.width+96
      else y=hit.y+hit.height+96
    }
  }
  return {x,y}
}

async function execute(command: Command, get:()=>StudioState, busy:boolean) {
  const {name,args:a} = command
  const s = get()
  if (name === 'qiyu_list_canvas_nodes') {
    return {
      projectId:s.projectId,projectName:s.projectName,activeCanvasId:s.activeCanvasId,
      canvases:s.canvases.map(({id,name})=>({id,name})),
      nodes:s.nodes.map(n=>({id:n.id,kind:n.kind,title:n.title,x:n.x,y:n.y,status:n.status,
        prompt:n.scriptData?.story ?? n.text ?? n.prompt ?? ''})),
      edges:s.edges.map(({id,sourceId,targetId,role})=>({id,sourceId,targetId,role})),
      groups:s.groups.map(({id,title,nodeIds})=>({id,title,nodeIds})),
    }
  }
  if (busy) throw Error('画布正在加载或保存，请稍后重试')
  if (a.projectId !== s.projectId || a.canvasId !== s.activeCanvasId) throw Error('当前项目或画布已变更，请重新读取')
  if (name === 'qiyu_save_canvas') {
    if (!await s.saveToServer(true)) throw Error('保存未完成，请检查画布状态')
    return {saved:true}
  }
  if (name === 'qiyu_create_node') {
    const {x,y} = position(s,a)
    const node = s.addNode(a.kind,x,y,content(a.kind,a))
    return {id:node.id,title:node.title,kind:node.kind,x:node.x,y:node.y}
  }
  const node = s.nodes.find(n=>n.id===(name==='qiyu_update_node'?a.nodeId:a.targetId))
  if (!node) throw Error('未找到目标节点')
  if (node.status==='queued'||node.status==='running') throw Error('目标节点正在生成，请完成后再编辑')
  if (node.lockedContent && (a.prompt !== undefined || name === 'qiyu_connect_nodes'))
    throw Error('目标节点已锁定内容，请先在画布解锁')
  if (node.lockedPosition && (a.x !== undefined || a.y !== undefined))
    throw Error('目标节点已锁定位置，请先在画布解锁')
  if (name === 'qiyu_update_node') {
    const patch=content(node.kind,a,node)
    if (a.x!==undefined) patch.x=a.x
    if (a.y!==undefined) patch.y=a.y
    s.pushHistory()
    s.updateNode(node.id,patch)
    return {id:node.id,updated:Object.keys(patch)}
  }
  if (name === 'qiyu_connect_nodes') {
    const src=s.nodes.find(n=>n.id===a.sourceId)
    if (!src || src.id===node.id) throw Error('来源节点不存在或与目标相同')
    const link=()=>get().edges.find(e=>e.sourceId===src.id && e.targetId===node.id)
    if (link()) return {id:link()!.id,existing:true}
    const role = src.kind==='image'?'first_frame':src.kind==='audio'?'audio':
      src.kind==='skill'?'skill':src.kind==='lora'?'lora':'context'
    const label=src.kind==='skill'?'Skill 注入':src.kind==='lora'?'LoRA '+(src.loraData?.strength ?? 0.85).toFixed(2)+'x':
      src.kind==='text'?'提示词':src.kind==='audio'?'32kHz':undefined
    s.addEdge(src.id,node.id,role,label)
    const created=link()
    if (!created) throw Error('未能建立连线，请检查节点')
    return {id:created.id}
  }
  throw Error('不支持此操作')
}

export async function handleCanvasCommand(ws:WebSocket, command:Command, get:()=>StudioState, busy:boolean) {
  const reply = (data:object) => {
    if (ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type:'canvas_reply',id:command.id,...data}))
  }
  try {
    if (Date.now()>command.expires || ws.readyState!==WebSocket.OPEN) throw Error('指令已过期，未执行')
    const result=await execute(command,get,busy)
    reply({result})
  } catch (err) { reply({error:(err as Error).message}) }
}
