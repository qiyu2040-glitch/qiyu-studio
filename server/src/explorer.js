import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { STUDIO_CONFIG } from './config.js';

const helper = fileURLToPath(new URL('../scripts/reveal_windows.py', import.meta.url));
const execute = promisify(execFile);

export async function showInExplorer(target, select) {
  if (process.platform !== 'win32') throw Error('当前系统不支持资源管理器定位');
  const file = path.resolve(target);
  const stat = await fs.promises.stat(file).catch(() => null);
  if (select ? !stat?.isFile() : !stat?.isDirectory())
    throw Error(select ? '文件已移动或删除' : '目录不存在，请检查目录设置');

  // Hide the Python console only. The Shell opens the actual window visibly.
  if (fs.existsSync(helper) && fs.existsSync(STUDIO_CONFIG.pythonExe)) {
    try {
      await execute(STUDIO_CONFIG.pythonExe, ['-I', '-S', helper, select ? 'select' : 'folder', file],
        {windowsHide:true, timeout:10000});
      return;
    } catch (err) {
      if (err.killed) throw Error('资源管理器响应超时，请稍后重试');
    }
  }

  // A standalone installation can run without ComfyUI/Python.
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  await new Promise((resolve, reject) => {
    const child = spawn(exe, select ? ['/select,', file] : [file], {windowsHide:false, stdio:'ignore'});
    const fail = () => reject(Error('无法打开资源管理器，请检查 Windows 资源管理器是否正常运行'));
    child.once('error', fail);
    // Explorer can hand off to the desktop shell and return 1 on success.
    child.once('exit', code => code === 0 || code === 1 ? resolve() : fail());
    const timer = setTimeout(() => { child.unref(); resolve(); }, 2000);
    child.once('close', () => clearTimeout(timer));
  });
}
