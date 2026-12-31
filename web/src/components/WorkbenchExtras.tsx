import React, { useState, useEffect } from 'react';
import {
  Gauge,
  Download,
  Search,
  ArrowLeft,
  RotateCcw,
  Boxes,
  FileJson,
  CheckCircle2,
  AlertTriangle,
  FolderPlus,
  Layers,
} from 'lucide-react';
import { hub, saveFile } from '../services/workflowHub';
import { api, jsonReq } from '../services/api';
import type { HubProps } from './WorkflowHub';
import { useStudioStore, requireSavedProject, reloadChangedProject } from '../store/studioStore';

type Controls = Pick<HubProps, 'run' | 'say' | 'busy'>;

const size = (value?: number) =>
  value
    ? value >= 1073741824
      ? (value / 1073741824).toFixed(2) + ' GB'
      : (value / 1048576).toFixed(1) + ' MB'
    : '大小未知';

const MODEL_DIRS = [
  'checkpoints',
  'diffusion_models',
  'unet',
  'loras',
  'controlnet',
  'vae',
  'clip',
  'text_encoders',
  'upscale_models',
  'clip_vision',
  'embeddings',
  'audio_encoders',
];

export function Networks({ busy, run, say }: Controls) {
  const [info, show] = useState<any>();
  const [picked, set] = useState<Record<string, number>>({});
  const [times, save] = useState<any[]>([]);
  const [testedAt, setTestedAt] = useState('');
  const [failed, error] = useState('');
  const kinds: Record<string, string> = {
    git: 'GitHub · 插件仓库',
    pip: 'PyPI · Python 依赖包',
    hf: 'Hugging Face · 模型权重',
  };

  useEffect(() => {
    let live = true;
    hub('sources')
      .then((r) => {
        if (live) {
          show(r);
          set(r.selected);
        }
      })
      .catch((e) => error(e.message));
    return () => {
      live = false;
    };
  }, []);

  const apply = (next: Record<string, number>) =>
    run('保存下载来源', async () => {
      const r = await hub('sources', { selected: next });
      show(r);
      set(r.selected);
      const customCount = Object.values(r.selected).filter((v: any) => v >= 0).length;
      say(
        customCount > 0
          ? '下载来源已更新（仅作用于弃淤画布发起的公开插件与模型下载，不修改系统 Git 或全局代理）。'
          : '已恢复继承本机原始下载设置。',
      );
    });

  const fastest = () => {
    const next = { ...info.selected };
    for (const key of Object.keys(kinds)) {
      const top = times
        .filter((t) => t.kind === key && t.ms)
        .sort((a, b) => a.ms - b.ms)[0];
      if (top) next[key] = top.index;
    }
    return next;
  };

  return (
    <article id="qh-sec-mirrors">
      <div className="qh-row">
        <h3>
          <Gauge size={16} />
          镜像测速与下载来源
        </h3>
        {testedAt && <small>最近测速 {testedAt}</small>}
        <button
          disabled={!!busy || !info}
          onClick={() =>
            run('测试公开镜像线路', async () => {
              const r = await hub('measure');
              save(r.results || []);
              if (r.testedAt) {
                setTestedAt(new Date(r.testedAt).toLocaleTimeString());
              } else {
                setTestedAt(new Date().toLocaleTimeString());
              }
              const okCount = (r.results || []).filter((x: any) => x.ms).length;
              say(`已完成 ${(r.results || []).length} 条公开线路测速，其中 ${okCount} 条可用（测速不会自动改源）。`);
            })
          }
        >
          一键测速
        </button>
      </div>
      <p>
        测试本机到公开镜像的首包响应延迟，仅影响画布内的插件安装、pip 依赖和公开模型下载。第三方镜像仅可见公开包名与请求地址。
      </p>
      {failed && <p className="warn">{failed}</p>}
      {info &&
        Object.entries(kinds).map(([key, label]) => {
          const currentVal = picked[key] ?? -1;
          return (
            <label key={key} className="qh-stack">
              <div className="qh-row" style={{ margin: 0 }}>
                <span>{label}</span>
                <small className={currentVal >= 0 ? 'ok' : ''}>
                  {currentVal >= 0 ? `当前指定：${info.sources[key]?.[currentVal]?.[0] || '自定义'}` : '当前：沿用本机默认'}
                </small>
              </div>
              <select value={currentVal} onChange={(e) => set({ ...picked, [key]: +e.target.value })}>
                <option value={-1}>沿用本机原设置（不指定镜像）</option>
                {info.sources[key].map(([name, base]: string[], i: number) => {
                  const t = times.find((x) => x.kind === key && x.index === i);
                  const suffix = t ? (t.ms ? ` · ${t.ms} ms` : ` · ${t.error || '未连通'}`) : '';
                  return (
                    <option key={name} value={i} title={base}>
                      {name}
                      {suffix}
                    </option>
                  );
                })}
              </select>
            </label>
          );
        })}
      {info && <p className="qh-source-summary">当前生效　{Object.keys(kinds).map(key =>
        info.sources[key]?.[info.selected[key]]?.[0] || '本机默认').join(' / ')}
        {Object.keys(kinds).some(k => picked[k] !== info.selected[k]) && <span className="qh-pill warn">选择尚未应用</span>}
      </p>}
      {!!times.length && (
        <div className="qx-times">
          {times.map((r) => (
            <span key={r.kind + r.index} title={r.error || ''}>
              {r.name}{' '}
              <b className={r.ms ? 'ok' : 'warn'}>{r.ms ? `${r.ms} ms` : r.error || '未连通'}</b>
            </span>
          ))}
        </div>
      )}
      <div className="qh-row">
        <button disabled={!info || !!busy} className="primary" onClick={() => apply(picked)}>
          应用所选来源
        </button>
        <button disabled={!!busy || !times.some((v) => v.ms)} onClick={() => apply(fastest())}>
          一键切至最快可用
        </button>
        <button disabled={!!busy} onClick={() => apply({ git: -1, pip: -1, hf: -1 })}>
          恢复本机默认
        </button>
      </div>
    </article>
  );
}

const REASON_LABELS: Record<string, [string, 'warn' | 'bad' | 'blue']> = {
  no_torch: ['未安装 PyTorch', 'warn'],
  no_cuda: ['当前为 CPU 版 PyTorch', 'warn'],
  gpu_arch: ['显卡架构暂不适用', 'warn'],
  network_error: ['发行源连接失败', 'bad'],
  abi_unmatched: ['暂无匹配预编译包', 'blue'],
};

export function Wheels({ env, busy, run, say, refresh }: Controls & Pick<HubProps, 'env' | 'refresh'>) {
  const [plan, show] = useState<any>();
  const [confirmId, setConfirmId] = useState<string>('');
  const locked = !!busy || !env.local || !!env.coreCopy;
  const enabled = env.overlays || [];

  const disable = (name: string) =>
    run('停用加速组件', async () => {
      await hub('wheels', { action: 'disable', name });
      await refresh();
      say('已停用该加速挂载层；下次由画布启动引擎时生效，原始 Python 虚拟环境未受任何修改。');
    });

  return (
    <article id="qh-sec-wheels">
      <div className="qh-row">
        <h3>
          <Boxes size={16} />
          预编译加速组件
        </h3>
        <button
          disabled={locked}
          onClick={() =>
            run('读取本机 Python / CUDA ABI 并匹配预编译轮子', async () => {
              show(undefined);
              setConfirmId('');
              show(await hub('wheels', { action: 'scan' }));
            })
          }
        >
          匹配预编译包
        </button>
      </div>
      <p>
        按本机 Python、PyTorch 和 CUDA 版本匹配。{env.acceleratorLabels?.length ? '支持 ' + env.acceleratorLabels.join('、') + '。' : ''}
        扫描不会安装。确认后仅挂载到画布启动的环境，停用后下次启动生效。
      </p>
      {env.coreCopy && <p className="warn">当前处于核心回滚副本模式，不挂载额外加速组件。如需操作请先切回原环境。</p>}
      {!env.local && <p className="warn">当前为仅连接外部端口模式，无法扫描本机虚拟环境；请先绑定整合包目录。</p>}
      {enabled.map((x: any) => (
        <div className="qh-line" key={x.name}>
          <span>
            <b className="ok">{x.name}</b> <small className="ok">· 已在独立挂载层启用（{x.filename}）</small>
          </span>
          <button disabled={locked} onClick={() => disable(x.name)}>
            停用
          </button>
        </div>
      ))}
      {enabled.length > 1 && (
        <div className="qh-row">
          <button disabled={locked} onClick={() => disable('all')}>
            全部停用
          </button>
        </div>
      )}
      {plan && (
        <>
          <div className="qx-times">
            <span>
              Python <b>{plan.environment.cp ? `CPython ${plan.environment.cp.replace(/^(\d)/, '$1.')}` : '未知'}</b>
            </span>
            <span>
              PyTorch <b>{plan.environment.torch || '未检测到'}</b>
            </span>
            <span>
              CUDA <b>{plan.environment.cuda ? plan.environment.cuda.replace(/(\d)$/, '.$1') : '未检测到'}</b>
            </span>
            <span>
              显卡算力 <b>{plan.environment.cap ? `sm_${plan.environment.cap}` : '未知'}</b>
            </span>
          </div>
          {plan.rows.map((r: any) => {
            const isEnabled = enabled.some((x: any) => x.filename === r.filename);
            const [reasonTag, reasonTone] = (r.reason && REASON_LABELS[r.reason]) || ['状态提示', 'warn'];
            return (
              <div className="qh-sub" key={r.name}>
                <div className="qh-row">
                  <b>{r.label}</b>
                  {r.installed ? (
                    <span className="qh-pill ok">原环境已装 {r.installed}</span>
                  ) : r.message ? (
                    <span className={'qh-pill ' + reasonTone}>{reasonTag}</span>
                  ) : (
                    <span className="qh-pill ok">可匹配安装 · {r.source}</span>
                  )}
                </div>
                {r.message ? (
                  <p style={{ marginBottom: 0 }}>{r.message}</p>
                ) : (
                  <>
                    <p style={{ margin: '4px 0 6px' }}>
                      文件：{r.filename} · 体积 {size(r.size)}
                    </p>
                    <details>
                      <summary>核对发行源（{r.source}）与 SHA-256 校验值</summary>
                      <small>{r.sha}</small>
                    </details>
                    {confirmId === r.id ? (
                      <div className="qh-confirm">
                        <small style={{ display: 'block', marginBottom: 8, color: '#f3e3c6' }}>
                          确认信任 {r.source} 发布的预编译包？将下载校验并在独立挂载目录执行 Python 导入测试，不修改原环境。
                        </small>
                        <div className="qh-row">
                          <button
                            className="primary"
                            disabled={locked || env.connected}
                            onClick={() =>
                              run('下载校验并独立测试加速组件', async () => {
                                setConfirmId('');
                                await hub('wheels', { action: 'install', id: r.id, confirm: r.id });
                                await refresh();
                                say(`「${r.label}」导入自检通过！下次从画布启动引擎时自动挂载生效，随时可一键停用。`);
                              })
                            }
                          >
                            确认独立安装并启用
                          </button>
                          <button onClick={() => setConfirmId('')}>取消</button>
                        </div>
                      </div>
                    ) : (
                      <div className="qh-row">
                        <button
                          className={!env.connected && !isEnabled ? 'primary' : ''}
                          disabled={locked || env.connected || isEnabled}
                          onClick={() => setConfirmId(r.id)}
                        >
                          {env.connected
                            ? '请先停止本地引擎后再安装'
                            : isEnabled
                              ? '已在独立层启用'
                              : '独立安装并启用'}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </>
      )}
    </article>
  );
}

const recipeRequest = (path: string, body: unknown) =>
  jsonReq<any>('/api/v2/recipe-' + path, {
    method: 'POST',
    headers: { 'X-Qiyu-Studio': '2' },
    body: JSON.stringify(body),
  });

export function RecipeExport({ busy, run, say }: Controls) {
  return (
    <button
      disabled={!!busy}
      title="导出当前项目的全部画布结构、分镜、提示词及引用的自定义工作流（不含大体积媒体）"
      onClick={() =>
        run('导出项目轻量配方', async () => {
          const s = useStudioStore.getState();
          const id = s.projectId;
          if (!(await s.saveToServer(true)) || useStudioStore.getState().projectId !== id)
            throw Error('请先保存当前项目后再导出配方');
          const recipe = await recipeRequest('export', { id });
          const safeName = recipe.project.projectName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 54);
          saveFile(recipe, `${safeName}-项目配方.qiyu`);
          say(
            `已导出「${safeName}-项目配方.qiyu」：含 ${recipe.project.canvases.length} 张画布、${recipe.workflows.length} 套自定义工作流（不含本地媒体与密钥）。`,
          );
        })
      }
    >
      <FileJson size={14} />
      导出项目配方 (.qiyu)
    </button>
  );
}

export function RecipeImportCard({
  raw,
  busy,
  run,
  say,
  fail,
  onReset,
  close,
}: {
  raw: any;
  busy: string;
  run: HubProps['run'];
  say: HubProps['say'];
  fail: HubProps['fail'];
  onReset: () => void;
  close: () => void;
}) {
  const [preview, setPreview] = useState<any>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [customName, setCustomName] = useState('');
  const [imported, setImported] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let live = true;
    setLoadingPreview(true);
    recipeRequest('import', { recipe: raw })
      .then((info) => {
        if (live) {
          setPreview(info);
          setCustomName(info.name || '导入项目');
        }
      })
      .catch((e) => {
        if (live) fail((e as Error).message);
      })
      .finally(() => {
        if (live) setLoadingPreview(false);
      });
    return () => {
      live = false;
    };
  }, [raw]);

  return (
    <div>
      <div className="qh-eyebrow">
        <button className="plain" disabled={!!busy} onClick={onReset}>
          ← 返回工作流检查
        </button>
        <span>/</span>
        <span>项目轻量配方 (.qiyu)</span>
      </div>
      <div className="qh-hero">
        <h1>
          {imported ? (
            <>
              已独立导入项目 <span className="accent-ok">「{imported.name}」</span>
            </>
          ) : (
            <>
              预览项目配方 <span className="accent-blue">「{loadingPreview ? '读取中…' : preview?.name || '未命名配方'}」</span>
            </>
          )}
        </h1>
        <p className="qh-lead">
          {imported
            ? '新项目与附带工作流均已安全写入本机，原打开项目与已有同名工作流均保持原状，且未自动提交任何渲染任务。'
            : '项目配方将作为全新独立项目导入，不会覆盖当前打开的画布；若内含与本机同名的自定义工作流，会自动重命名另存副本。'}
        </p>
      </div>

      {preview && (
        <>
          <div className="qh-box">
            <div className="qh-item">
              <span className="qh-icon blue">
                <Layers size={18} />
              </span>
              <div className="qh-txt">
                <b>画布与分镜结构</b>
                <small>
                  共 {preview.pages} 张画布 · {preview.nodes} 个节点 · {preview.missing} 个节点待补充本地素材
                </small>
              </div>
              <span className="qh-pill ok">独立新建项目</span>
            </div>
            <div className="qh-item">
              <span className={'qh-icon ' + (preview.conflicts?.length ? 'warn' : 'ok')}>
                <FileJson size={18} />
              </span>
              <div className="qh-txt">
                <b>附带自定义工作流（{preview.workflows} 套）</b>
                <small>
                  {preview.conflicts?.length
                    ? `检测到与本机同名的工作流：${preview.conflicts.join('、')} —— 导入时将自动加后缀另存副本，绝不覆盖原工作流`
                    : preview.workflowNames?.length
                      ? `包含：${preview.workflowNames.join('、')}`
                      : '此配方未附带额外自定义工作流'}
                </small>
              </div>
              <span className={'qh-pill ' + (preview.conflicts?.length ? 'warn' : 'ok')}>
                {preview.conflicts?.length ? '同名自动保护' : '无冲突'}
              </span>
            </div>
          </div>

          {!imported ? (
            <article>
              <label className="qh-stack">
                <span>导入后的新项目名称（若与现有项目重名会自动编号）</span>
                <input
                  value={customName}
                  maxLength={60}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="输入导入后的项目名称"
                />
              </label>
              <div className="qh-row">
                <button
                  className="primary"
                  disabled={!!busy || !customName.trim()}
                  onClick={() =>
                    run('导入为独立项目', async () => {
                      const r = await recipeRequest('import', {
                        recipe: raw,
                        confirm: true,
                        projectName: customName.trim(),
                      });
                      await useStudioStore
                        .getState()
                        .refreshCustomWorkflows()
                        .catch(() => {});
                      setImported(r);
                      say(`已创建独立项目「${r.name}」，可直接切换查看。`);
                    })
                  }
                >
                  <FolderPlus size={15} />
                  导入为独立项目
                </button>
                <button disabled={!!busy} onClick={onReset}>
                  取消
                </button>
              </div>
            </article>
          ) : (
            <div className="qh-row">
              <button
                className="primary"
                disabled={!!busy}
                onClick={() =>
                  run('切换到新导入的项目', async () => {
                    const s = await requireSavedProject();
                    await api.changeProject({
                      action: 'switch',
                      id: imported.id,
                      currentId: s.projectId,
                      expectedRevision: s.saveRevision,
                    });
                    await reloadChangedProject(s);
                    s.pushToast(`已打开导入的项目「${imported.name}」`, 'success');
                    close();
                  })
                }
              >
                立即打开项目「{imported.name}」
              </button>
              <button onClick={onReset}>继续检查其他文件</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function PackImportCard({
  raw,
  label,
  busy,
  run,
  say,
  fail,
  onReset,
}: {
  raw: any;
  label?: string;
  busy: string;
  run: HubProps['run'];
  say: HubProps['say'];
  fail: HubProps['fail'];
  onReset: () => void;
}) {
  const [preview, setPreview] = useState<any>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [doneResult, setDoneResult] = useState<any>(null);

  useEffect(() => {
    let live = true;
    setOverwrite(false);
    setDoneResult(null);
    setPreview(null);
    hub('pack-preview', { pack: raw })
      .then((p) => {
        if (live) setPreview(p);
      })
      .catch((e) => {
        if (live) fail((e as Error).message);
      });
    return () => {
      live = false;
    };
  }, [raw]);

  return (
    <div>
      <div className="qh-eyebrow">
        <button className="plain" disabled={!!busy} onClick={onReset}>
          ← 返回工作流检查
        </button>
        <span>/</span>
        <span>工作流分享包 · {label || '批量导入预览'}</span>
      </div>
      <div className="qh-hero">
        <h1>
          {doneResult ? (
            <>
              已安全导入 <span className="accent-ok">{doneResult.count} 套工作流</span>
            </>
          ) : preview?.conflictCount ? (
            <>
              检测到 <span className="accent-warn">{preview.conflictCount} 套同名或同 ID 工作流</span>
            </>
          ) : (
            <>
              准备导入 <span className="accent-blue">{preview?.count || 0} 套自定义工作流</span>
            </>
          )}
        </h1>
        <p className="qh-lead">
          {doneResult
            ? `已新建 ${doneResult.count - doneResult.replacedCount} 套，其中 ${doneResult.renamedCount} 套自动改名。已替换 ${doneResult.replacedCount} 套。`
            : '默认保留原工作流。包内重名或目标不明确的工作流只会另存副本。'}
        </p>
      </div>

      {preview && (
        <>
          <div className="qh-box">
            {preview.items.map((it: any, idx: number) => (
              <div className="qh-item" key={idx}>
                <span className={'qh-icon ' + (it.hasConflict ? 'warn' : 'ok')}>
                  {it.hasConflict ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
                </span>
                <div className="qh-txt">
                  <b>
                    {it.label} · {it.kind === 'video' ? '视频' : '图片'}（{it.incomingSteps ?? it.defaultSteps ?? 20} 步 · {it.nodeCount} 节点）
                  </b>
                  <small>
                    {it.metadataSteps && <>旧记录为 {it.metadataSteps} 步，按采样器使用 {it.incomingSteps} 步。 </>}
                    {it.copyReason ? `${it.copyReason}，另存为「${it.suggestedLabel}」` : it.hasConflict
                      ? overwrite && it.canOverwrite
                        ? `将覆盖本机现有工作流「${it.existingLabel}」（原 ${it.existingSteps} 步）`
                        : `本机已有「${it.existingLabel}」（${it.existingSteps} 步） → 将安全另存为「${it.suggestedLabel}」`
                      : '本机无同名冲突，将按原名称直接导入'}
                  </small>
                </div>
                <span className={'qh-pill ' + (it.hasConflict ? (overwrite && it.canOverwrite ? 'bad' : 'warn') : 'ok')}>
                  {it.hasConflict ? (overwrite && it.canOverwrite ? '覆盖原版' : '另存为副本') : '可直接导入'}
                </span>
              </div>
            ))}
          </div>

          {!doneResult ? (
            <article>
              {preview.overwriteCount > 0 && (
                <label className="qh-switch-card">
                  <div>
                    <b>允许覆盖本机同名 / 同 ID 工作流</b>
                    <small style={{ display: 'block', marginTop: 3 }}>
                      不建议勾选。保持关闭可将冲突项自动重命名为「· 导入副本」，保留原工作流全部设置。
                    </small>
                  </div>
                  <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} />
                </label>
              )}
              {!preview.revision && <p role="alert">当前服务尚未更新。请在任务结束后正常退出并重新启动画布，再导入分享包。</p>}
              <div className="qh-row">
                <button
                  className="primary"
                  disabled={!!busy || !preview.revision}
                  onClick={() =>
                    run('导入工作流分享包', async () => {
                      const res = await hub('pack-import', { pack: raw, overwrite, revision: preview.revision });
                      await useStudioStore.getState().refreshCustomWorkflows();
                      setDoneResult(res);
                      say(`导入完成，共 ${res.count} 套。另存副本 ${res.renamedCount} 套，替换 ${res.replacedCount} 套。`);
                    })
                  }
                >
                  {overwrite ? '确认覆盖并导入' : '安全导入（保留原工作流）'}
                </button>
                <button disabled={!!busy} onClick={onReset}>
                  取消
                </button>
              </div>
            </article>
          ) : (
            <div className="qh-row">
              <button className="primary" onClick={onReset}>
                返回查看全部工作流
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function ModelSearch({
  initial,
  run,
  say,
  busy,
  poll,
}: { initial?: { term: string; dir: string }; poll: () => Promise<void> } & Controls) {
  const [source, setSource] = useState('mirror');
  const [query, change] = useState(initial?.term || '');
  const [rows, update] = useState<any>();
  const [repo, select] = useState('');
  const [dir, folder] = useState(initial?.dir || 'checkpoints');
  const [manualDir, setManualDir] = useState(Boolean(initial?.dir));
  const [dirConfidence, setDirConfidence] = useState<'matched' | 'uncertain'>('uncertain');
  const [files, show] = useState<any>();
  const [limit, more] = useState(12);

  useEffect(() => {
    if (initial?.term) {
      change(initial.term);
    }
    if (initial?.dir) {
      folder(initial.dir);
      setManualDir(true);
      setDirConfidence('matched');
    }
  }, [initial?.term, initial?.dir]);

  const reset = (resetDir = false) => {
    update(undefined);
    show(undefined);
    select('');
    more(12);
    if (resetDir) {
      setManualDir(false);
      folder(initial?.dir || 'checkpoints');
      setDirConfidence('uncertain');
    }
  };

  const search = (id = '', cursor?: string) =>
    run('查询公开模型目录', async () => {
      const freshSearch = !id && !cursor;
      if (freshSearch) {
        update(undefined);
        show(undefined);
        select('');
        more(12);
      }
      const r = await hub('model-search', { source, query, repo: id, cursor });
      if (r.suggestedDir && (!manualDir || freshSearch || id)) {
        if (!initial?.dir || freshSearch || id) {
          folder(r.suggestedDir);
          setManualDir(false);
        }
      }
      if (r.dirConfidence) setDirConfidence(r.dirConfidence);
      if (id) {
        select(id);
        show(r);
        more(12);
      } else if (cursor) {
        update({ ...r, files: [...(rows?.files || []), ...(r.files || [])] });
        more((n) => n + 12);
      } else {
        update(r);
      }
    });

  const list = repo ? files : rows;

  return (
    <article>
      <div className="qh-row">
        <h3>
          <Search size={16} />
          站内搜索公开模型（HF-Mirror / Hugging Face / Civitai）
        </h3>
        <select
          aria-label="模型搜索站点"
          value={source}
          disabled={!!busy}
          style={{ maxWidth: 180 }}
          onChange={(e) => {
            reset(true);
            setSource(e.target.value);
          }}
        >
          <option value="mirror">HF-Mirror（国内加速）</option>
          <option value="hf">Hugging Face</option>
          <option value="civitai">Civitai</option>
        </select>
      </div>
      <p>搜索关键词仅发送至所选公开模型站；点击具体仓库或模型后会自动推断保存子目录，也可手动更改。</p>
      <div className="qh-row">
        <input
          aria-label="公开模型名称"
          readOnly={!!busy}
          placeholder="输入模型名称，如 sdxl vae、seedvr2、flux lora…"
          value={query}
          onChange={(e) => {
            change(e.target.value);
            if (!initial?.dir) setManualDir(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim()) void search();
          }}
        />
        <button disabled={!!busy || !query.trim()} className="primary" onClick={() => search()}>
          搜索模型
        </button>
      </div>

      {repo && (
        <div className="qh-row">
          <button
            onClick={() => {
              select('');
              show(undefined);
              more(12);
            }}
          >
            <ArrowLeft size={13} />
            返回仓库列表
          </button>
          <b>{repo}</b>
        </div>
      )}

      {list?.repos?.map((r: any) => (
        <div key={r.name} className="qh-line">
          <div>
            <b>{r.name}</b>
            <p>
              {r.downloads} 次下载 · 推荐目录 models/{r.suggestedDir || 'checkpoints'}
            </p>
          </div>
          <button disabled={!!busy || r.gated} onClick={() => search(r.name)}>
            {r.gated ? '需官方授权' : '查看权重文件'}
          </button>
        </div>
      ))}

      {list?.files?.length > 0 && (
        <div className="qh-sub" style={{ marginBottom: 10 }}>
          <label style={{ margin: 0 }}>
            <span>
              目标保存目录：<b>models / {dir}</b>
            </span>
            <select
              aria-label="搜索结果保存目录"
              value={dir}
              style={{ maxWidth: 210 }}
              onChange={(e) => {
                folder(e.target.value);
                setManualDir(true);
              }}
            >
              {[...new Set([initial?.dir, ...MODEL_DIRS].filter(Boolean))].map((d) => (
                <option key={d} value={d}>
                  models/{d}
                </option>
              ))}
            </select>
          </label>
          <small className={manualDir ? 'ok' : dirConfidence === 'matched' ? 'ok' : 'warn'} style={{ display: 'block', marginTop: 6 }}>
            {manualDir
              ? `已手动指定保存到 models/${dir}`
              : dirConfidence === 'matched'
                ? `已根据模型名称自动匹配到 models/${dir}`
                : `未能自动确认模型细分类型，默认选为 models/${dir}，下载前请核对右侧下拉框`}
          </small>
        </div>
      )}

      {list?.files?.slice(0, limit).map((r: any, i: number) => {
        const effectiveDir = manualDir ? dir : r.suggestedDir || dir;
        return (
          <div className="qh-line" key={i}>
            <div className="qx-break">
              <b>{r.label}</b>
              <p>
                {r.kind ? `${r.kind} · ` : ''}
                {size(r.sizeBytes)} · {r.sha256 ? '含官方 SHA-256 校验' : '无预设哈希'} · 存入{' '}
                <span className="ok">models/{effectiveDir}</span>
              </p>
            </div>
            <button
              disabled={!!busy}
              onClick={() =>
                run('加入模型下载队列', async () => {
                  await hub('download', {
                    url: r.url,
                    explicitSource: true,
                    filename: r.filename,
                    sha256: r.sha256,
                    sizeBytes: r.sizeBytes,
                    targetDir: effectiveDir,
                  });
                  await poll();
                  say(`已将「${r.filename}」加入下载队列（目标：models/${effectiveDir}），可在下方查看实时进度。`);
                })
              }
            >
              <Download size={14} />
              加入下载
            </button>
          </div>
        );
      })}

      {list && !(list.repos?.length || list.files?.length) && (
        <p>没有找到匹配的公开权重文件，请尝试缩短关键词或切换右上角搜索站点。</p>
      )}

      <div className="qh-row">
        {list?.files?.length > limit ? (
          <button onClick={() => more(limit + 12)}>展开更多文件</button>
        ) : list?.cursor ? (
          <button disabled={!!busy} onClick={() => search('', String(list.cursor))}>
            下一页结果
          </button>
        ) : null}
        {list && (
          <button onClick={() => reset(false)}>
            <RotateCcw size={13} />
            收起搜索结果
          </button>
        )}
      </div>
    </article>
  );
}
