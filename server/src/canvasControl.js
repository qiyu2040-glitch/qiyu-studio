import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/qiyu.mjs', import.meta.url));
const id = { type: 'string', minLength: 1, maxLength: 200 };
const coord = { type: 'number', minimum: -1000000, maximum: 1000000 };
const fields = {
  title: {type:'string', minLength:1, maxLength:160},
  prompt: {type:'string', maxLength:32000, description:'文本内容、剧本正文或生成提示词'},
  x:coord, y:coord,
};
const target = {projectId:id, canvasId:id};
const schema = (properties,required=[]) => ({type:'object',properties,required,additionalProperties:false});
const edit = (name, description, properties, required=[]) => ({
  name, description:description+'。先用 qiyu_list_canvas_nodes 获取当前 projectId 和 canvasId。',
  inputSchema:schema({...target,...properties},['projectId','canvasId',...required]),
});
export const canvasTools = [
  {name:'qiyu_list_canvas_nodes',description:'读取当前画布节点、连线、分组与画布列表。窗口未连接时返回已保存快照。',inputSchema:schema({})},
  {name:'qiyu_list_queue',description:'查看最近的生成任务、进度和状态。',inputSchema:schema({})},
  edit('qiyu_create_node','创建节点，不启动生成',{kind:{type:'string',enum:['text','script','image','video']},...fields},['kind']),
  edit('qiyu_update_node','修改现有节点的名称、内容或位置',{nodeId:id,...fields},['nodeId']),
  edit('qiyu_connect_nodes','从上游连到下游，沿用画布的连线规则',{sourceId:id,targetId:id},['sourceId','targetId']),
  edit('qiyu_save_canvas','保存当前项目（包含用户尚未保存的修改）',{}),
];
const readOnly = new Set(['qiyu_get_status','qiyu_list_canvas_nodes','qiyu_list_queue','qiyu_list_skills','qiyu_audit_storyboard']);
const hostPattern = /^(localhost|127\.0\.0\.1)(:\d+)?$/i;
function local(req) {
  if (!hostPattern.test(req.headers.host || '')) return false;
  const origin = req.headers.origin;
  return !origin || origin === 'http://' + req.headers.host ||
    /^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin);
}

function validate(tool, args) {
  const { required, properties } = tool.inputSchema;
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('参数必须是对象');
  for (const key of required) if (!Object.hasOwn(args,key)) throw Error('缺少参数 '+key);
  for (const [key,value] of Object.entries(args)) {
    if (!Object.hasOwn(properties,key)) throw Error('未知参数 '+key);
    const spec = properties[key];
    if (typeof value !== spec.type || (spec.enum && !spec.enum.includes(value)) ||
        (spec.type === 'string' && (value.trim().length < (spec.minLength ?? 0) || value.length > spec.maxLength)) ||
        (spec.type === 'number' && (!Number.isFinite(value) || value < spec.minimum || value > spec.maximum)))
      throw Error('参数不符合要求 '+key);
  }
  if (tool.name === 'qiyu_update_node' && !Object.keys(fields).some(key=>Object.hasOwn(args,key)))
    throw Error('请提供 title、prompt、x 或 y');
}

function summary(state, live) {
  const active = state.canvases?.find(c=>c.id===state.activeCanvasId) || state.canvases?.[0];
  const nodes = state.nodes ?? active?.nodes ?? [];
  return {
    live, projectId:state.projectId || 'legacy',projectName:state.projectName || '未命名项目',
    canvasId:state.activeCanvasId || active?.id || 'canvas-1',
    canvases:(state.canvases || []).map(({id,name})=>({id,name})),
    nodeCount:nodes.length,
    nodes:nodes.map(n=>({id:n.id,kind:n.kind,title:n.title,status:n.status,x:n.x,y:n.y,
      prompt:n.scriptData?.story ?? n.text ?? n.prompt ?? ''})),
    edges:(state.edges ?? active?.edges ?? []).map(({id,sourceId,targetId,role})=>({id,sourceId,targetId,role})),
    groups:(state.groups ?? active?.groups ?? []).map(({id,title,nodeIds})=>({id,title,nodeIds})),
  };
}

export function installCanvasControl(app,wss,{store,queue,port}) {
  const file = path.join(store.dataDir,'canvas-control.json');
  const modes = ['off','read','edit'];
  let mode = 'read';
  if (fs.existsSync(file)) {
    try { mode = JSON.parse(fs.readFileSync(file,'utf8')).mode; }
    catch { mode = 'off'; }
    if (!modes.includes(mode)) mode = 'off';
  }
  const peers = new Set();
  const pending = new Map();
  wss.on('connection',(ws,req)=>{
    if (!local(req) || !req.headers.origin) return;
    ws.on('message',data=>{
      let m;
      try { m=JSON.parse(data.toString()); } catch { return; }
      if (m?.type==='canvas_ready') peers.add(ws);
      if (m?.type!=='canvas_reply') return;
      const call=pending.get(m.id);
      if (call?.ws===ws) call.finish(m.error,m.result);
    });
    ws.on('close',()=>{
      peers.delete(ws);
      for (const call of pending.values()) if (call.ws===ws) call.finish('画布连接已断开，请检查操作结果');
    });
  });
  function dispatch(name,args) {
    if (!peers.size) throw Error('请打开或刷新弃淤画布窗口');
    if (peers.size>1) throw Error('存在多个画布窗口，请只保留目标窗口');
    const [ws]=peers;
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      function finish(error,result) {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        if (error) reject(Error(error)); else resolve(result);
      }
      const timer=setTimeout(()=>finish('画布响应超时，请检查当前画布再决定是否重试'),15000);
      pending.set(id,{ws,finish});
      ws.send(JSON.stringify({type:'canvas_command',id,name,args,expires:Date.now()+12000}),err=>{
        if (err) finish('无法发送到画布');
      });
    });
  }
  const info = () => ({ mode, windows:peers.size, endpoint:'http://127.0.0.1:'+port+'/api/mcp/endpoint',cli,node:process.execPath,port });
  app.get('/api/canvas-control',(req,res)=>local(req)?res.json(info()):res.sendStatus(403));
  app.post('/api/canvas-control',(req,res)=>{
    if (!local(req) || req.get('X-Qiyu-Settings')!=='canvas-control') return res.sendStatus(403);
    const next=req.body?.mode;
    if (!modes.includes(next)) return res.status(400).json({error:'权限选项无效'});
    try {
      fs.writeFileSync(file+'.tmp',JSON.stringify({mode:next}));
      fs.renameSync(file+'.tmp',file);
      mode=next;
      res.json(info());
    } catch { res.status(500).json({error:'无法保存接入设置'}); }
  });
  app.all('/api/mcp/endpoint',(req,res,next)=>{
    if (!local(req)) return res.sendStatus(403);
    if (req.method!=='POST') return res.set('Allow','POST').sendStatus(405);
    if (mode==='off') return res.status(403).json({error:{message:'请在设置 → MCP 与 CLI 中开启接入'}});
    next();
  });
  return {
    allowed: name=>mode==='edit'||(mode==='read' && readOnly.has(name)),
    async call(tool,args) {
      validate(tool,args);
      if (tool.name==='qiyu_list_queue')
        return queue.list().slice(0,100).map(({id,nodeId,kind,status,progress})=>({id,nodeId,kind,status,progress}));
      if (tool.name==='qiyu_list_canvas_nodes') {
        if (!peers.size) return summary(store.getProject() || {},false);
        return summary(await dispatch(tool.name,args),true);
      }
      return dispatch(tool.name,args);
    },
  };
}
