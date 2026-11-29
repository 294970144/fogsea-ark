'use strict';
/* ---------------- 美术素材 ----------------
   参考图拆分的独立透明 PNG；加载完成前各绘制函数回退到原程序化画法。 */
const SPR={};
const SPR_LIST={
  lighthouse:'assets/spr/lighthouse.png',
  pineA:'assets/spr/pine-a.png',pineB:'assets/spr/pine-b.png',treeBroad:'assets/spr/tree-broad.png',
  rockS:'assets/spr/rock-s.png',rockXS:'assets/spr/rock-xs.png',rockL:'assets/spr/rock-l.png',rockM:'assets/spr/rock-m.png',
  lamp:'assets/spr/lamp.png',banner:'assets/spr/banner.png',
  crysBlueA:'assets/spr/crys-blue-a.png',crysBlueB:'assets/spr/crys-blue-b.png',
  crysPurpleA:'assets/spr/crys-purple-a.png',crysPurpleB:'assets/spr/crys-purple-b.png',
  wallStraight:'assets/spr/wall-straight.png',wallEnd:'assets/spr/wall-end.png',wallButtress:'assets/spr/wall-buttress.png'
};
for(const k in SPR_LIST){
  const im=new Image();
  im.onload=()=>{SPR[k]=im;};
  im.src=SPR_LIST[k];
}
const sprOK=k=>!!SPR[k];
// 等距素材统一锚点：底边中心落在 (px,py)；flip 水平镜像
function drawSpr(img,px,py,w,h,flip){
  ctx.save();ctx.translate(px,py);if(flip)ctx.scale(-1,1);
  ctx.drawImage(img,-w/2,-h,w,h);ctx.restore();
}