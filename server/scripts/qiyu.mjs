#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { STUDIO_CONFIG } from '../src/config.js';

const argv = process.argv.slice(2);
const port = Number(argv[0]==='--port' ? argv.splice(0,2)[1] : process.env.QIYU_PORT || STUDIO_CONFIG.port);
if (!Number.isInteger(port) || port<1 || port>65535) throw Error('端口无效');
const endpoint = 'http://127.0.0.1:'+port+'/api/mcp/endpoint';

const usage = `弃淤画布 · 本地 CLI
  qiyu [--port 3090] status         系统和 ComfyUI 状态
  qiyu nodes                        当前画布、节点、连线和分组
  qiyu queue                        渲染队列
  qiyu tools                        当前权限可用的工具与参数
  qiyu create text --title "旁白" --prompt "雨停了"
  qiyu create image --x 600 --y 120 --prompt "雨后街道"
  qiyu update 节点ID --title "第一镜"
  qiyu connect 来源节点ID 目标节点ID
  qiyu save                         保存当前工程
  qiyu call 工具名 '{"参数":"值"}'
  qiyu mcp                          启动 MCP 标准输入输出转接
编辑需要打开一个画布窗口，并在「设置 → MCP 与 CLI」中允许编辑。
创建类型 text、script、image、video。创建节点不会提交生成。`;

let compatible = false;
async function send(message) {
  let response;
  try {
    if (!compatible) {
      const info=await fetch(new URL('/api/canvas-control',endpoint),{signal:AbortSignal.timeout(5000),redirect:'error'});
      const settings=await info.json().catch(()=>null);
      if (!info.ok || settings?.endpoint!==endpoint)
        throw new TypeError('旧版后台尚未加载 MCP 与 CLI，请在队列空闲后从系统设置退出工作台，再重新启动',{cause:'old-backend'});
      compatible=true;
    }
    response=await fetch(endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      body:JSON.stringify(message),signal:AbortSignal.timeout(30000)});
  } catch (err) {
    if (err.cause==='old-backend') throw err;
    throw Error(err.name==='TimeoutError'?'响应超时，请先核对画布状态':'未连接到弃淤画布，请先启动工作台并检查端口 '+port);
  }
  if (response.status===202) return;
  const data=await response.json().catch(()=>null);
  if (!response.ok || !data) throw Error(data?.error?.message || '工作台请求失败 HTTP '+response.status);
  return data;
}

async function stdio() {
  for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
    if (!line.trim()) continue;
    let message;
    try {
      message=JSON.parse(line);
      const reply=await send(message);
      if (reply && message.id!==undefined) console.log(JSON.stringify(reply));
    } catch(err) {
      if (!message || message.id!==undefined) console.log(JSON.stringify({jsonrpc:'2.0',id:message?.id??null,
        error:{code:message?-32000:-32700,message:err.message}}));
    }
  }
}

let sequence=0;
async function rpc(method,params={}) {
  const reply=await send({jsonrpc:'2.0',method,id:++sequence,params});
  if (reply?.error) throw Error(reply.error.message);
  return reply.result;
}
async function call(name,args={}) {
  const result=await rpc('tools/call',{name,arguments:args});
  const text=result.content[0].text;
  if (result.isError) throw Error(text);
  return JSON.parse(text);
}

async function command([cmd,...argv]) {
  if (!cmd || ['help','-h','--help'].includes(cmd)) return console.log(usage);
  if (cmd==='mcp') return stdio();
  if (cmd==='tools' && !argv.length) return (await rpc('tools/list')).tools;
  const reads = new Map([['status','qiyu_get_status'],['nodes','qiyu_list_canvas_nodes'],['queue','qiyu_list_queue']]);
  if (reads.has(cmd) && !argv.length) return call(reads.get(cmd));
  if (cmd==='call' && argv.length>=1 && argv.length<=2) return call(argv[0],JSON.parse(argv[1]||'{}'));
  const verbs=new Map([['create','qiyu_create_node'],['update','qiyu_update_node'],['connect','qiyu_connect_nodes'],['save','qiyu_save_canvas']]);
  if (!verbs.has(cmd)) throw Error(usage);
  const args={};
  if (cmd==='create') args.kind=argv.shift();
  if (cmd==='update') args.nodeId=argv.shift();
  if (cmd==='connect') {args.sourceId=argv.shift(); args.targetId=argv.shift();}
  while (argv.length) {
    const key=argv.shift(), value=argv.shift();
    if (!['create','update'].includes(cmd) || !['--x','--y','--prompt','--title'].includes(key) || value===undefined)
      throw Error('参数不正确，请运行 qiyu help');
    args[key.slice(2)]=['--x','--y'].includes(key)?Number(value):value;
  }
  const {live,projectId,canvasId}=await call('qiyu_list_canvas_nodes');
  if (!live) throw Error('请打开或刷新弃淤画布窗口后再编辑');
  return call(verbs.get(cmd),{projectId,canvasId,...args});
}

try {
  const result=await command(argv);
  if (result!==undefined) console.log(JSON.stringify(result,null,2));
} catch(err) {
  console.error(err.message);
  process.exitCode=1;
}
