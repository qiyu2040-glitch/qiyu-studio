import {jsonReq} from '../services/api';
import type { CanvasTabPage } from '../types/canvas';

// Keep the original per-project key so canvases deleted in older builds remain available.
export type DeletedCanvas = CanvasTabPage & { deletedAt?: string; binId?:string; nodeCount?:number };
const key = (projectId: string) => 'trash:' + projectId;
let cached:CanvasTrashEntry[]=[];
let revision=0;
export async function refreshCanvasBin(){
  const number=++revision;
  const data=await jsonReq<{entries:CanvasTrashEntry[]}>('/api/canvas-bin',{cache:'no-store'});
  if(number===revision)cached=data.entries;
}
const request=<T,>(body:object)=>jsonReq<T>('/api/canvas-bin',{method:'POST',body:JSON.stringify(body)});
export async function readDeletedPage(projectId:string,entry:DeletedCanvas){
  if(!entry.binId)return entry;
  return (await request<{page:DeletedCanvas}>({action:'read',projectId,binId:entry.binId})).page;
}
export function deletedCanvases(projectId:string){
  return [...cached.filter(x=>x.projectId===projectId).map(x=>x.page),...legacyPages(projectId)];
}
function legacyPages(projectId: string): DeletedCanvas[] {
  try {
    const pages = JSON.parse(localStorage.getItem(key(projectId)) || '[]');
    return Array.isArray(pages) ? pages.filter(p => p?.id && Array.isArray(p.nodes)) : [];
  } catch {
    return [];
  }
}

export async function putDeletedCanvas(projectId:string,page:CanvasTabPage) {
  const entry=await request<CanvasTrashEntry>({action:'archive',projectId,page});
  if(!entry?.page?.binId)throw Error('回收站未确认写入');
  revision++;
  cached=[entry,...cached.filter(r=>r.page.binId!==entry.page.binId)];
  return entry.page;
}

export type CanvasTrashEntry = { projectId: string; page: DeletedCanvas };

// Validate every affected bin before writing any. New deletions made in another
// window after the dialog opened are never part of this operation.
export function prepareCanvasPurge(entries: CanvasTrashEntry[]) {
  const ids=entries.flatMap(e=>e.page.binId?[e.page.binId]:[]);
  const bins = new Map<string, { before: string; pages: DeletedCanvas[] }>();
  const stale = () => Error('画布回收站已变化，请刷新后重新确认');
  for (const {projectId, page} of entries) {
    if(page.binId)continue;
    const name = key(projectId);
    if (!bins.has(name)) {
      const before = localStorage.getItem(name);
      if (!before) throw stale();
      const pages = JSON.parse(before);
      if (!Array.isArray(pages)) throw stale();
      bins.set(name, {before, pages});
    }
    const pages = bins.get(name)!.pages;
    const snapshot = JSON.stringify(page);
    const index = pages.findIndex(p => p?.id === page.id && JSON.stringify(p) === snapshot);
    if (index < 0) throw stale();
    pages.splice(index, 1);
  }
  return async () => {
    if(ids.length){
      await request({action:'purge',ids});
      revision++;
      cached=cached.filter(x=>!ids.includes(x.page.binId||''));
    }
    for (const [name, {before}] of bins) if (localStorage.getItem(name) !== before) throw stale();
    for (const [name, {pages}] of bins) {
      if (pages.length) localStorage.setItem(name, JSON.stringify(pages));
      else localStorage.removeItem(name);
    }
  };
}

export async function forgetDeletedCanvas(projectId: string, item: DeletedCanvas) {
  if(item.binId)return prepareCanvasPurge([{projectId,page:item}])();
  const old: DeletedCanvas[] = JSON.parse(localStorage.getItem(key(projectId)) || '[]');
  const index = old.findIndex(p => p.id === item.id && p.deletedAt === item.deletedAt);
  if (index < 0) return;
  old.splice(index, 1);
  localStorage.setItem(key(projectId), JSON.stringify(old));
}
