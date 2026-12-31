import { useEffect, useRef } from 'react';
import { findOpenCanvasSpot, useStudioStore, type HistorySnapshot } from '../store/studioStore';
import type { CanvasNode } from '../types/canvas';

const mime = 'application/x-qiyu-canvas-selection';

export function editingText(target: EventTarget | null) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || !!target.closest('input,textarea,select,[role="textbox"]'));
}

export function overlayOpen() {
  return Array.from(document.querySelectorAll<HTMLElement>(
    'dialog[open], .fixed.inset-0:not(.pointer-events-none):not(dialog)'
  )).some(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');
}

export function nodeBounds(nodes: CanvasNode[]) {
  const x = Math.min(...nodes.map(n => n.x)), y = Math.min(...nodes.map(n => n.y));
  const width = Math.max(...nodes.map(n => n.x + n.width)) - x;
  const height = Math.max(...nodes.map(n => n.y + n.height)) - y;
  return { x, y, width, height };
}

// Keep the top bar, left rail and floating prompt clear of the selected nodes.
export function revealSelection(fit: boolean) {
  const s = useStudioStore.getState();
  const selected = new Set(s.selectedNodeIds);
  const picked = s.nodes.filter(n => selected.has(n.id));
  if (!picked.length) return;
  const {x,y,width,height} = nodeBounds(picked);
  const left = Math.min(innerWidth * 0.42, document.querySelector('[data-sidebar-drawer]')?.getBoundingClientRect().right || 96);
  const top = 112, right = innerWidth - 48, bottom = innerHeight - 120;
  const scale = Math.max(0.2, Math.min(fit ? 1.25 : s.zoom, (right-left)/width, (bottom-top)/height));
  const place = (a:number, b:number, pan:number, start:number, size:number) => {
    if (fit || size*scale > b-a) return (a+b)/2 - (start+size/2)*scale;
    return Math.max(a-start*scale, Math.min(b-(start+size)*scale, pan));
  };
  s.setViewport(place(left,right,s.panX,x,width), place(top,bottom,s.panY,y,height), scale);
}

type ClipboardSelection = { marker: string; projectId: string; source: HistorySnapshot };

export function useCanvasClipboard(
  paused: boolean,
  importImages: (files: File[], x:number, y:number) => Promise<void>
) {
  const buffer = useRef<ClipboardSelection | null>(null);
  const pointer = useRef<{x:number; y:number} | null>(null);
  const ingest = useRef(importImages);
  useEffect(() => { ingest.current = importImages; }, [importImages]);

  useEffect(() => {
    if (paused) return;
    const move = (e: MouseEvent) => { pointer.current = {x:e.clientX, y:e.clientY}; };
    const leave = () => { pointer.current = null; };
    const skip = (e: ClipboardEvent) => e.defaultPrevented || document.fullscreenElement ||
      editingText(e.target) || editingText(document.activeElement) || overlayOpen() ||
      !!window.getSelection()?.toString();
    const copy = (e: ClipboardEvent) => {
      if (!e.clipboardData || skip(e)) return;
      const s = useStudioStore.getState();
      const selected = new Set(s.selectedNodeIds);
      const nodes = s.nodes.filter(n => selected.has(n.id));
      if (!nodes.length) return;
      const excludesInputs = s.edges.some(edge => !selected.has(edge.sourceId) && selected.has(edge.targetId));
      const source = {
        nodes,
        edges: s.edges.filter(edge => selected.has(edge.sourceId) && selected.has(edge.targetId)),
        groups: s.groups.filter(g => g.nodeIds.every(id => selected.has(id))),
      };
      // Only an opaque handle goes on the OS clipboard. Prompts, media and node data stay here.
      const marker = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      buffer.current = { marker, projectId:s.projectId, source:JSON.parse(JSON.stringify(source)) };
      e.clipboardData.setData(mime, marker);
      e.preventDefault();
      s.pushToast('已复制 ' + nodes.length + ' 个节点' + (excludesInputs ? '，未选中的上游不会一起复制' : '，移到空白处按 Ctrl+V 粘贴'), 'success');
    };
    const paste = (e: ClipboardEvent) => {
      const data = e.clipboardData;
      if (!data || skip(e)) return;
      const s = useStudioStore.getState();
      const p = pointer.current ?? {x:innerWidth/2, y:innerHeight/2};
      const cx = (p.x-s.panX)/s.zoom, cy = (p.y-s.panY)/s.zoom;
      const marker = data.getData(mime);
      if (!marker) {
        if (data.getData('text/plain') && data.types.includes('text/html')) return;
        const images = Array.from(data.files).filter(f => /^image\/(png|jpeg|webp|gif)$/i.test(f.type));
        if (images.length) {
          e.preventDefault();
          void ingest.current(images,cx,cy);
        }
        return;
      }
      e.preventDefault();
      const clip = buffer.current;
      if (!clip || marker !== clip.marker || s.projectId !== clip.projectId) {
        s.pushToast('请在当前项目重新复制节点，再粘贴', 'info');
        return;
      }
      const {source} = clip;
      const box = nodeBounds(source.nodes);
      const under = s.nodes.find(n => cx>=n.x && cx<=n.x+n.width && cy>=n.y && cy<=n.y+n.height);
      const [x,y] = findOpenCanvasSpot(s.nodes, under ? under.x+under.width+56 : cx-box.width/2,
        under ? under.y : cy-box.height/2, box.width, box.height, 52);
      s.duplicateNodes(source.nodes.map(n => n.id), {source, offset:{x:x-box.x,y:y-box.y}});
      revealSelection(false);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('blur', leave);
    window.addEventListener('copy', copy);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('blur', leave);
      window.removeEventListener('copy', copy);
      window.removeEventListener('paste', paste);
    };
  }, [paused]);
}
