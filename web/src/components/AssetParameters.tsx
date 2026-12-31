import React, { useState, useMemo, useEffect } from 'react';
import { SlidersHorizontal, RotateCcw } from 'lucide-react';
import type { AssetItem } from '../types/canvas';
import { jsonReq } from '../services/api';
const labels: Record<string, string> = {
  model: '模型',
  workflow: '工作流',
  checkpoint: '权重',
  seed: '种子',
  steps: '步数',
  cfg: 'CFG',
  lora: 'LoRA',
  sampler: '采样器',
  scheduler: '调度器',
  tier: '分辨率',
  aspect: '比例',
  mode: '模式',
  duration: '时长',
};
const same = new Set(['seed', 'steps', 'cfg', 'duration']);
type Row = Record<string, unknown>;
export function useAssetFilters(assets: AssetItem[], selected?: AssetItem) {
  const [key, field] = useState(''),
    [term, change] = useState(''),
    [open, toggle] = useState(false);
  const [params, save] = useState<Record<string, Row>>({}),
    [status, state] = useState('');
  const ids = useMemo(
    () => assets.filter((a) => a.recipeId && (!a.generation || !a.source?.startsWith('api:'))).map((a) => a.id),
    [assets],
  );
  useEffect(() => {
    if (!open && !term && !selected) return;
    let stop = false;
    const missing = (open || term ? ids : selected ? [selected.id] : []).filter((id) => !params[id]);
    if (!missing.length) {
      state('');
      return;
    }
    const read = async () => {
      try {
        state('读取记录…');
        for (let i = 0; i < missing.length && !stop; i += 100) {
          const r = await jsonReq<{ rows: Record<string, Row> }>('/api/v2/asset-parameters', {
            method: 'POST',
            headers: { 'X-Qiyu-Studio': '2' },
            body: JSON.stringify({ ids: missing.slice(i, i + 100) }),
          });
          if (!stop) save((v) => ({ ...v, ...r.rows }));
        }
        if (!stop) state('');
      } catch {
        if (!stop) state('部分历史参数未读到');
      }
    };
    void read();
    return () => {
      stop = true;
    };
  }, [ids, !!term, open, selected?.id]);
  const row = (a: AssetItem): Row => ({ ...a.generation, ...params[a.id] });
  const list = useMemo(() => {
    const q = term.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter((a) => {
      const values = row(a);
      const text = (k: string) => String(values[k] ?? '').toLowerCase();
      if (key === 'recorded') return !!values.recorded;
      if (key === 'tier') return [a.resolution, text(key)].join(' ').toLowerCase().includes(q);
      if (key) return same.has(key) ? text(key) === q : text(key).includes(q);
      return Object.keys(labels).some((k) => text(k).includes(q)) || a.resolution?.toLowerCase().includes(q);
    });
  }, [assets, term, key, params]);
  const reset = () => {
    field('');
    change('');
    toggle(false);
  };
  const active = Boolean(term.trim() || key === 'recorded');
  const controls = (
    <div className="qa-filter">
      <button type="button" aria-pressed={!!term || open} onClick={() => toggle(!open)}>
        <SlidersHorizontal size={13} />
        生成参数{term ? ' · ' + list.length : ''}
      </button>
      {(open || term) && (
        <>
          <select
            aria-label="筛选生成字段"
            value={key}
            onChange={(e) => {
              field(e.target.value);
              change(e.target.value === 'recorded' ? '1' : '');
            }}
          >
            <option value="">全部参数</option>
            {Object.entries(labels).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
            <option value="recorded">有可还原记录</option>
          </select>
          {key !== 'recorded' && (
            <input
              type="search"
              value={term}
              aria-label="搜索生成参数"
              placeholder={same.has(key) ? '输入精确数值' : '模型、LoRA、种子…'}
              onChange={(e) => change(e.target.value)}
            />
          )}
          <button
            type="button"
            title="清除参数筛选"
            aria-label="清除参数筛选"
            onClick={reset}
          >
            <RotateCcw size={13} />
          </button>
          {status && <small>{status}</small>}
        </>
      )}
    </div>
  );
  return { list, controls, row, active, reset };
}
export function ParamSummary({ row }: { row: Row }) {
  const shown = Object.entries(labels).filter(([k]) => row[k] != null && row[k] !== '');
  return shown.length ? (
    <>
      <h3>生成参数</h3>
      <div className="qa-params">
        {shown.map(([k, label]) => (
          <span key={k}>
            {label} <b>{String(row[k])}</b>
          </span>
        ))}
      </div>
    </>
  ) : null;
}
