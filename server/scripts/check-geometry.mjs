// Node 22.18+ with built-in TypeScript stripping
import assert from 'node:assert/strict'
import {clearFixed,wireLane,wireRoute} from '../../web/src/geometry.ts'
const box=(id,x,y,width=200,height=200)=>({id:String(id),x,y,width,height})
for(const byColumn of [false,true]){
  const nodes=Array.from({length:100},(_,i)=>({...box(i,i%10*420,Math.floor(i/10)*580,150+i%4*70,100+i%6*80),lockedPosition:i%11===0}))
  const p=new Map(nodes.map((n,i)=>[n.id,{x:i%10*420,y:Math.floor(i/10)*580}]))
  nodes.push(box('outside',0,570,820,600))
  for(const n of nodes)if(n.lockedPosition)n.x+=205
  clearFixed(nodes,p,byColumn)
  const output=nodes.map(n=>({...n,...p.get(n.id)}))
  for(const a of output){
    if(a.lockedPosition||a.id==='outside')assert(!p.has(a.id))
    else for(const b of output)if(a!==b)assert(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height+24<=b.y||b.y+b.height+24<=a.y)
  }
}
const a=box('a',0,0), b=box('b',900,0), c=box('c',430,-120,260,660)
assert.equal(wireLane([a,b],a,b),undefined)
for(const [src,dst] of [[a,b],[b,a]]){
  const y=wireLane([a,b,c],src,dst)
  assert(y< -120||y>564)
}
const next=box('next',0,300)
const y=wireLane([a,b,next],b,next)
assert(y>224&&y<300)
console.log('PASS 100 mixed nodes, locks, external obstacle, forward/reverse and row wrap')

for(let i=0;i<24;i++){
  const obstacles=[a,b,c,box('top',190,-200,100+i,100),box('bottom',190,260,100+i,100)]
  const route=wireRoute(obstacles,a,b)
  assert(route && route.left>290+i)
  const points=[[206,124],[route.left,124],[route.left,route.lane],[route.right,route.lane],[route.right,124],[894,124]]
  for(const n of obstacles)for(let k=1;k<points.length;k++){
    const [x,y]=points[k-1],[u,v]=points[k]
    assert(Math.max(x,u)<=n.x||Math.min(x,u)>=n.x+n.width||Math.max(y,v)<=n.y||Math.min(y,v)>=n.y+n.height+24)
  }
}
console.log('PASS 24 blocked port layouts')
