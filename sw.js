// Bump the cache version for every release. Keep the previous version until activation.
const prefix='flowcount-app-'+self.registration.scope+'-';const nameV=prefix+'v3-interval-1';
const files=["heads.mjs","head-worker.mjs","vision/head.onnx","ort/ort.mjs","ort/ort-wasm-simd-threaded.mjs","ort/ort-wasm-simd-threaded.wasm",'./','app.css','app.mjs','offline.mjs','icons.mjs','dialogs.mjs','view.mjs',
  'intervals.mjs','tracker.mjs','records.mjs','detector.mjs','inference.js','logo.svg','hall.webp',
  'icon.png','icon192.png','manifest.webmanifest','vision/vision_bundle.mjs',
  'vision/vision_wasm_internal.js','vision/vision_wasm_internal.wasm','vision/efficientdet.tflite'];
const hashes={"vision/head.onnx":"8dffb3ac35dbad63bb6eabb574baab29b46ab2af7c526d4583d15975fe39cee7","ort/ort-wasm-simd-threaded.wasm":"be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17",
  'vision/vision_wasm_internal.wasm':'f576c8eb51efd419e700b13c5802cfb9df1d150e1ada442a73eb1194bb2683e3',
  'vision/efficientdet.tflite':'40338edf5ec70d43e318b0a716a84d4564cd1802759a7a07170c7e43796dbf58'
};
const url=file=>new URL(file,self.registration.scope).href;
const allowed=new Set(files.map(url));
async function validBinary(file,response){
  if(!response||response.status!==200||(response.headers.get('content-type')||'').includes('html'))return false;
  const hash=await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer());
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')===hashes[file];
}
async function download(cache,file,previous){
  // Reuse only byte-verified binaries from this app. Always fetch the new UI.
  if(previous&&hashes[file]){
    try{
      const local=await previous.match(url(file),{ignoreVary:true});
      if(await validBinary(file,local)){await cache.put(url(file),local);return}
    }catch{}
  }
  const response=await fetch(url(file),{cache:'no-store',credentials:'same-origin',redirect:'error'});
  if(response.status!==200)throw Error(file);
  const type=response.headers.get('content-type')||'';
  if(file==='./'){
    if(!(await response.clone().text()).includes('src="offline.mjs"'))throw Error('Login required');
  }else if(type.includes('html'))throw Error(file);
  if(hashes[file]&&!await validBinary(file,response))throw Error(file);
  await cache.put(url(file),response);
}
async function prepare(){
  let completed=0;
  const oldName=(await caches.keys()).find(key=>key.startsWith(prefix)&&key!==nameV);
  const previous=oldName?await caches.open(oldName):null;
  const report=async file=>{
    await download(cache,file,previous);
    completed++;
    const percent=Math.min(99,Math.floor(100*completed/files.length));
    for(const c of await self.clients.matchAll({includeUncontrolled:true,type:'window'})){
      if(c.url.startsWith(self.registration.scope))c.postMessage({type:'flow-install',percent});
    }
  };
  const cache=await caches.open(nameV);
  for(let i=0;i<files.length;i+=4){
    await Promise.all(files.slice(i,i+4).map(report));
  }
}
self.addEventListener('install',event=>event.waitUntil(prepare()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await self.clients.claim();
  for(const key of await caches.keys()){
    if(key.startsWith(prefix)&&key!==nameV)await caches.delete(key);
  }
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  const key=req.url===url('index.html')?url('./'):req.url;
  if(!allowed.has(key))return;
  event.respondWith((async()=>{
    const cache=await caches.open(nameV);
    return await cache.match(key,{ignoreVary:true})||fetch(req);
  })());
});
let repair;
self.addEventListener('message',event=>event.waitUntil((async()=>{
  const port=event.ports[0];
  if(!port)return;
  try{
    const cache=await caches.open(nameV);
    const missing=[];
    for(const f of files)if(!await cache.match(url(f),{ignoreVary:true}))missing.push(f);
    if(missing.length&&event.data==='repair'){
      repair??=prepare().finally(()=>repair=null);
      await repair;
    }else if(missing.length)throw Error('Incomplete');
    port.postMessage(true);
  }catch{port.postMessage(false)}
})()));
