// Keep inference off the UI thread when the browser supports OffscreenCanvas.
const base = new URL('./vision/', import.meta.url).href;
export async function createEngine() {
  const { FilesetResolver, ObjectDetector } = await import('./vision/vision_bundle.mjs');
  const files = await FilesetResolver.forVisionTasks(base.slice(0,-1));
  const detector = await ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: base+'efficientdet.tflite', delegate:'CPU' },
    runningMode:'VIDEO', categoryAllowlist:['person'], scoreThreshold:0.17, maxResults:50
  });
  let prev = 0;
  return frame => {
    const w = frame.videoWidth || frame.width, h = frame.videoHeight || frame.height;
    prev = Math.max(prev + 1, Math.round(performance.now()));
    return detector.detectForVideo(frame,prev).detections.map(({boundingBox:b,categories:c}) =>
      ({x:b.originX/w, y:b.originY/h, w:b.width/w, h:b.height/h, score:c[0].score}));
  };
}

function background() {
  const worker = new Worker(new URL('./inference.js', import.meta.url));
  let pending;
  function fail(error) { worker.terminate(); pending?.reject(error); pending = null; }
  worker.onerror = event => fail(new Error(event.message || 'Worker unavailable'));
  worker.onmessage = ({data}) => {
    if (data.error) return fail(new Error(data.error));
    pending?.resolve(data.result);
    pending = null;
  };
  function run(frame = null) {
    return new Promise((resolve,reject) => {
      if (pending) throw Error('Busy');
      pending = {resolve,reject};
      worker.postMessage(frame, frame ? [frame] : []);
    });
  }
  return {run,close:()=>worker.terminate()};
}

export async function prepare() {
  if (globalThis.OffscreenCanvas && globalThis.createImageBitmap && globalThis.Worker) {
    let worker;
    try {
      worker = background();
      await worker.run();
      let fallback;
      return async video => {
        if (!fallback) {
          try { return await worker.run(await createImageBitmap(video)); }
          catch (e) { console.warn('Using local fallback',e); worker.close(); fallback = await createEngine(); }
        }
        return fallback(video);
      };
    } catch(e) { worker?.close(); console.warn('Using local fallback',e); }
  }
  return createEngine();
}
