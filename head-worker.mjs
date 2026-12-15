import * as ort from './ort/ort.mjs';
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL('./ort/',import.meta.url).href;
let session;
const plane=640*640,input=new Float32Array(plane*3);
async function infer(rgba){
  if(rgba)for(let i=0,j=0;i<plane;i++,j+=4){
    input[i]=rgba[j]/255;input[i+plane]=rgba[j+1]/255;input[i+plane*2]=rgba[j+2]/255;
  }
  const tensor=new ort.Tensor('float32',input,[1,3,640,640]);
  const {scores,boxes}=await session.run({pixel_values:tensor});
  const a=scores.data,b=boxes.data,out=[];
  if(a.length!==300||b.length!==1200||!Number.isFinite(a[0]))throw Error('Unexpected head model output');
  for(let i=0;i<a.length;i++)if(a[i]>=.15)out.push([a[i],b[i*4],b[i*4+1],b[i*4+2],b[i*4+3]]);
  scores.dispose();boxes.dispose();
  return out;
}
self.onmessage=async({data})=>{
 try{
  if(!session){
    const response=await fetch(new URL('./vision/head.onnx',import.meta.url));
    if(!response.ok)throw Error('Model HTTP '+response.status);
    const reader=response.body.getReader(),bytes=new Uint8Array(17973091);
    let n=0,last=0;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      bytes.set(value,n);n+=value.length;
      if(n-last>=500000||n===bytes.length){last=n;postMessage({progress:n})}
    }
    if(n!==bytes.length)throw Error('Incomplete model');
    postMessage({warmup:true});
    session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
  }
  postMessage({result:await infer(data)});
 }catch(e){postMessage({error:String(e)})}
};
