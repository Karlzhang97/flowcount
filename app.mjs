import {renderUpdates} from './updates.mjs';
import {warnBelowFps} from './selection.mjs';
import {CameraCheck,advice} from './quality.mjs';
import {trialReport} from './dialogs.mjs';
import {preferProfile} from './offline.mjs';
import {estimate,meterText,status,subscribe} from './downloads.mjs';
import {headCount} from './heads.mjs';
import {icon} from './icons.mjs';
import {View} from './view.mjs';
import {PeopleTracker} from './tracker.mjs';
import {chooseDetector} from './chooser.mjs';
import {show as dialog} from './dialogs.mjs';
import {assets} from './asset-index.mjs';
import {duration,parseZone,normalizeResult} from './intervals.mjs';
import {formatTime,summary} from './records.mjs';
import {escape,method,toast,records,customDuration,details,directions,sources,report} from './dialogs.mjs';

const $=id=>document.getElementById(id);
const show=(id,yes)=>$(id).hidden=!yes;
const set=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text};
const label=(id,name,text)=>$(id).innerHTML=icon(name)+text;
const video=$('video');
for(const node of document.querySelectorAll('[data-i]'))node.outerHTML=icon(node.dataset.i);
const opt={mode:'line',timer:'down',target:300,direction:'both',repeat:false};
const blank=()=>({forward:0,backward:0,current:0,total:0,peak:0});
let phase='idle',source='',stream=null,fileURL='',facing='environment',detect;
let seq=0,revision=0,busy=false,lastScan=0,lastMedia=-1,lastSeen=0,wake;
// One detector call can be in flight. Hold that window until its observation
// is committed, including when a pause/stop is requested during inference.
let capture=null;
const checkView=new CameraCheck();
let data=blank(),tracker,session,batch,selectedFile,events=[],undo=[],showBoxes=true;
const view=new View(message=>{
  if(!active())resetPreview();
  if(message)toast(message);
});
const lab={threshold:17,ids:true,trails:true,perf:true};
view.lab=lab;
let head=false,trial=null,profile='auto',decision=null,preparation=null;
try{
  const saved=localStorage.getItem('flow.profile');
  if(saved==='body'||saved==='head')profile=saved;
}catch{}
head=profile==='head';
const thresholds=[17,30];
lab.threshold=thresholds[Number(head)];
function renderProfile(){
  view.head=head;
  show('profileGroup',source!=='manual');
  show('modeGroup',source!=='manual');
  show('tune',source!=='manual');
  choice('profile',profile);
  for(const b of $('profile').children)b.disabled=active()||phase==='loading';
  const verdict=phase==='ready'&&profile==='auto'&&decision&&auto();
  show('decision',!!verdict);show('modelTip',!verdict);
  if(verdict){
    set('decisionTitle','自动选用'+(head?'人头':'全身')+' · '+(area()?(head?'四分区精扫':'框内脚点'):(head?'头部过线':'脚点过线')));
    let reason=decision.reason;
    if(decision.evidence==='partial'&&status().ready)reason='两套模型已就绪，可重新判断';
    if(decision.evidence==='empty'&&source==='camera')reason='画面中暂无清晰行人，有人时可重新判断';
    set('decisionWhy',reason+(decision.slow&&source==='camera'?'。快速过线建议先录像':''));
  }else{
    const tip=head?(area()?'四分区精扫，适合密集人群。':'按头部中心计数，适合高位俯拍。'):'按脚点计数，适合全身清晰的场景。';
    set('modelTip',profile==='auto'?'预览时自动判断，采样中保持不变。':tip);
  }
}
// An in-progress download must not change the user's preview or current session.
subscribe(()=>{
  if(phase==='ready'&&decision?.evidence==='partial'&&status().ready)renderProfile();
});
function useModel(value){
  thresholds[Number(head)]=lab.threshold;
  head=value;
  lab.threshold=thresholds[Number(head)];
  view.suggestLine(head);
}
function chooseProfile(value){
  profile=value;
  try{localStorage.setItem('flow.profile',value)}catch{}
  preferProfile(profile==='head');
  if(phase==='ready')return refreshPreview();
  useModel(profile==='head');
  configure();
}
$('profile').onclick=e=>{
  const b=e.target.closest('button');
  if(!b||active()||phase==='loading'||profile===b.value)return;
  chooseProfile(b.value);
};
$('rescan').onclick=()=>{if(phase==='ready'&&auto())refreshPreview()};
function recentSites(){
  const seen=new Map();
  for(const r of records.list())if(r.place&&!seen.has(r.place))seen.set(r.place,r);
  return [...seen.values()].slice(0,12);
}
function applySettings(r){
  if(phase!=='idle')return;
  opt.mode=r.mode;
  opt.timer=r.timer;
  opt.target=r.target||300;
  opt.direction=r.direction||'both';
  opt.repeat=!!r.repeat && down();
  $('place').value=r.place;
  const zone=parseZone(r.zone,r.mode);
  const adjusted=zone&&view.applyZone(r.mode,zone);
  if(r.source!=='manual'){
    profile=r.selection==='auto'?'auto':r.head?'head':'body';
    useModel(!!r.head);preferProfile(head);
    if(r.sensitivity>=40&&r.sensitivity<=90)lab.threshold=100-r.sensitivity;
    facing=r.facing==='user'?'user':'environment';
  }
  configure();
  toast(adjusted?'原线太靠边，已向内调整，请核对范围':zone?'已套用设置，请核对机位和范围':'已套用设置，请核对范围');
}
function selectSite() {
  const sites=recentSites();
  dialog('最近点位','<p>选择点位可填入名称。打开预览前，还可套用上次的范围和采样设置。</p>'+
    sites.map((r,i)=>'<div class="site"><button data-place="'+i+'"><b>'+escape(r.place)+'</b><small>'+escape(method(r))+' · '+(r.timer==='up'?'正计时':duration(r.target))+(r.repeat?' · 连续':'')+'</small></button>'+(phase==='idle'?'<button data-use="'+i+'">套用设置</button>':'')+'</div>').join(''));
  for(const b of document.querySelectorAll('.site button')) b.onclick=()=>{
    $('modal').close();
    if(b.dataset.use!=null)applySettings(sites[b.dataset.use]);
    else $('place').value=sites[b.dataset.place].place;
  };
}
$('recent').onclick=selectSite;
$('repeat').onchange=()=>{
  opt.repeat=$('repeat').checked;
  configure();
};
window.addEventListener('flow-reuse',e=>applySettings(e.detail));
view.paths=new Map();
let lastFrame=0,flashTimeout;
$('tune').onclick=()=>{
  dialog('识别设置','<h3>识别灵敏度 <span id="sense"></span></h3><input aria-label="识别灵敏度" id="sensitivity" type="range" min="40" max="'+(head?85:90)+'" value="'+(100-lab.threshold)+'"><p>越高越容易识别远处行人，也可能误检。默认全身 83，人头 70。</p>'+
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
  checkView.reset();
  set('advice','完整穿过绿带才计数');
  $('precheck').dataset.level='checking';
  data=blank();
  view.mode=opt.mode;
  view.direction=opt.direction;
  view.tracks=[];
  set('seen','正在识别画面…');
  view.draw();
  lastMedia=-1;
  meters(0);
}
function configure(){
  for(const key of ['mode','direction'])choice(key,opt[key]);
  const preset=down()&&[60,300,600].includes(opt.target);
  choice('duration',preset?String(opt.target):'custom');
  $('duration').lastElementChild.innerHTML=preset?'更多'+icon('ChevronDown'):down()?formatTime(opt.target):'正计时';
  $('duration').lastElementChild.classList.toggle('long',down()&&opt.target>=3600);
  $('duration').lastElementChild.setAttribute('aria-label','更多时长、自定义或正计时');
  show('repeatRow',down());show('upText',!down());
  $('repeat').checked=opt.repeat;
  set('repeatTip','每 '+duration(opt.target)+' 自动保存');
  show('directions',!area());
  $('mode').lastElementChild.disabled=source==='manual';

  set('mainLabel',area()?'当前人数':(opt.repeat?'本轮':'累计')+(opt.direction==='both'?'人次':opt.direction==='in'?'进入':'离开'));
  set('inLabel',area()?'峰值人数':'进入');set('outLabel',area()?'平均人数':'离开');
  const icons=document.querySelectorAll('.meter .ico');
  icons[1].outerHTML=icon(area()?'TrendingUp':'ArrowDownLeft');
  icons[2].outerHTML=icon(area()?'ChartNoAxesColumn':'ArrowUpRight');
  set('timeLabel',opt.repeat?'本轮剩余':down()?'剩余时间':'已用时间');
  resetPreview();render();
}
for(const key of ['mode','duration','direction']){
  $(key).onclick=e=>{
    const b=e.target.closest('button');
    if(!b||active()||phase==='loading')return;
    if(key==='duration'){
      if(b.value==='custom')return customDuration(opt.target,t=>{opt.timer=t?'down':'up';if(t)opt.target=t;else opt.repeat=false;configure()});
      opt.target=Number(b.value);opt.timer='down';
    }else{
      const changed=opt[key]!==b.value;opt[key]=b.value;
      if(changed&&key==='mode'&&phase==='ready'&&profile==='auto'&&auto())return refreshPreview();
    }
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
  if(phase==='ready')return area()?(head?'框选头部经过的区域':'框选脚步经过的区域'):head?'让头部穿过绿带':'让脚步穿过绿带';
  if(phase==='paused')return '采样已暂停，继续后恢复计数';
  if(phase==='running')return source==='file'?'按视频时间采样，处理速度取决于设备性能':'请固定机位，并保持应用在前台';
  return area()?'拖动四角调整范围，拖动框内移动区域':compact?'拖动端点或重新划线':'拖动端点调整计数线，也可在画面上重新划线';
}
window.addEventListener('resize',()=>set('hint',hint()));
function button(id,name,text){label(id,name,text);$(id).disabled=false}
function render(){
  const manual=source==='manual',loading=phase==='loading',running=phase==='running',live=auto()&&!loading;
  show('perf',false);show('flash',false);
  $('tune').disabled=loading;
  document.body.dataset.phase=phase;
  renderUpdates();
  document.body.dataset.source=source;
  document.body.dataset.model=live?(head?'head':'body'):'';
  show('reverse',!area()&&!active()&&!manual&&!loading);
  show('recent',!active()&&recentSites().length>0);
  document.body.classList.toggle('active',active());
  document.body.classList.toggle('live',live);
  view.example=!live;view.editable=!active()&&!loading&&!manual;
  if(live&&video.videoHeight)$('screen').style.setProperty('--ratio',video.videoWidth/video.videoHeight);
  $('overlay').style.touchAction=view.editable?'none':'auto';
  $('overlay').style.cursor=view.editable?'crosshair':'default';
  show('still',!live&&!manual);show('video',live);show('frame',!manual);
  show('manualPad',manual);show('loading',loading);show('status',!manual);
  const preview=source==='camera'&&phase==='ready'&&!area();
  show('precheck',preview);
  if(area())set('mainLabel',phase==='ready'?'预览人数':'当前人数');
  document.querySelector('.meters').hidden=preview;
  show('audit',!!trial);show('activity',!trial);
  if(trial)refreshAudit();
  show('zoom',!manual&&!loading&&!trial);show('boxes',!manual&&!loading);
  show('flip',source==='camera'&&phase==='ready');
  show('reset',view.editable);
  set('hint',hint());
  $('hint').parentElement.dataset.alert='false';
  $('status').dataset.state=phase;
  $('status').lastElementChild.textContent=loading?'准备中':running?'采样中':phase==='paused'?'已暂停':phase==='ready'?(source==='camera'?'实时预览':'视频预览'):sourceName();
  if(live&&phase==='ready')$('status').lastElementChild.textContent=(source==='file'?'视频':'预览')+' · '+(head?'人头':'全身');
  renderProfile();show('options',!active());show('session',active());
  $('options').inert=loading;
  $('offline').disabled=active();$('history').disabled=active();$('help').disabled=running;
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
    button('secondary','Square',trial?'结束试数':'结束采样');
    if(trial){
      label('primary',running?'Pause':'Play',running?'暂停试数':'继续试数');
      $('status').lastElementChild.textContent=running?'试数中':'试数暂停';
    }
    roundInfo();
    set('activityTitle',area()?'最近人数变化':'最近通行');
    drawEvents();
  }
  view.resize();

}
function inZone(t){
  const {a,b}=view.zone;
  const x=t.x+t.w/2,y=t.y+t.h*(t.head ? .5 : .94);
  return (x-a.x)*(x-b.x)<=0&&(y-a.y)*(y-b.y)<=0;
}
function meters(s){
  const clock=formatTime(down()?Math.ceil(opt.target-s):s);
  set('clock',clock);$('clock').classList.toggle('long',clock.length>5);
  $('progress').firstElementChild.style.width=down()?Math.min(100,100*s/opt.target)+'%':'0';
  if(area()&&(phase==='ready'||(active()&&!session.areaReady))){
    set('count','—');set('nIn','—');set('nOut','—');
    return;
  }
  set('count',String(count()));
  set('nIn',area()?String(data.peak):opt.direction==='out'?'—':String(data.forward));
  set('nOut',area()?String(average(s)):opt.direction==='in'?'—':String(data.backward));
}
function average(s){
  if(!s||!session)return 0;
  const extra=Math.max(0,s-session.last);
  const duration=area()?session.observed+extra:s;
  return duration?+((session.sum+data.current*extra)/duration).toFixed(1):0;
}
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
  if(phase!=='running'||source!=='manual')return;
  tick();if(phase!=='running'||!undo.length)return;
  data[undo.pop()]--;$('undo').disabled=!undo.length;events.shift();drawEvents();meters(elapsed());
};
function closeMedia(){
  seq++;preparing=false;releaseDetector();
  if(stream){for(const t of stream.getTracks())t.stop();stream=null}
  video.pause();video.srcObject=null;video.removeAttribute('src');video.load();
  if(fileURL)URL.revokeObjectURL(fileURL);
  fileURL='';selectedFile=null;source='';phase='idle';view.tracks=[];lastMedia=-1;
}
function exit(message=''){
  zoom(false);closeMedia();undo=[];configure();warn(message);
}
function loadingText(text){
  $('loading').querySelector('p').textContent=text;
  show('bytes',false);set('byteLabel','');set('estimate','');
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
  return ({NotAllowedError:'请在浏览器的网站权限中允许使用相机，或改用手动计数。',NotFoundError:'没有找到摄像头。可改用本地视频或手动计数。',NotReadableError:'摄像头可能被占用，请关闭其他相机应用后重试。',SecurityError:'系统禁止调用摄像头，请检查相机权限。'})[e.name]||e.userMessage||'无法启动识别，请更新系统浏览器后重试，或改用手动计数。';
}
function problem(userMessage){return Object.assign(new Error(userMessage),{userMessage})}
function releaseDetector(){
  revision++;
  preparation?.abort();preparation=null;
  detect?.dispose?.();detect=null;decision=null;
}
async function refreshPreview(){
  if(!auto()||active())return;
  const token=++seq;
  releaseDetector();
  const controller=preparation=new AbortController();
  phase='loading';warn();render();
  preparing=true;
  const progress=(label,message)=>{
    if(seq!==token)return;
    loadingText(label);
    set('byteLabel',message);
  };
  progress(profile==='auto'?'准备自动识别':'准备'+(profile==='head'?'人头':'全身')+'识别','检查本机离线文件…');
  if(innerWidth<=960)scrollTo({top:0,behavior:'instant'});
  try{
    const result=await chooseDetector({
      video,mode:opt.mode,profile,file:source==='file',signal:controller.signal,progress,
      onDownload:(isHead,state)=>{
        if(seq!==token)return;
        progress((state.verifying&&state.done===state.total?'校验':'下载')+(isHead?'人头':'全身')+'模型和引擎',meterText(state));
        show('bytes',true);$('bytes').value=state.percent;set('estimate',estimate(state));
      }
    });
    if(seq!==token){result.run.dispose?.();return}
    detect=result.run;decision=result;preferProfile(result.profile==='head');
    const changed=head!==(result.profile==='head');
    useModel(result.profile==='head');
    preparing=false;phase='ready';configure();lastSeen=performance.now();
    if(changed&&!area()&&view.customLine)toast('已保留原线，请对准'+(head?'头部':'脚步')+'经过的位置');
  }catch(e){if(token===seq){console.warn(e);exit(friendly(e))}}
}
async function openMedia(kind,file){
  closeMedia();preparing=false;const token=seq;
  source=kind;selectedFile=file;phase='loading';warn();render();
  if(innerWidth<=960)scrollTo({top:0,behavior:'instant'});
  try{
    if(kind==='camera'){
      if(!navigator.mediaDevices?.getUserMedia)throw problem('当前系统组件无法打开相机，请更新系统浏览器。');
      loadingText('请允许使用摄像头');
      const capture=await getCamera();
      if(token!==seq){capture.getTracks().forEach(t=>t.stop());return}
      stream=capture;
      capture.getVideoTracks()[0].onended=()=>{if(stream===capture)lost('摄像头已断开')};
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
    await refreshPreview();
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
  if(document.body.classList.contains('zoom'))zoom(false);
  if(phase==='idle')openMedia('camera');
  else if(phase==='ready')start();
  else if(phase==='running')pause();
  else if(phase==='paused')resume();
};
$('secondary').onclick=()=>{
  if(!active())return exit();
  if(trial){
    if(phase==='running')return pause('正在结束试数…',()=>finish('手动结束'));
    return finish('手动结束');
  }
  if(phase==='running')return pause('已暂停，等待确认。',()=>confirmEnd(true));
  confirmEnd(false);
};
function confirmEnd(resumeAfter){
  if(!active())return;
  const pending=auto()&&(!session.frames||(area()&&session.observed<.0005));
  const result=pending?'本轮未完成识别':area()?'峰值 '+data.peak+' 人':'累计 '+count()+' 人次';
  dialog(opt.repeat?'结束连续采样？':'结束并保存本轮？','<p>'+(opt.repeat?'已完成 '+batch.rows.length+' 轮，本轮将按实际时长保存。<br>':'')+'已采样 '+formatTime(elapsed())+'，'+result+'。</p><button class="primary" id="saveRound">结束并保存</button><button class="outline" id="keepRound">'+(resumeAfter?'继续采样':'保持暂停')+'</button>');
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
  if(capture?.pause)return capture.pause.at;
  if(phase!=='running')return session.held;
  return source==='file'?session.videoTime-batch.offset:session.held+(performance.now()-session.since)/1000;
}
function integrate(s){
  if(session.areaReady){
    const span=Math.max(0,s-session.last);
    session.observed+=span;
    session.sum+=data.current*span;
  }
  session.last=s;
}
function tick(s=elapsed()){
  if(phase!=='running')return elapsed();
  if(capture){
    // Keep the clock live, but integrate occupancy only to the capture time.
    const due=down()&&s>=opt.target;
    meters(due?opt.target:s);
    if(due&&!capture.pause)set('note','正在处理本轮最后一帧…');
    return s;
  }
  return advance(s);
}
// Settle through the last capture, even if the display is already paused.
function advance(s){
  if(opt.repeat)while(s>=opt.target)s=rollover(s);
  if(down()&&s>=opt.target){finish('倒计时结束');return opt.target}
  integrate(s);meters(s);
  return s;
}
function trialTip(){
  return (opt.direction==='both'?'双向都算':opt.direction==='in'?'只数进入':'只数离开')+'，每过一人点一次 +1';
}
function refreshAudit(){
  set('marked',String(trial.taps));
  $('unmark').disabled=phase!=='running'||!trial.taps;
  $('tally').disabled=phase!=='running';
}
function beginAudit(){
  if(phase!=='ready'||source!=='camera'||area())return;
  trial={options:{...opt},taps:0};
  Object.assign(opt,{timer:'down',target:30,repeat:false});
  configure();start();
}
$('tryCount').onclick=()=>{
  dialog('30 秒机位核对','<p>固定手机，核对画面中的进出箭头。'+trialTip()+'。结束后对照自动识别结果，试数不会写入采样记录。</p><button id="beginTrial" class="primary">开始试数</button>');
  $('beginTrial').onclick=()=>{$('modal').close();beginAudit()};
};
function mark(step){
  if(!trial||phase!=='running')return;
  if(tick()>=opt.target||!trial)return;
  trial.taps=Math.max(0,trial.taps+step);refreshAudit();
}
$('tally').onclick=()=>mark(1);
$('unmark').onclick=()=>mark(-1);
function endAudit(reason){
  const {options,taps}=trial,s=Math.min(30,elapsed()),seen=count();
  const audit={seen,frames:session.frames,head,incomplete:session.incomplete,truth:taps||null,
    fps:session.frames*1000/Math.max(1,session.wall),moving:checkView.stats.moving>=2};
  release();view.paths.clear();trial=session=batch=null;
  Object.assign(opt,options);
  if(reason!=='手动结束'&&reason!=='倒计时结束'){exit('试数中断，'+reason);return}
  phase='ready';configure();
  video.play().catch(()=>{if(phase==='ready'&&source==='camera')exit('请重新打开摄像头')});
  const token=seq;
  const next=down()?duration(opt.target)+(opt.repeat?' / 轮':''):'正计时';
  trialReport(audit,directions[opt.direction],formatTime(s),next,retry=>{
    if(seq!==token||phase!=='ready'||source!=='camera'||document.hidden||!stream?.active){
      toast('摄像头不可用，请重新打开');return;
    }
    if(retry)beginAudit();else start();
  });
}
function start(){
  warn();revision++;undo=[];events=[];data=blank();
  checkView.reset();
  view.cancelDrag();
  tracker=new PeopleTracker(view.config);
  session={started:Date.now(),place:$('place').value.trim(),held:0,since:performance.now(),last:0,sum:0,observed:0,areaReady:false,videoTime:0,frames:0,cost:0,wall:0};
  if(auto()&&video.videoHeight)session.aspectRatio=+(video.videoWidth/video.videoHeight).toFixed(4);
  batch={id:String(session.started)+'-'+Math.random().toString(36).slice(2,8),start:session.started,offset:0,rows:[],saved:true};
  if(source==='file')video.currentTime=0;
  phase='paused';resume();
  if(innerWidth<=960)scrollTo({top:0,behavior:'instant'});
}
function resume(){
  if(document.hidden || (source==='camera'&&!stream))return;
  phase='running';revision++;lastMedia=-1;
  if(auto()){
    // File time is frozen while paused. Its next frame belongs to the same tracks.
    if(source==='camera'){
      tracker.clearTracks();view.paths.clear();
      checkView.interrupt();session.previousCapture=null;
      session.areaReady=false;session.waitingForBody=false;
    }
    view.tracks=[];lastFrame=0;
    if(source==='camera'&&stream)video.play().catch(()=>{if(phase==='running')pause('播放被中断，请点击继续采样。')});
  }
  session.since=lastFrame=lastSeen=performance.now();
  set('note',source==='file'?'按视频时间逐帧采样，视频结束时自动结算。':source==='camera'?(head?'固定机位，确保头部清晰可见。':'保持手机固定，并让行人的脚部清晰入镜。'):'每通过一人，点按对应方向。');
  render();keepAwake();tick();
}
function pause(reason='暂停期间不计时、不计数。',after){
  if(phase!=='running')return;
  const at=elapsed();
  if(capture){
    if(!capture.pause){
      capture.pause={at,reason,after};
      phase='paused';session.held=at;
      video.pause();release();zoom(false);render();
      $('primary').disabled=$('secondary').disabled=true;
      if(trial)$('tally').disabled=$('unmark').disabled=true;
      set('note','已暂停，正在处理最后一帧…');
    }
    return;
  }
  pauseAt({at,reason,after});
}
function pauseAt({at,reason,after}){
  const s=advance(at);
  if(!active())return;
  session.held=s;phase='paused';revision++;
  if(auto())video.pause();
  release();set('note',reason);zoom(false);render();
  after?.();
}
function settleCapture(frame){
  if(capture!==frame)return;
  capture=null;
  if(frame.pause)pauseAt(frame.pause);
  else tick();
}
function roundInfo(){
  const n=batch.rows.length;
  if(trial){
    set('phase','核对'+directions[opt.direction]+'过线人次');
    if(phase==='running')set('note',trialTip()+'。试数不写入记录。');
    show('rounds',false);return;
  }
  set('phase',(phase==='paused'?'已暂停':opt.repeat?'第 '+(n+1)+' 轮':'正在采样')+(session.place?' · '+session.place:''));
  $('info').innerHTML=details([['采样来源',sourceName()],['计数方式',(area()?'区域计数':directions[opt.direction]+'过线')+(auto()?(head?' · 人头':' · 全身'):'')],['计时方式',down()?duration(opt.target)+(opt.repeat?' / 轮':'倒计时'):'正计时']]);
  show('rounds',opt.repeat);
  if(!opt.repeat)return;
  if(phase==='running')$('status').lastElementChild.textContent='采样中 · 第 '+(n+1)+' 轮';
  const completed=batch.rows.slice(-3).reverse();
  $('rounds').innerHTML='<div class="roundHead">'+icon('Repeat2')+'每 '+duration(opt.target)+' 自动保存'+(n?' · 已完成 '+n+' 轮':'')+'</div>'+
    completed.map(r=>'<div class="topline"><span>第 '+r.round+' 轮</span><b>'+summary(r)+'</b></div>').join('')+
    (!batch.saved?'<p class="error">本机存储不足，请结束并导出本组。</p>':'');
}
function saveWindow(reason,s){
  integrate(s);
  const stored=source==='manual'?null:view.zone;
  const row={id:crypto.randomUUID?.()||Date.now()+'-'+Math.random(),started:session.started,place:session.place,
    source,...opt,seconds:Math.round(s*1000)/1000,total:area()?data.total:count(),forward:opt.direction==='out'?0:data.forward,backward:opt.direction==='in'?0:data.backward,current:data.current,peak:data.peak,average:average(s),reason};
  if(opt.repeat){row.batch=batch.id;row.round=batch.rows.length+1;}
  if(auto()){
    row.selection=profile;row.modelReason=decision?.reason||'';
    if(!area())row.gate='band-v1';
    row.head=head;row.sensitivity=100-lab.threshold;
    row.fps=session.wall?+(session.frames*1000/session.wall).toFixed(1):0;
    row.ms=session.frames?Math.round(session.cost/session.frames):0;
    row.frames=session.frames;
    if(source==='camera'&&!area()){
      row.quality={...checkView.stats};
      row.coveredSeconds=+Math.min(s,session.covered||0).toFixed(3);
    }
    if(source==='camera')row.facing=stream?.getVideoTracks()[0]?.getSettings?.().facingMode||facing;
    row.modelHash=assets.find(a=>a.path===(head?'vision/head.onnx':'vision/efficientdet.tflite'))?.hash.slice(0,12);
    row.aspectRatio=session.aspectRatio;
    if(session.incomplete)row.incomplete=true;
    if(area())row.observedSeconds=+(session.observed.toFixed(3));
    row.zone=[stored.a,stored.b].map(p=>[p.x,p.y].map(n=>n.toFixed(4)).join(',')).join(' / ');
  }
  normalizeResult(row);
  batch.rows.push(row);
  batch.saved=records.add(row)&&batch.saved;
}
function rollover(s){
  const size=opt.target;
  saveWindow('本轮到时',size);
  batch.offset+=size;
  const left=Math.max(0,s-size);
  session.started=source==='file'?batch.start+batch.offset*1000:Math.round(Date.now()-left*1000);
  session.since+=size*1000-session.held*1000;
  session.incomplete=false;
  session.observed=0;
  checkView.reset();session.previousCapture=null;session.covered=0;
  session.held=session.sum=session.last=session.frames=session.cost=session.wall=0;
  if(source!=='file')lastFrame=session.since;
  tracker.nextWindow();
  data={...blank(),current:data.current,peak:area()?data.current:0,total:area()?(head?null:tracker.total):0};
  events=[];undo=[];$('undo').disabled=true;
  drawEvents();roundInfo();
  if(source==='camera')set('note',head&&area()?'四分区精扫较慢，画面标记会延迟。请固定机位。':'请保持手机固定，连续采样中。');
  toast(batch.saved?'第 '+batch.rows.length+' 轮已保存 · '+summary(batch.rows.at(-1)):'记录暂存于内存，请结束并导出');
  return left;
}
function finish(reason){
  if(!active())return;
  const stopTime=elapsed();
  // Page closure or device loss can interrupt a frame even while paused.
  if(capture){session.incomplete=true;capture=null}
  if(trial)return endAudit(reason);
  let s=stopTime;
  if(opt.repeat)while(s>opt.target) s=rollover(s);
  s=Math.min(s,down()?opt.target:Infinity);
  if(s>=0.001||!batch.rows.length||(!area()&&count())||session.frames)saveWindow(reason,s);
  const {rows,saved}=batch;
  const previousSource=source;
  const previousFile=selectedFile;
  view.paths.clear();
  phase='idle';release();zoom(false);closeMedia();warn();
  session=batch=null;render();
  let repeatNow=false;
  report(rows.at(-1),false,saved,rows,()=>{repeatNow=true});
  $('modal').addEventListener('close',()=>{
    configure();
    if(!repeatNow)return;
    if(previousSource==='manual'){$('manual').click();start()}
    else openMedia(previousSource,previousFile);
  },{once:true});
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
  const limit=head&&area()?15000:4000;
  if(capture&&performance.now()-capture.started>limit){
    // Never wait indefinitely for a stalled worker. Reject its eventual reply.
    const frame=capture;
    revision++;
    session.incomplete=true;
    settleCapture(frame);
    if(phase==='running')pause('识别超时，部分数据缺失，请检查后继续。');
  }else if(!capture&&phase==='running'&&auto()&&performance.now()-lastSeen>limit){
    session.incomplete=true;
    pause('视频或识别已停顿，请检查画面再继续。');
  }
  tick();
},160);

function checkCamera(boxes,elapsedMs){
  const code=checkView.update(video,boxes,view.zone,head,lastSeen,elapsedMs);
  const alert=['line','crowd','moving','changed','small','slow'].includes(code);
  if(phase==='ready'){
    set('advice',advice(code,head));
    const level=alert?'warn':code==='clear'?'ok':'checking';
    if($('precheck').dataset.level!==level)$('precheck').dataset.level=level;
  }else if(phase==='running'){
    set('hint',alert?advice(code,head):hint());
    const node=$('hint').parentElement;
    if(node.dataset.alert!==String(alert))node.dataset.alert=String(alert);
  }
}
async function scan(now){
  requestAnimationFrame(scan);
  if(busy||!auto()||!detect||!['ready','running'].includes(phase)||document.hidden||video.readyState<2||video.seeking)return;
  const stepping=phase==='running'&&source==='file';
  const mediaTime=video.currentTime;
  if(!stepping&&(now-lastScan<(phase==='running'?80:185)||mediaTime===lastMedia))return;
  let frame;
  if(phase==='running'&&source==='camera'){
    const started=performance.now();
    const at=tick();
    if(phase!=='running')return;
    frame=capture={at,started};
  }
  const check=revision;
  busy=true;lastScan=now;lastMedia=mediaTime;
  try{
    const before=performance.now();
    const detections=(await detect(video,head&&area())).filter(b=>b.score>=lab.threshold/100);
    if(check!==revision)return;
    lastSeen=performance.now();
    if(phase==='running'||frame?.pause){
      const s=frame?frame.at:tick();if(!active())return;
      if(frame&&!area()){
        const delta=s-session.previousCapture;
        if(session.previousCapture!=null&&delta>0&&delta<=1)session.covered=(session.covered||0)+delta;
        session.previousCapture=s;
      }
      session.frames++;session.cost+=lastSeen-before;
      session.wall+=Math.max(lastSeen-before,lastSeen-lastFrame);lastFrame=lastSeen;
      if(!frame?.pause&&!trial&&source==='camera'&&!area()&&session.frames>=4){set('note',session.frames*1000/session.wall<warnBelowFps(head)?'处理低于 '+warnBelowFps(head)+' 帧/秒，快速过线可能漏计。可先录像，再导入采样。':head?'固定机位，确保头部清晰可见。':'固定机位，确保行人脚部清晰入镜。')}
      if(!frame?.pause&&head&&area()&&source==='camera')set('note','四分区精扫较慢，画面标记会延迟。请固定机位。');
      if(lab.perf){
        set('perf',(session.frames*1000/Math.max(1,session.wall)).toFixed(1)+' 帧/秒 · '+Math.round(lastSeen-before)+' ms');
        show('perf',true);
      }
      const prev=data;
      data=head&&area()?headCount(detections,view.config,data.peak):tracker.update(detections,source==='file'?mediaTime*1000:frame.started);
      // Never treat camera startup as an empty region. Body tracking requires
      // a second observation to confirm a new person, even in a still scene.
      if(area()&&!session.areaReady){
        session.areaReady=head||session.waitingForBody||data.current>0||!detections.some(inZone);
        session.waitingForBody=!session.areaReady;
      }
      view.tracks=data.tracks;
      if(lab.trails&&!(head&&area())){
        const next=new Map();
        for(const t of data.tracks)next.set(t.id,[...(view.paths.get(t.id)||[]).slice(-15),t.point]);
        view.paths=next;
      }
      changed(prev,s);
    }else{
      view.tracks=detections;
      if(area()){
        // A preview is one observation. Never seed a formal peak or average from it.
        set('count',String(detections.filter(inZone).length));
      }
      if(source==='camera'&&!area())set('seen','当前画面识别到 '+detections.length+' 人');
    }
    view.draw();
    if(source==='camera'&&!area()){
      // Optional hints must never interrupt capture or change its result.
      try{checkCamera(detections,lastSeen-before)}catch{checkView.interrupt()}
    }
    // Decode at fixed video-time offsets. Slow phones take longer but do not skip people.
    if(stepping){
      const end=Math.min(video.duration,down()&&!opt.repeat?opt.target:Infinity);
      session.videoTime=Math.min(end,session.videoTime+0.125);
      if(session.videoTime>=end){
        finish(down()&&!opt.repeat&&opt.target<=video.duration?'倒计时结束':'视频结束');
      }else video.currentTime=session.videoTime;
    }
  }catch(e){
    if(check===revision){console.warn(e);lost('本机识别中断，请重试或切换模型')}
  }finally{
    busy=false;
    if(frame)settleCapture(frame);
  }
}
configure();
requestAnimationFrame(scan);

function getCamera(){
  return navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:24}}});
}
$('boot').remove();
