import {icon} from './icons.mjs';
import {comparison} from './records.mjs';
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
  show('自定义倒计时','<p>设置本次采样时长，最长 24 小时。</p><form id="custom"><div class="choices"><label class="field"><input id="mins" aria-label="分钟" type="number" inputmode="numeric" min="0" max="1440" value="'+Math.floor(value/60)+'"><span>分</span></label><label class="field"><input id="secs" aria-label="秒" type="number" inputmode="numeric" min="0" max="59" value="'+value%60+'"><span>秒</span></label></div><p class="error"></p><button class="primary">确定</button></form>');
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

export function report(r,fromHistory=false,saved=true){
  const line=r.mode==='line';
  const metric=line?r.total+' 人次':r.peak+' 人';
  const pairs=[['点位',r.place||'未命名点位'],['开始时间',dateLabel(r.started)],['有效时长',formatTime(r.seconds)],['采样来源',sources[r.source]],
    ...(line?[['计数方向',directions[r.direction]],['进入',r.direction==='out'?'未计入':r.forward+' 人次'],['离开',r.direction==='in'?'未计入':r.backward+' 人次']]:
    [['结束时人数',r.current+' 人'],['平均人数',r.average+' 人'],...(r.head?[]:[['累计入框轨迹',r.total+' 条']])]),['结束原因',r.reason]];
  if(r.sensitivity)pairs.push(['识别模型',r.head?(line?'人头':'人头 · 四分区'):'全身'], ['灵敏度',r.sensitivity],['平均处理速度',r.fps+' 帧/秒 · '+r.ms+' ms/帧']);
  show(fromHistory?'采样详情':'采样完成',
    '<div class="result">'+(line?'累计过线':'区域人数峰值')+'<strong>'+escape(metric)+'</strong></div><dl>'+details(pairs)+'</dl>'+
    (r.source==='manual'?'':'<label class="field"><span>人工'+(line?'人次':'峰值')+'</span><input type="number" step="1" min="0" inputmode="numeric" id="truth" placeholder="选填，自动计算误差"></label><p id="errorRate"></p>')+
    (line?'':r.head?'<p>按头部中心判断是否在框内。显示瞬时人数，遮挡、海报及反光可能影响结果。</p>':'<p>区域人数按脚点统计。同一人重新出现或暂停后恢复，可能产生多条轨迹。</p>')+
    (fromHistory?'':saved?'<p>已保存到本机的采样记录。</p>':'<p class="error">本机存储不可用，刷新前请导出本次记录。</p>')+
    '<button class="primary" id="again">'+(fromHistory?'返回记录':'再测一次')+'</button><button class="outline" id="download">'+icon('Download')+'导出本次 CSV</button>');
  if($('truth')){
    const update=()=>setComparison();
    function setComparison(){
      $('errorRate').textContent=(r.truth==null?'':'绝对误差 '+Math.abs((line?r.total:r.peak)-r.truth)+'，相对误差 '+comparison(r));
    }
    $('truth').value=r.truth??'';update();
    $('truth').oninput=()=>{
      const input=$('truth');
      if(!input.validity.valid||!Number.isSafeInteger(Number(input.value))){$('errorRate').textContent='请输入非负整数';return}
      r.truth=input.value===''?null:Number(input.value);
      update();
      if(!records.add(r))$('errorRate').textContent+=' · 请及时导出';
    };
  }
  $('again').onclick=()=>fromHistory?historyList():modal.close();
  $('download').onclick=()=>download([r]);
}
function confirmDelete(r){
  show('删除这条记录？','<p>'+escape(r.place||'未命名点位')+' · '+escape(dateLabel(r.started))+'<br>删除后无法恢复。</p><button class="danger" id="confirm">删除</button><button class="outline" id="cancel">取消</button>');
  $('confirm').onclick=()=>{
    const saved=records.remove(r.id);
    historyList();
    if(!saved)$('content').insertAdjacentHTML('afterbegin','<p>仅从本页移除，应用存储不可用。</p>');
  };
  $('cancel').onclick=historyList;
}
function historyList(){
  const rows=records.list();
  if(!rows.length)return show('采样记录','<p>还没有采样记录。完成一次采样后，可以在这里查看结果、导出 CSV。</p><p>记录只保存在此设备上。</p>');
  show('采样记录','<p>共 '+rows.length+' 条，保存在本机。请在清理应用数据前导出。</p><button class="outline" id="all">'+icon('Download')+'导出全部 CSV</button>'+
    rows.map(r=>'<div class="historyItem"><button><b>'+escape(r.place||'未命名点位')+'</b><span>'+escape(dateLabel(r.started))+' · '+formatTime(r.seconds)+'</span><small>'+escape(sources[r.source])+' · '+(r.mode==='area'?'区域计数':escape(directions[r.direction])+'过线')+'</small><strong>'+escape(summary(r))+'</strong></button><button aria-label="删除记录">'+icon('Trash2')+'</button></div>').join(''));
  $('all').onclick=()=>download(rows);
  document.querySelectorAll('.historyItem').forEach((item,i)=>{
    item.children[0].onclick=()=>report(rows[i],true);
    item.children[1].onclick=()=>confirmDelete(rows[i]);
  });
}
$('history').onclick=historyList;
$('phone').onclick=()=>$('help').click();
$('help').onclick=()=>show('使用帮助',

  '<h3>密集场景</h3><p>打开相机前选「密集 · 人头」。尽量架高手机斜向下拍，让头部在画面中清晰可见。过线时以头部中心为准，区域模式将同一帧分四块识别，较慢。超过 30 个目标时改用圆点标记。完全被挡住的人无法观测。</p><h3>在门口数人流</h3><p>固定手机，稍微朝下拍，确保看得见行人的脚。打开摄像头后横跨通道划线，线两侧都要留出空间。按画面箭头核对进出方向，再点「开始采样」。</p>'+
  '<h3>在展位数人数</h3><p>切换到「区域计数」，拖动四角改变范围，拖动框内可移动。常规模式按脚点、密集模式按头部中心判断是否在场，结束后查看峰值、平均和结束时人数。</p>'+
  '<h3>计数口径与误差</h3><p>同一人往返过线算两人次。人群拥挤、遮挡、反光、逆光或手机晃动都会影响识别。先人工核对一小段，拥挤时可改用手动计数。</p>'+
  '<h3>定时与记录</h3><p>倒计时到点自动结束，正计时由你结束。保持页面在前台，切换应用时会暂停。完成后可沿用设置再次采样，或在采样记录中导出 CSV。</p>'+
  '<h3>离线使用</h3><p>首次使用请联网等待「离线就绪」，从桌面图标重新打开并断网试测。切到后台时采样自动暂停。</p>'+ 
  '<h3>数据保存</h3><p>画面在本机处理，不录制现场视频。采样记录保存在本机，清除数据或卸载前请先导出 CSV。</p>');
