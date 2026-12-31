// Node 22.18+ with built-in TypeScript stripping
import assert from 'node:assert/strict'
import {canvasWire,previewWire,clearFixed} from '../../web/src/geometry.ts'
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
console.log('PASS 100 mixed nodes, locks and external obstacle')
const next=box('next',0,300)
for(const [src,dst] of [[a,b],[b,a],[b,next],[a,next]]){
  const expected=previewWire(src.x+src.width+6,src.y+124,dst.x-6,dst.y+124)
  for(let i=0;i<24;i++){
    const cover=box('cover',i*40,-140+10*i,260,660)
    const {d,curves,mx,my}=canvasWire([a,b,c,next,cover],src,dst)
    assert.equal(d,expected)
    assert.equal(curves.length,1)
    assert(!/[HLVQ]|NaN|Infinity/.test(d))
    assert.equal(d.split(' C ').length,2)
    assert(Number.isFinite(mx+my))
    if(src.y===dst.y)assert.notEqual(my,src.y+124)
  }
}
console.log('PASS forward, reverse, aligned and row-wrap wires through 24 moving card layouts')

const refs=[box('1',30,0,312,184),box('2',26,240,312,184),box('3',0,480,312,184)]
const video=box('v',500,170,336,190)
const layout=[...refs,video]
for(const src of refs){
  const path=canvasWire(layout,src,video)
  assert.equal(path.d,previewWire(src.x+318,src.y+116,494,289))
  assert.equal(path.my,(src.y+116+289)/2)
}
for(let dy=-320;dy<=320;dy+=4){
  const src={...refs[2],y:refs[2].y+dy}
  const wire=canvasWire([refs[0],refs[1],src,video],src,video)
  assert.equal(wire.d,previewWire(src.x+318,src.y+116,494,289))
  assert(wire.d.endsWith(', 494 289'))
}
console.log('PASS stacked references, aligned/blocked/reverse ports and 161 drag positions')
