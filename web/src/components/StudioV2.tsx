import { previewUrl } from './PreviewTile';
import { useEffect, useState } from 'react';
import { useStudioStore as useS } from '../store/studioStore';
import type { CanvasNode as N } from '../types/canvas';
import { api } from '../services/api';
import { IMAGE_MODEL_PRESETS, VIDEO_MODEL_PRESETS } from '../data/presets';
import { buildProjectContextSummary } from '../projectContext';
// crypto.randomUUID is unavailable when the local studio is served over LAN HTTP.
export function trialId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function v2(path: string, body?: object) {
  const r = await fetch(
    '/api/v2/' + path,
    body
      ? {
          method: 'POST',
          headers: {
            'X-Qiyu-Studio': '2',
            ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body instanceof FormData ? body : JSON.stringify(body),
        }
      : {},
  );
  if (!r.headers.get('content-type')?.includes('json')) throw Error('请重新启动弃淤画布后台');
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
function flatten(x: unknown, prefix = '', out: Record<string, string> = {}) {
  if (x && typeof x === 'object')
    for (const [k, v] of Object.entries(x)) flatten(v, prefix ? prefix + '.' + k : k, out);
  else out[prefix] = String(x);
  return out;
}
export function Diff({ node, urls }: { node: N; urls: string[] }) {
  const [rows, set] = useState<string[][]>([]);
  const [note, text] = useState('');
  const ids = urls.map((url) => node.versions?.find((x) => x.url === url)?.job);
  useEffect(() => {
    let active = true;
    set([]);
    text('');
    if (ids.length !== 2 || !ids.every(Boolean)) {
      text('早期或上传素材没有完整参数记录');
      return;
    }
    Promise.all(
      ids.map(async (id) => {
        const r = await fetch('/api/local/recipe/' + id);
        if (!r.ok) throw Error('未找到生成记录');
        const { spec, compiled } = await r.json();
        return flatten({ 参数: spec, 实际节点: compiled.prompt });
      }),
    )
      .then(([a, b]) => {
        if (active) {
          const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
          set(keys.map((k) => [k, a[k] ?? '—', b[k] ?? '—']));
          if (!keys.length) text('两版参数相同');
        }
      })
      .catch((e) => {
        if (active) text(e.message);
      });
    return () => {
      active = false;
    };
  }, [ids.join('|')]);
  return (
    <details open>
      <summary>两版参数差异 · {rows.length}</summary>
      {note}
      <div className="max-h-60 overflow-auto">
        {rows.map(([k, a, b]) => (
          <div className="grid grid-cols-3 gap-3 border-b border-white/10 py-2 break-all" key={k}>
            <span>{k}</span>
            <span className="text-amber-200">{a}</span>
            <span className="text-sky-200">{b}</span>
          </div>
        ))}
      </div>
    </details>
  );
}
export function Trials({ node }: { node: N }) {
  const s = useS();
  const [axis, pick] = useState('种子');
  const [val, set] = useState('1234\n5678');
  const models = [
    ...(node.kind === 'image' ? IMAGE_MODEL_PRESETS : VIDEO_MODEL_PRESETS).map((m) => [m.id, m.label]),
    ...s.customWorkflows.filter((w) => w.kind === node.kind).map((w) => [w.presetId, w.label]),
  ];
  const versions = [...(node.versions || [])] as { url: string; frame?: string | null }[];
  if (node.mediaUrl && !versions.some((v) => v.url === node.mediaUrl))
    versions.push({ url: node.mediaUrl, frame: node.lastFrameUrl });
  const downstream = s.nodes.filter((d) => s.edges.some((e) => e.sourceId === node.id && e.targetId === d.id));
  const id = node.trial?.id || s.nodes.filter((n) => n.trial?.origin === node.id).slice(-1)[0]?.trial?.id;
  const trials = id ? s.nodes.filter((x) => x.trial?.id === id) : [];
  function create() {
    const values = [
      ...new Set(
        val
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ];
    if (!values.length || values.length > 16) return alert('请输入 1 至 16 行');
    if (axis === '种子' && values.some((x) => !/^\d+$/.test(x) || !Number.isSafeInteger(+x) || +x < 0)) return alert('请输入非负整数');
    if (axis === '模型' && values.some((x) => !models.some(([v]) => v === x))) return alert('请从列表选择工作流');
    if (
      axis === 'LoRA' &&
      values.some(
        (x) =>
          x.split('|').length>2 || (x.includes('|')&&!x.split('|')[1].trim()) || !x.split('|')[0].trim() ||
          !Number.isFinite(Number(x.split('|')[1] ?? 1)) ||
          Math.abs(Number(x.split('|')[1] ?? 1)) > 20,
      )
    )
      return alert('请检查 LoRA 文件名和权重');
    const id = trialId(),
      seed = node.advanced?.seedLocked ? node.advanced.seed : Math.floor(Math.random() * 99999999);
    const start = Math.max(...s.nodes.map((x) => x.x + x.width)) + 120;
    s.batchEdit(()=>{
    const ids = values.map((v, i) => {
      const copy: Partial<N> = { ...node };
      for (const k of [
        'id',
        'groupId',
        'versions',
        'mediaUrl',
        'lastFrameUrl',
        'activeJobId',
        'shotLink',
        'linkSource',
        'renderStartedAt',
      ] as const)
        delete copy[k];
      const advanced = {
        ...node.advanced!,
        experiment: { axis, preset: axis === '模型' ? v : node.modelPreset },
        seedLocked: true,
        seed: axis === '种子' ? +v : seed,
      };
      if (axis === 'LoRA') {
        advanced.loraName = v.split('|')[0].trim();
        advanced.loraStrength = Number(v.split('|')[1] ?? 1);
      }
      const x = s.addNode(
        node.kind,
        start + (i % 4) * (node.width + 60),
        node.y + Math.floor(i / 4) * (node.height + 100),
        {
          ...copy,
          x: start + (i % 4) * (node.width + 60),
          y: node.y + Math.floor(i / 4) * (node.height + 100),
          trial: { id, axis, value: v, origin: node.id },
          advanced,
          lockedGeneration: false,
          lockedContent: false,
          lockedPosition: false,
          status: 'idle',
          progress: 0,
          statusMessage: '',
          title: axis + ' · ' + v.slice(0, 22),
          batchCount: 1,
          prompt: axis === '提示词' ? v : node.prompt,
          modelPreset: axis === '模型' ? v : node.modelPreset,
        },
      );
      s.edges.filter((e) => e.targetId === node.id).forEach((e) => s.addEdge(e.sourceId, x.id, e.role, e.label));
      return x.id;
    });
    s.selectNodes(ids);
    if (ids.length > 1) s.groupSelected();
    s.selectNodes([node.id]);
    });
    s.pushToast('已创建 '+values.length+' 个对比节点，可一次撤销','success');
  }
  return (
    <>
      {!!downstream.length && (
        <details>
          <summary>下游独立固定版本 · {downstream.length}</summary>
          {downstream.map((d) => (
            <label key={d.id}>
              {d.title}
              <select
                disabled={d.lockedContent}
                value={d.fixedInputs?.[node.id]?.url || ''}
                onChange={(e) => {
                  const pins = { ...d.fixedInputs },
                    v = versions.find((v) => v.url === e.target.value);
                  if (v) pins[node.id] = { url: v.url, frame: v.frame || undefined };
                  else delete pins[node.id];
                  s.pushHistory();
                  s.updateNode(d.id, { fixedInputs: pins });
                }}
              >
                <option value="">跟随当前版本</option>
                {versions.map((v, i) => (
                  <option key={i} value={v.url}>
                    V{i + 1}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </details>
      )}
      <details open={!!trials.length}>
        <summary>模型、LoRA、提示词与种子对比</summary>
        {['种子', '模型', 'LoRA', '提示词'].map((t) => (
          <button
            aria-pressed={axis === t}
            key={t}
            onClick={() => {
              pick(t);
              set(t === '种子' ? '1234\n5678' : t === '提示词' ? node.prompt || '' : '');
            }}
          >
            {t}
          </button>
        ))}
        {axis === '模型' &&
          models.map(([key, title]) => (
            <button key={key} onClick={() => set(val + '\n' + key)}>
              {title}
            </button>
          ))}
        {axis === 'LoRA' && <p>每行填写文件名|权重，例如 film.safetensors|0.8。需工作流支持外部 LoRA。</p>}
        <textarea placeholder="每行一项，最多 16 项" value={val} onChange={(e) => set(e.target.value)} />
        <button onClick={create}>创建对比组</button>
        {!!trials.length && (
          <>
            <button
              onClick={() => {
                const ids = trials
                  .filter(
                    (x) =>
                      !x.mediaUrl &&
                      !x.activeJobId &&
                      !x.lockedGeneration &&
                      !['queued', 'running'].includes(x.status || ''),
                  )
                  .map((x) => x.id);
                if (!ids.length) return alert('没有待提交的节点');
                if (confirm('提交 ' + ids.length + ' 个未完成节点？')) void s.runSelectedChain(ids);
              }}
            >
              提交未完成项
            </button>
            <button
              onClick={() => {
                const a = document.createElement('a');
                a.href = URL.createObjectURL(
                  new Blob([
                    JSON.stringify(
                      trials.map((x) => ({
                        测试: x.trial,
                        状态: x.status,
                        结果: x.mediaUrl,
                        参数: x.advanced,
                        模型: x.modelPreset,
                        提示词: x.prompt,
                      })),
                      null,
                      2,
                    ),
                  ]),
                );
                a.download = '参数对比.json';
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
              }}
            >
              导出结果表
            </button>
            {trials.map((x) => (
              <article key={x.id} className="grid grid-cols-3 items-center gap-2 break-all">
                <span>{x.trial?.value}</span>
                {x.mediaUrl ? (
                  x.kind === 'video' ? (
                    <video controls preload="none" poster={previewUrl(x.mediaUrl)} src={x.mediaUrl} />
                  ) : (
                    <a href={x.mediaUrl} target="_blank" rel="noreferrer"><img loading="lazy" decoding="async" alt={x.title} src={previewUrl(x.mediaUrl)||x.mediaUrl} onError={e=>{if(e.currentTarget.getAttribute('src')!==x.mediaUrl)e.currentTarget.src=x.mediaUrl!}} /></a>
                  )
                ) : (
                  x.status
                )}
                <button
                  onClick={() => {
                    const origin = s.nodes.find((t) => t.id === x.trial?.origin);
                    if (!origin || origin.lockedContent) return alert('源节点不存在或已锁定');
                    s.pushHistory();
                    s.updateNode(origin.id, {
                      advanced: x.advanced,
                      modelPreset: x.modelPreset,
                      prompt: x.prompt,
                    });
                    alert('已应用到 ' + origin.title);
                  }}
                >
                  采用参数
                </button>
              </article>
            ))}
          </>
        )}
      </details>
    </>
  );
}
export function ContextPanel({ brief, changeBrief }: { brief: string; changeBrief: (v: string) => void }) {
  const s = useS();
  const all = s.canvases.flatMap((c) => (c.id === s.activeCanvasId ? s.nodes : c.nodes));
  const key = 'brief:' + s.projectId;
  const [note, set] = useState(''),
    [busy, wait] = useState(false),
    [draft, edit] = useState('');
  const pages = s.canvases.map((c) => (c.id === s.activeCanvasId ? { ...c, nodes: s.nodes, edges: s.edges } : c));
  const review = pages.flatMap((page) => {
    const nodes = page.nodes,
      series = nodes.filter((n) => n.kind === 'video');
    const links = series.map((n) => {
      const data = nodes.find((x) => x.id === n.shotLink?.script)?.scriptData;
      const shot = data?.shots.find((t) => t.id === n.shotLink?.shot);
      const text = [n.title, n.prompt, shot?.character, shot?.location, shot?.visual].join(' ');
      const actors = (data?.bible?.characters || []).filter((c) => c.name && text.includes(c.name));
      const people = s.characters.filter((c) => {
        const short = c.name.split(/[ ·]/)[0];
        return short.length >= 2 && text.includes(short);
      });
      const places = (data?.bible?.locations || []).filter((c) => c.name && text.includes(c.name));
      const notes = [
        ...actors.map((c) => [c.name, c.appearanceLock].join(' ')),
        ...people.map((c) => [c.name, c.description].join(' ')),
        ...places.map((p) => [p.name, p.lighting, p.atmosphere].join(' ')),
      ];
      return { n, shot, notes };
    });
    return links.map(({ n, shot, notes }, i) => {
      const last = links[i - 1],
        prev = last?.n;
      const linked = page.edges
        .filter((e) => e.targetId === n.id)
        .map((e) => nodes.find((t) => t.id === e.sourceId));
      const same = prev && prev.shotLink?.script === n.shotLink?.script;
      const issues = [
        !n.prompt && '提示词为空',
        same && prev.aspect !== n.aspect && '画幅变化',
        same && prev.nativeAudio !== n.nativeAudio && '音轨策略变化',
        n.shotLink && !shot && '原分镜已移除',
        shot && last?.shot && same && last.shot.shotNumber + 1 !== shot.shotNumber && '镜号不连续',
        same &&
          last.shot?.location &&
          shot?.location &&
          last.shot.location !== shot.location &&
          linked.includes(prev) &&
          '跨场景沿用上镜尾帧',
        n.videoMode === 'i2v' &&
          !n.pinnedRefUrls?.length &&
          !linked.some((x) => x?.kind === 'image' || x?.kind === 'video') &&
          '缺少上游首帧',
      ].filter(Boolean);
      return { page, n, notes, issues };
    });
  });
  const shots = all.flatMap((n) => n.scriptData?.shots || []);
  const ctxSummary = buildProjectContextSummary(pages, s.characters, s.assets, s.projectId);
  const images = ctxSummary.imageUrls;
  const videos = ctxSummary.videoUrls;
  async function analyze(vision: boolean, sampleVideoFrames = false) {
    const totalMedia = images.length + (sampleVideoFrames ? videos.length : 0);
    if (
      vision &&
      !confirm(
        '将依次用配置的视觉模型分析 ' +
          images.length +
          ' 张项目图片/尾帧' +
          (sampleVideoFrames && videos.length ? '及 ' + videos.length + ' 段视频关键帧' : '') +
          '，可能调用外部服务并计费。继续？',
      )
    )
      return;
    wait(true);
    const corpus = all.map((n) => [n.title, n.text, n.prompt, n.scriptData?.story].join(' ')).join('\n');
    const lines = [
      ...ctxSummary.castMatrix.map(
        (c) =>
          `[角色跨场景] ${c.name}（出场场景：${c.scenes.join('、') || c.canvases.join('、')} · ${c.shots.length} 处）${c.appearanceLock ? ' · 外观锁定：' + c.appearanceLock : ''}`,
      ),
      ...s.characters
        .filter((c) => corpus.includes(c.name.split(/[ ·]/)[0]))
        .map((c) => c.name + ' ' + c.description),
      ...new Set(shots.map((t) => [t.location, t.character].filter(Boolean).join(' · ')).filter(Boolean)),
      ...ctxSummary.audioLines,
    ];
    const visionNames: string[] = [];
    let skipped = 0;
    try {
      if (vision) {
        let done = 0;
        for (const url of images) {
          done++;
          set('分析素材 ' + done + ' / ' + totalMedia);
          const r = await api.reversePromptImage(url, 'image');
          if (r.usedVisionModel)
            visionNames.push(
              (all.find((n) => n.mediaUrl === url || n.lastFrameUrl === url)?.title || '素材') +
                ' ' +
                r.prompt.slice(0, 360),
            );
          else skipped++;
        }
        if (sampleVideoFrames) {
          for (const vUrl of videos) {
            done++;
            set('抽帧分析视频 ' + done + ' / ' + totalMedia);
            try {
              const kfRes = await fetch('/api/video/keyframes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ videoUrl: vUrl, count: 3 }),
              });
              if (!kfRes.ok) {
                skipped++;
                continue;
              }
              const { frames = [] } = await kfRes.json();
              const frameNotes: string[] = [];
              for (const [fi, f] of frames.slice(0, 3).entries()) {
                const r = await api.reversePromptImage(f.url, 'video');
                if (r.usedVisionModel) frameNotes.push(`帧${fi + 1}: ${r.prompt.slice(0, 140)}`);
              }
              if (frameNotes.length) {
                const vTitle = all.find((n) => n.mediaUrl === vUrl)?.title || '视频素材';
                visionNames.push(`[视频多帧] ${vTitle} · ${frameNotes.join(' / ')}`);
              } else skipped++;
            } catch {
              skipped++;
            }
          }
        }
      }
      edit(
        [
          ...new Set([...lines, ...review.flatMap((x) => x.notes)]),
          ...visionNames,
          ...all
            .filter((n) => n.scriptData || n.text)
            .map((n) => (n.text || n.scriptData?.story || '').slice(0, 500)),
        ].join('\n'),
      );
      set(
        '已关联 ' +
          ctxSummary.castMatrix.length +
          ' 位跨场景角色、' +
          ctxSummary.audioLines.length +
          ' 条音轨/台词，视觉分析 ' +
          visionNames.length +
          ' 项，跳过 ' +
          skipped +
          ' 项。请检查后采用。',
      );
    } catch (e) {
      set((e as Error).message);
      edit([...lines, ...visionNames].join('\n'));
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>
        全项目角色、场景与音视频参考 · {images.length} 图 / {videos.length} 视频 / {ctxSummary.audioLines.length} 音频
      </summary>
      <button disabled={busy} onClick={() => analyze(false)}>
        匹配角色、场景与台词
      </button>
      <button disabled={busy || !images.length} onClick={() => analyze(true, false)}>
        分析项目图片与尾帧
      </button>
      {!!videos.length && (
        <button disabled={busy} onClick={() => analyze(true, true)}>
          多关键帧深度分析视频 ({videos.length})
        </button>
      )}
      {!!ctxSummary.castMatrix.length && (
        <details>
          <summary>多角色跨场景追踪 · {ctxSummary.castMatrix.length} 位</summary>
          {ctxSummary.castMatrix.map((c) => (
            <article key={c.name} className="my-1 border-b border-white/10 pb-1 text-xs">
              <strong>{c.name}</strong> · 场景：{c.scenes.join('、') || c.canvases.join('、')} · 出场 {c.shots.length} 处
              {c.warnings.length > 0 && <span className="ml-1 text-amber-300">{c.warnings.join('；')}</span>}
            </article>
          ))}
        </details>
      )}
      {note}
      <textarea value={draft} onChange={(e) => edit(e.target.value)} />
      <button
        disabled={!draft || busy}
        onClick={() => {
          const text = [brief, draft].filter(Boolean).join('\n');
          if (text.length > 3000) return alert('请精简至 3000 字内');
          localStorage.setItem(key, text);
          changeBrief(text);
        }}
      >
        加入项目设定
      </button>
      <h3>镜头连续性检查</h3>
      <p>
        逐画布核对镜号、场景切换、画幅、音轨与首帧。共 {review.length} 镜，
        {review.filter((x) => x.issues.length).length} 镜需复核。
      </p>
      {review
        .filter((x) => x.issues.length || x.notes.length)
        .map(({ page, n, notes, issues }) => (
          <article key={page.id + n.id}>
            {page.name} / {n.title} <span className="text-amber-200">{issues.join(' · ')}</span>
            {!!notes.length && (
              <details>
                <summary>自动关联的角色与场景 · {notes.length}</summary>
                {notes.map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
                <button
                  onClick={() => edit([...new Set([...draft.split('\n'), ...notes])].filter(Boolean).join('\n'))}
                >
                  加入设定草稿
                </button>
              </details>
            )}
          </article>
        ))}
    </details>
  );
}
