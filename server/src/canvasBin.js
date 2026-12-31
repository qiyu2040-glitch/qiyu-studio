import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

// Separate from the live project and autosave rotation. No automatic expiry.
export function installCanvasBin(app,dir) {
  const file=path.join(dir,'canvas-bin.json');
  function read(){
    const rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
    if (!Array.isArray(rows))throw Error('回收站文件异常，已停止修改');
    return rows;
  }
  function write(rows){
    const tmp=file+'.'+randomUUID()+'.tmp';
    try {
      fs.writeFileSync(tmp,JSON.stringify(rows),{flag:'wx',flush:true});
      fs.renameSync(tmp,file);
    } finally {fs.rmSync(tmp,{force:true})}
  }
  function summary({projectId,page,binId}){
    const cover=page.nodes.find(n=>n.mediaUrl&&['image','video'].includes(n.kind))||page.nodes.find(n=>n.lastFrameUrl);
    return {projectId,page:{id:page.id,name:page.name,binId,deletedAt:page.deletedAt,nodeCount:page.nodes.length,
      nodes:cover?[{kind:cover.kind,mediaUrl:cover.mediaUrl,lastFrameUrl:cover.lastFrameUrl}]:[]}};
  }
  app.get('/api/canvas-bin',(_req,res)=>{
    try{res.json({entries:read().map(summary)})}
    catch(e){res.status(400).json({error:e.message})}
  });
  app.post('/api/canvas-bin',(req,res)=>{
    try{
      const {action,projectId,page,ids,binId}=req.body||{};
      const rows=read();
      if(action==='archive'){
        if(!projectId||!page?.id||!Array.isArray(page.nodes)||!Array.isArray(page.edges))throw Error('画布记录不完整');
        const item={projectId,page:{...page,deletedAt:new Date().toISOString()},binId:randomUUID()};
        write([item,...rows]);
        return res.json(summary(item));
      }
      if(action==='read'){
        const item=rows.find(r=>r.binId===binId&&r.projectId===projectId);
        if(!item)throw Error('画布已恢复或移除，请刷新');
        return res.json({page:item.page});
      }
      if(action!=='purge'||!Array.isArray(ids)||!ids.length)throw Error('请选择要清理的记录');
      const remove=new Set(ids);
      const remaining=rows.filter(r=>!remove.has(r.binId));
      if(rows.length-remaining.length!==ids.length)throw Error('回收站已变化，请刷新后重新确认');
      write(remaining);
      res.json({ok:true});
    }catch(e){res.status(400).json({error:e.message})}
  });
}
