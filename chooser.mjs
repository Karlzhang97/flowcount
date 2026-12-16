import {prepareProfile, availableProfiles} from './offline.mjs';
import {prepare} from './detector.mjs';
import {prepareHeads} from './heads.mjs';
import {recommend} from './selection.mjs';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function check(signal){
  if(signal.aborted)throw new DOMException('Preview closed','AbortError');
}

function seek(video,time,signal){
  check(signal);
  if(!video.seeking&&Math.abs(video.currentTime-time)<.001)return;
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{
      clearTimeout(timer);
      video.removeEventListener('seeked',done);
      signal.removeEventListener('abort',fail);
    };
    function done(){cleanup();resolve()}
    function fail(){cleanup();reject(new Error('Seek interrupted'))}
    const timer=setTimeout(fail,4500);
    video.addEventListener('seeked',done);
    signal.addEventListener('abort',fail,{once:true});
    video.currentTime=time;
  });
}

async function measure(run,frame,threshold){
  const start=performance.now();
  const boxes=await run(frame,false);
  return {boxes:boxes.filter(b=>b.score>=threshold),ms:performance.now()-start};
}

// Freeze a shared frame so that the two detectors compare the same people.
// The probe never calls the tracker and never advances the sample clock.
async function probe(video,file,engines,signal,progress){
  const samples=[],frame=document.createElement('canvas');
  const ctx=frame.getContext('2d',{alpha:false});
  const positions=file?[1/6,1/2,5/6]:[0,0];
  const started=performance.now();
  try{
    for(let i=0;i<positions.length;i++){
      check(signal);
      if(i<3)progress('正在判断现场情况','对比全身与人头 · '+(i+1)+' / '+(file?3:2));
      else progress('暂未看到清晰行人','检查其他片段 · '+(i-2)+' / 2');
      if(file)await seek(video,video.duration*positions[i],signal);
      else if(i)await wait(120);
      check(signal);
      const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
      frame.width=Math.max(1,Math.round(video.videoWidth*scale));
      frame.height=Math.max(1,Math.round(video.videoHeight*scale));
      ctx.drawImage(video,0,0,frame.width,frame.height);
      const [body,head]=await Promise.allSettled([
        measure(engines.body,frame,.17),measure(engines.head,frame,.30)
      ]);
      check(signal);
      if(body.status==='rejected'&&head.status==='rejected')throw body.reason;
      if(body.status==='rejected'||head.status==='rejected'){
        return {only:body.status==='rejected'?'head':'body'};
      }
      samples.push({body:body.value.boxes,head:head.value.boxes,bodyMs:body.value.ms,headMs:head.value.ms});
      if(head.value.ms>1800||body.value.ms>1800)break;
      // Intermittent traffic can leave all three baseline frames empty.
      if(file&&i===2&&video.duration>=10&&performance.now()-started<4500&&
          recommend({samples,source:'file'}).evidence==='empty')positions.push(1/3,2/3);
    }
  }finally{
    frame.width=frame.height=1;
    if(file&&!signal.aborted)await seek(video,0,signal);
  }
  return {samples};
}

export async function chooseDetector({video,file,mode,profile,signal,progress,onDownload}){
  const automatic=profile==='auto';
  const engines={};
  const discard=name=>{
    engines[name]?.dispose?.();
    delete engines[name];
  };
  function cancel(){discard('head');discard('body')}
  signal.addEventListener('abort',cancel,{once:true});
  async function launch(name,optional){
    const head=name==='head';
    check(signal);
    const cached=await prepareProfile(head,state=>{
      if(!signal.aborted&&!state.ready)onDownload(head,state);
    });
    check(signal);
    progress('启动'+(head?'人头':'全身')+'识别',cached?'文件已就绪，正在本机初始化':'在线读取原始文件…');
    const startup=new AbortController();
    const stop=()=>startup.abort();
    signal.addEventListener('abort',stop,{once:true});
    let timer;
    const pending=(head?prepareHeads:prepare)(startup.signal).then(run=>{
      if(startup.signal.aborted){run.dispose?.();throw new Error('Preview expired')}
      engines[name]=run;
    });
    try{
      if(!optional)return await pending;
      await Promise.race([pending,new Promise((_,reject)=>{
        timer=setTimeout(()=>{stop();reject(new Error('Slow secondary model'))},6000);
      })]);
    }finally{
      clearTimeout(timer);
      signal.removeEventListener('abort',stop);
    }
  }
  try{
    const ready=automatic?await availableProfiles():[];
    check(signal);
    const primary=automatic?(ready.includes('head')&&!ready.includes('body')?'head':'body'):profile;
    const secondary=primary==='head'?'body':'head';
    let result={profile:primary,reason:'手动指定',evidence:'manual'};
    try{
      await launch(primary,false);
    }catch(e){
      check(signal);
      if(!automatic||!(await availableProfiles()).includes(secondary))throw e;
      await launch(secondary,false);
      result={profile:secondary,reason:'另一模型启动失败，使用可用模型',evidence:'fallback'};
    }
    if(automatic&&engines[primary]){
      const available=await availableProfiles();
      check(signal);
      if(!available.includes(secondary)){
        result={profile:primary,reason:'另一模型尚未就绪，先用当前模型',evidence:'partial'};
      }else{
        try{await launch(secondary,true)}catch(e){
          check(signal);
          result={profile:primary,reason:'另一模型未能及时启动',evidence:'fallback'};
        }
        if(engines[secondary]){
          const {samples,only}=await probe(video,file,engines,signal,progress);
          result=only?{profile:only,reason:'另一模型识别失败',evidence:'fallback'}:
            recommend({mode,samples,fallback:'body',source:file?'file':'camera'});
        }
      }
    }
    check(signal);
    const run=engines[result.profile];
    if(!run)throw new Error('No model available');
    delete engines[result.profile];
    return {...result,run};
  }finally{
    signal.removeEventListener('abort',cancel);
    cancel();
  }
}
