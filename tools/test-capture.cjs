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
        const result=frame?(test==='empty'?[]:test==='tiny'?[{...box,h:.06,y:.69}]:[box]):true;
        setTimeout(()=>{if(!this.dead)this.onmessage({data:{result}})},delay);
      }
      terminate(){this.dead=true}
    };
  });
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const tap=selector=>page.locator(selector).tap({timeout:8000});
  const wait=selector=>page.waitForSelector(selector,{timeout:10000});
  const shot=async name=>{
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.FLOWCOUNT_SHOTS)await page.screenshot({path:path.join(process.env.FLOWCOUNT_SHOTS,name+'.png')});
  };
  await tap('#profile button[value=body]');
  await page.evaluate(()=>{window.scenario='tiny';window.delay=8});
  await tap('#primary');await wait('#tryCount');
  await page.waitForFunction(()=>document.getElementById('advice').textContent.includes('偏小'));
  await shot('camera-small');
  await page.evaluate(()=>window.scenario='trial');
  const begin=async()=>{
    await tap('#tryCount');await tap('#beginTrial');await wait('#tally');
    await page.evaluate(()=>{window.started=performance.now();window.edge=null});
  };
  await begin();
  await page.waitForFunction(()=>document.querySelector('#count').textContent==='1');
  await tap('#secondary');await wait('#zeroTrial');
  assert.match(await page.innerText('#content'),/未核对/);
  await shot('trial-unknown');
  await tap('#zeroTrial');
  assert.match(await page.innerText('#content'),/自动比人工多 1 人次/);
  await shot('trial-zero');
  await tap('#clearZero');await wait('#zeroTrial');
  await page.evaluate(()=>window.scenario='empty');
  await tap('#retryTrial');await wait('#tally');
  await tap('#tally');await tap('#unmark');
  await tap('#primary');await wait('#primary:enabled');await tap('#primary');
  await page.waitForTimeout(260);
  await tap('#secondary');await wait('#zeroTrial');await tap('#zeroTrial');
  assert.match(await page.innerText('#content'),/确认无人/);
  await tap('#previewAgain');
  await begin();
  await tap('#tally');await tap('#tally');await tap('#secondary');
  await wait('#trialStart');assert.match(await page.innerText('#content'),/少 2 人次.*100.0%/);
  assert.match(await page.innerText('#trialStart'),/5 分钟/);
  const getRows=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('flowcount.records.v1')||'[]'));
  assert.equal((await getRows()).length,0);
  await tap('#trialStart');
  assert.equal(await page.getAttribute('body','data-phase'),'running');
  assert.equal(await page.innerText('#count'),'0');
  assert.match(await page.innerText('#clock'),/^0[45]:/);
  await page.waitForTimeout(2300);
  await tap('#secondary');await wait('#saveRound');await tap('#saveRound');
  await wait('.qualityCard');
  await shot('camera-report');
  const samples=await getRows();
  assert.equal(samples.length,1);assert.equal(samples[0].target,300);
  assert.equal(samples[0].total,0);
  assert(samples[0].quality.samples>=3&&samples[0].quality.moving===0);
  assert(samples[0].coveredSeconds>0&&samples[0].coveredSeconds<=samples[0].seconds);
  assert.match(await page.innerText('.qualityCard'),/未满设定时长/);
  await tap('#close');
  console.log('PASS preview, zero vs unchecked, retry, undo, pause, trial isolation, five minute start, camera report');
  if(process.env.FLOWCOUNT_FULL_TRIAL){
    await tap('#direction button[value=in]');await tap('#repeat');
    await tap('#primary');await wait('#tryCount');await begin();
    await page.waitForSelector('#zeroTrial',{timeout:39000});
    assert.match(await page.innerText('#content'),/00:30/);
    await tap('#zeroTrial');
    assert.match(await page.innerText('#trialStart'),/5 分钟 \/ 轮/);
    await shot('trial-finished');
    assert.equal((await getRows()).length,1);
    await tap('#trialStart');await wait('#rounds');
    assert.equal(await page.innerText('#mainLabel'),'本轮进入');
    await page.waitForTimeout(750);
    await tap('#secondary');await wait('#saveRound');await tap('#saveRound');await wait('#roundList');
    const complete=await getRows();
    assert.equal(complete.length,2);assert.equal(complete[1].direction,'in');
    assert(complete[1].repeat&&complete[1].target===300&&complete[1].seconds<5);
    await tap('#close');await tap('#repeat');await tap('#direction button[value=both]');
    console.log('PASS full 30 second trial expiry, no trial record, original repeat and direction');
  }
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
      if(repeat){
        assert(rows[1].quality.samples<=1);
        assert(rows[1].coveredSeconds<=rows[1].seconds);
        await tap('[data-round="0"]');await wait('.qualityCard');
        await tap('#again');await wait('#roundList');
      }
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
