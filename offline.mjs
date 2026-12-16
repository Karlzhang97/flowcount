import {show} from './dialogs.mjs';
import {icon} from './icons.mjs';
import {estimate,meterText,prefer,readyFor,restore,status,subscribe} from './downloads.mjs';
const $=id=>document.getElementById(id);
const button=$('offline');
const sw=navigator.serviceWorker;
const standalone=()=>navigator.standalone||matchMedia('(display-mode: standalone)').matches;
let promptInstall,checking,updateReady=false,shellReady=false,early=false,selected='body';
try{if(localStorage.getItem('flow.profile')==='head')selected='head'}catch{}
prefer(selected);
const labels={loading:'准备离线',ready:'离线就绪',error:'离线未就绪'};
const title=profile=>profile==='head'?'密集 · 人头':'常规 · 全身';
function state(value){
  const changed=button.dataset.state!==value;
  button.dataset.state=value;
  if(changed)button.innerHTML=icon(value==='ready'?'CircleCheck':value==='loading'?'Hourglass':'Download')+labels[value];
  if(changed&&$('modal').open&&$('offlineStatus'))instructions();
}
function display(){
  if(!shellReady&&!early)return;
  const all=status();
  state(all.ready&&shellReady?'ready':all.error?'error':'loading');
  if(!all.error&&(!all.ready||!shellReady))button.textContent='离线 '+Math.min(99,all.percent)+'%';
  if(!$('modal').open||!$('modelProgress'))return;
  for(const profile of ['body','head']){
    const s=status(profile);
    $('percent-'+profile).textContent=s.ready?'已就绪':s.percent+'%';
    $('bar-'+profile).value=s.percent;
    $('estimate-'+profile).textContent=s.ready?'可断网使用':s.error?'请检查网络和本机空间后重试':s.active||s.verifying?meterText(s).split(' · ')[1]+' · '+estimate(s):'等待下载';
  }
  $('installDetails').textContent=all.ready?'两个模式都能离线使用':all.error?'部分文件需要重试':'优先准备'+title(selected).replace(' · ','')+'，已完成的分块会保留。';
}
function instructions(){
  const phase=button.dataset.state;
  const tip=phase==='ready'?'请打开飞行模式，关闭应用后重新打开，试测一次。':
    phase==='loading'?'首次下载请保持联网，当前模式准备好就能先用。':
    '请用系统浏览器，检查网络与可用空间。准备完成前不要依赖离线启动。';
  const rows=['body','head'].map(p=>'<div class="package"><div class="topline"><b>'+title(p)+'</b><b id="percent-'+p+'"></b></div><progress id="bar-'+p+'" aria-label="'+title(p)+'下载进度" max="100" value="0"></progress><small id="estimate-'+p+'"></small></div>').join('');
  show('离线使用',(updateReady?'<p class="delta">新版已准备好。结束采样后，关闭所有本应用窗口，再打开即可更新。无需清除网站数据。</p>':'')+
    '<h3 id="offlineStatus">'+labels[phase]+'</h3>'+(shellReady||early?'<div id="modelProgress">'+rows+'<p id="installDetails"></p></div>':'')+'<p>'+tip+'</p>'+
    (standalone()?'':'<h3>安装到手机桌面</h3><p>iPhone 请用 Safari，点分享，选择「添加到主屏幕」。安卓请用 Chrome，打开菜单，选择「安装应用」或「添加到主屏幕」。</p><p>安装后请联网从桌面图标打开一次，在那里确认「离线就绪」。</p>')+
    '<p>清理网站数据可能移除模型和记录，重要数据请先导出。</p>'+
    (promptInstall&&!standalone()?'<button id="installNow" class="primary">安装到桌面</button>':'')+
    (phase!=='loading'?'<button id="verify" class="outline">'+(phase==='ready'?'重新检查':'重试离线准备')+'</button>':''));
  if(shellReady||early)display();
  const install=$('installNow');
  if(install)install.onclick=async()=>{const p=promptInstall;promptInstall=null;await p.prompt();install.hidden=true};
  const verify=$('verify');
  if(verify)verify.onclick=()=>{navigator.storage?.persist?.().catch(()=>{});check(true)};
}
function verify(worker,repair){
  return new Promise(resolve=>{
    const channel=new MessageChannel();
    const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value)};
    const timer=setTimeout(()=>finish(false),repair?150000:12000);
    channel.port1.onmessage=e=>finish(e.data);
    worker.postMessage(repair?'repair':'verify',[channel.port2]);
  });
}
function pendingUpdate(){
  updateReady=true;button.classList.add('newVersion');
  if($('modal').open&&$('offlineStatus'))instructions();
}
async function init(repair){
  state('loading');
  try{
    if(!sw||!window.isSecureContext)throw Error('Unsupported');
    // On the first visit only, download while the browser installs the shell.
    // Let upgrades migrate their verified copies before requesting any parts.
    const warm=!sw.controller&&window.caches?caches.keys().then(async keys=>{
      const prefix='flowcount-app-'+new URL('./',import.meta.url).href+'-';
      if(keys.some(k=>k.startsWith(prefix)))return false;
      early=true;await restore();return true;
    }).catch(()=>false):null;
    const reg=sw.controller?await sw.getRegistration('./'):await sw.register('./sw.js',{scope:'./',updateViaCache:'none'});
    if(!sw.controller){
      const worker=reg.installing||reg.waiting||reg.active;
      if(!worker)throw Error('No active worker');
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>finish(false),150000);
        const finish=ok=>{
          clearTimeout(timer);
          sw.removeEventListener('controllerchange',change);
          worker.removeEventListener('statechange',change);
          ok?resolve():reject();
        };
        const change=()=>{
          if(!sw.controller&&worker.state!=='redundant')return;
          finish(!!sw.controller);
        };
        sw.addEventListener('controllerchange',change);
        worker.addEventListener('statechange',change);
        change();
      });
    }
    const watch=()=>{
      const worker=reg.installing;
      if(worker)worker.onstatechange=()=>{if(worker.state==='installed')pendingUpdate()};
      if(reg.waiting)pendingUpdate();
    };
    reg.onupdatefound=watch;watch();
    if(repair&&navigator.onLine)reg.update().catch(()=>{});
    if(!await verify(sw.controller,repair))throw Error('Incomplete shell');
    if(!await warm)await restore();
    early=false;shellReady=true;
    display();
    if($('modal').open&&$('offlineStatus'))instructions();
  }catch(e){shellReady=early=false;state('error');console.warn('Offline preparation unavailable',e)}
}
function check(repair=false){
  if(!checking)checking=init(repair).finally(()=>{checking=null});
  return checking;
}
export function preferProfile(head){
  selected=head?'head':'body';prefer(selected);
  if(shellReady)display();
}
export async function availableProfiles(){
  if(checking)await checking;
  return shellReady?['body','head'].filter(p=>status(p).ready):[];
}
export async function prepareProfile(head,show){
  const profile=head?'head':'body';
  preferProfile(head);
  if(checking){
    const stop=subscribe(()=>{if(early&&!status(profile).ready)show(status(profile))});
    if(early)show(status(profile));
    await checking;stop();
  }
  if(!shellReady)return false; // Browsers without persistent storage can use the original files.
  if(status(profile).error)await restore();
  try{
    await readyFor(profile,show);
    return true;
  }catch(e){
    throw Object.assign(new Error('Model download failed'),{userMessage:e.name==='QuotaExceededError'?'本机空间不足，请释放存储后重试。':'当前模型未准备好，请联网重试。已下载的分块会保留，也可先用手动计数。'});
  }
}
subscribe(display);
button.hidden=false;button.onclick=instructions;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptInstall=e});
window.addEventListener('appinstalled',()=>promptInstall=null);
window.addEventListener('online',()=>{if(button.dataset.state==='error')check(true)});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&button.dataset.state!=='loading')check()});
check();
