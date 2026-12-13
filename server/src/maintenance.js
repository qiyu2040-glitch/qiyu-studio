import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

export function maintenance(app,{queueManager:q,agentTaskManager:agent,comfyBridge:bridge,config,releaseVersion,server}) {
  const root=config.projectRoot;
  const work=path.join(root,'.qiyu-maintenance');
  const exists=p=>fs.existsSync(path.join(root,p));
  const statusFile=path.join(work,'status.json');
  let live=null, stopping=false, finished=null;
  function busy() {
    return q.running || q.jobs.some(j=>['queued','running'].includes(j.status))
      || agent.tasks.some(t=>t.status==='running');
  }
  function progress(){
    let state;
    try { state=JSON.parse(fs.readFileSync(statusFile,'utf8')); }catch {}
    if (live && state?.pid!==live.pid) return {phase:'busy',message:'正在启动维护程序…',action:live.action};
    if (finished && (finished.pid===state?.pid || finished.previous===state?.id)) return finished;
    if (finished && !state) return finished;
    if (!live && state?.phase==='busy') {
      try {process.kill(state.pid,0)} catch {return {phase:'error',message:'上次维护中断，请重新运行更新与修复。'};}
    }
    return state||{phase:'idle'};
  }
  const checks={};
  async function probe(key,exe,args) {
    try{
      const r=await promisify(execFile)(exe,args,{timeout:12000,windowsHide:true,maxBuffer:1024*1024});
      checks[key]=Boolean(r.stdout.trim()||r.stderr.trim());
    } catch { checks[key]=false; }
  }
  function inspect(){
    checks.ffmpeg=checks.ffprobe=checks.documents=null;
    void probe('ffmpeg',config.ffmpegPath,['-version']);
    void probe('ffprobe',config.ffprobePath,['-version']);
    if(process.platform==='win32' && config.toolsPython==='python') checks.documents=false;
    else void probe('documents',config.toolsPython,['-B','-c','import docx,openpyxl,pypdf,reportlab,xlrd;print(1)']);
  }
  inspect();
  const port=String(config.port);
  const isLocal=req=>['127.0.0.1:'+port,'localhost:'+port].includes(req.get('host')) && req.socket.remoteAddress==='127.0.0.1';
  app.get('/api/v2/maintenance',(req,res)=>{
    if(!isLocal(req))return res.sendStatus(403);
    res.set('Cache-Control','no-store').json({
      current:releaseVersion,portable:exists('runtime/release.json'),windows:process.platform==='win32'&&process.arch==='x64',
      rollback:exists('.qiyu-maintenance/last.json'), busy:busy(),connected:bridge.connected,checks,
      gallery:exists('assets/gallery/index.json')||exists('server/data/gallery/index.json'),
      personalGallery:exists('server/data/gallery/index.json'),
      expressions:exists('assets/Qiyu-Expr-Pack.zip'),progress:progress()
    });
  });
  // Registered after installV2's same-origin and request-header guards.
  app.post('/api/v2/maintenance',(req,res)=>{
    if(!isLocal(req))return res.sendStatus(403);
    const action=req.body?.action;
    if(!['check','repair','update','rollback','gallery','expressions'].includes(action))return res.sendStatus(400);
    if(process.platform!=='win32'||process.arch!=='x64')return res.status(400).json({error:'自动维护支持 Windows x64。'});
    if(live||stopping||progress().phase==='busy')return res.status(409).json({error:'正在进行另一项维护操作。'});
    if(['repair','update','rollback'].includes(action) && busy())return res.status(409).json({error:'请先等待渲染队列及创作任务完成。'});
    const key=randomUUID();
    try{
      fs.mkdirSync(work,{recursive:true});
      // PowerShell 7 module paths can hide Windows PowerShell 5.1's Get-FileHash.
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!['psmodulepath','qiyu_supervisor'].includes(k.toLowerCase())));
      // A detached Windows PowerShell may exit without a console. Run it under a
      // small independent Node supervisor, outside the runtime being replaced.
      let executable=process.execPath;
      if(['update','repair','rollback'].includes(action)&&path.dirname(executable).toLowerCase()===path.join(root,'runtime').toLowerCase()){
        executable=path.join(work,'maintenance-node.exe');
        fs.copyFileSync(process.execPath,executable);
      }
      const supervisor=`
        const {spawnSync}=require('node:child_process');
        process.env.QIYU_SUPERVISOR=String(process.pid);
        const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',
          '-File',process.argv[1],'-Action',process.argv[2],'-NoWindow'],{windowsHide:true,stdio:'ignore'});
        process.exitCode=result.status??1;
      `;
      const child=spawn(executable,['-e',supervisor,path.join(root,'scripts','Maintain-Studio.ps1'),action],{
        cwd:root,windowsHide:true,detached:true,stdio:'ignore',
        env:{...env,PORT:port,QIYU_UPDATE_ID:key}
      });
      live={pid:child.pid,key,action};
      finished=null;
      const end=()=>{
        if (live?.key!==key)return;
        live=null;
        const state=progress();
        if(state.pid!==child.pid || state.phase==='busy') finished={pid:child.pid,previous:state.id,phase:'error',action,message:'未能完成维护。请查看根目录的更新与修复工具。'};
      };
      child.once('error',end);child.once('exit',end);child.unref();
      res.json({ok:true,pid:child.pid});
    }catch {live=null;res.status(500).json({error:'维护工具无法启动，请检查安装目录的写入权限。'});}
  });
  app.post('/api/maintenance/stop',async(req,res)=>{
    if (!isLocal(req)||!live||req.get('X-Qiyu-Update')!==live.key||!['repair','update','rollback'].includes(live.action))return res.sendStatus(403);
    if (busy() || stopping) return res.sendStatus(409);
    stopping=true;
    res.json({ok:true});
    server.close();
    setTimeout(()=>process.exit(0),600);
  });
}
