// Local Chrome/Playwright regression. Fake camera plus synthetic detections
// allow an otherwise identical walk to finish inference on either side of a deadline.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const server=require('node:http').createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript',
    '.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.webmanifest':'application/manifest+json'};
  const file=path.join(root,name);
  if(path.dirname(file)!==root||!mime[path.extname(name)]||!fs.existsSync(file)){
    res.writeHead(404);res.end();return;
  }
  res.setHeader('Content-Type',mime[path.extname(name)]);
  res.end(fs.readFileSync(file));
});

async function exercise(browser){
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    // Exercise the UI, timekeeping, tracking and storage without installing any models.
    Object.defineProperty(navigator,'serviceWorker',{value:undefined});
    window.Worker=class {
      postMessage(frame){
        frame?.close();
        const running=document.body.dataset.phase==='running';
        const t=performance.now()-window.started;
        const test=window.scenario;
        const y=(!running||t<240) ? .63 : t<580 ? .73 : .865;
        const box={score:.97,x:.4,y:y-.4*.94,w:.17,h:.4};
        const cross=running&&frame&&y>.85&&window.edge==null;
        if(cross)window.edge=t;
        const delay=running&&test==='timeout'?6000:cross?window.delay:12;
        const result=frame?(test==='empty'?[]:[box]):true;
        setTimeout(()=>{if(!this.dead)this.onmessage({data:{result}})},delay);
      }
      terminate(){this.dead=true}
    };
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const tap=selector=>page.locator(selector).tap({timeout:8000});
  const wait=selector=>page.waitForSelector(selector,{timeout:10000});
  await tap('#profile button[value=body]');
  await tap('#duration button[value=custom]');
  await page.fill('#mins','0');await page.fill('#secs','1');await tap('#custom button');
  async function run(scenario,delay=0){
    await page.evaluate(({scenario,delay})=>Object.assign(window,{scenario,delay,edge:null}),{scenario,delay});
    const repeat=scenario==='continuous';
    if(repeat!==await page.isChecked('#repeat'))await tap('#repeat');
    await tap('#primary');await wait('#tryCount');
    await page.waitForFunction(()=>document.getElementById('seen').textContent.includes('识别到'));
    await page.evaluate(()=>{
      window.started=performance.now();
      document.getElementById('primary').click();
      if(window.scenario==='early')document.getElementById('secondary').click();
    });
    if(scenario==='early'){
      await wait('#saveRound');
      const message=await page.innerText('#content');
      assert(message.includes('本轮未完成识别')&&!message.includes('0 人次'));
      await tap('#saveRound');
    }
    if(scenario==='hold'||scenario==='cancel'){
      await page.waitForFunction(()=>window.edge!=null);
      await page.evaluate(cancel=>document.getElementById(cancel?'secondary':'primary').click(),scenario==='cancel');
      if(scenario==='cancel'){
        await wait('#keepRound');
        assert((await page.innerText('#content')).includes('1 人次'));
        await tap('#keepRound');
      }else{
        assert.equal(await page.getAttribute('body','data-phase'),'paused');
        await wait('#primary:enabled');
        assert.equal(await page.innerText('#count'),'1');
        await tap('#primary');
      }
    }
    if(repeat){
      await page.waitForFunction(()=>document.querySelector('#phase').textContent.includes('第 2 轮'),null,{timeout:3500});
      await page.waitForTimeout(180);
      await tap('#secondary');await tap('#saveRound');
    }
    await wait('#download');
    const rows=await page.evaluate(n=>JSON.parse(localStorage.getItem('flowcount.records.v1')).slice(-n),repeat?2:1);
    if(['walk','continuous','hold','cancel'].includes(scenario)){
      const when=await page.evaluate(()=>window.edge);
      assert(when>=580&&when<1000,'expected a crossing before 1s, got '+when);
      assert.deepEqual(rows.map(r=>r.forward),repeat?[1,0]:[1]);
      assert(rows.every(r=>!r.backward));
    }else if(scenario==='timeout'||scenario==='early'){
      assert.equal(rows[0].frames,0);
      assert.equal(rows[0].total,null);
      assert((await page.innerText('#content')).includes('未识别'));
      const saved=page.waitForEvent('download');await tap('#download');
      const csv=fs.readFileSync(await (await saved).path(),'utf8');
      const cols=csv.split('\r\n')[1].slice(1,-1).split('","');
      assert.deepEqual(cols.slice(8,11),['','','']);
      assert.deepEqual(cols.slice(31,33),['未识别','0']);
    }else{
      assert(rows[0].frames>0);
      assert.equal(rows[0].total,0);
    }
    if(scenario!=='early')assert.equal(rows[0].seconds,1);
    await tap('#close');
    console.log('PASS',scenario,delay,rows.map(r=>r.total));
  }
  await run('walk',12);
  await run('walk',680);
  await run('continuous',680);
  await run('hold',680);
  await run('cancel',680);
  await run('timeout');
  await run('empty');
  await run('early');
  assert.deepEqual(errors,[]);
}
server.listen(0,'127.0.0.1',async()=>{
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
    await exercise(browser);
  }catch(e){console.error(e);process.exitCode=1}
  finally{await browser?.close();server.close()}
});
