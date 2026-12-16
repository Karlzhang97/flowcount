// The same clock is used for the timer, the log and the CSV. Only a completed
// window advances the offset. A pause never advances the sampling clock.
export function duration(seconds) {
  if (seconds % 3600 === 0) return seconds/3600+' 小时';
  if (seconds % 60 === 0) return seconds/60+' 分钟';
  return (seconds>=60?Math.floor(seconds/60)+' 分 ':'')+seconds%60+' 秒';
}

// Older records have no frame count. A known zero means no observation,
// except for manual counts, where an empty round is a legitimate zero.
export const hasObservation = row => row.source==='manual' || (row.frames!==0 && row.observedSeconds!==0);
export const validDuration = row => hasObservation(row)?row.observedSeconds??row.seconds:0;

export function normalizeResult(row) {
  if (!hasObservation(row)) {
    row.total=row.forward=row.backward=row.current=row.peak=row.average=null;
  }
  return row;
}

export function volume(row) {
  if (!hasObservation(row)) return null;
  return row.mode==='line'?row.total:row.peak;
}

export function totals(rows) {
  let seconds=0,validSeconds=0,missing=0,incomplete=0;
  let total=0,peak=0,weighted=0,forward=0,backward=0;
  for (const r of rows) {
    seconds+=r.seconds;
    if (!hasObservation(r)) {missing++;continue}
    if (r.incomplete) incomplete++;
    const span=validDuration(r);
    validSeconds+=span;
    total+=r.total||0;
    peak=Math.max(peak,r.peak||0);
    weighted+=(r.average||0)*span;
    forward+=r.forward||0;
    backward+=r.backward||0;
  }
  if(missing===rows.length) total=peak=forward=backward=null;
  const average=validSeconds?+(weighted/validSeconds).toFixed(1):null;
  return {seconds,validSeconds,missing,incomplete,total,peak,forward,backward,average};
}

export const partial=row=>row.timer==='down'&&row.seconds<row.target;

function zoneKey(zone){
  return zone?.replace(/\d+\.\d+/g,n=>Number(n).toFixed(4));
}
export function comparable(r,other){
  return !!r.place && r.place===other.place && r.mode===other.mode &&
    (r.mode==='area'||(r.direction===other.direction&&r.gate===other.gate)) &&
    r.source===other.source && !!r.head===!!other.head &&
    (r.source==='manual'||(r.sensitivity===other.sensitivity&&
      (r.source!=='camera'||r.facing===other.facing)&&
      r.aspectRatio===other.aspectRatio&&r.modelHash===other.modelHash)) &&
    r.started>other.started && !partial(r) && !partial(other) &&
    hasObservation(r) && hasObservation(other) && !r.incomplete && !other.incomplete &&
    r.seconds===other.seconds &&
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
