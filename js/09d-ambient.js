'use strict';
/* ---------------- 环境动态 ----------------
   木屑 / 草片摆动 / 雾晶光点 / 萤火虫。
   与树冠摆动、受击晃动、雾晶脉冲、装饰灯闪烁（已有）互补，不重复实现。
   原则：数量克制、视口裁剪、移动端降档；全部走世界坐标与同一 S.elapsed 时钟。 */
const AMB={
  motes:[],flies:[],grass:[],
  moteT:0,flyT:0,ready:false
};
// 移动端上限约为桌面的一半，且草片更稀疏
const AMB_CAP=isTouch
  ? {mote:14,fly:11,grass:110}
  : {mote:32,fly:22,grass:260};

/* 视口裁剪：世界点 → 屏幕坐标（复刻 render 的相机变换），留出余量。
   相机投影每帧只算一次（ambSyncCam），避免每片草都重复 proj(cam.x,cam.y)。 */
let AMB_CAM={px:0,py:0,z:1,sx:0,sy:0};
function ambSyncCam(){const p=proj(cam.x,cam.y);AMB_CAM={px:p[0],py:p[1],z:cam.z,sx:cam.sx,sy:cam.sy};}
function ambVisible(x,y,pad){
  pad=pad||50;
  const p=proj(x,y),c=AMB_CAM;
  const sx=(p[0]-c.px)*c.z+W/2+c.sx,sy=(p[1]-c.py)*c.z+H/2+c.sy;
  return sx>-pad&&sx<W+pad&&sy>-pad&&sy<H+pad;
}

/* ---- 初始化：由 initRun 调用，重开一局时重建草片 ---- */
function ambientInit(){
  AMB.motes.length=0;AMB.flies.length=0;AMB.grass.length=0;
  AMB.moteT=rand(.2,.8);AMB.flyT=rand(.2,.8);
  if(typeof tiles!=='undefined'&&tiles.length){
    // hash 在本作里实际返回 0..0.5（算术右移符号位导致最高位恒 0），
    // 这里按真实分布取高档位：桌面约前 18%、移动端前 8%，数量克制。
    const need=isTouch?.46:.41;
    for(let y=1;y<GRID-1;y++)for(let x=1;x<GRID-1;x++){
      const t=tiles[y*GRID+x];if(!t||!t.land||t.sand)continue;
      const h=hash(x,y);if(h<need)continue;
      AMB.grass.push({x:x+hash(x,y+3),y:y+hash(x+5,y),ph:hash(x+3,y+7)*TAU,
        s:.75+hash(x+11,y+13)*.55,tone:h>.475?1:0});
      if(AMB.grass.length>=AMB_CAP.grass)break;
    }
  }
  AMB.ready=true;
}

/* ---- 雾晶上升光点 ---- */
function ambSpawnMote(){
  const live=[];
  for(const n of nodes)if(n.alive&&(n.type==='crys'||n.type==='crysP')&&ambVisible(n.x,n.y,100))live.push(n);
  if(!live.length)return;
  const n=live[Math.floor(Math.random()*live.length)];
  const m={x:n.x+rand(-.3,.3),y:n.y+rand(-.3,.3),z:rand(6,18),
    vx:rand(-.12,.12),vy:rand(-.12,.12),vz:rand(4,9),
    ph:rand(TAU),life:rand(1.2,2.2),max:0,purple:n.type==='crysP'};
  m.max=m.life;AMB.motes.push(m);
}
function drawAmbientMotes(){
  for(const m of AMB.motes){
    if(!ambVisible(m.x,m.y,30))continue;
    const[px,py]=proj(m.x,m.y),t=m.life/m.max;
    const g=m.purple?GLOW.violet:GLOW.cyan;
    ctx.globalAlpha=t*.55;
    ctx.drawImage(g,px-7,py-m.z-7,14,14);
    ctx.globalAlpha=t*.9;ctx.fillStyle=m.purple?'#e6d6ff':'#d8faff';
    ctx.beginPath();ctx.arc(px,py-m.z,1.5,0,TAU);ctx.fill();
  }
  ctx.globalAlpha=1;
}

/* ---- 萤火虫（夜晚） ---- */
function ambSpawnFly(){
  const a=rand(TAU),r=rand(1.5,5.5);
  const hx=cam.x+Math.cos(a)*r,hy=cam.y+Math.sin(a)*r;
  const f={hx,hy,hz:rand(8,26),x:hx,y:hy,z:0,ph:rand(TAU),sp:rand(.5,1.1),
    life:rand(6,11),max:0};
  f.max=f.life;AMB.flies.push(f);
}
function drawAmbientFlies(){
  for(const f of AMB.flies){
    if(!ambVisible(f.x,f.y,30))continue;
    const[px,py]=proj(f.x,f.y);
    const blink=Math.max(0,Math.sin(S.elapsed*2.2+f.ph*2));
    const a=blink*blink*Math.min(1,f.life*.8);
    if(a<.02)continue;
    ctx.globalAlpha=a*.6;ctx.drawImage(GLOW.amber,px-9,py-f.z-9,18,18);
    ctx.globalAlpha=a;ctx.fillStyle='#fff2a8';
    ctx.beginPath();ctx.arc(px,py-f.z,1.7,0,TAU);ctx.fill();
  }
  ctx.globalAlpha=1;
}

/* ---- 草片摆动（烘焙地面之上的稀疏动态层） ---- */
function drawAmbientGrass(){
  const c=AMB_CAM,base=Math.sin(S.elapsed*1.6)*.6;
  ctx.lineCap='round';
  for(const g of AMB.grass){
    const p=proj(g.x,g.y);
    const sx=(p[0]-c.px)*c.z+W/2,sy=(p[1]-c.py)*c.z+H/2;
    if(sx<-20||sx>W+20||sy<-20||sy>H+20)continue;
    const sw=Math.sin(S.elapsed*1.5+g.ph)*2.2*g.s+base;
    ctx.strokeStyle=g.tone?'rgba(178,205,110,.55)':'rgba(120,165,72,.5)';
    ctx.lineWidth=1.1*g.s;
    ctx.beginPath();
    ctx.moveTo(p[0]-2*g.s,p[1]);
    ctx.quadraticCurveTo(p[0]+sw*.5,p[1]-5*g.s,p[0]+sw,p[1]-9*g.s);
    ctx.moveTo(p[0]+g.s,p[1]);
    ctx.quadraticCurveTo(p[0]+sw+2*g.s,p[1]-4*g.s,p[0]+sw+3*g.s,p[1]-7*g.s);
    ctx.stroke();
  }
}

/* ---- 更新调度：每帧主循环调用 ---- */
function updateAmbient(dt){
  if(!AMB.ready)return;
  ambSyncCam();
  // 雾晶光点
  AMB.moteT-=dt;
  if(AMB.moteT<=0){AMB.moteT=rand(.35,.9);if(AMB.motes.length<AMB_CAP.mote)ambSpawnMote();}
  for(let i=AMB.motes.length-1;i>=0;i--){
    const m=AMB.motes[i];m.life-=dt;m.ph+=dt*2;
    m.x+=(m.vx+Math.sin(m.ph)*.18)*dt;m.y+=m.vy*dt;m.z+=m.vz*dt;
    if(m.life<=0)AMB.motes.splice(i,1);
  }
  // 萤火虫：白天消退，夜晚生成
  const night=S.nightAmt>.25||S.mode==='menu'||S.mode==='prep';
  AMB.flyT-=dt;
  if(AMB.flyT<=0){AMB.flyT=rand(.4,1);if(night&&AMB.flies.length<AMB_CAP.fly)ambSpawnFly();}
  for(let i=AMB.flies.length-1;i>=0;i--){
    const f=AMB.flies[i];f.life-=dt;f.ph+=dt*f.sp;
    f.x=f.hx+Math.sin(f.ph*.7)*1.2+Math.sin(f.ph*1.9)*.4;
    f.y=f.hy+Math.cos(f.ph*.6)*.9;
    f.z=f.hz+Math.sin(f.ph*1.3)*3;
    if(!night)f.life-=dt*2.5;
    if(f.life<=0)AMB.flies.splice(i,1);
  }
}

/* ---- 绘制调度 ---- */
function drawAmbientGround(){if(AMB.ready){ambSyncCam();drawAmbientGrass();}}
function drawAmbientAir(){
  if(!AMB.ready)return;
  ambSyncCam();
  drawAmbientMotes();drawAmbientFlies();
}
