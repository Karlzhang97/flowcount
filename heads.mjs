// Keep the 640x640 model on a separate thread. Only local RGBA frames are transferred.
export async function prepareHeads(signal){
  window.engineProgress('准备人头模型…');
  const worker=new Worker(new URL('./head-worker.mjs',import.meta.url),{type:'module'});
  let pending;
  function fail(e){
    if(e)console.warn(e);
    worker.terminate();
    if(pending){clearTimeout(pending.timer);pending.reject(Error('Head inference failed'));pending=null}
  }
  worker.onerror=fail;
  worker.onmessage=({data})=>{
    if(!pending)return;
    if(data.error)return fail(data.error);
    if(data.progress)return window.engineProgress('读取人头模型',data.progress,17973091);
    if(data.warmup)return window.engineProgress('初始化人头识别引擎');
    clearTimeout(pending.timer);pending.resolve(data.result);pending=null;
  };
  function run(pixels){
    return new Promise((resolve,reject)=>{
      pending={resolve,reject,timer:setTimeout(()=>fail('timeout'),pixels?30000:180000)};
      worker.postMessage(pixels,pixels?[pixels.buffer]:[]);
    });
  }
  const stop=()=>fail();
  signal?.addEventListener('abort',stop,{once:true});
  try{await run(null)}catch{
    throw Object.assign(Error(),{userMessage:'人头模型启动失败，请检查离线准备状态，更新浏览器或切换全身模式。'});
  }finally{signal?.removeEventListener('abort',stop)}

  const frame=document.createElement('canvas'),tile=document.createElement('canvas');
  tile.width=tile.height=640;
  const ctx=tile.getContext('2d',{alpha:false,willReadFrequently:true});
  const raw=frame.getContext('2d',{alpha:false});
  const detect=async (video,split=false)=>{
    const w=video.videoWidth||video.width,h=video.videoHeight||video.height;
    if(frame.width!==w||frame.height!==h){frame.width=w;frame.height=h}
    raw.drawImage(video,0,0,w,h);
    const all=[], n=split?2:1;
    for(let row=0;row<n;row++)for(let col=0;col<n;col++){
      const x=Math.max(0,Math.round((col-.12)*w/n)),y=Math.max(0,Math.round((row-.12)*h/n));
      const tw=Math.min(w,Math.round((col+1.12)*w/n))-x;
      const th=Math.min(h,Math.round((row+1.12)*h/n))-y;
      ctx.drawImage(frame,x,y,tw,th,0,0,640,640);
      const detections=await run(ctx.getImageData(0,0,640,640).data);
      for(const [score,cx,cy,bw,bh] of detections){
        const mx=(x+tw*cx)/w,my=(y+th*cy)/h;
        // A unique owner per centre excludes detections from neighbouring margins.
        if(Math.floor(mx*n)!==col||Math.floor(my*n)!==row)continue;
        all.push({score,x:mx-tw*bw/(2*w),y:my-th*bh/(2*h),w:tw*bw/w,h:th*bh/h,head:true});
      }
    }
    const keep=[];
    for(const b of all.sort((a,b)=>b.score-a.score))if(!keep.some(a=>same(a,b)))keep.push(b);
    return keep;
  };
  detect.dispose=()=>fail();return detect;
}

// Avoid assigning hundreds of artificial identities to a stationary crowd.
// Region counts are instantaneous observations, with no track accumulation.
export function headCount(boxes,{a,b},peak){
  let current=0;
  const tracks=boxes.map(t=>{
    const point={x:t.x+t.w/2,y:t.y+t.h/2};
    const inside=(point.x-a.x)*(point.x-b.x)<=0&&(point.y-a.y)*(point.y-b.y)<=0;
    if(inside)current++;
    return {...t,point,inside};
  });
  return {tracks,current,peak:Math.max(current,peak),forward:0,backward:0,total:null};
}

function same(a,b){
  const w=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
  if(w<=0)return false;
  const h=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);
  return h>0 && w*h > .5*(a.w*a.h+b.w*b.h-w*h);
}
