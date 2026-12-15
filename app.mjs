import {icon} from './icons.mjs';
import {View} from './view.mjs';
import {PeopleTracker} from './tracker.mjs';
import {prepare} from './detector.mjs';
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
  set('modeText',area()?'按脚点统计框内人数，记录平均人数和峰值。':source==='manual'?'按通行方向点按按钮，每次计一人。':'行人穿过计数线时计数，往返各计一次。');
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
  if(phase==='paused')return '采样已暂停，继续后恢复计数';
  if(phase==='running')return source==='file'?'按视频时间采样，处理速度取决于设备性能':'请固定机位，并保持页面在前台';
  return area()?'拖动四角调整范围，拖动框内移动区域':compact?'拖动端点调整，或重新划线':'拖动端点调整计数线，也可在画面上重新划线';
}
window.addEventListener('resize',()=>set('hint',hint()));
function button(id,name,text){label(id,name,text);$(id).disabled=false}
function render(){
  const manual=source==='manual',loading=phase==='loading',running=phase==='running',live=auto()&&!loading;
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
  show('options',!active());show('session',active());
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
    set('phase',running?'正在采样':'采样已暂停');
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
  }
  meters(s);
}
function press(key){
  if(phase!=='running'||source!=='manual')return;
  const s=tick();if(phase!=='running')return;
  const before={...data};data[key]++;undo.push(key);
  $('undo').disabled=false;
  changed(before,s);
  navigator.vibrate?.(24);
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
function loadingText(text){$('loading').querySelector('p').textContent=text}
function friendly(e){
  return ({NotAllowedError:'未获相机权限，请在浏览器的网站设置中允许摄像头，或改用导入视频、手动计数。',NotFoundError:'没有找到摄像头。可改用本地视频或手动计数。',NotReadableError:'摄像头可能被占用，请关闭其他相机应用后重试。',SecurityError:'请用系统浏览器打开 HTTPS 链接并允许相机权限。'})[e.name]||e.userMessage||'无法准备识别，请检查网络或更新浏览器，也可改用手动计数。';
}
function problem(userMessage){return Object.assign(new Error(userMessage),{userMessage})}
async function openMedia(kind,file){
  closeMedia();const token=seq;
  source=kind;phase='loading';warn();render();
  try{
    if(kind==='camera'){
      if(!navigator.mediaDevices?.getUserMedia)throw problem('请在 Safari 或 Chrome 中用 HTTPS 打开，也可导入视频或手动计数。');
      loadingText('请允许使用摄像头');
      const capture=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24}}});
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
        const fail=()=>{clean();reject(problem('无法读取视频，请换用浏览器支持的 MP4 或 WebM 文件。'))};
        video.addEventListener('loadeddata',ok);video.addEventListener('error',fail);
      });
      video.src=fileURL=URL.createObjectURL(file);
      await ready;
      if(!Number.isFinite(video.duration)||video.duration<=0)throw problem('无法获取视频时长，请换用带有时长信息的 MP4 文件。');
    }
    if(token!==seq)return;
    loadingText('正在加载本机识别模型…');
    if(!model)model=prepare().catch(e=>{model=null;throw e});
    detect=await model;
    if(token!==seq)return;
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
$('secondary').onclick=()=>active()?finish('手动结束'):exit();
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
  session={started:Date.now(),place:$('place').value.trim(),held:0,since:performance.now(),last:0,sum:0,videoTime:0};
  if(source==='file')video.currentTime=0;
  phase='paused';resume();
  if(innerWidth<=900)scrollTo({top:0,behavior:'instant'});
}
function resume(){
  if(document.hidden)return;
  phase='running';revision++;lastMedia=-1;
  if(auto()){
    tracker.clearTracks();view.tracks=[];
    if(source==='camera')video.play().catch(()=>{if(phase==='running')pause('播放被中断，请点击继续采样。')});
  }
  session.since=performance.now();lastSeen=performance.now();
  set('note',source==='file'?'按视频时间逐帧采样，视频结束时自动结算。':source==='camera'?'保持手机固定，并让行人的脚部清晰入镜。':'每通过一人，点按对应方向。');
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
  const saved=records.add(row);
  phase='idle';release();zoom(false);closeMedia();warn();
  session=null;render();report(row,false,saved);
  $('modal').addEventListener('close',()=>{resetPreview();configure()},{once:true});
  navigator.vibrate?.([90,50,90]);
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
  if(phase==='running'&&auto()&&performance.now()-lastSeen>4000){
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
    const detections=await detect(video);
    if(check!==revision)return;
    lastSeen=performance.now();
    if(phase==='running'){
      const s=tick();if(phase!=='running')return;
      const prev=data;
      data=tracker.update(detections,source==='file'?mediaTime*1000:now);
      view.tracks=data.tracks;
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
    if(check===revision){console.warn(e);model=null;detect=null;lost('本机识别中断')}
  }finally{busy=false}
}
configure();
requestAnimationFrame(scan);
