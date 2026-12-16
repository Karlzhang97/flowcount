import {assets} from './asset-index.mjs';
const root=new URL('./',import.meta.url);
const url=f=>new URL(f,root).href;
const storageKey='flowcount-files-'+root.href+'-v1';
const compressed=typeof DecompressionStream==='function';
let store,priority='body',running=0,packing=false,refreshing,onlineReady=false;
const tasks=assets.map(item=>({
  ...item,ready:false,error:null,
  parts:compressed?item.parts.map(([hash,size])=>({hash,size,path:'bundles/'+hash.slice(0,20)+'.bin'}))
    :[{path:item.path,hash:item.hash,size:item.size}]
}));
const listeners=new Set();
const rates={body:{samples:[],transferred:0},head:{samples:[],transferred:0}};
let lastSent=0;
const clock=()=>performance.now();
function sample(profile,size){
  const rate=rates[profile],samples=rate.samples;
  let transferred=rate.transferred;
  const now=clock();
  if(!samples.length)samples.push({at:now,n:transferred});
  transferred+=size;rate.transferred=transferred;
  if(now-samples.at(-1).at>=300)samples.push({at:now,n:transferred});
  while(samples.length>1&&samples[1].at<now-9000)samples.shift();
}
export function status(profile){
  const items=tasks.filter(t=>!profile||t.profile===profile);
  const parts=items.flatMap(t=>t.parts);
  const total=parts.reduce((s,p)=>s+p.size,0);
  const done=items.reduce((s,t)=>s+t.parts.reduce((n,p)=>n+(t.ready||p.saved?p.size:(p.loaded||0)),0),0);
  const ready=items.every(t=>t.ready);
  const error=items.find(t=>t.error)?.error;
  const verifying=items.some(t=>t.packing);
  const active=parts.some(p=>p.fetching);
  const percent=ready?100:Math.min(99,Math.floor(100*done/total));
  const {samples,transferred}=rates[profile||priority];
  const now=clock(),first=samples[0],elapsed=first?(now-first.at)/1000:0;
  const bps=active&&elapsed>=1.5&&transferred-first.n>32000?(transferred-first.n)/elapsed:0;
  const seconds=bps&&done<total?Math.ceil((total-done)/bps):0;
  return {profile,done,total,ready,error,verifying,active,percent,bps,seconds};
}
export function estimate(state){
  if(state.ready)return '已存本机';
  if(state.error)return '下载中断，可重试';
  if(state.verifying&&state.done===state.total)return '正在解压校验';
  if(!state.active)return '等待准备';
  if(!state.seconds)return '正在估算剩余时间';
  const s=state.seconds;
  const time=s<60?s+' 秒':s<300?Math.floor(s/60)+' 分'+(s%60?' '+s%60+' 秒':''):Math.ceil(s/60)+' 分钟';
  const speed=state.bps>=1e6?(state.bps/1e6).toFixed(1)+' MB/s':Math.max(1,Math.round(state.bps/1000))+' KB/s';
  return speed+' · 下载还需约 '+time;
}
export function meterText(state){
  return state.percent+'% · '+(state.done/1e6).toFixed(1)+' / '+(state.total/1e6).toFixed(1)+' MB';
}
function publish(force=false){
  if(!force&&clock()-lastSent<150)return;
  lastSent=clock();
  for(const fn of listeners)fn();
}
export function subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)}
export function prefer(profile){
  if(priority===profile)return;
  priority=profile;
  rates[profile].samples.length=0;
  // Give two connections back to the newly selected profile immediately.
  const loading=tasks.filter(t=>t.profile!==profile).flatMap(t=>t.parts).filter(p=>p.fetching);
  if(!status(profile).ready&&loading.length>2){
    for(const p of loading.sort((a,b)=>a.loaded/a.size-b.loaded/b.size).slice(0,2)){
      if(p.loaded<p.size*.5){p.preempt=true;p.abort?.abort()}
    }
  }
  pump();
}
async function hash(bytes){
  const data=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('');
}
function binary(data,path,hash){
  const type=path.endsWith('.wasm')?'application/wasm':'application/octet-stream';
  return new Response(data,{headers:{'Content-Type':type,'Content-Length':String(data.byteLength),'X-FlowCount-SHA256':hash}});
}
// The original cache used stable URLs. Label those entries once so future
// releases can replace a single changed binary without touching the others.
async function cachedFile(t){
  const key=url(t.path);
  const response=await store.match(key,{ignoreVary:true});
  if(!response)return false;
  const saved=response.headers.get('X-FlowCount-SHA256');
  if(saved)return saved===t.hash;
  const bytes=await response.arrayBuffer();
  if(bytes.byteLength!==t.size||await hash(bytes)!==t.hash)return false;
  // Quota pressure should never make a verified offline model unusable.
  try{await store.put(key,binary(bytes,t.path,t.hash))}catch{}
  return true;
}
// Use the same hash-pinned public files from this project's own GitHub repo.
// Independent hosts get real chunks, avoiding duplicate bandwidth for a speed test.
const mirror=root.href==='https://karlzhang97.github.io/flowcount/'&&compressed
  ?'https://raw.githubusercontent.com/Karlzhang97/flowcount/936f00eadfab423bb413f1d11ae60a470e99c31d/':'';
const links=[{speed:0,started:0,blocked:0},{speed:0,started:0,blocked:0}];
function chooseLink(part){
  if(!mirror)return 0;
  if(part.force!=null){const next=part.force;part.force=null;return next}
  const [a,b]=links;
  if(a.blocked>clock()||b.blocked>clock())return a.blocked>b.blocked?1:0;
  if(a.started+b.started<4)return a.started<=b.started?0:1;
  return b.speed>a.speed?1:0;
}
function observeLink(index,size,elapsed){
  if(size<32768)return;
  const speed=1000*size/Math.max(100,elapsed);
  const link=links[index];
  link.speed=link.speed ? .75*link.speed+.25*speed:speed;
  link.blocked=0;
}
function checkSlowPart(p,index,started){
  if(!mirror||p.switched||p.attempts||p.preempt||p.loaded>p.size*.35)return;
  const elapsed=clock()-started;
  const speed=p.loaded*1000/Math.max(1,elapsed);
  const other=links[1-index].speed;
  if(elapsed>5000&&other>Math.max(40000,3*speed)){
    p.switched=true;p.force=1-index;
    links[index].blocked=clock()+45000;
    p.abort.abort();
  }
}
async function readPart(p,profile){
  const controller=p.abort=new AbortController();
  const index=chooseLink(p),started=clock();
  links[index].started++;
  const watchdog=mirror?setInterval(()=>checkSlowPart(p,index,started),1600):null;
  let timer;
  const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>controller.abort(),75000)};
  reset();
  p.loaded=0;
  try{
    const path=p.attempts&&compressed?p.path+'?retry='+p.attempts:p.path;
    const response=await fetch(index?mirror+path:url(path),{signal:controller.signal,cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
    if(!response.ok)throw Error('HTTP '+response.status);
    const buf=new Uint8Array(p.size);
    const reader=response.body.getReader();
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      reset();buf.set(value,p.loaded);
      if(mirror)observeLink(index,p.loaded+value.byteLength,clock()-started);
      p.loaded+=value.byteLength;sample(profile,value.byteLength);publish();
    }
    if(p.loaded!==p.size||await hash(buf)!==p.hash)throw Error('Invalid package');
    await store.put(url(p.path),binary(buf,p.path,p.hash));
    p.saved=true;
  }catch(e){
    if(mirror&&!p.preempt&&e.name!=='QuotaExceededError'){
      p.force=1-index;
      links[index].blocked=clock()+45000;
    }
    throw e;
  }finally{clearInterval(watchdog);clearTimeout(timer);p.abort=null}
}
async function transfer(task,p){
  running++;p.fetching=true;p.preempt=false;
  sample(task.profile,0);publish(true);
  try{
    await readPart(p,task.profile);
  }catch(e){
    p.loaded=0;
    if(!p.preempt){
      p.attempts=(p.attempts||0)+1;
      if(p.attempts>=3||!navigator.onLine||e.name==='QuotaExceededError')task.error=e;
      else await new Promise(r=>setTimeout(r,500*p.attempts));
    }
  }finally{
    running--;p.fetching=false;publish(true);pump();
  }
}
async function assemble(t){
  packing=t.packing=true;
  publish(true);
  try{
    if(compressed){
      const bytes=new Uint8Array(t.size);
      let offset=0;
      for(const part of t.parts){
        const response=await store.match(url(part.path));
        if(!response){part.saved=false;return}
        const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
        const buf=new Uint8Array(await new Response(stream).arrayBuffer());
        bytes.set(buf,offset);offset+=buf.length;
      }
      if(offset!==t.size||await hash(bytes)!==t.hash)throw Error('Incorrect file hash');
      await store.put(url(t.path),binary(bytes,t.path,t.hash));
      for(const p of t.parts)await store.delete(url(p.path)).catch(()=>{});
    }
    t.ready=true;
  }catch(e){
    t.error=e;
    if(e.name!=='QuotaExceededError'){
      for(const p of t.parts){p.saved=false;p.loaded=0;await store.delete(url(p.path)).catch(()=>{})}
    }
  }finally{
    packing=t.packing=false;publish(true);pump();
  }
}
function pump(){
  if(!onlineReady||refreshing)return;
  const ordered=tasks.filter(t=>!t.ready&&!t.error&&!t.packing).sort((a,b)=>Number(b.profile===priority)-Number(a.profile===priority));
  if(!packing){
    const complete=ordered.find(t=>t.parts.every(p=>p.saved));
    if(complete)assemble(complete);
  }
  // Interleave weights and runtime, giving priority to the selected model.
  while(running<4){
    const available=ordered.filter(t=>!t.packing&&t.parts.some(p=>!p.saved&&!p.fetching));
    const tier=available.filter(t=>t.profile===priority);
    const next=(tier.length?tier:available).sort((a,b)=>a.parts.filter(p=>p.fetching).length-b.parts.filter(p=>p.fetching).length)[0];
    if(!next)break;
    transfer(next,next.parts.find(p=>!p.saved&&!p.fetching));
  }
}
async function inspect(){
  store=await caches.open(storageKey);
  for(const t of tasks){
    if(t.error){t.error=null;for(const p of t.parts)p.attempts=0}
    if(t.packing||t.parts.some(p=>p.fetching))continue;
    t.ready=await cachedFile(t);
    if(t.ready)continue;
    for(const p of t.parts){
      p.loaded=p.attempts=0;
      p.saved=compressed&&!!await store.match(url(p.path));
    }
  }
  onlineReady=true;
}
export async function restore(){
  if(!refreshing){
    refreshing=inspect().finally(()=>{refreshing=null});
    await refreshing;
    publish(true);pump();
  }else await refreshing;
}
export function readyFor(profile,onState){
  prefer(profile);
  return new Promise((resolve,reject)=>{
    const check=()=>{
      const state=status(profile);
      onState(state);
      if(state.ready||state.error){
        stop();
        if(state.ready)resolve();else reject(state.error);
      }
    };
    const stop=subscribe(check);
    check();
  });
}
