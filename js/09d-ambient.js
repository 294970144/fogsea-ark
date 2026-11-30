'use strict';
/* ---------------- 环境动态 ----------------
   木屑 / 草片摆动 / 雾晶光点 / 萤火虫 / 树种落叶。
   与树冠摆动、受击晃动、雾晶脉冲、装饰灯闪烁（已有）互补，不重复实现。
   原则：数量克制、视口裁剪、移动端降档；全部走世界坐标与同一 S.elapsed 时钟。 */
const AMB={
  motes:[],flies:[],grass:[],leaves:[],
  moteT:0,flyT:0,leafT:0,ready:false
};
/* 环境动态走独立 xorshift 流：雾点/落叶/萤火虫的随机不得消耗 Math.random，
   否则会推移刷怪、掉落与地形撒点的序列，破坏前 7 夜的可复现基线。
   与 deckSeed / spreadSeed 同一模式，种子固定、顺序可复现。 */
let ambSeed=0x1a2b3c4d;
function ambRand(a=1,b){
  ambSeed^=ambSeed<<13;ambSeed>>>=0;
  ambSeed^=ambSeed>>>17;
  ambSeed^=ambSeed<<5;ambSeed>>>=0;
  const r=ambSeed/4294967296;
  return b===undefined?r*a:a+r*(b-a);
}
// 移动端上限约为桌面的一半，且草片更稀疏
const AMB_CAP=isTouch
  ? {mote:14,fly:11,grass:110,leaf:16}
  : {mote:32,fly:22,grass:260,leaf:30};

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
  AMB.motes.length=0;AMB.flies.length=0;AMB.grass.length=0;AMB.leaves.length=0;
  AMB.moteT=ambRand(.2,.8);AMB.flyT=ambRand(.2,.8);AMB.leafT=ambRand(.2,.8);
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
  const n=live[Math.floor(ambRand()*live.length)];
  const m={x:n.x+ambRand(-.3,.3),y:n.y+ambRand(-.3,.3),z:ambRand(6,18),
    vx:ambRand(-.12,.12),vy:ambRand(-.12,.12),vz:ambRand(4,9),
    ph:ambRand(TAU),life:ambRand(1.2,2.2),max:0,purple:n.type==='crysP'};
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

/* ---- 树种落叶：松树飘细针，阔叶树落宽叶 ----
   树种判定复用 09-render 的 treeKind，颜色也从树冠配色派生，画面与粒子不脱节。 */
const LEAF_COL={
  broad:['#8fae4a','#c2a24a','#d98b3d','#6f9650'],
  pine:['#14524a','#1a6355','#20705c']
};
function ambSpawnLeaf(){
  const live=[];
  for(const n of nodes)if(n.alive&&n.type==='tree'&&ambVisible(n.x,n.y,90))live.push(n);
  if(!live.length)return;
  const n=live[Math.floor(ambRand()*live.length)];
  const kind=treeKind(n)==='broad'?'broad':'pine';
  const cols=LEAF_COL[kind],col=cols[Math.floor(ambRand()*cols.length)];
  const a=ambRand(TAU),r=ambRand(.05,.42)*n.s;
  const l={x:n.x+Math.cos(a)*r,y:n.y+Math.sin(a)*r,z:ambRand(30,52)*n.s,
    vx:ambRand(-.28,.28),vy:ambRand(-.16,.16),vz:ambRand(12,19),ph:ambRand(TAU),sp:ambRand(1.4,2.6),
    kind,col,size:kind==='broad'?ambRand(2.6,4.2):ambRand(3.2,5.2),life:0,max:0};
  l.max=ambRand(2.6,4);l.life=l.max;AMB.leaves.push(l);
}
function drawAmbientLeaves(){
  for(const l of AMB.leaves){
    if(!ambVisible(l.x,l.y,30))continue;
    const[px,py]=proj(l.x,l.y);
    const t=l.life/l.max,fade=Math.min(1,t*4,(1-t)*6,l.z/3);
    if(fade<=.01)continue;
    ctx.save();ctx.translate(px+Math.sin(l.ph)*3.2,py-l.z);ctx.rotate(l.ph*.8);
    ctx.globalAlpha=fade*.85;ctx.fillStyle=l.col;ctx.strokeStyle=l.col;
    if(l.kind==='broad'){
      ctx.beginPath();ctx.moveTo(0,-l.size);
      ctx.quadraticCurveTo(l.size*.85,-l.size*.2,0,l.size);
      ctx.quadraticCurveTo(-l.size*.85,-l.size*.2,0,-l.size);ctx.fill();
      ctx.strokeStyle='rgba(255,255,255,.35)';ctx.lineWidth=.5;
      ctx.beginPath();ctx.moveTo(0,-l.size*.7);ctx.lineTo(0,l.size*.7);ctx.stroke();
    }else{
      ctx.lineWidth=1.4;ctx.beginPath();ctx.moveTo(0,-l.size*.6);ctx.lineTo(0,l.size*.6);ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha=1;
}

/* ---- 萤火虫（夜晚） ---- */
function ambSpawnFly(){
  const a=ambRand(TAU),r=ambRand(1.5,5.5);
  const hx=cam.x+Math.cos(a)*r,hy=cam.y+Math.sin(a)*r;
  const f={hx,hy,hz:ambRand(8,26),x:hx,y:hy,z:0,ph:ambRand(TAU),sp:ambRand(.5,1.1),
    life:ambRand(6,11),max:0};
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
  if(AMB.moteT<=0){AMB.moteT=ambRand(.35,.9);if(AMB.motes.length<AMB_CAP.mote)ambSpawnMote();}
  for(let i=AMB.motes.length-1;i>=0;i--){
    const m=AMB.motes[i];m.life-=dt;m.ph+=dt*2;
    m.x+=(m.vx+Math.sin(m.ph)*.18)*dt;m.y+=m.vy*dt;m.z+=m.vz*dt;
    if(m.life<=0)AMB.motes.splice(i,1);
  }
  // 树种落叶：从可见树冠缓缓飘落，落地即回收
  AMB.leafT-=dt;
  if(AMB.leafT<=0){AMB.leafT=ambRand(.22,.55);if(AMB.leaves.length<AMB_CAP.leaf)ambSpawnLeaf();}
  for(let i=AMB.leaves.length-1;i>=0;i--){
    const l=AMB.leaves[i];l.life-=dt;l.ph+=dt*l.sp;
    l.x+=(l.vx+Math.sin(l.ph)*.22)*dt;l.y+=l.vy*dt;l.z-=l.vz*dt;
    if(l.life<=0||l.z<=0)AMB.leaves.splice(i,1);
  }
  // 萤火虫：白天消退，夜晚生成
  const night=S.nightAmt>.25||S.mode==='menu'||S.mode==='prep';
  AMB.flyT-=dt;
  if(AMB.flyT<=0){AMB.flyT=ambRand(.4,1);if(night&&AMB.flies.length<AMB_CAP.fly)ambSpawnFly();}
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
  drawAmbientMotes();drawAmbientLeaves();drawAmbientFlies();
}
