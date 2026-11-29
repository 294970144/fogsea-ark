'use strict';
/* ---------------- 输入 ---------------- */
const keys={};
let mouseX=W/2,mouseY=H/2,mouseWorld=[CEN,CEN],mouseActive=false;
let stickVec=[0,0];
let holdTimer=null;
const HOLD_MS=180;
/* ---------------- 个人测试作弊码（仅 JS 内部，不在页面呈现） ----------------
   暂停时依次键入 l3131 即切换「雾爆强化」：伤害 ×10（提升至 1000%）、
   范围 ×10（提升 1000%）。再次输入可关闭。反馈只走控制台与音效。 */
function cheatKey(k){
  if(k.length!==1||!/[a-z0-9]/.test(k))return;
  CHEAT.buf=(CHEAT.buf+k).slice(-16);
  if(!CHEAT.buf.endsWith(CHEAT.code))return;
  CHEAT.buf='';
  CHEAT.on=!CHEAT.on;
  console.log('[cheat] 雾爆强化 '+(CHEAT.on?'开启':'关闭')+
    '：伤害×'+CHEAT.dmg+' 范围×'+CHEAT.rad);
  sfx('level');
}
function clearHold(){if(holdTimer){clearTimeout(holdTimer);holdTimer=null;}}
addEventListener('keydown',e=>{
  const k=e.key.toLowerCase();
  if(fieldReveal){e.preventDefault();finishReveal();return;}
  if(weaponPicker){
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    if(k==='escape'){
      e.preventDefault();cancelWeaponPicker();
    }else if(['1','2','3','4'].includes(k)){
      e.preventDefault();chooseWeapon(WEAPON_IDS[+k-1]);
    }else if(['arrowleft','arrowup','arrowright','arrowdown'].includes(k)){
      e.preventDefault();
      const step=(k==='arrowleft'||k==='arrowup')?-1:1;
      const i=WEAPON_IDS.indexOf(weaponPicker.draft);
      selectWeaponDraft(WEAPON_IDS[(i+step+WEAPON_IDS.length)%WEAPON_IDS.length],true);
    }else if(k==='tab')trapWeaponFocus(e);
    return;
  }
  if(confirmAction){
    if(k==='enter'){e.preventDefault();closeConfirm(true);}
    else if(k==='escape'){e.preventDefault();closeConfirm(false);}
    return;
  }
  if(codexOpen){
    if(k==='escape'){e.preventDefault();closeCodex();}
    else if(k==='arrowdown'||k==='arrowup'){e.preventDefault();cxMove(k==='arrowdown'?1:-1);}
    return;
  }
  if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k)&&S.mode!=='menu'&&S.mode!=='prep')e.preventDefault();
  if(e.repeat){keys[k]=true;return;}
  keys[k]=true;
  if(slotUi){
    if(k==='escape'){e.preventDefault();closeSlots();}
    else if(['1','2','3'].includes(k)){const el=$('slotList').children[+k-1];if(el&&el.click)el.click();}
    return;
  }
  if(S.mode==='dawn'){
    if(['1','2','3'].includes(k))pickDawn(+k-1);
    if(k==='escape')skipDawn();
    return;
  }
  if(S.mode==='play'){
    const hi=HAND_KEYS.indexOf(k);
    if(hi>=0&&DECK.hand[hi])selectCard(DECK.hand[hi].uid);
    if(k==='q')castNova();
    if(k==='j')startMeleeCharge();
    if(k===' ')tryDash();
    if(k==='f')tryRepair();
    if(k==='n')skipToNight();
    if(k==='escape'){if(S.aimUid)clearAim();else pauseGame();}
    if(k==='p')pauseGame();
    if(k==='m')setMuted(!save.muted);
    if(k==='k')pauseQuickSave();
  }else if(S.mode==='pause'){
    if(pausePage==='confirm'){
      if(k==='enter'){e.preventDefault();closePauseConfirm(true);}
      else if(k==='escape'){e.preventDefault();closePauseConfirm(false);}
    }else if(pausePage==='slots'){
      if(k==='escape'||k==='p'){e.preventDefault();pauseGo('main');}
      else if(k==='s'){e.preventDefault();pauseQuickSave();}
    }else{
      if(k==='escape'||k==='p')resumeGame();
      else if(k==='s'){pauseSlotOpen=null;renderPauseSlots();pauseGo('slots');}
      else cheatKey(k);
    }
  }
  else if(S.mode==='menu'&&k==='enter'&&e.target===document.body){e.preventDefault();openPrep();}
  else if(S.mode==='prep'){
    if(k==='escape'){e.preventDefault();toTitle();}
    else if(k==='enter'&&e.target===document.body){e.preventDefault();beginRun();}
  }
});
addEventListener('keyup',e=>{
  const k=e.key.toLowerCase();keys[k]=false;
  if(k==='j')releaseMeleeCharge();
});
addEventListener('blur',()=>{for(const k in keys)keys[k]=false;endDrag();endSlotDrag();});
addEventListener('pointermove',e=>{
  if(slotDrag){
    if(e.pointerId!==slotDrag.pid)return;
    mouseX=e.clientX;mouseY=e.clientY;mouseActive=true;
    if(!slotDrag.moved&&Math.hypot(mouseX-slotDrag.start[0],mouseY-slotDrag.start[1])>7){
      slotDrag.moved=true;showSlotDrag(slotDrag.i);
    }
    if(slotDrag.moved){moveDragCard(mouseX,mouseY);markSlotHover(mouseX,mouseY);}
    return;
  }
  if(S.dragUid&&e.pointerId!==S.dragPointerId)return;
  mouseX=e.clientX;mouseY=e.clientY;mouseActive=true;
  if(S.dragUid){
    if(!S.dragMoved&&Math.hypot(mouseX-S.dragStart[0],mouseY-S.dragStart[1])>7){
      S.dragMoved=true;showDragCard(S.dragUid);
    }
    if(S.dragMoved){moveDragCard(mouseX,mouseY);markRecycleHover(mouseX,mouseY);markSlotHover(mouseX,mouseY);}
  }
},{passive:true});
cv.addEventListener('pointerdown',e=>{
  auInit();if(AU.ctx&&AU.ctx.state==='suspended')AU.ctx.resume();
  if(fieldReveal){finishReveal();return;}
  mouseX=e.clientX;mouseY=e.clientY;mouseActive=true;updateMouseWorld();
  if(S.mode!=='play'||codexOpen)return;
  if(S.dragUid&&e.pointerId!==S.dragPointerId)return;
  if(e.button===2){clearAim();return;}
  if(S.aimUid){const uid=S.aimUid;tryPlayAt(uid,mouseWorld[0],mouseWorld[1]);}
  else if(e.button===0){
    const tb=towerAt(mouseWorld[0],mouseWorld[1]);
    if(tb){openTowerPanel(tb);return;}
    if(towerSel)closeTowerPanel();
  }
});
cv.addEventListener('contextmenu',e=>e.preventDefault());
cv.addEventListener('wheel',e=>{e.preventDefault();cam.tz=clamp(cam.tz-Math.sign(e.deltaY)*.12,.9,1.9);},{passive:false});
addEventListener('pointerup',e=>{
  if(slotDrag){
    if(e.pointerId!==slotDrag.pid)return;
    const i=slotDrag.i,moved=slotDrag.moved;
    const hit=document.elementFromPoint(e.clientX,e.clientY);
    const slotEl=hit&&hit.closest?hit.closest('.wslot'):null;
    const overSlots=!!(hit&&hit.closest&&hit.closest('#weaponSlots'));
    const targetSlot=slotEl&&slotEl.dataset&&slotEl.dataset.slot!==undefined?+slotEl.dataset.slot:undefined;
    // 松手前留住拖影矩形，补间从鼠标当前位置出发而不是从源槽位置闪现
    const dragRect=moved?$('dragCard').getBoundingClientRect():null;
    endSlotDrag();
    if(moved&&S.mode==='play'){
      if(overSlots&&Number.isInteger(targetSlot))moveSlotCard(i,targetSlot,dragRect);
      else if(!overSlots)unfillSlot(i,dragRect);
    }
    return;
  }
  if(!S.dragUid||e.pointerId!==S.dragPointerId)return;
  const uid=S.dragUid,moved=S.dragMoved;
  const hit=document.elementFromPoint(e.clientX,e.clientY);
  const slotEl=hit&&hit.closest?hit.closest('.wslot'):null;
  const overSlots=!!(hit&&hit.closest&&hit.closest('#weaponSlots'));
  const targetSlot=slotEl&&slotEl.dataset&&slotEl.dataset.slot!==undefined?+slotEl.dataset.slot:undefined;
  const overCanvas=hit===cv||(hit&&hit.closest&&!!hit.closest('#weaponHud'));
  const cardEl=hit&&hit.closest?hit.closest('.hcard'):null;
  const overUid=cardEl&&cardEl.dataset&&cardEl.dataset.uid!==undefined?+cardEl.dataset.uid:0;
  const overRecycle=!!(hit&&hit.closest&&hit.closest('#recycleZone'));
  mouseX=e.clientX;mouseY=e.clientY;mouseActive=true;
  const dragRect=moved?$('dragCard').getBoundingClientRect():null;
  endDrag();
  if(S.mode!=='play')return;
  if(moved){
    if(overRecycle){recycleHandCard(uid);return;}
    if(overUid&&overUid!==uid){tryFuse(uid,overUid);return;}
    if(overSlots)engraveCard(uid,targetSlot,dragRect);
    else if(overCanvas){updateMouseWorld();tryPlayAt(uid,mouseWorld[0],mouseWorld[1]);}
    else selectCard(uid);
  }else{
    if(S.aimUid===uid)clearAim();else selectCard(uid);
  }
});
addEventListener('pointercancel',e=>{
  if(slotDrag&&e.pointerId===slotDrag.pid){endSlotDrag();return;}
  if(S.dragUid&&e.pointerId===S.dragPointerId)endDrag();
});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&S.mode==='play'&&!codexOpen)pauseGame();});
function updateMouseWorld(){
  const cp=proj(cam.x,cam.y);
  mouseWorld=unproj((mouseX-W/2-cam.sx)/cam.z+cp[0],(mouseY-H/2-cam.sy)/cam.z+cp[1]);
}
if(isTouch){
  const stick=$('stick'),knob=$('knob');let sid=null,so=[0,0];
  stick.addEventListener('pointerdown',e=>{sid=e.pointerId;const r=stick.getBoundingClientRect();
    so=[r.left+r.width/2,r.top+r.height/2];try{stick.setPointerCapture(sid);}catch(err){}e.preventDefault();});
  stick.addEventListener('pointermove',e=>{
    if(e.pointerId!==sid)return;
    let dx=e.clientX-so[0],dy=e.clientY-so[1];const m=Math.hypot(dx,dy),max=42;
    if(m>max){dx*=max/m;dy*=max/m;}
    knob.style.transform=`translate(calc(-50% + ${dx}px),calc(-50% + ${dy}px))`;
    stickVec=[dx/max,dy/max];
  });
  const end=e=>{if(e.pointerId!==sid)return;sid=null;stickVec=[0,0];knob.style.transform='translate(-50%,-50%)';};
  stick.addEventListener('pointerup',end);stick.addEventListener('pointercancel',end);
  $('btnDash').addEventListener('pointerdown',e=>{e.preventDefault();auInit();tryDash();});
  $('btnNova').addEventListener('pointerdown',e=>{e.preventDefault();auInit();castNova();});
  // 触屏蓄力穿刺：按住蓄力，松手释放
  const ba=$('btnAtk');
  if(ba){
    ba.addEventListener('pointerdown',e=>{e.preventDefault();auInit();startMeleeCharge();});
    ba.addEventListener('pointerup',e=>{e.preventDefault();releaseMeleeCharge();});
    ba.addEventListener('pointercancel',()=>cancelMelee());
  }
}

