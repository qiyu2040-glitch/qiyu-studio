import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useStudioStore } from '../store/studioStore';
import type { CanvasNode } from '../types/canvas';
import { nodeBounds } from './useCanvasClipboard';

type Guide = { axis:'x'|'y'; at:number; start:number; length:number };
type Box = ReturnType<typeof nodeBounds>;

function alignment(box: Box, others: CanvasNode[], axis: Guide['axis'], z: number) {
  const horizontal = axis === 'x';
  const size = horizontal ? 'width' : 'height';
  const other = horizontal ? 'y' : 'x';
  const breadth = horizontal ? 'height' : 'width';
  let delta = 0, best = 5 / z, guide:Guide | undefined;
  for (const n of others) {
    if (n[other] > box[other]+box[breadth]+600/z || box[other] > n[other]+n[breadth]+600/z) continue;
    for (const fraction of [0, 0.5, 1]) {
      const at = n[axis]+n[size]*fraction;
      const d = at-(box[axis]+box[size]*fraction);
      if (Math.abs(d) >= best) continue;
      best = Math.abs(d);
      delta = d;
      const start = Math.min(n[other],box[other])-10/z;
      const end = Math.max(n[other]+n[breadth],box[other]+box[breadth])+10/z;
      guide = {axis,at,start,length:end-start};
    }
  }
  return {delta, guide};
}

export function useNodeDrag(suspended: boolean) {
  const [guides, setGuides] = useState<Guide[]>([]);
  const cancel = useRef<(() => void) | null>(null);
  const canvasId = useStudioStore(s => s.activeCanvasId);
  useEffect(() => () => cancel.current?.(), [suspended,canvasId]);

  function begin(e:MouseEvent, ids:string[]) {
    cancel.current?.();
    if (!ids.length || e.button !== 0 || suspended) return;
    const s = useStudioStore.getState();
    const copy = e.ctrlKey || e.metaKey;
    const selected = new Set(ids);
    const moving = s.nodes.filter(n => selected.has(n.id) && (copy || !n.lockedPosition));
    if (!moving.length) return;
    const origin = nodeBounds(moving);
    const others = copy ? s.nodes : s.nodes.filter(n => !selected.has(n.id));
    const x0 = e.clientX, y0 = e.clientY;
    const worldX = (x0-s.panX)/s.zoom, worldY = (y0-s.panY)/s.zoom;
    let targets = moving.map(n => n.id);
    let started = false, lastX = 0, lastY = 0;
    let x = x0, y = y0, free = e.altKey, frame = 0, lastTime = 0;

    function stop() {
      cancelAnimationFrame(frame);
      cancel.current = null;
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', stop, true);
      window.removeEventListener('blur', stop);
      document.removeEventListener('mouseleave', stop);
      setGuides(old => old.length ? [] : old);
    }

    function draw() {
      const now = useStudioStore.getState();
      if (now.activeCanvasId !== s.activeCanvasId || now.projectId !== s.projectId) return stop();
      // Recompute from the press, not the last snapped position. This avoids sticky guides.
      let dx = (x-now.panX)/now.zoom-worldX;
      let dy = (y-now.panY)/now.zoom-worldY;
      const next:Guide[] = [];
      if (now.snapToGrid && !free) {
        const box = {...origin,x:origin.x+dx,y:origin.y+dy};
        const ax = alignment(box,others,'x',now.zoom);
        const ay = alignment(box,others,'y',now.zoom);
        dx += ax.delta;
        dy += ay.delta;
        if (ax.guide) next.push(ax.guide);
        if (ay.guide) next.push(ay.guide);
      }
      setGuides(old => old.length || next.length ? next : old);
      if (lastX !== dx || lastY !== dy) now.moveNodes(targets,dx-lastX,dy-lastY);
      lastX = dx;
      lastY = dy;
    }

    function speed(pos:number, min:number, max:number) {
      return Math.max(-1,Math.min(1,Math.max(0,(min+30-pos)/30)-Math.max(0,(pos-max+30)/30)));
    }
    function scroll(t:number) {
      frame = 0;
      const vx = speed(x,56,innerWidth), vy = speed(y,48,innerHeight);
      if (!vx && !vy) return;
      const cur = useStudioStore.getState();
      const step = Math.min(32,Math.max(0,t-lastTime))*0.46;
      lastTime = t;
      cur.setViewport(cur.panX+vx*step,cur.panY+vy*step,cur.zoom);
      draw();
      if (cancel.current) frame = requestAnimationFrame(scroll);
    }
    function move(ev:globalThis.MouseEvent) {
      if (!(ev.buttons & 1)) return stop();
      x = ev.clientX;
      y = ev.clientY;
      free = ev.altKey;
      if (!started) {
        if (Math.hypot(x-x0,y-y0)<(copy ? 8 : 4)) return;
        started = true;
        if (copy) {
          s.duplicateNodes(ids,{offset:{x:0,y:0},drag:true});
          targets = useStudioStore.getState().selectedNodeIds;
        } else {
          s.selectNodes(ids);
          s.pushHistory();
        }
      }
      draw();
      if (!frame && cancel.current && (x<86 || x>innerWidth-30 || y<78 || y>innerHeight-30)) {
        lastTime = performance.now();
        frame = requestAnimationFrame(scroll);
      }
    }
    cancel.current = stop;
    window.addEventListener('mousemove',move,true);
    window.addEventListener('mouseup',stop,true);
    window.addEventListener('blur',stop);
    document.addEventListener('mouseleave',stop);
  }

  return { begin, guides };
}
