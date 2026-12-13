import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {McpClientManager} from '../src/mcpClientManager.js'
import {AgentTaskManager} from '../src/agentTaskManager.js'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qy-agent-'))
const server=http.createServer(async(req,res)=>{
 let body=''
 for await(const data of req)body+=data
 const {method,id,params}=JSON.parse(body)
 if(!id&&id!==0){res.writeHead(202);return res.end()}
 const result=method==='initialize'?{capabilities:{}}:method==='tools/list'?{tools:[{name:'echo'}]}:{content:[{type:'text',text:req.url+params.arguments.text}]}
 if(method!=='tools/call'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({id,result}))}
 res.setHeader('Content-Type','text/event-stream')
 res.write('data: {"id":-1,"result":{}}\r\n\r\n')
 res.write('data: '+JSON.stringify({id,result})+'\r\n')
 setTimeout(()=>res.write('\r\n'),10)
})
server.listen(0,'127.0.0.1')
await new Promise(r=>server.once('listening',r))
const m=new McpClientManager(dir)
try{
 const url='http://127.0.0.1:'+server.address().port
 const {id}=m.upsertServer({url:url+'/first'})
 const invoke=()=>m.callTool(id,'echo',{text:'茶杯'})
 assert.equal((await invoke()).text,'/first茶杯')
 m.upsertServer({id,url:url+'/second'})
 assert.equal((await invoke()).text,'/second茶杯')
 m.upsertServer({id,enabled:false})
 await assert.rejects(invoke(),/停用/)
 const a=new AgentTaskManager(dir)
 let called=false
 const task=a.startTask({runner:()=>{called=true}})
 a.cancelTask(task.id)
 const done=a.startTask({runner:async()=>({reply:'ok'})})
 await new Promise(r=>setImmediate(r))
 assert(!called)
 assert.equal(a.getTask(done.id).status,'completed')
 assert.equal(new AgentTaskManager(dir).getTask(task.id).status,'cancelled')
 console.log('PASS MCP local JSON and persistent SSE, endpoint change, disable, task cancel, completion, reload')
}finally{
 m.disconnectAll()
 server.closeAllConnections()
 server.close()
 if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('qy-agent-'))fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
