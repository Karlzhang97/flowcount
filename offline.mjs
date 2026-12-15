import {show} from './dialogs.mjs';
import {icon} from './icons.mjs';
const button=document.getElementById('offline');
const sw=navigator.serviceWorker;
const standalone=()=>navigator.standalone||matchMedia('(display-mode: standalone)').matches;
let promptInstall,checking=false,updateReady=false;
const labels={loading:'准备离线',ready:'离线就绪',error:'离线未就绪'};
function state(value){
  button.dataset.state=value;
  button.innerHTML=icon(value==='ready'?'CircleCheck':value==='loading'?'Hourglass':'Download')+labels[value];
  if(document.querySelector('#modal[open] #offlineStatus'))instructions();
}
function instructions(){
  const status=button.dataset.state;
  const tip=status==='ready'?'本机已保存应用和两套识别模型。请开飞行模式，关闭应用后重新打开，试测一次。':
    status==='loading'?'首次准备约 61 MB。请保持联网，暂时不要关闭页面。':
    '请使用系统浏览器，检查网络和存储空间后重试。未就绪时请勿依赖断网启动。';
  show('离线使用',(updateReady?'<p class="delta">新版已准备好。结束采样后，关闭所有本应用窗口，再打开即可更新。无需清除网站数据。</p>':'')+'<h3 id="offlineStatus">'+labels[status]+'</h3><p>'+tip+'</p>'+
    (standalone()?'':'<h3>安装到手机桌面</h3><p>iPhone 请用 Safari，点分享，选择「添加到主屏幕」。安卓请用 Chrome，打开菜单，选择「安装应用」或「添加到主屏幕」。</p><p>安装后请联网从桌面图标打开一次，在那里确认「离线就绪」。</p>')+
    '<p>离线副本仅供本人在可信设备使用，可在无网络时打开。清理网站数据可能移除模型和记录，重要数据请先导出。</p>'+
    (promptInstall&&!standalone()?'<button id="installNow" class="primary">安装到桌面</button>':'')+
    (status!=='loading'?'<button id="verify" class="outline">'+(status==='ready'?'重新检查':'重试离线准备')+'</button>':''));
  const install=document.getElementById('installNow');
  if(install)install.onclick=async()=>{const p=promptInstall;promptInstall=null;await p.prompt();install.hidden=true};
  const verify=document.getElementById('verify');
  if(verify)verify.onclick=()=>{navigator.storage?.persist?.().catch(()=>{});check(true)};
}
function verify(worker,repair){
  return new Promise(resolve=>{
    const channel=new MessageChannel();
    const finish=value=>{clearTimeout(timeout);channel.port1.close();resolve(value)};
    const timeout=setTimeout(()=>finish(false),repair?180000:10000);
    channel.port1.onmessage=e=>finish(e.data);
    worker.postMessage(repair?'repair':'verify',[channel.port2]);
  });
}
function pendingUpdate(){
  updateReady=true;button.classList.add('newVersion');
  if(document.querySelector('#modal[open] #offlineStatus'))instructions();
}
async function check(repair=false){
  if(checking)return;
  checking=true;
  state('loading');
  try{
    if(!sw||!window.isSecureContext)throw Error('Unsupported');
    if(!sw.controller){
      const reg=await sw.register('./sw.js',{scope:'./',updateViaCache:'none'});
      const worker=reg.installing||reg.active;
      if(!worker)throw Error('Unavailable');
      await new Promise((resolve,reject)=>{
        const end=setTimeout(reject,180000);
        const change=()=>{
          if(!sw.controller&&worker.state!=='redundant')return;
          clearTimeout(end);
          sw.removeEventListener('controllerchange',change);
          worker.removeEventListener('statechange',change);
          sw.controller?resolve():reject();
        };
        sw.addEventListener('controllerchange',change);
        worker.addEventListener('statechange',change);
        change();
      });
    }
    const reg=await sw.getRegistration('./');
    if(reg){
      const watch=()=>{
        const worker=reg.installing;
        if(worker)worker.onstatechange=()=>{if(worker.state==='installed')pendingUpdate()};
        if(reg.waiting)pendingUpdate();
      };
      reg.onupdatefound=watch;watch();
      if(repair&&navigator.onLine)reg.update().catch(()=>{});
    }
    state(await verify(sw.controller,repair)?'ready':'error');
  }catch{state('error')}finally{checking=false}
}
sw?.addEventListener('message',e=>{
  if(e.data?.type==='flow-install'&&button.dataset.state==='loading'){
    button.textContent='离线 '+e.data.percent+'%';
    const label=document.getElementById('offlineStatus');
    if(label)label.textContent='离线文件准备进度 '+e.data.percent+'%';
  }
});
button.hidden=false;
button.onclick=instructions;
document.getElementById('history').setAttribute('aria-label','采样记录');
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();promptInstall=e});
window.addEventListener('appinstalled',()=>promptInstall=null);
window.addEventListener('online',()=>{if(button.dataset.state==='error')check(true)});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)check()});
check();
