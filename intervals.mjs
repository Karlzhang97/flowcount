// The same clock is used for the timer, the log and the CSV. Only a completed
// window advances the offset. A pause never advances the sampling clock.
export function duration(seconds) {
  if (seconds % 3600 === 0) return seconds/3600+' 小时';
  if (seconds % 60 === 0) return seconds/60+' 分钟';
  return (seconds>=60?Math.floor(seconds/60)+' 分 ':'')+seconds%60+' 秒';
}

export function volume(row) {
  return row.mode==='line'?row.total:row.peak;
}

export function totals(rows) {
  const seconds=rows.reduce((s,r)=>s+r.seconds,0);
  const total=rows.reduce((n,r)=>n+(r.total||0),0);
  const peak=rows.reduce((n,r)=>Math.max(n,r.peak||0),0);
  const average=seconds?rows.reduce((s,r)=>s+r.average*r.seconds,0)/seconds:0;
  const forward=rows.reduce((n,r)=>n+(r.forward||0),0);
  const backward=rows.reduce((n,r)=>n+(r.backward||0),0);
  return {seconds,total,peak,forward,backward,average:+average.toFixed(1)};
}

export const partial=row=>row.timer==='down'&&row.seconds<row.target;

function zoneKey(zone){
  return zone?.replace(/\d+\.\d+/g,n=>Number(n).toFixed(4));
}
export function comparable(r,other){
  return !!r.place && r.place===other.place && r.mode===other.mode &&
    (r.mode==='area'||(r.direction===other.direction&&r.gate===other.gate)) &&
    r.source===other.source && !!r.head===!!other.head &&
    r.started>other.started && !partial(r) && !partial(other) &&
    r.frames!==0 && other.frames!==0 && r.seconds===other.seconds &&
    zoneKey(r.zone)===zoneKey(other.zone);
}

export function parseZone(value,mode) {
  if(typeof value!=='string')return null;
  const points=value.split(' / ').map(p=>p.split(',').map(Number));
  if(points.length!==2||points.some(p=>p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1)))return null;
  const [a,b]=points.map(([x,y])=>({x,y}));
  if(mode==='area'?a.x===b.x||a.y===b.y:Math.hypot(b.x-a.x,b.y-a.y)<.001)return null;
  return {a,b};
}
