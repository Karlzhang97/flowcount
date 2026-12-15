let detect;
self.onmessage = async ({data:frame}) => {
  try {
    if (!detect) detect = await (await import('./detector.mjs')).createEngine();
    self.postMessage({result:frame ? detect(frame) : true});
  } catch (e) {
    self.postMessage({error:String(e)});
  } finally { frame?.close(); }
};
