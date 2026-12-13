import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import {similar} from '../src/studioV2.js'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
const gallery=process.argv.includes('--gallery')
const base=gallery?fileURLToPath(new URL('../data/gallery/',import.meta.url)):fileURLToPath(new URL('../../web/public/plaza/',import.meta.url))
const root=fs.mkdtempSync(path.join(os.tmpdir(),'qy-similarity-'))
const inputs=gallery?Array.from({length:128},(_,i)=>{
 const sub=(i*2).toString(16).padStart(2,'0')
 return fs.readdirSync(path.join(base,sub)).find(f=>f.endsWith('.webp'))
}).filter(Boolean):fs.readdirSync(base).filter(f=>f.endsWith('.webp'))
assert(inputs.length>0)
const source=f=>path.join(base,gallery?f.slice(0,2):'',f)
const assets=[]
const store={resolveMediaPath:url=>url.endsWith('.webp') ? source(path.basename(url)) : path.join(root,path.basename(url))}
try{
for (const f of inputs){
  await sharp(source(f)).flatten({background:"#141414"}).resize(gallery?220:160).jpeg({quality:gallery?68:76}).toFile(path.join(root,f+'.jpg'))
  for (const id of [f,f+'.jpg'])assets.push({type:'image',id,url:'/media/'+id})
}
const {pairs,skipped}=await similar(store,assets)
const same=pairs.filter(([a,b])=>a+'.jpg'===b)
console.log({inputs:inputs.length,correct:same.length,skipped,otherCandidates:pairs.length-same.length})


assert.equal(skipped,0)
assert.equal(same.length,inputs.length)
if(!gallery)assert.equal(same.length,pairs.length)
}finally{fs.rmSync(root,{force:true,recursive:true})}
