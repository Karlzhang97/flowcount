// Integration test using a private localhost origin and a disposable Chrome profile.
// Needs Playwright, installed Chrome and a checkout containing the last legacy commit.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const read=f=>fs.readFileSync(path.join(root,f));
const js=read('sw.js').toString().replaceAll('\r\n','\n'),current=JSON.parse(js.split('const release=')[1].split(';\n')[0]);
const sha=s=>createHash('sha256').update(s).digest('hex');
const versions=[null,current.version,'98.0.1','98.0.2','98.0.3'];
function future(n){
  const html=read('index.html').toString().replaceAll('\r\n','\n');
  const changed=html.replace('content="'+current.version+'"','content="'+versions[n]+'"');
  return {'index.html':changed,'sw.js':js.replace(current.version,versions[n]).replace(sha(html),sha(changed))};
}
const releases=[null,null,future(2),future(3),future(4)];
// Only serve files from the corresponding historical release. An old page
// with a mix of current JavaScript modules isn't a valid cache migration test.
function oldShell(ref){
  const previous=new Map();
  for(const f of ['sw.js','app.css','app.mjs','index.html','downloads.mjs','offline.mjs',
    'records.mjs','dialogs.mjs','tracker.mjs','intervals.mjs','view.mjs','vision/vision_bundle.mjs']){
    previous.set(f,execFileSync('git',['show',ref+':'+f],{cwd:root,windowsHide:true}));
  }
  return previous;
}
let previous=oldShell('4533ee2');
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript','.js':'text/javascript',
  '.css':'text/css','.svg':'image/svg+xml','.wasm':'application/wasm','.webmanifest':'application/manifest+json',
  '.png':'image/png','.webp':'image/webp'};
const files=Object.keys(JSON.parse(js.split('const shell=')[1].split(';')[0]));
const binaries=Object.keys(JSON.parse(js.split('const hashes=')[1].split(';')[0]));
let build=0,corrupt=false;
const transfers=[];
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const f=pathname.slice('/flowcount/'.length)||'index.html';
  if(!pathname.startsWith('/flowcount/')||!(['index.html','sw.js',...files,...binaries].includes(f)||/^bundles\/[a-f0-9]+\.bin$/.test(f))){
    res.writeHead(404);res.end();return;
  }
  if(binaries.includes(f)||f.startsWith('bundles/'))transfers.push(f);
  res.writeHead(200,{'Content-Type':types[path.extname(f)]||'application/octet-stream','Cache-Control':'no-cache'});
  if(corrupt&&f==='tracker.mjs')return res.end('// stale response');
  res.end((build===0&&previous.get(f))||releases[build]?.[f]||read(f));
});
const records='flowcount.records.v1';
async function upgrade151(browser,url){
  previous=oldShell('7d0ce4b');
  build=0;transfers.length=0;
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const p=await context.newPage();
  const ready=()=>p.waitForSelector('#offline[data-state=ready]',{timeout:30000});
  await p.goto(url);await ready();
  assert.equal(await p.innerText('#versionLink'),'v1.5.1');
  await p.evaluate(async key=>{
    await navigator.serviceWorker.ready;
    localStorage.setItem(key,JSON.stringify([{id:'old',place:'展馆',started:1700000000000,total:4,mode:'line',source:'manual',direction:'both',seconds:300}]));
  },records);
  assert(transfers.length>0);transfers.length=0;
  build=1;
  await p.reload();
  await p.waitForSelector('#updateBanner',{timeout:30000});
  assert((await p.innerText('#updateTitle')).includes(current.version));
  await p.locator('#applyUpdate').tap();
  await p.waitForFunction(v=>document.querySelector('#versionLink')?.textContent==='v'+v,current.version);
  await ready();await context.setOffline(true);await p.reload();await ready();
  assert.equal(await p.innerText('#versionLink'),'v'+current.version);
  assert.equal(await p.evaluate(key=>JSON.parse(localStorage.getItem(key))[0].total,records),4);
  await p.locator('#primary').tap();await p.waitForSelector('#tryCount');
  await p.waitForFunction(()=>document.querySelector('#seen')?.textContent.includes('识别到'));
  assert.deepEqual(transfers,[]);
  await context.close();
  console.log('PASS 1.5.1 to',current.version,'startup banner, records, no model refetch, offline camera');
}
async function test(browser,url){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  context.on('page',page=>page.on('pageerror',e=>{errors.push(e.stack||e.message);console.error(e.stack)}));
  const page=await context.newPage();
  const tap=(s,p=page)=>p.locator(s).tap({timeout:8000});
  const visible=(s,p=page)=>p.waitForSelector(s,{timeout:16000});
  const offlineReady=p=>visible('#offline[data-state=ready]',p);
  const newPage=async n=>{
    await page.waitForFunction(v=>document.querySelector('#versionLink')?.textContent==='v'+v,versions[n],{timeout:20000});
    await offlineReady(page);
    assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k))[0].id,records),'first');
    assert.deepEqual(transfers,[]);
  };
  const snap=async name=>{
    if(process.env.FLOWCOUNT_SHOTS)await page.screenshot({path:path.join(process.env.FLOWCOUNT_SHOTS,name+'.png')});
  };
  await page.goto(url);
  await offlineReady(page);
  assert(transfers.length>0);
  transfers.length=0;
  assert.equal(await page.locator('#versionLink').count(),0);
  await page.evaluate(k=>localStorage.setItem(k,JSON.stringify([{id:'first',place:'入口',started:1700000000000,total:3,mode:'line',source:'manual',direction:'both',seconds:30}])),records);
  build=1;
  await page.goto(url+'update.html');
  await visible('#checkUpdate[data-action=apply]');
  await snap('update-legacy');
  await tap('#checkUpdate');
  await newPage(1);
  console.log('PASS legacy update link, stored records and original model files');

  await tap('#offline');
  await visible('#checkUpdate:enabled');await tap('#checkUpdate');
  await page.waitForFunction(()=>document.querySelector('#updatePanel')?.textContent.includes('已是最新版本'));
  await snap('update-panel');await tap('#close');
  build=2;
  await page.reload();
  await visible('#updateBanner');
  await snap('update-banner');
  assert((await page.innerText('#updateTitle')).includes(versions[2]));
  await tap('#laterUpdate');
  assert(!await page.isVisible('#updateBanner'));
  await tap('#versionLink');
  await snap('update-ready');
  await context.setOffline(true);
  await tap('#checkUpdate');
  await newPage(2);
  await tap('#primary');
  await visible('#tryCount');await tap('#secondary');
  assert.deepEqual(transfers,[]);
  console.log('PASS startup auto check, later, offline apply and camera');

  await context.setOffline(false);
  const peer=await context.newPage();
  await peer.goto(url);await offlineReady(peer);
  await tap('#manual');await tap('#primary');await tap('#plusIn');await tap('#primary');
  build=3;
  await tap('#offline',peer);await tap('#checkUpdate',peer);
  await visible('#checkUpdate[data-action=apply]',peer);
  assert(!await page.isVisible('#updateBanner'));
  await tap('#checkUpdate',peer);
  await peer.waitForFunction(()=>document.querySelector('#updatePanel')?.textContent.includes('另一个窗口'));
  assert.equal(await page.getAttribute('body','data-phase'),'paused');
  await tap('#primary');await tap('#plusIn');
  assert.equal(await page.innerText('#count'),'2');
  await tap('#secondary');await tap('#saveRound');await visible('#download');await tap('#close');
  await visible('#updateBanner');await tap('#applyUpdate');await newPage(3);
  assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).at(-1).total,records),2);
  await peer.waitForFunction(()=>document.querySelector('#checkUpdate')?.textContent==='刷新页面');
  assert.equal(await peer.innerText('#versionLink'),'v'+versions[2]);
  await peer.close();
  console.log('PASS manual check, two tabs, pause/resume/end, stored result');

  build=4;corrupt=true;
  await tap('#offline');await tap('#checkUpdate');
  await page.waitForFunction(()=>document.querySelector('#updatePanel')?.textContent.includes('校验失败'));
  assert(!await page.isVisible('#updateBanner'));
  await context.setOffline(true);await page.reload();await newPage(3);
  corrupt=false;await context.setOffline(false);
  await visible('#updateBanner');await tap('#applyUpdate');await newPage(4);
  console.log('PASS rejected mixed assets, offline fallback and reconnect');

  // A mismatched digest should invalidate only the affected asset.
  await page.evaluate(async()=>{
    const cache=await caches.open('flowcount-files-'+location.href+'-v1');
    const url=new URL('vision/head.onnx',location.href);
    const old=await cache.match(url);
    if(!old.headers.get('X-FlowCount-SHA256'))throw Error('Missing migrated digest');
    await cache.put(url,new Response('obsolete',{headers:{'X-FlowCount-SHA256':'outdated'}}));
  });
  await page.reload();await offlineReady(page);
  const index=JSON.parse(read('asset-index.mjs').toString().split('assets=')[1].split(';')[0]);
  const expected=index.find(a=>a.path==='vision/head.onnx').parts.map(([h])=>'bundles/'+h.slice(0,20)+'.bin');
  assert.deepEqual(transfers.sort(),expected.sort());
  assert.deepEqual(errors,[]);
  console.log('PASS only changed model downloaded');
  await context.close();
}
server.listen(0,'127.0.0.1',async()=>{
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    await test(browser,'http://127.0.0.1:'+server.address().port+'/flowcount/');
    await upgrade151(browser,'http://127.0.0.1:'+server.address().port+'/flowcount/');
  }catch(e){console.error(e);process.exitCode=1}
  finally{await browser?.close();server.close()}
});
