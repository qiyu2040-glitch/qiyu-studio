import {randomUUID} from 'node:crypto';

// Read-only projections. Legacy projects stored just one flat graph.
function pages(project) {
  return project.canvases?.length
    ? project.canvases
    : [{ id: 'canvas-1', name: '画布 1', nodes: project.nodes || [] }];
}

function artwork(node) {
  if (node.mediaUrl && ['image', 'video'].includes(node.kind)) return { url: node.mediaUrl, type: node.kind };
  if (node.lastFrameUrl) return { url: node.lastFrameUrl, type: 'image' };
}

export function projectCard(project, active = false) {
  const canvases = pages(project);
  let cover = project.projectCover;
  let nodeCount = 0;
  for (const c of canvases) {
    nodeCount += c.nodes?.length || 0;
    if (!cover) {
      for (const node of c.nodes || []) {
        cover = artwork(node);
        if (cover) break;
      }
    }
  }
  return {
    id: project.projectId || 'legacy',
    name: project.projectName || '未命名项目',
    active,
    updatedAt: project.updatedAt,
    deletedAt: project.deletedAt,
    count: canvases.length,
    nodeCount,
    cover,
    manualCover: !!project.projectCover,
    canvasNames: canvases.map((c) => c.name || '画布'),
  };
}

export function coverOptions(project) {
  const items = new Map();
  for (const c of pages(project)) {
    for (const n of c.nodes || []) {
      const media = artwork(n);
      if (media && !items.has(media.url))
        items.set(media.url, { ...media, title: c.name + ' · ' + (n.title || n.kind) });
    }
  }
  return [...items.values()];
}

export function assetLocations(store, id) {
  const asset = store.db.assets.find((a) => a.id === id);
  if (!asset?.url) throw Error('资产已移除');
  const projects = [store.db.project, ...(store.db.otherProjects || [])].filter(Boolean);
  const sameName = projects.filter((p) => p.projectName === asset.projectName);
  const owner = asset.projectId || (sameName.length === 1 ? sameName[0].projectId || 'legacy' : null);
  const matches = [];
  for (const p of projects) {
    const projectId = p.projectId || 'legacy';
    for (const c of pages(p)) {
      for (const n of c.nodes || []) {
        const generated =
          projectId === owner &&
          ((asset.sourceNodeId &&
            asset.sourceNodeId === n.id &&
            (!asset.sourceCanvasId || asset.sourceCanvasId === c.id)) ||
            (asset.recipeId && n.versions?.some((v) => v.job === asset.recipeId)));
        const used =
          [
            n.mediaUrl,
            n.audioData?.url,
            n.sourceMediaUrl,
            n.lastFrameUrl,
            n.depthMapUrl,
            n.controlImageUrl,
          ].includes(asset.url) ||
          n.versions?.some((v) => v.url === asset.url || v.frame === asset.url) ||
          n.pinnedRefUrls?.some((v) => v.url === asset.url);
        if (generated || used)
          matches.push({
            projectId,
            project: p.projectName || '未命名项目',
            canvasId: c.id,
            canvas: c.name,
            nodeId: n.id,
            node: n.title || n.kind,
            generated: !!generated,
            owner: projectId === owner,
          });
      }
    }
  }
  return matches.sort((a, b) => Number(b.generated) - Number(a.generated) || Number(b.owner) - Number(a.owner));
}

// Each operation computes the whole change first. A failed database write leaves
// both the active graph and the recycle bin exactly as they were.
export function updateProject(store, { action, id, ids, name, currentId, assetId, coverUrl, purgeItems }) {
  if (currentId !== store.currentProjectId()) throw Error('当前项目已改变，请刷新页面');
  const db = store.db;
  const now = new Date().toISOString();
  let active = { ...(db.project || { nodes: [], edges: [], groups: [] }), projectId: currentId };
  let others = [...(db.otherProjects || [])];
  let trash = [...(db.projectTrash || [])];
  let assets = db.assets;
  const all = [active, ...others];
  const title = String(name || '').trim();
  const named = (p) => p.projectName || '未命名项目';
  const checkName = (except) => {
    if (!title || title.length > 80) throw Error('请输入 1 到 80 字项目名');
    if (all.some((p) => p.projectId !== except && named(p) === title)) throw Error('已有同名项目，请换一个名称');
  };
  if (action === 'purgeTrash') {
    // Even "empty" targets only the exact generations shown in the confirmation.
    if (!Array.isArray(purgeItems) || !purgeItems.length) throw Error('未选择回收站记录');
    const targets = new Map();
    for (const entry of purgeItems) {
      if (!entry?.id || targets.has(entry.id) || !Object.hasOwn(entry, 'deletedAt'))
        throw Error('无效的回收站记录');
      targets.set(entry.id, entry.deletedAt);
    }
    const remaining = trash.filter(p =>
      !targets.has(p.projectId) || targets.get(p.projectId) !== (p.deletedAt ?? null));
    if (trash.length - remaining.length !== targets.size || all.some(p => targets.has(p.projectId)))
      throw Error('回收站已变化，请刷新列表后再确认');
    store.db = { ...db, projectTrash: remaining };
    try { store.save(); } catch (err) { store.db = db; throw err; }
    return active;
  }
  const nextDefaultName = () => {
    const names = new Set(all.map(named));
    if (!names.has('未命名项目')) return '未命名项目';
    let index = 2;
    while (names.has('未命名项目 ' + index)) index += 1;
    return '未命名项目 ' + index;
  };
  if (action === 'create') {
    const finalName = title || nextDefaultName();
    if (finalName.length > 80) throw Error('请输入 1 到 80 字项目名');
    if (title && all.some((p) => named(p) === finalName)) throw Error('已有同名项目，请换一个名称');
    others.unshift(active);
    active = { ...store.emptyProject(finalName), updatedAt: now };
  } else if (action === 'switch') {
    const index = others.findIndex((p) => p.projectId === id);
    if (index < 0) throw Error('没有找到该项目');
    const next = others.splice(index, 1)[0];
    others.unshift(active);
    active = next;
  } else if (action === 'delete' || action === 'trash' || action === 'restore') {
    const selected = new Set(action === 'delete' ? [currentId] : Array.isArray(ids) ? ids : [id]);
    const has = (p) => selected.has(p.projectId);
    const targets = (action === 'restore' ? trash : all).filter(has);
    if (!selected.size || selected.has(undefined) || targets.length !== selected.size)
      throw Error('项目列表已变化，请刷新后重试');
    if (action === 'restore') {
      const names = new Set(all.map(named));
      for (const item of targets) {
        if (all.some((p) => p.projectId === item.projectId)) throw Error('项目已存在');
        const { deletedAt, ...restored } = item;
        let count = 1;
        while (names.has(named(restored))) restored.projectName = named(item) + ' · 恢复 ' + count++;
        names.add(named(restored));
        others.unshift(restored);
      }
      trash = trash.filter((p) => !has(p));
    } else {
      trash = [...targets.map((p) => ({ ...p, deletedAt: now })), ...trash];
      others = others.filter((p) => !has(p));
      if (has(active)) active = others.shift() || { ...store.emptyProject('未命名项目'), updatedAt: now };
    }
  } else if (action === 'rename' || action === 'cover') {
    const target = all.find((p) => p.projectId === id);
    if (!target) throw Error('没有找到该项目');
    const updated = { ...target, updatedAt: now };
    if (action === 'rename') {
      checkName(id);
      updated.projectName = title;
      updated.saveRevision = randomUUID();
      const unique = [...all, ...trash].filter((p) => named(p) === named(target)).length === 1;
      assets = assets.map((a) =>
        a.projectId === id || (!a.projectId && unique && a.projectName === named(target))
          ? { ...a, projectId: id, projectName: title }
          : a,
      );
    } else if (assetId || coverUrl) {
      const chosen = assetId
        ? assets.find((a) => a.id === assetId)
        : coverOptions(target).find((c) => c.url === coverUrl);
      if (!chosen?.url || !['image', 'video'].includes(chosen.type)) throw Error('请选择可用的封面');
      updated.projectCover = { url: chosen.url, type: chosen.type };
    } else delete updated.projectCover;
    if (id === currentId) active = updated;
    else others = others.map((p) => (p === target ? updated : p));
  } else throw Error('无效的项目操作');

  store.db = { ...db, project: active, otherProjects: others, projectTrash: trash, assets };
  try {
    store.save();
  } catch (error) {
    store.db = db;
    throw error;
  }
  return active;
}
