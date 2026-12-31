import { saveLink } from '../services/downloads';
import { previewUrl } from './PreviewTile';
import { useState } from 'react';
import type { AssetItem } from '../types/canvas';
import { useStudioStore as useS } from '../store/studioStore';
import { v2 } from './StudioV2';

function useTask() {
  const [busy, set] = useState(false),
    [msg, say] = useState('');
  async function run(fn: () => Promise<string>) {
    if (busy) return;
    set(true);
    say('处理中…');
    try {
      say(await fn());
    } catch (e) {
      say((e as Error).message);
    } finally {
      set(false);
    }
  }
  return {
    busy,
    run,
    status: (
      <p role="status" className="whitespace-pre-line break-all">
        {msg}
      </p>
    ),
  };
}
export function AssetTools({
  assets,
  folder,
  openFolder,
  selected,
  mark,
}: {
  assets: AssetItem[];
  folder: string;
  openFolder: (v: string) => void;
  selected: string[];
  mark: (v: string[]) => void;
}) {
  const s = useS(),
    { busy, run, status } = useTask();
  const [undo, setUndo] = useState('');
  const [prefix, rename] = useState(''),
    [dest, move] = useState(''),
    [pairs, show] = useState<[string, string, number][]>([]);
  const dirs = [
    ...new Set(
      s.assets.flatMap((x) =>
        (x.folder || '')
          .split('/')
          .map((_, i, arr) => arr.slice(0, i + 1).join('/'))
          .filter(Boolean),
      ),
    ),
  ].sort();
  const selectedSet = new Set(selected);
  const ids = assets.filter((x) => selectedSet.has(x.id)).map((x) => x.id);
  const visible = new Map(assets.map(x => [x.id,x]));
  const currentPairs = pairs.filter(([a,b]) => visible.has(a) && visible.has(b));
  const images = assets.filter((x) => x.type === 'image' && (!ids.length || selectedSet.has(x.id)));
  const update = (body: object) =>
    run(async () => {
      const r = await v2('assets', { projectId: s.projectId, ids, ...body });
      setUndo(r.undo || '');
      if ('folder' in body && folder) openFolder('');
      await s.refreshAssets();
      mark([]);
      show([]);
      return ('undo' in body ? '已撤销 ' : '已更新 ') + r.count + ' 项';
    });
  return (
    <article>
      <select
        aria-label="筛选文件夹"
        value={folder}
        onChange={(e) => {
          openFolder(e.target.value);
          mark([]);
          show([]);
        }}
      >
        <option value="">全部文件夹</option>
        {dirs.map((d) => (
          <option key={d}>{d}</option>
        ))}
      </select>
      <button onClick={() => mark(assets.map((x) => x.id))}>选中当前 {assets.length} 项</button>
      <button onClick={() => mark([])}>清空选择</button>
      <button
        disabled={busy || images.length < 2}
        onClick={() =>
          run(async () => {
            const r = await v2('assets', { projectId: s.projectId, ids: images.map((x) => x.id), compare: true });
            show(r.pairs);
            return (
              '找到 ' +
              r.pairs.length +
              ' 对候选，跳过 ' +
              r.skipped +
              ' 张。差异值越小越接近，请人工核对。' +
              (r.truncated ? '仅展示前 300 对' : '')
            );
          })
        }
      >
        查相似图 · {images.length}
      </button>
      {!!ids.length && (
        <>
          <p>本次操作仅影响当前筛选中选中的 {ids.length} 项。改名和移动保留磁盘原件。</p>
          <input value={dest} onChange={(e) => move(e.target.value)} placeholder="文件夹，如 第一章/夜景" />
          <button disabled={busy} onClick={() => update({ folder: dest })}>
            {dest ? '移动到文件夹' : '移回根目录'}
          </button>
          <input maxLength={80} value={prefix} onChange={(e) => rename(e.target.value)} placeholder="批量名称前缀" />
          {prefix.trim() && <p>预览　{prefix.trim()}_001{ids.length>1 && ' … '+prefix.trim()+'_'+String(ids.length).padStart(3,'0')}</p>}
          <button
            disabled={busy || !prefix.trim()}
            onClick={() =>
              confirm('按当前顺序重命名 ' + ids.length + ' 项，从 ' + prefix.trim() + '_001 开始？') && update({ prefix })
            }
          >
            批量改名
          </button>
          <button
            disabled={busy}
            onClick={() => confirm('将选中资产归入当前项目？其他项目仍可引用源文件。') && update({ assign: true })}
          >
            归入本项目
          </button>
        </>
      )}
      {undo && <button disabled={busy} onClick={() => update({ undo })}>撤销上次批量操作</button>}
      {status}
      {!!currentPairs.length && (
        <div className="max-h-56 overflow-auto">
          {currentPairs.map(([a, b, n]) => (
            <div className="flex items-center gap-2" key={a + b}>
              {[a, b].map((id) => (
                <img
                  key={id}
                  loading="lazy"
                  className="w-20 h-16 object-contain"
                  src={previewUrl(visible.get(id)?.url || '')}
                />
              ))}
              差异 {n}
              <button onClick={() => mark([a, b])}>选中这对</button>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

export function Portable() {
  const [withEnvironment,setWithEnvironment]=useState(false);
  const s = useS(),
    { busy, run, status } = useTask();
  return (
    <details>
      <summary>单项目迁移 · ZIP</summary>
      <label><input type="checkbox" checked={withEnvironment} onChange={e=>setWithEnvironment(e.target.checked)}/> 附带自定义工作流运行清单（不打包插件和模型文件）</label>
      <p>
        导出全部画布、本项目资产（旧资产按唯一项目名匹配）、直接引用的本地媒体、生成配方及关联自定义工作流。模型和插件需在目标电脑安装。导入会创建独立副本。上限
        2 GB。
      </p>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            if (!(await s.saveToServer(true))) throw Error('项目未保存，请先检查保存状态');
            const tags = Object.fromEntries(
              s.assets
                .filter((a) => a.projectId === s.projectId || (!a.projectId && a.projectName === s.projectName))
                .map((a) => [a.id, [localStorage.getItem('tag:' + a.id), localStorage.getItem('fav:' + a.id)]]),
            );
            const r = await v2('pack', { withEnvironment,
              id: s.projectId,
              brief: localStorage.getItem('brief:' + s.projectId),
              tags,
            });
            await saveLink('/api/v2/download/' + r.key, 'Qiyu-project.zip');
            return (
              '已打包 ' +
              r.count +
              ' 个文件' +
              (r.missing.length ? '，以下引用缺失，未打包 ' + r.missing.join('、') : '')
            );
          })
        }
      >
        保存并导出本项目
      </button>
      <label>
        导入副本{' '}
        <input
          type="file"
          accept=".zip"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file && confirm('导入可信项目包 ' + file.name + ' 及其工作流？'))
              run(async () => {
                const body = new FormData();
                body.append('file', file);
                const r = await v2('unpack', body);
                if (r.brief) localStorage.setItem('brief:' + r.id, r.brief);
                for (const [id, [tag, fav]] of Object.entries(r.tags as Record<string, string[]>)) {
                  if (tag) localStorage.setItem('tag:' + id, tag);
                  if (fav) localStorage.setItem('fav:' + id, fav);
                }
                await s.refreshAssets();
                await s.refreshCustomWorkflows();
                return (
                  '已导入 ' +
                  r.name +
                  ' 和 ' +
                  r.count +
                  ' 项资产，可从左上角「全部项目」打开。缺失引用 ' +
                  r.missing.length +
                  ' 项。'
                );
              });
          }}
        />
      </label>
      {status}
    </details>
  );
}

export function LocalTools() {
  const s = useS(),
    { busy, run, status } = useTask();
  const [files, list] = useState<string[]>([]),
    [remote, choose] = useState(''),
    [id, pick] = useState('');
  const [name, setName] = useState(''),
    [zip, setZip] = useState<File>(),
    [cleanupEnv, setCleanupEnv] = useState(false),
    [inspection, inspect] = useState<{ sha: string; name: string; file: File }>();
  const [preview,setPreview] = useState<{revision:string;message:string}>();
  function sync(action: string) {
    run(async () => {
      setPreview(undefined);
      const r = await v2('sync', { action, id, remote, revision: preview?.revision });
      if (action === 'preview') {
        setPreview(r);
        return '';
      }
      if (r.files) {
        list(r.files.map((f: { path: string }) => f.path));
        choose('');
        return '已读取 ' + r.files.length + ' 个工作流';
      }
      await s.refreshCustomWorkflows();
      return r.message;
    });
  }
  function plugin(action: string) {
    run(async () => {
      if (action === 'rollback') {
        const r = await v2('rollback', { name, action, cleanupEnv });
        const diff = r.pythonDiff;
        const extra: string[] = [];
        if (diff?.hasSnapshot) {
          if (diff.added?.length) extra.push('安装后新增 Python 包：' + diff.added.map((p: { name: string; version: string }) => `${p.name}==${p.version}`).slice(0, 12).join(', '));
          if (diff.changed?.length) extra.push('版本变动包：' + diff.changed.map((p: { name: string; before: string; after: string }) => `${p.name} ${p.before}→${p.after}`).slice(0, 10).join(', '));
          if (diff.uninstallCommand && !diff.uninstalled?.length) extra.push('清理命令：' + diff.uninstallCommand);
        }
        return [r.message, ...extra].filter(Boolean).join('\n');
      }
      const fd = new FormData();
      fd.append('file', zip!);
      fd.append('name', name);
      fd.append('action', action);
      if (action === 'install') fd.append('sha', inspection!.sha);
      const r = await v2('plugin', fd);
      if (r.sha) {
        inspect({ sha: r.sha, name, file: zip! });
        return [
          'Python ' + r.python + ' · ' + r.files + ' 个文件 · ' + (r.exists ? '将备份并替换已有插件' : '新插件'),
          ...r.notes,
          '静态依赖检查不会验证全部运行兼容性。',
        ].join('\n');
      }
      inspect(undefined);
      return r.message;
    });
  }
  return (
    <>
      <details>
        <summary>与原生 ComfyUI 同步</summary>
        <p>
          把自定义工作流另存到原生编辑器，编辑保存后刷新文件并拉取。同步保留画布工作流 ID
          和兼容的参数映射；从原生画布拉取的工作流会自动保留节点坐标、分组与注释布局，推送时原样写回。同步后未再编辑时，可在本次服务运行期间撤销一次。
        </p>
        <select aria-label="画布工作流" disabled={busy} value={id} onChange={(e) => {pick(e.target.value); setPreview(undefined)}}>
          <option value="">选择画布工作流</option>
          {s.customWorkflows.map((w) => (
            <option key={w.id} value={w.presetId}>
              {w.label}{w.hasUiLayout ? ' · 含原生布局' : ''}
            </option>
          ))}
        </select>
        <button disabled={!id || busy} onClick={() => sync('push')}>
          推送副本
        </button>
        <button disabled={busy} onClick={() => sync('list')}>
          刷新原生文件
        </button>
        <select aria-label="原生工作流" disabled={busy} value={remote} onChange={(e) => {choose(e.target.value); setPreview(undefined)}}>
          <option value="">选择原生文件</option>
          {files.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <button
          disabled={!id || busy || !remote}
          onClick={() => sync('preview')}
        >
          预览拉取差异
        </button>
        {preview && <div className="my-2 p-3 rounded-xl bg-white/5">
          <p className="max-h-48 overflow-auto whitespace-pre-line break-words">{preview.message}</p>
          <button disabled={busy} onClick={() => confirm('用 ' + remote + ' 更新选定的画布工作流？') && sync('pull')}>应用这次更新</button>
          <button disabled={busy} onClick={() => setPreview(undefined)}>取消</button>
        </div> }
        <button disabled={!id || busy} onClick={() => confirm('恢复同步前版本？') && sync('undo')}>
          撤销同步
        </button>
      </details>
      <details>
        <summary>缺失插件安装与回滚</summary>
        <p>
          从作者获取可信 ZIP，检查依赖后停止 ComfyUI 再安装。安装时会自动记录当前 Python 包快照，回滚时自动比对安装后新增/变动依赖，并支持安全卸载本插件新增的非核心包。
        </p>
        <input
          type="file"
          accept=".zip"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            setZip(f);
            inspect(undefined);
            setName(f?.name.replace(/(-main|-master)?\.zip$/i, '') || '');
          }}
        />
        <input
          value={name}
          disabled={busy}
          placeholder="插件目录名"
          onChange={(e) => {
            setName(e.target.value);
            inspect(undefined);
          }}
        />
        <button disabled={busy || !zip || !name} onClick={() => plugin('inspect')}>
          检查依赖与版本
        </button>
        <button
          disabled={busy || !inspection || inspection.file !== zip || inspection.name !== name}
          onClick={() =>
            confirm('信任插件并安装至 custom_nodes/' + name + '？原目录将备份。') && plugin('install')
          }
        >
          安装插件
        </button>
        <label className="block my-1 text-[11px] text-zinc-400">
          <input
            type="checkbox"
            checked={cleanupEnv}
            disabled={busy}
            onChange={(e) => setCleanupEnv(e.target.checked)}
          />{' '}
          回滚时同时安全卸载本插件新增的非核心 Python 包
        </label>
        <button
          disabled={busy || !name}
          onClick={() => confirm('回滚 ' + name + ' 插件目录到上一次安装之前？' + (cleanupEnv ? '（同时卸载本插件新增的非核心 Python 包）' : '')) && plugin('rollback')}
        >
          回滚此插件
        </button>
      </details>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            const r = await v2('duplicates', {});
            return [
              '核对目录 ' + (r.roots.join('、') || '未配置'),
              'SHA-256 相同的模型 ' + r.groups.length + ' 组',
              ...r.groups.map((g: string[]) => g.join(' = ')),
              ...r.errors.map((e: string) => '未读取 ' + e),
            ].join('\n');
          })
        }
      >
        跨目录查重模型
      </button>
      {status}
    </>
  );
}
