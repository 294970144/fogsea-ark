'use strict';
/* ---------------- 昼夜与光照 ----------------
   一条连续的天空相位 LIGHT.phase（0=午夜 0.25=日出 0.5=正午 0.75=日落 1=午夜）
   统一驱动：环境色调、方向阴影、日/月/星、暖光点强度。
   光照作用于实际场景（画面色温层 + 方向阴影 + 夜间点光），日月星不是纯装饰。 */
const LIGHT={
  phase:.3,        // 天空相位
  night:0,         // 夜色强度 0..1（由 nightAmt 平滑而来）
  dusk:0,          // 黄昏强度 0..1（日落前后）
  sunElev:1,       // 太阳高度 0..1
  sunArc:0,        // 白天进程 0..1
  shadowDx:.5,shadowDy:.5,shadowLen:1,shadowMul:1,
  tint:[0,0,0],tintA:0,   // 环境色温层（RGB + alpha）
  stars:[]
};
// 时间色标：相位 → [RGB, alpha]，线性插值得到当前环境色温
const LIGHT_KEYS=[
  [0.00,[  6, 12, 30],.64],  // 午夜：深蓝
  [0.22,[ 30, 40, 74],.46],  // 拂晓：靛蓝
  [0.28,[255,150, 92],.16],  // 日出：暖橙
  [0.38,[255,236,206],.05],  // 上午：暖白（几乎中性）
  [0.50,[255,252,238],.00],  // 正午：中性
  [0.64,[255,226,178],.06],  // 午后：微暖
  [0.74,[255,146, 78],.20],  // 日落：橙黄
  [0.82,[ 92, 66,116],.36],  // 暮色：紫蓝
  [1.00,[  6, 12, 30],.64]   // 入夜：深蓝
];
function lightLerpPhase(ph){
  const K=LIGHT_KEYS;
  if(ph<=K[0][0])return{rgb:K[0][1].slice(),a:K[0][2]};
  for(let i=1;i<K.length;i++){
    if(ph<=K[i][0]){
      const a=K[i-1],b=K[i],t=(ph-a[0])/(b[0]-a[0]);
      return{rgb:[0,1,2].map(j=>Math.round(lerp(a[1][j],b[1][j],t))),a:lerp(a[2],b[2],t)};
    }
  }
  return{rgb:K[K.length-1][1].slice(),a:K[K.length-1][2]};
}
function lightInit(){
  // 星星：固定伪随机分布（集中在画面上半），带独立闪烁相位
  LIGHT.stars.length=0;
  const n=isTouch?46:88;
  for(let i=0;i<n;i++){
    LIGHT.stars.push({x:hash(i*3+1,i*7+2),y:hash(i*5+7,i*11+3)*.30,
      r:.6+hash(i*13,i*17)*1.1,ph:hash(i*19+3,i*23+5)*TAU});
  }
  LIGHT.phase=.3;LIGHT.night=0;LIGHT.dusk=0;
}
function lightUpdate(dt){
  const menu=S.mode==='menu'||S.mode==='prep';
  const targetNight=menu?.55:clamp(S.nightAmt,0,1);
  LIGHT.night+= (targetNight-LIGHT.night)*Math.min(1,dt*2.2);
  // 相位：白天按剩余时间从日出推进到日落；夜晚向午夜缓慢推进；菜单定格在上午
  let target;
  if(menu)target=.40;
  else if(S.phase==='day'){
    const prog=clamp(1-S.timeLeft/DAY_LEN,0,1); // 0→1
    target=.25+.50*prog;                        // 日出→日落
  }else{
    target=.75+.25*clamp(LIGHT.night,0,1);      // 日落→午夜
  }
  // 相位平滑追随；昼夜切换处做环绕处理，避免日落→午夜跳变时倒退
  let d=target-LIGHT.phase;
  LIGHT.phase=clamp(LIGHT.phase+d*Math.min(1,dt*1.6),0,1);
  // 太阳高度与白天进程
  const dayPhase=clamp((LIGHT.phase-.25)/.5,0,1);
  LIGHT.sunArc=dayPhase;
  LIGHT.sunElev=Math.sin(dayPhase*Math.PI);
  // 黄昏：日落前后（相位 .68~.84）最强
  LIGHT.dusk=clamp(1-Math.abs(LIGHT.phase-.76)/.10,0,1);
  // 阳光方向：太阳屏幕 x 由左（晨）到右（暮）；影子朝反方向，随高度变长
  const sunX=-.82+1.64*dayPhase;
  LIGHT.shadowDx=-sunX;
  LIGHT.shadowDy=.42;
  LIGHT.shadowLen=1+(1-LIGHT.sunElev)*1.9;
  LIGHT.shadowMul=lerp(.45,1,LIGHT.sunElev)*(1-LIGHT.night*.35);
  // 环境色温
  const c=lightLerpPhase(LIGHT.phase);
  LIGHT.tint=c.rgb;LIGHT.tintA=c.a;
}
/* 天空：海面底之上、世界变换之前绘制（屏幕坐标）。日月位置跟随相位，星仅夜晚可见。 */
function lightDrawSky(){
  const ph=LIGHT.phase;
  // 星星（夜晚/拂晓/暮色可见）
  const starA=clamp(LIGHT.night*1.4+LIGHT.dusk*.35-.15,0,1);
  if(starA>.02){
    ctx.save();
    for(const s of LIGHT.stars){
      const tw=.55+.45*Math.sin(S.elapsed*1.6+s.ph);
      ctx.globalAlpha=starA*tw*.9;
      ctx.fillStyle='#e8f0ff';
      ctx.beginPath();ctx.arc(s.x*W,s.y*H,s.r,0,TAU);ctx.fill();
    }
    ctx.restore();
  }
  // 太阳（白天可见）：随时间从屏幕左上方升到高空再落到右上方，仅在天空带活动
  if(ph>.25&&ph<.78){
    const sx=W*(.14+.72*LIGHT.sunArc);    // 避开右上 HUD
    const sy=H*(.24-.17*LIGHT.sunElev);   // 高空 y≈0.07H，日出/日落 y≈0.24H
    const r=isTouch?13:16;
    // 地平线处也保留可见度（日落太阳最红），仅整体略微收敛避免刺眼
    const a=clamp((.32+.68*LIGHT.sunElev)*(.55+.45*(1-LIGHT.dusk*.5)),0,.9);
    ctx.globalAlpha=a;
    ctx.drawImage(GLOW.amber,sx-r*2.6,sy-r*2.6,r*5.2,r*5.2);
    ctx.fillStyle=LIGHT.dusk>.35?'#ffcf82':'#fff2cc';
    ctx.beginPath();ctx.arc(sx,sy,r,0,TAU);ctx.fill();
    ctx.globalAlpha=1;
  }else{
    // 月亮（夜晚可见）：天空带内从左到右缓慢移动
    const mArc=ph>=.75?(ph-.75)/.25:(ph+.25)/.5; // 0..1
    const mx=W*(.84-.68*mArc),my=H*(.22-.13*Math.sin(mArc*Math.PI));
    const r=isTouch?11:14;
    ctx.globalAlpha=clamp(LIGHT.night*1.2,0,.88);
    ctx.drawImage(GLOW.frost,mx-r*2.4,my-r*2.4,r*4.8,r*4.8);
    ctx.fillStyle='#eaf2ff';ctx.beginPath();ctx.arc(mx,my,r,0,TAU);ctx.fill();
    ctx.fillStyle='rgba(150,170,205,.5)';ctx.beginPath();ctx.arc(mx-r*.3,my-r*.18,r*.22,0,TAU);ctx.fill();
    ctx.globalAlpha=1;
  }
}
/* 环境色温层：覆盖整幅画面（世界之上、点光源之前），让光照真正改变场景色调。 */
function lightAmbientOverlay(){
  const a=LIGHT.tintA;
  if(a<=.002)return;
  ctx.fillStyle=`rgba(${LIGHT.tint[0]},${LIGHT.tint[1]},${LIGHT.tint[2]},${a})`;
  ctx.fillRect(0,0,W,H);
  // 黄昏额外叠一层暖橙 lighter，强化金色时刻
  if(LIGHT.dusk>.05){
    ctx.globalCompositeOperation='lighter';
    ctx.globalAlpha=LIGHT.dusk*.16;
    ctx.drawImage(GLOW.amber,W*.18,H*.12,W*.64,H*.5);
    ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  }
}
