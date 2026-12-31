// node server/scripts/check-project-overview.mjs
// A deliberately in-memory store: no real project, configuration or model files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { AssetStore } from '../src/assetStore.js';
import { assetLocations, coverOptions } from '../src/projectCatalog.js';

const image = { id: 'hero', kind: 'image', title: '角色', mediaUrl: '/media/hero.jpg' };
const legacy = { projectName: '旧项目', nodes: [image], edges: [], groups: [] };
function fixture() {
  const store = Object.create(AssetStore.prototype);
  const clip = {
    id: 'clip',
    kind: 'video',
    title: '分镜',
    mediaUrl: '/media/clip.mp4',
    versions: [{ job: 'j1', url: '/media/old.mp4' }],
    pinnedRefUrls: [{ url: image.mediaUrl }],
  };
  const other = {
    projectId: 'two',
    projectName: '短片',
    activeCanvasId: 'a',
    canvases: [
      { id: 'a', name: '定妆', nodes: [] },
      { id: 'b', name: '预告', nodes: [clip] },
    ],
  };
  store.db = {
    project: structuredClone(legacy),
    otherProjects: [other],
    assets: [
      { id: 'x', url: image.mediaUrl, type: 'image', projectName: '旧项目' },
      { id: 'y', url: '/media/old.mp4', type: 'video', projectId: 'two', recipeId: 'j1' },
    ],
  };
  store.save = () => {};
  return store;
}
test('flat projects and multi-page counts, search names and covers', () => {
  const s = fixture(),
    [a, b] = s.listProjects();
  assert.deepEqual([a.id, a.count, a.nodeCount, a.cover.url], ['legacy', 1, 1, image.mediaUrl]);
  assert.deepEqual([b.count, b.nodeCount, b.cover.type, b.canvasNames], [2, 1, 'video', ['定妆', '预告']]);
  assert.equal(coverOptions(s.db.otherProjects[0])[0].url, b.cover.url);
  assert.deepEqual(s.db.project, legacy);
});
test('creation preserves the entire previous project; a stale client cannot overwrite it', () => {
  const s = fixture();
  const created = s.changeProject({ action: 'create', name: '独立项目', currentId: 'legacy' });
  assert.equal(created.canvases.length, 1);
  assert.equal(created.canvases[0].nodes.length, 0);
  assert.equal(s.listProjects().length, 3);
  assert.throws(() => s.saveProject({ projectId: 'legacy' }));
  assert.throws(() => s.changeProject({ action: 'trash', currentId: 'legacy', ids: ['two'] }));
  assert.throws(() => s.changeProject({ action: 'create', currentId: created.projectId, name: '短片' }));
  s.changeProject({ action: 'switch', id: 'legacy', currentId: created.projectId });
  assert.deepEqual(s.getProject().nodes, legacy.nodes);
});
test('origin, version and cross-project references remain distinct', () => {
  const s = fixture();
  assert.deepEqual(
    assetLocations(s, 'x').map((l) => [l.projectId, l.canvasId, l.generated]),
    [
      ['legacy', 'canvas-1', false],
      ['two', 'b', false],
    ],
  );
  assert.equal(assetLocations(s, 'y')[0].generated, true);
  s.db.assets.push({
    id: 'z',
    url: '/media/extra.png',
    sourceNodeId: 'clip',
    sourceCanvasId: 'b',
    projectId: 'two',
  });
  assert.equal(assetLocations(s, 'z')[0].nodeId, 'clip');
});
test('manual cover survives a canvas save, reset and rename preserve legacy assets', () => {
  const s = fixture(),
    base = { currentId: 'legacy', id: 'legacy' };
  s.changeProject({ ...base, action: 'cover', assetId: 'y' });
  s.saveProject(legacy);
  assert.equal(s.listProjects()[0].cover.url, '/media/old.mp4');
  s.changeProject({ ...base, action: 'cover' });
  assert.equal(s.listProjects()[0].cover.url, image.mediaUrl);
  s.changeProject({ ...base, action: 'rename', name: '正式项目' });
  assert.equal(s.db.assets[0].projectId, 'legacy');
  assert.equal(s.db.assets[0].projectName, '正式项目');
});
test('batch trash is atomic, does not drop older items, and restoring never overwrites names', () => {
  const s = fixture();
  s.db.projectTrash = Array.from({ length: 10 }, (_, i) => ({ projectId: 'old' + i, projectName: '归档' + i }));
  assert.throws(() => s.changeProject({ action: 'trash', currentId: 'legacy', ids: ['two', 'unknown'] }));
  assert.equal(s.listProjects().length, 2);
  s.changeProject({ action: 'trash', currentId: 'legacy', ids: ['legacy', 'two'] });
  assert.equal(s.db.projectTrash.length, 12);
  assert.equal(s.listProjects().length, 1);
  const currentId = s.currentProjectId();
  s.changeProject({ action: 'rename', id: currentId, currentId, name: '短片' });
  s.changeProject({ action: 'restore', currentId, ids: ['two', 'legacy'] });
  assert.equal(s.currentProjectId(), currentId);
  assert.equal(s.listProjects().find((p) => p.id === 'two').name, '短片 · 恢复 1');
  assert.equal(s.db.projectTrash.length, 10);
  assert.equal(s.db.assets.length, 2);
});
test('purge only confirmed trash generations, with no effect on new items, live projects or assets', () => {
  const s = fixture();
  const run = purgeItems => s.changeProject({ currentId:'legacy', action:'purgeTrash', purgeItems });
  s.changeProject({ currentId:'legacy', action:'trash', ids:['two'] });
  const entry = { id:'two', deletedAt:s.db.projectTrash[0].deletedAt };
  s.db.projectTrash.push({projectId:'old',projectName:'旧记录'});
  const before = structuredClone(s.db);
  for (const request of [[], undefined, [entry,entry], [{id:'two'}], [{...entry,deletedAt:'stale'}],
    [entry,{id:'legacy',deletedAt:null}], [entry,{id:'missing',deletedAt:null}]]) {
    assert.throws(()=>run(request));
    assert.deepEqual(s.db,before);
  }
  s.save = () => { throw Error('写入失败'); };
  assert.throws(()=>run([entry]),/写入失败/);
  assert.deepEqual(s.db,before);
  s.save = () => {};
  run([entry]);
  assert.deepEqual(s.db,{...before,projectTrash:[before.projectTrash[1]]});
  assert.throws(()=>run([entry]));
  s.db.projectTrash.unshift({projectId:'new',deletedAt:'today'});
  run([{id:'old',deletedAt:null},{id:'new',deletedAt:'today'}]);
  assert.deepEqual(s.db,{...before,projectTrash:[]});
});

test('write failure rolls back the active project, recycle bin and asset registry', () => {
  for (const op of [
    { action: 'rename', id: 'legacy', name: '更名' },
    { action: 'trash', ids: ['legacy', 'two'] },
    { action: 'switch', id: 'two' },
  ]) {
    const s = fixture(),
      before = structuredClone(s.db);
    s.save = () => {
      throw Error('模拟写入失败');
    };
    assert.throws(() => s.changeProject({ currentId: 'legacy', ...op }), /模拟写入失败/);
    assert.deepEqual(s.db, before);
  }
});

test('blank create name auto-assigns sequential default project names without prompting', () => {
  const s = fixture();
  const p1 = s.changeProject({ action: 'create', currentId: 'legacy', name: '' });
  assert.equal(p1.projectName, '未命名项目');
  const p2 = s.changeProject({ action: 'create', currentId: p1.projectId, name: '   ' });
  assert.equal(p2.projectName, '未命名项目 2');
  const p3 = s.changeProject({ action: 'create', currentId: p2.projectId });
  assert.equal(p3.projectName, '未命名项目 3');
});
