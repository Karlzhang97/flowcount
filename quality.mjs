// Observations for the operator only. No tracker, model or timer controls.
import {gateBand} from './tracker.mjs';
import {warnBelowFps} from './selection.mjs';
import {hasObservation,partial} from './intervals.mjs';

const W=96,H=72;
const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
// Compare small background patches twice per second. Require agreement across
// distant regions, and leave low-texture and ambiguous frames unclassified.
export function motionBetween(ref,cur){
  const votes=[],lost=[];
  for(let y=9;y<H;y+=18)for(let x=8;x<W;x+=16){
    const start=(y-2)*W+x-2;
    let sum=0,sq=0;
    for(let j=start;j<=start+4*W;j+=W)for(let i=j;i<j+5;i++){
      sum+=ref[i];sq+=ref[i]*ref[i];
    }
    const variance=25*sq-sum*sum;
    if(variance<25*25*100)continue;
    function similarity(dx,dy){
      let value=0,total=0,prod=0;
      const offset=dy*W+dx;
      for(let j=start;j<=start+4*W;j+=W)for(let i=j;i<j+5;i++){
        const v=cur[i+offset];value+=v;total+=v*v;prod+=ref[i]*v;
      }
      const cov=25*prod-sum*value,den=25*total-value*value;
      return cov>0&&den>25*25*36?cov*cov/(variance*den):0;
    }
    const same=similarity(0,0);
    let best=same,u=0,v=0;
    if(best<.83){
      for(let j=-5;j<=5;j++)for(let i=-6;i<=6;i++){
        const s=similarity(i,j);
        if(s>best){best=s;u=i;v=j}
      }
    }
    if(best>.64)votes.push({x,y,u,v});
    else if(same<.2)lost.push({x,y});
  }
  const spread=list=>list.length>=5&&
    Math.max(...list.map(p=>p.x))-Math.min(...list.map(p=>p.x))>=W*.48&&
    Math.max(...list.map(p=>p.y))-Math.min(...list.map(p=>p.y))>=H*.45;
  if(spread(votes.filter(p=>Math.max(Math.abs(p.u),Math.abs(p.v))<=1)))return 'steady';
  for(const p of votes){
    if(Math.max(Math.abs(p.u),Math.abs(p.v))<2)continue;
    const alike=votes.filter(t=>Math.abs(p.u-t.u)<=1&&Math.abs(p.v-t.v)<=1);
    if(alike.length>=votes.length*.6&&spread(alike))return 'moving';
  }
  // Rapid pans can carry features outside our search radius. Foreground
  // occlusion or lighting can do this too, so report a change, not a shift.
  if(votes.length<=3&&lost.length>=9&&spread(lost.filter(p=>p.x<16||p.x>80||p.y<12||p.y>60)))return 'changed';
  return 'unknown';
}
function readGray(ctx,video){
  ctx.drawImage(video,0,0,W,H);
  const pixels=ctx.getImageData(0,0,W,H).data;
  const gray=new Uint8Array(W*H);
  for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(pixels[j]+2*pixels[j+1]+pixels[j+2])>>2;
  return gray;
}
// Clues, not measurements of missed people. Prefer detections near the
// finite segment. An approaching person on one side alone is not a bad gate.
export function framing(boxes,line,head){
  if(!boxes.length)return 'empty';
  const gate=gateBand(line);
  if(!gate)return 'line';
  const near=[],{nx,ny,length}=gate;
  let aligned=false;
  for(const box of boxes){
    const x=box.x+box.w/2-line.a.x,y=box.y+box.h*(head ? .5 : .94)-line.a.y;
    const u=x*ny-y*nx,dist=Math.abs(x*nx+y*ny);
    if(u>=-.03&&u<=length+.03){
      aligned=true;
      if(dist<.25)near.push(box);
    }
  }
  if(!aligned)return 'line';
  if(!near.length)return 'waiting';
  if(median(near.map(b=>b.h))<(head ? .034 : .14))return 'small';
  if(near.length>=5){
    const group=near.slice(0,36);
    const crowded=group.filter(a=>group.some(b=>a!==b&&
      Math.abs(a.x+a.w/2-b.x-b.w/2)<(a.w+b.w)*.46&&
      Math.abs(a.y+a.h/2-b.y-b.h/2)<(a.h+b.h)*.39));
    if(crowded.length>=group.length*.6)return 'crowd';
  }
  return 'clear';
}
export function advice(code,head){
  return ({
    moving:'画面在移动，请靠稳手机，避免跟拍',
    changed:'画面变化大，请固定手机并检查遮挡',
    unknown:'暂时无法判断机位，请靠稳手机',
    slow:'处理偏慢，快速通行建议先录像再导入',
    small:'行人偏小，请靠近通道或缩短拍摄距离',
    crowd:'行人重叠较多，可稍微架高手机',
    line:'请把绿带移到'+(head?'头部':'脚步')+'经过的位置',
    waiting:'请确认行人能完整穿过绿带',
    empty:'等待行人入镜，确认绿带横跨通道',
    clear:'取景合适，可先试数再开始',
    checking:'请固定手机，让行人完整穿过绿带'
  })[code]||'';
}
export class CameraCheck {
  constructor(){this.reset()}
  reset(){
    this.stats={samples:0,moving:0,steady:0,changed:0,small:0,crowd:0,line:0,empty:0};
    this.ctx=null;
    this.last=-Infinity;this.recent=[];this.previous=null;this.code='checking';
  }
  // Cut comparisons across a pause or a camera switch.
  interrupt(){this.previous=null;this.recent=[];this.last=-Infinity;this.code='checking'}
  update(video,boxes,line,head,now,inferenceMs){
    if(now-this.last<500)return this.code;
    const gap=now-this.last;
    this.last=now;
    let motion='unknown';
    try{
      if(!this.ctx){
        const c=document.createElement('canvas');
        c.width=W;c.height=H;
        this.ctx=c.getContext('2d',{alpha:false,willReadFrequently:true});
      }
      const gray=readGray(this.ctx,video);
      if(this.previous&&gap<1800)motion=motionBetween(this.previous,gray);
      this.previous=gray;
    }catch{this.previous=null}
    return this.observe(framing(boxes,line,head),motion,inferenceMs>1000/warnBelowFps(head));
  }
  observe(scene,motion,slow){
    const t=this.stats;
    t.samples++;
    if(motion!=='unknown')t[motion]++;
    if(['empty','line','small','crowd'].includes(scene))t[scene]++;
    this.recent.push({scene,motion,slow});
    if(this.recent.length>4)this.recent.shift();
    const count=choose=>this.recent.filter(choose).length;
    if(count(v=>v.motion==='moving')>=2)return this.code='moving';
    if(count(v=>v.motion==='changed'||v.motion==='moving')>=2)return this.code='changed';
    if(count(v=>v.slow)>=3)return this.code='slow';
    if(count(v=>v.scene===scene)>=3){
      this.code=scene==='clear'&&count(v=>v.motion==='steady')<2?'unknown':scene;
    }else if(this.recent.length===4)this.code='checking';
    return this.code;
  }
}
export function review(row){
  if(row.source==='manual')return null;
  const q=row.quality;
  const reasons=[];
  const observed=hasObservation(row);
  const checked=q?q.steady+q.moving:0;
  const movement=q?.moving>=2?'有移动':checked<3?'无法判断':'未见连续移动';
  if(!observed)reasons.push('未完成识别，不能当作零人');
  else if(row.incomplete)reasons.push('部分数据缺失');
  else if(row.frames==null)reasons.push('旧记录缺少帧数');
  if(observed&&row.source==='camera'&&row.mode==='line'){
    if(row.fps!=null&&row.fps<warnBelowFps(row.head))reasons.push('处理偏慢，快速通过可能漏计');
    if(q){
      if(q.moving>=2)reasons.push('镜头有移动，请核对机位');
      else if(q.moving+q.changed>=2)reasons.push('画面变化较大，请检查机位或遮挡');
      if(q.samples>=4){
        if(q.empty===q.samples)reasons.push('抽查时未见行人，请确认是否空场');
        for(const k of ['line','crowd','small'])if(q[k]>=Math.max(3,q.samples*.4))reasons.push(advice(k,row.head));
      }
    }
  }
  if(partial(row)&&observed)reasons.push('未满设定时长');
  return {level:!observed?'未识别':reasons.length?'建议复核':'已完成',reasons,movement:q?movement:''};
}
export function trialResult({frames,seen,truth,fps,head,incomplete,moving}){
  const diff=seen-truth;
  const result=!frames?'未完成识别，请重新试数':truth==null?'尚未核对人工计数':
    diff?'自动比人工'+(diff>0?'多 ':'少 ')+Math.abs(diff)+' 人次':truth===0?'确认无人通过，自动计数为 0':'本次自动与人工计数一致';
  const tip=!frames||incomplete?'试数数据不完整，请重新试数。':
    moving?'画面有移动，请靠稳手机后重新试数。':
    fps<warnBelowFps(head)?'处理速度偏低，快速通行建议先录像再导入。':
    truth==null?'若确实无人通过，请确认零人。未做人工核对可直接跳过。':
    diff>0?'请固定手机，把计数线移开排队和停留区域。':
    diff<0?'请核对计数方向，让'+(head?'头部':'脚步')+'在绿带两侧都清晰可见。':
    truth===0?'已核对空场。有人时再试数，可检查是否漏计。':'人流密度变化后，建议重新试数。';
  return {result,tip};
}
