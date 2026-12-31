// Standalone regression checks. No dependency on a running Studio or ComfyUI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { canvasTools, installCanvasControl } from '../src/canvasControl.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(),'qiyu-control-'));
const app = express();
app.use(express.json());
const server = app.listen(0,'127.0.0.1');
await once(server,'listening');
const port = server.address().port;
const base = 'http://127.0.0.1:'+port;
const wss = new WebSocketServer({server,path:'/ws'});
const store = {dataDir:dir,getProject:()=>({canvases:[{id:'page',nodes:[{id:'1',prompt:'测试',other:'hidden'}]}]})};
const queue = {list:()=>[{id:'job',status:'running',other:'hidden'}]};
const control = installCanvasControl(app,wss,{store,queue,port});
const call = (name,args={})=>control.call(canvasTools.find(t=>t.name===name),args);
const settings = (mode,origin=base)=>fetch(base+'/api/canvas-control',{
  method:'POST',headers:{'Content-Type':'application/json','X-Qiyu-Settings':'canvas-control',Origin:origin},
  body:JSON.stringify({mode})
});
async function peer() {
  const client = new WebSocket('ws://127.0.0.1:'+port+'/ws',{origin:base});
  await once(client,'open');
  client.send(JSON.stringify({type:'canvas_ready'}));
  client.ping();
  await once(client,'pong');
  return client;
}

try {
  assert.equal(control.allowed('qiyu_list_canvas_nodes'),true);
  assert.equal(control.allowed('qiyu_free_vram'),false);
  const saved = await call('qiyu_list_canvas_nodes');
  assert.equal(saved.live,false);
  assert.equal(saved.nodes[0].prompt,'测试');
  assert.equal(saved.nodes[0].other,undefined);
  assert.equal((await call('qiyu_list_queue'))[0].other,undefined);
  assert.equal((await settings('edit','https://example.org')).status,403);
  assert.equal((await settings('invalid')).status,400);
  assert.equal((await settings('edit')).status,200);
  assert.equal(control.allowed('qiyu_create_node'),true);
  const input={projectId:'p',canvasId:'page',kind:'text'};
  await assert.rejects(call('qiyu_create_node',input),/打开或刷新/);
  const client=await peer();
  client.on('message',raw=>{
    const message=JSON.parse(raw.toString());
    client.send(JSON.stringify({type:'canvas_reply',id:message.id,result:{id:'created'}}));
  });
  await assert.rejects(call('qiyu_create_node',{...input,kind:'bad'}),/参数/);
  await assert.rejects(call('qiyu_create_node',{...input,unexpected:1}),/未知参数/);
  await assert.rejects(call('qiyu_create_node',{kind:'text'}),/缺少参数/);
  assert.deepEqual(await call('qiyu_create_node',input),{id:'created'});
  await peer();
  await assert.rejects(call('qiyu_create_node',input),/多个画布窗口/);
  assert.equal((await settings('off')).status,200);
  assert.equal(control.allowed('qiyu_list_canvas_nodes'),false);
  assert.equal((await fetch(base+'/api/mcp/endpoint',{method:'POST'})).status,403);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'canvas-control.json'),'utf8')).mode,'off');
  console.log('OK: canvas control permissions, data scope, validation and window routing');
} finally {
  for (const ws of wss.clients) ws.terminate();
  wss.close();
  server.close();
  server.closeAllConnections();
  const settingsFile = path.join(dir,'canvas-control.json');
  if (fs.existsSync(settingsFile)) fs.unlinkSync(settingsFile);
  fs.rmdirSync(dir);
}
