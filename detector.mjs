// Keep inference off the UI thread when the browser supports OffscreenCanvas.
const base = new URL('./vision/', import.meta.url).href;
export async function createEngine() {
  const { FilesetResolver, ObjectDetector } = await import('./vision/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(base.slice(0,-1));
  const detector = await ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: base+'efficientdet.tflite', delegate:'CPU' },
    runningMode:'VIDEO', categoryAllowlist:['person'], scoreThreshold:0.1, maxResults:50
  });
  let prev = 0;
  const detect=frame => {
    const w = frame.videoWidth || frame.width, h = frame.videoHeight || frame.height;
    prev = Math.max(prev + 1, Math.round(performance.now()));
    return detector.detectForVideo(frame,prev).detections.map(({boundingBox:b,categories:c}) =>
      ({x:b.originX/w, y:b.originY/h, w:b.width/w, h:b.height/h, score:c[0].score}));
  };
  detect.dispose=()=>detector.close();return detect;
}

function background() {
  const worker = new Worker(new URL('./inference.js', import.meta.url));
  let pending,closed=false;
  function fail(error) { closed=true;worker.terminate(); pending?.reject(error); pending = null; }
  worker.onerror = event => fail(new Error(event.message || 'Worker unavailable'));
  worker.onmessage = ({data}) => {
    if (data.error) return fail(new Error(data.error));
    pending?.resolve(data.result);
    pending = null;
  };
  function run(frame = null) {
    return new Promise((resolve,reject) => {
      if (closed) { frame?.close(); throw Error('Worker closed'); }
      if (pending) throw Error('Busy');
      pending = {resolve,reject};
      worker.postMessage(frame, frame ? [frame] : []);
    });
  }
  return {run,close:()=>fail(Error('Worker closed'))};
}

export async function prepare(signal) {
  if (globalThis.OffscreenCanvas && globalThis.createImageBitmap && globalThis.Worker) {
    let worker;
    try {
      worker = background();
      signal?.addEventListener('abort',worker.close,{once:true});
      try{await worker.run()}finally{signal?.removeEventListener('abort',worker.close)}
      let fallback,disposed=false;
      const detect=async video => {
        if (!fallback) {
          try { return await worker.run(await createImageBitmap(video)); }
          catch (e) {
            if(disposed)throw e;
            console.warn('Using local fallback',e);
            worker.close(); fallback=await createEngine();
            if(disposed){fallback.dispose();throw e}
          }
        }
        return fallback(video);
      };
      detect.dispose=()=>{disposed=true;worker.close();fallback?.dispose?.()};return detect;
    } catch(e) { worker?.close(); if(signal?.aborted)throw e; console.warn('Using local fallback',e); }
  }
  return createEngine();
}
