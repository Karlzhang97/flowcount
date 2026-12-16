import {review,trialResult} from './quality.mjs';
import {hasObservation,partial,comparable,volume,totals} from './intervals.mjs';
import {icon} from './icons.mjs';
import {cameraLabel,comparison,resultStatus} from './records.mjs';
import {createStore, dateLabel, formatTime, csv, summary} from './records.mjs';
const $=id=>document.getElementById(id);
const modal=$('modal');
let local;
try { local=window.localStorage; } catch {}
export const records=createStore(local);
export const sources={camera:'摄像头',file:'导入视频',manual:'手动计数'};
export const directions={both:'双向',in:'仅进入',out:'仅离开'};
export const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const details=pairs=>pairs.map(([k,v])=>'<dt>'+escape(k)+'</dt><dd>'+escape(v)+'</dd>').join('');
export function show(title,content){
  $('modalTitle').textContent=title;
  $('content').innerHTML=content;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
$('close').onclick=()=>modal.close();
modal.addEventListener('click',e=>{
  const r=modal.getBoundingClientRect();
  if(e.target===modal&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))modal.close();
});
let toastTimer;
export function toast(message){
  clearTimeout(toastTimer);
  $('toast').textContent=message;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3200);
}
export function customDuration(value,choose){
  show('采样时长','<button class="timerUp" id="timerUp">'+icon('Stopwatch')+'<span>正计时<small>从零开始，手动结束</small></span>'+icon('ChevronDown')+'</button><h3>自定义倒计时</h3><p>单轮最长 24 小时，可按设定时长连续采样。</p><form id="custom"><div class="choices"><label class="field"><input id="mins" aria-label="分钟" type="number" inputmode="numeric" min="0" max="1440" value="'+Math.floor(value/60)+'"><span>分</span></label><label class="field"><input id="secs" aria-label="秒" type="number" inputmode="numeric" min="0" max="59" value="'+value%60+'"><span>秒</span></label></div><p class="error"></p><button class="primary">确定</button></form>');
  $('timerUp').onclick=()=>{choose(0);modal.close()};
  $('custom').onsubmit=e=>{
    e.preventDefault();
    const s=Number($('mins').value)*60+Number($('secs').value);
    if(s<1||s>86400||!Number.isInteger(s))return $('custom').querySelector('p').textContent='请设置 1 秒至 24 小时之间的时长';
    choose(s);modal.close();
  };
}
function download(rows){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}));
  link.download='人流采样-'+dateLabel(Date.now()).slice(0,10)+'.csv';
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export function method(r){
  return (r.mode==='line'?directions[r.direction]+'过线':'区域人数')+' · '+(r.source==='manual'?'手动':(r.selection==='auto'?'自动选用':'')+(r.head?'人头':'全身'));
}
const point=r=>escape(r.place||'未命名点位');
const lengthLabel=s=>s>0&&s<1?'不足 1 秒':formatTime(s);
const sub=r=>dateLabel(r.started).slice(5,16)+' · '+lengthLabel(r.seconds);
const batchRows=r=>records.list().filter(x=>x.batch===r.batch).reverse();
function comparisonText(r){
  if(!hasObservation(r)||r.incomplete)return '';
  const last=records.list().find(item=>comparable(r,item));
  if(!last)return '';
  const diff=volume(r)-volume(last);
  return '<div class="delta">较同点位同条件上次'+(r.mode==='area'?'峰值':'')+(diff===0?'持平':(diff>0?'多 ':'少 ')+Math.abs(diff)+(r.mode==='area'?' 人':' 人次'))+'<small>'+sub(last)+'</small></div>';
}
function resultCard(label,value,context){
  return '<div class="result"><span>'+label+'</span><strong>'+value+'</strong><small>'+context+'</small></div>';
}
function actionBar(fromHistory,saved,scope){
  return (fromHistory?'':saved?'<p class="saved">'+icon('CircleCheck')+'已保存到本机记录</p>':'<p class="error">保存失败，请先导出 CSV 再关闭。</p>')+
    '<div class="resultButtons"><button class="primary" id="again">'+(fromHistory?'返回记录':icon('Repeat2')+'再测一次')+'</button><button class="outline" id="download">'+icon('Download')+'导出'+scope+' CSV</button></div>';
}
function actionLinks(rows,back){
  $('again').onclick=back;
  $('download').onclick=()=>download(rows);
}
function roundNote(r){
  return (partial(r)?' · 未满时长':'')+(r.incomplete&&hasObservation(r)?' · 部分缺失':'');
}
function roundBar(item,max){
  const value=volume(item);
  const height=value==null?0:Math.max(2,Math.round(68*value/max));
  return '<button data-jump="'+item.round+'" aria-label="第 '+item.round+' 轮，'+summary(item)+'"><b>'+(value??'—')+'</b><i class="'+(partial(item)?'partial':'')+'" style="height:'+height+'px"></i><small>'+item.round+'</small></button>';
}
function groupReport(rows,saved,again,back){
  const r=rows[0],sum=totals(rows),line=r.mode==='line';
  const observed=sum.missing<rows.length;
  const metric=!observed?'未识别':line?sum.total+' 人次':sum.peak+' 人';
  const period=sum.missing?'有效 '+lengthLabel(sum.validSeconds)+' / '+lengthLabel(sum.seconds):lengthLabel(sum.seconds);
  const list=rows.slice(-12),max=Math.max(1,...list.map(volume));
  const flagged=rows.filter(item=>review(item)?.reasons.length).length;
  show(back?'连续采样详情':'连续采样完成',
    resultCard(line?'累计过线':'区域人数峰值',metric,
      point(r)+' · '+rows.length+' 轮 · '+period+(line||sum.average==null?'':' · 平均 '+sum.average+' 人'))+
    (observed&&line&&r.direction==='both'?'<div class="summaryStats"><div>进入<b>'+sum.forward+'</b></div><div>离开<b>'+sum.backward+'</b></div></div>':'')+
    (sum.missing?'<p class="error">'+sum.missing+' 轮未完成识别（—），已从统计中排除。</p>':'')+
    (sum.incomplete?'<p class="error">'+sum.incomplete+' 轮数据部分缺失，汇总仅包含已识别的结果。</p>':'')+
    (flagged?'<p class="error">有 '+flagged+' 轮建议复核，点开对应轮次查看原因。</p>':'')+
    '<h3>每轮'+(line?'人次':'峰值')+(rows.length>12?'（最近 12 轮）':'')+(partial(rows.at(-1))?'<small>灰色为未满时长</small>':'')+'</h3>'+
    '<div class="bars" aria-label="分轮统计">'+list.map(item=>roundBar(item,max)).join('')+'</div>'+
    actionBar(!!back,saved,'本组')+
    '<div id="roundList">'+rows.map((item,i)=>'<button class="roundLine" id="round-'+item.round+'" data-round="'+i+'"><span>第 '+item.round+' 轮<small>'+lengthLabel(item.seconds)+roundNote(item)+(review(item)?.reasons.length?' · 需复核':'')+'</small></span><b>'+summary(item)+'</b>'+icon('ChevronDown')+'</button>').join('')+'</div>');
  actionLinks(rows,back||(()=>{again();modal.close()}));
  for(const b of document.querySelectorAll('[data-round]'))b.onclick=()=>report(rows[b.dataset.round],true,saved,null,null,()=>groupReport(rows,saved,again,back));
  for(const b of document.querySelectorAll('[data-jump]'))b.onclick=()=>$('round-'+b.dataset.jump).click();
}

export function trialReport(audit,direction,elapsed,next,proceed){
  const {seen,frames}=audit;
  function display(truth){
    const {result,tip}=trialResult({...audit,truth});
    const error=frames&&truth>0?' · 偏差 '+(Math.abs(seen-truth)*100/truth).toFixed(1)+'%':'';
    const undecided=truth==null&&frames>0;
    show('试数结果',
      '<div class="result"><span>'+direction+'过线 · '+elapsed+' · 未存档</span><h3>'+result+'</h3></div>'+
      '<div class="summaryStats"><div>自动<b>'+(frames?seen:'—')+'</b></div><div>人工<b>'+(truth??'未核对')+'</b></div></div>'+
      (undecided?'<button class="confirmZero" id="zeroTrial">确认本次无人通过</button>':'')+
      (truth===0?'<button class="confirmZero" id="clearZero">撤销零人确认</button>':'')+
      '<p class="trialTip">'+tip+'</p>'+
      '<button class="primary" id="trialStart">开始正式采样 · '+next+'</button>'+
      '<div class="trialActions"><button class="outline" id="previewAgain">调整机位</button><button class="outline" id="retryTrial">再试 30 秒</button></div>');
    if(error)$('content').querySelector('.result h3').textContent+=error;
    if(undecided)$('zeroTrial').onclick=()=>display(0);
    if(truth===0)$('clearZero').onclick=()=>display(null);
    $('previewAgain').onclick=()=>modal.close();
    $('retryTrial').onclick=()=>{modal.close();proceed(true)};
    $('trialStart').onclick=()=>{modal.close();proceed(false)};
  }
  display(audit.truth);
}

function qualityCard(r){
  const summary=review(r);
  if(!summary)return '';
  const {level,movement,reasons}=summary;
  const indicators=[];
  if(movement)indicators.push(movement==='无法判断'?'机位稳定性待确认':'机位'+movement);
  if(r.fps!=null&&r.frames)indicators.push(escape(r.fps)+' 帧/秒');
  if(Number.isFinite(r.coveredSeconds)&&r.frames)indicators.push('覆盖约 '+escape(+r.coveredSeconds.toFixed(2))+' 秒');
  else if(r.observedSeconds!=null&&r.frames)indicators.push('有效观测 '+escape(r.observedSeconds)+' 秒');
  return '<div class="qualityCard'+(reasons.length?' caution':'')+'"><div class="topline"><b>采样检查</b><strong>'+level+'</strong></div>'+
    (indicators.length?'<div>'+indicators.join(' · ')+'</div>':'')+
    (reasons.length?'<div>'+escape(reasons.join('。'))+'。</div>':'')+
    (r.coveredSeconds!=null&&r.frames?'<details><summary>覆盖时长如何计算</summary>累加本轮相邻识别帧的时间差，排除暂停和超过 1 秒的间隔。机位按抽查画面的背景变化估计。两项均不能保证计数准确。</details>':'')+'</div>';
}

export function report(r,fromHistory=false,saved=true,rows,again,parent){
  if(rows&&r.batch)return groupReport(rows,saved,again);
  const line=r.mode==='line';
  const observed=hasObservation(r);
  const metric=!observed?'未识别':line?r.total+' 人次':r.peak+' 人';
  const pairs=[['开始时间',dateLabel(r.started)],['采样来源',sources[r.source]],['计数方式',method(r)],['结束原因',r.reason]];
  if(r.source!=='manual')pairs.push(['数据状态',resultStatus(r)]);
  if(observed&&r.observedSeconds!=null)pairs.push(['有效观测',r.observedSeconds+' 秒']);
  if(cameraLabel(r))pairs.push(['摄像头',cameraLabel(r)]);
  if(r.gate==='band-v1')pairs.push(['防徘徊','双边界确认']);
  if(r.selection==='auto'&&r.modelReason)pairs.push(['自动选择依据',r.modelReason]);
  if(r.sensitivity)pairs.push(['灵敏度',r.sensitivity]);
  if(observed&&r.fps!=null&&r.ms!=null)pairs.push(['平均处理速度',r.fps+' 帧/秒 · '+r.ms+' ms/帧']);
  const values=line?[['进入',r.direction==='out'?'—':r.forward],['离开',r.direction==='in'?'—':r.backward]]:[['结束时',r.current],['平均',r.average]];
  const detailsText=values.map(([k,v])=>'<div>'+k+'<b>'+(observed?escape(v??'—'):'—')+'</b></div>').join('');
  const canReuse=fromHistory&&document.body.dataset.phase==='idle'&&!parent;

  show(parent?'第 '+r.round+' 轮':fromHistory?'采样详情':'采样完成',
    resultCard(line?'累计过线':'区域人数峰值',escape(metric),point(r)+' · '+lengthLabel(r.seconds)+(partial(r)?' · 未满时长':''))+
    '<div class="summaryStats">'+detailsText+'</div>'+comparisonText(r)+
    qualityCard(r)+
    (parent?'':actionBar(fromHistory,saved,'本次'))+
    (parent?'<button class="outline" id="again">返回本组</button>':'')+
    (canReuse?'<button class="outline" id="reuse">套用此设置</button>':'')+
    (r.batch&&fromHistory&&!parent?'<button id="groupReport" class="outline">查看整组采样</button>':'')+
    '<dl>'+details(pairs)+'</dl>'+
    (r.source==='manual'?'':'<label class="field"><span>人工'+(line?'人次':'峰值')+'</span><input type="number" step="1" min="0" inputmode="numeric" id="truth" placeholder="选填，核对误差"></label><p id="errorRate"></p>')+
    (line?'':'<p>按'+(r.head?'头部中心':'脚点')+'统计框内人数。平均值按有效观测时长计算，不同轮的峰值不能相加。</p>')+
    (parent?'<button class="outline" id="download">导出本轮 CSV</button>':''));
  if($('truth')){
    const compare=()=>$('errorRate').textContent=r.truth==null?'':!observed?'已记录人工基准，本轮无识别结果可供比较。':'绝对误差 '+Math.abs(volume(r)-r.truth)+'，相对误差 '+comparison(r);
    $('truth').value=r.truth??'';compare();
    $('truth').oninput=()=>{
      const input=$('truth');
      if(!input.validity.valid||!Number.isSafeInteger(Number(input.value))){$('errorRate').textContent='请输入非负整数';return}
      r.truth=input.value===''?null:Number(input.value);compare();
      if(!records.add(r))$('errorRate').textContent+=' · 请及时导出';
    };
  }
  if(canReuse)$('reuse').onclick=()=>{modal.close();window.dispatchEvent(new CustomEvent('flow-reuse',{detail:r}))};
  if($('groupReport'))$('groupReport').onclick=()=>groupReport(batchRows(r),true,null,historyList);
  actionLinks([r],parent|| (fromHistory?historyList:()=>{again?.();modal.close()}));
}

let filters={site:null,mode:''};
function confirmDelete(r){
  show('删除这条记录？','<p>'+point(r)+' · '+dateLabel(r.started)+'<br>删除后无法恢复。</p><button class="danger" id="confirm">删除</button><button class="outline" id="cancel">取消</button>');
  $('confirm').onclick=()=>{
    const saved=records.remove(r.id);
    historyList();
    if(!saved)$('content').insertAdjacentHTML('afterbegin','<p class="error">仅从本页移除，本机存储不可用。</p>');
  };
  $('cancel').onclick=historyList;
}
function historyList(){
  const all=records.list();
  if(!all.length){show('采样记录','<div class="empty">'+icon('ClipboardList')+'<h3>还没有采样记录</h3><p>结束采样后，结果会保存在此设备上。<br>可以按点位筛选、复测和导出 CSV。</p><button class="primary" id="return">返回采样</button></div>');$('return').onclick=()=>modal.close();return}
  const sites=[...new Set(all.map(r=>r.place))];
  if(!sites.includes(filters.site))filters.site=null;
  show('采样记录','<div class="filters"><select id="siteFilter" aria-label="按点位筛选"><option value="">全部点位</option>'+
    sites.map((site,i)=>'<option value="'+i+'">'+escape(site||'未命名点位')+'</option>').join('')+
    '</select><select id="modeFilter" aria-label="按方式筛选"><option value="">全部方式</option><option value="line">过线计数</option><option value="area">区域计数</option></select></div><div id="matching"></div>');
  $('siteFilter').value=filters.site==null?'':String(sites.indexOf(filters.site));
  $('modeFilter').value=filters.mode;
  function refresh(){
    filters={site:sites[$('siteFilter').value]??null,mode:$('modeFilter').value};
    const rows=all.filter(r=>(filters.site==null||filters.site===r.place)&&(!filters.mode||filters.mode===r.mode));
    $('matching').innerHTML='<div class="listTop"><small>共 '+rows.length+' 条 · 仅本机</small><button id="all" '+(!rows.length?'disabled':'')+'>'+icon('Download')+(rows.length===all.length?'导出全部':'导出筛选')+' CSV</button></div>'+
      (rows.length?rows.map(r=>'<div class="historyItem"><button><span><b>'+point(r)+'</b><small>'+sub(r)+'</small><small>'+method(r)+(r.round?' · 第 '+r.round+' 轮':'')+roundNote(r)+'</small></span><strong>'+summary(r)+'</strong></button><button aria-label="删除记录">'+icon('Trash2')+'</button></div>').join(''):'<p>暂无匹配记录，请更换筛选条件。</p>');
    $('all').onclick=()=>download(rows);
    document.querySelectorAll('.historyItem').forEach((item,i)=>{
      item.children[0].onclick=()=>report(rows[i],true);
      item.children[1].onclick=()=>confirmDelete(rows[i]);
    });
  }
  $('siteFilter').onchange=$('modeFilter').onchange=refresh;
  refresh();
}
$('history').onclick=()=>{filters={site:null,mode:''};historyList()};
$('help').onclick=()=>show('使用帮助',
  '<h3>先试数 30 秒</h3><p>过线模式打开摄像头后，点「试数 30 秒」。按设定方向，每通过一人点一次 +1，对照自动结果。没有人通过时可以在结果页确认零人。试数不存档，正式采样从零开始。</p>'+
  '<h3>连续采样</h3><p>如需每 5 分钟留一条记录，选 5 分钟并打开「连续采样」。历史详情可套用点位、计数范围和时长。请确认手机方向和机位与上次一致。</p>'+

  '<h3>自动选模型</h3><p>先把手机固定好，对准通道。两套模型就绪后，预览会用同一批画面对比全身与人头。画面没人、换了机位或人流变化时，点「重新判断」。也可以直接选全身或人头。开始采样后模型保持不变。</p>'+
  '<h3>取景提醒</h3><p>相机过线模式每秒最多抽查两次，提示镜头移动、行人偏小、重叠或线位偏离。背景太暗或缺少纹理时可能无法判断。提示不会改变计数。</p>'+
  '<h3>在门口数人流</h3><p>横跨通道划线，看清两侧。全身模式让脚点穿过绿带，人头模式让头部中心穿过绿带。切换后请核对线位和进出箭头。</p>'+
  '<h3>防止徘徊重复计数</h3><p>从绿带一侧完整穿到另一侧才计数。在带内来回走、踩线后退回都不计。穿过后需走开一段距离，才会再次计数。连续采样换轮时沿用同一条轨迹。</p>'+
  '<h3>在展位数人数</h3><p>切换到「区域计数」，拖动四角改变范围，拖动框内可移动。全身模式按脚点、人头模式按头部中心判断是否在场，结束后查看峰值、平均和结束时人数。</p>'+
  '<h3>计数口径与误差</h3><p>同一人离开后完整返回算两人次。遮挡过久可能丢失轨迹。人群拥挤、遮挡、反光、逆光或手机晃动都会影响识别。先人工核对一小段，拥挤时可改用手动计数。</p>'+
  '<h3>定时与记录</h3><p>倒计时到点自动结束，点时长中的「更多」可选正计时或自定义倒计时。开启连续采样后，每轮自动保存，直到手动结束或视频播完。暂停时间不计入采样。保持页面在前台，切换应用时会暂停。完成后可沿用设置再次采样，或在采样记录中导出 CSV。</p>'+
  '<h3>离线使用</h3><p>首次使用请联网等待「离线就绪」，从桌面图标重新打开并断网试测。切到后台时采样自动暂停。</p>'+
  '<h3>数据保存</h3><p>画面在本机处理，不录制现场视频。采样记录保存在本机，清除数据或卸载前请先导出 CSV。</p>');
