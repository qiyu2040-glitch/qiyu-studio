import type { CanvasNode } from '../types/canvas';
export function shotTags(node:CanvasNode,nodes:CanvasNode[]){
 const script=nodes.find(s=>s.id===(node.shotLink?.script||node.scriptOwner));
 const shot=script?.scriptData?.shots.find(s=>s.id===(node.shotLink?.shot||node.draftShot));
 if(!shot)return;
 return [script?.title,shot.location,shot.arc,shot.character,'第'+shot.shotNumber+'镜'].filter(Boolean).join(' · ');
}
