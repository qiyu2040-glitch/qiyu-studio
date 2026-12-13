import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { callConfiguredLLM } from './scriptEngine.js';

// Compare in chunks so switching folders never loads an entire video into RAM.
function sameFileContents(source, destination) {
  if (fs.statSync(source).size !== fs.statSync(destination).size) return false;
  const sourceFd = fs.openSync(source, 'r');
  try {
    const destinationFd = fs.openSync(destination, 'r');
    try {
      const left = Buffer.alloc(1024 * 1024);
      const right = Buffer.alloc(left.length);
      while (true) {
        const count = fs.readSync(sourceFd, left);
        if (count !== fs.readSync(destinationFd, right)) return false;
        if (!count) return true;
        if (!left.subarray(0, count).equals(right.subarray(0, count))) return false;
      }
    } finally {
      fs.closeSync(destinationFd);
    }
  } finally {
    fs.closeSync(sourceFd);
  }
}

export function studioTools(app, store, bridge, queue) {
  const file = path.join(store.dataDir, 'locations.json');
  let settings = { library: '', downloads: '' };
  try {
    if (fs.existsSync(file)) settings = JSON.parse(fs.readFileSync(file));
  } catch {
    console.warn('目录设置读取失败，使用默认目录');
  }
  const original = store.mediaDir;
  function activate() {
    store.mediaDir = settings.library ? path.join(settings.library, 'Qiyu-Media') : original;
    fs.mkdirSync(store.mediaDir, { recursive: true });
    bridge.mediaDir = store.mediaDir;
  }
  try {
    activate();
  } catch {
    settings.library = '';
    activate();
    console.warn('自定义资产目录不可用，已临时使用默认目录');
  }
  app.use('/media', (req, res, next) => express.static(store.mediaDir, { index: false })(req, res, next));
  app.get('/api/locations', (_, res) => res.json({ ...settings, original }));
  app.post('/api/locations', (req, res) => {
    try {
      const { library, downloads } = req.body;
      for (const p of [library, downloads]) {
        if (typeof p !== 'string' || (p && !path.isAbsolute(p))) throw Error('请输入绝对路径');
        if (p) {
          fs.mkdirSync(p, { recursive: true });
          fs.accessSync(p, fs.constants.W_OK);
        }
      }
      const dest = library ? path.join(library, 'Qiyu-Media') : original;
      if (path.relative(store.mediaDir, dest)) {
        if (queue.running) throw Error('渲染完成后再切换资产目录');
        fs.mkdirSync(dest, { recursive: true });
        for (const item of fs.readdirSync(store.mediaDir, { withFileTypes: true })) {
          if (!item.isFile()) continue;
          const src = path.join(store.mediaDir, item.name),
            out = path.join(dest, item.name);
          if (fs.existsSync(out)) {
            if (!fs.statSync(out).isFile() || !sameFileContents(src, out))
              throw Error('目标存在同名文件：' + item.name);
            continue;
          }
          fs.copyFileSync(src, out, fs.constants.COPYFILE_EXCL);
        }
      }
      fs.writeFileSync(file + '.tmp', JSON.stringify({ library, downloads }));
      fs.renameSync(file + '.tmp', file);
      settings = { library, downloads };
      activate();
      res.json(settings);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  app.post('/api/local-download', (req, res) => {
    try {
      if (!settings.downloads) return res.json({ browser: true });
      const { url, name } = req.body;
      if (!/^\/(media|exports)\/[^/\\]+$/.test(url)) throw Error('无效文件');
      const src = store.resolveMediaPath(url);
      if (!src || !fs.statSync(src).isFile()) throw Error('源文件不存在');
      const ext = path.extname(src),
        base =
          path
            .parse(name || src)
            .name.replace(/[<>:"/\\|?*]/g, '_')
            .slice(0, 120) || 'Qiyu';
      let dest = path.join(settings.downloads, base + ext);
      for (let i = 1; fs.existsSync(dest); i++)
        dest = path.join(settings.downloads, base + ' (' + i + ')' + ext);
      fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
      res.json({ dest });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
  app.post('/api/custom-workflows/ai-model', async (req, res) => {
    try {
      const filename = path.basename(req.body.filename);
      if (!/\.safetensors$/i.test(filename)) throw Error('AI 自动查找目前仅支持 safetensors 权重');
      const config = store.getLlmConfig();
      if (!config?.enabled || !config.baseUrl || !config.model || !config.apiKey)
        throw Error('请先在「大模型与服务」启用 API');
      const result = await callConfiguredLLM(
        config,
        '根据模型文件名，推荐最多三个最可能收录该文件的 Hugging Face 仓库。只返回 JSON 字符串数组，格式 ["作者/仓库"]。',
        filename,
      );
      const repos = JSON.parse(result?.text?.match(/\[[^\]]*\]/)?.[0] || '[]');
      for (const repo of repos.slice(0, 3)) {
        if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.includes('..')) continue;
        const r = await fetch('https://huggingface.co/api/models/' + repo, {
          signal: AbortSignal.timeout(12000),
        }).catch(() => null);
        if (!r?.ok) continue;
        const info = await r.json();
        const match = info.siblings?.find((f) => f.rfilename.split('/').pop() === filename);
        if (match)
          return res.json({
            url:
              'https://huggingface.co/' +
              repo +
              '/resolve/' +
              (info.sha || 'main') +
              '/' +
              match.rfilename.split('/').map(encodeURIComponent).join('/'),
          });
      }
      throw Error('未找到经仓库清单验证的同名文件，请使用手动直链');
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
}
