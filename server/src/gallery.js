import sharp from 'sharp';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import multer from 'multer';

export function gallery(app, assets, config) {
  const dir = path.join(assets.dataDir, 'gallery');
  const index = path.join(dir, 'index.json');
  let catalog,
    installing = false;
  const builtin = path.join(config.projectRoot || assets.dataDir, 'assets', 'gallery');
  const localPath = name => path.join(dir, name.slice(0, 2), name);
  const filePath = name => fs.existsSync(localPath(name)) ? localPath(name) : path.join(builtin, name.slice(0, 2), name);
  let lastSource;
  function load() {
    const source = fs.existsSync(index) ? index : path.join(builtin, 'index.json');
    const stamp = source + ':' + fs.statSync(source,{throwIfNoEntry:false})?.mtimeMs;
    if (!catalog || stamp!==lastSource) {
      lastSource=stamp;
      if (!fs.existsSync(source)) return { summary: null, rows: [] };
      const { summary, entries } = JSON.parse(fs.readFileSync(source, 'utf8'));
      const extras=readExtras();
      for(const row of entries){
        const v=extras.get(row.id);
        if(!row.views.length&&v&&[v.image,v.thumb].every(n=>/^[a-f0-9]{64}\.webp$/.test(n)&&fs.existsSync(filePath(n)))){
          row.views=[v];row.personal=true;summary.local++;summary.pictures++;
        }
      }
      catalog = {
        summary,
        rows: entries.map((row) => ({
          ...row,
          query: [row.id, row.title, row.cn, row.en, row.group, row.category, row.angle, ...row.flags]
            .join(' ')
            .toLowerCase(),
        })),
      };
    }
    return catalog;
  }
  const extra=path.join(dir,'personal.json');
  const readExtras=()=>new Map(fs.existsSync(extra)?JSON.parse(fs.readFileSync(extra,'utf8')):[]);
  function writeExtras(map) {
    const tmp=extra+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify([...map]));
    fs.renameSync(tmp,extra);
    catalog=undefined;
  }
  const storeImageBuffer=async buffer=>{
    const name=createHash('sha256').update(buffer).digest('hex')+'.webp';
    const target=localPath(name);
    await fs.promises.mkdir(path.dirname(target),{recursive:true});
    if(!fs.existsSync(target))await fs.promises.writeFile(target,buffer,{flag:'wx'});
    return name;
  };
  const encodeAttachment=async rawBuf=>{
    const input=sharp(rawBuf,{limitInputPixels:40e6});
    if(!['png','jpeg','webp'].includes((await input.metadata()).format))throw Error('支持 PNG、JPG 和 WebP');
    const image=await storeImageBuffer(await input.clone().rotate().webp({lossless:true}).toBuffer());
    const thumb=await storeImageBuffer(await input.clone().rotate().resize(240,300,{fit:'inside',withoutEnlargement:true}).webp().toBuffer());
    return {label:'自配图',image,thumb};
  };
  const attachment=multer({storage:multer.memoryStorage(),limits:{files:1,fileSize:24*1024*1024,fields:3}});
  app.post('/api/v2/gallery/attach',(req,res)=>{
    attachment.single('file')(req,res,async error=>{
      try{
        if(error)throw Error('请上传单张不超过 24 MB 的图片');
        const id=req.body.id;
        const current=load().rows.find(x=>x.id===id);
        if(!current||current.views.length&&!current.personal)throw Error('只支持为缺图词条补图');
        if(installing)throw Error('图库正在更新，请稍后重试');
        if(req.body.remove==='yes'){
          const map=readExtras();
          map.delete(id);
          writeExtras(map);
          return res.json({ok:true});
        }
        if(!req.file)throw Error('请选择图片');
        const view=await encodeAttachment(req.file.buffer);
        if(installing||load().rows.find(x=>x.id===id)!==current)throw Error('图库已变化，请重试');
        const map=readExtras();
        map.set(id,view);
        writeExtras(map);
        res.json({ok:true});
      }catch(e){res.status(400).json({error:e.message})}
    });
  });
  const batchAttachment=multer({storage:multer.memoryStorage(),limits:{files:50,fileSize:24*1024*1024,fields:6}});
  app.post('/api/v2/gallery/attach-batch',(req,res)=>{
    batchAttachment.array('files',50)(req,res,async error=>{
      try{
        if(error)throw Error('批量补图单次最多 50 张，每张不超过 24 MB');
        if(installing)throw Error('图库正在更新，请稍后重试');
        const files=Array.isArray(req.files)?req.files:[];
        if(!files.length)throw Error('请至少选择一张图片');
        const bucket=String(req.body?.bucket||'').trim();
        let explicitIds=[];
        if(req.body?.ids){
          try{
            const parsed=JSON.parse(String(req.body.ids));
            if(Array.isArray(parsed))explicitIds=parsed.map(v=>String(v||'').trim()).filter(Boolean);
          }catch{throw Error('目标词条列表格式无效')}
        }
        const rows=load().rows;
        const attachable=rows.filter(r=>(!r.views.length||r.personal)&&(!bucket||r.bucket===bucket));
        const byId=new Map(rows.map(r=>[r.id,r]));
        const normalizeStem=raw=>{
          let s=String(raw||'');
          try{
            if(/[\x80-\xff]/.test(s)&&!/[\u3400-\u9fff]/.test(s))s=Buffer.from(s,'latin1').toString('utf8');
          }catch{}
          return path.basename(s,path.extname(s)).trim().toLowerCase();
        };
        const usedIds=new Set();
        const findByStem=stem=>{
          if(!stem)return null;
          return attachable.find(r=>{
            if(usedIds.has(r.id))return false;
            const idLow=String(r.id||'').toLowerCase();
            const tail=idLow.includes(':')?idLow.slice(idLow.lastIndexOf(':')+1):idLow;
            const titleLow=String(r.title||'').trim().toLowerCase();
            const cnLow=String(r.cn||'').trim().toLowerCase();
            return stem===idLow||stem===tail||(titleLow&&stem===titleLow)||(cnLow&&stem===cnLow);
          })||null;
        };
        // First pass: match filenames by ID/title, collect unmatched for sequential pairing with explicitIds
        const assignments=new Array(files.length).fill(null);
        const unmatchedIdx=[];
        for(let i=0;i<files.length;i++){
          const stem=normalizeStem(files[i].originalname);
          const matched=findByStem(stem);
          if(matched){
            assignments[i]=matched;
            usedIds.add(matched.id);
          }else{
            unmatchedIdx.push(i);
          }
        }
        const fallbackTargets=explicitIds
          .map(id=>byId.get(id))
          .filter(r=>r&&(!r.views.length||r.personal)&&!usedIds.has(r.id));
        let fbCursor=0;
        for(const i of unmatchedIdx){
          while(fbCursor<fallbackTargets.length&&usedIds.has(fallbackTargets[fbCursor].id))fbCursor++;
          if(fbCursor<fallbackTargets.length){
            assignments[i]=fallbackTargets[fbCursor++];
            usedIds.add(assignments[i].id);
          }
        }
        const map=readExtras();
        const attached=[];
        const skipped=[];
        for(let i=0;i<files.length;i++){
          const file=files[i];
          const target=assignments[i];
          const displayName=(()=>{
            let s=String(file.originalname||`image_${i+1}`);
            try{if(/[\x80-\xff]/.test(s)&&!/[\u3400-\u9fff]/.test(s))s=Buffer.from(s,'latin1').toString('utf8')}catch{}
            return s;
          })();
          if(!target){
            skipped.push({file:displayName,reason:'未匹配到缺图词条（请以词条名称/ID命名，或在当前缺图页选择）'});
            continue;
          }
          try{
            const view=await encodeAttachment(file.buffer);
            map.set(target.id,view);
            attached.push({id:target.id,title:target.title,file:displayName});
          }catch(err){
            skipped.push({file:displayName,reason:err.message||'图片格式无效'});
          }
        }
        if(installing)throw Error('图库正在更新，请稍后重试');
        if(attached.length)writeExtras(map);
        res.json({ok:true,count:attached.length,attached,skipped});
      }catch(e){res.status(400).json({error:e.message})}
    });
  });
  app.get('/api/gallery/file/:name', (req, res) => {
    const name = req.params.name;
    if (!/^[0-9a-f]{64}\.(png|webp|jpg)$/.test(name)) return res.sendStatus(400);
    res.sendFile(filePath(name), { maxAge: '7d', immutable: true }, (err) => {
      if (err && !res.headersSent) res.sendStatus(404);
    });
  });
  app.post('/api/v2/gallery', (req, res) => {
    try {
      const { summary, rows } = load();
      const {
        bucket,
        group,
        category,
        filter,
        fav = [],
        recent = [],
        page = 1,
        search = '',
        sensitive = false,
      } = req.body;
      const keys = String(search).toLowerCase().trim().slice(0, 200).split(/\s+/);
      const ordering = new Map((filter === '最近' ? recent : fav).map((id, i) => [id, i]));
      let matches = rows.filter(
        (r) =>
          (!r.sensitive || sensitive) &&
          (!filter ||
            (filter === '最近' || filter === '收藏'
              ? ordering.has(r.id)
              : filter === '仅本地'
                ? r.views.length
                : r.flags.includes(filter))) &&
          keys.every((k) => r.query.includes(k)),
      );
      const counts = {};
      for (const r of matches) counts[r.bucket] = (counts[r.bucket] || 0) + 1;
      if (bucket) matches = matches.filter((r) => r.bucket === bucket);
      const groups = [...new Set(matches.map((r) => r.group))];
      if (group) matches = matches.filter((r) => r.group === group);
      const categories = [...new Set(matches.map((r) => r.category))];
      if (category) matches = matches.filter((r) => r.category === category);
      if (filter === '最近' || filter === '收藏') matches.sort((a, b) => ordering.get(a.id) - ordering.get(b.id));
      const start = Math.max(0, page - 1) * 36;
      const items = matches.slice(start, start + 36).map(({ query, ...item }) => item);
      res.json({ summary, counts, groups, categories, total: matches.length, items });
    } catch (e) {
      res.status(400).json({ error: '素材索引无法读取，请重新导入。' + e.message });
    }
  });
  app.post('/api/v2/gallery/use', (req, res) => {
    try {
      const { id, image, projectId } = req.body;
      if (projectId !== assets.currentProjectId()) throw Error('当前项目已切换，请刷新');
      const item = load().rows.find((x) => x.id === id);
      const v = item?.views.find((x) => x.image === image);
      if (!v || !/^[0-9a-f]{64}\.(png|webp|jpg)$/.test(image)) throw Error('本地原图不存在');
      const name = 'gallery_' + image,
        url = '/media/' + name;
      const output = path.join(assets.mediaDir, name);
      if (!fs.existsSync(output)) fs.copyFileSync(filePath(image), output, fs.constants.COPYFILE_EXCL);
      const existing = assets.db.assets.find((a) => a.url === url && a.projectId === projectId);
      const asset =
        existing ||
        assets.addAsset({
          type: 'image',
          url,
          source: 'gallery',
          folder: '参考图库/' + item.bucket,
          name: item.title + (v.label === '原图' ? '' : ' · ' + v.label),
          prompt: item.cn,
          projectId,
        });
      res.json({ asset });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  const upload = multer({
    dest: path.join(assets.dataDir, 'gallery-import'),
    limits: { fileSize: 2 * 1024 ** 3, files: 1 },
  });
  app.post('/api/v2/gallery/install', (req, res) => {
    if (installing) return res.status(409).json({ error: '已有图库正在导入' });
    installing = true;
    upload.single('file')(req, res, async (err) => {
      try {
        if (err || !req.file) throw Error(err?.message || '请选择图库 ZIP');
        const { stdout } = await promisify(execFile)(
          config.toolsPython || config.pythonExe,
          [path.join(config.projectRoot, 'server/src/gallery_import.py'), req.file.path, dir],
          { windowsHide: true, timeout: 600000 },
        );
        catalog = undefined;
        res.json(JSON.parse(stdout));
      } catch (e) {
        res
          .status(400)
          .json({
            error:
              '导入失败，请检查 Python 和图库 ZIP。' + (e.stderr?.trim().split('\n').pop() || e.code || e.message),
          });
      } finally {
        installing = false;
        if (req.file) fs.unlink(req.file.path, () => {});
      }
    });
  });
}
