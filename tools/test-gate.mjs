import assert from 'node:assert/strict';
import {PeopleTracker,gateBand,fitGate} from '../tracker.mjs';

const gate=(y=.5)=>({mode:'line',a:{x:.05,y},b:{x:.95,y}});
const point=(x,y)=>({x,y});
const feet=(y,x=.35)=>({score:.95,x:x-.055,y:y-.94*.28,w:.11,h:.28});
const head=(y,x=.35)=>({score:.95,x:x-.04,y:y-.04,w:.08,h:.08,head:true});
const counts=t=>[t.forward,t.backward];
let total=0;
function check(name,t,into,out){
  assert.deepEqual(counts(t),[into,out],name);
  assert.equal(t.total,into+out,name+' total');
  total++;
}
function path(...ys){
  const steps=[ys[0]];
  for(let i=1;i<ys.length;i++){
    const a=ys[i-1],b=ys[i],n=Math.max(1,Math.ceil(Math.abs(a-b)/.01999));
    for(let j=1;j<=n;j++)steps.push(a+(b-a)*j/n);
  }
  return steps;
}
function run(frames,config=gate(),dt=100){
  const t=new PeopleTracker(config);
  for(const [i,d] of frames.entries())t.update(d,i*dt);
  return t;
}
const cases=[
  ['line jitter',path(.36,.49,.51,.49,.51,.49,.51,.44,.38),0,0],
  ['near turnaround',path(.35,.53,.36),0,0],
  ['three oscillations',path(.36,.54,.46,.54,.46,.54,.46,.35),0,0],
  ['pass then hover',path(.36,.68,.46,.54,.46,.54,.64),1,0],
  ['pass then shuffle across both edges',path(.34,.585,.415,.585,.415,.585,.69),1,0],
  ['one-frame overshoot',path(.34,.555,.35),0,0],
  ['walk through',path(.35,.68),1,0],
  ['return',path(.35,.7,.35),1,1],
  ['return and enter',path(.35,.7,.35,.7),2,1],
  ['new track born in band',path(.51,.415,.575,.415,.575,.7),0,0],
  ['new track re-arms after leaving',path(.51,.42,.61,.35),0,1],
];
for(const [name,points,into,out] of cases){
  for(const box of [feet,head]){
    const t=run(points.map(y=>[box(y)]));
    check(name,t,into,out);
    assert.equal(t.nextId,2,name+' should retain its ID');
  }
}
const walk=path(.34,.69);
const follow=run([...walk,null].map((y,i)=>[
  ...(y==null?[]:[feet(y)]),...(i?[feet(walk[i-1],.52)]:[])
]));
check('followers one frame apart',follow,2,0);
check('opposite directions',run(walk.map(y=>[feet(y),feet(1-y,.53)])),1,1);
check('绕过端点',run(walk.map(y=>[feet(y,.98)])),0,0);
check('reversed',run(walk.map(y=>[feet(y)]),{mode:'line',a:gate().b,b:gate().a}),0,1);
check('rotated',run(walk.map(x=>[feet(.55,x)]),{mode:'line',a:point(.5,.09),b:point(.5,.91)}),0,1);
check('diagonal',run(walk.map(y=>[feet(y,.5)]),{mode:'line',a:point(.1,.1),b:point(.9,.9)}),1,0);
check('empty gate',run(walk.map(y=>[feet(y)]),{mode:'line',a:point(.5,.5),b:point(.5,.5)}),0,0);
check('sparse chord through whole band',run([[feet(.37)],[feet(.63)]],gate(),500),1,0);
const narrow={mode:'line',a:point(.4,.5),b:point(.6,.5)};
const corner=run([[feet(.38,.32)],[feet(.62,.53)]],narrow,500);
assert.equal(corner.nextId,2,'endpoint clipping must be verified on a single track');
check('sparse chord cuts off corner',corner,0,0);
check('sparse chord intersects both edges',run([[feet(.38,.395)],[feet(.62,.605)]],narrow,500),1,0);
check('walk into band around an endpoint',run([
  [feet(.37,.31)],[feet(.49,.35)],[feet(.50,.46)],[feet(.58,.47)],[feet(.68,.47)]
],narrow),0,0);
check('short occlusion',run([[feet(.38)],[feet(.44)],[],[],[feet(.58)],[feet(.64)]]),1,0);
check('long occlusion',run([[feet(.33)],[feet(.43)],...Array.from({length:16},()=>[]),[feet(.61)]]),0,0);
const near=gateBand(gate(.92));
assert(near.halfWidth>0 && near.halfWidth<.05);
assert(near.positive.a.y<1 && near.negative.a.y<.92);
assert(Math.abs(gateBand(gate()).positive.a.y-.55)<1e-8);
assert(Math.abs(gateBand(gate()).negative.a.y-.45)<1e-8);
assert.equal(gateBand({a:point(.1,.1),b:point(.1,.1)}),null);
check('edge gate',run(path(.84,.96).map(y=>[head(y)]),gate(.92)),1,0);

// Guard the two confirmations along the normal, without shrinking the
// usable length of a full-width horizontal or full-height vertical gate.
for(const y of [.08,.48,.5,.75,.92]){
  const original=gate(y);
  assert.equal(fitGate(original),original);
}
const horizontal=fitGate({a:point(1,1),b:point(0,1)});
assert.deepEqual(horizontal,{a:point(1,.92),b:point(0,.92)});
const vertical=fitGate({a:point(0,0),b:point(0,1)});
assert.deepEqual(vertical,{a:point(.08,0),b:point(.08,1)});
check('corrected bottom, reversed',run(path(.81,.96).map(y=>[head(y)]),{...horizontal,mode:'line'}),0,1);
check('corrected left, both ways',run(path(.16,.04,.16).map(x=>[head(.5,x)]),{...vertical,mode:'line'}),1,1);
let geometry=0;
const coords=[0,.01,.08,.23,.5,.75,.92,.99,1];
const points=coords.flatMap(x=>coords.map(y=>point(x,y)));
for(const a of points)for(const b of points){
  if(a===b)continue;
  const raw={a,b},fixed=fitGate(raw),reverse=fitGate({a:b,b:a});
  const prev=gateBand(raw),band=gateBand(fixed);
  assert.equal(fitGate(fixed),fixed);
  assert.deepEqual(reverse,{a:fixed.b,b:fixed.a});
  assert(Math.hypot(prev.nx-band.nx,prev.ny-band.ny)<1e-12);
  for(const p of [fixed.a,fixed.b]){
    assert(Math.min(p.x,1-p.x)+1e-10>=2*band.halfWidth*Math.abs(band.nx));
    assert(Math.min(p.y,1-p.y)+1e-10>=2*band.halfWidth*Math.abs(band.ny));
  }
  geometry++;
}
console.log('PASS',geometry,'gate placements, direction and re-arm margins');

// A split before, between, or after confirmation frames must not duplicate or drop an event.
const multi=path(.36,.585,.415,.585,.415,.585,.68,.35);
for(let cut=1;cut<multi.length;cut++){
  const t=new PeopleTracker(gate());
  let first;
  for(const [i,y] of multi.entries()){
    if(i===cut){first=counts(t);t.nextWindow()}
    t.update([feet(y)],i*100);
  }
  assert.deepEqual([first[0]+t.forward,first[1]+t.backward],[1,1],'bad split '+cut);
}
const held=new PeopleTracker(gate());
for(const [i,y] of [.39,.48,.56].entries())held.update([feet(y)],i*100);
check('pending at end of interval',held,0,0);
held.nextWindow();
held.update([feet(.57)],300);
check('confirm in next interval',held,1,0);
held.clearTracks();
held.update([feet(.42)],400);
check('no stale crossing after pause',held,1,0);
const area=run([[feet(.55)],[feet(.56)]],{mode:'area',a:point(.25,.35),b:point(.7,.75)});
assert.deepEqual([area.total,area.current,area.peak],[1,1,1]);
area.nextWindow();
area.update([feet(.54)],200);
assert.deepEqual([area.total,area.current,area.peak],[1,1,1]);
console.log('PASS',total,'line scenarios,',multi.length-1,'interval boundaries, geometry and area controls');
