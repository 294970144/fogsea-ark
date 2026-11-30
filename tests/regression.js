'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// 与 index.html 的 <script src> 顺序保持一致（09b-fx 用沙箱 FXStub 替代、vendor/three 不进沙箱）。
// R41_manifest_sync 会断言这份 ORDER 与 index.html / testbed.html 派生出的清单一致。
const ORDER = ['00-core', '01-audio', '01b-sprites', '02-world', '03-data', '04-state', '05-input',
  '06-hand', '07-combat', '07b-spells', '08-progress', '09-render', '09c-player', '09d-ambient', '09e-light',
  '10-ui', '11-main'];
const SRC = ORDER.map(n => fs.readFileSync(path.join(ROOT, 'js', n + '.js'), 'utf8')).join('\n;\n');
const noop = () => {};
const makeGradient = () => ({ addColorStop: noop });

function makeCtx() {
  const store = {};
  return new Proxy(store, {
    get(t, p) {
      if (p === 'createRadialGradient' || p === 'createLinearGradient' || p === 'createPattern') return makeGradient;
      if (p === 'measureText') return () => ({ width: 0 });
      if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (p === 'canvas') return { width: 128, height: 128 };
      if (p in t) return t[p];
      return noop;
    },
    set(t, p, v) { t[p] = v; return true; }
  });
}

function makeEl(tag = 'div') {
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    _listeners: listeners,
    classList: (() => {
      const cs = new Set();
      return {
        add(c) { cs.add(c); }, remove(c) { cs.delete(c); },
        toggle(c, on) { if (on === undefined) { cs.has(c) ? cs.delete(c) : cs.add(c); } else if (on) cs.add(c); else cs.delete(c); },
        contains(c) { return cs.has(c); }
      };
    })(),
    style: new Proxy({}, {
      get(t, p) {
        if (p === 'setProperty' || p === 'removeProperty') return noop;
        return t[p] === undefined ? '' : t[p];
      },
      set(t, p, v) { t[p] = v; return true; }
    }),
    dataset: {}, textContent: '', value: '',
    children: [], width: 128, height: 128,
    offsetWidth: 104, offsetHeight: 150, clientWidth: 600, clientHeight: 150, scrollHeight: 300,
    addEventListener(type, cb) { (listeners[type] || (listeners[type] = [])).push(cb); },
    removeEventListener: noop,
    appendChild(c) { el.children.push(c); if (c && typeof c === 'object') c.parentNode = el; return c; },
    insertBefore(c) { return el.appendChild(c); },
    removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); return c; },
    remove() { if (el.parentNode) el.parentNode.removeChild(el); },
    querySelector() { return makeEl('div'); },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 128, bottom: 128, width: 128, height: 128 }; },
    getContext() { return makeCtx(); },
    focus: noop, blur: noop, setAttribute: noop, setPointerCapture: noop, releasePointerCapture: noop,
    scrollIntoView: noop, contains: () => false
  };
  Object.defineProperty(el, 'firstElementChild', { get() { return el.children[0] || (el.children[0] = makeEl('div')); } });
  Object.defineProperty(el, 'parentNode', {
    get() { return el._parent || (el._parent = makeEl('div')); },
    set(v) { el._parent = v; }
  });
  Object.defineProperty(el, 'innerHTML', {
    get() { return el._html || ''; },
    set(v) { el._html = String(v); el.children.length = 0; }
  });
  return el;
}

function makeEnv(opts = {}) {
  const ids = new Map(), docL = {}, winL = {};
  const store = new Map(opts.storage || []);
  const timers = { next: 1, timeouts: new Set(), intervals: new Set(), cleared: new Set() };
  let rafCb = null;
  const cv = makeEl('canvas'), body = makeEl('body');
  const document = {
    body, hidden: false, activeElement: null,
    getElementById(id) { if (!ids.has(id)) ids.set(id, makeEl('div')); return ids.get(id); },
    querySelector() { return makeEl('div'); },
    querySelectorAll() { return []; },
    createElement(tag) { return makeEl(tag); },
    elementFromPoint() { return cv; },
    addEventListener(t, cb) { (docL[t] || (docL[t] = [])).push(cb); },
    removeEventListener: noop
  };
  ids.set('cv', cv);
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
  let seed = 987654321;
  const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const FXStub = { on: false, calls: [], clear: noop, frame: noop, cast: noop, spell: noop,
    detonate: noop, reaction: noop, storm: noop, becomeMage: noop, sword: noop, swordHit: noop,
    waveShot: noop, slash: noop, activeCount: () => 0 };
  const sandbox = {
    console, document, localStorage, FX: FXStub,
    // 浏览器全局 Element：动画特性检测用；沙箱不提供 animate，动画自然跳过
    Element: function Element(){},
    // 精灵图加载桩：沙箱不真正加载图片，渲染自动走程序化回退
    Image: function Image(){ this.width = 16; this.height = 16; this.onload = null; },
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    performance: { now: () => 0 },
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    getComputedStyle: () => ({ maxHeight: '750px' }),
    addEventListener(t, cb) { (winL[t] || (winL[t] = [])).push(cb); },
    removeEventListener: noop,
    setTimeout(fn) { const id = timers.next++; timers.timeouts.add(id); return id; },
    clearTimeout(id) { timers.cleared.add(id); timers.timeouts.delete(id); },
    setInterval(fn) { const id = timers.next++; timers.intervals.add(id); return id; },
    clearInterval(id) { timers.cleared.add(id); timers.intervals.delete(id); },
    requestAnimationFrame(cb) { rafCb = cb; return 1; }
  };
  sandbox.Math = Object.create(Math);
  sandbox.Math.random = rng;
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(SRC, ctx, { filename: 'bundle.js' });
  // 延迟命中在测试里默认同步结算（保留完整 resolve 路径），时序由 R26 单独验证。
  vm.runInContext('var __realSpellFxTime=spellFxTime;spellFxTime=()=>0;', ctx);
  return { ctx, ids, docL, winL, store, timers, cv, run: code => vm.runInContext(code, ctx) };
}

const j = env => code => JSON.parse(env.run(code));
function seedFoe(env, dx = 1, dy = 0, hp = 10000) {
  env.run(`foes.length=0;foes.push({type:'crawler',x:P.x+${dx},y:P.y+${dy},hp:${hp},max:${hp},spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
    atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
    fireCd:99,spawnCd:99,stompCd:99,px:P.x+${dx},py:P.y+${dy},stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});rebuildFoeGrid();`);
}

function captureBaseline(env) {
  return j(env)(`(()=>{
    const out={nightTotal:{},bossNight:{},hp:{},weights:{}};
    for(let d=1;d<=7;d++){
      S.day=d;S.phase='night';S.toSpawn=0;S.nightKilled=0;warns.length=0;foes.length=0;
      startNight();out.nightTotal[d]=[S.nightTotal,S.toSpawn];out.bossNight[d]=warns.some(w=>w.boss);warns.length=0;
    }
    for(let d=1;d<=7;d++){
      S.day=d;out.hp[d]={};
      for(const t of ['crawler','spitter','brute','boss']){
        foes.length=0;spawnFoe(t,20,20,false);out.hp[d][t]=foes[0].max;
        foes.length=0;spawnFoe(t,20,20,true);out.hp[d][t+'Elite']=foes[0].max;foes.length=0;
      }
      let c=0,s=0,b=0;
      for(let k=0;k<200;k++){const t=pickFoeType();if(t==='crawler')c++;else if(t==='spitter')s++;else b++;}
      out.weights[d]=[c,s,b];
    }
    return JSON.stringify(out);
  })()`);
}

function captureSaves() {
  const base = { embers: 41, bless: { blade: 2, iron: 1, stock: 0 }, best: { nights: 5, kills: 33, wins: 1 },
    seen: { foe: { crawler: 7 }, build: { tower: 2 }, card: { blade: 1 }, play: { rain: 3 } },
    diff: 'wild', muted: true };
  const env = makeEnv({ storage: [['arkmist_v3', JSON.stringify(base)]] });
  return j(env)(`JSON.stringify({embers:save.embers,diff:save.diff,muted:save.muted,bless:save.bless,best:save.best,seen:save.seen})`);
}

const SAVE_G = { "embers": 41, "diff": "wild", "muted": true, "bless": { "blade": 2, "iron": 1, "stock": 0 }, "best": { "nights": 5, "kills": 33, "wins": 1 }, "seen": { "foe": { "crawler": 7 }, "build": { "tower": 2 }, "card": { "blade": 1 }, "play": { "rain": 3 }, "sigil": {} } };
const GOLDEN = {
  r0: {"nightTotal":{"1":[10,10],"2":[14,14],"3":[19,19],"4":[23,23],"5":[27,27],"6":[31,31],"7":[26,25]},"bossNight":{"1":false,"2":false,"3":false,"4":false,"5":false,"6":false,"7":true},"hp":{"1":{"crawler":26,"crawlerElite":41.6,"spitter":22,"spitterElite":35.2,"brute":95,"bruteElite":152,"boss":900,"bossElite":1440},"2":{"crawler":29.379999999999995,"crawlerElite":47.007999999999996,"spitter":24.86,"spitterElite":39.775999999999996,"brute":107.35,"bruteElite":171.76,"boss":1016.9999999999999,"bossElite":1627.1999999999998},"3":{"crawler":32.76,"crawlerElite":52.416,"spitter":27.72,"spitterElite":44.352000000000004,"brute":119.7,"bruteElite":191.52,"boss":1134,"bossElite":1814.4},"4":{"crawler":36.14,"crawlerElite":57.824000000000005,"spitter":30.580000000000002,"spitterElite":48.928000000000004,"brute":132.05,"bruteElite":211.28000000000003,"boss":1251,"bossElite":2001.6000000000001},"5":{"crawler":39.52,"crawlerElite":63.23200000000001,"spitter":33.44,"spitterElite":53.504000000000005,"brute":144.4,"bruteElite":231.04000000000005,"boss":1368,"bossElite":2188.8},"6":{"crawler":42.9,"crawlerElite":68.64,"spitter":36.3,"spitterElite":58.080000000000005,"brute":156.75,"bruteElite":250.8,"boss":1485,"bossElite":2376},"7":{"crawler":46.28,"crawlerElite":74.048,"spitter":39.160000000000004,"spitterElite":62.656000000000006,"brute":169.1,"bruteElite":270.56,"boss":1602,"bossElite":2563.2000000000003}},"weights":{"1":[200,0,0],"2":[142,58,0],"3":[123,47,30],"4":[97,66,37],"5":[86,65,49],"6":[77,82,41],"7":[76,72,52]}},
  saves: {"embers":41,"diff":"wild","muted":true,"bless":{"blade":2,"iron":1,"stock":0},"best":{"nights":5,"kills":33,"wins":1},"seen":{"foe":{"crawler":7},"build":{"tower":2},"card":{"blade":1},"play":{"rain":3},"sigil":{}}}
};

const cases = [];
function testCase(name, fn) { cases.push([name, fn]); }

testCase('R0_seven_nights_and_save_baseline', () => {
  const normalize = value => JSON.parse(JSON.stringify(value, (_, n) => typeof n === 'number' ? Math.round(n * 1e9) / 1e9 : n));
  assert.deepEqual(normalize(captureBaseline(makeEnv())), normalize(GOLDEN.r0));
  assert.deepEqual(captureSaves(), GOLDEN.saves);
});

testCase('R36_field_expansion', () => {
  const FIELD_DELTA = 2;
  const snap = env => env.run(`JSON.stringify({day:S.day,level:S.fieldLevel,r:radiusForLevel(S.fieldLevel),
    grid:GRID,off:OFF,nn:NN,tiles:tiles.length,cost:tileCost.length,solids:solidGrid.length,
    edges:edgeSpawns.length,nodes:nodes.length,mode:S.mode,dawnStep:S.dawnStep,reveal:!!fieldReveal})`);
  const land = env => env.run(`JSON.stringify((()=>{const a=[];
    for(let iy=0;iy<GRID;iy++)for(let ix=0;ix<GRID;ix++){const t=tiles[iy*GRID+ix];
      if(t.land)a.push([ix-OFF,iy-OFF,t.sand?1:0]);}
    return a.sort((p,q)=>p[0]-q[0]||p[1]-q[1]);})())`);
  const env = makeEnv();
  env.run(`initRun();S.endless=true;S.day=13;S.mode='play';enterNextDay();`);
  const d14 = JSON.parse(snap(env));
  assert.equal(d14.day, 14); assert.equal(d14.level, 0); assert.equal(d14.grid, 40); assert.equal(d14.off, 0);
  assert.equal(d14.reveal, false);
  const beforeLand = JSON.parse(land(env));
  const beforeNodes = env.run('JSON.stringify(nodes)');

  env.run(`S.day=14;enterNextDay();`);
  const d15 = JSON.parse(snap(env));
  assert.equal(d15.day, 15); assert.equal(d15.level, 1);
  assert.ok(Math.abs(d15.r - (d14.r + FIELD_DELTA)) < 1e-9, '每次扩张半径 +2');
  assert.equal(d15.grid, 44); assert.equal(d15.off, 2);
  assert.equal(d15.tiles, d15.nn); assert.equal(d15.cost, d15.nn);
  assert.equal(d15.reveal, true); assert.equal(d15.dawnStep, -1);
  assert.ok(d15.edges >= 8);

  const afterLand = JSON.parse(land(env));
  const beforeMap = new Map(beforeLand.map(v => [v[0] + ',' + v[1], v[2]]));
  const afterMap = new Map(afterLand.map(v => [v[0] + ',' + v[1], v[2]]));
  let grew = 0, sandGone = 0, newSand = 0;
  for (const [k, sand] of beforeMap) {
    assert.ok(afterMap.has(k), '旧陆地不能被吞掉: ' + k);
    if (sand && afterMap.get(k) === 0) sandGone++;
  }
  for (const [k, sand] of afterMap) if (!beforeMap.has(k)) { grew++; if (sand) newSand++; }
  assert.ok(grew > 0 && sandGone > 0 && newSand > 0, '旧沙变陆、外侧长新沙');

  const afterNodes = JSON.parse(env.run('JSON.stringify(nodes)'));
  assert.deepEqual(afterNodes.slice(0, JSON.parse(beforeNodes).length), JSON.parse(beforeNodes), '旧节点原样保留');
  assert.ok(afterNodes.length > JSON.parse(beforeNodes).length, '新增区域按密度补放节点');

  // 类型分布验机制：配置里每种资源都能在初始与环带出现，且不依赖具体名称
  const distOut = JSON.parse(env.run(`(()=>{const tally=a=>{const d={};for(const n of a)d[n.type]=(d[n.type]||0)+1;return d;};
    const types=nodeTypes(),base=nodes.filter(n=>n.spawnLv===undefined),ring=nodes.filter(n=>n.spawnLv!==undefined);
    return JSON.stringify({types,base:tally(base),ring:tally(ring),density:nodeDensity()});})()`));
  assert.ok(distOut.types.length >= 3, '资源类型由配置驱动');
  for (const t of distOut.types) {
    assert.ok(distOut.base[t] > 0, '初始地图包含每种资源: ' + t);
    assert.ok(distOut.ring[t] > 0, '扩张环带包含每种资源: ' + t);
    assert.ok(distOut.density[t] > 0, '每种资源有独立密度通道: ' + t);
  }
  const ringOnly = JSON.parse(env.run(`JSON.stringify(nodes.filter(n=>n.spawnLv!==undefined).every(n=>n.spawnDelay!==undefined))`));
  assert.ok(ringOnly, '环带节点带动画延迟与来源标记');

  const randomCalls = env.run(`(()=>{const orig=Math.random;let n=0;Math.random=()=>{n++;return .5;};
    S.day=28;enterNextDay();Math.random=orig;return n;})()`);
  assert.equal(randomCalls, 0, '扩张演出与节点追加不得消耗随机数');

  const d29 = JSON.parse(snap(env));
  assert.equal(d29.day, 29); assert.equal(d29.level, 2);
  assert.equal(d29.reveal, true);
  env.run('finishReveal()');
  const afterSkip = JSON.parse(snap(env));
  assert.equal(afterSkip.reveal, false); assert.equal(afterSkip.dawnStep, 0);

  const cap = makeEnv();
  const capped = cap.run(`initRun();S.endless=true;S.fieldLevel=maxLevel();S.day=14*60+1;
    JSON.stringify({r:radiusForLevel(S.fieldLevel),lv:S.fieldLevel,max:maxLevel(),grown:!!expandField()})`);
  const c = JSON.parse(capped);
  assert.equal(c.r, 100, '半径上限为 100');
  assert.equal(c.lv, c.max);
  assert.equal(c.grown, false, '到达上限后不再触发扩张');

  const round = env.run(`(()=>{const s=captureSnapshot();initRun();restoreSnapshot(s);
    return JSON.stringify({level:S.fieldLevel,r:radiusForLevel(S.fieldLevel),grid:GRID,off:OFF,nodes:nodes.length});})()`);
  const rr = JSON.parse(round);
  assert.equal(rr.level, 2); assert.equal(rr.grid, d29.grid); assert.equal(rr.off, d29.off);
  assert.equal(rr.nodes, d29.nodes);

  const legacy = env.run(`(()=>{const s=captureSnapshot();delete s.S.fieldLevel;initRun();restoreSnapshot(s);
    return JSON.stringify({level:S.fieldLevel,grid:GRID,off:OFF});})()`);
  assert.deepEqual(JSON.parse(legacy), { level: 0, grid: 40, off: 0 }, '旧档按 0 级恢复');
});

testCase('R37_field_resize_reverse', () => {
  const land = env => JSON.parse(env.run(`JSON.stringify((()=>{const a=[];
    for(let iy=0;iy<GRID;iy++)for(let ix=0;ix<GRID;ix++){const t=tiles[iy*GRID+ix];
      if(t.land)a.push([ix-OFF,iy-OFF]);}
    return a.sort((p,q)=>p[0]-q[0]||p[1]-q[1]);})())`));
  const env = makeEnv();
  env.run('initRun(12345);');
  const baseLand = land(env), baseNodes = JSON.parse(env.run('JSON.stringify(nodes)'));
  const first = JSON.parse(env.run(`(()=>{const info=resizeField(S.fieldLevel+1);
    return JSON.stringify({lv:S.fieldLevel,r:radiusForLevel(S.fieldLevel),grid:GRID,off:OFF,dir:info.dir,
      viewR:info.viewR,states:info.cells.every(c=>c.from&&c.to&&c.from!==c.to)});})()`));
  assert.equal(first.lv, 1); assert.equal(first.grid, 44); assert.equal(first.off, 2);
  assert.equal(first.dir, 1); assert.equal(first.viewR, first.r);
  assert.ok(first.states, '演出单元携带双向状态');
  const grownLand = land(env), grownNodes = JSON.parse(env.run('JSON.stringify(nodes)'));
  assert.ok(grownLand.length > baseLand.length);

  const shrunk = JSON.parse(env.run(`(()=>{const orig=Math.random;let rand=0;Math.random=()=>{rand++;return .5;};
    const info=shrinkField();const out={ok:!!info,dir:info&&info.dir,lv:S.fieldLevel,
      r:radiusForLevel(S.fieldLevel),grid:GRID,off:OFF,rand,
      cells:info&&info.cells.length,ghosts:info&&info.ghosts.length,viewR:info&&info.viewR};
    Math.random=orig;return JSON.stringify(out);})()`));
  assert.equal(shrunk.rand, 0, '缩小与裁剪不得消耗随机数');
  assert.equal(shrunk.dir, -1); assert.equal(shrunk.lv, 0);
  assert.equal(shrunk.grid, 40); assert.equal(shrunk.off, 0);
  assert.ok(shrunk.cells > 0 && shrunk.ghosts > 0);
  assert.equal(shrunk.viewR, first.r, '倒放演出用较大半径决定镜头距离');
  assert.deepEqual(land(env), baseLand, '缩回 0 级后地形与基准一致');
  assert.deepEqual(JSON.parse(env.run('JSON.stringify(nodes)')), baseNodes, '节点也回到基准集合');

  const floor = JSON.parse(env.run(`(()=>{const before=JSON.stringify({n:nodes.length,g:GRID,o:OFF,lv:S.fieldLevel});
    const r=shrinkField();return JSON.stringify({r,
      same:before===JSON.stringify({n:nodes.length,g:GRID,o:OFF,lv:S.fieldLevel})});})()`));
  assert.equal(floor.r, null, '0 级再缩无效'); assert.ok(floor.same);

  env.run('resizeField(1);');
  assert.deepEqual(land(env), grownLand, '再次扩张地形可复现');
  assert.deepEqual(JSON.parse(env.run('JSON.stringify(nodes)')), grownNodes, '再次扩张节点可复现');

  const purge = JSON.parse(env.run(`(()=>{var outside={x:CEN+radiusForLevel(1)+3,y:CEN+.5},inside={x:CEN+.5,y:CEN+.5};
    var base=JSON.parse(JSON.stringify(outside));base.alive=true;base.hp=1;delete base.spawnLv;
    var tagged={...outside,spawnLv:1,alive:true,hp:1};
    nodes.push(base,tagged,inside);builds.push({...outside,r:.4,hp:1,max:1},{...inside,r:.4,hp:1,max:1});
    foes.push({...outside,dead:false},{...inside,dead:false});
    shrinkField();
    return JSON.stringify({nBase:nodes.includes(base),nOut:nodes.includes(tagged),nIn:nodes.includes(inside),
      bOut:builds.some(b=>b.x===outside.x),bIn:builds.some(b=>b.x===inside.x),
      fOut:foes.some(f=>f.x===outside.x),fIn:foes.some(f=>f.x===inside.x),
      solid:solids.some(s=>s.obj===base)});})()`));
  assert.deepEqual(purge, { nBase: true, nOut: false, nIn: true, bOut: false, bIn: true, fOut: false, fIn: true, solid: true },
    '缩小时基准资源即使落水也保留，只有扩张补放的回退；实例仍按地形裁剪');

  const waves = JSON.parse(env.run(`(()=>{initRun(12345);resizeField(1);
    const grow=resizeField(2),growD=grow.cells.map(c=>({d:dist(c.wx,c.wy,CEN,CEN),t:c.delay})).sort((a,b)=>a.d-b.d);
    const back=shrinkField(),backD=back.cells.map(c=>({d:dist(c.wx,c.wy,CEN,CEN),t:c.delay})).sort((a,b)=>a.d-b.d);
    return JSON.stringify({grow:growD,back:backD});})()`));
  const avg = a => a.reduce((s, v) => s + v.t, 0) / Math.max(1, a.length);
  const half = Math.floor(waves.grow.length / 2);
  assert.ok(avg(waves.grow.slice(0, half)) < avg(waves.grow.slice(half)), '扩张内圈先出');
  assert.ok(avg(waves.back.slice(0, half)) > avg(waves.back.slice(half)), '缩小外圈先退');

  const reveal = JSON.parse(env.run(`(()=>{initRun(12345);resizeField(1);var before=cam.tz,done=0;
    const info=resizeField(2);startReveal(info,()=>{done++;});const during=cam.tz;
    advanceReveal(100);
    return JSON.stringify({before,during,after:cam.tz,done,reveal:!!fieldReveal});})()`));
  assert.notEqual(reveal.during, reveal.before); assert.equal(reveal.after, reveal.before);
  assert.equal(reveal.done, 1); assert.equal(reveal.reveal, false);

  const roundEnv = makeEnv();
  const round = JSON.parse(roundEnv.run(`(()=>{initRun(12345);const count=nodes.length;
    resizeField(1);shrinkField();const snap=captureSnapshot();initRun(999);restoreSnapshot(snap);
    return JSON.stringify({lv:S.fieldLevel,grid:GRID,off:OFF,nodes:nodes.length,count});})()`));
  assert.equal(round.lv, 0); assert.equal(round.grid, 40); assert.equal(round.off, 0);
  assert.equal(round.nodes, round.count, '固定 seed 下扩缩往返节点集合回到基准');

  // 扩缩不变量（统一收口）：以往每修一个扩缩相关 bug 就加一块断言，会无限膨胀。
  // 这里用一次多级往返采集全部可观察状态，所有「不该变的东西」共用一组断言。
  // 以后发现新的扩缩不变量，只往 sample 里加字段、往下面加一行断言，不再新建测试块。
  // 断言只针对机制（世界坐标、集合关系、索引命中），不绑卡名/实体名/资源名。
  const inv = JSON.parse(makeEnv().run(`(()=>{
    initRun(12345);S.endless=true;
    const nodeSig=()=>nodes.map(n=>n.x.toFixed(4)+','+n.y.toFixed(4)).sort().join(';');
    const tileSig=()=>{const m=new Map();for(let iy=0;iy<GRID;iy++)for(let ix=0;ix<GRID;ix++){
      const t=tiles[iy*GRID+ix];m.set((ix-OFF)+','+(iy-OFF),t.v.toFixed(6)+'/'+(t.land?(t.sand?'s':'l'):'w'));}
      return m;};
    const out=[];
    const record=tag=>{
      const ts=tileSig(),deepEdge=radiusForLevel(0)-FIELD.sandWidth-FIELD.delta;
      let deepV=0,deepState=0,deepTotal=0,vDiff=0;
      for(const [k,sig] of ts){const [x,y]=k.split(',').map(Number);
        if(dist(x+.5,y+.5,CEN,CEN)>=deepEdge)continue;
        deepTotal++;const [v,st]=sig.split('/');
        if(Number(v)!==deepSigBase.get(k))deepV++;
        if(st!==deepStateBase.get(k))deepState++;}
      for(const [k,sig] of ts){if(!vBase.has(k))continue;
        if(Number(sig.split('/')[0])!==vBase.get(k))vDiff++;}
      // 空间索引在任意 OFF 下插入即查到
      foes.length=0;
      const pts=[[P.x+1.5,P.y],[P.x-3,P.y+2],[CEN+S.fieldLevel+3,CEN-S.fieldLevel-2]];
      for(const [x,y] of pts)foes.push({x,y,hp:1,max:1,dead:false});
      rebuildFoeGrid();
      const foeHit=pts.map(([x,y])=>{let n=0;forFoes(x,y,1.2,()=>n++);return n;});
      solids.length=0;
      for(const [x,y] of pts)solids.push({x,y,r:.3,kind:0,obj:{}});
      for(let i=0;i<CN;i++)solidGrid[i].length=0;
      for(const s of solids)solidGrid[cellIdx(s.x,s.y)].push(s);
      const solidHit=pts.map(([x,y])=>{let n=0;forSolids(x,y,1.2,()=>n++);return n;});
      out.push({tag,lv:S.fieldLevel,off:OFF,nodes:nodeSig(),deepV,deepState,deepTotal,vDiff,foeHit,solidHit});
    };
    const deepSigBase=new Map(),deepStateBase=new Map(),vBase=new Map();
    for(const [k,sig] of tileSig()){const[v,st]=sig.split('/');vBase.set(k,Number(v));deepSigBase.set(k,Number(v));deepStateBase.set(k,st);}
    record('Lv0');
    for(let lv=1;lv<=3;lv++){S.day=1+lv*FIELD.period;resizeField(lv);record('Lv'+lv);}
    resizeField(2);record('back2');resizeField(1);record('back1');resizeField(0);record('back0');
    return JSON.stringify(out);
  })()`));
  const byTag = Object.fromEntries(inv.map(r => [r.tag, r]));
  const subset = (sup, sub) => { const a = new Set(sup.split(';')); return sub.split(';').every(x => a.has(x)); };
  // 1) 节点集合：扩张单调包含、缩回逐点还原到该等级首次到达时的集合
  for (let lv = 1; lv <= 3; lv++) assert.ok(subset(byTag['Lv' + lv].nodes, byTag['Lv' + (lv - 1)].nodes), `Lv${lv} 扩张保留历史节点`);
  assert.ok(subset(byTag.back2.nodes, byTag.Lv2.nodes), '缩一圈只退当前环带，历史节点全保留');
  assert.ok(subset(byTag.Lv2.nodes, byTag.back2.nodes), '缩到 Lv2 不产生新节点');
  assert.equal(byTag.back0.nodes, byTag.Lv0.nodes, '缩回 Lv0 节点集合逐点一致');
  // 2) 地形与装饰：多级扩张后深内陆、全图装饰种子都不重掷
  for (const r of inv) {
    assert.ok(r.deepTotal > 0, `${r.tag} 有深内陆样本可比`);
    assert.equal(r.deepV, 0, `${r.tag}(OFF=${r.off}) 深内陆装饰种子不重掷`);
    assert.equal(r.deepState, 0, `${r.tag}(OFF=${r.off}) 深内陆地形不重掷`);
    assert.equal(r.vDiff, 0, `${r.tag}(OFF=${r.off}) 全图装饰种子逐格稳定`);
    // 3) 空间索引：插入端与查询端在任意 OFF 对称
    assert.ok(r.foeHit.every(n => n >= 1), `${r.tag}(OFF=${r.off}) 空间查询命中敌人`);
    assert.ok(r.solidHit.every(n => n >= 1), `${r.tag}(OFF=${r.off}) 空间查询命中障碍`);
  }
});

testCase('R1_settlement', () => {
  { // R1_settlement_and_endless
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();S.day=7;S.mode='play';S.phase='night';S.stats.nights=7;S.stats.kills=40;
      S.toSpawn=0;warns.length=0;foes.length=0;dawn();
      const win={mode:S.mode,embers:save.embers,wins:save.best.wins};settle(true);settle(false);
      const duplicate={embers:save.embers,wins:save.best.wins};continueEndless();
      const resumed={day:S.day,mode:S.mode,endless:S.endless};
      S.stats.nights=10;S.stats.kills=80;S.mode='play';core.hp=1;damageCore(10);
      const endless={embers:save.embers,wins:save.best.wins,incremental:S.settled.incremental};
      initRun();S.day=3;S.mode='play';core.hp=2;damageCore(40);
      return JSON.stringify({win,duplicate,resumed,endless,loss:{mode:S.mode,win:S.settled.win,hp:core.hp}});
    })()`);
    assert.equal(out.win.mode, 'launch');
    assert.equal(out.win.embers, 38);
    assert.deepEqual(out.duplicate, { embers: out.win.embers, wins: out.win.wins });
    assert.deepEqual(out.resumed, { day: 8, mode: 'dawn', endless: true });
    assert.equal(out.endless.embers - out.win.embers, 14);
    assert.equal(out.endless.wins, out.win.wins);
    assert.equal(out.endless.incremental, true);
    assert.deepEqual(out.loss, { mode: 'over', win: false, hp: 0 });
  }
  { // R2_save_validation
    const bad = { diff: 'bogus', embers: -5, bless: { blade: 99 }, best: { nights: -1 }, seen: null, muted: 'x' };
    const env = makeEnv({ storage: [['arkmist_v3', JSON.stringify(bad)]] });
    assert.equal(env.run('save.diff'), 'std');
    assert.equal(env.run('save.embers'), 0);
    for (const raw of ['{bad', '{}', JSON.stringify({ embers: -1 })]) {
      const invalid = makeEnv({ storage: [['arkmist_v3', raw]] });
      assert.equal(invalid.run('save.embers'), 0);
    }
    const proto = makeEnv({ storage: [['arkmist_v3', JSON.stringify({ diff: 'constructor' })]] });
    proto.run('S.day=1;S.toSpawn=0;warns.length=0;startNight()');
    assert.ok(Number.isFinite(proto.run('S.nightTotal')));
    const blocked = makeEnv();
    blocked.run(`localStorage.getItem=()=>{throw new Error('blocked')};loadSave()`);
    assert.equal(blocked.run('save.embers'), 0);
    const quota = makeEnv();
    quota.run(`localStorage.setItem=()=>{throw new Error('quota')}`);
    const warn = console.warn;console.warn = noop;
    try { assert.equal(quota.run('persist()'), false); } finally { console.warn = warn; }
  }
  { // R13_save_slots_roundtrip
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const metaBefore=localStorage.getItem('arkmist_v3');
      save.weapon='frost';initRun();S.mode='play';S.day=4;S.phase='night';S.timeLeft=12;
      P.cls='mage';P.maxEn=200;P.en=137;P.aff.fire=3;P.aff.frost=1;
      P.stacks={t_fusion:1,t_resonance:2};P.resoElem='fire';P.resoN=1;
      res.wood=12;DECK.max=8;DECK.uid=99;
      S.dawnBless=[BLESSINGS.find(b=>b.id==='t_fusion')];
      const seed0=seed,node0=JSON.stringify(nodes[0]);
      if(!doSaveSlot(0))return JSON.stringify({error:'save failed'});
      const metaAfter=localStorage.getItem('arkmist_v3');
      const raw=localStorage.getItem(SLOT_KEY)||'';
      save.weapon='arcane';initRun();
      restoreSnapshot(JSON.parse(JSON.stringify(slots.slots[0].snap)));
      return JSON.stringify({
        metaSame:metaBefore===metaAfter,rawHasSnap:raw.indexOf('"snap"')>=0,rawHasBless:raw.indexOf('t_fusion')>=0,
        active:slots.active,cls:P.cls,weapon:P.weapon,en:P.en,aff:P.aff,stacks:P.stacks,reso:P.resoElem,
        day:S.day,phase:S.phase,timeLeft:S.timeLeft,wood:res.wood,deckMax:DECK.max,deckUid:DECK.uid,
        blessOk:S.dawnBless.length===1&&S.dawnBless[0]===BLESSINGS.find(b=>b.id==='t_fusion')&&typeof S.dawnBless[0].f==='function',
        seedSame:seed===seed0,nodeSame:JSON.stringify(nodes[0])===node0,
        transient:{drag:S.dragUid,hit:S.hitstop,aim:S.aimUid}
      });
    })()`);
    assert.deepEqual([out.error, out.metaSame, out.rawHasSnap, out.rawHasBless, out.active], [undefined, true, true, true, 0]);
    assert.deepEqual([out.cls, out.weapon, out.en, out.day, out.phase, out.timeLeft, out.wood, out.deckMax, out.deckUid],
      ['mage', 'frost', 137, 4, 'night', 12, 12, 8, 99]);
    assert.deepEqual([out.aff, out.stacks, out.reso, out.blessOk, out.seedSame, out.nodeSame, out.transient],
      [{ fire: 3, frost: 1, arcane: 0, lightning: 0 }, { t_fusion: 1, t_resonance: 2 }, 'fire', true, true, true, { drag: null, hit: 0, aim: null }]);

    const bad = makeEnv({ storage: [['arkmist_slots_v1', '{bad']] });
    assert.equal(bad.run('slots.corrupt'), true);
    assert.deepEqual(JSON.parse(bad.run('JSON.stringify(slots.slots)')), [null, null, null]);
    const ver = makeEnv({ storage: [['arkmist_slots_v1', JSON.stringify({ v: 99, active: 0, slots: [{}, null, null] })]] });
    assert.equal(ver.run('slots.active'), null);
    assert.equal(ver.run('slots.corrupt'), true);

    // v1 存档不迁移：升到 v2 后统一按格式不符处理，避免新旧版本混读
    const oldFmt = makeEnv();
    oldFmt.run(`initRun();S.mode='play';const s=makeSlot();s.v=1;localStorage.setItem(SLOT_KEY,JSON.stringify({v:1,active:0,slots:[s,null,null]}));loadSlots()`);
    assert.equal(oldFmt.run('slots.corruptReason'), 'format');
    assert.deepEqual(JSON.parse(oldFmt.run('JSON.stringify(slots.slots)')), [null, null, null]);

    const newFmt = makeEnv();
    newFmt.run(`initRun();S.mode='play';const s=makeSlot();localStorage.setItem(SLOT_KEY,JSON.stringify({v:SLOT_VER,active:0,slots:[s,null,null]}));loadSlots()`);
    assert.equal(newFmt.run('slots.corrupt'), false);
    assert.equal(newFmt.run('slots.active'), 0);

    const quota = makeEnv();
    quota.run('localStorage.setItem=()=>{throw new Error("quota")}');
    const warn = console.warn; console.warn = noop;
    try { assert.equal(quota.run('persistSlots()'), false); } finally { console.warn = warn; }

    const clr = makeEnv();
    clr.run('initRun();S.mode="play";doSaveSlot(1);S.day=7;S.stats.nights=7;settle(true)');
    assert.equal(clr.run('slots.slots[1]'), null);
    assert.equal(clr.run('slots.active'), null);

    // 摘要字段必须与 snap 一同校验：残缺档不再通过 validateSlot（否则列表渲染抛错）
    const sumBad = makeEnv();
    const sumOK = j(sumBad)(`(()=>{
      initRun();S.mode='play';const good=makeSlot();
      const noSummary=JSON.parse(JSON.stringify(good));delete noSummary.summary;
      const badCore=JSON.parse(JSON.stringify(good));badCore.summary.core='oops';
      const badNights=JSON.parse(JSON.stringify(good));badNights.summary.nights='7';
      return JSON.stringify({good:validateSlot(good),noSummary:validateSlot(noSummary),
        badCore:validateSlot(badCore),badNights:validateSlot(badNights)});
    })()`);
    assert.deepEqual(sumOK, {good:true,noSummary:false,badCore:false,badNights:false});

    // 损坏原串单列备份，写回干净数据不抹证据；玩家确认后才清除
    const backup = makeEnv({ storage: [['arkmist_slots_v1', '{"v":1,"slots":[{"broken":true}]}']] });
    assert.equal(backup.run('slots.corrupt'), true);
    assert.equal(backup.run('localStorage.getItem(SLOT_BAD_KEY)'), '{"v":1,"slots":[{"broken":true}]}');
    backup.run('initRun();S.mode="play";doSaveSlot(0)');
    assert.equal(backup.run('slots.corrupt'), true, '写回干净数据不应清除损坏标志');
    assert.ok(backup.run('localStorage.getItem(SLOT_BAD_KEY)'), '备份串不应被写回抹掉');
    backup.run('ackCorrupt()');
    assert.equal(backup.run('slots.corrupt'), false);
    assert.equal(backup.run('localStorage.getItem(SLOT_BAD_KEY)'), null);

    // 三槽全满且无活跃槽时，autoSave 拒绝覆盖旧档
    const full = makeEnv();
    // 沙箱 firstChild 缺陷会让第三条 toast 空转，存档前清容器（真实 DOM 无此问题）
    full.run(`initRun();S.mode='play'`);
    for (const slot of [0, 1, 2]) {
      full.run('UI.toasts.innerHTML=""');
      full.run(`doSaveSlot(${slot})`);
    }
    full.run(`slots.active=null;S.day=2;S.stats.nights=1`);
    assert.equal(full.run('slots.slots.every(Boolean)'), true, '前置条件：三槽全满');
    const before = full.run('localStorage.getItem(SLOT_KEY)');
    // autoSave 会弹一条 toast，先清容器规避测试桩 firstChild 空转
    full.run('UI.toasts.innerHTML=""');
    assert.equal(full.run('autoSave()'), false);
    assert.equal(full.run('localStorage.getItem(SLOT_KEY)'), before, '满槽自动存档不得改写任何旧档');

    // 墓碑槽：奖励已落盘但清槽失败的极端路径，读档直接进入结算，不重复发奖
    const tomb = makeEnv();
    const tombOut = j(tomb)(`(()=>{
      initRun();S.mode='play';doSaveSlot(0);S.day=7;S.stats.nights=7;S.stats.kills=40;
      const emBefore=save.embers;
      const settled={win:true,embers:12,nights0:7,kills0:40,incremental:false};
      writeTombstone(settled);
      doLoadSlot(0);
      return JSON.stringify({mode:S.mode,settled:!!S.settled,embers:save.embers,emBefore});
    })()`);
    assert.deepEqual([tombOut.mode, tombOut.settled, tombOut.embers], ['end', true, tombOut.emBefore]);
  }
  { // R14_single_source_contract
    const env = makeEnv();
    // 1) 图鉴敌人条目完全由 FOES 派生：新增敌人只需在源码登记一次
    const grown = j(env)(`(()=>{
      const ids=Object.keys(FOES);
      const entries=CODEX.filter(x=>x.cat==='foe');
      const metaOk=ids.every(id=>{
        const e=CODEX.find(x=>x.id===id),d=FOES[id];
        return e&&e.name===d.name&&e.desc===d.desc&&e.icon===d.icon&&
          JSON.stringify(e.rel)===JSON.stringify(d.rel);
      });
      const statsOk=ids.every(id=>{
        const s=CODEX.find(x=>x.id===id).stats();
        return s.some(x=>x[0]==='基础生命')&&s.some(x=>x[0]==='首次出现')&&
          s.some(x=>x[1]===FOES[id].coreDmg);
      });
      save.seen.foe[ids[0]]=1;
      for(const id of ids)save.seen.foe[id]=1;
      for(const b of BLESSINGS)save.seen.card[b.id]=1;
      for(const id of CARD_IDS)save.seen.play[id]=1;
      for(const id of ALL_SIGIL_IDS)save.seen.sigil[id]=1;
      cxRenderList();
      const track=ids.length+BLESSINGS.length+CARD_IDS.length+ALL_SIGIL_IDS.length;
      return JSON.stringify({ids,count:entries.length,metaOk,statsOk,track,
        label:document.getElementById('cxCount').textContent});
    })()`);
    assert.deepEqual([grown.count, grown.metaOk, grown.statsOk], [grown.ids.length, true, true]);
    assert.ok(grown.label.includes(`${grown.track}/${grown.track}`));
    // 2) 图鉴数值来自 TUNE：改总表后文案即时同步
    const live = j(env)(`(()=>{
      const before=CODEX.find(x=>x.id==='core').stats().find(x=>x[0]==='单次修复')[1];
      TUNE.core.repair.heal=123;
      const after=CODEX.find(x=>x.id==='core').stats().find(x=>x[0]==='单次修复')[1];
      TUNE.core.repair.heal=70;
      const novaBefore=CODEX.find(x=>x.id==='nova').stats().find(x=>x[0].includes('消耗'))[1];
      TUNE.nova.cost=77;
      const novaAfter=CODEX.find(x=>x.id==='nova').stats().find(x=>x[0].includes('消耗'))[1];
      TUNE.nova.cost=60;
      return JSON.stringify({before,after,novaBefore,novaAfter});
    })()`);
    assert.deepEqual(live, { before: '+70', after: '+123', novaBefore: '60', novaAfter: '77' });
    // 3) 施法距离唯一来源：放置校验与法术索敌共用同一函数
    const ranged = j(env)(`(()=>{
      initRun();P.stacks={t_reach:1};
      const out=spellCastRange();
      const far=placeCheck(CDEFS.sp_emberburst,P.x+out+.5,P.y).msg;
      const near=placeCheck(CDEFS.sp_emberburst,P.x+out-.5,P.y).ok;
      return JSON.stringify({out,far,near});
    })()`);
    assert.ok(Math.abs(ranged.out - 9) < 1e-9);
    assert.equal(ranged.far, '超出施法距离');
    assert.equal(ranged.near, true);
    // 4) 伤害倍率：默认 1 不改平衡；改表后近战与法术伤害同源缩放
    const mul = j(env)(`(()=>JSON.stringify({melee:TUNE.dmgMul.melee,spell:TUNE.dmgMul.spell}))()`);
    assert.deepEqual(mul, { melee: 1, spell: 1 });
    const scaled = j(env)(`(()=>{
      initRun();P.cls='mage';P.crit=0;foes.length=0;
      const f={type:'crawler',x:P.x+1,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        burnStacks:0,burnT:0,burnTick:0,chillStacks:0,chillT:0,freezeT:0,markT:0,shockT:0,lastElem:null,lastElemT:-99,reactCd:0};
      foes.push(f);rebuildFoeGrid();
      TUNE.dmgMul.spell=2;castSpell(CDEFS.sp_emberburst,f.x,f.y);const spell=10000-f.hp;
      const base=spell/2;TUNE.dmgMul.spell=1;
      foes.length=0;P.cls=null;P.weapon='sword';P.dmg=12;
      foes.push({...f,hp:10000,max:10000,dead:false});rebuildFoeGrid();
      TUNE.dmgMul.melee=2;
      startMeleeMove('thrust',0);
      for(let i=0;i<30;i++){S.combatT+=.02;updateMelee(.02);};
      const melee=10000-foes[0].hp;TUNE.dmgMul.melee=1;resetMelee();
      return JSON.stringify({base,spell,melee});
    })()`);
    assert.ok(scaled.base > 0 && Math.abs(scaled.spell - scaled.base * 2) < 1e-6);
    assert.ok(Math.abs(scaled.melee - 24) < 1e-6);
    // 5) 图鉴文案单一数据源：状态名取 TUNE.statusNames，反应名取 RX_DEF
    const codexNames = j(env)(`(()=>{
      const card=CODEX.find(x=>x.id==='c_sp_kindling');
      const st=()=>card.stats().find(x=>x[0]==='附加状态')[1];
      const s1=st();
      TUNE.statusNames.burn='燃烧测试';
      const s2=st();
      TUNE.statusNames.burn='灼烧';
      const rxRow=()=>CODEX.find(x=>x.id==='reaction').stats().find(x=>x[0]==='火+冰')[1];
      const r1=rxRow();
      RX_DEF['fire|frost'].name='改名测试';
      const r2=rxRow();
      RX_DEF['fire|frost'].name='蒸汽爆炸';
      return JSON.stringify({s1,s2,r1,r2});
    })()`);
    assert.deepEqual(codexNames, { s1: '灼烧 ×1', s2: '燃烧测试 ×1', r1: '蒸汽爆炸', r2: '改名测试' });
  }
});

testCase('R3_deck', () => {
  { // R3_deck_and_card_text
    const env = makeEnv();
    const over = j(env)(`(()=>{
      initRun();S.mode='play';DECK.max=8;DECK.recycle=50;res.wood=0;
      DECK.hand=[];DECK.draw=[];DECK.discard=[];
      for(let i=0;i<10;i++)DECK.draw.push(mkCard('wall'));
      while(DECK.hand.length<DECK.max&&DECK.draw.length)DECK.hand.push(DECK.draw.pop());
      drawN(3);syncHand(true);
      const before={hand:DECK.hand.length,draw:DECK.draw.length,warn:UI.handWarn.textContent,show:UI.recycleZone.classList.contains('show')};
      recycleHandCard(DECK.hand[0].uid);
      const mid={hand:DECK.hand.length,draw:DECK.draw.length,discard:DECK.discard.length,
        total:cardTotal('wall'),wood:res.wood,mode:S.mode,show:UI.recycleZone.classList.contains('show')};
      recycleHandCard(DECK.hand[0].uid);syncHand(true);
      const after={hand:DECK.hand.length,warn:UI.handWarn.textContent,show:UI.recycleZone.classList.contains('show')};
      return JSON.stringify({before,mid,after,swapFn:typeof offerSwap,swapKey:'swapLeft' in S});
    })()`);
    assert.deepEqual(over.before, { hand: 10, draw: 0, warn: ' · 手牌已达上限', show: true });
    // 回收 = 放回牌库 + 按当前回收率（此处 50%）返还材料：卡进弃牌堆，总数不变，木墙 8 造价返 4
    assert.deepEqual([over.mid, over.after, over.swapFn, over.swapKey],
      [{ hand: 9, draw: 0, discard: 1, total: 10, wood: 4, mode: 'play', show: true }, { hand: 8, warn: '', show: false }, 'undefined', false]);
    env.run('initRun()');
    const costs = env.run(`Object.fromEntries(CARD_IDS.map(id=>[id,costStr(CDEFS[id])]))`);
    for (const [id, text] of Object.entries(costs)) assert.ok(!/undefined|\[object Object\]|NaN/.test(text), id);
    assert.deepEqual([costs.wall, costs.tower, costs.sp_emberburst], ['8木', '12木 6石', '30雾']);
    const handTower = env.run(`cardInner(CDEFS.tower,1)`);
    assert.ok(handTower.includes('title="12木材"') && handTower.includes('title="6石料"'));
    assert.ok(!handTower.includes('>12木<') && !handTower.includes('hcKind'));
    assert.ok(handTower.includes('自动射击附近雾裔。'));
    const handSpell = env.run(`P.cls='mage';cardInner(CDEFS.sp_emberburst,'')`);
    assert.ok(handSpell.includes('title="30法力"'));
    // 图鉴费用称呼随职业切换：非法师应显示「雾能」，而非写死的「法力」
    const codexMana = j(env)(`(()=>{
      const c=CODEX.find(x=>x.id==='c_sp_emberburst');
      const manaKey=s=>s.find(x=>x[0]==='法力'||x[0]==='雾能');
      P.cls=null;const non=manaKey(c.stats())[0];
      P.cls='mage';const mage=manaKey(c.stats())[0];
      P.cls=null;return JSON.stringify({non,mage});
    })()`);
    assert.deepEqual(codexMana, { non: '雾能', mage: '法力' });
    // 数值单一来源：改字段后 desc/brief 文案同步
    const derived = j(env)(`(()=>{
      CDEFS.spring.heal=61;CDEFS.ward.ifr=7;BUILDS.totem.heal=9;syncCardText();
      const out={spring:CDEFS.spring.desc,ward:CDEFS.ward.brief,totem:CDEFS.totem.desc,totemBrief:CARD_BRIEF.totem};
      CDEFS.spring.heal=45;CDEFS.ward.ifr=4;BUILDS.totem.heal=4;syncCardText();
      return JSON.stringify(out);
    })()`);
    assert.ok(derived.spring.includes('61'));
    assert.ok(derived.ward.includes('7 秒'));
    assert.ok(derived.totem.includes('9 点'));
    assert.ok(derived.totemBrief.includes('9 点'));
    // 拆解返还文案由造价表派生：不能出现 undefined / NaN / [object Object]
    const salvageTxt = j(env)(`JSON.stringify(['wall','tower','totem','tactic','salvage5'].map(id=>salvageReturnText(CDEFS[id].cost,salvageRateOf({id:'salvage5'}))))`);
    assert.ok(!/undefined|\[object Object\]|NaN/.test(salvageTxt.join(' ')));
    assert.equal(salvageTxt[0], '无返还');
    assert.equal(env.run(`salvageReturnText(CDEFS.wall.cost,50)`), '+4木');
    const expand = j(env)(`(()=>{
      initRun();P.cls='mage';DECK.max=11;DECK.hand=[mkCard('expand'),mkCard('wall'),mkCard('wall')];DECK.draw=[mkCard('wall')];DECK.discard=[];
      res.wood=99;res.stone=99;playCard(DECK.hand[0].uid,0,0);
      return JSON.stringify({max:DECK.max,total:cardTotal('expand'),hand:DECK.hand.length});
    })()`);
    assert.deepEqual(expand, { max: 12, total: 0, hand: 3 });
  }
  { // R4_mage_transform_and_pool
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();const ids=poolIds();
      const nonMage={maxEn:P.maxEn,regen:P.enRegenFlat,cap:handCap(),basics:['sp_emberburst'].every(id=>ids.includes(id)),
        oldBasics:['sp_fireball','sp_frostbolt','sp_arcbolt'].some(id=>ids.includes(id)),
        mageOnly:ids.some(id=>CDEFS[id].cls==='mage'&&!CDEFS[id].basic),core:ids.some(id=>CDEFS[id].core),cls:ids.includes('class_mage')};
      S.day=2;S.dawnCards=['wall','rain','spring'];injectClassCard(S.dawnCards);const day2=S.dawnCards.slice();
      S.day=5;const before=S.dawnCards.slice();injectClassCard(S.dawnCards);const day5=S.dawnCards.slice();
      S.day=2;S.mode='dawn';S.dawnStep=0;S.dawnCards=['wall','class_mage','rain'];P.hp=P.maxHp;const old=P.maxHp;pickDawn(1);
      return JSON.stringify({nonMage,day2,day5,before,old,cls:P.cls,maxHp:P.maxHp,maxEn:P.maxEn,regen:P.enRegenFlat,
        deckMax:DECK.max,cap:handCap(),classCards:cardTotal('class_mage'),well:cardTotal('manawell'),burst:cardTotal('sp_emberburst'),
        oldBasicsInDeck:['sp_fireball','sp_frostbolt','sp_arcbolt'].some(id=>cardTotal(id)>0),
        aff:[P.aff.fire,P.aff.frost,P.aff.arcane],seen:save.seen.play.class_mage,played:S.stats.played,
        mageBless:BLESSINGS.filter(b=>b.cls==='mage').length});
    })()`);
    assert.deepEqual(out.nonMage, { maxEn: 100, regen: 14, cap: 10, basics: true, oldBasics: false, mageOnly: false, core: false, cls: false });
    assert.equal(out.day2[1], 'class_mage');
    assert.deepEqual([out.day5, out.cls, out.maxHp], [out.before, 'mage', Math.round(out.old * .6)]);
    assert.deepEqual([out.maxEn, out.regen, out.deckMax, out.cap], [200, 19, 7, 12]);
    assert.equal(out.classCards, 0);
    // 转职补牌成组发放：法力之井(构筑) 10 张、余烬爆(瞬发) 5 张
    assert.deepEqual([out.well, out.burst, out.oldBasicsInDeck, out.aff, out.seen, out.played, out.mageBless], [10, 5, false, [2, 1, 1], 1, 1, 25]);
  }
  { // R21_basic_element_cards
    const env = makeEnv();
    const cards = ['sp_kindling','sp_frostpatch','sp_arcaneneedle'];
    const available = j(env)(`JSON.stringify(poolIds().filter(id=>CDEFS[id].basic))`);
    assert.ok(cards.every(id=>available.includes(id)));
    for (const id of cards) {
      env.run(`initRun();S.mode='play';P.crit=0;nodes.length=0;tileAt(P.x+1,P.y).land=true;
        DECK.hand=[mkCard('${id}')];DECK.draw=[];DECK.discard=[];`);
      seedFoe(env, .8, 0);
      const result = j(env)(`(()=>{
        foes.push({...foes[0],x:P.x+1.3});rebuildFoeGrid();
        const tree={type:'tree',x:P.x+1,y:P.y+.9,hp:3,alive:true};nodes.push(tree);
        const played=playCard(DECK.hand[0].uid,P.x+1,P.y);
        return JSON.stringify({played,en:P.en,cd:P.spellCd,discard:DECK.discard[0].id,
          damage:foes.map(f=>10000-f.hp),burn:foes.map(f=>f.burnStacks||0),
          slow:foeSlowMult(foes[0]),mark:foes.map(f=>f.markT||0),tree:tree.burnHits||0});
      })()`);
      assert.deepEqual([result.played,result.en,result.cd,result.discard], [true,85,.55,id]);
      if(id==='sp_kindling'){
        assert.deepEqual([result.damage, result.burn, result.tree], [[8,8], [1,1], 3]);
      }else if(id==='sp_frostpatch'){
        assert.deepEqual(result.damage,[8,8]);
        assert.equal(result.slow,.76);
      }else{
        assert.deepEqual(result.damage,[24,0]);
        assert.deepEqual(result.mark,[4,0]);
      }
    }
  }
});

testCase('R5_full', () => {
  { // R5_full_cast_chain
    const env = makeEnv();
    env.run(`initRun();P.cls='mage';P.maxEn=200;P.en=200;P.crit=0;P.stacks={t_manadmg:1};S.mode='play';S.phase='day'`);
    seedFoe(env);
    env.run(`DECK.hand=[mkCard('sp_flameimpact')];DECK.draw=[];DECK.discard=[]`);
    const hit = j(env)(`(()=>{const ok=playCard(DECK.hand[0].uid,P.x+1,P.y);return JSON.stringify({ok,en:P.en,dmg:10000-foes[0].hp,
      discard:DECK.discard.length,played:S.stats.played,cd:P.spellCd})})()`);
    assert.equal(hit.ok, true);
    assert.equal(hit.en, 155);
    assert.ok(Math.abs(hit.dmg - 63.25) < .01);
    assert.deepEqual([hit.discard, hit.played], [1, 1]);
    assert.ok(hit.cd > 0);
    const empty = j(env)(`(()=>{
      P.en=200;P.spellCd=0;foes.length=0;DECK.hand=[mkCard('sp_blizzard')];DECK.discard=[];DECK.draw=[];
      playCard(DECK.hand[0].uid,P.x,P.y);
      return JSON.stringify({en:P.en,discard:DECK.discard.length,played:S.stats.played,cd:P.spellCd});
    })()`);
    assert.equal(empty.en, 155);
    assert.deepEqual([empty.discard, empty.played], [1, 2]);
    assert.ok(empty.cd > 0);
  }
  { // R6_talent_rules
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();P.cls='mage';P.maxEn=200;P.en=200;P.stacks={};
      const fireCard=CDEFS.sp_kindling,arcaneCard=CDEFS.sp_arcaneneedle;
      P.resoElem=null;P.resoN=0;spellCastSideEffects('fire',fireCard);spellCastSideEffects('fire',fireCard);
      const noTalent={n:P.resoN,elem:P.resoElem,mult:spellMult('fire',null,false)};
      P.stacks={t_resonance:1};P.resoElem=null;P.resoN=0;spellCastSideEffects('fire',fireCard);spellCastSideEffects('fire',fireCard);
      const resonance={n:P.resoN,mult:spellMult('fire',null,false)};
      P.stacks={t_hastecharge:1};P.charge=6;spellCastSideEffects('fire',CDEFS.sp_flameimpact);const haste=P.charge;
      P.stacks={t_arccharge:1};P.arcCharge=0;P.arcDiscount=false;
      spellCastSideEffects('arcane',arcaneCard);spellCastSideEffects('arcane',arcaneCard);spellCastSideEffects('arcane',arcaneCard);
      const arccharge={charge:P.arcCharge,discount:P.arcDiscount};
      P.stacks={t_arcsave:1};const arcane=effManaCost(arcaneCard);P.arcDiscount=true;const discounted=effManaCost(arcaneCard);
      P.arcDiscount=false;P.stacks={t_econ:2};const fire=effManaCost(fireCard);
      return JSON.stringify({noTalent,resonance,haste,arccharge,arcane,discounted,fire});
    })()`);
    assert.deepEqual([out.noTalent, out.resonance, out.haste, out.arccharge], [{ n: 0, elem: null, mult: 1 }, { n: 1, mult: 1.05 }, 6, { charge: 0, discount: true }]);
    assert.deepEqual([out.arcane, out.discounted, out.fire], [1, 1, 12]);
  }
  { // R7_status_and_reactions
    const env = makeEnv();
    env.run(`initRun();P.cls='mage';P.maxEn=200;P.en=200;P.crit=0;P.stacks={t_fusion:1}`);
    seedFoe(env);
    const status = j(env)(`(()=>{
      const f=foes[0];f.burnStacks=3;f.burnT=4;f.burnTick=.5;updateFoeStatus(f,1);
      const burn={dmg:10000-f.hp,kx:f.kx,ky:f.ky};f.hp=10000;f.lastElem=null;f.reactCd=0;
      applyElement(f,'fire',2);applyElement(f,'frost',1);
      return JSON.stringify({burn,steam:10000-f.hp,cd:f.reactCd,kx:f.kx,ky:f.ky});
    })()`);
    assert.ok(Math.abs(status.burn.dmg - 9) < .01);
    assert.deepEqual([status.burn.kx, status.burn.ky], [0, 0]);
    assert.ok(Math.abs(status.steam - 39) < .01);
    assert.equal(status.cd, 1.5);
    assert.ok(Math.abs(status.kx - 4) < 1e-9);
    assert.equal(status.ky, 0);
    const detonate = j(env)(`(()=>{
      const f=foes[0];f.hp=f.max=26;f.dead=false;f.burnStacks=5;f.burnT=4;f.lastElem='frost';f.lastElemT=S.combatT;f.reactCd=0;
      const near={...f,x:P.x+2,hp:10000,max:10000,dead:false,burnStacks:0,lastElem:null};foes.push(near);rebuildFoeGrid();
      castSpell(CDEFS.sp_flamedetonate,f.x,f.y);
      return JSON.stringify({dead:f.dead,react:f.reactCd,splash:10000-near.hp,burn:f.burnStacks});
    })()`);
    assert.deepEqual(detonate, { dead: true, react: 1.5, splash: 19.5, burn: 0 });
    seedFoe(env);
    const targets = j(env)(`(()=>{
      const one=spellTargets(CDEFS.sp_magicmissile,P.x,P.y).length;foes[0].x=P.x+20;rebuildFoeGrid();
      return JSON.stringify({one,far:spellTargets(CDEFS.sp_magicmissile,P.x,P.y).length});
    })()`);
    assert.deepEqual(targets, { one: 1, far: 0 });
  }
  { // R8_shields_surge_and_audio
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();P.cls='mage';P.maxEn=200;P.en=100;P.shield=0;P.dashCd=1;P.stacks={t_regenshield:1};S.mode='play';
      DECK.hand=[mkCard('surge')];DECK.draw=[];DECK.discard=[];playCard(DECK.hand[0].uid,P.x,P.y);
      const surge={en:P.en,shield:P.shield,dash:P.dashCd};
      P.hp=P.maxHp=100;P.hp=100;P.ifr=0;damagePlayer(20);const absorb={hp:P.hp,shield:P.shield};
      P.shield=0;P.stacks={t_manashield:1};P.en=39;P.hp=10;P.ifr=0;damagePlayer(100);const low=P.downed;
      P.downed=false;P.en=200;P.hp=10;P.ifr=0;damagePlayer(100);const guard={hp:P.hp,en:P.en,downed:P.downed};
      return JSON.stringify({surge,absorb,low,guard});
    })()`);
    assert.deepEqual([out.surge, out.absorb, out.low, out.guard], [{ en: 200, shield: 30, dash: 0 }, { hp: 100, shield: 10 }, true, { hp: 10, en: 0, downed: false }]);
  }
});

testCase('R9_codex', () => {
  { // R9_codex_progress
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();const bad=[];
      for(const e of CODEX)try{const s=e.stats?e.stats():[];if(!Array.isArray(s))bad.push(e.id);}catch(err){bad.push(e.id)}
      for(const id of Object.keys(FOES))save.seen.foe[id]=1;
      for(const b of BLESSINGS)save.seen.card[b.id]=1;
      for(const id of CARD_IDS)save.seen.play[id]=1;
      for(const id of ALL_SIGIL_IDS)save.seen.sigil[id]=1;
      save.seen.play.unknown=1;const full=cxSeenCount();cxRenderList();const label=document.getElementById('cxCount').textContent;
      save.seen.play={};S.day=2;S.mode='dawn';S.dawnStep=0;S.dawnCards=['wall','class_mage','rain'];pickDawn(1);
      return JSON.stringify({bad,full,label,classSeen:save.seen.play.class_mage,played:S.stats.played,track:Object.keys(FOES).length+BLESSINGS.length+CARD_IDS.length+ALL_SIGIL_IDS.length});
    })()`);
    assert.deepEqual(out.bad, []);
    assert.equal(out.full, out.track);
    assert.ok(out.label.includes(`${out.track}/${out.track}`));
    assert.equal(out.classSeen, 1);
    assert.equal(out.played, 1);
  }
  { // R10_hand_keys_and_hud
    const env = makeEnv();
    env.run(`initRun();S.mode='play';DECK.hand=[];for(let i=0;i<12;i++)DECK.hand.push(mkCard('wall'));renderHand()`);
    const press = key => env.winL.keydown[0]({ key, preventDefault() {}, repeat: false, target: {} });
    press('-');
    assert.equal(env.run('S.aimUid'), env.run('DECK.hand[10].uid'));
    press('=');
    assert.equal(env.run('S.aimUid'), env.run('DECK.hand[11].uid'));
    const out = j(env)(`(()=>{
      S.mode='play';P.cls=null;P.en=100;syncHUD();const non={label:UI.enLabel.textContent,text:UI.enTxt.textContent};
      P.cls='mage';P.maxEn=200;P.en=200;P.maxHp=60;P.hp=60;P.shield=20;syncHUD();
      return JSON.stringify({non,label:UI.enLabel.textContent,text:UI.enTxt.textContent,name:UI.ppName.textContent,
        shield:UI.shieldBar.style.display,shieldTxt:UI.shieldTxt.textContent,keys:HAND_KEYS});
    })()`);
    assert.deepEqual(out.non, { label: '雾能', text: '100' });
    assert.deepEqual([out.label, out.text], ['法力', '200/200']);
    assert.ok(out.name.includes('法师'));
    assert.notEqual(out.shield, 'none');
    assert.equal(String(out.shieldTxt), '20');
    assert.equal(out.keys, '1234567890-=');
  }
  { // R11_non_mage_burst_and_manawell
    const env = makeEnv();
    env.run(`initRun();S.mode='play';S.phase='day';P.en=100;P.crit=0;P.stacks={};`);
    seedFoe(env);
    const spell = j(env)(`(()=>{
      DECK.hand=[mkCard('sp_emberburst')];DECK.draw=[];DECK.discard=[];
      playCard(DECK.hand[0].uid,P.x+1,P.y);
      return JSON.stringify({en:P.en,dmg:10000-foes[0].hp,burn:foes[0].burnStacks,react:foes[0].reactCd||0});
    })()`);
    assert.deepEqual(spell, { en: 70, dmg: 30, burn: 2, react: 0 });
    const well = j(env)(`(()=>{
      initRun();P.cls='mage';P.maxEn=200;P.en=0;P.regen=1;P.stacks={};builds.length=0;res.wood=99;res.stone=99;res.crys=99;
      for(let i=0;i<3;i++)builds.push({type:'manawell',x:P.x+i*.6,y:P.y,hp:80,max:80,r:.4,cd:0,pulse:0,flash:0});
      const cap=placeCheck(CDEFS.manawell,P.x+1,P.y).msg;const pool=!poolIds().includes('manawell');
      builds.length=0;builds.push({type:'manawell',x:P.x,y:P.y,hp:80,max:80,r:.4,cd:0,pulse:0,flash:0});updateBuilds(1);
      S.phase='night';return JSON.stringify({cap,pool,en:P.en,night:placeCheck(CDEFS.manawell,P.x+1,P.y).msg});
    })()`);
    assert.deepEqual(well, { cap: '法力之井已达上限', pool: true, en: 3, night: '夜晚仅可使用瞬发牌' });
  }
  { // R12_combat_targeting
    const env = makeEnv();
    const out = j(env)(`(()=>{
      initRun();S.mode='play';S.phase='night';P.x=10;P.y=10;P.ifr=0;P.hp=100;core.x=20;core.y=20;core.hp=600;
      foes.length=0;foes.push({type:'spitter',x:21.5,y:20,hp:100,max:100,spd:1.8,dmg:8,r:.3,xp:7,coreDmg:8,
        atkCd:0,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:21.5,py:20,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});rebuildFoeGrid();
      const hp0=P.hp,core0=core.hp;updateFoes(.016);const ranged={hp:P.hp,core:core.hp};
      foes.length=0;
      return JSON.stringify({hp0,core0,ranged});
    })()`);
    assert.equal(out.ranged.hp, out.hp0);
    assert.ok(out.ranged.core < out.core0);
    seedFoe(env, .5, .5);
    env.run(`shots.length=0;shots.push({x:P.x-.8,y:P.y+.5,vx:24,vy:0,type:'arrow',dmg:9,life:1,z:22})`);
    const hp0 = env.run('foes[0].hp');
    env.run('updateShots(1/15)');
    assert.ok(env.run('foes[0].hp') < hp0);
  }
});

testCase('R15_weapon', () => {
  { // R15_weapon_data_pool_and_save
    const env = makeEnv({ storage: [['arkmist_v3', JSON.stringify({ weapon: 'frost' })]] });
    const out = j(env)(`(()=>{
      initRun();
      return JSON.stringify({
        ids:WEAPON_IDS,arts:WEAPON_IDS.map(id=>WEAPONS[id].art),save:save.weapon,player:P.weapon,
        mapped:WEAPON_IDS.every(id=>!WEAPONS[id].spell||CDEFS[WEAPONS[id].spell]),
        oldInPool:poolIds().some(id=>CDEFS[id].weaponAttack),
        burstInPool:poolIds().includes('sp_emberburst'),
        oldCard:mkCard('sp_fireball'),unknownCard:mkCard('unknown'),
        fallback:[normalizeWeaponId('constructor'),normalizeWeaponId(undefined),normalizeWeaponId('arcane')]
      });
    })()`);
    assert.deepEqual([out.ids, out.save, out.player, out.mapped, out.oldInPool, out.burstInPool, out.oldCard, out.unknownCard, out.fallback],
      [['sword', 'flame', 'frost', 'arcane'], 'frost', 'frost', true, false, true, null, null, ['sword', 'sword', 'arcane']]);
    for (const art of out.arts) assert.ok(fs.existsSync(path.join(ROOT, art)), art);

    const bad = makeEnv({ storage: [['arkmist_v3', JSON.stringify({ weapon: 'constructor' })]] });
    assert.equal(bad.run('save.weapon'), 'sword');
    assert.equal(bad.run('P.weapon'), 'sword');
  }
  { // R16_weapon_auto_attacks
    const env = makeEnv();
    // 第三列是开局只装一张刻印时的冷却：一轮仅一发，按该卡延迟 + 充能。
    const expected = {
      sword: [12, 12, .42],
      flame: [20, 20, .95 + 1.05],
      frost: [11, 11, .80 + .88],
      arcane: [10, 0, .42 + .46]
    };
    const weaponIds = env.run('WEAPON_IDS');
    for (const id of weaponIds) {
      env.run(`initRun();S.mode='play';P.weapon='${id}';
        P.sigils=[...(weaponDef(P.weapon).startSigils||[])].map(mkCard);P.sigCast=0;
        P.dmg=TUNE.player.baseDmg;P.range=TUNE.player.baseRange;
        P.crit=0;P.atkCd=0;P.wave=0;P.cls='mage';P.maxEn=200;P.en=137;P.spellCd=.4;
        P.stacks={t_resonance:1,t_arccharge:1,t_storm:1};P.resoElem='fire';P.resoN=2;P.arcCharge=3;P.stormCount=4;P.charge=5;P.shield=6;
        res.wood=31;res.stone=17;res.crys=9;DECK.hand=[mkCard('wall')];DECK.draw=[mkCard('tower')];DECK.discard=[mkCard('rain')];
        S.stats.played=3;nodes.length=0;foes.length=0;shots.length=0;`);
      const d = id === 'sword' ? 1.1 : 3;
      seedFoe(env, d, 0);
      env.run(`foes.push({...foes[0],x:P.x+${d + .3},y:P.y,hp:10000,max:10000,dead:false});rebuildFoeGrid();`);
      const got = j(env)(`(()=>{
        const before=JSON.stringify({en:P.en,res,hand:DECK.hand.length,draw:DECK.draw.length,discard:DECK.discard.length,
          played:S.stats.played,spellCd:P.spellCd,reso:P.resoN,arc:P.arcCharge,storm:P.stormCount,charge:P.charge,shield:P.shield});
        autoAttack();
        if(P.weapon==='sword'){for(let i=0;i<30;i++){S.combatT+=.02;updateMelee(.02);};resetMelee();}
        const after=JSON.stringify({en:P.en,res,hand:DECK.hand.length,draw:DECK.draw.length,discard:DECK.discard.length,
          played:S.stats.played,spellCd:P.spellCd,reso:P.resoN,arc:P.arcCharge,storm:P.stormCount,charge:P.charge,shield:P.shield});
        const first=foes[0];
        return JSON.stringify({dmg:[10000-first.hp,10000-foes[1].hp],cd:P.atkCd,economy:before===after,
          status:{burn:first.burnStacks||0,chill:first.chillStacks||0,mark:first.markT||0}});
      })()`);
      const [first,second,interval] = expected[id];
      assert.deepEqual([got.dmg, got.cd, got.economy], [[first,second], interval, true]);
      if (id === 'flame') assert.equal(got.status.burn, 2);
      if (id === 'frost') {
        assert.equal(got.status.chill, 2);
        assert.equal(env.run('foeSlowMult(foes[0])'), .76);
      }
      if (id === 'arcane') assert.equal(got.status.mark, 4);

      const gathering = j(env)(`(()=>{
        // The node is closer, in range and behind the player; an in-range foe wins.
        const n={type:'rock',x:P.x-.8,y:P.y,hp:4,alive:true,shake:0};
        const meleeAtk=()=>{resetMelee();MELEE.combo=0;MELEE.lastAtk=-9;autoAttack();for(let i=0;i<30;i++){S.combatT+=.02;updateMelee(.02);};};
        nodes.push(n);P.atkCd=0;meleeAtk();const withFoe=n.hp;
        foes.forEach(f=>{f.x=P.x+20;});rebuildFoeGrid();P.atkCd=0;meleeAtk();
        const cd=P.atkCd;meleeAtk();const after=n.hp;
        n.x=P.x+20;P.atkCd=0;meleeAtk();
        return JSON.stringify({withFoe,after,cd,noTarget:P.atkCd});
      })()`);
      assert.deepEqual(gathering, {withFoe:4,after:3,cd:interval,noTarget:0}, id);
    }

    env.run(`initRun();P.weapon='sword';P.atkCd=0;P.wave=1;foes.length=0;nodes.length=0;shots.length=0;`);
    seedFoe(env, .8, 0);
    env.run(`resetMelee();MELEE.combo=0;MELEE.lastAtk=-9;autoAttack();for(let i=0;i<30;i++){S.combatT+=.02;updateMelee(.02);};`);
    assert.ok(env.run(`shots.some(s=>s.type==='wave')`));

    env.run(`initRun();P.weapon='flame';P.sigils=[mkCard('sig_flame')];P.atkCd=0;P.range=TUNE.player.baseRange*1.18;foes.length=0;nodes.length=0;`);
    seedFoe(env, 8, 0);
    env.run('autoAttack()');
    assert.ok(env.run('10000-foes[0].hp') > 0);

    // 法杖空槽停火：无法术刻印时不造成伤害也不进入冷却
    env.run(`initRun();S.mode='play';P.weapon='flame';P.sigils=[];P.atkCd=0;foes.length=0;nodes.length=0;`);
    seedFoe(env, 1, 0);
    assert.equal(j(env)(`(()=>{const hp=foes[0].hp;autoAttack();return foes[0].hp===hp&&P.atkCd===0;})()`), true);
  }
  { // R17_weapon_snapshot_picker_and_hud
    const env = makeEnv();
    const roundtrip = j(env)(`(()=>{
      const ids=WEAPON_IDS.map(id=>{save.weapon=id;initRun();S.mode='play';const snap=captureSnapshot();
        save.weapon='sword';initRun();restoreSnapshot(snap);return P.weapon;});
      save.weapon='arcane';initRun();const snap=captureSnapshot();delete snap.P.weapon;initRun();restoreSnapshot(snap);
      return JSON.stringify({ids,missing:P.weapon});
    })()`);
    assert.deepEqual(roundtrip.ids, ['sword', 'flame', 'frost', 'arcane']);
    assert.equal(roundtrip.missing, 'sword');

    env.run(`save.weapon='sword';initRun();openPrep();`);
    const before = env.run('localStorage.getItem(SAVE_KEY)');
    env.run('openWeaponPicker()');
    assert.equal(env.run('S.mode'), 'prep');
    assert.equal(env.run("$('weaponDrop').classList.contains('show')"), true);
    env.run("selectWeaponDraft('frost')");
    assert.equal(env.run('localStorage.getItem(SAVE_KEY)'), before);
    assert.equal(env.run('save.weapon'), 'sword');
    env.run('openWeaponPicker()'); // 再点「收起」取消，不落定
    assert.equal(env.run('weaponPicker'), null);
    assert.equal(env.run('save.weapon'), 'sword');

    // 点击武器卡直接落定：写档、刷新准备页、收起面板
    env.run('openWeaponPicker()');
    let cards = env.ids.get('weaponGrid').children;
    cards[1]._listeners.click[0]();
    assert.equal(env.run('save.weapon'), 'flame');
    assert.equal(JSON.parse(env.run('localStorage.getItem(SAVE_KEY)')).weapon, 'flame');
    assert.equal(env.ids.get('prepWeaponName').textContent, '火焰法杖');
    assert.equal(env.run('weaponPicker'), null);
    assert.equal(env.run("$('weaponDrop').classList.contains('show')"), false);

    env.run('openWeaponPicker()');
    const press = (key, shiftKey = false) => {
      let prevented = false;
      env.winL.keydown[0]({ key, shiftKey, preventDefault() { prevented = true; } });
      return prevented;
    };
    assert.equal(press('1'), true);
    assert.equal(env.run('save.weapon'), 'sword'); // 数字键与点击一致，直接落定
    assert.equal(env.run('weaponPicker'), null);

    env.run('openWeaponPicker()');
    assert.equal(press('ArrowRight'), true);
    assert.equal(env.run('weaponPicker.draft'), 'flame');
    assert.equal(env.run('save.weapon'), 'sword'); // 方向键只预览，Enter/点击才落定

    const document = env.ctx.document;
    cards = env.ids.get('weaponGrid').children; // 预览后卡片已重建
    env.ids.get('weaponDrop').querySelectorAll = () => cards;
    cards.forEach(c => { c.focus = () => { document.activeElement = c; }; });
    document.activeElement = cards[1];
    assert.equal(press('Tab'), false);
    assert.equal(press('Tab', true), false);
    document.activeElement = cards[0];
    assert.equal(press('Tab', true), true);
    assert.equal(document.activeElement, cards[3]);
    assert.equal(press('Tab'), true);
    assert.equal(document.activeElement, cards[0]);

    assert.equal(press('3'), true);
    assert.equal(env.run('save.weapon'), 'frost');
    assert.equal(env.run('weaponPicker'), null);
    env.run('openWeaponPicker()');
    assert.equal(press('Escape'), true);
    assert.equal(env.run('weaponPicker'), null);
    assert.equal(env.run('S.mode'), 'prep');
    env.run('openWeaponPicker();beginRun();');
    assert.equal(env.run('S.mode'), 'prep');
    env.run('cancelWeaponPicker()');

    const hud = j(env)(`(()=>{
      S.mode='play';const names=[];
      for(const id of WEAPON_IDS){P.weapon=id;syncHUD();names.push(UI.weaponName.textContent);}
      return JSON.stringify(names);
    })()`);
    assert.deepEqual(hud, ['剑', '火焰法杖', '冰法杖', '奥术法杖']);
  }
  { // R18_spell_weapons_skip_mage_transform
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const rows=[];
      for(const id of ['flame','frost','arcane']){
        save.weapon=id;initRun();S.day=2;
        const cards=['wall','rain','spring'];injectClassCard(cards);
        const before={cls:P.cls,mage:isMage(),maxHp:P.maxHp,hp:P.hp,maxEn:P.maxEn,en:P.en,regen:P.enRegenFlat,deckMax:DECK.max,cap:handCap()};
        const transformed=becomeMage();
        const rnd=Math.random;Math.random=()=>0;P.aff.fire=20;
        const coreCards=['wall','rain','spring'];injectCoreCards(coreCards);Math.random=rnd;
        rollDawnBless();const pool=poolIds();
        rows.push({id,cards,transformed,before,after:{cls:P.cls,mage:isMage(),maxHp:P.maxHp,hp:P.hp,maxEn:P.maxEn,en:P.en,
          regen:P.enRegenFlat,deckMax:DECK.max,cap:handCap()},core:coreCards.some(x=>CDEFS[x]&&CDEFS[x].core),
          classInPool:pool.includes('class_mage'),wellInPool:pool.includes('manawell'),mageBless:S.dawnBless.some(b=>b.cls==='mage')});
      }
      save.weapon='sword';initRun();refreshPrep();const swordNote=$('prepMageNote').textContent;
      save.weapon='flame';refreshPrep();const spellNote=$('prepMageNote').textContent;
      const reaction=id=>{
        save.weapon=id;initRun();foes.length=0;
        const f={x:P.x,y:P.y,r:.3,hp:10000,max:10000,dead:false,flash:0,kx:0,ky:0,burnStacks:0,burnT:0,burnTick:0,
          chillStacks:0,chillT:0,freezeT:0,markT:0,shockT:0,lastElem:'frost',lastElemT:S.combatT,reactCd:0};
        foes.push(f);rebuildFoeGrid();applyElement(f,'fire',2);return f.reactCd||0;
      };
      return JSON.stringify({rows,swordNote,spellNote,staffReaction:reaction('flame'),swordReaction:reaction('sword')});
    })()`);
    for (const row of out.rows) {
      assert.deepEqual([row.cards, row.transformed, row.after], [['wall', 'rain', 'spring'], false, row.before]);
      assert.equal(row.before.mage, false, row.id);
      assert.deepEqual([row.before.maxEn, row.before.regen, row.before.deckMax, row.before.cap], [100, 14, 5, 10], row.id);
      assert.deepEqual([row.core, row.classInPool, row.wellInPool, row.mageBless], [true, false, false, false]);
    }
    assert.match(out.swordNote, /转职/);
    assert.match(out.spellNote, /无需转职/);
    assert.notEqual(out.swordNote, out.spellNote);
    assert.equal(out.staffReaction, 1.5);
    assert.equal(out.swordReaction, 0);

    const waveOffers = j(env)(`(()=>{
      const offered=()=>{rollDawnBless();return S.dawnBless.some(b=>b.id==='wave');};
      const fillOtherBlessings=()=>{
        S.endless=true;
        P.stacks=Object.fromEntries(BLESSINGS.filter(b=>b.id!=='wave').map(b=>[b.id,b.max||8]));
      };
      const byWeapon=Object.fromEntries(WEAPON_IDS.map(id=>{
        save.weapon=id;initRun();fillOtherBlessings();return [id,offered()];
      }));
      save.weapon='sword';initRun();becomeMage();fillOtherBlessings();
      const asMage=offered();P.stacks.wave=2;
      return JSON.stringify({byWeapon,asMage,atCap:offered()});
    })()`);
    assert.deepEqual(waveOffers, {
      byWeapon: { sword: true, flame: false, frost: false, arcane: false }, asMage: true, atCap: false
    });
  }
});

testCase('R19_fx', () => {
  { // R19_fx_degradation_contract
    const scenario = `(()=>{
      save.weapon='sword';initRun();S.mode='play';S.phase='day';
      P.cls=null;P.crit=0;P.stacks={t_fusion:1};P.en=200;P.maxEn=200;
      res.wood=99;res.stone=99;res.crys=99;foes.length=0;shots.length=0;
      let bx=P.x+1,by=P.y;
      for(let i=0;i<16;i++){const a=i/16*6.283185;const x=P.x+Math.cos(a)*1.6,y=P.y+Math.sin(a)*1.6;
        if(walk(x,y)&&dist(x,y,P.x,P.y)>1&&!nodes.some(n=>n.alive&&dist(n.x,n.y,x,y)<.9)){bx=x;by=y;break;}}
      const play=id=>{DECK.hand=[mkCard(id)];DECK.draw=[];DECK.discard=[];return playCard(DECK.hand[0].uid,id==='wall'?bx:P.x+1,id==='wall'?by:P.y);};
      play('wall');play('expand');play('rain');play('spring');play('mend');play('ward');play('tactic');play('surge');
      const sv=mkCard('salvage5'),tw=mkCard('wall');DECK.hand=[sv,tw];trySalvageFuse(sv,tw);
      becomeMage();
      const mkFoe=()=>({type:'crawler',x:P.x+1,y:P.y,r:.3,hp:10000,max:10000,spd:0,dmg:6,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:P.x+1,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1,
        burnStacks:0,burnT:0,burnTick:0,chillStacks:0,chillT:0,freezeT:0,markT:0,shockT:0,lastElem:null,lastElemT:-99,reactCd:0});
      foes.push(mkFoe());rebuildFoeGrid();
      castSpell(CDEFS.sp_emberburst,P.x+1,P.y);
      const f=foes[0];f.hp=f.max=26;f.burnStacks=5;f.burnT=4;f.lastElem='frost';f.lastElemT=S.combatT;f.reactCd=0;
      castSpell(CDEFS.sp_flamedetonate,f.x,f.y);
      foes.length=0;foes.push(mkFoe());rebuildFoeGrid();
      triggerElementStorm();
      const g=foes[0];g.lastElem='frost';g.lastElemT=S.combatT;g.reactCd=0;applyElement(g,'fire',2);
      g.lastElem='fire';g.lastElemT=S.combatT;g.reactCd=0;applyElement(g,'arcane',1);
      render();
      return JSON.stringify({
        calls:typeof FX==='undefined'?[]:FX.calls,
        state:{en:P.en,hp:Math.round(P.hp*1000),wood:res.wood,stone:res.stone,crys:res.crys,
          hand:DECK.hand.map(c=>c.id),draw:DECK.draw.length,discard:DECK.discard.map(c=>c.id),
          played:S.stats.played,builds:builds.length,max:DECK.max,dmg:Math.round((10000-foes[0].hp)*1000)}
      });
    })()`;
    const stub = on => `FX={on:${on},calls:[],clear(){this.calls.push('clear')},frame(){this.calls.push('frame')},` +
      `cast(id){this.calls.push('cast:'+id)},spell(){this.calls.push('spell')},detonate(){this.calls.push('detonate')},` +
      `reaction(x,y,k){this.calls.push('reaction:'+k)},storm(){this.calls.push('storm')},becomeMage(){this.calls.push('mage')}}`;
    const run = on => { const env = makeEnv(); if (on !== undefined) env.run(stub(on)); return j(env)(scenario); };
    const none = run(undefined), off = run(false), on = run(true);
    // 特效只走 FX 层：无论后端是否就绪，调用一律发出，由 FX 内部保护决定是否渲染。
    // 旧契约「FX 关闭时不调用、改走 Canvas 2D 回退」已随回退路径一并移除。
    const need = ['clear','cast:wall','cast:expand','cast:rain','cast:spring','cast:mend','cast:ward','cast:tactic',
      'cast:surge','cast:salvage','mage','spell','detonate','storm','reaction:steam','reaction:reso','frame'];
    for (const k of need) {
      assert.ok(off.calls.includes(k), 'off:' + k);
      assert.ok(on.calls.includes(k), 'on:' + k);
    }
    assert.deepEqual(none.state, off.state);
    assert.deepEqual(none.state, on.state);
  }
  { // R20_fire_spread_and_tree_yield
    const env = makeEnv();
    env.run(`save.weapon='flame';initRun();S.mode='play';P.crit=0;nodes.length=0;`);
    seedFoe(env, 3, 0);
    const out = j(env)(`(()=>{
      for(const dx of [4.4,5.65,6.9])foes.push({...foes[0],x:P.x+dx});
      rebuildFoeGrid();
      const tree=(dy,type='tree')=>({type,x:P.x+4.4,y:P.y+dy,hp:3,max:3,alive:true,shake:0});
      const near=tree(1.2),next=tree(2.4),rock=tree(1.2,'rock');
      nodes.push(near,next,rock);
      autoAttack();
      const burn=foes.map(f=>f.burnStacks||0),damage=foes.map(f=>10000-f.hp);
      const burning=nodes.map(n=>n.burnHits||0);
      updateBurningTrees(.3);
      P.atkCd=0;autoAttack(); // Renewed attacks cannot reset the existing tree timer.
      updateBurningTrees(.3);const firstTick=near.hp;
      updateBurningTrees(.6);updateBurningTrees(.6);
      const drops=()=>picks.filter(p=>p.type==='wood').reduce((sum,p)=>sum+p.amt,0);
      const wood=drops();updateBurningTrees(2);
      return JSON.stringify({burn,damage,burning,firstTick,alive:near.alive,nextHp:next.hp,rockHp:rock.hp,wood,woodLater:drops()});
    })()`);
    assert.deepEqual([out.burn, out.damage, out.burning], [[2,2,1,0], [20,20,0,0], [3,0,0]]);
    assert.deepEqual([out.firstTick,out.alive,out.nextHp,out.rockHp], [2,false,3,3]);
    assert.ok(out.wood >= 4 && out.wood <= 6);
    assert.equal(out.woodLater, out.wood);
    env.run(`foes.length=0;rebuildFoeGrid();nodes.length=0;P.atkCd=0;
      nodes.push({type:'tree',x:P.x+2,y:P.y,hp:3,alive:true},{type:'tree',x:P.x+3,y:P.y,hp:3,alive:true});autoAttack();`);
    assert.deepEqual(j(env)('JSON.stringify(nodes.map(n=>[n.hp,n.burnHits]))'), [[2,3],[3,3]]);
  }
});

testCase('R22_weapon', () => {
  { // R22_weapon_slots_and_sigils
    const env = makeEnv();
    // 1) 槽位数按武器登记：剑 3 槽，法杖 6 槽
    const slots = j(env)(`JSON.stringify(Object.fromEntries(WEAPON_IDS.map(id=>[id,WEAPONS[id].slots])))`);
    assert.deepEqual(slots, {sword:3,flame:6,frost:6,arcane:6});
    // 2) 刻印表六件（数值三 + 多重三），文案由数值派生
    const defs = j(env)(`JSON.stringify(SIGIL_IDS.map(id=>({id,n:SIGILS[id].n,d:sigilDesc(id)})))`);
    assert.equal(defs.length, 6);
    assert.deepEqual(defs.map(x=>x.id), ['keen','swift','echo','burst','scatter','trident']);
    const live = j(env)(`(()=>{
      const before=sigilDesc('keen');
      SIGILS.keen.dmg=.5;const after=sigilDesc('keen');
      SIGILS.keen.dmg=.2;
      return JSON.stringify({before,after});
    })()`);
    assert.notEqual(live.before, live.after);
    assert.ok(live.after.includes('50%'));

    // 3) 效果只作用于武器攻击，不影响法术牌
    const combat = j(env)(`(()=>{
      const setup=(w,sigils)=>{
        save.weapon=w;initRun();S.mode='play';
        P.dmg=TUNE.player.baseDmg;P.atkCd=0;P.crit=0;P.wave=0;P.cls='mage';P.maxEn=200;P.en=137;P.spellCd=.4;
        P.stacks={};P.sigils=sigils.map(mkCard);P.sigCast=0;
        foes.length=0;nodes.length=0;shots.length=0;slashes.length=0;
      };
      const foe=()=>{foes.push({type:'crawler',x:P.x+1.1,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:P.x+1.1,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
        rebuildFoeGrid();};
      const r0=Math.random;
      const meleeAtk=()=>{resetMelee();MELEE.combo=0;MELEE.lastAtk=-9;autoAttack();for(let i=0;i<30;i++){S.combatT+=.02;updateMelee(.02);};resetMelee();};
      setup('sword',[]);foe();Math.random=()=>0;meleeAtk();const swordPlain=10000-foes[0].hp;
      setup('sword',['keen','keen']);foe();Math.random=()=>0;meleeAtk();const swordKeen=10000-foes[0].hp;
      setup('flame',['sig_flame']);foe();Math.random=()=>0;autoAttack();const flamePlain=10000-foes[0].hp;
      setup('flame',['sig_flame','keen','keen']);foe();Math.random=()=>0;autoAttack();const flameKeen=10000-foes[0].hp;
      setup('sword',['echo']);foe();Math.random=()=>0;meleeAtk();const echoDmg=10000-foes[0].hp;const echoSlashes=slashes.length;
      setup('sword',['swift','swift']);const cdSwift=weaponAttackInterval();
      setup('sword',[]);const cdPlain=weaponAttackInterval();
      Math.random=r0;
      return JSON.stringify({swordPlain,swordKeen,flamePlain,flameKeen,echoDmg,echoSlashes,cdSwift,cdPlain});
    })()`);
    assert.equal(combat.swordPlain, 12);
    assert.ok(Math.abs(combat.swordKeen - 12*1.44) < 1e-6);
    assert.equal(combat.flamePlain, 20);
    assert.ok(Math.abs(combat.flameKeen - 20*1.44) < 1e-6);
    assert.equal(combat.echoDmg, 24);
    assert.ok(combat.echoDmg > combat.swordPlain, '回响刻印提升近战伤害');
    assert.ok(Math.abs(combat.cdPlain - .42) < 1e-9);
    assert.ok(combat.cdSwift < combat.cdPlain);

    // 4) 刻印链路：开局实体卡直接入槽 → 卸下回手牌 → 放入任意槽位 → 槽间移动/交换 → 守恒 → 轮发
    const cycle = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';UI.toasts.innerHTML='';
      const cap=weaponDef(P.weapon).slots;
      const start=P.sigils[0]&&P.sigils[0].id==='sig_flame';
      const noDup=!DECK.hand.some(c=>c.id==='sig_flame')&&!DECK.draw.some(c=>c.id==='sig_flame');
      const total=()=>DECK.hand.length+DECK.draw.length+DECK.discard.length+P.sigils.filter(Boolean).length;
      const before=total();
      const off=unfillSlot(0),back=DECK.hand.some(c=>c.id==='sig_flame');
      const uid=DECK.hand.find(c=>c.id==='sig_flame').uid;
      const on=engraveCard(uid,4);
      const slot=!!P.sigils[4]&&P.sigils[4].id==='sig_flame'&&!P.sigils[0];
      const conserved=total()===before&&!DECK.hand.some(c=>c.id==='sig_flame');
      const moved=moveSlotCard(4,1),afterMove=!P.sigils[4]&&P.sigils[1].id==='sig_flame';
      const swapped=moveSlotCard(1,0),afterSwap=P.sigils[0].id==='sig_flame'&&!P.sigils[1];
      const ids=['keen','sig_flame','sig_frost'];
      P.sigils=Array.from({length:cap},(_,i)=>ids[i]?mkCard(ids[i]):null);P.sigCast=0;
      const order=[];for(let i=0;i<3;i++)order.push(nextWeaponSpell().id);
      return JSON.stringify({start,noDup,off,back,on,slot,conserved,moved,afterMove,swapped,afterSwap,order});
    })()`);
    assert.deepEqual(cycle, {start:true,noDup:true,off:true,back:true,on:true,slot:true,conserved:true,
      moved:true,afterMove:true,swapped:true,afterSwap:true,
      order:['sig_flame','sig_frost','sig_flame']});

    // 5) 存档往返保留卡对象与空位（uid + id + 槽位索引）
    const roundtrip = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';
      const ids=['keen','sig_flame'];
      P.sigils=Array.from({length:weaponDef(P.weapon).slots},(_,i)=>ids[i]?mkCard(ids[i]):null);
      const snap=captureSnapshot();
      P.sigils=[];
      restoreSnapshot(JSON.parse(JSON.stringify(snap)));
      return JSON.stringify({sigils:P.sigils.map(c=>c?c.id:null),snapIds:snap.P.sigils.map(c=>c?c.id:null)});
    })()`);
    assert.deepEqual(roundtrip.sigils, ['keen','sig_flame',null,null,null,null]);
    assert.deepEqual(roundtrip.snapIds, ['keen','sig_flame',null,null,null,null]);
  }
  { // R23_codex_sigil_and_seen_source
    const env = makeEnv();
    // 1) 图鉴刻印条目由全部刻印卡派生：给 CDEFS 标 sigil 即自动收录，无需改图鉴
    const derived = j(env)(`(()=>{
      const ids=ALL_SIGIL_IDS;
      const entries=CODEX.filter(x=>x.cat==='sigil');
      const metaOk=ids.every(id=>{
        const e=CODEX.find(x=>x.id==='s_'+id),m=sigilMeta(id);
        return e&&e.name===m.n&&e.icon===m.icon&&e.color===m.color;
      });
      const descOk=ids.every(id=>{
        const e=CODEX.find(x=>x.id==='s_'+id);
        return e.stats().some(x=>x[0]==='效果'&&x[1]===sigilDesc(id));
      });
      const before=CODEX.find(x=>x.id==='s_keen').stats().find(x=>x[0]==='效果')[1];
      SIGILS.keen.dmg=.5;
      const after=CODEX.find(x=>x.id==='s_keen').stats().find(x=>x[0]==='效果')[1];
      SIGILS.keen.dmg=.2;
      return JSON.stringify({ids,count:entries.length,metaOk,descOk,before,after,
        catOk:CX_CATS.some(c=>c.id==='sigil'),
        inSigil:entries.every(e=>e.cat==='sigil'),
        dual:ids.includes('siphon')&&ids.includes('sp_emberburst')&&ids.includes('sig_flame'),
        noExtra:ids.every(id=>isSigilId(id))});
    })()`);
    assert.equal(derived.count, derived.ids.length);
    assert.ok(derived.metaOk && derived.descOk && derived.catOk && derived.inSigil);
    assert.ok(derived.dual, '双形态与法术刻印都自动进刻印页');
    assert.ok(derived.noExtra, '刻印页名单里的每一项都是刻印');
    assert.notEqual(derived.before, derived.after);
    assert.ok(derived.after.includes('50%'));

    // 2) 黎明条目文案与实际流程一致：三步
    const dawn = j(env)(`(()=>{
      const e=CODEX.find(x=>x.id==='dawn');
      return JSON.stringify({desc:e.desc,steps:e.desc.includes('两步'),
        pool:e.stats().find(x=>x[0]==='刻印卡')[1],count:ALL_SIGIL_IDS.length});
    })()`);
    assert.equal(dawn.steps, true);
    assert.ok(dawn.desc.includes('牌库'));
    assert.equal(dawn.pool, dawn.count+' 种');

    // 3) 武器条目带槽位
    const wp = j(env)(`(()=>{
      const e=CODEX.find(x=>x.id==='w_sword');
      return JSON.stringify({slot:e.stats().find(x=>x[0]==='刻印槽位')[1]});
    })()`);
    assert.equal(wp.slot, '3 格');

    // 4) seen 白名单单一来源：登记一次，初始化 / 校验 / 拷贝三处共用
    const seen = j(env)(`(()=>{
      const out={keys:SEEN_KEYS,init:Object.keys(save.seen)};
      bumpSeen('sigil','keen');
      out.after=JSON.parse(JSON.stringify(save.seen.sigil));
      out.defaults=SEEN_KEYS.every(k=>save.seen[k]&&typeof save.seen[k]==='object');
      return JSON.stringify(out);
    })()`);
    assert.deepEqual([seen.keys, seen.init, seen.after, seen.defaults],
      [['foe', 'build', 'card', 'play', 'sigil'], ['foe', 'build', 'card', 'play', 'sigil'], { keen: 1 }, true]);
  }
  { // R24_codex_tag_derivation_and_display
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const byId=id=>CODEX.find(e=>e.id===id);
      const cats=CX_CATS.map(c=>c.id),tagIds=CX_TAGS.map(t=>t.id);
      const listed=CARD_IDS.filter(id=>!CDEFS[id].sigilOnly);
      const cover=listed.every(id=>Array.isArray(byId('c_'+id).tags));
      const untagged=listed.filter(id=>!byId('c_'+id).tags.length);
      const s={kindling:byId('c_sp_kindling').tags,arcneedle:byId('c_sp_arcaneneedle').tags,
        mine:byId('c_mine').tags,tactic:byId('c_tactic').tags,wall:byId('c_wall').tags,
        flame:byId('w_flame').tags,sword:byId('w_sword').tags,keen:byId('s_keen').tags};
      const deadTag=tagIds.filter(t=>!CODEX.some(e=>(e.tags||[]).includes(t)));
      const unknown=[...new Set([].concat(...CODEX.map(e=>(e.tags||[]).filter(t=>!CX_TAG_BY_ID[t]))))];
      const dup=CODEX.filter(e=>new Set(e.tags||[]).size!==(e.tags||[]).length).map(e=>e.id);
      const ownW=CODEX.filter(e=>(e.tags||[]).includes('weapon')).length;
      const ownS=CODEX.filter(e=>(e.tags||[]).includes('sigil')).length;
      const tplInCodex=!!byId('c_sp_fireball');
      cxCat='all';cxQuery='';cxRenderList();
      const all=cxFiltered.length,labelAll=document.getElementById('cxCount').textContent;
      cxCat='card';cxRenderList();const cards=cxFiltered.length;
      cxCat='all';cxQuery='灼烧';cxRenderList();const hit=cxFiltered.length;cxQuery='';cxRenderList();
      cxSelect('w_flame',false);
      const etHtml=document.getElementById('cxEntryTags').innerHTML;
      const titleOn=document.getElementById('cxTagT').style.display;
      cxSelect('crawler',false);
      const etNone=document.getElementById('cxEntryTags').innerHTML;
      const titleOff=document.getElementById('cxTagT').style.display;
      cxSelect('w_flame',false);
      return JSON.stringify({cats,tagIds,cover,untagged,s,deadTag,ownW,ownS,wLen:WEAPON_IDS.length,sLen:SIGIL_IDS.length,
        allSigils:ALL_SIGIL_IDS.length,
        sigilCards:CARD_IDS.filter(id=>CDEFS[id].sigil).length,
        pureSigils:CARD_IDS.filter(id=>CDEFS[id].sigilOnly).length,
        tplInCodex,unknown,dup,all,cards,cardsLen:CARD_IDS.length,labelAll,hit,etHtml,titleOn,etNone,titleOff,
        badge:typeof byId('s_keen').badge,catOfSigil:byId('s_keen').cat,
        sigilCat:CODEX.filter(e=>e.cat==='sigil').length});
    })()`);
    // 1) 分类 9 项，刻印独立成类
    assert.deepEqual([out.cats, out.catOfSigil, out.badge], [['all', 'role', 'sigil', 'res', 'card', 'foe', 'bless', 'legacy', 'term'], 'sigil', 'function']);
    // 2) 18 个标签（16 能力 + 2 归属）、无重复、无死标签
    assert.equal(out.tagIds.length, 18);
    assert.equal(new Set(out.tagIds).size, 18);
    assert.deepEqual(out.deadTag, []);
    // 条目上的标签必须能在字典里查到，且同一标签不重复挂
    assert.deepEqual(out.unknown, []);
    assert.deepEqual(out.dup, []);
    // 归属标签：武器只命中武器；sigil 命中刻印页全部条目与卡牌页里的非纯刻印
    assert.equal(out.ownW, out.wLen);
    assert.equal(out.ownS, out.allSigils+out.sigilCards-out.pureSigils);
    // 3) 每张卡牌都挂了 tags（白名单与具体数量交给新牌体检）
    assert.equal(out.cover, true);
    // 4) 派生规则：单体优先于范围；元素/法力/范围/状态四条链路
    assert.ok(out.s.arcneedle.includes('single'));
    assert.ok(!out.s.arcneedle.includes('aoe'));
    assert.deepEqual(out.s.kindling, ['fire', 'spell', 'aoe', 'dot', 'sigil']);
    assert.deepEqual(out.s.arcneedle, ['arcane', 'spell', 'single', 'amp', 'sigil']);
    assert.deepEqual(out.s.mine, ['aoe', 'control']);
    assert.deepEqual(out.s.tactic, ['draw']);
    assert.deepEqual(out.s.wall, ['persist', 'guard']);
    // 5) 武器从模板派生并带归属标签、刻印三选一映射 + 归属
    assert.deepEqual(out.s.flame, ['spell', 'fire', 'aoe', 'dot', 'weapon']);
    assert.deepEqual(out.s.sword, ['melee', 'weapon']);
    assert.deepEqual(out.s.keen, ['amp', 'sigil']);
    // 6) 武器攻击模板不进图鉴
    assert.equal(out.tplInCodex, false);
    // 7) 标签只做展示，不再参与筛选：分类与搜索仍是唯二过滤条件
    assert.equal(out.cards, out.cardsLen-out.pureSigils);
    assert.equal(out.sigilCat, out.allSigils);
    assert.ok(!out.labelAll.includes('已选'));
    assert.ok(/收集 \d+\/\d+/.test(out.labelAll));
    assert.ok(out.hit > 0);
    // 8) 详情页标签：有标签才显示小节标题，无标签整块隐藏
    assert.equal((out.etHtml.match(/cxETag/g) || []).length, 5);
    assert.ok(out.etHtml.includes('持续伤害') && out.etHtml.includes('武器'));
    assert.deepEqual([out.titleOn, out.etNone, out.titleOff], ['', '', 'none']);
  }
});

testCase('R25_card', () => {
  { // R25_card_fusion_recipe_and_drag
    const env = makeEnv();
    // 1) 配方表完整性：产物卡存在、标 fuseOut、不进奖励池、不可再熔、查找对称
    const table = j(env)(`(()=>{
      const outs=FUSION_RECIPES.map(r=>r.out);
      const pairs=FUSION_RECIPES.map(r=>{
        const a=r.a||CARD_IDS.find(i=>CDEFS[i].elem===r.ea&&!CDEFS[i].fuseOut);
        const b=r.b||CARD_IDS.find(i=>CDEFS[i].elem===r.eb&&!CDEFS[i].fuseOut);
        return {a,b,ok:fusionOf(a,b)===r.out,back:fusionOf(b,a)===r.out};
      });
      return JSON.stringify({
        n:FUSION_RECIPES.length,
        missing:outs.filter(o=>!CDEFS[o]),
        notFuseOut:outs.filter(o=>!CDEFS[o].fuseOut),
        inPool:outs.filter(o=>poolIds().includes(o)),
        asym:pairs.filter(p=>!p.ok||!p.back).map(p=>p.a+'|'+p.b),
        chain:outs.filter(o=>CARD_IDS.some(i=>fusionOf(o,i)||fusionOf(i,o))),
        q:outs.map(o=>CDEFS[o].q),
        partner:fusionRecipesOf('ward').map(r=>r.name).sort()
      });
    })()`);
    assert.deepEqual([table.missing, table.notFuseOut, table.inPool, table.asym, table.chain, table.partner], [[], [], [], [], [], ['凝神']]);

    // 2) 熔铸执行：扣雾晶、两张源牌回弃牌堆、产物进当前手牌、同名其他副本不动、产物打出即消失
    const exec = j(env)(`(()=>{
      initRun();S.mode='play';
      const a=mkCard('ward'),b=mkCard('tactic'),spare=mkCard('tactic');
      DECK.hand=[a,b,spare];res.crys=50;res.wood=99;
      const before=res.crys,draw0=DECK.draw.length,disc0=DECK.discard.length;
      const ok=tryFuse(a.uid,b.uid);
      const fee=before-res.crys;
      const fused=DECK.hand.filter(c=>c.id==='fuse_focus');
      const discGain=DECK.discard.length-disc0;
      const drawSame=DECK.draw.length===draw0;
      const hand1=DECK.hand.map(c=>c.id);
      /* 产物打出即消失：先清空两堆，避免 fuse_focus 的 draw:2 把刚回库的源牌又抽回来 */
      DECK.draw=[];DECK.discard=[];
      const played=playCard(fused[0].uid,P.x,P.y);
      return JSON.stringify({ok,fee,feeDef:TUNE.fusion.crys,
        hand:hand1,spareKept:DECK.hand.some(c=>c.uid===spare.uid),
        srcGone:!DECK.hand.some(c=>c.uid===a.uid||c.uid===b.uid),
        discGain,drawSame,played,
        prodGone:!DECK.hand.some(c=>c.id==='fuse_focus'),
        prodNotInDiscard:!DECK.discard.some(c=>c.id==='fuse_focus'),
        q:CDEFS[fused[0].id].q,handDirty:S.handDirty});
    })()`);
    assert.deepEqual([exec.ok, exec.feeDef, exec.fee, exec.hand, exec.spareKept, exec.srcGone, exec.discGain, exec.drawSame, exec.played, exec.prodGone, exec.prodNotInDiscard, exec.q, exec.handDirty],
      [true, 5, 5, ['tactic', 'fuse_focus'], true, true, 2, true, true, true, true, 2, true]);

    // 3) 失败路径一律不改状态：非法配方 / 雾晶不足 / 拖到自己身上
    const bad = j(env)(`(()=>{
      initRun();S.mode='play';
      const a=mkCard('wall'),b=mkCard('wall');DECK.hand=[a,b];res.crys=99;
      const r1=tryFuse(a.uid,b.uid);
      const after1=[DECK.hand.length,res.crys];
      const c=mkCard('ward'),d=mkCard('tactic');DECK.hand=[c,d];res.crys=1;
      const r2=tryFuse(c.uid,d.uid);
      return JSON.stringify({r1,after1,r2,crys:res.crys,hand:DECK.hand.map(x=>x.id),self:tryFuse(c.uid,c.uid)});
    })()`);
    assert.deepEqual(bad, { r1: false, after1: [2, 99], r2: false, crys: 1, hand: ['ward', 'tactic'], self: false });

    // 4) 元素产物：一次施法同时挂两种元素状态（status2 复用 applyElement）
    const dual = j(env)(`(()=>{
      initRun();P.cls=null;P.weapon='sword';P.aff={fire:0,frost:0,arcane:0,lightning:0};
      foes.length=0;
      const f={type:'crawler',x:P.x+1,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        burnStacks:0,burnT:0,burnTick:0,chillStacks:0,chillT:0,freezeT:0,markT:0,shockT:0,
        lastElem:null,lastElemT:-99,reactCd:0};
      foes.push(f);rebuildFoeGrid();
      castSpell(CDEFS.fuse_steam,f.x,f.y);
      return JSON.stringify({dmg:10000-f.hp,burn:f.burnStacks,chill:f.chillStacks});
    })()`);
    assert.ok(dual.dmg > 0);
    assert.equal(dual.burn, 2);
    assert.equal(dual.chill, 2);

    // 5) 图鉴：品质行 / 第二状态行 / 第二元素 / 熔铸来源
    const codex = j(env)(`(()=>{
      const row=(id,k)=>{const r=CODEX.find(x=>x.id===id).stats().find(x=>x[0]===k);return r?r[1]:null;};
      return JSON.stringify({q:row('c_fuse_steam','品质'),q3:row('c_fuse_meteor','品质'),
        plain:row('c_wall','品质'),st2:row('c_fuse_steam','附加状态Ⅱ'),
        elem2:row('c_fuse_steam','第二元素'),src:row('c_fuse_steam','熔铸来源'),
        fee:row('c_fuse_steam','熔铸手续费'),srcFocus:row('c_fuse_focus','熔铸来源'),
        noSrc:row('c_wall','熔铸来源')});
    })()`);
    assert.deepEqual(codex, {
      q: '稀有', q3: '史诗', plain: '普通', st2: '冰缓 ×2', elem2: '冰',
      src: '火元素牌 + 冰元素牌', fee: '雾晶 5', srcFocus: '灯焰护盾 + 战术重整', noSrc: null
    });

    // 6) 存档往返：熔铸产物留在手牌时能原样读回
    const round = j(env)(`(()=>{
      initRun();S.mode='play';
      const a=mkCard('rain'),b=mkCard('mine');
      DECK.hand=[a,b];res.crys=10;
      tryFuse(a.uid,b.uid);
      const snap=JSON.parse(JSON.stringify(captureSnapshot()));
      DECK.hand=[];
      restoreSnapshot(snap);
      return JSON.stringify({hand:DECK.hand.map(c=>c.id),uidNum:typeof DECK.hand[0].uid==='number'});
    })()`);
    assert.deepEqual(round, { hand: ['fuse_meteor'], uidNum: true });

    // 7) 卡面：稀有以上出品质角标（渐变底色），普通卡不出
    const face = j(env)(`JSON.stringify({rare:cardInner(CDEFS.fuse_steam,'1'),common:cardInner(CDEFS.wall,'1')})`);
    assert.ok(face.rare.includes('hcQ') && face.rare.includes('稀有'));
    assert.ok(face.rare.includes('linear-gradient'));
    assert.ok(!face.common.includes('hcQ'));
    assert.ok(face.common.includes('木墙'));

    // 8) 卡面短文案：产物卡必须自带 brief，否则卡面退化成被 2 行截断的 desc
    const brief = j(env)(`JSON.stringify(FUSION_RECIPES.map(r=>{
      const d=CDEFS[r.out];
      return {id:r.out,len:(d.brief||'').length,shorter:(d.brief||'').length<d.desc.length};
    }))`);
    assert.deepEqual(brief.filter(b => !b.len).map(b => b.id), []);
    assert.deepEqual(brief.filter(b => !b.shorter).map(b => b.id), []);
  }
  { // R34_salvage_fuse_and_recycle_return
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='sword';initRun();S.mode='play';
      DECK.hand=[];DECK.draw=[];DECK.discard=[];DECK.recycle=0;DECK.max=5;
      res.wood=0;res.stone=0;res.crys=0;
      const isS=[isSalvage('salvage5'),isSalvage('salvage20'),isSalvage('wall'),isSalvage('burst')];

      // 1) 正向：拆解牌拖到任意手牌 → 两张都回弃牌堆（不销毁），按回收率返还目标牌造价
      const a=mkCard('salvage20'),t=mkCard('tower');
      DECK.hand=[a,t];
      const ok=tryFuse(a.uid,t.uid);
      const fwd={ok,hand:DECK.hand.length,wood:res.wood,stone:res.stone,recycle:DECK.recycle,discard:DECK.discard.length};

      // 2) 反向：普通牌拖到拆解牌，同样成立；回收率累加
      const b=mkCard('salvage10'),t2=mkCard('tower');
      DECK.hand=[b,t2];
      const ok2=tryFuse(t2.uid,b.uid);
      const rev={ok:ok2,hand:DECK.hand.length,wood:res.wood,stone:res.stone,recycle:DECK.recycle};

      // 3) 拆解牌拖到地面 = 拒绝，手牌不动
      const c=mkCard('salvage5');DECK.hand=[c,mkCard('wall')];
      const played=playCard(c.uid,0,0);
      const ground={played,hand:DECK.hand.length,mode:S.mode};

      // 4) 顶到上限：回收率封顶 REC_CAP，拆解牌全部退场
      for(const id of ['salvage20','salvage5'])DECK.draw.push(mkCard(id));
      const d=mkCard('salvage20');DECK.hand=[d,mkCard('tower')];res.wood=0;res.stone=0;
      tryFuse(d.uid,DECK.hand[1].uid);
      const cap={recycle:DECK.recycle,left:cardTotal('salvage5')+cardTotal('salvage10')+cardTotal('salvage20'),
        wood:res.wood,stone:res.stone};

      // 5) 回收（超限出口）：放回牌库 + 按 50% 返还，张数不变
      DECK.max=1;DECK.hand=[mkCard('tower'),mkCard('wall')];
      res.wood=0;res.stone=0;
      const total0=DECK.hand.length+DECK.draw.length+DECK.discard.length;
      recycleHandCard(DECK.hand[0].uid);
      const rec={total0,total1:DECK.hand.length+DECK.draw.length+DECK.discard.length,
        wood:res.wood,stone:res.stone,recycle:DECK.recycle};
      return JSON.stringify({isS,fwd,rev,ground,cap,rec});
    })()`);

    assert.deepEqual(out.isS, [true, true, false, false], '只有带 salvage 标记的牌能任意拆');
    // 20% 的箭塔：12 木 / 6 石 → +2 木 +1 石；两张牌都回弃牌堆
    assert.deepEqual(out.fwd, { ok: true, hand: 0, wood: 2, stone: 1, recycle: 20, discard: 2 });
    // 再来一张 10%：回收率 30%，箭塔返还 3 木 1 石
    assert.deepEqual(out.rev, { ok: true, hand: 0, wood: 5, stone: 2, recycle: 30 });
    assert.deepEqual(out.ground, { played: false, hand: 2, mode: 'play' }, '拆解牌不能拖到地上');
    // 拆解牌堆到 50% 封顶：箭塔返还 6 木 3 石，其余拆解牌全部退场
    assert.deepEqual(out.cap, { recycle: 50, left: 0, wood: 6, stone: 3 });
    // 回收不销毁：牌回牌库，总张数不变，按 50% 返还
    assert.equal(out.rec.total1, out.rec.total0);
    assert.equal(out.rec.recycle, 50);
    assert.equal(out.rec.wood, 6);
    assert.equal(out.rec.stone, 3);
  }
});

testCase('R26_projectile', () => {
  { // R26_projectile_impact_and_miss
    const env = makeEnv();
    env.run(`initRun();S.mode='play';S.phase='day';P.en=200;P.crit=0;P.stacks={};
      P.cls='mage';spellFxTime=__realSpellFxTime;`);
    const setup = () => {
      env.run(`pendingHits.length=0;spellShots.length=0;foes.length=0;P.en=200;`);
      seedFoe(env, 1.5, 0);
      env.run(`foes[0].hp=foes[0].max=1000;foes[0].dead=false;rebuildFoeGrid();`);
    };
    const fire = () => env.run(`castSpell(CDEFS.sp_fireball,foes[0].x,foes[0].y)`);
    const step = (n = 40) => env.run(`for(let i=0;i<${n};i++)updateSpellShots(1/60);`);

    // 1) 施法帧只生成弹丸，不结算
    setup(); fire();
    const early = j(env)(`JSON.stringify({hp:foes[0].hp,burn:foes[0].burnStacks||0,shots:spellShots.length,queued:pendingHits.length})`);
    assert.deepEqual(early, { hp: 1000, burn: 0, shots: 1, queued: 0 });

    // 2) 推进到命中帧才掉血、才附加燃烧，命中即销毁
    step();
    const landed = j(env)(`JSON.stringify({dmg:1000-foes[0].hp,burn:foes[0].burnStacks||0,shots:spellShots.length})`);
    assert.ok(landed.dmg > 0);
    assert.equal(landed.burn, 2);
    assert.equal(landed.shots, 0);

    // 3) 目标在弹丸途中死亡 = 穿过去，超时消散且不结算
    setup(); fire();
    env.run(`killFoe(foes[0]);`);
    step();
    assert.equal(env.run('foes[0].hp'), 1000);
    assert.equal(env.run('spellShots.length'), 0);

    // 4) 目标在途中跑开 = 打空（落点无敌人，超时只消散）
    setup(); fire();
    env.run(`foes[0].x+=4;foes[0].y+=4;rebuildFoeGrid();`);
    step();
    assert.equal(env.run('foes[0].hp'), 1000);

    // 5) 撞不可通行地形：在撞点结算，不越过地形继续飞
    const terrain = j(env)(`(()=>{
      spellShots.length=0;foes.length=0;rebuildFoeGrid();
      const ix=(P.x+3)|0,iy=P.y|0,t=tiles[iy*GRID+ix],was=t.land;t.land=false;
      const real=resolveSpellHit;let at=null;
      resolveSpellHit=(d,x,y,c)=>{at=[x,y];return real(d,x,y,c);};
      castSpell(CDEFS.sp_frostbolt,P.x+6,P.y);
      const n0=spellShots.length;
      for(let i=0;i<80&&spellShots.length;i++)updateSpellShots(1/60);
      resolveSpellHit=real;t.land=was;
      return JSON.stringify({n0,left:spellShots.length,at,ix:ix});
    })()`);
    assert.equal(terrain.n0, 1);
    assert.equal(terrain.left, 0);
    assert.ok(terrain.at && terrain.at[0] >= terrain.ix && terrain.at[0] < terrain.ix + 1);

    // 6) 弹速是固定值：飞行时间 = 距离 / 速度，与 spellFxTime 解耦
    const t = j(env)(`(()=>{spellShots.length=0;foes.length=0;
      castSpell(CDEFS.sp_fireball,P.x+2,P.y);
      const s=spellShots[0];
      return JSON.stringify({spd:+Math.hypot(s.vx,s.vy).toFixed(2),dur:+s.dur.toFixed(4),life:+s.life.toFixed(4),
        want:{spd:spellShotSpeed(CDEFS.sp_fireball),dur:2/spellShotSpeed(CDEFS.sp_fireball)}});})()`);
    assert.equal(t.spd, 13);
    assert.equal(t.spd, t.want.spd);
    assert.ok(Math.abs(t.dur - t.want.dur) < 1e-3, '飞行时间必须由距离与固定弹速决定');
    assert.ok(Math.abs(t.life - t.dur * 1.6) < 1e-3);
  }
  { // R31_projectile_intercept_and_splash
    const env = makeEnv();
    env.run(`initRun();S.mode='play';S.phase='day';P.en=200;P.crit=0;P.stacks={};
      P.cls='mage';spellFxTime=__realSpellFxTime;pendingHits.length=0;spellShots.length=0;`);
    const spawn = (dx, dy = 0) => env.run(`foes.push({type:'crawler',x:P.x+${dx},y:P.y+${dy},hp:1000,max:1000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
      atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
      fireCd:99,spawnCd:99,stompCd:99,px:P.x+${dx},py:P.y+${dy},stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});rebuildFoeGrid();`);
    const hp = () => j(env)(`JSON.stringify(foes.map(f=>1000-f.hp))`);
    const step = (n = 40) => env.run(`for(let i=0;i<${n};i++)updateSpellShots(1/60);`);

    // 1) 路径上更近的敌人会拦下弹丸：瞄远处那只，近处那只挨打
    env.run(`foes.length=0;rebuildFoeGrid();`);
    spawn(1.2); spawn(3.2);
    env.run(`castSpell(CDEFS.sp_fireball,foes[1].x,foes[1].y)`);
    step();
    const intercepted = hp();
    assert.ok(intercepted[0] > 0, '近处敌人应被弹丸拦下并结算');
    assert.equal(intercepted[1], 0, '远处目标不该越过拦截吃伤害');

    // 2) 溅射在命中点结算：紧挨被命中者的第三人一起掉血，远处者不受影响
    env.run(`foes.length=0;rebuildFoeGrid();`);
    spawn(1.2); spawn(1.2, 1.0); spawn(3.2);
    env.run(`castSpell(CDEFS.sp_fireball,foes[2].x,foes[2].y)`);
    step();
    const splash = hp();
    assert.ok(splash[0] > 0 && splash[1] > 0, '命中点 1.6 格半径内的敌人都应结算');
    assert.equal(splash[2], 0);

    // 3) 弹丸状态瞬态：不写存档快照
    const snap = j(env)(`(()=>{
      spellShots.length=0;castSpell(CDEFS.sp_fireball,P.x+2,P.y);
      const s=captureSnapshot();
      return JSON.stringify({shots:spellShots.length,hasKey:Object.prototype.hasOwnProperty.call(s,'spellShots')});
    })()`);
    assert.deepEqual(snap, { shots: 1, hasKey: false });

    // 4) 多发飞弹：每发一条弹道、各自锁定自己的目标（目标不共线，避免被彼此拦截）
    env.run(`spellShots.length=0;foes.length=0;rebuildFoeGrid();`);
    spawn(1.0, 0); spawn(0, 1.7); spawn(-1.2, -1.2);
    env.run(`castSpell(CDEFS.sp_magicmissile,P.x,P.y)`);
    const multi = j(env)(`JSON.stringify({shots:spellShots.length,locked:spellShots.map(s=>foes.indexOf(s.ctx.locked)).sort()})`);
    assert.deepEqual(multi, { shots: 3, locked: [0, 1, 2] });
    step(60);
    const multiHit = hp();
    assert.deepEqual(multiHit.map(v => Math.round(v)), [14, 14, 14]);
  }
});

testCase('R27_overflow', () => {
  { // R27_overflow_recycle_zone
    const env = makeEnv();
    const over = j(env)(`(()=>{
      initRun();S.mode='play';DECK.max=8;DECK.recycle=0;
      DECK.hand=[];DECK.draw=[];DECK.discard=[];
      for(let i=0;i<10;i++)DECK.draw.push(mkCard('wall'));
      while(DECK.hand.length<DECK.max&&DECK.draw.length)DECK.hand.push(DECK.draw.pop());
      drawN(3);syncHand(true);
      return JSON.stringify({hand:DECK.hand.length,cap:DECK.max,hard:handCap(),
        zone:UI.recycleZone.classList.contains('show'),warn:UI.handWarn.textContent,
        back:UI.recycleBack.textContent,swapFn:typeof offerSwap,swapMode:'swap' in OVERLAYS});
    })()`);
    // 回收区读数改成「牌库总张数」，不再是返还率（回收不再返还资源）
    assert.deepEqual(over, { hand: 10, cap: 8, hard: 10, zone: true,
      warn: ' · 手牌已达上限', back: '0%', swapFn: 'undefined', swapMode: false });

    // 硬上限仍生效：满 10 张时再抽会被挡住。
    assert.equal(env.run('drawN(2)'), 0);
    assert.equal(env.run('DECK.hand.length'), 10);

    // 选中一张后点击右下角回收区：放回牌库（进弃牌堆），牌库总数不变。
    const uid = env.run('DECK.hand[0].uid');
    env.run(`S.aimUid=${uid}`);
    env.ids.get('recycleZone')._listeners.click[0]();
    const clicked = j(env)(`JSON.stringify({hand:DECK.hand.length,discard:DECK.discard.length,
      total:cardTotal('wall'),aim:S.aimUid,mode:S.mode})`);
    assert.deepEqual(clicked, { hand: 9, discard: 1, total: 10, aim: null, mode: 'play' });

    // 拖到回收区：同样的放回牌库路径。
    const uid2 = env.run('DECK.hand[0].uid');
    const zone = env.ids.get('recycleZone');
    env.ctx.document.elementFromPoint = () => ({ closest: sel => sel === '#recycleZone' ? zone : null });
    env.run(`S.dragUid=${uid2};S.dragMoved=true;S.dragPointerId=1;S.aimUid=${uid2}`);
    env.winL.pointerup[0]({ pointerId: 1, clientX: 100, clientY: 100 });
    const dragged = j(env)(`JSON.stringify({hand:DECK.hand.length,discard:DECK.discard.length,total:cardTotal('wall')})`);
    assert.deepEqual(dragged, { hand: 8, discard: 2, total: 10 });
    assert.equal(env.run(`UI.recycleZone.classList.contains('show')`), false);
  }
  { // R28_dawn_card_and_overflow_gate
    const env = makeEnv();
    const picked = j(env)(`(()=>{
      initRun();S.mode='dawn';S.dawnStep=0;DECK.max=8;DECK.hand=[];DECK.draw=[];DECK.discard=[];
      for(let i=0;i<8;i++)DECK.hand.push(mkCard('wall'));
      S.dawnCards=['wall'];pickDawn(0);
      return JSON.stringify({hand:DECK.hand.length,discard:DECK.discard.length,step:S.dawnStep,
        last:DECK.hand[DECK.hand.length-1].id,warn:UI.handWarn.textContent});
    })()`);
    assert.deepEqual(picked, { hand: 9, discard: 0, step: 1, last: 'wall', warn: ' · 手牌已达上限' });

    const night = j(env)(`(()=>{
      S.mode='play';S.phase='day';S.timeLeft=0;S.overflowWarned=false;
      startNight();
      const blocked={phase:S.phase,warned:S.overflowWarned};
      recycleHandCard(DECK.hand[0].uid);syncHand(true);
      startNight();
      return JSON.stringify({blocked,phase:S.phase,warned:S.overflowWarned});
    })()`);
    assert.deepEqual(night, { blocked: { phase: 'day', warned: true }, phase: 'night', warned: false });

    const dawn = j(env)(`(()=>{
      S.mode='play';S.phase='night';S.day=1;S.toSpawn=0;foes.length=0;warns.length=0;
      DECK.hand=[];DECK.draw=[];DECK.discard=[];DECK.max=8;
      for(let i=0;i<9;i++)DECK.hand.push(mkCard('wall'));
      S.overflowWarned=false;dawn();
      const blocked={day:S.day,mode:S.mode,warned:S.overflowWarned};
      recycleHandCard(DECK.hand[0].uid);syncHand(true);dawn();
      return JSON.stringify({blocked,day:S.day,mode:S.mode});
    })()`);
    assert.deepEqual([dawn.blocked, dawn.day, dawn.mode], [{ day: 1, mode: 'play', warned: true }, 2, 'dawn']);
  }
  { // R29_new_run_uses_empty_slot
    const env = makeEnv();
    const grown = j(env)(`(()=>{
      initRun();S.mode='play';S.day=3;S.stats.nights=2;doSaveSlot(0);
      const old=JSON.stringify(slots.slots[0]);
      // 模拟上次玩的槽 1 仍是 active，返回标题后开新局
      initRun();S.mode='menu';slots.active=0;
      beginRun();
      const raw=localStorage.getItem(SLOT_KEY)||'';
      return JSON.stringify({active:slots.active,oldSame:JSON.stringify(slots.slots[0])===old,
        s0:!!slots.slots[0],s1:!!slots.slots[1],s2:!!slots.slots[2],
        slotDay:slots.slots[1]&&slots.slots[1].day,rawHasOld:raw.indexOf('"nights":2')>=0});
    })()`);
    assert.deepEqual(grown, { active: 1, oldSame: true, s0: true, s1: true, s2: false, slotDay: 1, rawHasOld: true });

    // 切换活跃槽写盘失败时中止开局，绝不回退到旧 active 覆盖老档
    const failed = makeEnv();
    const warn = console.warn; console.warn = noop;
    try {
      failed.run(`initRun();S.mode='play';S.day=3;S.stats.nights=2;doSaveSlot(0);
        var __old=JSON.stringify(slots.slots[0]);UI.toasts.innerHTML='';
        localStorage.setItem=()=>{throw new Error('quota')};
        slots.active=0;S.mode='menu';beginRun();`);
    } finally { console.warn = warn; }
    assert.deepEqual(j(failed)(`JSON.stringify({active:slots.active,oldSame:JSON.stringify(slots.slots[0])===__old,s1:!!slots.slots[1],mode:S.mode})`),
      { active: 0, oldSame: true, s1: false, mode: 'menu' });

    // 三槽全满仍走显式选槽，不自动覆盖任何旧档
    const full = makeEnv();
    full.run(`initRun();S.mode='play';for(const i of [0,1,2]){UI.toasts.innerHTML='';doSaveSlot(i);}
      slots.active=0;var __raw=localStorage.getItem(SLOT_KEY);S.mode='menu';beginRun();`);
    assert.equal(full.run(`slotUi`), 'new');
    assert.equal(full.ids.get('slotOv').classList.contains('show'), true);
    assert.equal(full.run(`localStorage.getItem(SLOT_KEY)===__raw`), true);
  }
});

testCase('R30_weapon', () => {
  { // R30_weapon_cast_rhythm
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';
      const w=weaponDef(P.weapon),cap=w.slots;
      const blank=n=>Array.from({length:n},()=>null);
      // 槽 1/3/4 装法术，0 装迅捷，其余留空：轮发按绝对槽位从左到右跳过空槽
      P.sigils=blank(cap);P.sigils[0]=mkCard('swift');
      P.sigils[1]=mkCard('sig_flame');P.sigils[3]=mkCard('sig_frost');P.sigils[4]=mkCard('sig_arcane');
      P.sigCast=0;P.atkSpd=1;P.crit=0;P.wave=0;P.cls='mage';P.maxEn=200;P.en=200;
      foes.length=0;nodes.length=0;
      const seq=[];
      for(let i=0;i<4;i++){const c=nextWeaponCast();seq.push([c.slot,c.def.id,c.last,+weaponCastCost(w,c).toFixed(6)]);}
      const cd0=cardCastDelay(CDEFS.sig_flame),cd1=cardCastDelay(CDEFS.sig_frost),cd2=cardCastDelay(CDEFS.sig_arcane);
      const rcBase=(w.recharge||0)/P.atkSpd,rc=weaponRechargeTime(w,3);
      const cycle=cd0+cd1+cd2+rc,cycleBase=cd0+cd1+cd2+rcBase;
      // 槽位变动不改变轮内顺序：抽走槽 3 后，剩余 1→4 继续
      P.sigils[3]=null;P.sigCast=1;
      const after=nextWeaponCast(),after2=nextWeaponCast();
      // 剑：无施放延迟，整段间隔落在充能上，迅捷只压这一段
      save.weapon='sword';initRun();S.mode='play';P.atkSpd=1;
      const sw=weaponDef('sword');
      P.sigils=blank(sw.slots);
      const swordCd=weaponCastDelay(sw),swordPlain=weaponRechargeTime(sw,1);
      P.sigils[0]=mkCard('swift');
      const swordSwift=weaponRechargeTime(sw,1),swordCdSwift=weaponCastDelay(sw);
      foes.length=0;nodes.length=0;
      foes.push({type:'crawler',x:P.x+1.1,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:P.x+1.1,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
      rebuildFoeGrid();
      P.atkCd=0;autoAttack();const swordHitCd=P.atkCd;
      return JSON.stringify({seq,cd0,cd1,cd2,rc,cycle,cycleBase,
        after:[after.slot,after.def.id],after2:[after2.slot,after2.def.id],
        swordCd,swordPlain,swordSwift,swordCdSwift,swordHitCd});
    })()`);
    assert.deepEqual(out.seq.map(x => x[0]), [1, 3, 4, 1]);
    assert.deepEqual(out.seq.map(x => x[1]), ['sig_flame', 'sig_frost', 'sig_arcane', 'sig_flame']);
    assert.deepEqual(out.seq.map(x => x[2]), [false, false, true, false]);
    // 轮内每发按各自卡的 castDelay，末发额外叠加充能
    assert.equal(out.seq[0][3], Number(out.cd0.toFixed(6)));
    assert.equal(out.seq[1][3], Number(out.cd1.toFixed(6)));
    assert.equal(out.seq[2][3], Number((out.cd2 + out.rc).toFixed(6)));
    assert.equal(out.seq[3][3], Number(out.cd0.toFixed(6)));
    // 迅捷只压充能：整轮缩短 1/1.15，各卡施放延迟不动
    assert.ok(Math.abs(out.cycleBase / 1.15 - out.cycle) < 1e-9);
    assert.deepEqual([out.after, out.after2, out.swordCd], [[1, 'sig_flame'], [4, 'sig_arcane'], 0]);
    assert.ok(Math.abs(out.swordPlain - .42) < 1e-9);
    assert.ok(Math.abs(out.swordSwift - .42 / 1.15) < 1e-9);
    assert.equal(out.swordCdSwift, 0);
    assert.ok(Math.abs(out.swordHitCd - .42 / 1.15) < 1e-9);

    // 二重：只把刚施放的那个法术错峰补发，不跨槽取下一个法术；错峰期间不出第二发
    const rep = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';spellFxTime=__realSpellFxTime;
      P.sigils=Array.from({length:6},()=>null);
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('burst');P.sigils[3]=mkCard('sig_frost');
      P.sigCast=0;P.atkSpd=1;P.crit=0;P.cls='mage';P.maxEn=200;P.en=200;
      foes.length=0;nodes.length=0;shots.length=0;spellShots.length=0;weaponRepeats.length=0;
      foes.push({type:'crawler',x:P.x+2,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:P.x+2,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
      rebuildFoeGrid();
      P.atkCd=0;autoAttack();
      const first={shots:spellShots.length,queued:weaponRepeats.length,def:spellShots.map(s=>s.def.id)};
      S.combatT+=.08;updateWeaponRepeats();
      const mid=spellShots.length;
      S.combatT+=.08;updateWeaponRepeats();
      return JSON.stringify({first,mid,delay:TUNE.weapon.repeatDelay,queued:weaponRepeats.length,
        def:spellShots.map(s=>s.def.id)});
    })()`);
    assert.deepEqual([rep.delay, rep.first, rep.mid, rep.queued, rep.def], [.14, { shots: 1, queued: 1, def: ['sig_flame'] }, 1, 0, ['sig_flame', 'sig_flame']]);

  }
  { // R32_cast_bar_reads_weapon_rhythm
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const bar=()=>{syncHUD();const b=document.getElementById('castBar'),f=document.getElementById('castFill');
        return {reload:b.classList.contains('reload'),idle:b.classList.contains('idle'),scale:f.style.transform};};
      const blank=n=>Array.from({length:n},()=>null);
      initRun();S.mode='play';P.weapon='flame';P.atkSpd=1;P.crit=0;
      P.sigils=blank(weaponDef(P.weapon).slots);P.sigils[0]=mkCard('sig_flame');P.sigCast=0;P.atkCd=0;
      foes.length=0;nodes.length=0;
      foes.push({type:'crawler',x:P.x+3,y:P.y,hp:900,max:900,spd:0,dmg:0,r:.32,xp:5,coreDmg:6,
        atkCd:999,retarget:999,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:999,spawnCd:999,stompCd:999,px:P.x+3,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
      rebuildFoeGrid();
      const readyBar=bar();
      autoAttack();
      const reloadState={cd:+P.atkCd.toFixed(3),max:+P.atkCdMax.toFixed(3),reload:P.reload};
      const reloadBar=bar();
      P.atkCd=0;P.reload=false;const doneBar=bar();
      // 空手法杖：条不涨、标红
      P.sigils=blank(weaponDef(P.weapon).slots);P.sigCast=0;P.atkCd=0;
      const emptyBar=bar();
      return JSON.stringify({readyBar,reloadState,reloadBar,doneBar,emptyBar});
    })()`);
    assert.equal(out.readyBar.scale, 'scaleX(1.000)');
    assert.equal(out.reloadState.reload, true);
    assert.equal(out.reloadState.max, out.reloadState.cd);
    assert.equal(out.reloadBar.reload, true);
    assert.equal(out.reloadBar.scale, 'scaleX(0.000)');
    assert.equal(out.doneBar.reload, false);
    assert.equal(out.doneBar.scale, 'scaleX(1.000)');
    assert.equal(out.emptyBar.idle, true);
    assert.equal(out.emptyBar.scale, 'scaleX(0.000)');
  }
});

testCase('R33_starter', () => {
  const env = makeEnv();
  const out = j(env)(`(()=>{
    initRun();
    const total=DECK.draw.length+DECK.hand.length+DECK.discard.length;
    const want=STARTER_DECK.reduce((n,[,k])=>n+k,0);
    const n=id=>cardTotal(id);
    const sigils=SIGIL_IDS.filter(id=>SIGILS[id]).map(id=>cardTotal(id));
    const salvage=['salvage5','salvage10','salvage20'].map(id=>cardTotal(id));
    // 存档截断必须留够余量：全部牌读档后一张都不能少
    const snap=captureSnapshot();
    const saved=snap.DECK.draw.length+snap.DECK.hand.length+snap.DECK.discard.length;
    const uids=new Set([...DECK.draw,...DECK.hand,...DECK.discard].map(c=>c.uid));
    return JSON.stringify({total,want,wall:n('wall'),tower:n('tower'),rain:n('rain'),
      spring:n('spring'),tactic:n('tactic'),sigils,salvage,saved,uniq:uids.size});
  })()`);
  assert.deepEqual([out.total, out.uniq, out.saved], [out.want, out.total, out.total]);

  // 回收不销毁：手牌超限回收后，牌库总数与 uid 集合不变
  const keep = j(env)(`(()=>{
    DECK.max=3;
    while(DECK.hand.length<=DECK.max&&DECK.draw.length)DECK.hand.push(DECK.draw.pop());
    const before=DECK.hand.length+DECK.draw.length+DECK.discard.length;
    const uid=DECK.hand[0].uid;
    recycleHandCard(uid);
    const after=DECK.hand.length+DECK.draw.length+DECK.discard.length;
    return JSON.stringify({before,after,inDiscard:DECK.discard.some(c=>c.uid===uid)});
  })()`);
  assert.equal(keep.after, keep.before);
  assert.equal(keep.inDiscard, true);

  // 黎明拾获只给 1 张、直接进手牌（不再成组发放）
  const dawn = j(env)(`(()=>{
    DECK.hand=[];DECK.draw=[];DECK.discard=[];DECK.max=5;
    S.day=2;S.mode='dawn';S.dawnStep=0;S.dawnCards=['wall'];pickDawn(0);
    const wall={hand:DECK.hand.length,draw:DECK.draw.length,total:cardTotal('wall')};
    DECK.hand=[];DECK.draw=[];DECK.discard=[];S.mode='dawn';S.dawnStep=0;S.dawnCards=['trident'];pickDawn(0);
    return JSON.stringify({wall,sigil:cardTotal('trident')});
  })()`);
  assert.deepEqual(dawn, { wall: { hand: 1, draw: 0, total: 1 }, sigil: 1 });
});

testCase('R35_cast', () => {
  { // R35_cast_chain_folds_left_to_right
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';spellFxTime=__realSpellFxTime;
      weaponSpreadOffset=()=>0;   // 打桩：断言精确角度，屏蔽原生 ±2° 抖动
      const w=weaponDef(P.weapon),blank=()=>Array.from({length:w.slots},()=>null);
      const tgt={x:P.x+3,y:P.y};
      const fire=slot=>{
        spellShots.length=0;
        fireWeaponCast(w,tgt,{def:CDEFS[P.sigils[slot].id],slot,last:false,n:3},1);
        return [spellShots.length,spellShots.map(s=>+(Math.atan2(s.vy,s.vx)*180/Math.PI).toFixed(1))];
      };
      const fmt=pl=>({n:pl.shots.length,
        offs:pl.shots.map(p=>+(p.off*180/Math.PI).toFixed(1)),
        muls:pl.shots.map(p=>+p.mul.toFixed(4)),
        rep:{n:pl.rep.n,m:+pl.rep.mul.toFixed(4)}});
      P.crit=0;P.atkSpd=1;P.cls='mage';P.maxEn=200;P.en=200;
      foes.length=0;nodes.length=0;spellShots.length=0;

      // 0 火焰 | 1 锋锐 | 2 二叉：数值刻印不截断链；3 冰霜 | 4 三叉：只吃自己右边这张
      P.sigils=blank();
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('keen');P.sigils[2]=mkCard('scatter');
      P.sigils[3]=mkCard('sig_frost');P.sigils[4]=mkCard('trident');
      const f0=fire(0),f3=fire(3);
      const p0=fmt(castPlan(0)),p3=fmt(castPlan(3));
      const edge=[castPlan(2).shots.length,castPlan(5).shots.length];

      // 依次叠加：法术 → 二叉 → 三叉，后一张在前一张的结果上继续分
      P.sigils=blank();
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('scatter');P.sigils[2]=mkCard('trident');
      const stack=fmt(castPlan(0)),stackShots=fire(0);
      // 换顺序（三叉在前）：折出来的张角分布与总伤害一致
      P.sigils[1]=mkCard('trident');P.sigils[2]=mkCard('scatter');
      const rev=fmt(castPlan(0));

      // 二重：每张 +1 次错峰补发，系数连乘
      P.sigils=blank();
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('burst');P.sigils[2]=mkCard('burst');
      const rp=fmt(castPlan(0)).rep;

      // 剑没有槽内序列：全部功能刻印按槽位顺序折进同一次挥砍
      save.weapon='sword';initRun();S.mode='play';
      P.sigils=Array.from({length:weaponDef('sword').slots},()=>null);
      P.sigils[0]=mkCard('scatter');P.sigils[2]=mkCard('trident');
      const sw=fmt(swordPlan());
      P.sigils[3]=mkCard('burst');
      const swRep=swordPlan().rep.n;
      return JSON.stringify({f0,f3,p0,p3,edge,stack,stackShots,rev,rp,sw,swRep,desc:CDEFS.scatter.desc});
    })()`);
    // 二叉 ±45°，且只让槽 0 分裂
    assert.deepEqual(out.f0, [2, [-45, 45]]);
    // 三叉 -20/0/+20，槽 3 不吃槽 2 的二叉
    assert.deepEqual(out.f3, [3, [-20, 0, 20]]);
    // 单张阵型：总伤害 ×1.55 / ×1.9，平均分给每一发
    assert.deepEqual(out.p0, { n: 2, offs: [-45, 45], muls: [.775, .775], rep: { n: 1, m: 1 } });
    assert.deepEqual(out.p3, { n: 3, offs: [-20, 0, 20], muls: [.6333, .6333, .6333], rep: { n: 1, m: 1 } });
    // 刻印槽自己不是法术：向右扫到法术即停，不产生弹道
    assert.deepEqual(out.edge, [1, 1]);
    // 二叉 + 三叉：依次折出 6 发，每发在 45° 上再分 ±20°，总伤害 ×2.945
    assert.deepEqual(out.stack, { n: 6, offs: [-65, -45, -25, 25, 45, 65],
      muls: [.4908, .4908, .4908, .4908, .4908, .4908], rep: { n: 1, m: 1 } });
    assert.deepEqual(out.stackShots, [6, [-65, -45, -25, 25, 45, 65]]);
    assert.deepEqual(out.rev.offs, out.stack.offs, '对称阵型换个装法张角一致');
    assert.deepEqual([out.rp, out.sw, out.swRep], [{ n: 3, m: .49 }, out.stack, 2]);
    assert.ok(out.desc.includes('左侧相邻'), '阵型文案要写明只修饰左侧相邻法术');
    assert.ok(out.desc.includes('总伤害'), '阵型文案要写明总伤害倍率');
  }
  { // R36_curve_ballistics
    // 通用曲线弹道层：出膛方向由传入偏角决定、贝塞尔弧线向目标汇聚、t=1 命中、途中碰撞生效。
    // 直接调弹道层，不装任何刻印卡；偏角只是参数，不对应具体卡牌。
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const run=(angs,interceptor)=>{
        initRun(); S.mode='play';
        foes.length=0; nodes.length=0; spellShots.length=0;
        const mk=(dx,dy)=>({type:'crawler',x:P.x+dx,y:P.y+dy,hp:99999,max:99999,spd:0,dmg:0,r:.32,
          dead:false,xp:0,coreDmg:0,atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,
          elite:false,boss:false,fireCd:99,spawnCd:99,stompCd:99,px:P.x+dx,py:P.y+dy,
          stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
        const tgt=mk(3,0); foes.push(tgt);
        if(interceptor)foes.push(mk(interceptor[0],interceptor[1]));
        rebuildFoeGrid();
        const def={id:'ballistic_test',shape:'single',shotSpeed:16};
        const hits=[];
        for(const d of angs){
          const a=d*Math.PI/180,bow=3*0.62;
          spawnSpellShot(def,P.x,P.y,tgt.x,tgt.y,{
            path:{cx:P.x+Math.cos(a)*bow,cy:P.y+Math.sin(a)*bow,target:tgt},
            resolve:(dd,x,y,f)=>{hits.push({x:+(x-P.x).toFixed(2),y:+(y-P.y).toFixed(2),foe:!!f});return [];}
          });
        }
        const shots=spellShots.slice();
        const outAngs=shots.map(s=>+(Math.atan2(s.vy,s.vx)*180/Math.PI).toFixed(1));
        const converged=shots.length>0&&shots.every(s=>s.path&&s.path.target===tgt
          &&Math.abs(s.path.x1-tgt.x)<.01&&Math.abs(s.path.y1-tgt.y)<.01);
        let midSpread=0;
        for(let i=0;i<80&&spellShots.length;i++){
          const ys=shots.filter(s=>s.path&&s.path.t>=.4&&s.path.t<=.6).map(s=>+(s.y-P.y).toFixed(2));
          if(ys.length>1)midSpread=Math.max(midSpread,Math.max(...ys)-Math.min(...ys));
          updateSpellShots(1/60);
        }
        return {outAngs,converged,midSpread:+midSpread.toFixed(2),hits};
      };
      return JSON.stringify({fan:run([-45,45],null),intercept:run([45],[1.4,0.65])});
    })()`);
    // 出膛方向=传入偏角，终点=目标，中段张开
    assert.deepEqual(out.fan.outAngs, [-45,45]);
    assert.equal(out.fan.converged, true);
    assert.ok(out.fan.midSpread>1, '中段应张开到两路');
    assert.equal(out.fan.hits.length, 2, '两发都在终点结算');
    assert.ok(out.fan.hits.every(h=>h.foe), '终点命中目标');
    // 途中碰到拦截者：在弧线中段结算，不再飞到终点
    assert.equal(out.intercept.hits.length, 1);
    assert.equal(out.intercept.hits[0].foe, true);
    assert.ok(out.intercept.hits[0].y>0.3, '途中拦截应在弧线中段结算');
  }
  { // R36_emberburst_as_sigil
    // 余烬爆发装槽时只当功能刻印：给左侧法术附范围火伤+灼烧，自己不射击（主动施放走手牌那条路）。
    const env = makeEnv();
    const out = j(env)(`(()=>{
      const run=(sig)=>{
        save.weapon='flame';initRun();S.mode='play';spellFxTime=__realSpellFxTime;weaponSpreadOffset=()=>0;
        P.crit=0;P.atkSpd=1;P.cls='mage';P.maxEn=999;P.en=999;P.dmg=10;
        const w=weaponDef(P.weapon),P0=P;
        P.sigils=Array.from({length:w.slots},()=>null);
        P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard(sig);
        const plan=castPlan(0),slots=weaponCastSlots().map(i=>CDEFS[P.sigils[i].id].id);
        foes.length=0;nodes.length=0;spellShots.length=0;
        const mk=(dx,dy)=>({type:'crawler',x:P0.x+dx,y:P0.y+dy,hp:99999,max:99999,spd:0,dmg:0,r:.32,
          dead:false,xp:0,coreDmg:0,atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,
          elite:false,boss:false,fireCd:99,spawnCd:99,stompCd:99,px:P0.x+dx,py:P0.y+dy,
          stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
        foes.push(mk(3,0),mk(3,1.2));rebuildFoeGrid();
        P.atkCd=0;autoAttack();
        for(let i=0;i<80&&spellShots.length;i++)updateSpellShots(1/60);
        return {ember:plan.ember,slots,dmg:foes.map(f=>+(99999-f.hp).toFixed(2)),burn:foes.map(f=>f.burnStacks||0)};
      };
      return JSON.stringify({ember:run('sp_emberburst'),plain:run('keen')});
    })()`);
    // 挂余烬爆发：castPlan 带 ember 标记，但它装槽后不进射击序列（只修饰左侧法术）
    assert.equal(out.ember.ember, true);
    assert.ok(!out.ember.slots.includes('sp_emberburst'), '余烬爆发装槽后不自己射击');
    assert.ok(out.plain.ember===false);
    // 范围火伤波及旁边那只：两只都吃到额外伤害与灼烧，明显高于对照
    assert.ok(out.ember.dmg[0] > out.plain.dmg[0] * 1.5, '被瞄准目标应吃到余烬附加伤害');
    assert.ok(out.ember.dmg[1] > out.plain.dmg[1] * 1.5, '范围内另一只也应吃到余烬附加伤害');
    assert.ok(out.ember.burn[0] > out.plain.burn[0], '灼烧层数应叠加');
  }
  { // R36_sigils_apply_to_resource_nodes
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';spellFxTime=__realSpellFxTime;
      weaponSpreadOffset=()=>0;   // 同上：资源节点用例也断言精确角度
      const w=weaponDef(P.weapon);
      P.sigils=Array.from({length:w.slots},()=>null);
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('scatter');
      P.crit=0;P.atkSpd=1;P.cls='mage';P.maxEn=200;P.en=200;
      foes.length=0;nodes.length=0;spellShots.length=0;weaponRepeats.length=0;
      const tree={type:'tree',x:P.x+2,y:P.y,hp:99,max:99,alive:true,shake:0,sway:0,s:1};
      nodes.push(tree);
      const angs=()=>spellShots.map(s=>+(Math.atan2(s.vy,s.vx)*180/Math.PI).toFixed(1));
      // 统一目标层：敌人与节点都算可攻击目标，自动索敌对两类一视同仁
      const before=nearestTarget(w);
      // 敌人优先于更近的节点（玩法约定），只有节点时仍选中它
      const foe={type:'crawler',x:P.x+3,y:P.y,hp:99,max:99,dead:false,r:.3};
      foes.push(foe);const withFoe=nearestTarget(w);
      foes.length=0;const onlyNode=nearestTarget(w);
      // 二叉打树：与打敌人走同一条施放链，2 条弹道 ±45°
      P.atkCd=0;autoAttack();
      const scatter={shots:spellShots.length,angs:angs()};
      // 二重：打节点同样入队，补发后落点仍在附近、能采到树
      P.sigils[1]=mkCard('burst');spellShots.length=0;weaponRepeats.length=0;P.atkCd=0;
      autoAttack();
      const rep={shots:spellShots.length,queued:weaponRepeats.length};
      const hp0=tree.hp;S.combatT+=.2;updateWeaponRepeats();
      const after={queued:weaponRepeats.length,shots:spellShots.length};
      spellShots.length=0;spellFxTime=()=>0;
      weaponHitAt(CDEFS.sp_fireball,tree.x,tree.y,1,tree);
      const gathered=tree.hp<hp0;
      return JSON.stringify({before:isNode(before),withFoe:isNode(withFoe),onlyNode:isNode(onlyNode),
        scatter,rep,after,gathered});
    })()`);
    // 只有节点时选中节点；有敌人在射程内则敌人优先（原有玩法约定不变）
    assert.deepEqual([out.before,out.withFoe,out.onlyNode], [true,false,true]);
    // 打资源节点也走同一条链：2 条弹道、±45°
    assert.deepEqual(out.scatter, { shots: 2, angs: [-45, 45] });
    // 二重同样入队，补发后队列清空
    assert.deepEqual(out.rep, { shots: 1, queued: 1 });
    assert.deepEqual(out.after, { queued: 0, shots: 2 });
    // 统一落点结算能采集节点
    assert.equal(out.gathered, true);
  }
  { // R36b_mana_siphon_signature
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';spellFxTime=()=>0;
      weaponSpreadOffset=()=>0;
      const w=weaponDef(P.weapon);
      P.sigils=Array.from({length:w.slots},()=>null);
      P.sigils[0]=mkCard('sig_flame');P.sigils[1]=mkCard('siphon');
      P.crit=0;P.atkSpd=1;P.cls='mage';P.maxEn=200;P.en=100;
      foes.length=0;nodes.length=0;spellShots.length=0;weaponRepeats.length=0;
      foes.push({type:'crawler',x:P.x+2,y:P.y,hp:9999,max:9999,spd:0,dmg:0,r:.32,xp:0,coreDmg:0,
        atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
        fireCd:99,spawnCd:99,stompCd:99,px:P.x+2,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
      rebuildFoeGrid();
      // 纯功能刻印：不进施放槽位，不自己射击，也不耗雾能
      const slots=weaponCastSlots(w).map(i=>P.sigils[i].id);
      const cost=weaponManaCost();
      // 挂左侧法术：施放一次回能
      P.atkCd=0;const e0=P.en;autoAttack();const castGain=P.en-e0;
      // 叠装两枚：沿链累加，一次回 16
      P.sigils[2]=mkCard('siphon');
      P.atkCd=0;const e1=P.en;autoAttack();const stackGain=P.en-e1;
      // 拖地释放：按卡面 manaGain 回一大管
      P.en=100;
      const card=mkCard('siphon');DECK.hand=[card];DECK.draw=[];DECK.discard=[];
      const played=playCard(card.uid,P.x,P.y);const dropGain=P.en-100;
      return JSON.stringify({slots,cost,castGain,stackGain,played,dropGain});
    })()`);
    assert.deepEqual(out.slots, ['sig_flame'], '汲能刻印不自己射击');
    assert.equal(out.cost, 0, '汲能刻印自身不耗雾能');
    assert.equal(out.castGain, 8, '挂左侧法术每次施放回 8');
    assert.equal(out.stackGain, 16, '两枚叠装回 16');
    assert.equal(out.played, true, '汲能刻印可拖地释放');
    assert.equal(out.dropGain, 50, '拖地释放回 50');
  }
  { // R37_sigil_mana_cost_and_native_spread
    const env = makeEnv();
    const out = j(env)(`(()=>{
      save.weapon='flame';initRun();S.mode='play';spellFxTime=()=>0;
      const w=weaponDef(P.weapon),blank=()=>Array.from({length:w.slots},()=>null);
      P.crit=0;P.atkSpd=1;P.cls='mage';P.maxEn=200;P.en=100;
      foes.length=0;nodes.length=0;spellShots.length=0;weaponRepeats.length=0;
      const tgt={x:P.x+2,y:P.y},cast={def:CDEFS.sig_flame,slot:0,last:true,n:1};

      // 只有基础攻击法术：不耗雾能
      P.sigils=blank();P.sigils[0]=mkCard('sig_flame');
      const cost0=weaponManaCost(),paid0=autoCastWeapon(w,tgt,cast,null),en0=P.en;

      // 加一张二叉：每次施放扣 5
      P.sigils[1]=mkCard('scatter');
      const cost1=weaponManaCost();
      P.en=100;P.atkCd=0;
      const paid1=autoCastWeapon(w,tgt,cast,null),en1=P.en;

      // 再叠一张三叉：两张功能刻印合计 10
      P.sigils[2]=mkCard('trident');
      const cost2=weaponManaCost();

      // 雾能不足：这一发不打、冷却不推进、游标退回（下帧原地重试）
      P.en=3;P.atkCd=0;P.sigCast=0;spellShots.length=0;
      nodes.push({type:'tree',x:P.x+2,y:P.y,hp:99,max:99,alive:true,shake:0,sway:0,s:1});
      autoAttack();
      const starved={cast:P.sigCast,shots:spellShots.length,cd:P.atkCd,en:P.en};

      // 剑上的刻印同样计费
      save.weapon='sword';initRun();S.mode='play';
      P.sigils=Array.from({length:weaponDef('sword').slots},()=>null);
      P.sigils[0]=mkCard('keen');P.en=100;
      const swordCost=weaponManaCost(),ok=startMeleeMove('thrust',0),enS=P.en;
      resetMelee();

      // 原生散布：±2° 内、每次不同
      let lo=0,hi=0;const distinct=new Set();
      for(let i=0;i<200;i++){
        const a=weaponSpreadOffset()*180/Math.PI;
        lo=Math.min(lo,a);hi=Math.max(hi,a);distinct.add(a.toFixed(4));
      }
      return JSON.stringify({cost0,paid0,en0,cost1,paid1,en1,cost2,starved,
        swordCost,ok,enS,lo:+lo.toFixed(2),hi:+hi.toFixed(2),distinct:distinct.size});
    })()`);
    // 基础攻击法术不收费
    assert.deepEqual([out.cost0, out.paid0, out.en0], [0, true, 100]);
    // 刻印按张累加，每发扣一次
    assert.deepEqual([out.cost1, out.en1, out.cost2], [5, 95, 10]);
    // 雾能不足：不施放、冷却为 0、游标退回 0、雾能不扣
    assert.deepEqual(out.starved, { cast: 0, shots: 0, cd: 0, en: 3 });
    // 剑上的刻印一样计费
    assert.deepEqual([out.swordCost, out.ok, out.enS], [3, true, 97]);
    // 散布落在 ±2° 内且确实是随机的
    assert.ok(out.lo >= -2.01 && out.hi <= 2.01, '散布不超过 ±2°');
    assert.ok(out.lo < -1.5 && out.hi > 1.5, '散布要覆盖整个张角');
    assert.ok(out.distinct > 150, '散布逐发变化');
  }
});

testCase('C0_new_card_wiring', () => {
  const src = ORDER.map(n => fs.readFileSync(path.join(ROOT, 'js', n + '.js'), 'utf8')).join('\n');
  const audioSrc = fs.readFileSync(path.join(ROOT, 'js', '01-audio.js'), 'utf8');
  const fxSrc = fs.readFileSync(path.join(ROOT, 'js', '09b-fx.js'), 'utf8');

  // 音效：源码里所有字面量 sfx('x') 都必须在音频表登记
  const usedSfx = [...new Set([...src.matchAll(/sfx\(['"]([^'"]+)['"]\)/g)].map(m => m[1]))];
  const audioCases = new Set([...audioSrc.matchAll(/case ['"]([^'"]+)['"]:/g)].map(m => m[1]));
  const missingSfx = usedSfx.filter(x => !audioCases.has(x));

  // 特效：FX.spell / FX.cast 的 id 分支 + 建筑主题表
  const fxIds = new Set([...fxSrc.matchAll(/id===['"]([^'"]+)['"]/g)].map(m => m[1]));
  const themeBlock = fxSrc.match(/const BUILD_THEME=\{([\s\S]*?)\n\};/);
  if (themeBlock) for (const m of themeBlock[1].matchAll(/^\s*(\w+):/gm)) fxIds.add(m[1]);
  const castCalls = [...new Set([...src.matchAll(/FX\.cast\(['"]([^'"]+)['"]/g)].map(m => m[1]))];
  const missingFx = castCalls.filter(x => !fxIds.has(x));

  const env = makeEnv();
  const out = j(env)(`(()=>{
    initRun();
    const malformed=[],noIcon=[],noSource=[];
    const starters=new Set(STARTER_DECK.map(x=>x[0]));
    const crafted=new Set(FUSION_RECIPES.map(r=>r.out));
    const granted=new Set(CARD_IDS.filter(id=>CDEFS[id].core||CDEFS[id].cls==='class'));
    const pool=new Set(poolIds());const oldCls=P.cls;P.cls='mage';for(const id of poolIds())pool.add(id);P.cls=oldCls;
    for(const id of CARD_IDS){
      const d=CDEFS[id];
      if(!d.name||!d.color||!d.desc)malformed.push(id);
      if(!ICONS[d.icon])noIcon.push(id);
      if(!starters.has(id)&&!crafted.has(id)&&!granted.has(id)&&!pool.has(id))noSource.push(id);
    }
    return JSON.stringify({malformed,noIcon,noSource,
      fxes:CARD_IDS.filter(id=>CDEFS[id].fx).map(id=>id+':'+CDEFS[id].fx)});
  })()`);
  const badFx = out.fxes.filter(s => !fxIds.has(s.split(':')[1]));

  // 图鉴刻印页必须从卡的刻印身份派生，新增刻印才不用手改名单
  const sigilListFromCards = /ALL_SIGIL_IDS\s*=\s*CIDS\.filter\(isSigilId\)/.test(src);
  const codexUsesDerived = /ALL_SIGIL_IDS\.map\(/.test(src);

  assert.deepEqual(missingSfx, [], '音效调用必须在音频表有登记');
  assert.deepEqual(missingFx, [], '特效调用必须在特效层有分派');
  assert.deepEqual(badFx, [], '卡牌 fx 别名必须指向已登记特效');
  assert.deepEqual([out.malformed, out.noIcon, out.noSource], [[], [], []]);
  assert.ok(sigilListFromCards, '刻印名单必须由 CDEFS 的 sigil 身份派生');
  assert.ok(codexUsesDerived, '图鉴刻印页必须遍历派生名单，不得手写刻印清单');
});


testCase('R38_charge_sky_crystal_rock_knock', () => {
  const env = makeEnv();
  const withFoe = j(env)(`(()=>{
    initRun();S.mode='play';P.weapon='sword';P.atkCd=0;P.en=100;P.maxEn=100;
    foes.length=0;nodes.length=0;shots.length=0;resetMelee();
    foes.push({type:'crawler',x:P.x+1,y:P.y,hp:10000,max:10000,spd:0,dmg:6,r:.32,xp:5,coreDmg:6,
      atkCd:99,retarget:99,target:'core',kx:0,ky:0,flash:0,anim:0,elite:false,boss:false,dead:false,
      fireCd:99,spawnCd:99,stompCd:99,px:P.x+1,py:P.y,stuckT:0,stuckN:0,detourT:0,detourSign:1,phaseT:0,strafe:1});
    rebuildFoeGrid();
    startMeleeCharge();autoAttack();
    const interrupted=!!MELEE.move||!MELEE.charging;
    for(let i=0;i<40;i++)updateMelee(.02);
    const c=MELEE.charge;releaseMeleeCharge();
    return JSON.stringify({interrupted,full:c>.5,kind:MELEE.move&&MELEE.move.kind});
  })()`);
  assert.deepEqual(withFoe, { interrupted: false, full: true, kind: 'charge' }, '蓄力不被自动攻击打断，松手打出穿刺');

  const noFoe = j(env)(`(()=>{
    initRun();S.mode='play';P.weapon='sword';foes.length=0;nodes.length=0;P.en=100;resetMelee();
    startMeleeCharge();for(let i=0;i<40;i++)updateMelee(.02);releaseMeleeCharge();
    return JSON.stringify({kind:MELEE.move&&MELEE.move.kind,charging:MELEE.charging});
  })()`);
  assert.deepEqual(noFoe, { kind: 'charge', charging: false }, '无目标时蓄力也能正常释放');

  const knock = j(env)(`(()=>{
    const f={x:0,y:0,hp:10000,kx:0,ky:0,flash:0};
    damageFoe(f,1,0,false,{knock:6,dot:true});const configured=f.kx;
    f.kx=0;f.ky=0;damageFoe(f,1,0,false,{dot:true});
    return JSON.stringify({configured,default:f.kx});
  })()`);
  assert.deepEqual(knock, { configured: 6, default: 3.2 }, '击退力度读取招式配置，缺省值保持 3.2');

  const nodesOut = j(env)(`(()=>{
    initRun();
    const rocks=nodes.filter(n=>n.type==='rock');
    return JSON.stringify({
      purple:!!TUNE.node.hits.crysP&&!!TUNE.node.yield.crysP&&TUNE.resourceDrop.crysP==='crys'&&nodes.some(n=>n.type==='crysP'),
      sized:rocks.length>0&&rocks.every(n=>!!n.size),
      large:rocks.some(n=>n.size==='large')
    });
  })()`);
  assert.deepEqual(nodesOut, { purple: true, sized: true, large: true }, '紫晶矿脉与大小岩石档位均实际生成');
  assert.ok(/typeof lightDrawSky==='function'\s*\)\s*lightDrawSky\(\)/.test(SRC), '夜空点缀已接入渲染');
  assert.equal(/GLOW\.(amber|frost)[^\n]*\n[^\n]*arc\(/.test(SRC.slice(SRC.indexOf('function lightDrawSky'), SRC.indexOf('function lightAmbientOverlay'))), false, '俯视天空不画日月本体');
});

testCase('R39_spell_weapon_element_orb', () => {
  const env = makeEnv();
  const ok = env.run(`['flame','frost','arcane'].every(id=>{
    const w=weaponDef(id),st=weaponOrbStyle(id);
    return w.attack==='spell'&&st.color===w.color&&!!st.glow&&
      st.glowKey===({flame:'fire',frost:'frost',arcane:'arcane'})[id];
  })`);
  assert.equal(ok, true, '法伤武器水晶球使用各自元素颜色与对应光晕');
  assert.ok(/const drawWeapon=meleeWeapon\?drawSword:drawOrb/.test(SRC), '仅剑保留剑身，法杖改为水晶球');
  assert.ok(/globalCompositeOperation='lighter'[\s\S]{0,240}st\.glow/.test(SRC), '水晶球带叠加式元素辉光');
  assert.ok(/weaponOrbStyle\(P\.weapon\)/.test(SRC), '元素光会照亮夜间场景');
});

testCase('R40_tree_leaves_follow_tree_kind', () => {
  const env = makeEnv();
  // 09d-ambient 已随 ORDER 进入沙箱，不再手动重复加载
  const out = j(env)(`(()=>{
    ambientInit();cam.x=P.x;cam.y=P.y;ambSyncCam();
    nodes.length=0;nodes.push({type:'tree',x:P.x,y:P.y,hp:3,max:3,alive:true,shake:0,sway:0,s:1});
    const orig=treeKind;
    treeKind=()=> 'broad';AMB.leaves.length=0;ambSpawnLeaf();const broad=AMB.leaves[0]&&AMB.leaves[0].kind;
    treeKind=()=> 'pineA';AMB.leaves.length=0;ambSpawnLeaf();const pine=AMB.leaves[0]&&AMB.leaves[0].kind;
    treeKind=orig;
    return JSON.stringify({broad,pine,cap:AMB_CAP.leaf});
  })()`);
  assert.deepEqual(out, { broad: 'broad', pine: 'pine', cap: 30 }, '落叶种类跟随树种判定，且数量有上限');
  assert.ok(/function treeKind\(n\)/.test(SRC), '贴图与落叶共用树种判定');
});

/* 脚本清单一致性：项目里 index.html / testbed.html / 本测试 ORDER 三处各自维护脚本顺序。
   新增脚本漏改任何一处，都会导致该入口渲染缺件（如测试场缺 SPR/LIGHT）或沙箱未覆盖。
   这里从文件实际内容派生三份清单做比对，让"漏同步"当场变红，而不是靠人记。 */
testCase('R41_manifest_sync', () => {
  const scriptsOf = file => {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    return [...html.matchAll(/<script\s+src="(?:js\/)?([^"]+\.js)"/g)].map(m => m[1]);
  };
  const game = scriptsOf('index.html');
  const tb = scriptsOf('testbed.html');

  // testbed 与游戏脚本清单严格一致，仅末尾多一个 testbed.js（测试场专用入口）
  assert.deepEqual(tb.slice(0, -1), game, 'testbed.html 脚本清单须与 index.html 完全一致（仅末尾多 testbed.js）');
  assert.equal(tb[tb.length - 1], 'testbed.js', 'testbed.js 必须是测试场最后一个脚本');

  // 沙箱 ORDER = 游戏清单去掉 vendor/three（three.min 不进 vm）与 09b-fx（沙箱用 FXStub 替代）
  const sandbox = game.filter(n => n !== 'vendor/three.min.js' && n !== '09b-fx.js').map(n => n.replace(/\.js$/, ''));
  assert.deepEqual(ORDER, sandbox, 'ORDER 须与 index.html 派生清单一致（除 09b-fx/vendor 沙箱替身）');

  // 反向守护：ORDER 里的脚本文件必须真实存在，避免拼错路径却因 typeof 守卫静默跳过
  for (const n of ORDER) assert.ok(fs.existsSync(path.join(ROOT, 'js', n + '.js')), `ORDER 脚本缺失: ${n}.js`);
});

/* 环境层独立随机流：雾点/落叶/萤火虫不得消耗 Math.random 主序列，否则开局地形与
   前 7 夜刷怪/掉落基线会被推移。R0 基线已验证数值，这里从源码与运行时双重锁定约定：
   09d 里不得出现 Math.random 或裸 rand（只能用 ambRand 独立流）。 */
testCase('R42_ambient_independent_rng', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js', '09d-ambient.js'), 'utf8');
  const code = src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  assert.equal(/\bMath\.random\s*\(/.test(code), false, '环境层不得调用 Math.random');
  assert.equal(/(?<![A-Za-z])rand\s*\(/.test(code), false, '环境层不得调用主随机流 rand()');
  assert.ok(/\bambRand\s*\(/.test(code) && /ambSeed\^=ambSeed<<13/.test(code), '环境层须使用独立 xorshift 流');

  const env = makeEnv();
  const shape = j(env)(`(()=>{
    initRun();
    for(let i=0;i<120;i++)updateAmbient(1/60);
    return JSON.stringify({ready:AMB.ready,motes:AMB.motes.length,leaves:AMB.leaves.length});
  })()`);
  assert.equal(shape.ready, true, '环境层完成初始化');
  assert.ok(shape.motes > 0 && shape.leaves > 0, '独立随机流仍能驱动雾点与落叶生成');
});

function main() {
  if (process.env.CAPTURE) {
    console.log(JSON.stringify({ r0: captureBaseline(makeEnv()), saves: captureSaves() }, null, 2));
    return;
  }
  // --new-card 只跑体检；平时不跑，避免与日常用例重复
  const onlyNew = process.argv.includes('--new-card');
  const list = onlyNew ? cases.filter(([n]) => n.startsWith('C')) : cases.filter(([n]) => !n.startsWith('C'));
  let pass = 0, fail = 0;
  for (const [name, fn] of list) {
    try { fn(); console.log(`  PASS  ${name}`); pass++; }
    catch (e) { console.log(`  FAIL  ${name}: ${e.message}`); fail++; }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

main();
