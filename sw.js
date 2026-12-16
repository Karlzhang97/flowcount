// Bump the cache version for every release. Keep the previous version until activation.
const prefix='flowcount-app-'+self.registration.scope+'-';const nameV=prefix+'v5-auto-1';
const entries=["asset-index.mjs","downloads.mjs","heads.mjs","head-worker.mjs","vision/head.onnx","ort/ort.mjs","ort/ort-wasm-simd-threaded.mjs","ort/ort-wasm-simd-threaded.wasm",'./','app.css','app.mjs','offline.mjs','icons.mjs','dialogs.mjs','view.mjs',
  'intervals.mjs','chooser.mjs','selection.mjs','tracker.mjs','records.mjs','detector.mjs','inference.js','logo.svg','hall.webp',
  'icon.png','icon192.png','manifest.webmanifest','vision/vision_bundle.mjs',
  'vision/vision_wasm_internal.js','vision/vision_wasm_internal.wasm','vision/efficientdet.tflite'];
const hashes={"vision/head.onnx":"8dffb3ac35dbad63bb6eabb574baab29b46ab2af7c526d4583d15975fe39cee7","ort/ort-wasm-simd-threaded.wasm":"be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17",
  'vision/vision_wasm_internal.wasm':'f576c8eb51efd419e700b13c5802cfb9df1d150e1ada442a73eb1194bb2683e3',
  'vision/efficientdet.tflite':'40338edf5ec70d43e318b0a716a84d4564cd1802759a7a07170c7e43796dbf58'
};
const url=file=>new URL(file,self.registration.scope).href;
const files=entries.filter(f=>!hashes[f]);
const allowed=new Set(files.map(url));
const binaries=new Set(Object.keys(hashes).map(url));
const store='flowcount-files-'+self.registration.scope+'-v1';
async function shellFile(cache,file){
  const response=await fetch(url(file),{cache:'no-store',credentials:'same-origin',redirect:'error'});
  if(response.status!==200)throw Error(file);
  const type=response.headers.get('content-type')||'';
  if(file==='./'){
    if(!(await response.clone().text()).includes('src="offline.mjs"'))throw Error('Invalid app shell');
  }else if(type.includes('html'))throw Error(file);
  await cache.put(url(file),response);
}
// A slow model download must not block shell activation or manual counting.
async function prepare(){
  const cache=await caches.open(nameV);
  const queue=files.slice();
  async function run(){while(queue.length)await shellFile(cache,queue.shift())}
  await Promise.all(Array.from({length:5},run));
}
async function migrate(){
  const previous=(await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==nameV);
  if(!previous.length)return;
  const storage=await caches.open(store);
  for(const key of previous){
    const old=await caches.open(key);
    for(const [file,hash] of Object.entries(hashes)){
      if(await storage.match(url(file)))continue;
      const res=await old.match(url(file),{ignoreVary:true});
      if(!res)continue;
      const bytes=await crypto.subtle.digest('SHA-256',await res.clone().arrayBuffer());
      const hex=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
      if(hex===hash)await storage.put(url(file),res);
    }
  }
}
self.addEventListener('install',event=>event.waitUntil(prepare()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await migrate().catch(()=>{});
  await self.clients.claim();
  for(const key of await caches.keys()){
    if(key.startsWith(prefix)&&key!==nameV)await caches.delete(key);
  }
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET')return;
  const key=req.url===url('index.html')?url('./'):req.url;
  if(!allowed.has(key)&&!binaries.has(key))return;
  event.respondWith((async()=>{
    const cache=await caches.open(binaries.has(key)?store:nameV);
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
