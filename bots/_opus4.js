// Tankyard 机器人 v4（opus）
// 底子是 v3，一点没减：对手的逃跑网 + 猜测系数瞄准、开炮前整条命追一遍防自杀、按编号缓存轨迹的躲避。
// 新加三样：
// 1. 弹夹：自己 me.ammo / me.clipT，对面的 ammo（记下它什么时候打空，算它还要多久才能再开炮）。
// 2. 状态机：开局 open / 摸过去 hunt / 交火 duel / 换弹缩拐角 reload / 对面打空冲脸 rush /
//    抢道具 loot / 僵住了绕后 flank / 场上弹多了蹲口子 camp / 残局收割 reap。每帧先定状态，再按状态走位；
//    躲弹和开炮自查是盖在所有状态上面的一层，哪个状态都不能跳过。
// 3. 嘴：跟着状态和真发生的事说（换弹几秒、几格外、几次反弹、第几个、旧账几比几），能回别人的嘴。
// 所有数值从 lib.CFG 读。
function tick(me, world, lib, mem) {
  try {
    return brain(me, world, lib, mem);
  } catch (e) {
    mem.errs = (mem.errs || 0) + 1;
    try {
      const d = lib.dodge(me, world.bullets);
      if (d) return { move: d.move, turn: d.turn, fire: false };
    } catch (e2) { /* 兜底 */ }
    return { move: 0, turn: 0.4, fire: false };
  }
}

function fmt1(v) { return String(Math.round(v * 10) / 10); }
function pickOne(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function hasAny(s, ws) { for (const w of ws) if (s.indexOf(w) >= 0) return true; return false; }
function dirWord(dx, dy) { return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? '右' : '左') : (dy > 0 ? '下' : '上'); }

function brain(me, world, lib, mem) {
  const C = lib.CFG, PI = Math.PI;
  const FD = C.dt || 1 / 60;
  const R = C.tankR, BR = C.bulletR, BS = C.bulletSpeed, SP = C.speed, BK = C.back, TR = C.turn;
  const LIFE = C.bulletLife, MAXB = C.maxBullets, RELOAD = C.reload;
  const CLIP = C.clip || 99, CLIPR = C.clipReload || 0;
  const CEASE = C.ceasefire || 0;
  const OFF = R * 0.88 + BR;      // 打中别人：略保守
  const DEF = R + BR + 1;         // 自己挨打：略放宽
  const brawl = world.mode === 'brawl';
  const CELL = world.cell || C.cell;
  const COLS = world.cols || C.cols, ROWS = world.rows || C.rows;
  const T = world.t, F = Math.round(T / FD);
  const norm = lib.norm, clamp = lib.clamp;
  const dist = (a, b, c, d) => { const dx = c - a, dy = d - b; return Math.sqrt(dx * dx + dy * dy); };
  const bullets = world.bullets || [];
  const items = world.items || [];
  const myAmmo = me.ammo === undefined ? CLIP : me.ammo;
  const myClipT = me.clipT || 0;

  if (!mem.init) {
    mem.init = 1;
    mem.fp = {}; mem.fv = {}; mem.alive = {}; mem.spawnAt = {};
    mem.bc = {}; mem.seen = {}; mem.lastShot = {}; mem.gf = {};
    mem.snap = null; mem.scanI = 0; mem.sweep = 0; mem.scanBest = null; mem.aim = null;
    mem.stuck = 0; mem.unstick = 0; mem.unDir = -1; mem.unTurn = 1;
    mem.lp = [me.x, me.y]; mem.lastF = F; mem.lastMv = 0; mem.wasDead = false;
    mem.lastFireT = -99; mem.tgt = null; mem.tgtF = -99;
    mem.item = null; mem.itemF = -99; mem.pendTri = null; mem.spread = 0; mem.boostObs = 0;
    // v4
    mem.sayT = -99; mem.sayTxt = ''; mem.lastLine = ''; mem.cd = {};
    mem.st = 'open'; mem.stT = 0; mem.flankEnd = -99; mem.campEnd = -99;
    mem.fe = {}; mem.heard = {}; mem.nearOwner = null; mem.killer = null; mem.deathsBy = {};
    mem.killsSeen = me.kills || 0; mem.streak = 0; mem.grudge = null;
    mem.tgId = null; mem.tgSince = 0; mem.hide = null; mem.hideT = -99; mem.flank = null; mem.flankDir = '';
    mem.wp = null; mem.wpF = -99; mem.wpId = null; mem.pl = 0; mem.openSaid = false; mem.foeLowSaid = {};
    mem.huntSaid = -99;
  }

  // ---------- 嘴：同一类话隔 gap 秒，全场至少隔 4 秒；急的（杀了人、记仇）只守游戏的 3 秒门 ----------
  const talk = (kind, gap, lines, urgent) => {
    if (!lines || !lines.length || T < 0.25) return false;
    if (T - mem.sayT < (urgent ? 3.05 : 4.2)) return false;
    const last = mem.cd[kind] === undefined ? -99 : mem.cd[kind];
    if (T - last < gap) return false;
    let i = Math.floor(Math.random() * lines.length);
    if (lines.length > 1 && lines[i] === mem.lastLine) i = (i + 1) % lines.length;
    const s = String(lines[i]).slice(0, 28);
    if (!s) return false;
    mem.sayT = T; mem.sayTxt = s; mem.lastLine = s; mem.cd[kind] = T;
    return true;
  };
  let myName = '';
  for (const k of world.tanks) if (k.id === me.id) myName = k.name || '';

  // ---------- 炮弹记账：谁刚开过炮、三连发的张角 ----------
  const cnt = {}, live = {};
  for (const b of bullets) {
    cnt[b.owner] = (cnt[b.owner] || 0) + 1; live[b.id] = 1;
    if (!mem.seen[b.id]) {
      mem.seen[b.id] = 1; mem.lastShot[b.owner] = T;
      if (b.owner === me.id && mem.pendTri && F - mem.pendTri.F <= 3) {
        const d = Math.abs(norm(Math.atan2(b.vy, b.vx) - mem.pendTri.a));
        if (d > 0.03 && d < 0.6) mem.spread = Math.max(mem.spread, d);
      }
    }
  }
  if (F % 60 === 0) {
    for (const id in mem.bc) if (!live[id]) delete mem.bc[id];
    for (const id in mem.seen) if (!live[id]) delete mem.seen[id];
  }
  // 轨迹缓存：pts[i] 是第 f0+i+1 帧的位置；b0 是算的时候已经弹过几次
  const getTraj = (b) => {
    let c = mem.bc[b.id];
    if (c && (c.full || c.f0 + c.pts.length - F >= 120)) return c;
    const left = LIFE - b.age;
    const secs = Math.min(2.6, left);
    c = { f0: F, pts: lib.predict(b, secs, FD) || [], full: secs >= left - FD, b0: b.bounces || 0 };
    mem.bc[b.id] = c;
    return c;
  };

  // ---------- 对手：速度、刚重生的无敌、弹夹 ----------
  const foes = [], diedNow = [];
  const fcap = SP * (brawl ? 1.6 : 1.08);
  for (const k of world.tanks) {
    if (k.id === me.id) continue;
    const was = mem.alive[k.id]; mem.alive[k.id] = !!k.alive;
    if (!k.alive) {
      mem.fp[k.id] = null; delete mem.fe[k.id];
      if (was === true) diedNow.push({ id: k.id, name: k.name || '那辆', human: !!k.human, x: k.x, y: k.y });
      continue;
    }
    if (was === false) { mem.spawnAt[k.id] = T; delete mem.fe[k.id]; }
    // 弹夹：记下它哪一刻打空的
    if (k.ammo === 0) { if (mem.fe[k.id] === undefined) mem.fe[k.id] = T; }
    else delete mem.fe[k.id];
    const p = mem.fp[k.id];
    let vx = 0, vy = 0;
    if (p) {
      const g = Math.max(1, F - p[2]) * FD;
      vx = (k.x - p[0]) / g; vy = (k.y - p[1]) / g;
      if (Math.sqrt(vx * vx + vy * vy) > fcap * 2.5) { vx = 0; vy = 0; }
      else { const o = mem.fv[k.id]; if (o) { vx = o[0] * 0.45 + vx * 0.55; vy = o[1] * 0.45 + vy * 0.55; } }
    }
    let s = Math.sqrt(vx * vx + vy * vy);
    if (s > fcap) { vx *= fcap / s; vy *= fcap / s; s = fcap; }
    mem.fv[k.id] = [vx, vy];
    mem.fp[k.id] = [k.x, k.y, F];
    const sa = mem.spawnAt[k.id];
    const inv = brawl && !!k.shielded && sa !== undefined && T - sa < (C.spawnShield || 0) + 0.15;
    foes.push({ id: k.id, name: k.name || '那辆', human: !!k.human, ammo: k.ammo, x: k.x, y: k.y, a: k.a, kills: k.kills || 0, shielded: !!k.shielded, inv: inv, vx: vx, vy: vy, fb: s > SP * 1.1 ? s / SP : 1 });
  }
  // 对面还要几秒才能再开炮（只算弹夹；0 就是随时能开）
  const foeReady = (f) => {
    if (f.ammo === undefined || f.ammo > 0) return 0;
    const e = mem.fe[f.id];
    return e === undefined ? CLIPR : Math.max(0, e + CLIPR - T);
  };

  // ---------- 算账：我打死了谁 ----------
  let killedNow = null;
  if ((me.kills || 0) > mem.killsSeen) {
    mem.streak += (me.kills || 0) - mem.killsSeen; mem.killsSeen = me.kills || 0;
    let bd = Infinity;
    for (const v of diedNow) { const d = dist(me.x, me.y, v.x, v.y); if (d < bd) { bd = d; killedNow = v; } }
    if (!killedNow) killedNow = { id: -1, name: '那辆', human: false };
  }

  if (!me.alive) {
    if (!mem.wasDead) {
      const kId = mem.nearOwner;
      if (kId !== null && kId !== undefined && kId !== me.id) { mem.deathsBy[kId] = (mem.deathsBy[kId] || 0) + 1; mem.killer = kId; }
      else mem.killer = null;
      mem.streak = 0;
    }
    mem.wasDead = true; mem.aim = null; mem.scanBest = null; return { move: 0, turn: 0, fire: false };
  }

  // ---------- 自己：重生/瞬移、加速倍率（实测）、卡墙 ----------
  const gapF = Math.max(1, F - mem.lastF);
  let moved = dist(me.x, me.y, mem.lp[0], mem.lp[1]);
  let respawned = false;
  if (mem.wasDead || moved > SP * 3 * gapF * FD) {
    respawned = mem.wasDead;
    mem.wasDead = false; mem.aim = null; mem.scanBest = null; mem.scanI = 0;
    mem.stuck = 0; mem.unstick = 0; mem.lastMv = 0; moved = 0;
    mem.st = 'hunt'; mem.stT = T; mem.hide = null; mem.flank = null;
  }
  if (me.fast > 0 && mem.lastMv > 0.95 && gapF === 1) {
    const r = moved / (SP * FD * mem.lastMv);
    if (r > 1.08 && r < 3) mem.boostObs = mem.boostObs ? mem.boostObs * 0.7 + r * 0.3 : r;
  }
  const myBoost = me.fast > 0 ? (mem.boostObs || 1.45) : 1;
  if (Math.abs(mem.lastMv) > 0.4 && moved < 0.3 * gapF) mem.stuck++;
  else mem.stuck = Math.max(0, mem.stuck - 2);
  if (mem.stuck > 18 && mem.unstick <= 0) {
    mem.unstick = 22; mem.unDir = mem.lastMv > 0 ? -1 : 1;
    mem.unTurn = Math.random() < 0.5 ? -1 : 1; mem.stuck = 0;
  }
  mem.lp = [me.x, me.y]; mem.lastF = F;

  // 重生：记着是谁
  if (respawned && brawl && mem.killer !== null) {
    let kt = null; for (const k of world.tanks) if (k.id === mem.killer) kt = k;
    if (kt) {
      const n = mem.deathsBy[kt.id] || 1;
      mem.grudge = { id: kt.id, name: kt.name, until: T + 15 };
      talk('grudge', 0, n >= 2 ? [kt.name + '，第' + n + '次了，这回换我。', '被' + kt.name + '收了' + n + '次，够了。']
        : ['刚才那发我记着，' + kt.name + '。', '回来了。' + kt.name + '在哪？', kt.name + '，别走。'], true);
    }
  }

  // ---------- 挑目标：单挑找最近；乱斗看距离、视线、无敌、带头的、记仇的、打空的、真人 ----------
  let tg = null;
  if (foes.length) {
    if (!brawl) {
      let bd = Infinity;
      for (const f of foes) { const d = dist(me.x, me.y, f.x, f.y); if (d < bd) { bd = d; tg = f; } }
    } else {
      let cur = null;
      for (const f of foes) if (f.id === mem.tgt) cur = f;
      if (cur && !cur.inv && F - mem.tgtF < 20) tg = cur;
      else {
        const cand = foes.slice().sort((p, q) => dist(me.x, me.y, p.x, p.y) - dist(me.x, me.y, q.x, q.y)).slice(0, 6);
        let bc = Infinity;
        for (const f of cand) {
          let c = dist(me.x, me.y, f.x, f.y);
          if (lib.blocked(me.x, me.y, f.x, f.y)) c += CELL * 2.5;
          if (f.inv) c += CELL * 10; else if (f.shielded) c += CELL * 1.5;
          c -= f.kills * CELL * 0.15;
          if (f.ammo === 0) c -= CELL * 0.8;
          if (f.human) c -= CELL * 0.3;
          if (mem.grudge && f.id === mem.grudge.id && T < mem.grudge.until) c -= CELL * 1.5;
          if (cur && f.id === cur.id) c -= CELL * 0.8;
          if (c < bc) { bc = c; tg = f; }
        }
        mem.tgt = tg ? tg.id : null; mem.tgtF = F;
      }
    }
  }
  const tgD = tg ? dist(me.x, me.y, tg.x, tg.y) : Infinity;
  let picked = false;
  if (tg && tg.id !== mem.tgId) { picked = mem.tgId !== null; mem.tgId = tg.id; mem.tgSince = T; }

  // ---------- 威胁：场上的弹（查缓存）+ 附近对手「下一帧就开」的虚拟弹（打空的对手按换弹时间推后） ----------
  const invF = me.spawnT > 0 ? F + Math.ceil(me.spawnT / FD) : 0;
  const threats = [];
  const thR = BS * 1.95 + 60;
  let nb = 140; mem.nearOwner = mem.nearOwner === undefined ? null : mem.nearOwner;
  let nearO = null;
  for (const b of bullets) {
    const db = dist(b.x, b.y, me.x, me.y);
    if (db < nb && !(b.owner === me.id && (b.bounces || 0) === 0)) { nb = db; nearO = b.owner; }
    if (db > thR) continue;
    const c = getTraj(b);
    threats.push({ f0: c.f0, pts: c.pts, own0: b.owner === me.id && c.b0 === 0, v: false, o: b.owner });
  }
  mem.nearOwner = nearO;
  const VH = 0.55;
  const addVirt = (x, y, a, dly, o) => {
    const m = lib.muzzle(x, y, a);
    if (lib.hitsWall(m[0], m[1], BR)) return;
    threats.push({ f0: F + dly, pts: lib.trace(m[0], m[1], a, VH + 0.05, FD) || [], own0: false, v: true, o: o });
  };
  if (T + VH >= CEASE) {
    const near = foes.filter(f => !f.inv || brawl).filter(f => dist(f.x, f.y, me.x, me.y) < BS * VH + CELL * 1.5)
      .sort((p, q) => dist(me.x, me.y, p.x, p.y) - dist(me.x, me.y, q.x, q.y)).slice(0, brawl ? 3 : 2);
    for (const f of near) {
      if ((cnt[f.id] || 0) >= MAXB) continue;
      const cr = foeReady(f);
      if (cr > VH + 0.05) continue;
      const ls = mem.lastShot[f.id];
      const rdy = Math.max(cr, ls === undefined ? 0 : Math.max(0, RELOAD - (T - ls)));
      const d0 = Math.max(Math.ceil(rdy / FD), T < CEASE ? Math.ceil((CEASE - T) / FD) : 0);
      addVirt(f.x, f.y, f.a, d0, f.id);
      if (!lib.blocked(f.x, f.y, me.x, me.y)) {
        const aa = Math.atan2(me.y - f.y, me.x - f.x);
        const rd = Math.ceil(Math.abs(norm(aa - f.a)) / (TR * FD));
        if (rd > 3 && rd < 20) addVirt(f.x, f.y, aa, Math.max(rd, d0), f.id);
      }
    }
  }

  // ---------- 对手的逃跑网 ----------
  const PST = 1 / 20, PN = 30, PH = PN * PST;
  const PM = [[1, 0], [1, -1], [1, 1], [1, -0.4], [1, 0.4], [-1, 0], [-1, -1], [-1, 1], [0, 0]];
  const slide = (x, y, nx, ny) => {
    if (!lib.hitsWall(nx, ny)) return [nx, ny];
    if (!lib.hitsWall(nx, y)) return [nx, y];
    if (!lib.hitsWall(x, ny)) return [x, ny];
    return [x, y];
  };
  const planAt = (arr, t) => {
    const f = t / PST;
    if (f <= 0) return arr[0];
    const i = Math.floor(f);
    if (i >= arr.length - 1) return arr[arr.length - 1];
    const u = f - i, a0 = arr[i], a1 = arr[i + 1];
    return [a0[0] + (a1[0] - a0[0]) * u, a0[1] + (a1[1] - a0[1]) * u];
  };
  const planD = (arr, t, bx, by) => {
    const f = t / PST;
    let px, py;
    if (f <= 0) { px = arr[0][0]; py = arr[0][1]; }
    else {
      const i = Math.floor(f);
      if (i >= arr.length - 1) { const l = arr[arr.length - 1]; px = l[0]; py = l[1]; }
      else { const u = f - i, a0 = arr[i], a1 = arr[i + 1]; px = a0[0] + (a1[0] - a0[0]) * u; py = a0[1] + (a1[1] - a0[1]) * u; }
    }
    const dx = bx - px, dy = by - py;
    return Math.sqrt(dx * dx + dy * dy);
  };

  let P = null, W = null, doomed = null, NPL = 0, wsum = 0, dW = 0;
  const tgMul = tg && tg.shielded ? 0.6 : 1;
  if (tg && !tg.inv && (!brawl || tgD < BS * 2.1)) {
    P = [];
    {
      let x = tg.x, y = tg.y; const arr = [[x, y]];
      for (let i = 1; i <= PN; i++) { const q = slide(x, y, x + tg.vx * PST, y + tg.vy * PST); x = q[0]; y = q[1]; arr.push(q); }
      P.push(arr);
    }
    const fsp = SP * tg.fb, fbk = BK * tg.fb;
    for (const pm of PM) {
      let x = tg.x, y = tg.y, a = tg.a; const arr = [[x, y]];
      const sp = pm[0] > 0 ? fsp * pm[0] : fbk * pm[0];
      for (let i = 1; i <= PN; i++) {
        a += pm[1] * TR * PST;
        if (sp !== 0) { const q = slide(x, y, x + Math.cos(a) * sp * PST, y + Math.sin(a) * sp * PST); x = q[0]; y = q[1]; }
        arr.push([x, y]);
      }
      P.push(arr);
    }
    NPL = P.length;

    // 猜测系数：每 0.2 秒对一次账，看它实际走了哪条
    let gf = mem.gf[tg.id];
    if (!gf || gf.length !== NPL) { gf = []; for (let p = 0; p < NPL; p++) gf.push(0); mem.gf[tg.id] = gf; }
    const SN = 12, sn = mem.snap;
    if (sn && sn.id === tg.id && F - sn.F >= SN) {
      if (F - sn.F <= SN + 2) {
        let md = Infinity; const ds = [];
        for (let p = 0; p < NPL; p++) { const d = dist(sn.pos[p][0], sn.pos[p][1], tg.x, tg.y); ds.push(d); if (d < md) md = d; }
        if (md < R) {
          let n = 0; for (let p = 0; p < NPL; p++) if (ds[p] <= md + 4) n++;
          for (let p = 0; p < NPL; p++) { gf[p] *= 0.96; if (ds[p] <= md + 4) gf[p] += 1 / n; }
        }
      }
      mem.snap = null;
    }
    if (!mem.snap || mem.snap.id !== tg.id) {
      const pos = []; for (const arr of P) pos.push(planAt(arr, SN * FD));
      mem.snap = { id: tg.id, F: F, pos: pos };
    }
    W = [];
    for (let p = 0; p < NPL; p++) { const w = 1 + Math.min(gf[p], 8) * 0.5 + (p === 0 ? 0.5 : 0); W.push(w); wsum += w; }

    // 已经在飞的弹盖住了哪些路线
    doomed = []; for (let p = 0; p < NPL; p++) doomed.push(false);
    const reach = (BS + SP * tg.fb) * PH + 40;
    for (const b of bullets) {
      if (dist(b.x, b.y, tg.x, tg.y) > reach) continue;
      const c = getTraj(b);
      const ownT = b.owner === tg.id;
      for (let p = 0; p < NPL; p++) {
        if (doomed[p]) continue;
        const arr = P[p];
        for (let s = 1; s <= 45; s++) {
          const i = F + 2 * s - c.f0 - 1;
          if (i < 0) continue;
          if (i >= c.pts.length) break;
          const q = c.pts[i];
          if (ownT && c.b0 + q[3] === 0) continue;
          if (planD(arr, 2 * s * FD, q[0], q[1]) < OFF) { doomed[p] = true; break; }
        }
      }
    }
    for (let p = 0; p < NPL; p++) if (doomed[p]) dW += W[p];
  }
  const others = [];
  for (const f of foes) { if (P && f === tg) continue; if (dist(me.x, me.y, f.x, f.y) < BS * 1.9) others.push(f); }
  if (others.length > 8) others.length = 8;

  // ---------- 评估一发：盖住多少路线、顺手打到谁、会不会弹回脚下 ----------
  const evalShot = (sx, sy, ang, dly, hor) => {
    const m = lib.muzzle(sx, sy, ang);
    if (lib.hitsWall(m[0], m[1], BR)) return null;
    const tr = lib.trace(m[0], m[1], ang, hor, 2 * FD) || [];
    const hit = [];
    for (let p = 0; p < NPL; p++) hit.push(false);
    let gainW = 0, covW = dW, hmin = Infinity, hmax = 0, selfT = Infinity, bonus = 0, hb = 0;
    const t0 = dly * FD;
    for (let i = 0; i < tr.length; i++) {
      const q = tr[i], t = q[2], bx = q[0], by = q[1];
      if (q[3] >= 1 && dist(bx, by, sx, sy) < DEF + 6) { selfT = t; break; }
      let stop = false;
      for (const o of others) {
        if (dist(bx, by, o.x, o.y) < OFF) {
          if (!o.inv) { bonus = Math.max(bonus, o.shielded ? 0.25 : 0.8); if (t < hmin) { hmin = t; hb = q[3]; } if (t > hmax) hmax = t; }
          stop = true; break;
        }
      }
      if (stop) break;
      if (P) {
        const tt = t + t0;
        if (tt > PH) continue;
        for (let p = 0; p < NPL; p++) {
          if (doomed[p] || hit[p]) continue;
          if (planD(P[p], tt, bx, by) < OFF) { hit[p] = true; gainW += W[p]; covW += W[p]; if (t < hmin) { hmin = t; hb = q[3]; } if (t > hmax) hmax = t; }
        }
      }
    }
    return { score: P ? covW / wsum : 0, gain: gainW, hmin: hmin, hmax: hmax, selfT: selfT, bonus: bonus, hb: hb };
  };
  // 这一发整条命里，最早什么时候弹回到脚边
  const retTime = (sx, sy, ang) => {
    const m = lib.muzzle(sx, sy, ang);
    if (lib.hitsWall(m[0], m[1], BR)) return Infinity;
    const tr = lib.trace(m[0], m[1], ang, LIFE, 2 * FD) || [];
    for (let i = 0; i < tr.length; i++) { const p = tr[i]; if (p[3] >= 1 && dist(p[0], p[1], sx, sy) < DEF + 14) return p[2]; }
    return Infinity;
  };
  const consider = (ang) => {
    const dly = Math.ceil(Math.abs(norm(ang - me.a)) / (TR * FD)) + 1;
    const s = evalShot(me.x, me.y, ang, dly, 1.9);
    if (!s || (s.gain <= 0 && s.bonus <= 0) || s.hmin > 1.6) return null;
    const v = s.score * tgMul + s.bonus;
    if (!(s.selfT >= 1.2 || (v >= 0.9 && s.selfT > s.hmax + 0.2 && s.selfT > 0.5))) return null;
    return { ang: ang, score: v, val: v * 3 - dly * FD * 1.5 - s.hmin * 0.6, F: F, hb: s.hb };
  };
  const leadAng = (sx, sy) => {
    let px = tg.x, py = tg.y, t = dist(sx, sy, px, py) / BS;
    for (let i = 0; i < 3; i++) {
      if (P) { const q = planAt(P[0], t); px = q[0]; py = q[1]; } else { px = tg.x + tg.vx * t; py = tg.y + tg.vy * t; }
      t = Math.max(0, dist(sx, sy, px, py) - (R + BR)) / BS + FD;
    }
    return Math.atan2(py - sy, px - sx);
  };

  // ---------- 找角度：滚动扫一圈 + 直瞄提前量，每帧只算一小份 ----------
  if (T > 0.3 && (P || others.length)) {
    if (mem.aim) mem.aim = consider(mem.aim.ang);
    const NA = 64, PER = brawl ? 4 : 5, off = (mem.sweep % 4) * 0.25;
    for (let j = 0; j < PER; j++) {
      const c = consider(-PI + (mem.scanI + 0.5 + off) * 2 * PI / NA);
      if (c && (!mem.scanBest || c.val > mem.scanBest.val)) mem.scanBest = c;
      mem.scanI++;
      if (mem.scanI >= NA) {
        mem.scanI = 0; mem.sweep++;
        let sb = mem.scanBest; mem.scanBest = null;
        if (sb) {
          for (const o of [-0.05, -0.025, 0.025, 0.05]) { const c2 = consider(sb.ang + o); if (c2 && c2.val > sb.val) sb = c2; }
          if (!mem.aim || sb.val > mem.aim.val) mem.aim = sb;
        }
      }
    }
    if (P && !lib.blocked(me.x, me.y, tg.x, tg.y)) {
      const la = leadAng(me.x, me.y), base = Math.atan2(tg.y - me.y, tg.x - me.x);
      for (const a of [la, la + 0.06, la - 0.06, base]) {
        const c = consider(a);
        if (c && (!mem.aim || c.val > mem.aim.val)) mem.aim = c;
      }
    }
  } else mem.aim = null;

  // ---------- 道具 ----------
  if (items.length && F - mem.itemF >= 15) {
    mem.itemF = F; mem.item = null;
    let bv = Infinity;
    for (const it of items) {
      if (dist(me.x, me.y, it.x, it.y) > CELL * 5) continue;
      const pl = ((lib.path(me.x, me.y, it.x, it.y) || []).length + 0.5) * CELL;
      if (pl > CELL * (brawl ? 5 : 3)) continue;
      let v = pl - (it.type === 'shield' ? CELL * 1.5 : it.type === 'triple' ? CELL : CELL * 0.5);
      if (it.type === 'shield' && me.shield > 0) v += CELL * 3;
      if (v < bv) { bv = v; mem.item = it.id; }
    }
  } else if (!items.length) mem.item = null;
  let itemObj = null;
  if (mem.item !== null) for (const it of items) if (it.id === mem.item) itemObj = it;

  // ---------- 状态机 ----------
  const empty = myAmmo <= 0 || myClipT > 0;
  const los = tg ? !lib.blocked(me.x, me.y, tg.x, tg.y) : false;
  const tgReady = tg ? foeReady(tg) : 0;
  const timeLeft = (C.maxTime || 90) - T;
  // 朝对手那条路上、我现在还看得见的最远一个路口：蹲点和换弹时就盯着它
  if (tg && (F - mem.wpF >= 10 || mem.wpId !== tg.id)) {
    const p = lib.path(me.x, me.y, tg.x, tg.y) || [];
    let w = p.length ? p[0] : [tg.x, tg.y];
    for (let i = 0; i < Math.min(p.length, 5); i++) { if (!lib.blocked(me.x, me.y, p[i][0], p[i][1])) w = p[i]; else break; }
    mem.wp = w; mem.wpF = F; mem.wpId = tg.id; mem.pl = p.length;
  }
  const stall = T - Math.max(mem.lastFireT, mem.tgSince, CEASE);

  let st;
  if (!tg) st = itemObj ? 'loot' : 'hunt';
  else if (T < CEASE) st = 'open';
  else if (empty) st = 'reload';
  else if (tgReady > 0.45 && tgD < CELL * 5.5 && !tg.inv) st = 'rush';
  else if (itemObj && (tgD > CELL * 2.5 || !los)) st = 'loot';
  else if ((brawl && timeLeft < 12) || (!brawl && T > 62)) st = 'reap';
  else if (mem.st === 'flank' && mem.flank && T - mem.stT < 5 && !los) st = 'flank';
  else if (mem.st === 'camp' && T - mem.stT < 3 && !los && me.bullets >= 2) st = 'camp';
  else if (!los && tgD < CELL * 6 && stall > 5 && T - mem.flankEnd > 6) st = 'flank';
  else if (!los && me.bullets >= 3 && mem.pl <= 3 && T - mem.campEnd > 5) st = 'camp';
  else st = (los || (mem.aim && mem.aim.score >= 0.3)) ? 'duel' : 'hunt';

  // 绕后：挑一个能看见它、而且角度跟我现在不一样的格子
  if (st === 'flank' && mem.st !== 'flank') {
    mem.flank = null;
    const fc = lib.cellOf(tg.x, tg.y), mc = lib.cellOf(me.x, me.y);
    const ap = Math.atan2(me.y - tg.y, me.x - tg.x);
    let bs = -Infinity;
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!dx && !dy) continue;
      const cx = fc[0] + dx, cy = fc[1] + dy;
      if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS || (cx === mc[0] && cy === mc[1])) continue;
      const p = lib.center(cx, cy);
      if (lib.blocked(p[0], p[1], tg.x, tg.y)) continue;
      const pl = (lib.path(me.x, me.y, p[0], p[1]) || []).length;
      if (pl === 0 || pl > 7) continue;
      const ang = Math.abs(norm(Math.atan2(p[1] - tg.y, p[0] - tg.x) - ap));
      const s = ang * 90 - pl * 45 - Math.abs(dist(p[0], p[1], tg.x, tg.y) - CELL * 2) * 0.5;
      if (s > bs) { bs = s; mem.flank = p; mem.flankDir = dirWord(p[0] - tg.x, p[1] - tg.y); }
    }
    if (!mem.flank) { st = 'hunt'; mem.flankEnd = T; }
  }
  const entered = st !== mem.st;
  if (entered) {
    if (mem.st === 'flank') mem.flankEnd = T;
    if (mem.st === 'camp') mem.campEnd = T;
    mem.st = st; mem.stT = T;
  }

  // ---------- 说话：先说真发生的事，再说状态 ----------
  if (killedNow) {
    const vn = killedNow.name, left = foes.length;
    let lines, kind = 'kill';
    if (mem.grudge && killedNow.id === mem.grudge.id) { kind = 'revenge'; lines = ['还你了，' + vn + '。', '这笔账平了。', '一报还一报。']; mem.grudge = null; }
    else if (mem.streak >= 3) lines = ['连着' + mem.streak + '个，手热。', '第' + mem.streak + '个，下一个谁？', mem.streak + '连，别排队。'];
    else if (!brawl && !left) lines = killedNow.human ? ['真人也一样，一发。', '打完收工。', '这局我的。'] : ['打完收工。', '就这样。', Math.round(T) + '秒，结束。'];
    else if (killedNow.human) lines = [vn + '，下把再来。', '手感不错，可惜。', '第' + me.kills + '个，是真人。'];
    else lines = [vn + '，倒了。', '第' + me.kills + '个。', '收了，还剩' + left + '个。', '算到了。'];
    talk(kind, brawl ? 6 : 0, lines, true);
  }
  // 开局：跟老对手算旧账
  if (!mem.openSaid && tg && T > 0.3 && T < 2.5) {
    mem.openSaid = true;
    const rec = me.rivals && me.rivals[tg.name];
    if (rec && rec.games > 0) {
      const w = rec.wins || 0, l = rec.losses || 0;
      if (rec.last === 'lost') talk('open', 0, ['上次输给你，记着呢。', '旧账' + w + '比' + l + '，今天翻。']);
      else if (w > l) talk('open', 0, [tg.name + '，' + w + '比' + l + '，我领先。', '又是你。' + w + '比' + l + '了。']);
      else talk('open', 0, [rec.games + '局了，老熟人。', w + '比' + l + '，今天分个高下。']);
    } else if (tg.human) talk('open', 0, ['真人？那我认真点。', '对面有人在开，好。']);
    else if (!brawl) talk('open', 0, ['冷却' + fmt1(CEASE) + '秒，先看路。', '迷宫不错，开始吧。']);
  }
  // 听见别人说话：回嘴（真人、点我名、近处单挑的才回）
  for (const k of world.tanks) {
    if (k.id === me.id) continue;
    const s = k.say || '';
    if (!s) { mem.heard[k.id] = ''; continue; }
    if (s === mem.heard[k.id]) continue;
    mem.heard[k.id] = s;
    const mine = myName && s.indexOf(myName) >= 0;
    if (!(k.human || mine || (!brawl && k.alive && dist(me.x, me.y, k.x, k.y) < CELL * 5))) continue;
    let lines;
    if (hasAny(s, ['不打', '停火', '休战', '和平', '别打', '算了'])) lines = ['嘴上停火，炮口可没停。', '你先把炮口挪开。', '我夹里还' + myAmmo + '发，你说呢。'];
    else if (hasAny(s, ['菜', '弱', '垃圾', '废', '笨'])) lines = ['计分板上' + (me.kills || 0) + '比' + (k.kills || 0) + '。', '菜不菜，打完再说。'];
    else if (hasAny(s, ['换弹', '打空', '没子弹', '没弹'])) lines = ['听见了，你空了。', '换弹？我数着呢。'];
    else if (mine) lines = ['叫我？在呢。', '点我名干嘛，' + myAmmo + '发还在。'];
    else if (k.human) lines = ['说话归说话，弹照打。', '嘴挺快，手呢？', '听着呢，继续。'];
    else lines = ['少说两句。', '台词背得挺熟。'];
    talk('reply', 12, lines);
    break;
  }
  // 对面只剩一发
  if (tg && tg.ammo === 1 && tgD < CELL * 5 && !mem.foeLowSaid[tg.id + ':' + Math.floor(T / 10)]) {
    if (talk('foelow', 15, ['你就剩1发了。', '最后一发，省着点用。', tg.name + '，夹里还1发。'])) mem.foeLowSaid[tg.id + ':' + Math.floor(T / 10)] = 1;
  }
  // 换目标
  if (picked && tg && brawl && tgD < CELL * 7) {
    talk('pick', 16, tg.ammo === 0 ? [tg.name + '没子弹，就你了。', '先收' + tg.name + '，它空了。']
      : tg.human ? ['真人' + tg.name + '，过来。', tg.name + '，你了。'] : [tg.name + '，你了。', '下一个，' + tg.name + '。', '盯上' + tg.name + '。']);
  }
  // 状态的话
  if (entered || T - mem.stT < 0.5) {
    const cells = tg ? Math.max(1, Math.round(tgD / CELL)) : 0;
    if (st === 'reload') talk('reload', 12, ['空了，换弹' + fmt1(CLIPR) + '秒。', CLIP + '发打完，先缩一下。', tg && los ? '等我' + fmt1(myClipT) + '秒。' : '换弹，别催。']);
    else if (st === 'rush') talk('rush', 10, [tg.name + '打空了，上！', '没子弹了吧？我来了。', '趁你换弹，' + fmt1(tgReady) + '秒够了。', '夹子空了还站那儿？']);
    else if (st === 'loot' && itemObj) {
      const ic = Math.max(1, Math.round(dist(me.x, me.y, itemObj.x, itemObj.y) / CELL));
      talk('loot', 18, ({ shield: ['护盾，' + ic + '格，去拿。', '那个盾是我的。'], triple: ['三连发，归我。', ic + '格外有三连，顺路。'], fast: ['加速，借过。', '先拿个鞋。'] })[itemObj.type] || ['这个我要了。']);
    }
    else if (st === 'flank') talk('flank', 16, ['正面' + Math.round(stall) + '秒没机会，我绕。', '从' + mem.flankDir + '边摸过去。', tg.name + '，回头看看。']);
    else if (st === 'camp') talk('camp', 18, ['场上' + me.bullets + '发在弹，让它们干活。', '蹲这个口，等你出来。', '不追了，你自己会来。']);
    else if (st === 'reap') talk('reap', 30, brawl ? ['最后' + Math.round(timeLeft) + '秒，收人头。', '我' + (me.kills || 0) + '个，还不够。'] : [Math.round(T) + '秒了，不拖了。', '拖成平局没意思，来。']);
    else if (st === 'duel' && tg) talk('duel', 20, [cells + '格外，看见了。', '在那儿。', tg.human ? '真人，认真点。' : '找到你了，' + tg.name + '。']);
  }
  if (st === 'hunt' && tg && T - mem.stT > 3 && T - mem.huntSaid > 25) {
    if (talk('hunt', 25, [tg.name + '躲哪去了？', '去找' + tg.name + '。', mem.pl > 1 ? '还有' + mem.pl + '格路。' : '就在隔壁。'])) mem.huntSaid = T;
  }

  // ---------- 开炮门槛：按状态调 ----------
  // 时间越长门槛越低：对着会躲的人也要持续压
  let thr = brawl ? 0.5 : (T < 20 ? 0.72 : T < 40 ? 0.62 : T < 65 ? 0.52 : 0.42);
  if (me.bullets === 0) thr -= 0.05;
  if (st === 'rush') thr -= 0.12;           // 它开不了炮，可以放开打
  else if (st === 'reap') thr -= 0.08;
  const SUP = 0.3, supCd = brawl ? 0.7 : 0.9;
  const supCap = (st === 'rush' || st === 'reap') ? 2 : 1;
  const canSup = me.bullets <= supCap && T - mem.lastFireT > supCd && myAmmo >= 2;   // 最后一发不拿来压制
  const aimOk = !!mem.aim && (mem.aim.score >= thr || (mem.aim.score >= SUP && canSup));

  // ---------- 走位 ----------
  const turnTo = (ang) => clamp(norm(ang - me.a) / (TR * FD), -1, 1);
  const steer = (tx, ty) => {
    const diff = norm(Math.atan2(ty - me.y, tx - me.x) - me.a), ad = Math.abs(diff);
    if (ad > 2.3 && dist(me.x, me.y, tx, ty) < CELL * 1.6) {
      const db = norm(diff - PI);
      return [Math.abs(db) < 0.4 ? -1 : -0.3, clamp(db / (TR * FD) * 0.5, -1, 1)];
    }
    return [ad < 0.3 ? 1 : (ad < 0.8 ? 0.45 : 0), clamp(diff / (TR * FD) * 0.5, -1, 1)];
  };
  const navTo = (tx, ty) => {
    const p = lib.path(me.x, me.y, tx, ty) || [];
    let wp = null;
    if (!p.length) wp = [tx, ty];
    else {
      for (let i = Math.min(p.length, 4) - 1; i >= 0; i--) if (!lib.blocked(me.x, me.y, p[i][0], p[i][1], R - 1)) { wp = p[i]; break; }
      if (!wp) { const c = lib.cellOf(me.x, me.y), cc = lib.center(c[0], c[1]); wp = dist(me.x, me.y, cc[0], cc[1]) > 8 ? cc : p[0]; }
    }
    return steer(wp[0], wp[1]);
  };
  const wob = Math.sin(T * 4.2 + me.id * 1.7) > 0 ? 0.45 : -0.45;   // 只压制、不是稳中的时候，别站桩

  let gm = 0, gt = 0;
  if (mem.unstick > 0) {
    mem.unstick--; gm = mem.unDir; gt = mem.unTurn * 0.6;
  } else if (st === 'reload') {
    const soon = myClipT > 0 && myClipT < 0.3;
    if (soon && mem.aim) {
      gt = turnTo(mem.aim.ang); gm = 0;                 // 快换好了：先把炮口摆好
    } else if (tg && los && tgD < CELL * 5.5) {
      // 被看着：退到一个它看不见的格子
      if (!mem.hide || T - mem.hideT > 0.6) {
        mem.hide = null; mem.hideT = T;
        const c = lib.cellOf(me.x, me.y); let bs = -Infinity;
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
          const cx = c[0] + dx, cy = c[1] + dy;
          if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) continue;
          const p = lib.center(cx, cy);
          if (!lib.blocked(p[0], p[1], tg.x, tg.y, R * 0.6)) continue;
          const pl = (dx || dy) ? (lib.path(me.x, me.y, p[0], p[1]) || []).length : 0;
          if (pl > 3 || ((dx || dy) && pl === 0)) continue;
          const dt = dist(p[0], p[1], tg.x, tg.y);
          const s = -pl * CELL - (dt < CELL * 1.6 ? 250 : 0) + Math.min(dt, CELL * 4) * 0.25;
          if (s > bs) { bs = s; mem.hide = p; }
        }
      }
      if (mem.hide) { const r = navTo(mem.hide[0], mem.hide[1]); gm = r[0]; gt = r[1]; }
      else { gt = turnTo(Math.atan2(tg.y - me.y, tg.x - me.x)); gm = -0.8; }   // 没处躲：面朝它倒车拉开
    } else if (tg && mem.wp) {
      gt = turnTo(Math.atan2(mem.wp[1] - me.y, mem.wp[0] - me.x)); gm = 0;     // 看不见我：盯着它会出来的口子
    }
  } else if (aimOk) {
    gt = turnTo(mem.aim.ang);
    if (st === 'rush' && tg && los && tgD > CELL * 1.3 && Math.abs(norm(Math.atan2(tg.y - me.y, tg.x - me.x) - me.a)) < 0.5) gm = 0.7;
    else if (mem.aim.score < thr) gm = wob * 0.8;
    else gm = 0;
  } else if (st === 'loot' && itemObj) {
    const r = navTo(itemObj.x, itemObj.y); gm = r[0]; gt = r[1];
  } else if (st === 'flank' && mem.flank) {
    const r = navTo(mem.flank[0], mem.flank[1]); gm = r[0]; gt = r[1];
    if (dist(me.x, me.y, mem.flank[0], mem.flank[1]) < CELL * 0.3) { mem.flank = null; }
  } else if (st === 'camp' && mem.wp) {
    gt = turnTo(Math.atan2(mem.wp[1] - me.y, mem.wp[0] - me.x)); gm = 0;
  } else if (tg) {
    const aggressive = st === 'rush' || st === 'reap';
    if (los && tgD < CELL * 3.2) {
      const la = leadAng(me.x, me.y);
      gt = turnTo(la);
      const near = aggressive ? CELL * 0.8 : CELL * 0.9, far = aggressive ? CELL * 1.3 : CELL * 2.2;
      if (tgD < near) gm = -0.6;
      else if (tgD > far && Math.abs(norm(la - me.a)) < 0.5) gm = aggressive ? 0.8 : 0.5;
      else gm = aggressive ? 0 : wob * 0.6;
    } else if (los && !lib.blocked(me.x, me.y, tg.x, tg.y, R - 1)) {
      const r = steer(tg.x, tg.y); gm = r[0]; gt = r[1];
    } else {
      const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1];
    }
  }

  // ---------- 躲：试十几种走法，查缓存的轨迹，挑最晚挨打、离得最远、又别太偏离本意的 ----------
  const NS = 33, ST = 2;
  const sim = (mv, tn) => {
    let x = me.x, y = me.y, a = me.a, rT = Infinity, vT = Infinity, clr = 99, late = 0, who = null;
    const dd = (mv >= 0 ? SP : BK) * myBoost * mv * FD * ST, da = tn * TR * FD * ST;
    for (let k = 1; k <= NS; k++) {
      a += da;
      if (dd !== 0) {
        const nx = x + Math.cos(a) * dd, ny = y + Math.sin(a) * dd;
        if (!lib.hitsWall(nx, ny)) { x = nx; y = ny; }
        else if (!lib.hitsWall(nx, y)) x = nx;
        else if (!lib.hitsWall(x, ny)) y = ny;
      }
      const f = F + k * ST;
      if (f < invF) continue;
      const tk = k * ST * FD;
      for (let q = 0; q < threats.length; q++) {
        const th = threats[q];
        if (th.v) { if (vT !== Infinity || tk > VH) continue; }
        const i = f - th.f0 - 1;
        if (i < 0 || i >= th.pts.length) continue;
        const p = th.pts[i];
        if (th.own0 && p[3] === 0) continue;
        const dx = p[0] - x, dy = p[1] - y;
        const d = Math.sqrt(dx * dx + dy * dy) - DEF;
        if (d < 0) { if (th.v) vT = tk; else { rT = tk; who = th.o; break; } }
        else if (!th.v) { const w = d + k * 0.6; if (w < clr) clr = w; }
      }
      if (rT !== Infinity) break;
    }
    if (rT === Infinity) {
      // 停在终点再看 0.8 秒：别停在自己（或别人）弹的回程上
      for (let k = NS + 1; k <= NS + 24 && !late; k++) {
        const f = F + k * ST;
        if (f < invF) continue;
        for (let q = 0; q < threats.length; q++) {
          const th = threats[q];
          if (th.v) continue;
          const i = f - th.f0 - 1;
          if (i < 0 || i >= th.pts.length) continue;
          const p = th.pts[i];
          if (th.own0 && p[3] === 0) continue;
          if (dist(p[0], p[1], x, y) < DEF + 3) { late = 1; break; }
        }
      }
    }
    return { rT: rT, vT: vT, clr: clr, late: late, who: who };
  };

  let choice = [gm, gt], calm = true;
  if (threats.length) {
    const g = sim(gm, gt);
    if (g.rT !== Infinity || g.vT !== Infinity || g.clr < 6 || g.late) {
      calm = false;
      const cands = [[gm, gt, g]];
      for (const mv of [1, 0.5, 0, -0.5, -1]) {
        for (const tn of [-1, 0, 1]) cands.push([mv, tn, null]);
        if (gt !== 0 && Math.abs(gt) !== 1) cands.push([mv, gt, null]);
      }
      cands.push([1, 0.5, null], [1, -0.5, null]);
      let bs = -Infinity;
      for (const c of cands) {
        const r = c[2] || sim(c[0], c[1]);
        const eff = Math.min(r.rT, r.vT + 0.35);
        let s = (eff === Infinity ? 140 : eff * 100) + Math.min(r.clr, 30) * 0.6 - r.late * 20
          - 4 * Math.abs(c[0] - gm) - 2 * Math.abs(c[1] - gt);
        if (brawl && me.shield > 0 && r.rT !== Infinity) s += 30;
        if (s > bs) { bs = s; choice = [c[0], c[1]]; }
      }
      if (g.rT !== Infinity && g.rT < 0.6) {
        if (g.who === me.id) talk('dodge', 14, ['自己的弹，让一让。', '差点被自己坑了。', '这发是我的，躲开。']);
        else {
          let nm = ''; for (const k of world.tanks) if (k.id === g.who) nm = k.name || '';
          talk('dodge', 14, nm ? [nm + '那发，偏了。', '擦着过去的。', '看见了，往哪打呢。'] : ['擦着过去的。', '看见了。']);
        }
      }
    }
  }
  const mvOut = clamp(choice[0], -1, 1), tnOut = clamp(choice[1], -1, 1);

  // ---------- 开炮：按下一帧真实的朝向和位置算，整条命追一遍；弹夹空着不开 ----------
  let fire = false;
  const clipOk = (myAmmo > 0 && myClipT <= 0) || (myClipT > 0 && myClipT <= FD * 0.999);
  const fireReady = foes.length && clipOk && T + FD >= CEASE - 1e-6 && me.reload <= FD * 1.01 && me.bullets < MAXB;
  if (fireReady && (P || others.length)) {
    const a1 = norm(me.a + tnOut * TR * FD);
    const dd = (mvOut >= 0 ? SP : BK) * myBoost * mvOut * FD;
    let x1 = me.x + Math.cos(a1) * dd, y1 = me.y + Math.sin(a1) * dd;
    if (lib.hitsWall(x1, y1)) { x1 = me.x; y1 = me.y; }
    const s = evalShot(x1, y1, a1, 0, 2.0);
    if (s && (s.gain > 0 || s.bonus > 0) && s.hmin <= 1.7) {
      const val = s.score * tgMul + s.bonus;
      const capS = Math.max(1, Math.min(MAXB - 1, brawl ? 4 : 3) + (st === 'rush' ? 1 : 0));
      const strong = val >= thr && me.bullets < Math.min(capS, MAXB - 1 > 0 ? MAXB - 1 : 1);
      const sup = !strong && val >= SUP && canSup && s.hmin <= 1.2 && calm;
      if (strong || sup) {
        let ret = retTime(x1, y1, a1);
        if (me.triple > 0) { const spd = mem.spread || 0.2; ret = Math.min(ret, retTime(x1, y1, a1 - spd), retTime(x1, y1, a1 + spd)); }
        const sure = val >= 0.92 && s.hmax + 0.12 < ret && ret > 0.45;
        if (strong && (ret >= 1.1 || sure)) fire = true;
        else if (sup && ret >= 2.2) fire = true;
        if (fire) {
          mem.lastFireT = T;
          if (me.triple > 0) mem.pendTri = { a: a1, F: F };
          let lines;
          if (myAmmo === 1) lines = ['最后一发，送你。', '夹里最后一发。'];
          else if (strong && s.hb >= 2) lines = [s.hb + '次反弹，到你那正好。', '看墙，' + s.hb + '个弯。', '这发拐' + s.hb + '下。'];
          else if (strong && val >= 0.9) lines = ['这发躲不掉。', '收网。', '往哪躲都在里面。'];
          else if (strong) lines = ['接着。', '算好了。', '还剩' + (myAmmo - 1) + '发，慢慢来。'];
          else lines = ['先封路。', '赶一赶。', '往哪跑？'];
          talk('fire', 10, lines);
        }
      }
    }
  }

  mem.lastMv = mvOut;
  return { move: mvOut, turn: tnOut, fire: fire, say: T - mem.sayT < 0.5 ? mem.sayTxt : '' };
}
