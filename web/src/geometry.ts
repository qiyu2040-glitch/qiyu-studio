type Point = {x:number,y:number}
type Box = Point & {id:string,width:number,height:number,lockedPosition?:boolean}

// Treat each row as a unit so avoiding a fixed card preserves alignment.
export function clearFixed(nodes:Box[], positions:Map<string,Point>, byColumn=false){
  const fixed=nodes.filter(n=>n.lockedPosition||!positions.has(n.id))
  for(const n of fixed) positions.delete(n.id)
  if(!fixed.length)return
  const rows=new Map<number,Box[]>()
  for(const n of nodes){
    const p=positions.get(n.id)
    if(!p)continue
    const key=byColumn?p.x:p.y
    if(!rows.has(key))rows.set(key,[])
    rows.get(key)!.push(n)
  }
  const blocks=[...fixed].sort((a,b)=>a.y-b.y)
  let bottom=-Infinity
  for(const [,row] of [...rows].sort(([a],[b])=>a-b)){
    if(byColumn)bottom=-Infinity
    for(const group of byColumn?row.sort((a,b)=>positions.get(a.id)!.y-positions.get(b.id)!.y).map(n=>[n]):[row]){
      let y=Math.max(bottom,positions.get(group[0].id)!.y)
      for(const b of blocks){
        if(group.some(n=>{
          const x=positions.get(n.id)!.x
          return x<b.x+b.width+32&&x+n.width+32>b.x&&y<b.y+b.height+72&&y+n.height+72>b.y
        }))y=b.y+b.height+72
      }
      for(const n of group)positions.get(n.id)!.y=y
      bottom=y+Math.max(...group.map(n=>n.height))+72
    }
  }
}

// A single path is shared by the glow, hit area and visible stroke.
type Cubic = [Point, Point, Point, Point]
const mid = (a:Point,b:Point):Point=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
const command = ([,a,b,c]:Cubic)=>`C ${a.x} ${a.y}, ${b.x} ${b.y}, ${c.x} ${c.y}`
function directCurve(x:number,y:number,end:number,finish:number):Cubic {
  const span=end-x, rise=Math.abs(finish-y)
  // Keep the reference S shape on diagonals. Limit the handles when the
  // ports face away from one another, and bow gently on the same row.
  const dx=Math.max(Math.min(48,rise*.3),span>=0 ? span*.48 : Math.min(400,-span*.4))
  const lift=span>=0
    ? Math.min(22,span*.1)*Math.max(0,1-rise/40)**2
    : Math.min(208,-span*.4)
  return [{x,y},{x:x+dx,y:y-lift},{x:end-dx,y:finish-lift},{x:end,y:finish}]
}

function curvePath(curve:Cubic) {
  return 'M '+curve[0].x+' '+curve[0].y+' '+command(curve)
}

export function previewWire(x:number,y:number,end:number,finish:number){
  return curvePath(directCurve(x,y,end,finish))
}

// Marquee selection follows the displayed curve, including its bow on aligned ports.
// Reject disjoint control hulls before subdividing, including on reverse wires.
type Cover = {left:number, top:number, right:number, bottom:number}
function curveHitsRect([a,b,c,d]:Cubic, left:number, top:number, right:number, bottom:number, depth:number, covers:Cover[]):boolean {
  const x1=Math.max(left,Math.min(a.x,b.x,c.x,d.x)), x2=Math.min(right,Math.max(a.x,b.x,c.x,d.x))
  const y1=Math.max(top,Math.min(a.y,b.y,c.y,d.y)), y2=Math.min(bottom,Math.max(a.y,b.y,c.y,d.y))
  if(x1>x2 || y1>y2)return false
  // A marquee can cross a node in wire-only mode. Ignore the covered portion
  // without dropping the rest of a partially visible connection.
  for(const box of covers){
    if(x1>=box.left && x2<=box.right && y1>=box.top && y2<=box.bottom)return false
  }
  if(depth===0 || (!covers.length && ((a.x>left && a.x<right && a.y>top && a.y<bottom) ||
     (d.x>left && d.x<right && d.y>top && d.y<bottom))))return true
  const ab=mid(a,b),bc=mid(b,c),cd=mid(c,d)
  const l=mid(ab,bc),r=mid(bc,cd),m=mid(l,r)
  return curveHitsRect([a,ab,l,m],left,top,right,bottom,depth-1,covers) ||
    curveHitsRect([m,r,cd,d],left,top,right,bottom,depth-1,covers)
}

export function wireIntersectsRect(wire:ReturnType<typeof canvasWire>, min:Point, max:Point, padding=1, covers:Cover[]=[]){
  return wire.curves.some(c=>curveHitsRect(c,min.x-padding,min.y-padding,max.x+padding,max.y+padding,18,covers))
}

// Keep the existing caller signature, but never route around intervening cards.
// The card layer covers the wire. Moving a third card must not move the path.
export function canvasWire(_nodes:Box[],src:Box,dst:Box){
  const x=src.x+src.width+6, y=src.y+24+src.height/2
  const end=dst.x-6, finish=dst.y+24+dst.height/2
  const curve=directCurve(x,y,end,finish)
  const [a,b,c,d]=curve
  return {curves:[curve],d:curvePath(curve),mx:(x+end)/2,my:(a.y+3*b.y+3*c.y+d.y)/8}
}
