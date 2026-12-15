import {prepareHeads,headCount} from './heads.mjs';
import {icon} from './icons.mjs';
import {View} from './view.mjs';
import {PeopleTracker} from './tracker.mjs';
import {prepare} from './detector.mjs';
import {show as dialog} from './dialogs.mjs';
import {formatTime} from './records.mjs';
import {toast,records,customDuration,details,directions,sources,report} from './dialogs.mjs';

const $=id=>document.getElementById(id);
const show=(id,yes)=>$(id).hidden=!yes;
const set=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text};
const label=(id,name,text)=>$(id).innerHTML=icon(name)+text;
const video=$('video');
for(const node of document.querySelectorAll('[data-i]'))node.outerHTML=icon(node.dataset.i);
const opt={mode:'line',timer:'down',target:300,direction:'both'};
const blank=()=>({forward:0,backward:0,current:0,total:0,peak:0});
let phase='idle',source='',stream=null,fileURL='',facing='environment',model,detect;
let seq=0,revision=0,busy=false,lastScan=0,lastMedia=-1,lastSeen=0,wake;
let data=blank(),tracker,session,events=[],undo=[],showBoxes=true;
const view=new View(()=>{if(!active())resetPreview()});
const lab={threshold:17,ids:true,trails:true,perf:true};
view.lab=lab;
let head=false;
try{head=localStorage.getItem('flow.head')==='yes'}catch{}
const thresholds=[17,30];
lab.threshold=thresholds[Number(head)];
function renderProfile(){
  view.head=head;
  show('profileGroup',source!=='manual');
  choice('profile',head?'head':'body');
  for(const b of $('profile').children)b.disabled=phase!=='idle';
  const tip=head?(area()?'四分区精扫 · 按头部中心统计，处理较慢。':'按头部中心过线。建议架高手机，斜向下拍。'):'适合能看到脚部的通道。遮挡多时选人头。';
  set('modelTip',phase==='idle'?tip:'关闭预览后可切换模型。');
  if(head&&source!=='manual'&&phase==='ready')$('status').lastElementChild.textContent=area()?'人头 · 四分区':'人头 · 过线';
}
$('profile').onclick=e=>{
  const button=e.target.closest('button');
  if(!button||phase!=='idle')return;
  const value=button.value==='head';
  if(value===head)return;
  thresholds[Number(head)]=lab.threshold;
  detect?.dispose?.();
  head=value;
  try{localStorage.setItem('flow.head',head?'yes':'no')}catch{}
  lab.threshold=thresholds[Number(head)];
  model=null;detect=null;
  configure();
};

view.paths=new Map();
let lastFrame=0,flashTimeout;
$('tune').onclick=()=>{
  dialog('识别设置','<h3>识别灵敏度 <span id="sense"></span></h3><input aria-label="识别灵敏度" id="sensitivity" type="range" min="40" max="90" value="'+(100-lab.threshold)+'"><p>越高越容易识别远处行人，也可能误检。默认全身 83，人头 70。</p>'+
    [['ids','显示临时编号'],['trails','显示行走轨迹'],['perf','显示处理帧率和耗时']].map(([key,title])=>'<label class="switch">'+title+'<input type="checkbox" id="option-'+key+'" '+(lab[key]?'checked':'')+'></label>').join('')+
    '<p>编号与轨迹仅在采样期间显示，结束后清除。结束时可以填写人工计数作对比。</p><button class="primary" id="applyLab">应用设置</button>');
  $('sensitivity').oninput=()=>set('sense',$('sensitivity').value);
  $('sensitivity').oninput();
  $('applyLab').onclick=()=>{
    lab.threshold=100-Number($('sensitivity').value);
    for(const k of ['ids','trails','perf'])lab[k]=$('option-'+k).checked;
    $('modal').close();resetPreview();render();
  };
};
const active=()=>phase==='running'||phase==='paused';
const auto=()=>source==='file'||source==='camera';
const area=()=>opt.mode==='area';
const down=()=>opt.timer==='down';
const count=()=>area()?data.current:opt.direction==='both'?data.forward+data.backward:opt.direction==='in'?data.forward:data.backward;
const sourceName=()=>sources[source]||'示例画面';
function warn(message=''){show('warning',!!message);set('warning',message)}
function choice(id,value){
  for(const b of $(id).children)b.setAttribute('aria-pressed',String(b.value===value));
}
function resetPreview(){
  revision++;
  data=blank();
  view.mode=opt.mode;
  view.direction=opt.direction;
  view.tracks=[];
  view.draw();
  lastMedia=-1;
  meters(0);
}
function configure(){
  for(const key of ['mode','timer','direction'])choice(key,opt[key]);
  const preset=[60,300,600].includes(opt.target);
  choice('duration',preset?String(opt.target):'custom');
  $('duration').lastElementChild.textContent=preset?'自定义':formatTime(opt.target);
  show('duration',down());show('upText',!down());
  show('directions',!area());
  $('mode').lastElementChild.disabled=source==='manual';
  show('reverse',source!=='manual');
  set('modeText',head&&source!=='manual'?(area()?'按头部中心统计框内人数。':'头部中心通过计数线时计数。'):area()?'按脚点统计框内人数，记录平均人数和峰值。':source==='manual'?'按通行方向点按按钮，每次计一人。':'行人穿过计数线时计数，往返各计一次。');
  set('mainLabel',area()?'当前人数':opt.direction==='both'?'累计人次':opt.direction==='in'?'累计进入':'累计离开');
  set('inLabel',area()?'峰值人数':'进入');set('outLabel',area()?'平均人数':'离开');
  const icons=document.querySelectorAll('.meter .ico');
  icons[1].outerHTML=icon(area()?'TrendingUp':'ArrowDownLeft');
  icons[2].outerHTML=icon(area()?'ChartNoAxesColumn':'ArrowUpRight');
  set('timeLabel',down()?'剩余时间':'已用时间');
  resetPreview();render();
}
for(const key of ['mode','timer','duration','direction']){
  $(key).onclick=e=>{
    const b=e.target.closest('button');
    if(!b||active()||phase==='loading')return;
    if(key==='duration'){
      if(b.value==='custom')return customDuration(opt.target,t=>{opt.target=t;configure()});
      opt.target=Number(b.value);
    }else opt[key]=b.value;
    configure();
  };
}
$('reverse').onclick=()=>{view.reverse();toast('已对调进入和离开方向')};
$('reset').onclick=()=>{view.reset();resetPreview();toast(area()?'已重置区域':'已重置计数线')};
$('boxes').onclick=()=>{
  view.boxes=showBoxes=!showBoxes;
  $('boxes').setAttribute('aria-pressed',showBoxes);
  label('boxes',showBoxes?'ScanFace':'EyeOff','');
  view.draw();toast(showBoxes?'已显示识别框':'已隐藏识别框');
};
function zoom(on){
  document.body.classList.toggle('zoom',on);
  label('zoom',on?'Minimize':'Maximize','');
  $('zoom').title=on?'退出放大':'放大画面';
  $('zoom').setAttribute('aria-label',$('zoom').title);
  view.resize();
}
$('zoom').onclick=()=>zoom(!document.body.classList.contains('zoom'));
document.addEventListener('keydown',e=>{if(e.key==='Escape')zoom(false)});
function hint(){
  const compact=innerWidth<=640;
  if(source==='manual')return '误点时可撤销上一次计数';
  if(phase==='loading')return '正在准备本机识别，请稍候';
  if(phase==='ready'&&head)return area()?'拖动框选范围，按头部中心统计':'请在头部经过的位置划线';
  if(phase==='paused')return '采样已暂停，继续后恢复计数';
  if(phase==='running')return source==='file'?'按视频时间采样，处理速度取决于设备性能':'请固定机位，并保持应用在前台';
  return area()?'拖动四角调整范围，拖动框内移动区域':compact?'拖动端点调整，或重新划线':'拖动端点调整计数线，也可在画面上重新划线';
}
window.addEventListener('resize',()=>set('hint',hint()));
function button(id,name,text){label(id,name,text);$(id).disabled=false}
function render(){
  const manual=source==='manual',loading=phase==='loading',running=phase==='running',live=auto()&&!loading;
  show('perf',false);show('flash',false);
  $('tune').disabled=loading;
  document.body.classList.toggle('active',active());
  document.body.classList.toggle('live',live);
  view.example=!live;view.editable=!active()&&!loading&&!manual;
  if(live&&video.videoHeight)$('screen').style.setProperty('--ratio',video.videoWidth/video.videoHeight);
  $('overlay').style.touchAction=view.editable?'none':'auto';
  $('overlay').style.cursor=view.editable?'crosshair':'default';
  show('still',!live&&!manual);show('video',live);show('frame',!manual);
  show('manualPad',manual);show('loading',loading);show('status',!manual);
  show('zoom',!manual&&!loading);show('boxes',!manual&&!loading);
  show('flip',source==='camera'&&phase==='ready');
  show('reset',view.editable);
  set('hint',hint());
  $('status').dataset.state=phase;
  $('status').lastElementChild.textContent=loading?'准备中':running?'采样中':phase==='paused'?'已暂停':phase==='ready'?(source==='camera'?'实时预览':'视频预览'):sourceName();
  renderProfile();show('options',!active());show('session',active());
  $('options').inert=loading;
  $('history').disabled=active();$('phone').disabled=active();$('help').disabled=running;
  $('secondary').className=active()?'danger':'outline';
  show('secondary',phase!=='idle');
  document.querySelector('.extra').hidden=phase!=='idle';
  if(phase==='idle')button('primary','Video','打开摄像头');
  if(loading){
    button('primary','Hourglass','准备中…');$('primary').disabled=true;
    button('secondary','X','取消');
  }
  if(phase==='ready'){
    button('primary','Play','开始采样');
    button('secondary',manual?'X':source==='file'?'X':'VideoOff',manual?'退出手动计数':source==='file'?'移除视频':'关闭摄像头');
  }
  if(manual){
    set('manualTip',running?'每通过一人，点按对应按钮':phase==='paused'?'已暂停':'点击「开始采样」后即可计数');
    $('plusIn').disabled=$('plusOut').disabled=!running;
    show('plusIn',opt.direction!=='out');show('plusOut',opt.direction!=='in');
    $('undo').disabled=!running||!undo.length;
  }
  if(active()){
    button('primary',running?'Pause':'Play',running?'暂停采样':'继续采样');
    button('secondary','Square','结束采样');
    set('phase',(running?'正在采样':'采样已暂停')+(session.place?' · '+session.place:''));
    $('info').innerHTML=details([['采样点位',session.place||'未命名点位'],['采样来源',sourceName()],['计数方式',area()?'区域计数':directions[opt.direction]+'过线'],['计时方式',down()?formatTime(opt.target)+' 倒计时':'正计时']]);
    set('activityTitle',area()?'最近人数变化':'最近通行');
    drawEvents();
  }
  view.resize();

}
function meters(s){
  const clock=formatTime(down()?Math.ceil(opt.target-s):s);
  set('clock',clock);$('clock').classList.toggle('long',clock.length>5);
  set('count',String(count()));
  set('nIn',area()?String(data.peak):opt.direction==='out'?'—':String(data.forward));
  set('nOut',area()?String(average(s)):opt.direction==='in'?'—':String(data.backward));
  $('progress').firstElementChild.style.width=down()?Math.min(100,100*s/opt.target)+'%':'0';
}
function average(s){return s&&session?Number((session.sum/s).toFixed(1)):0}
function drawEvents(){
  $('events').innerHTML=events.length?events.slice(0,6).map(e=>'<div class="topline"><span>'+formatTime(e.t)+'</span><span>'+e.text+'</span></div>').join(''):'<p>等待'+(area()?'行人进入区域':'行人通过')+'…</p>';
}
function event(t,text){events.unshift({t,text});events.length=Math.min(20,events.length);drawEvents()}
function changed(old,s){
  if(area()){
    if(old.current!==data.current)event(s,'框内 '+data.current+' 人');
  }else{
    const ins=data.forward-old.forward,outs=data.backward-old.backward;
    if(ins&&opt.direction!=='out')event(s,'进入 +'+ins);
    if(outs&&opt.direction!=='in')event(s,'离开 +'+outs);
    const plus=(opt.direction==='out'?0:ins)+(opt.direction==='in'?0:outs);
    if(auto()&&plus){
      set('flash',(ins&&outs&&opt.direction==='both'?'通过':ins&&opt.direction!=='out'?'进入':'离开')+' +'+plus);
      show('flash',true);clearTimeout(flashTimeout);flashTimeout=setTimeout(()=>show('flash',false),700);
    }
  }
  meters(s);
}
function press(key){
  if(phase!=='running'||source!=='manual')return;
  const s=tick();if(phase!=='running')return;
  const before={...data};data[key]++;undo.push(key);
  $('undo').disabled=false;
  changed(before,s);

}
$('plusIn').onclick=()=>press('forward');
$('plusOut').onclick=()=>press('backward');
$('undo').onclick=()=>{
  if(phase!=='running'||!undo.length)return;
  data[undo.pop()]--;$('undo').disabled=!undo.length;events.shift();drawEvents();meters(elapsed());
};
function closeMedia(){
  seq++;revision++;
  if(stream){for(const t of stream.getTracks())t.stop();stream=null}
  video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  if(fileURL)URL.revokeObjectURL(fileURL);
  fileURL='';source='';phase='idle';view.tracks=[];lastMedia=-1;
}
function exit(message=''){
  zoom(false);closeMedia();undo=[];configure();warn(message);
}
function loadingText(text){
  $('loading').querySelector('p').textContent=text;
  show('bytes',false);set('byteLabel','');
}
let preparing=false;
window.engineProgress=(name,done,total)=>{
  if(!preparing||phase!=='loading')return;
  loadingText(name);
  if(total){
    const pct=Math.floor(100*done/total);
    $('bytes').value=pct;show('bytes',true);
    set('byteLabel',pct+'%  ·  '+(done/1e6).toFixed(1)+' / '+(total/1e6).toFixed(1)+' MB');
  }else set('byteLabel','本机处理，无需联网');
};
function friendly(e){
  return ({NotAllowedError:'请在浏览器的网站权限中允许使用相机，或改用手动计数。',NotFoundError:'没有找到摄像头。可改用本地视频或手动计数。',NotReadableError:'摄像头可能被占用，请关闭其他相机应用后重试。',SecurityError:'系统禁止调用摄像头，请检查相机权限。'})[e.name]||e.userMessage||'无法启动识别，请更新 系统浏览器 后重试，或改用手动计数。';
}
function problem(userMessage){return Object.assign(new Error(userMessage),{userMessage})}
async function openMedia(kind,file){
  closeMedia();preparing=false;const token=seq;
  source=kind;phase='loading';warn();render();
  try{
    if(kind==='camera'){
      if(!navigator.mediaDevices?.getUserMedia)throw problem('当前系统组件无法打开相机，请更新 系统浏览器。');
      loadingText('请允许使用摄像头');
      const capture=await getCamera();
      if(token!==seq){capture.getTracks().forEach(t=>t.stop());return}
      stream=capture;
      capture.getVideoTracks()[0].onended=()=>{if(token===seq)lost('摄像头已断开')};
      show('video',true);
      video.srcObject=stream;
      await video.play();
    }else{
      loadingText('正在读取视频');
      video.preload='auto';
      const ready=new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>fail(),20000);
        const clean=()=>{clearTimeout(timeout);video.removeEventListener('loadeddata',ok);video.removeEventListener('error',fail)};
        const ok=()=>{clean();resolve()};
        const fail=()=>{clean();reject(problem('无法读取视频，请换用手机支持的 MP4 或 WebM 文件。'))};
        video.addEventListener('loadeddata',ok);video.addEventListener('error',fail);
      });
      video.src=fileURL=URL.createObjectURL(file);
      await ready;
      if(!Number.isFinite(video.duration)||video.duration<=0)throw problem('无法获取视频时长，请换用带有时长信息的 MP4 文件。');
    }
    if(token!==seq)return;
    preparing=true;
    loadingText('正在准备本机识别…');
    if(!model)model=(head?prepareHeads():prepare()).catch(e=>{model=null;throw e});
    detect=await model;
    if(token!==seq)return;
    preparing=false;
    phase='ready';configure();lastSeen=performance.now();
    if(innerWidth<=900)scrollTo({top:0,behavior:'instant'});
  }catch(e){if(token===seq){console.warn(e);exit(friendly(e))}}
}
function lost(reason){
  if(active())finish(reason);
  else exit(reason+'，请重试或改用手动计数。');
}
$('import').onclick=()=>$('file').click();
$('file').onchange=e=>{
  const f=e.target.files?.[0];
  e.target.value='';
  if(f&&phase==='idle')openMedia('file',f);
};
$('flip').onclick=()=>{facing=facing==='environment'?'user':'environment';openMedia('camera')};
$('manual').onclick=()=>{warn();source='manual';opt.mode='line';phase='ready';configure()};
$('primary').onclick=()=>{
  if(phase==='idle')openMedia('camera');
  else if(phase==='ready')start();
  else if(phase==='running')pause();
  else if(phase==='paused')resume();
};
$('secondary').onclick=()=>{
  if(!active())return exit();
  const resumeAfter=phase==='running';
  if(resumeAfter)pause('已暂停，等待确认。');
  if(!active())return;
  dialog('结束并保存本轮？','<p>已采样 '+formatTime(elapsed())+'，'+(area()?'峰值 '+data.peak+' 人':'累计 '+count()+' 人次')+'。</p><button class="primary" id="saveRound">结束并保存</button><button class="outline" id="keepRound">'+(resumeAfter?'继续采样':'保持暂停')+'</button>');
  let save=false;
  $('modal').addEventListener('close',()=>{
    if(!active())return;
    if(save)finish('手动结束');else if(resumeAfter&&!document.hidden)resume();
  },{once:true});
  $('saveRound').onclick=()=>{save=true;$('modal').close()};
  $('keepRound').onclick=()=>$('modal').close();
};
async function keepAwake(){
  
  try{
    const lock=await navigator.wakeLock?.request('screen');
    if(phase==='running'&&!wake)wake=lock;else await lock?.release();
  }catch{}
}
function release(){wake?.release().catch(()=>{});wake=null}
function elapsed(){
  if(!session)return 0;
  if(phase!=='running')return session.held;
  return source==='file'?session.videoTime:session.held+(performance.now()-session.since)/1000;
}
function integrate(s){
  session.sum+=data.current*Math.max(0,s-session.last);
  session.last=s;
}
function tick(){
  if(phase!=='running')return elapsed();
  const s=elapsed();
  if(down()&&s>=opt.target){finish('倒计时结束');return opt.target}
  integrate(s);meters(s);
  return s;
}
function start(){
  warn();revision++;undo=[];events=[];data=blank();
  tracker=new PeopleTracker(view.config);
  session={started:Date.now(),place:$('place').value.trim(),held:0,since:performance.now(),last:0,sum:0,videoTime:0,frames:0,cost:0,wall:0};
  if(source==='file')video.currentTime=0;
  phase='paused';resume();
  if(innerWidth<=900)scrollTo({top:0,behavior:'instant'});
}
function resume(){
  if(document.hidden || (source==='camera'&&!stream))return;
  phase='running';revision++;lastMedia=-1;
  if(auto()){
    tracker.clearTracks();view.tracks=[];view.paths.clear();lastFrame=0;
    if(source==='camera'&&stream)video.play().catch(()=>{if(phase==='running')pause('播放被中断，请点击继续采样。')});
  }
  session.since=performance.now();lastSeen=performance.now();
  set('note',source==='file'?'按视频时间逐帧采样，视频结束时自动结算。':source==='camera'?(head?'固定机位，确保头部清晰可见。':'保持手机固定，并让行人的脚部清晰入镜。'):'每通过一人，点按对应方向。');
  render();keepAwake();tick();
}
function pause(reason='暂停期间不计时、不计数。'){
  if(phase!=='running')return;
  const s=tick();
  if(phase!=='running')return;
  session.held=s;phase='paused';revision++;
  if(auto())video.pause();
  release();set('note',reason);zoom(false);render();
}
function finish(reason){
  if(!active())return;
  const s=Math.min(elapsed(),down()?opt.target:Infinity);
  integrate(s);meters(s);
  const row={id:crypto.randomUUID?.()||Date.now()+'-'+Math.random(),started:session.started,place:session.place,
    source,...opt,seconds:Math.round(s*1000)/1000,total:area()?data.total:count(),forward:opt.direction==='out'?0:data.forward,backward:opt.direction==='in'?0:data.backward,current:data.current,peak:data.peak,average:average(s),reason};
  if(auto()){
    row.head=head;row.sensitivity=100-lab.threshold;
    row.fps=session.wall?+(session.frames*1000/session.wall).toFixed(1):0;
    row.ms=session.frames?Math.round(session.cost/session.frames):0;
    row.zone=[view.zone.a,view.zone.b].map(p=>[p.x,p.y].map(n=>n.toFixed(3)).join(',')).join(' / ');
    
  }
  view.paths.clear();
  const saved=records.add(row);
  phase='idle';release();zoom(false);closeMedia();warn();
  session=null;render();report(row,false,saved);
  $('modal').addEventListener('close',()=>{configure()},{once:true});

}
video.addEventListener('error',()=>{if(auto()&&(active()||phase==='ready'))lost('视频读取中断')});
video.addEventListener('resize',()=>{
  if(video.videoHeight)$('screen').style.setProperty('--ratio',video.videoWidth/video.videoHeight);
  if(source==='camera'&&phase==='running')pause('摄像头画面尺寸已改变，请恢复原朝向和机位后继续。');
  view.resize();
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)pause('切到后台，采样已暂停。请确认机位后继续。');
  else if(phase==='ready'&&source==='camera')video.play().catch(()=>exit('无法恢复摄像头，请重新打开。'));
});
window.addEventListener('pagehide',()=>{if(active())finish('页面关闭');else if(source)exit()});
setInterval(()=>{
  if(phase==='running'&&auto()&&performance.now()-lastSeen>(head&&area()?15000:4000)){
    pause('视频或识别已停顿，请检查画面再继续。');
  }
  tick();
},160);

async function scan(now){
  requestAnimationFrame(scan);
  if(busy||!auto()||!detect||!['ready','running'].includes(phase)||document.hidden||video.readyState<2||video.seeking)return;
  const stepping=phase==='running'&&source==='file';
  const mediaTime=video.currentTime;
  if(!stepping&&(now-lastScan<(phase==='running'?80:185)||mediaTime===lastMedia))return;
  const check=revision;
  busy=true;lastScan=now;lastMedia=mediaTime;
  try{
    const before=performance.now();
    const detections=(await detect(video,head&&area())).filter(b=>b.score>=lab.threshold/100);
    if(check!==revision)return;
    lastSeen=performance.now();
    if(phase==='running'){
      const s=tick();if(phase!=='running')return;
      session.frames++;session.cost+=lastSeen-before;
      session.wall+=lastSeen-(lastFrame||session.since);lastFrame=lastSeen;
      if(head&&source==='camera'&&!area()&&session.frames>=4){set('note',session.frames*1000/session.wall<3?'处理低于 3 帧/秒，快速过线可能漏计。可先录像，再导入采样。':'固定机位，确保头部清晰可见。')}
      if(head&&area()&&source==='camera')set('note','四分区精扫较慢，画面标记会延迟。请固定机位。');
      if(lab.perf){
        set('perf',(session.frames*1000/Math.max(1,session.wall)).toFixed(1)+' 帧/秒 · '+Math.round(lastSeen-before)+' ms');
        show('perf',true);
      }
      const prev=data;
      data=head&&area()?headCount(detections,view.config,data.peak):tracker.update(detections,source==='file'?mediaTime*1000:now);
      view.tracks=data.tracks;
      if(lab.trails&&!(head&&area())){
        const next=new Map();
        for(const t of data.tracks)next.set(t.id,[...(view.paths.get(t.id)||[]).slice(-15),t.point]);
        view.paths=next;
      }
      changed(prev,s);
    }else view.tracks=detections;
    view.draw();
    // Decode at fixed video-time offsets. Slow phones take longer but do not skip people.
    if(stepping){
      const end=Math.min(video.duration,down()?opt.target:Infinity);
      session.videoTime=Math.min(end,session.videoTime+0.125);
      if(session.videoTime>=end){
        finish(down()&&opt.target<=video.duration?'倒计时结束':'视频结束');
      }else video.currentTime=session.videoTime;
    }
  }catch(e){
    if(check===revision){console.warn(e);model=null;detect=null;lost('本机识别中断，请重试或切换模型')}
  }finally{busy=false}
}
configure();
requestAnimationFrame(scan);

function getCamera(){
  return navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24}}});
}
$('boot').remove();
