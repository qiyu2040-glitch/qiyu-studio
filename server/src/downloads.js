import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { showInExplorer } from './explorer.js';

function systemDownloads() {
  // Resolve the Windows known folder even when redirected to another drive.
  if (process.platform === 'win32') {
    try {
      const folder = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (New-Object -ComObject Shell.Application).NameSpace("shell:Downloads").Self.Path'
      ], { windowsHide: true, timeout: 3500, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
      if (path.isAbsolute(folder) && fs.statSync(folder).isDirectory()) return folder;
    } catch {}
  }
  return path.join(os.homedir(), 'Downloads');
}

function safeBase(name) {
  const base = path.parse(name).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120).trim().replace(/[. ]+$/, '');
  return !base || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base) ? 'Qiyu' : base;
}

export function installDownloadRoutes(app, store, configuredDir, reveal = showInExplorer, defaultDir = systemDownloads()) {
  const historyFile = path.join(store.dataDir, 'download-history.json');
  const directory = () => configuredDir() || defaultDir;
  let entries = [];
  try {
    const data = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
    if (Array.isArray(data)) entries = data;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('下载记录读取失败');
  }
  function commit(next) {
    fs.writeFileSync(historyFile + '.tmp', JSON.stringify(next));
    fs.renameSync(historyFile + '.tmp', historyFile);
    entries = next;
  }
  function record(dest, url) {
    const stat = fs.statSync(dest);
    const entry = { id: randomUUID(), name: path.basename(dest), dest, time: Date.now(), size: stat.size, url };
    try { commit([entry, ...entries]); }
    catch { entries.unshift(entry); console.warn('下载记录仅保存在本次运行中'); }
    return entry;
  }
  async function save(name, source, url) {
    const dir = directory();
    if (!configuredDir()) await fs.promises.mkdir(dir, { recursive: true });
    const base = safeBase(name);
    const ext = path.extname(name);
    for (let i = 0; ; i++) {
      const dest = path.join(dir, base + (i ? ' (' + i + ')' : '') + ext);
      try {
        if (Buffer.isBuffer(source)) await fs.promises.writeFile(dest, source, { flag: 'wx' });
        else await fs.promises.copyFile(source, dest, fs.constants.COPYFILE_EXCL);
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        if (err.code === 'ENOSPC') throw Error('下载磁盘空间不足');
        throw Error('无法保存，请检查下载目录和写入权限');
      }
      return record(dest, url);
    }
  }

  app.locals.downloads = { save, record, directory };
  const route = fn => async (req, res) => {
    try { res.json(await fn(req.body || {})); }
    catch (err) { res.status(400).json({ error: err.message }); }
  };
  app.get('/api/downloads', (_, res) => res.json({ entries, directory: directory() }));
  app.post('/api/local-download', route(({url, name}) => {
    if (typeof url !== 'string' || !/^\/(media|exports)\/[^/\\]+$/.test(url)) throw Error('无效文件');
    const src = store.resolveMediaPath(url);
    if (!src || !fs.lstatSync(src, { throwIfNoEntry: false })?.isFile()) throw Error('源文件不存在');
    return save(name ? safeBase(name) + path.extname(src) : path.basename(src), src, url);
  }));
  app.post('/api/downloads/json', route(({name, content}) => {
    if (typeof content !== 'string' || !/\.json$/i.test(name)) throw Error('无效的 JSON 文件');
    JSON.parse(content);
    return save(name, Buffer.from(content));
  }));
  app.post('/api/downloads/remove', route(({ ids }) => {
    if (!Array.isArray(ids)) throw Error('请选择下载记录');
    const remove = new Set(ids);
    commit(entries.filter(e => !remove.has(e.id)));
    return { ok: true };
  }));
  // Reveal only recorded downloads, never a caller-supplied absolute path.
  app.post('/api/downloads/show', route(async ({id, folder, legacy}) => {
    if (folder === true) {
      const dir = directory();
      if (!configuredDir()) await fs.promises.mkdir(dir, { recursive: true });
      if (!fs.statSync(dir, {throwIfNoEntry:false})?.isDirectory()) throw Error('下载目录不存在，请检查目录设置');
      await reveal(dir, false);
      return {ok:true};
    }
    let dest = entries.find(e => e.id === id)?.dest;
    if (!dest && legacy) {
      const {name, url} = legacy;
      if (typeof name !== 'string' || !name || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /^\.+$/.test(name)
        || !/^\/(media|exports)\/[^/\\]+$/.test(url)) throw Error('无法定位旧下载，请重新下载');
      const dir = legacy.previousDest ? configuredDir() : defaultDir;
      const source = store.resolveMediaPath(url);
      const filename = path.extname(name) ? name : name + path.extname(source || '');
      const candidate = dir && path.join(dir, filename);
      const stat = candidate && fs.lstatSync(candidate, {throwIfNoEntry:false});
      const original = source && fs.lstatSync(source, {throwIfNoEntry:false});
      if (!stat?.isFile() || (original && original.size !== stat.size) ||
          (legacy.previousDest && legacy.previousDest !== candidate) ||
          (!legacy.previousDest && (!original || !Number.isFinite(legacy.time) || Math.abs(stat.mtimeMs - legacy.time) > 120000)))
        throw Error('旧记录没有准确路径，请用 Ctrl + J 查找或重新下载');
      dest = candidate;
    }
    if (!dest || !fs.lstatSync(dest, {throwIfNoEntry:false})?.isFile()) throw Error('文件已移动或删除');
    await reveal(dest, true);
    return {ok:true};
  }));
}
