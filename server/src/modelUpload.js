import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import multer from 'multer';

export function checkTensorFile(file,bytes) {
  const fd = fs.openSync(file,'r');
  try {
    const prefix=Buffer.alloc(9);
    if (fs.readSync(fd,prefix,0,9,0)!==9) throw Error('权重文件不完整');
    const size=Number(prefix.readBigUInt64LE());
    if (prefix[8]!==123 || size<2 || size>100000000 || size+8>=bytes) throw Error('无效的 safetensors 文件头');
    const header=Buffer.alloc(size);
    if (fs.readSync(fd,header,0,size,8)!==size) throw Error('权重元数据读取不完整');
    const ranges=Object.entries(JSON.parse(header.toString())).filter(([key])=>key!=='__metadata__')
      .map(([,tensor])=>tensor?.data_offsets);
    if (!ranges.length || ranges.some(a=>!Array.isArray(a)||a.length!==2||!a.every(Number.isSafeInteger)||a[0]<0||a[1]<a[0]))
      throw Error('权重数据偏移无效');
    let end=0;
    for (const [start,stop] of ranges.sort((a,b)=>a[0]-b[0]||a[1]-b[1])) {
      if (start!==end) throw Error('权重数据区间不连续');
      end=stop;
    }
    if (end+size+8!==bytes) throw Error('模型数据长度不符，文件可能被截断');
  } finally {fs.closeSync(fd);}
}

async function exclusive(temp,dest) {
  try {await fs.promises.link(temp,dest);}
  catch (e) {
    if (!['EPERM','ENOTSUP','EOPNOTSUPP','EXDEV'].includes(e.code)) throw e;
    await fs.promises.copyFile(temp,dest,fs.constants.COPYFILE_EXCL);
  }
}

// Multer must only ever write and clean up our own unique staging file.
export function modelReceiver(root,{lora=false,canReceive=()=>true}={}) {
  const receive=multer({
    storage:multer.diskStorage({
      destination(req,file,cb) {
        const sub=String(req.query.targetDir || '').replace(/[^a-zA-Z0-9_-]/g,'') || 'diffusion_models';
        const folder=lora?root:path.join(root,sub);
        fs.mkdir(folder,{recursive:true},error=>cb(error,folder));
      },
      filename(req,file,cb) {cb(null,'.upload-'+randomUUID()+'.part');}
    }),
    limits:{files:1,fileSize:(lora?6:32)*1024**3},
  }).single('file');
  return (req,res,next)=>{
    if (!canReceive()) return res.status(409).json({error:'云端模式不支持上传到本地模型目录'});
    receive(req,res,async error=>{
      const temp=req.file?.path;
      try {
        if (error) throw error;
        if (!temp || !req.file.size) throw Error('请选择非空模型文件');
        if (!canReceive()) throw Error('引擎已切换，已取消安装模型');
        const raw=req.file.originalname;
        const decoded=Buffer.from(raw,'latin1').toString('utf8');
        const original=/[^\x00-\xff]/.test(raw)||decoded.includes('\uFFFD')?raw:decoded;
        let name=path.basename(String((!lora && req.query.filename)||original)).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'');
        if (!name) throw Error('无效模型文件名');
        if (lora && !/\.safetensors$/i.test(name)) name+='.safetensors';
        if (/\.safetensors$/i.test(name)) checkTensorFile(temp,req.file.size);
        const folder=path.dirname(temp);
        const {name:stem,ext}=path.parse(name);
        let dest=path.join(folder,name);
        if (lora && req.query.overwrite==='true') {
          if (fs.existsSync(dest)) {
            const backup=path.join(folder,'.qiyu-backup-'+randomUUID()+'.bak');
            await exclusive(dest,backup);
          }
          await fs.promises.rename(temp,dest);
        } else {
          for (let suffix=2;;suffix++) {
            try {await exclusive(temp,dest);break;}
            catch (err) {
              if (err.code!=='EEXIST') throw err;
              if (!lora) throw Error('同名模型已存在，已保留原文件');
              dest=path.join(folder,stem+'_'+suffix+ext);
            }
          }
        }
        req.file.path=dest;
        req.file.filename=path.basename(dest);
      } catch (err) {
        return res.status(409).json({error:err.message});
      } finally {
        if (temp) await fs.promises.unlink(temp).catch(e=>{if(e.code!=='ENOENT')console.warn('[model] 临时文件清理失败',e.code);});
      }
      next();
    });
  };
}
