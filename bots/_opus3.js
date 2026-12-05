// Tankyard 机器人 v3（opus）
// 1. 对手接下来 1.5 秒可能走的十条路线当成一张网：已经在飞的弹盖住的不算，新的一发去盖剩下的；
//    哪条路线对手平时最爱走（每 0.2 秒对一次账），那条权重更高。
// 2. 开炮前把这一发整条命（bulletLife）追一遍，弹回脚下太早就不开；三连发两侧的也追。
// 3. 物理是确定的：每发炮弹的轨迹按编号缓存，躲避、补网、自查都查表。所有数值从 lib.CFG 读。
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

function brain(me, world, lib, mem) {
  const C = lib.CFG, PI = Math.PI;
  const FD = C.dt || 1 / 60;
  const R = C.tankR, BR = C.bulletR, BS = C.bulletSpeed, SP = C.speed, BK = C.back, TR = C.turn;
  const LIFE = C.bulletLife, MAXB = C.maxBullets, RELOAD = C.reload;
  const CEASE = C.ceasefire || 0;
  const OFF = R * 0.88 + BR;      // 打中别人：略保守
  const DEF = R + BR + 1;         // 自己挨打：略放宽
  const brawl = world.mode === 'brawl';
  const CELL = world.cell || C.cell;
  const T = world.t, F = Math.round(T / FD);
  const norm = lib.norm, clamp = lib.clamp;
  const dist = (a, b, c, d) => { const dx = c - a, dy = d - b; return Math.sqrt(dx * dx + dy * dy); };
  const bullets = world.bullets || [];
  const items = world.items || [];

  if (!mem.init) {
    mem.init = 1;
    mem.fp = {}; mem.fv = {}; mem.alive = {}; mem.spawnAt = {};
    mem.bc = {}; mem.seen = {}; mem.lastShot = {}; mem.gf = {};
    mem.snap = null; mem.scanI = 0; mem.sweep = 0; mem.scanBest = null; mem.aim = null;
    mem.stuck = 0; mem.unstick = 0; mem.unDir = -1; mem.unTurn = 1;
    mem.lp = [me.x, me.y]; mem.lastF = F; mem.lastMv = 0; mem.wasDead = false;
    mem.lastFireT = -99; mem.tgt = null; mem.tgtF = -99;
    mem.item = null; mem.itemF = -99; mem.pendTri = null; mem.spread = 0; mem.boostObs = 0;
    mem.sayT = -99; mem.sayTxt = '';
  }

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

  // ---------- 对手：速度、刚重生的无敌 ----------
  const foes = [];
  const fcap = SP * (brawl ? 1.6 : 1.08);
  for (const k of world.tanks) {
    if (k.id === me.id) continue;
    const was = mem.alive[k.id]; mem.alive[k.id] = !!k.alive;
    if (!k.alive) { mem.fp[k.id] = null; continue; }
    if (was === false) mem.spawnAt[k.id] = T;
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
    foes.push({ id: k.id, x: k.x, y: k.y, a: k.a, kills: k.kills || 0, shielded: !!k.shielded, inv: inv, vx: vx, vy: vy, fb: s > SP * 1.1 ? s / SP : 1 });
  }

  if (!me.alive) { mem.wasDead = true; mem.aim = null; mem.scanBest = null; return { move: 0, turn: 0, fire: false }; }

  // ---------- 自己：重生/瞬移、加速倍率（实测）、卡墙 ----------
  const gapF = Math.max(1, F - mem.lastF);
  let moved = dist(me.x, me.y, mem.lp[0], mem.lp[1]);
  if (mem.wasDead || moved > SP * 3 * gapF * FD) {
    mem.wasDead = false; mem.aim = null; mem.scanBest = null; mem.scanI = 0;
    mem.stuck = 0; mem.unstick = 0; mem.lastMv = 0; moved = 0;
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

  // ---------- 挑目标 ----------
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
          if (cur && f.id === cur.id) c -= CELL * 0.8;
          if (c < bc) { bc = c; tg = f; }
        }
        mem.tgt = tg ? tg.id : null; mem.tgtF = F;
      }
    }
  }
  const tgD = tg ? dist(me.x, me.y, tg.x, tg.y) : Infinity;

  // ---------- 威胁：场上的弹（查缓存）+ 附近对手「下一帧就开」的虚拟弹 ----------
  const invF = me.spawnT > 0 ? F + Math.ceil(me.spawnT / FD) : 0;
  const threats = [];
  const thR = BS * 1.95 + 60;
  for (const b of bullets) {
    if (dist(b.x, b.y, me.x, me.y) > thR) continue;
    const c = getTraj(b);
    threats.push({ f0: c.f0, pts: c.pts, own0: b.owner === me.id && c.b0 === 0, v: false });
  }
  const VH = 0.55;
  const addVirt = (x, y, a, dly) => {
    const m = lib.muzzle(x, y, a);
    if (lib.hitsWall(m[0], m[1], BR)) return;
    threats.push({ f0: F + dly, pts: lib.trace(m[0], m[1], a, VH + 0.05, FD) || [], own0: false, v: true });
  };
  if (T + VH >= CEASE) {
    const near = foes.filter(f => !f.inv || brawl).filter(f => dist(f.x, f.y, me.x, me.y) < BS * VH + CELL * 1.5)
      .sort((p, q) => dist(me.x, me.y, p.x, p.y) - dist(me.x, me.y, q.x, q.y)).slice(0, brawl ? 3 : 2);
    for (const f of near) {
      if ((cnt[f.id] || 0) >= MAXB) continue;
      const ls = mem.lastShot[f.id];
      const rdy = ls === undefined ? 0 : Math.max(0, RELOAD - (T - ls));
      const d0 = Math.max(Math.ceil(rdy / FD), T < CEASE ? Math.ceil((CEASE - T) / FD) : 0);
      addVirt(f.x, f.y, f.a, d0);
      if (!lib.blocked(f.x, f.y, me.x, me.y)) {
        const aa = Math.atan2(me.y - f.y, me.x - f.x);
        const rd = Math.ceil(Math.abs(norm(aa - f.a)) / (TR * FD));
        if (rd > 3 && rd < 20) addVirt(f.x, f.y, aa, Math.max(rd, d0));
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
    let gainW = 0, covW = dW, hmin = Infinity, hmax = 0, selfT = Infinity, bonus = 0;
    const t0 = dly * FD;
    for (let i = 0; i < tr.length; i++) {
      const q = tr[i], t = q[2], bx = q[0], by = q[1];
      if (q[3] >= 1 && dist(bx, by, sx, sy) < DEF + 6) { selfT = t; break; }
      let stop = false;
      for (const o of others) {
        if (dist(bx, by, o.x, o.y) < OFF) {
          if (!o.inv) { bonus = Math.max(bonus, o.shielded ? 0.25 : 0.8); if (t < hmin) hmin = t; if (t > hmax) hmax = t; }
          stop = true; break;
        }
      }
      if (stop) break;
      if (P) {
        const tt = t + t0;
        if (tt > PH) continue;
        for (let p = 0; p < NPL; p++) {
          if (doomed[p] || hit[p]) continue;
          if (planD(P[p], tt, bx, by) < OFF) { hit[p] = true; gainW += W[p]; covW += W[p]; if (t < hmin) hmin = t; if (t > hmax) hmax = t; }
        }
      }
    }
    return { score: P ? covW / wsum : 0, gain: gainW, hmin: hmin, hmax: hmax, selfT: selfT, bonus: bonus };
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
    return { ang: ang, score: v, val: v * 3 - dly * FD * 1.5 - s.hmin * 0.6, F: F };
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

  // 时间越长门槛越低：对着会躲的人也要持续压
  let thr = brawl ? 0.5 : (T < 20 ? 0.72 : T < 40 ? 0.62 : T < 65 ? 0.52 : 0.42);
  if (me.bullets === 0) thr -= 0.05;
  const SUP = 0.3, supCd = brawl ? 0.7 : 0.9;
  const canSup = me.bullets <= 1 && T - mem.lastFireT > supCd;
  const aimOk = !!mem.aim && (mem.aim.score >= thr || (mem.aim.score >= SUP && canSup));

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

  let gm = 0, gt = 0;
  if (mem.unstick > 0) {
    mem.unstick--; gm = mem.unDir; gt = mem.unTurn * 0.6;
  } else if (aimOk) {
    gt = turnTo(mem.aim.ang); gm = 0;
  } else if (itemObj && (!tg || tgD > CELL * 2.5 || lib.blocked(me.x, me.y, tg.x, tg.y))) {
    const r = navTo(itemObj.x, itemObj.y); gm = r[0]; gt = r[1];
  } else if (tg) {
    const los = !lib.blocked(me.x, me.y, tg.x, tg.y);
    if (los && tgD < CELL * 3.2) {
      const la = leadAng(me.x, me.y);
      gt = turnTo(la);
      gm = tgD < CELL * 0.9 ? -0.6 : (tgD > CELL * 2.2 && Math.abs(norm(la - me.a)) < 0.5 ? 0.5 : 0);
    } else if (los && !lib.blocked(me.x, me.y, tg.x, tg.y, R - 1)) {
      const r = steer(tg.x, tg.y); gm = r[0]; gt = r[1];
    } else {
      const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1];
    }
  }

  // ---------- 躲：试十几种走法，查缓存的轨迹，挑最晚挨打、离得最远、又别太偏离本意的 ----------
  const NS = 33, ST = 2;
  const sim = (mv, tn) => {
    let x = me.x, y = me.y, a = me.a, rT = Infinity, vT = Infinity, clr = 99, late = 0;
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
        if (d < 0) { if (th.v) vT = tk; else { rT = tk; break; } }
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
    return { rT: rT, vT: vT, clr: clr, late: late };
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
      if (g.rT !== Infinity && g.rT < 0.6) talk(mem, T, ['想打我？', '看见了', '差一点'][Math.floor(Math.random() * 3)]);
    }
  }
  const mvOut = clamp(choice[0], -1, 1), tnOut = clamp(choice[1], -1, 1);

  // ---------- 开炮：按下一帧真实的朝向和位置算，整条命追一遍 ----------
  let fire = false;
  const fireReady = foes.length && T + FD >= CEASE - 1e-6 && me.reload <= FD * 1.01 && me.bullets < MAXB;
  if (fireReady && (P || others.length)) {
    const a1 = norm(me.a + tnOut * TR * FD);
    const dd = (mvOut >= 0 ? SP : BK) * myBoost * mvOut * FD;
    let x1 = me.x + Math.cos(a1) * dd, y1 = me.y + Math.sin(a1) * dd;
    if (lib.hitsWall(x1, y1)) { x1 = me.x; y1 = me.y; }
    const s = evalShot(x1, y1, a1, 0, 2.0);
    if (s && (s.gain > 0 || s.bonus > 0) && s.hmin <= 1.7) {
      const val = s.score * tgMul + s.bonus;
      const capS = Math.max(1, Math.min(MAXB - 1, brawl ? 4 : 3));
      const strong = val >= thr && me.bullets < capS;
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
          const lines = strong ? ['这发躲不掉', '接着', '收网', '算好了'] : ['往哪跑', '赶一赶', '路口封了'];
          talk(mem, T, lines[Math.floor(Math.random() * lines.length)]);
        }
      }
    }
  }

  mem.lastMv = mvOut;
  return { move: mvOut, turn: tnOut, fire: fire, say: T - mem.sayT < 1.5 ? mem.sayTxt : '' };
}

function talk(mem, t, txt) {
  if (t - mem.sayT > 3) { mem.sayT = t; mem.sayTxt = txt; }
}
