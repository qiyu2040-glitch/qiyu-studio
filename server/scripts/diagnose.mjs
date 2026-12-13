import { STUDIO_CONFIG as config } from '../src/config.js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
console.log('Node',process.version,process.platform,process.arch);
for (const [name, exe, flag] of [['文档 Python',config.toolsPython,'--version'],['FFmpeg',config.ffmpegPath,'-version'],['FFprobe',config.ffprobePath,'-version']]) {
  const alias = /WindowsApps/i.test(exe) || (exe === 'python' && /WindowsApps/i.test(spawnSync('where.exe',['python'],{encoding:'utf8',windowsHide:true}).stdout?.split('\n')[0] || ''));
  const ok = !alias && spawnSync(exe,[flag],{windowsHide:true,timeout:5000}).status === 0;
  console.log(ok ? '[通过]' : '[可选组件未就绪]',name);
}
console.log('表情包',fs.existsSync(path.join(config.projectRoot,'assets/Qiyu-Expr-Pack.zip'))?'已安装':'在设置 → 更新与修复中安装');
if (!['server/data','assets'].some(dir=>fs.existsSync(path.join(config.projectRoot,dir,'gallery/index.json')))) console.log('参考图库：在设置 → 更新与修复中安装');
for (const folder of ['server/data/gallery','assets/gallery']) {
  const index = path.join(config.projectRoot,folder,'index.json');
  if (!fs.existsSync(index)) continue;
  const {summary,entries} = JSON.parse(fs.readFileSync(index,'utf8'));
  const files = new Set(entries.flatMap(x=>x.views.flatMap(v=>[v.image,v.thumb])));
  const missing = [...files].filter(f=>!fs.existsSync(path.join(path.dirname(index),f.slice(0,2),f)));
  console.log(missing.length ? '[缺失 '+missing.length+' 个文件]' : '[通过]',folder,summary.records,'条',summary.pictures,'张图');
  break;
}
console.log('引擎目录',config.comfyDir && fs.existsSync(path.join(config.comfyDir,'main.py')) ? '已配置' : '未配置，可手动启动 ComfyUI');
