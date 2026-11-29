'use strict';
/* ---------------- 守夜人骨骼木偶 ----------------
   按参考模型造型/配色重绘的可关节化角色：兜帽、披风、袍身、双腿、双臂、长矛、提灯。
   只读 P 的既有字段做视觉状态机，不改战斗与移动逻辑。
   状态：待机呼吸 / 行走 / 奔跑 / 突刺连段(第三段横扫) / 冲锋穿刺 / 闪避滚翻 /
   受击 / 采集 / 倒地死亡与起身。长矛始终锚在持矛手上，披风按速度与动作飘摆。 */
const PA={
  t:0,prevSwing:0,prevDash:0,prevHurt:0,prevGather:0,prevDown:false,
  atkT:0,atkDur:.3,atkKind:0,combo:0,lastAtk:-9,rollT:0,rollDur:.3,rollDir:1,
  hurtA:0,gatherA:0,fall:0,getT:0,
  vx:0,vy:0,lx:0,ly:0,trail:[],
  pose:{crouch:0,lean:0,lunge:0,legAmp:0,armExt:0,cape:0,slide:0,rel:0}
};
const PCOL={
  cloak:'#33509e',cloakHi:'#4a6bc0',cloakD:'#22366c',cloakDD:'#18264c',
  trim:'#d9b36a',face:'#10182b',eye:'#ffd9a0',
  boot:'#3a3f4a',bootD:'#23272e',gaunt:'#2a3040',
  shaft:'#7a5a3a',steel:'#cfd6e4',steelHi:'#e8edf6',
  lamp:'#7a5c34',lampGlass:'#ffe0a8'
};
function paLerp(a,b,k){return a+(b-a)*k;}
function playerAnimStep(p,dt){
  const A=PA;
  // 攻击视觉直接读逻辑层招式时间轴（MELEE），与命中判定共用同一时钟
  const mv=MELEE.move;
  if(mv){
    A.atkT=Math.max(0,mv.t);A.atkDur=TUNE.spear.moves[mv.kind].dur;
    A.atkKind=mv.kind==='sweep'?1:mv.kind==='dash'?2:mv.kind==='charge'?3:mv.kind==='finisher'?4:0;
    A.combo=MELEE.combo;
  }else if(MELEE.charging){A.atkT=.3;A.atkDur=.3;A.atkKind=3;}
  else if(p.swingT>A.prevSwing+.001){A.atkT=.30;A.atkDur=.30;A.atkKind=0;}
  A.prevSwing=p.swingT;
  if(p.dashT>A.prevDash+.001){
    // 近战冲锋用突刺姿态不滚翻；法术武器保留原闪避滚翻
    if(weaponDef(p.weapon).attack!=='melee'){
      A.rollT=Math.max(.18,p.dashT);A.rollDur=A.rollT;
      const ds=proj(p.dashDx,p.dashDy);A.rollDir=ds[0]<0?-1:1;
    }
  }
  A.prevDash=p.dashT;
  if(p.hurtT>A.prevHurt+.001)A.hurtA=.35;
  A.prevHurt=p.hurtT;
  let g=S.stats.gathered-A.prevGather;A.prevGather=S.stats.gathered;
  if(g<=0){for(const n of nodes)if(n.shake>0&&dist(n.x,n.y,p.x,p.y)<2.2){g=1;break;}}
  if(g>0&&A.gatherA<=0)A.gatherA=.4;
  if(p.downed){A.fall=Math.min(1,A.fall+dt*3.2);A.getT=0;}
  else if(A.fall>0){A.getT=.4;A.fall=0;}
  A.atkT=Math.max(0,A.atkT-dt);A.rollT=Math.max(0,A.rollT-dt);
  A.hurtA=Math.max(0,A.hurtA-dt);A.gatherA=Math.max(0,A.gatherA-dt);
  A.getT=Math.max(0,A.getT-dt);
  // 屏幕空间速度（披风拖曳用）
  const cp=proj(p.x,p.y),lp=proj(A.lx,A.ly);
  const ivx=(cp[0]-lp[0])/Math.max(dt,.001),ivy=(cp[1]-lp[1])/Math.max(dt,.001);
  A.vx=paLerp(A.vx,clamp(ivx,-260,260),.25);A.vy=paLerp(A.vy,clamp(ivy,-260,260),.25);
  A.lx=p.x;A.ly=p.y;
  // 目标姿态
  const run=p.moving&&p.spd*moveSpeedMult()>4.3*1.12;
  const T={crouch:0,lean:0,lunge:0,legAmp:p.moving&&p.dashT<=0?(run?1.35:1):0,
    armExt:0,cape:0,slide:0,rel:0};
  T.cape=clamp(-A.vx*.02,-3,3)+Math.sin(S.elapsed*2.2)*.5;
  if(p.moving){T.lean=run?.14:.06;T.cape+=run?1.6:.7;}
  if(A.gatherA>0){const k=Math.sin(Math.min(1,(0.4-A.gatherA)/.4)*Math.PI);
    T.crouch=.35*k;T.lean=.3*k;T.slide=-6*k;T.armExt=.2*k;}
  if(mv){
    // 招式姿态与逻辑同源；平滑只影响视觉，伸出长度判定用原始值
    const o=meleePose(mv);
    T.armExt=o.armExt;T.lean=o.lean;T.lunge=o.lunge;T.crouch=o.crouch;T.rel=o.rel;T.slide=o.slide;
    if(mv.kind==='dash')T.cape+=2.5;
  }else if(MELEE.charging){
    const c=MELEE.charge;
    T.armExt=-.4;T.slide=-8;T.lean=-.12-.08*c;T.crouch=.1+.12*c;
    T.rel=Math.sin(S.elapsed*30)*.02*c;   // 满蓄时矛尖轻微颤动
  }else if(A.atkT>0){
    const k=1-A.atkT/(A.atkDur||.30);
    const w=k<.25?-6*(k/.25):k<.6?10:10*(1-(k-.6)/.4);
    T.slide=w;T.armExt=k<.25?.3:1;T.lunge=4*Math.sin(k*Math.PI);T.lean=.12*Math.sin(k*Math.PI);
  }
  if(A.rollT>0){T.crouch=.55;T.lean=.2;}
  if(A.hurtA>0){const k=A.hurtA/.35;T.lean=-.22*k;T.crouch=.15*k;}
  if(A.getT>0){const k=A.getT/.4;T.crouch=.4*k;}
  const bl=1-Math.exp(-dt*14),Pz=A.pose;
  for(const key in T)Pz[key]=paLerp(Pz[key],T[key],bl);
}
function paLimb(x0,y0,x1,y1,x2,y2,w,col){
  ctx.strokeStyle=col;ctx.lineWidth=w;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
}
function drawWatchman(p){
  const dt=clamp(S.elapsed-PA.t,0,.05);PA.t=S.elapsed;
  playerAnimStep(p,dt);
  const A=PA,Pz=A.pose;
  const[px,py]=proj(p.x,p.y);
  drawShadow(px,py+2,13*(1-Pz.crouch*.35),.35);
  const sp=proj(Math.cos(p.face),Math.sin(p.face)),m=Math.hypot(sp[0],sp[1])||1;
  const fx=Math.abs(sp[0]/m),fy=sp[1]/m,away=fy<-.25,flip=sp[0]<0?-1:1;
  const blink=p.ifr>0&&Math.floor(S.elapsed*16)%2===0;
  ctx.save();ctx.translate(px,py);
  if(blink)ctx.globalAlpha=.45;
  if(A.hurtA>.18)ctx.filter='saturate(1.8) hue-rotate(-28deg) brightness(1.25)';
  ctx.scale(flip,1);
  if(A.rollT>0){const k=1-A.rollT/A.rollDur;
    ctx.translate(0,-15);ctx.rotate(k*TAU*A.rollDir*flip);ctx.translate(0,15);}
  const fallR=A.fall>0?A.fall*1.45:(A.getT>0?(A.getT/.4)*1.45:0);
  if(fallR>0){ctx.rotate(-fallR);ctx.globalAlpha*= (A.fall>0?.85:1);}
  ctx.translate(Pz.lunge*fx,Pz.lunge*fy*.5);
  const t=S.elapsed,cr=Pz.crouch,lean=Pz.lean;
  const hipY=-16+cr*5,neckY=-31+cr*7,sx=lean*11+Pz.lunge*.4;
  const phase=p.anim,amp=Pz.legAmp;
  const breathe=Math.sin(t*2.4)*.5;
  // 披风（颈后五段飘摆）
  const flow=(Pz.cape+(away?1.2:0))*(away?.3:1);
  const capePts=[];
  for(let i=0;i<=5;i++){
    const w=3.5+i*1.5+(away?2:0);
    const cx=sx-2-i*2.6+flow*i*.42+Math.sin(t*3+i*.9)*.22*i;
    const cy=neckY+1+i*5.4+Math.sin(t*2.6+i*.8)*.35;
    capePts.push([cx,cy,w]);
  }
  const capePath=()=>{
    ctx.beginPath();ctx.moveTo(capePts[0][0]+capePts[0][2],capePts[0][1]);
    for(let i=1;i<=5;i++)ctx.lineTo(capePts[i][0]+capePts[i][2],capePts[i][1]);
    for(let i=5;i>=0;i--)ctx.lineTo(capePts[i][0]-capePts[i][2],capePts[i][1]);
    ctx.closePath();
  };
  const drawCape=()=>{
    const g=ctx.createLinearGradient(0,neckY,0,0);
    g.addColorStop(0,PCOL.cloakHi);g.addColorStop(.5,PCOL.cloak);g.addColorStop(1,PCOL.cloakD);
    ctx.fillStyle=g;capePath();ctx.fill();
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=1.1;
    ctx.beginPath();ctx.moveTo(capePts[0][0]-capePts[0][2],capePts[0][1]);
    for(let i=1;i<=5;i++)ctx.lineTo(capePts[i][0]-capePts[i][2],capePts[i][1]);
    ctx.stroke();
  };
  // 腿（两段+靴）
  const drawLeg=(side,col,bcol)=>{
    const ph=phase+(side>0?0:Math.PI);
    const sw=Math.sin(ph)*4.2*amp,lift=Math.max(0,Math.cos(ph))*3*amp;
    const hx=side*3,hy=hipY;
    const fxx=hx+sw+lean*4,fy2=-lift;
    const kx=(hx+fxx)/2+2.2+cr*2,ky=(hy+fy2)/2;
    paLimb(hx,hy,kx,ky,fxx,fy2,3.4,col);
    ctx.fillStyle=bcol;ctx.beginPath();ctx.ellipse(fxx+1.4,fy2-1,3.4,2.2,0,0,TAU);ctx.fill();
  };
  // 长矛（锚在持矛手）
  const aAng=Math.atan2(fy,fx)+Pz.rel;
  const dx=Math.cos(aAng),dy=Math.sin(aAng);
  const handX=sx+3+dx*(5+Pz.armExt*7),handY=neckY+4+dy*(5+Pz.armExt*7)+cr*2;
  // 矛尖世界坐标来自逻辑层时间轴（meleeTipWorld），出手期间画面与判定同源；
  // 待机/采集仍用原木偶长度。flip 空间里局部 x = 屏幕偏移×flip。
  const mv=MELEE.move;
  let tipX,tipY;
  if(mv){
    const[txw,tyw]=meleeTipWorld(mv);
    const off=proj(txw-p.x,tyw-p.y);
    tipX=off[0]*flip;tipY=off[1]+neckY+4+cr*2;
  }else{
    tipX=handX+dx*(22+Pz.slide);tipY=handY+dy*(22+Pz.slide);
  }
  const drawSpear=()=>{
    const bx=handX-dx*9,by=handY-dy*9,tx=tipX,ty=tipY;
    let ux=tx-handX,uy=ty-handY;const um=Math.hypot(ux,uy)||1;ux/=um;uy/=um;
    ctx.strokeStyle=PCOL.shaft;ctx.lineWidth=2;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(tx,ty);ctx.stroke();
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=2.4;
    ctx.beginPath();ctx.moveTo(handX+ux*12,handY+uy*12);ctx.lineTo(handX+ux*14,handY+uy*14);ctx.stroke();
    const pxp=-uy,pyp=ux;
    ctx.fillStyle=PCOL.steel;ctx.beginPath();
    ctx.moveTo(tx+ux*8,ty+uy*8);
    ctx.quadraticCurveTo(tx+pxp*3,ty+pyp*3,tx-ux*2+pxp*1.2,ty-uy*2+pyp*1.2);
    ctx.lineTo(tx-ux*2-pxp*1.2,ty-uy*2-pyp*1.2);
    ctx.quadraticCurveTo(tx-pxp*3,ty-pyp*3,tx+ux*8,ty+uy*8);
    ctx.closePath();ctx.fill();
    ctx.strokeStyle=PCOL.steelHi;ctx.lineWidth=.8;
    ctx.beginPath();ctx.moveTo(tx-ux*2,ty-uy*2);ctx.lineTo(tx+ux*7,ty+uy*7);ctx.stroke();
  };
  const drawTorso=()=>{
    const g=ctx.createLinearGradient(0,neckY,0,hipY+4);
    g.addColorStop(0,PCOL.cloakHi);g.addColorStop(1,PCOL.cloakD);
    ctx.fillStyle=g;ctx.beginPath();
    ctx.moveTo(sx-5,neckY+breathe*.3);ctx.lineTo(sx+5,neckY+breathe*.3);
    ctx.lineTo(4+lean*3,hipY+4);ctx.lineTo(-4+lean*3,hipY+4);ctx.closePath();ctx.fill();
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=1.2;
    ctx.beginPath();ctx.moveTo(-4+lean*3,hipY+1);ctx.lineTo(4+lean*3,hipY+1);ctx.stroke();
    ctx.fillStyle=PCOL.trim;ctx.beginPath();ctx.arc(lean*3,hipY+1,1.3,0,TAU);ctx.fill();
  };
  const drawHead=()=>{
    const hx=sx+lean*2,hy=neckY-3+breathe*.4;
    const g=ctx.createLinearGradient(hx-6,hy-12,hx+6,hy+4);
    g.addColorStop(0,PCOL.cloakHi);g.addColorStop(1,PCOL.cloakD);
    ctx.fillStyle=g;ctx.beginPath();
    ctx.moveTo(hx-5,hy+4);ctx.quadraticCurveTo(hx-6,hy-6,hx-3,hy-9);
    ctx.lineTo(hx-6,hy-13);ctx.quadraticCurveTo(hx+1,hy-11,hx+4,hy-6);
    ctx.quadraticCurveTo(hx+6,hy-1,hx+5,hy+4);ctx.closePath();ctx.fill();
    if(!away){
      ctx.fillStyle=PCOL.face;ctx.beginPath();ctx.ellipse(hx+1.5,hy-2,3.4,4,0,0,TAU);ctx.fill();
      ctx.fillStyle=PCOL.eye;ctx.fillRect(hx+.4,hy-3.4,1.5,1.5);ctx.fillRect(hx+2.8,hy-3.4,1.5,1.5);
    }else{
      ctx.strokeStyle=PCOL.trim;ctx.lineWidth=.9;
      ctx.beginPath();ctx.moveTo(hx,hy-9);ctx.lineTo(hx,hy+2);ctx.stroke();
    }
  };
  const drawLampArm=()=>{
    const swx=Math.sin(t*3)*1.2+(p.moving?Math.sin(phase)*1.6:0);
    const hx2=sx-4+swx*.4,hy2=neckY+9+cr*2;
    paLimb(sx-3,neckY+2,sx-6+swx*.3,neckY+6,hx2,hy2,2.6,PCOL.cloakD);
    const lx=hx2+swx*.5,ly=hy2+4;
    ctx.strokeStyle=PCOL.lamp;ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(hx2,hy2);ctx.lineTo(lx,ly-3);ctx.stroke();
    ctx.fillStyle=PCOL.lampGlass;ctx.fillRect(lx-2.2,ly-3,4.4,6);
    ctx.strokeStyle=PCOL.lamp;ctx.lineWidth=1;ctx.strokeRect(lx-2.2,ly-3,4.4,6);
    ctx.fillStyle=PCOL.lamp;ctx.fillRect(lx-2.8,ly-4,5.6,1.2);ctx.fillRect(lx-2.8,ly+3,5.6,1.2);
  };
  const drawSpearArm=()=>{
    const ex=(sx+2+handX)/2-dy*2.4,ey=(neckY+2+handY)/2+dx*2.4;
    paLimb(sx+2,neckY+2,ex,ey,handX,handY,2.8,PCOL.cloak);
    ctx.fillStyle=PCOL.gaunt;ctx.beginPath();ctx.arc(handX,handY,2,0,TAU);ctx.fill();
  };
  if(away){
    drawSpear();drawLeg(-1,PCOL.cloakDD,PCOL.bootD);drawLeg(1,PCOL.cloakD,PCOL.boot);
    drawTorso();drawCape();drawHead();
  }else{
    drawCape();drawLeg(-1,PCOL.cloakDD,PCOL.bootD);
    drawTorso();drawLeg(1,PCOL.cloakD,PCOL.boot);
    drawHead();drawLampArm();drawSpearArm();drawSpear();
  }
  if(A.atkKind===2&&A.atkT>0){
    const pxp=-dy,pyp=dx;
    ctx.strokeStyle='rgba(207,214,228,.5)';ctx.lineWidth=1.2;
    for(let i=0;i<3;i++){ctx.beginPath();
      ctx.moveTo(-dx*10-pxp*(i-1)*4,-14-dy*10-pyp*(i-1)*4);
      ctx.lineTo(-dx*20-pxp*(i-1)*4,-14-dy*20-pyp*(i-1)*4);ctx.stroke();}
  }
  // 长矛残影：命中窗口内逐帧采样矛尖，短时淡出
  if(mv){
    const cfg=TUNE.spear.moves[mv.kind],el=cfg.dur-mv.t;
    if(el>=cfg.windup*.5&&el<=cfg.windup+cfg.active+.06){
      A.trail.push({x:tipX,y:tipY,t:S.elapsed});
      if(A.trail.length>16)A.trail.shift();
    }
    if(el>=cfg.windup&&el<=cfg.windup+cfg.active){
      ctx.globalAlpha=.5;ctx.drawImage(GLOW.white,tipX-8,tipY-8,16,16);ctx.globalAlpha=1;
    }
  }
  while(A.trail.length&&S.elapsed-A.trail[0].t>.16)A.trail.shift();
  if(A.trail.length>1){
    ctx.lineCap='round';
    for(let i=1;i<A.trail.length;i++){
      const q=A.trail[i],k=1-(S.elapsed-q.t)/.16;
      ctx.strokeStyle=`rgba(207,214,228,${.38*k})`;ctx.lineWidth=1+3*k;
      ctx.beginPath();ctx.moveTo(A.trail[i-1].x,A.trail[i-1].y);ctx.lineTo(q.x,q.y);ctx.stroke();
    }
  }
  // 蓄力：矛尖紫光渐强
  if(MELEE.charging){
    const c=MELEE.charge;
    ctx.globalAlpha=.25+.45*c;
    ctx.drawImage(GLOW.violet,tipX-10-8*c,tipY-10-8*c,20+16*c,20+16*c);
    ctx.globalAlpha=1;
  }
  ctx.restore();
  // 蓄力地面指示环
  if(MELEE.charging){
    const c=MELEE.charge;
    ctx.strokeStyle=`rgba(180,140,255,${.25+.5*c})`;ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(px,py,(.5+.9*c)*TW/2,(.5+.9*c)*TH/2,0,0,TAU);ctx.stroke();
  }
  if(!away&&A.fall<=0){
    const lx=px+flip*(sx-4)*1,ly=py+neckY+13;
    // 提灯火光轻微跳动：两组错频正弦叠加，幅度克制，不刺眼
    const flick=.86+.14*Math.sin(S.elapsed*7.3+p.anim*.3)+.05*Math.sin(S.elapsed*13.1);
    const sz=15+flick*1.6;
    ctx.globalAlpha=.5*flick*(A.fall>0?.3:1);ctx.drawImage(GLOW.lantern,lx-sz/2,ly-sz/2,sz,sz);ctx.globalAlpha=1;
  }
}