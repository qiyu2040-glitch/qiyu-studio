import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { readJson, saveJson } from './localProfiles.js';
import { hashFile } from './workflowDepsService.js';
const io = fs.promises;
const exists = (p) => fs.existsSync(p);
function head(dir) {
  try {
    const git = path.join(dir, '.git');
    let value = fs.readFileSync(path.join(git, 'HEAD'), 'utf8').trim();
    if (/^ref: refs\/[\w./-]+$/.test(value) && !value.includes('..')) {
      const ref = value.slice(5);
      value = exists(path.join(git, ref))
        ? fs.readFileSync(path.join(git, ref), 'utf8').trim()
        : fs
            .readFileSync(path.join(git, 'packed-refs'), 'utf8')
            .split(/\r?\n/)
            .find((line) => line.endsWith(' ' + ref))
            ?.split(' ')[0];
    }
    if (/^[\da-f]{40,64}$/i.test(value)) return value;
  } catch {}
  return '';
}
export function pythonRoot(cfg) {
  if (!cfg.comfyDir || !path.isAbsolute(cfg.pythonExe)) return '';
  const base = path.dirname(cfg.pythonExe);
  const root = /^(scripts|bin)$/i.test(path.basename(base)) ? path.dirname(base) : base;
  if (!/^(?:\.?venv|python_embedd?ed|python_embeded)$/i.test(path.basename(root))) return '';
  if (![cfg.comfyDir, path.dirname(cfg.comfyDir)].map((x) => path.resolve(x)).includes(path.dirname(root)))
    return '';
  return root;
}
export async function environment(cfg) {
  const root = pythonRoot(cfg),
    packages = {},
    plugins = {},
    core = cfg.comfyDir ? head(cfg.comfyDir) : '';
  const libs = root ? [path.join(root, 'Lib', 'site-packages')] : [];
  if (root && process.platform !== 'win32')
    for (const v of await io.readdir(path.join(root, 'lib')).catch(() => [])) {
      if (/^python\d/.test(v)) libs.push(path.join(root, 'lib', v, 'site-packages'));
    }
  let packagesChecked = false;
  for (const lib of libs) {
    if (exists(lib)) packagesChecked = true;
    for (const f of await io.readdir(lib).catch(() => [])) {
      const m = /^([\w.]+)-([\w.+!-]+)\.dist-info$/i.exec(f);
      if (m) packages[m[1].replace(/_/g, '-').toLowerCase()] = m[2];
    }
  }
  if (cfg.comfyDir) {
    const dir = path.join(cfg.comfyDir, 'custom_nodes');
    for (const e of await io.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory() && !e.name.startsWith('.') && !e.name.endsWith('.disabled') && e.name !== '__pycache__')
        plugins[e.name] = head(path.join(dir, e.name)) || '本地目录';
    }
  }
  let python = '';
  if (root) {
    const text = await io.readFile(path.join(root, 'pyvenv.cfg'), 'utf8').catch(() => '');
    python = text.match(/^version(?:_info)?\s*=\s*([\d.]+)/m)?.[1] || '';
    if (!python)
      python =
        (await io.readdir(root).catch(() => []))
          .join(' ')
          .match(/python3(\d\d)\.dll/i)?.[1]
          ?.replace(/^/, '3.') || '';
  }
  return { core, plugins, packages, python, packagesChecked };
}
function dirSizeSync(folder) {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) total += dirSizeSync(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {}
  return total;
}
export function diffEnv(old, now) {
  const result = [];
  for (const field of ['core', 'python', 'plugins', 'packages']) {
    const group = (x) => (typeof x[field] === 'string' ? { [field]: x[field] } : x[field] || {});
    const a = group(old),
      b = group(now);
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[name] !== b[name]) result.push({ field, name, from: a[name] || '无', to: b[name] || '无' });
    }
  }
  return result;
}
function targets(cfg) {
  const result = { plugins: path.join(cfg.comfyDir, 'custom_nodes') },
    py = pythonRoot(cfg);
  if (py) result.python = py;
  return result;
}
async function fingerprint(root) {
  const hash = createHash('sha256');
  async function visit(folder) {
    for (const file of (await io.readdir(folder)).sort()) {
      const full = path.join(folder, file),
        stat = await io.lstat(full);
      if (stat.isSymbolicLink()) throw Error('目录含外部链接，请使用版本对比或原启动器备份');
      hash.update(JSON.stringify(path.relative(root, full)));
      if (stat.isDirectory()) await visit(full);
      else if (stat.isFile()) hash.update(await hashFile(full));
      else throw Error('存在无法备份的特殊文件');
    }
  }
  await visit(root);
  return hash.digest('hex');
}
async function copyChecked(src, dest, expected) {
  if (exists(dest) || (await io.lstat(src)).isSymbolicLink()) throw Error('备份目录不合法');
  const before = await fingerprint(src);
  if (expected && before !== expected) throw Error('备份内容已变化，取消恢复');
  await io.cp(src, dest, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
    verbatimSymlinks: true,
  });
  if ((await fingerprint(dest)) !== before) throw Error('复制校验不通过，未切换环境');
  return before;
}
// A core restore selects a private copy. Neither git checkout nor writes into
// the original engine tree are needed. User folders and weights remain outside.
async function copyCore(source, dest) {
  const omit =
    /^(?:\.git|\.hg|\.svn|\.github|\.venv|venv|env|python_embed+ed|custom_nodes|user|models|input|output|temp|logs?|cache|\.cache|\.env.*|extra_model_paths\.ya?ml|.*\.(?:sqlite3?|db|log|safetensors|pt|pth|gguf|ckpt))$/i;
  if (path.resolve(dest).startsWith(path.resolve(source) + path.sep)) throw Error('备份目录不能位于核心目录内');
  await io.cp(source, dest, {
    recursive: true,
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
    filter: async (src) => {
      if (src === source) return true;
      const name = path.basename(src);
      if (
        (path.dirname(src) === path.resolve(source) && omit.test(name)) ||
        name === '__pycache__' ||
        name === 'node_modules' ||
        name === '.git' ||
        name.startsWith('.qiyu-')
      )
        return false;
      if ((await io.lstat(src)).isSymbolicLink()) throw Error('核心目录包含外部链接，已停止备份');
      return true;
    },
  });
  if (!exists(path.join(dest, 'main.py')) || !exists(path.join(dest, 'comfy')))
    throw Error('未找到完整 ComfyUI 核心');
  return fingerprint(dest);
}
function scope(data, cfg) {
  return path.join(
    data,
    'studio-snapshots',
    createHash('sha256')
      .update(JSON.stringify([cfg.comfyDir, cfg.pythonExe]))
      .digest('hex')
      .slice(0, 20),
  );
}
export function activeRuntime(data, cfg) {
  if (!cfg.comfyDir || !data) return null;
  const base = scope(data, cfg);
  const selection = readJson(path.join(base, 'selected-core.json'), null);
  if (!selection?.runtime) return null;
  if (!/^[a-f0-9-]{36}$/.test(selection.runtime)) throw Error('核心副本配置异常，请切回原环境');
  const root = path.join(base, 'runtimes', selection.runtime);
  const dir = path.join(root, 'ComfyUI');
  const pyRoot = pythonRoot(cfg);
  const py = pyRoot ? path.join(root, path.basename(pyRoot), path.relative(pyRoot, cfg.pythonExe)) : null;
  return {
    id: selection.id,
    core: selection.core,
    dir,
    py,
    valid: !!py && exists(py) && exists(path.join(dir, 'main.py')),
  };
}
// Only Studio's generated runtime IDs belong in space accounting and cleanup.
const runtimeId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function snapshots(dataDir, cfg) {
  const key = createHash('sha256')
    .update(JSON.stringify([cfg.comfyDir, cfg.pythonExe]))
    .digest('hex')
    .slice(0, 20);
  const base = path.join(dataDir, 'studio-snapshots', key);
  const read = (id) => {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('记录无效');
    const row = readJson(path.join(base, id, 'versions.json'), null);
    if (!row) throw Error('未找到快照');
    return row;
  };
  return {
    list() {
      if (!exists(base)) return [];
      return fs
        .readdirSync(base)
        .filter((id) => exists(path.join(base, id, 'versions.json')))
        .map((id) => {
          const row = read(id);
          const { created, label, hashes, coreHash, env } = row;
          const sizeBytes =
            typeof row.sizeBytes === 'number'
              ? row.sizeBytes
              : hashes || coreHash
                ? dirSizeSync(path.join(base, id))
                : Buffer.byteLength(JSON.stringify(row));
          return {
            id,
            created,
            label,
            full: !!hashes,
            withCore: !!coreHash,
            core: env?.core || '',
            pluginCount: Object.keys(env?.plugins || {}).length,
            packageCount: Object.keys(env?.packages || {}).length,
            sizeBytes,
          };
        })
        .sort((a, b) => b.created - a.created);
    },
    runtimeStats() {
      const runtimesDir = path.join(base, 'runtimes');
      if (!exists(runtimesDir)) return { count: 0, inactiveCount: 0, totalBytes: 0, inactiveBytes: 0 };
      const sel = readJson(path.join(base, 'selected-core.json'), null);
      const activeId = sel?.runtime || '';
      let count = 0,
        inactiveCount = 0,
        totalBytes = 0,
        inactiveBytes = 0;
      for (const entry of fs.readdirSync(runtimesDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !runtimeId.test(entry.name)) continue;
        const sz = dirSizeSync(path.join(runtimesDir, entry.name));
        count += 1;
        totalBytes += sz;
        if (entry.name !== activeId) {
          inactiveCount += 1;
          inactiveBytes += sz;
        }
      }
      return {
        count,
        inactiveCount,
        totalCopies: count,
        inactiveCopies: inactiveCount,
        totalBytes,
        inactiveBytes,
      };
    },
    async cleanInactiveRuntimes() {
      const runtimesDir = path.join(base, 'runtimes');
      if (!exists(runtimesDir)) return { removedCount: 0, removed: 0, freedBytes: 0 };
      const sel = readJson(path.join(base, 'selected-core.json'), {});
      const activeId = sel?.runtime || '';
      if (!sel || typeof sel !== 'object' || Array.isArray(sel) ||
          (Object.keys(sel).length && (typeof activeId !== 'string' || !runtimeId.test(activeId))))
        throw Error('运行副本配置异常，已取消清理');
      let removedCount = 0,
        freedBytes = 0;
      for (const entry of fs.readdirSync(runtimesDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !runtimeId.test(entry.name) || entry.name === activeId) continue;
        const full = path.join(runtimesDir, entry.name);
        freedBytes += dirSizeSync(full);
        await io.rm(full, { recursive: true, force: true });
        removedCount += 1;
      }
      return { removedCount, removed: removedCount, freedBytes };
    },
    async take(label, backup = false, withCore = false) {
      if (!cfg.comfyDir || !exists(cfg.comfyDir)) throw Error('请先配置本地整合包');
      const id = randomUUID(),
        dir = path.join(base, id),
        row = { id, created: Date.now(), label, env: await environment(cfg) };
      await io.mkdir(base, { recursive: true });
      await io.mkdir(dir);
      try {
        if (withCore) {
          if (!backup || !pythonRoot(cfg) || !exists(cfg.pythonExe))
            throw Error('完整核心备份需要可识别的独立 Python');
          row.coreHash = await copyCore(path.resolve(cfg.comfyDir), path.join(dir, 'core'));
        }
        if (backup) {
          row.hashes = {};
          for (const [name, source] of Object.entries(targets(cfg))) {
            if (!exists(source) || dir.startsWith(source + path.sep)) throw Error('无法安全备份该目录');
            row.hashes[name] = await copyChecked(source, path.join(dir, name));
          }
        }
        row.sizeBytes = backup || withCore ? dirSizeSync(dir) : Buffer.byteLength(JSON.stringify(row));
        saveJson(path.join(dir, 'versions.json'), row);
        return row;
      } catch (e) {
        await io.rm(dir, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    },
    async activate(id, check) {
      const file = path.join(base, 'selected-core.json');
      if (id === 'original') {
        await check();
        saveJson(file, {});
        return;
      }
      const row = read(id),
        py = pythonRoot(cfg);
      if (!py || !row.coreHash || !row.hashes?.plugins || !row.hashes.python)
        throw Error('需要含核心、独立 Python 和插件的完整快照');
      const runtime = randomUUID(),
        root = path.join(base, 'runtimes', runtime),
        from = path.join(base, id);
      const dir = path.join(root, 'ComfyUI');
      await io.mkdir(path.dirname(root), { recursive: true });
      await io.mkdir(root);
      try {
        await copyChecked(path.join(from, 'core'), dir, row.coreHash);
        await copyChecked(path.join(from, 'plugins'), path.join(dir, 'custom_nodes'), row.hashes.plugins);
        await copyChecked(path.join(from, 'python'), path.join(root, path.basename(py)), row.hashes.python);
        if (
          !exists(path.join(root, path.basename(py), path.relative(py, cfg.pythonExe))) ||
          !exists(path.join(dir, 'main.py'))
        )
          throw Error('核心或 Python 启动文件缺失，未切换环境');
        await check();
        saveJson(file, { id, runtime, core: row.env?.core || '' });
      } catch (e) {
        await io.rm(root, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    },
    async diff(id) {
      const row = read(id);
      const changes = diffEnv(row.env, await environment(cfg));
      const modifiedDirs = [];
      if (row.hashes) {
        const actual = targets(cfg);
        for (const [name, live] of Object.entries(actual)) {
          if (!row.hashes[name]) continue;
          if (!exists(live)) {
            modifiedDirs.push(name === 'plugins' ? 'custom_nodes 插件目录缺失' : '独立 Python 目录缺失');
          } else {
            const curHash = await fingerprint(live).catch(() => 'changed');
            if (curHash !== row.hashes[name]) {
              modifiedDirs.push(
                name === 'plugins' ? 'custom_nodes 插件目录内文件内容已改动' : '独立 Python 目录内文件内容已改动',
              );
            }
          }
        }
      }
      changes.versionOnly = !row.hashes;
      changes.filesModified = modifiedDirs.length > 0;
      changes.modifiedDirs = modifiedDirs;
      return changes;
    },
    async restore(id, check) {
      const row = read(id),
        items = [],
        suffix = randomUUID();
      if (!row.hashes) throw Error('版本记录只用于比较');
      const actual = targets(cfg);
      if (Object.keys(row.hashes).length !== Object.keys(actual).length) throw Error('实例结构已变化');
      for (const [name, live] of Object.entries(actual)) {
        if (!row.hashes[name] || fs.lstatSync(live).isSymbolicLink()) throw Error('备份与当前环境不匹配');
        const old = path.join(path.dirname(live), '.qiyu-previous-' + suffix + '-' + name);
        const stage = old + '-stage';
        await copyChecked(path.join(base, id, name), stage, row.hashes[name]);
        items.push({ live, stage, old });
      }
      await check();
      const moved = [];
      try {
        for (const item of items) {
          await io.rename(item.live, item.old);
          moved.push(item);
          await io.rename(item.stage, item.live);
        }
      } catch {
        for (const item of moved.reverse()) {
          if (exists(item.live)) await io.rename(item.live, item.stage);
          await io.rename(item.old, item.live);
        }
        throw Error('环境被占用，已取消恢复');
      }
      return items.map((i) => i.old);
    },
  };
}
