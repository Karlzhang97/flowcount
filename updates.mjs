// Only the tab that explicitly requested an update may navigate. Other tabs
// keep their UI, including any live camera, in-progress count or open report.
const $=id=>document.getElementById(id);
const sw=navigator.serviceWorker;
const helper=document.body.id==='updater';
const home=new URL('./',import.meta.url);
const idle=()=>helper||document.body.dataset.phase==='idle';
let version=document.querySelector('meta[name=app-version]')?.content;
let registration,original,ready,ignored,checking=false,applying=false,lastCheck=0;
let message=sw?'正在检查更新…':'当前浏览器无法安装离线更新';
let error='';
const watched=new WeakSet();

function ask(worker,type,timeout=6000){
  return new Promise((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    const finish=value=>{clearTimeout(timer);port1.close();resolve(value)};
    const timer=setTimeout(()=>finish(null),timeout);
    port1.onmessage=e=>finish(e.data);
    try{worker.postMessage(type,[port2])}catch(e){clearTimeout(timer);port1.close();reject(e)}
  });
}

export function renderUpdates(){
  const next=ready?.release;
  const changed=!!ready&&ready.worker===sw.controller;
  const preparing=!next&&!error&&(registration?.installing||registration?.waiting);
  const canOpen=helper&&registration&&!checking&&!preparing&&!error&&!next;
  const title=next?(changed?'已启用':'发现新版本')+' v'+next.version:'';
  const retrySetup=!registration&&sw&&$('offline')?.dataset.state==='error';
  const note=retrySetup?'离线安装未完成，请联网后重试':error||(next?(changed?'刷新后使用新版':next.note):message);
  const label=applying?'正在更新…':next?(changed?'刷新页面':'立即更新'):
    preparing?'准备中…':checking?'检查中…':'检查更新';
  const disabled=applying||!sw||(!next&&(!registration&&!retrySetup||checking||preparing))||(next&&!idle());
  $('offline')?.classList.toggle('newVersion',!!next);
  if($('updateBanner')){
    $('updateBanner').hidden=!next||ignored===next.build;
    $('updateTitle').textContent=title;
    $('updateNote').textContent=note;
    $('applyUpdate').textContent=label;
    $('applyUpdate').disabled=!!disabled;
    $('laterUpdate').disabled=applying;
  }
  const panel=$('updatePanel');
  if(!panel)return;
  if(!panel.children.length)panel.innerHTML='<div><strong></strong><span></span></div><button id="checkUpdate"></button>';
  const current=version?'当前版本 v'+version:'应用更新';
  panel.querySelector('strong').textContent=title||current;
  panel.querySelector('span').textContent=next&&!idle()?'请先关闭预览或结束采样，再更新应用。':
    next&&version?current+' · '+note:note;
  const button=$('checkUpdate');
  button.disabled=!!disabled;
  button.textContent=retrySetup?'重试安装':canOpen?'打开应用':label;
  button.dataset.action=next?'apply':'check';
  button.onclick=retrySetup?()=>$('verify')?.click():next?applyUpdate:canOpen?openApp:checkForUpdate;
}

function openApp(){
  if(location.href===home.href)location.reload();
  else location.replace(home.href);
}

async function offer(worker){
  if(!worker||applying)return;
  const release=await ask(worker,'flow:version').catch(()=>null);
  if(worker.state==='redundant'||applying)return;
  if(!release?.build){
    error='暂时无法读取新版信息，请稍后重试';
  }else if(worker===registration.waiting||worker===sw.controller&&worker!==original){
    ready={worker,release};
    error='';
  }
  renderUpdates();
}

function inspect(){
  const worker=registration.installing;
  if(worker&&!watched.has(worker)){
    watched.add(worker);
    error='';
    message='正在后台下载新版…';
    worker.addEventListener('statechange',()=>{
      if(worker.state==='installed')offer(worker);
      if(worker.state==='redundant'&&!applying){
        if(ready?.worker===worker)ready=null;
        if(!registration.installing&&!registration.waiting&&!ready)error='下载或校验失败，当前版本仍可使用。请稍后重试。';
        renderUpdates();
      }
    });
  }
  if(registration.waiting&&registration.waiting!==ready?.worker)offer(registration.waiting);
  renderUpdates();
}

async function checkForUpdate(){
  if(!registration||checking||applying)return;
  lastCheck=Date.now();
  if(!navigator.onLine){
    error=ready?'':'当前离线，联网后可检查更新';
    inspect();
    return;
  }
  checking=true;
  message='正在检查更新…';
  error='';
  renderUpdates();
  try{
    // This request is independent of offline media initialization.
    if(!registration.installing)await registration.update();
    message=registration.installing?'正在后台下载新版…':registration.waiting?'正在读取更新信息…':'已是最新版本';
  }catch{
    if(!ready)error='检查失败，请检查网络后重试';
  }finally{
    checking=false;
    inspect();
  }
}

function activated(worker){
  return new Promise((resolve,reject)=>{
    const done=ok=>{
      clearTimeout(timer);
      sw.removeEventListener('controllerchange',test);
      worker.removeEventListener('statechange',test);
      ok?resolve():reject(Error('Activation failed'));
    };
    const test=()=>{
      if(worker.state==='redundant')done(false);
      else if(sw.controller===worker&&worker.state==='activated')done(true);
    };
    const timer=setTimeout(()=>done(false),20000);
    sw.addEventListener('controllerchange',test);
    worker.addEventListener('statechange',test);
    test();
  });
}

async function applyUpdate(){
  if(!ready||!idle()||applying)return;
  const {worker}=ready;
  applying=true;error='';
  const main=document.querySelector('main');
  if(!helper)main.inert=true;
  renderUpdates();
  try{
    if(worker!==sw.controller){
      const answer=await ask(worker,'flow:apply',18000);
      if(answer==='busy')error='另一个窗口正在预览或采样，请结束后再更新。';
      if(answer!==true)throw Error('Update deferred');
    }
    await activated(worker);
    if(idle()){openApp();return}
  }catch{
    if(!error)error='更新未完成，请重试';
    if(worker.state==='redundant')ready=null;
  }
  applying=false;
  if(!helper)main.inert=false;
  renderUpdates();
}

export function connectUpdates(reg){
  if(registration===reg)return;
  registration=reg;
  original=sw.controller;
  reg.addEventListener('updatefound',inspect);
  sw.addEventListener('controllerchange',()=>{
    if(!applying&&sw.controller&&sw.controller!==original)offer(sw.controller);
  });
  inspect();
  checkForUpdate();
  // Limit background requests when repeatedly switching between apps.
  const resume=()=>{
    if(!document.hidden&&Date.now()-lastCheck>=300000)checkForUpdate();
  };
  window.addEventListener('online',checkForUpdate);
  window.addEventListener('offline',()=>{if(!ready){error='当前离线，联网后可检查更新';renderUpdates()}});
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pageshow',resume);
  setInterval(()=>{if(!document.hidden)checkForUpdate()},1800000);
}

sw?.addEventListener('message',e=>{
  if(e.data==='flow:busy')e.ports[0]?.postMessage(!idle());
});
if($('versionLink')){
  $('versionLink').textContent='v'+version;
  $('applyUpdate').onclick=applyUpdate;
  $('laterUpdate').onclick=()=>{ignored=ready?.release.build;renderUpdates()};
}else if(helper){
  // This URL is outside the cache list of versions that had no update button.
  // It can install a waiting worker without unregistering anything.
  async function start(){
    if(!sw){renderUpdates();return}
    try{
      const reg=await sw.getRegistration(home.href);
      if(!reg?.active||reg.scope!==home.href){openApp();return}
      connectUpdates(reg);
      const active=await ask(reg.active,'flow:version');
      if(active?.version){version=active.version;renderUpdates()}
    }catch{error='请使用系统浏览器，联网后重新打开此页。';renderUpdates()}
  }
  start();
}
