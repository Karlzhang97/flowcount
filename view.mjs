import {gateBand,fitGate} from './tracker.mjs';
const $ = id => document.getElementById(id);
const canvas=$('overlay'),frame=$('frame'),screen=$('screen'),ctx=canvas.getContext('2d');
const stillBoxes = [
 [181,410,173,547],[372,167,149,345],[600,237,147,378],[860,305,211,541],[1311,280,175,495]
].map(([x,y,w,h])=>({x:x/1586,y:y/992,w:w/1586,h:h/992}));
const sampleHeads=[[1359,285,59,68],[232,415,75,81],[979,135,31,33],[427,172,39,54],[930,313,74,76],[655,241,46,56],[1101,119,25,31],[607,80,22,26],[1174,56,22,22],[848,62,23,29],[978,49,20,22],[877,21,18,19],[749,120,18,20],[86,89,18,20]].map(([x,y,w,h])=>({x:x/1586,y:y/992,w:w/1586,h:h/992}));
const defaults=(mode,head=false)=>mode==='line'?{a:{x:.085,y:head ? .48 : .75},b:{x:.915,y:head ? .48 : .75}}:{a:{x:.14,y:.29},b:{x:.86,y:.85}};
const clamp=(n,min=0,max=1)=>Math.max(min,Math.min(max,n));
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const inside=(p,{a,b})=> (p.x-a.x)*(p.x-b.x)<=0 && (p.y-a.y)*(p.y-b.y)<=0;
function rectCorners({a,b}) {return [a,{x:b.x,y:a.y},b,{x:a.x,y:b.y}];}

export class View {
  constructor(onEdit){
    this.points={line:defaults('line'),area:defaults('area')};
    this.mode='line';
    this.direction='both';
    this.boxes=true;
    this.editable=true;
    this.example=true;
    this.tracks=[];
    this.onEdit=onEdit;
    new ResizeObserver(()=>this.resize()).observe(screen);
    canvas.onpointerdown=e=>this.start(e);
    canvas.onpointermove=e=>this.move(e);
    canvas.onpointerup=e=>this.end(e);
    canvas.onpointercancel=e=>this.end(e,true);
    this.resize();
  }
  get zone(){return this.points[this.mode];}
  get config(){return {mode:this.mode,...this.zone};}
  applyZone(mode,zone){
    this.cancelDrag();
    const fitted=mode==='line'?fitGate(zone):zone;
    this.points[mode]=fitted;
    if(mode==='line')this.customLine=true;
    return fitted!==zone;
  }
  cancelDrag(){
    const d=this.drag;
    if(!d)return;
    this.drag=null;
    this.points[d.mode]={a:d.a,b:d.b};
    this.draw();
  }
  suggestLine(head){
    if(this.customLine)return;
    const previous=this.points.line,line=defaults('line',head);
    this.points.line=previous.a.x>previous.b.x?{a:line.b,b:line.a}:line;
  }
  reset(){
    if(this.mode==='line')this.customLine=false;
    this.points[this.mode]=defaults(this.mode,this.head);
    this.draw();
  }
  reverse(){const {a,b}=this.zone;this.points.line={a:b,b:a};this.draw()}
  resize(){
    const video=$('video');
    const ratio=this.example?1586/992:video.videoWidth/video.videoHeight || 1.6;
    const w=screen.clientWidth,h=screen.clientHeight;
    if(!w||!h) return;
    const cover=this.example&&!document.body.classList.contains('zoom');
    this.w=cover?w:Math.min(w,h*ratio);this.h=cover?h:this.w/ratio;
    const imageWidth=Math.max(this.w,this.h*ratio),imageHeight=imageWidth/ratio;
    this.samples=(this.head?sampleHeads:stillBoxes).map(t=>({head:this.head,
      x:.5+(t.x-.5)*imageWidth/this.w, y:.5+(t.y-.5)*imageHeight/this.h,
      w:t.w*imageWidth/this.w, h:t.h*imageHeight/this.h
    }));
    frame.style.width=this.w+'px';frame.style.height=this.h+'px';
    const scale=Math.min(2,devicePixelRatio||1);
    canvas.width=Math.round(this.w*scale);canvas.height=Math.round(this.h*scale);
    ctx.setTransform(scale,0,0,scale,0,0);
    this.draw();
  }
  px({x,y}){return {x:x*this.w,y:y*this.h}}
  point(e){const r=canvas.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height)}}
  start(e){
    if(!this.editable||this.drag||e.button!==0)return;
    const p=this.point(e),{a,b}=this.zone;
    const corners=this.mode==='line'?[a,b]:rectCorners(this.zone);
    const index=corners.findIndex(q=>dist(this.px(q),this.px(p))<24);
    const [u,v,q]=[a,b,p].map(x=>this.px(x));
    const along=clamp(((q.x-u.x)*(v.x-u.x)+(q.y-u.y)*(v.y-u.y))/(dist(u,v)**2||1));
    const onLine=dist(q,{x:u.x+(v.x-u.x)*along,y:u.y+(v.y-u.y)*along})<13;
    const pan=index<0&&(this.mode==='line'?onLine:inside(p,this.zone));
    this.drag={id:e.pointerId,p,a,b,index,pan,corners,mode:this.mode};
    canvas.setPointerCapture(e.pointerId);
  }
  move(e){
    const d=this.drag;
    if(!d||e.pointerId!==d.id||this.mode!==d.mode||!this.editable)return;
    const p=this.point(e);
    let a,b;
    if(d.pan){
      const dx=clamp(p.x-d.p.x,-Math.min(d.a.x,d.b.x),1-Math.max(d.a.x,d.b.x));
      const dy=clamp(p.y-d.p.y,-Math.min(d.a.y,d.b.y),1-Math.max(d.a.y,d.b.y));
      a={x:d.a.x+dx,y:d.a.y+dy};b={x:d.b.x+dx,y:d.b.y+dy};
    }else if(d.index>=0){
      if(this.mode==='area'){a=p;b=d.corners[(d.index+2)%4]}
      else {a=d.index===0?p:d.a;b=d.index===1?p:d.b}
    }else{a=d.p;b=p}
    const zone={a,b};
    this.points[this.mode]=d.mode==='line'?fitGate(zone):zone;
    d.adjusted=this.points[this.mode]!==zone;
    this.draw();
  }
  end(e,cancel=false){
    const d=this.drag;if(!d||e.pointerId!==d.id)return;
    this.drag=null;
    const {a,b}=this.points[d.mode];
    if(cancel||!this.editable||d.mode!==this.mode||dist(this.px(a),this.px(b))<36||(d.mode==='area'&&(Math.abs(a.x-b.x)*this.w<28||Math.abs(a.y-b.y)*this.h<28))){
      this.points[d.mode]={a:d.a,b:d.b};
      d.adjusted=false;
    }else if(d.mode==='line'&&(dist(a,d.a)+dist(b,d.b))>.001)this.customLine=true;
    this.draw();
    this.onEdit(d.adjusted?'计数线太靠边，已向内调整，请核对位置':'');
  }
  draw(){
    const {w,h}=this;
    if(!w||!h)return;
    const small=w<510;
    ctx.clearRect(0,0,w,h);
    const a=this.px(this.zone.a),b=this.px(this.zone.b);
    const line=this.mode==='line';
    const band=line?gateBand(this.zone):null;
    let gap=0;
    if(band){
      const [p,q,r,s]=[band.negative.a,band.negative.b,band.positive.b,band.positive.a].map(v=>this.px(v));
      gap=Math.abs((p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x))/dist(a,b);
      ctx.save();
      ctx.fillStyle='rgba(30,244,179,.19)';
      ctx.beginPath();ctx.moveTo(p.x,p.y);
      for(const pt of [q,r,s])ctx.lineTo(pt.x,pt.y);
      ctx.closePath();ctx.fill();
      ctx.shadowColor='#082519aa';ctx.shadowBlur=3;
      ctx.lineWidth=small?1.35:2;ctx.setLineDash(small?[5,4]:[8,5]);
      ctx.strokeStyle='#83ffdc';
      ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);
      ctx.moveTo(s.x,s.y);ctx.lineTo(r.x,r.y);ctx.stroke();ctx.restore();
    }
    const handles=line?[a,b]:rectCorners({a,b});
    if(!line){
      ctx.fillStyle='rgba(1,12,31,.36)';
      ctx.beginPath();ctx.rect(0,0,w,h);ctx.rect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.fill('evenodd');
      ctx.fillStyle='rgba(33,255,200,.06)';ctx.fillRect(a.x,a.y,b.x-a.x,b.y-a.y);
    }
    if(this.boxes)for(const t of this.example?this.samples:this.tracks){
      const active=line||inside({x:t.x+t.w/2,y:t.y+t.h*(t.head?.5:.94)},this.zone);
      const x=t.x*w,y=t.y*h,bw=t.w*w,bh=t.h*h;
      const r=Math.min(small?7:13,bw*.27,bh*.27);
      if(t.head&&this.tracks.length>30){ctx.beginPath();ctx.arc(x+bw/2,y+bh/2,Math.max(1.7,Math.min(4,bw/3)),0,Math.PI*2);ctx.fillStyle=active?'#42ffd6':'#bfcee3';ctx.fill();ctx.strokeStyle='#152d5799';ctx.lineWidth=.8;ctx.stroke();continue}
      ctx.save();
      ctx.strokeStyle=active?'#59ecff':'#d4e3ef';ctx.lineWidth=1;
      ctx.globalAlpha=active?.78:.52;ctx.strokeRect(x,y,bw,bh);
      ctx.globalAlpha=active?1:.65;ctx.lineWidth=small?1.6:2.5;
      ctx.shadowColor='#0b435680';ctx.shadowBlur=2;ctx.beginPath();
      for(const i of [1,-1])for(const j of [1,-1]){
        const cx=x+(i===1?0:bw),cy=y+(j===1?0:bh);
        ctx.moveTo(cx+i*r,cy);ctx.lineTo(cx,cy);ctx.lineTo(cx,cy+j*r);
      }
      ctx.stroke();
      if(!this.example){
        if(t.id&&this.lab?.ids&&(!t.head||this.tracks.length<25)){
          const tag='#'+t.id;
          ctx.font='bold 13px system-ui';ctx.fillStyle='#082739ed';
          const top=Math.max(0,y-19);
          ctx.fillRect(x,top,ctx.measureText(tag).width+10,19);
          ctx.fillStyle='#85f6ff';ctx.fillText(tag,x+5,top+14);
        }
        if(t.id&&this.lab?.trails&&(!t.head||this.tracks.length<25)){
          ctx.beginPath();
          for(const p of this.paths.get(t.id)||[])ctx.lineTo(p.x*w,p.y*h);
          ctx.strokeStyle='#ffee80';ctx.lineWidth=2;ctx.stroke();
        }
        ctx.beginPath();ctx.arc(x+bw/2,y+bh*(t.head?.5:.94),small?2.5:4,0,Math.PI*2);
        ctx.fillStyle=active?'#54efff':'white';ctx.fill();
      }
      ctx.restore();
    }
    ctx.save();
    ctx.shadowColor='#00241b99';ctx.shadowBlur=4;ctx.strokeStyle='#35ffbe';
    ctx.lineWidth=small?2.6:3.5;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(a.x,a.y);
    for(const p of handles.slice(1))ctx.lineTo(p.x,p.y);
    if(!line)ctx.closePath();
    ctx.stroke();ctx.restore();
    if(this.editable)for(const p of handles){
      ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,small?6:8,0,2*Math.PI);
      ctx.fillStyle='#0eda9c';ctx.strokeStyle='white';ctx.lineWidth=small?2.5:3;
      ctx.shadowColor='#183c50aa';ctx.shadowBlur=5;ctx.fill();ctx.shadowBlur=0;ctx.stroke();ctx.restore();
    }
    if(line&&dist(a,b)>40){
      const angle=Math.atan2(b.y-a.y,b.x-a.x);
      const c=Math.cos(angle),s=Math.sin(angle),cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;
      const scale=Math.min(small?.83:1,w/145,h/80);
      const hw=31*scale+2,hh=14*scale+2;
      const radius=gap+Math.abs(s)*hw+Math.abs(c)*hh+2;
      const labels=[1,-1].filter(side=>this.direction!==(side===1?'out':'in'))
        .map(side=>({side,x:cx-s*side*radius,y:cy+c*side*radius}));
      // At the edge, keep both direction arrows visible by placing them
      // together on the roomier side, parallel to the line.
      if(labels.some(({x,y})=>x<hw||x>w-hw||y<hh||y>h-hh)){
        const side=(w/2-cx)*(-s)+(h/2-cy)*c>=0?1:-1;
        const step=labels.length===2?Math.min(hw/Math.abs(c),hh/Math.abs(s)):0;
        const dx=c*step,dy=s*step,mx=hw+Math.abs(dx),my=hh+Math.abs(dy);
        for(const label of labels){
          label.x=clamp(cx-s*side*radius,mx,w-mx)+label.side*dx;
          label.y=clamp(cy+c*side*radius,my,h-my)+label.side*dy;
        }
      }
      for(const {x,y,side} of labels){
        ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);
        ctx.fillStyle='#0a192de0';ctx.beginPath();
        if(ctx.roundRect)ctx.roundRect(-31,-14,62,28,8);else ctx.rect(-31,-14,62,28);
        ctx.fill();ctx.textBaseline='middle';ctx.font='500 14px system-ui,sans-serif';ctx.fillStyle='white';ctx.fillText(side===1?'进入':'离开',-6,0);
        ctx.translate(-17,0);ctx.rotate(angle+(side===1?0:Math.PI));
        ctx.strokeStyle=side===1?'#46ffc4':'#ffad65';ctx.lineWidth=2;ctx.lineCap='round';ctx.lineJoin='round';
        ctx.beginPath();ctx.moveTo(0,-6);ctx.lineTo(0,6);ctx.lineTo(-4.5,1.5);ctx.moveTo(0,6);ctx.lineTo(4.5,1.5);ctx.stroke();ctx.restore();
      }
    }
  }
}
