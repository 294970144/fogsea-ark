'use strict';
/* ---------------- 守夜人骨骼木偶 ----------------
   按参考模型造型/配色重绘的可关节化角色：兜帽、披风、袍身、双腿、双臂、雾纹剑、提灯。
   只读 P 的既有字段做视觉状态机，不改战斗与移动逻辑。
   状态：待机呼吸 / 行走 / 奔跑 / 突刺连段(第三段横扫) / 冲锋穿刺 / 闪避滚翻 /
   受击 / 采集 / 倒地死亡与起身。剑锚在持剑手，法伤武器改为同色元素水晶球，披风按速度与动作飘摆。 */
const PA={
  t:0,prevSwing:0,prevDash:0,prevHurt:0,prevGather:0,prevDown:false,
  atkT:0,atkDur:.3,atkKind:0,combo:0,lastAtk:-9,rollT:0,rollDur:.3,rollDir:1,
  hurtA:0,gatherA:0,fall:0,getT:0,
  vx:0,vy:0,lx:0,ly:0,trail:[],
  pose:{crouch:0,lean:0,lunge:0,legAmp:0,armExt:0,cape:0,slide:0,rel:0,tilt:-.44}
};
const PCOL={
  cloak:'#33509e',cloakHi:'#4a6bc0',cloakD:'#22366c',cloakDD:'#18264c',
  trim:'#d9b36a',face:'#10182b',eye:'#ffd9a0',
  boot:'#3a3f4a',bootD:'#23272e',gaunt:'#2a3040',
  grip:'#3a2a24',steel:'#cfe9f6',steelHi:'#f2fdff',edge:'#8fe3d0',rune:'#7fdcff',
  lamp:'#7a5c34',lampGlass:'#ffe0a8'
};
// 法伤武器手持水晶球：颜色取自武器元素的唯一配色表，光晕复用同名 GLOW 资源
const ORB_GLOW={flame:'fire',frost:'frost',arcane:'arcane'};
function weaponOrbStyle(id){
  const w=weaponDef(id),glowKey=ORB_GLOW[w.id]||'arcane';
  return {color:w.color||'#b48cff',glowKey,glow:GLOW[glowKey]||null};
}
function paLerp(a,b,k){return a+(b-a)*k;}
// 剑身长度（像素）：基础 21 × (1 + 0.45) = 30.45
const SWORD_LEN=21*1.45;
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
  let g=(S.stats&&S.stats.gathered||0)-A.prevGather;A.prevGather=(S.stats&&S.stats.gathered||0);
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
    armExt:0,cape:0,slide:0,rel:0,tilt:(mv||MELEE.charging)?0:-.44};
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
    T.rel=Math.sin(S.elapsed*30)*.02*c;   // 满蓄时剑尖轻微颤动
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
  // 图鉴预览等调用方可能只给最小 player 桩（无 weapon 字段）。
  // 入口处归一一次武器 id，下面所有 attack/hand 分支共用，避免各处散落 || 兜底。
  if(p.weapon===undefined)p.weapon=P.weapon;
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
  // 雾纹剑（锚在持剑手）
  const aAng=Math.atan2(fy,fx)+Pz.rel+Pz.tilt;
  const dx=Math.cos(aAng),dy=Math.sin(aAng);
  const handX=sx+3+dx*(5+Pz.armExt*7),handY=neckY+4+dy*(5+Pz.armExt*7)+cr*2;
  // 判定用剑尖仍来自逻辑层时间轴（meleeTipWorld），出手期间画面与判定同源；
  // 实体剑身保持固定长度，超出的距离由剑气残影表现。flip 空间里局部 x = 屏幕偏移×flip。
  // 剑身长度：基础 21px 增长 0.45 倍 → 30.45px（SWORD_LEN 为唯一长度来源）
  const meleeWeapon=weaponDef(p.weapon).attack==='melee';
  const mv=MELEE.move;
  let tipX,tipY;
  if(mv){
    const[txw,tyw]=meleeTipWorld(mv);
    const off=proj(txw-p.x,tyw-p.y);
    tipX=off[0]*flip;tipY=off[1]+neckY+4+cr*2;
  }else{
    tipX=handX+dx*SWORD_LEN;tipY=handY+dy*SWORD_LEN;
  }
  const drawSword=()=>{
    const ux=dx,uy=dy,pxp=-uy,pyp=ux;
    const bladeLen=SWORD_LEN;
    const tx=handX+ux*bladeLen,ty=handY+uy*bladeLen;
    const gx=handX+ux*3.4,gy=handY+uy*3.4;
    const bx=handX-ux*7.5,by=handY-uy*7.5;
    // 剑柄、缠纹与配重球
    ctx.strokeStyle=PCOL.grip;ctx.lineWidth=3.2;ctx.lineCap='round';
    ctx.beginPath();ctx.moveTo(gx,gy);ctx.lineTo(bx,by);ctx.stroke();
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=.8;
    for(let i=1;i<=3;i++){
      const k=i*.16,wx=handX-ux*(3.4+k*7),wy=handY-uy*(3.4+k*7);
      ctx.beginPath();ctx.moveTo(wx-pxp*1.7,wy-pyp*1.7);ctx.lineTo(wx+pxp*1.7,wy+pyp*1.7);ctx.stroke();
    }
    ctx.fillStyle=PCOL.trim;ctx.beginPath();ctx.arc(bx,by,2.2,0,TAU);ctx.fill();
    ctx.fillStyle=PCOL.rune;ctx.beginPath();ctx.arc(bx,by,.9,0,TAU);ctx.fill();
    // 护手：金色，两端顺剑身方向微微前掠（像素尺寸下先铺一道暗金底再叠亮金，保证不糊）
    const gw=5.2;
    ctx.lineCap='round';ctx.lineJoin='round';
    ctx.strokeStyle='#8a6a32';ctx.lineWidth=4;
    ctx.beginPath();
    ctx.moveTo(gx-pxp*gw-ux*1.4,gy-pyp*gw-uy*1.4);
    ctx.lineTo(gx-pxp*1.4,gy-pyp*1.4);
    ctx.lineTo(gx+pxp*1.4,gy+pyp*1.4);
    ctx.lineTo(gx+pxp*gw-ux*1.4,gy+pyp*gw-uy*1.4);
    ctx.stroke();
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=2.4;
    ctx.beginPath();
    ctx.moveTo(gx-pxp*gw-ux*1.4,gy-pyp*gw-uy*1.4);
    ctx.lineTo(gx-pxp*1.4,gy-pyp*1.4);
    ctx.lineTo(gx+pxp*1.4,gy+pyp*1.4);
    ctx.lineTo(gx+pxp*gw-ux*1.4,gy+pyp*gw-uy*1.4);
    ctx.stroke();
    // 护手两侧翘角高光
    ctx.fillStyle='#ffe9b0';
    ctx.beginPath();ctx.arc(gx-pxp*gw-ux*1.4,gy-pyp*gw-uy*1.4,1.1,0,TAU);ctx.fill();
    ctx.beginPath();ctx.arc(gx+pxp*gw-ux*1.4,gy+pyp*gw-uy*1.4,1.1,0,TAU);ctx.fill();
    // 剑身：菱形截面 + 蓝色雾纹
    const bw=2.9;
    const g=ctx.createLinearGradient(gx-pxp*bw,gy-pyp*bw,gx+pxp*bw,gy+pyp*bw);
    g.addColorStop(0,'#6f9bad');g.addColorStop(.34,PCOL.steelHi);
    g.addColorStop(.62,PCOL.steel);g.addColorStop(1,'#88d6e8');
    ctx.fillStyle=g;ctx.beginPath();
    ctx.moveTo(gx-pxp*bw,gy-pyp*bw);
    ctx.lineTo(tx-pxp*.7,ty-pyp*.7);
    ctx.lineTo(tx+ux*2.2,ty+uy*2.2);
    ctx.lineTo(tx+pxp*.7,ty+pyp*.7);
    ctx.lineTo(gx+pxp*bw,gy+pyp*bw);
    ctx.closePath();ctx.fill();
    ctx.strokeStyle=PCOL.steelHi;ctx.lineWidth=.7;
    ctx.beginPath();ctx.moveTo(gx-pxp*2.2,gy-pyp*2.2);ctx.lineTo(tx-pxp*.6,ty-pyp*.6);ctx.stroke();
    ctx.strokeStyle=PCOL.rune;ctx.lineWidth=.9;ctx.globalAlpha=.75;
    ctx.beginPath();ctx.moveTo(gx+ux*5,gy+uy*5);ctx.lineTo(tx-ux*3.5,ty-uy*3.5);ctx.stroke();
    ctx.globalAlpha=1;
    if(GLOW.white){ctx.globalAlpha=.34;ctx.drawImage(GLOW.white,tx-8,ty-8,16,16);ctx.globalAlpha=1;}
  };
  // 法伤武器：掌心托环 + 对应元素水晶球，剑不再出现在法杖职业手里
  const drawOrb=()=>{
    const st=weaponOrbStyle(p.weapon);
    const bob=Math.sin(t*2.8+phase*.35)*1.2;
    const ox=handX+dx*4.5,oy=handY+dy*4.5-5+bob-Pz.armExt*1.5;
    const r=5.2+Math.sin(t*2.2)*.25;
    ctx.strokeStyle=PCOL.trim;ctx.lineWidth=1.2;ctx.lineCap='round';
    ctx.beginPath();ctx.ellipse(handX+dx*2,handY+dy*2,4.6,2.4,aAng,0,TAU);ctx.stroke();
    ctx.strokeStyle=PCOL.grip;ctx.lineWidth=.8;
    ctx.beginPath();ctx.ellipse(handX+dx*2,handY+dy*2+1,3.2,1.5,aAng,0,TAU);ctx.stroke();
    // 叠加式元素辉光：外圈柔光 + 内圈亮芯，随呼吸轻微脉动
    if(st.glow){
      ctx.save();ctx.globalCompositeOperation='lighter';
      const pulse=.55+.12*Math.sin(t*3);
      ctx.globalAlpha=pulse*.55;ctx.drawImage(st.glow,ox-r*3.2,oy-r*3.2,r*6.4,r*6.4);
      ctx.globalAlpha=pulse*.38;ctx.drawImage(st.glow,ox-r*1.8,oy-r*1.8,r*3.6,r*3.6);
      ctx.restore();
    }
    const g=ctx.createRadialGradient(ox-r*.35,oy-r*.45,.3,ox,oy,r*1.2);
    g.addColorStop(0,'#ffffff');g.addColorStop(.26,st.color);g.addColorStop(1,'#1b2340');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(ox,oy,r,0,TAU);ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.5)';ctx.lineWidth=.6;
    ctx.beginPath();ctx.moveTo(ox-r*.62,oy-r*.16);ctx.lineTo(ox+r*.18,oy-r*.76);ctx.lineTo(ox+r*.76,oy+r*.08);ctx.stroke();
    ctx.strokeStyle=st.color;ctx.globalAlpha=.55;ctx.lineWidth=.7;
    ctx.beginPath();ctx.moveTo(ox-r*.7,oy+r*.24);ctx.lineTo(ox-r*.1,oy+r*.74);ctx.lineTo(ox+r*.68,oy+r*.28);ctx.stroke();
    ctx.globalAlpha=1;
    ctx.fillStyle='rgba(255,255,255,.85)';ctx.beginPath();ctx.ellipse(ox-r*.34,oy-r*.4,1.3,.75,-.6,0,TAU);ctx.fill();
    // 元素碎光：三颗小光点绕球缓慢旋转，强化“在发光”的读感
    for(let i=0;i<3;i++){
      const a=t*1.4+i*TAU/3,sr=r*(1.45+.22*Math.sin(t*2+i));
      const sx=ox+Math.cos(a)*sr,sy=oy+Math.sin(a)*sr*.55;
      ctx.globalAlpha=.32+.26*Math.sin(t*2.4+i*2);
      ctx.fillStyle=st.color;ctx.beginPath();ctx.arc(sx,sy,1.1+i*.2,0,TAU);ctx.fill();
    }
    ctx.globalAlpha=1;
  };
  const drawWeapon=meleeWeapon?drawSword:drawOrb;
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
  const drawSwordArm=()=>{
    const ex=(sx+2+handX)/2-dy*2.4,ey=(neckY+2+handY)/2+dx*2.4;
    paLimb(sx+2,neckY+2,ex,ey,handX,handY,2.8,PCOL.cloak);
    ctx.fillStyle=PCOL.gaunt;ctx.beginPath();ctx.arc(handX,handY,2,0,TAU);ctx.fill();
  };
  if(away){
    drawWeapon();drawLeg(-1,PCOL.cloakDD,PCOL.bootD);drawLeg(1,PCOL.cloakD,PCOL.boot);
    drawTorso();drawCape();drawHead();
  }else{
    drawCape();drawLeg(-1,PCOL.cloakDD,PCOL.bootD);
    drawTorso();drawLeg(1,PCOL.cloakD,PCOL.boot);
    drawHead();drawLampArm();drawSwordArm();drawWeapon();
  }
  if(meleeWeapon&&A.atkKind===2&&A.atkT>0){
    const pxp=-dy,pyp=dx;
    ctx.strokeStyle='rgba(127,220,255,.5)';ctx.lineWidth=1.2;
    for(let i=0;i<3;i++){ctx.beginPath();
      ctx.moveTo(-dx*10-pxp*(i-1)*4,-14-dy*10-pyp*(i-1)*4);
      ctx.lineTo(-dx*20-pxp*(i-1)*4,-14-dy*20-pyp*(i-1)*4);ctx.stroke();}
  }
  // 剑气残影：命中窗口内逐帧采样判定剑尖，短时淡出
  // 注意：实体剑身固定长 21px，判定距离（meleeTipWorld）在突刺/冲锋时更远，
  // 两者的差值不画成线（否则会像“武器被拉长”），只留残影与前端剑芒。
  if(meleeWeapon&&mv){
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
      ctx.strokeStyle=`rgba(143,227,208,${.42*k})`;ctx.lineWidth=1+3*k;
      ctx.beginPath();ctx.moveTo(A.trail[i-1].x,A.trail[i-1].y);ctx.lineTo(q.x,q.y);ctx.stroke();
    }
  }
  // 蓄力：剑尖青蓝雾光渐强（与剑纹同色系）
  if(meleeWeapon&&MELEE.charging){
    const c=MELEE.charge;
    ctx.globalAlpha=.25+.45*c;
    ctx.drawImage(GLOW.violet,tipX-10-8*c,tipY-10-8*c,20+16*c,20+16*c);
    ctx.globalAlpha=1;
  }
  ctx.restore();
  // 蓄力地面指示环（青蓝雾光）
  if(meleeWeapon&&MELEE.charging){
    const c=MELEE.charge;
    ctx.strokeStyle=`rgba(180,140,255,${.25+.5*c})`;ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(px,py,(.5+.9*c)*TW/2,(.5+.9*c)*TH/2,0,0,TAU);ctx.stroke();
  }
}