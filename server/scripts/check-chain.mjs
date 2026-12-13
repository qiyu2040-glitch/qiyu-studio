import assert from 'node:assert/strict'
import {resolveChainInputs} from '../src/chainInputs.js'
const A={id:'a',kind:'image',url:'a.png'}
const B={id:'b',kind:'image',url:'b.png'}
const V={id:'v',kind:'video',url:'v.mp4',lastFrameUrl:'v.png'}
for(const pair of [[A,B],[B,A],[V,A],[B,V]])for(const mask of [0,1,2,3]){
 const deps=pair.filter((x,i)=>mask&(1<<i)).map(x=>x.id)
 const spec={mode:'flf2v',chainInputs:pair.map(x=>deps.includes(x.id)?{id:x.id}:x),dependsOnNodeIds:deps}
 resolveChainInputs(spec,id=>{assert(deps.includes(id));return pair.find(x=>x.id===id)})
 const frames=pair.map(x=>x.lastFrameUrl||x.url)
 assert.deepEqual([spec.firstFrameUrl,spec.lastFrameUrl],frames)
 assert.deepEqual(spec.refImageUrls,frames)
 assert(!spec.dependsOnNodeIds && !spec.chainInputs)
}
const up={mode:'upscale_relayvsr',kind:'video',chainInputs:[V],sourceMediaUrl:'wrong.mp4'}
resolveChainInputs(up)
assert.equal(up.sourceMediaUrl,V.url)
const pins={mode:'flf2v',chainInputs:[A,B],framePins:[{role:'first',url:'fixed.png'}]}
resolveChainInputs(pins)
assert.equal(pins.firstFrameUrl,'fixed.png')
assert.equal(pins.lastFrameUrl,B.url)
assert.throws(()=>resolveChainInputs({chainInputs:[A],dependsOnNodeIds:['a']},()=>null),/上游/)
assert.throws(()=>resolveChainInputs({chainInputs:[{...V,lastFrameUrl:null}],mode:'i2v'}),/尾帧/)
console.log('PASS 16 mixed version orders, video upscale, pins and unavailable sources')
