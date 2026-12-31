import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type AssetLocation, type ProjectCard } from '../services/api';
import { useStudioStore, requireSavedProject, reloadChangedProject } from '../store/studioStore';
import { refreshCanvasBin, prepareCanvasPurge, type CanvasTrashEntry, type DeletedCanvas } from '../store/canvasTrash';
import type { AssetItem } from '../types/canvas';

export type HomePage = 'home' | 'projects' | 'assets' | 'create';
const state = useStudioStore.getState;
type Change = Omit<Parameters<typeof api.changeProject>[0], 'currentId'>;

export function useHomeCatalog(enter: () => void) {
  const [catalog, setCatalog] = useState<{ projects: ProjectCard[]; trash: ProjectCard[] }>();
  const [error, report] = useState('');
  const [notice, notify] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const seq = useRef(0);
  const current = useStudioStore((s) => s.projectId);
  const name = useStudioStore((s) => s.projectName);
  const canvases = useStudioStore((s) => s.canvases);
  const activeId = useStudioStore((s) => s.activeCanvasId);
  const nodes = useStudioStore((s) => s.nodes);
  const refresh = useCallback(async () => {
    const token = ++seq.current;
    const [data] = await Promise.all([api.listProjects(),refreshCanvasBin().catch(()=>notify('磁盘回收站暂时无法读取，请检查后台版本'))]);
    if (data.projects.find((p) => p.active)?.id !== state().projectId)
      throw Error('当前项目已在其他窗口切换，请刷新页面后重试。');
    if (token === seq.current) setCatalog(data);
  }, []);
  useEffect(() => {
    refresh().catch((e) => report(e.message));
  }, [refresh]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(''), 3400);
      return () => clearTimeout(t);
    }
  }, [notice]);
  const projects = useMemo(
    () =>
      (catalog?.projects || []).map((p) => {
        if (p.id !== current) return p;
        let cover = p.manualCover ? p.cover : undefined;
        let nodeCount = 0;
        for (const c of canvases) {
          const graph = c.id === activeId ? nodes : c.nodes;
          nodeCount += graph.length;
          if (!cover) {
            const media = graph.find((n) => n.mediaUrl && (n.kind === 'image' || n.kind === 'video'));
            if (media?.mediaUrl) cover = { url: media.mediaUrl, type: media.kind === 'video' ? 'video' : 'image' };
          }
        }
        return {
          ...p,
          name,
          count: canvases.length,
          nodeCount,
          cover: cover || p.cover,
          canvasNames: canvases.map((c) => c.name),
        };
      }),
    [catalog, current, activeId, name, canvases, nodes],
  );

  async function run(fn: () => Promise<void>) {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    report('');
    notify('');
    try {
      await fn();
      return true;
    } catch (e) {
      report((e as Error).message);
      return false;
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function change(payload: Change) {
    if (!catalog) await refresh();
    const s = await requireSavedProject();
    const result = await api.changeProject({ ...payload, currentId: s.projectId, expectedRevision:s.saveRevision });
    if (result.activeId !== s.projectId) {
      await reloadChangedProject(s);
      if (state().projectId !== result.activeId) throw Error('当前项目已切换，请刷新后重试。');
    } else if (payload.action === 'rename') {
      if (payload.id === s.projectId) s.acceptProjectName(payload.name!.trim(),result.saveRevision);
      await s.refreshAssets();
    }
    return result.activeId;
  }

  function modify(payload: Change, message: string) {
    return run(async () => {
      await change(payload);
      if (payload.action === 'restore')
        for (const id of payload.ids || []) localStorage.removeItem('archive:' + id);
      await refresh();
      notify(message);
    });
  }

  function purgeTrash(projects: ProjectCard[], pages: CanvasTrashEntry[], message: string) {
    return run(async () => {
      const purge = prepareCanvasPurge(pages);
      if (projects.length) {
        try {
          await api.changeProject({
            action: 'purgeTrash',
            currentId: state().projectId,
            purgeItems: projects.map(p => ({ id: p.id, deletedAt: p.deletedAt ?? null })),
          });
        } catch (error) {
          if ((error as Error).message.includes('无效的项目操作'))
            throw Error('当前后台版本较旧，请保存后重启弃淤画布再试。回收站未清空。');
          throw error;
        }
      }
      try {
        // Validate again after the network round trip; preserve any newly added pages.
        if (projects.length && pages.length) await prepareCanvasPurge(pages)();
        else await purge();
      } catch (error) {
        if (!projects.length) throw error;
        await refresh();
        throw Error('项目已删除，本机画布记录已变化，请刷新后检查回收站。');
      }
      for (const p of projects) {
        localStorage.removeItem('archive:' + p.id);
        localStorage.removeItem('pin:' + p.id);
      }
      await refresh();
      notify(message);
    });
  }

  function restoreCanvas(project: ProjectCard, page: DeletedCanvas) {
    return run(async () => {
      if (state().projectId !== project.id) await change({ action: 'switch', id: project.id });
      const name = await state().restoreCanvas(project.id, page);
      await refresh();
      notify('已将「' + name + '」恢复到「' + project.name + '」');
    });
  }

  function openProject(projectId: string, location?: AssetLocation, asset?: AssetItem) {
    return run(async () => {
      if (state().projectId !== projectId) await change({ action: 'switch', id: projectId });
      if (location) {
        const page = state().canvases.find((c) => c.id === location.canvasId);
        if (!page) throw Error('来源画布已移除，请重新选择。');
        state().switchCanvas(page.id);
        if (!state().nodes.some((n) => n.id === location.nodeId)) throw Error('来源节点已移除。');
        state().focusNode(location.nodeId);
      }
      if (asset) insertAsset(asset);
      localStorage.setItem('visit-' + state().activeCanvasId, String(Date.now()));
      enter();
    });
  }

  function createProject(enterCanvas = false) {
    return run(async () => {
      if (!catalog) await refresh();
      const existing = new Set((catalog?.projects || []).map((p) => p.name));
      existing.add(state().projectName || '未命名项目');
      let defaultName = '未命名项目';
      let index = 2;
      while (existing.has(defaultName)) defaultName = '未命名项目 ' + index++;
      await change({ action: 'create', name: defaultName });
      await refresh();
      const createdName = state().projectName || defaultName;
      if (enterCanvas) {
        localStorage.setItem('visit-' + state().activeCanvasId, String(Date.now()));
        enter();
      } else {
        notify('已新建「' + createdName + '」，点击卡片进入或随时重命名');
      }
    });
  }

  return {
    projects,
    trash: catalog?.trash || [],
    ready: !!catalog,
    current,
    notice,
    notify,
    busy,
    error,
    report,
    run,
    refresh,
    modify,
    createProject,
    purgeTrash,
    restoreCanvas,
    openProject,
    flush:requireSavedProject,
  };
}

export type HomeCatalog = ReturnType<typeof useHomeCatalog>;

function insertAsset(asset: AssetItem) {
  const s = state();
  // Start in the viewport, then look right for a free slot. Focus the new node.
  let x = (window.innerWidth / 2 - s.panX) / s.zoom - 200;
  const y = (window.innerHeight / 2 - s.panY) / s.zoom - 150;
  for (const n of [...s.nodes].sort((a, b) => a.x - b.x)) {
    if (n.y + n.height > y - 32 && n.y < y + 360 && n.x + n.width > x - 32 && n.x < x + 520)
      x = n.x + n.width + 48;
  }
  const item = s.addNode(asset.type, x, y, {
    title: asset.name.slice(0, 32),
    mediaUrl: asset.url,
    lastFrameUrl: asset.lastFrameUrl,
    status: 'completed',
    resolution: asset.resolution,
    duration: asset.duration,
    prompt: asset.prompt,
    ...(asset.type === 'audio'
      ? {
          audioData: {
            url: asset.url,
            name: asset.name,
            duration: asset.duration || 0,
            sampleRate: asset.sampleRate || asset.audioSampleRate || 0,
            channels: asset.channels || asset.audioChannels || 0,
            peaks: asset.peaks || [],
            trimStart: 0,
            trimEnd: asset.duration || 0,
            volumeDb: 0,
          },
        }
      : {}),
  });
  state().focusNode(item.id);
}

export function dateLabel(date?: string) {
  const d = date ? new Date(date) : null;
  if (!d || isNaN(d.getTime())) return '日期未知';
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
}
