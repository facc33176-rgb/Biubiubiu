// 岚：先看清弹道再动。每一帧做三件事——
// 1. 场上每发弹按编号算一次整条命的轨迹存起来；对面「随时能开」的那一炮也当成一发虚拟弹。
// 2. 对手接下来一秒可能走的十来条路线（逃跑网），一发弹能封住其中多少；按它以往的走法加权。
// 3. 想去的方向先过一遍躲弹模拟：安全就照走，不安全就在几十种走法里挑一条既安全又不跑偏的。
// 开炮按下一帧的真实朝向算，整条命追一遍，弹回脚下太早的不开。数字一律从 lib.CFG 读。
function tick(me, world, lib, mem) {
  try {
    return think(me, world, lib, mem);
  } catch (e) {
    mem.errs = (mem.errs || 0) + 1;
    const d = lib.dodge(me, world.bullets || []);
    return d ? { move: d.move, turn: d.turn, fire: false } : { move: 0, turn: 0, fire: false };
  }
}

function think(me, world, lib, mem) {
  const C = lib.CFG, FD = C.dt || 1 / 60, PI = Math.PI;
  const R = C.tankR, BR = C.bulletR, BS = C.bulletSpeed, SP = C.speed, BK = C.back, TR = C.turn;
  const LIFE = C.bulletLife, MAXB = C.maxBullets, RLD = C.reload;
  const CLIP = C.clip || 99, CLIPR = C.clipReload || 0, CEASE = C.ceasefire || 0, SAFE = C.safeMuzzle || 0.1;
  const HIT = R * 0.92 + BR;            // 真正挨打的距离
  const OFF = HIT - 2;                  // 打别人：略保守
  const DEF = HIT + 4;                  // 自己躲：放宽一点（判定按整段弹道算，擦边也算）
  const CELL = world.cell || C.cell, COLS = world.cols || C.cols, ROWS = world.rows || C.rows;
  const T = world.t, F = Math.round(T / FD), brawl = world.mode === 'brawl';
  const roam = brawl || COLS * ROWS > C.cols * C.rows * 1.5;   // 乱斗或大图：没得打就去找人
  const norm = lib.norm, clamp = lib.clamp;
  const dist = (a, b, c, d) => Math.sqrt((c - a) * (c - a) + (d - b) * (d - b));
  const bullets = world.bullets || [];

  if (!mem.on) {
    mem.on = 1; mem.fp = {}; mem.fe = {}; mem.ls = {}; mem.seen = {}; mem.bc = {}; mem.gf = {};
    mem.scanI = 0; mem.sweep = 0; mem.scanBest = null; mem.aim = null; mem.snap = null;
    mem.lastFire = -99; mem.lp = [me.x, me.y]; mem.stuck = 0; mem.unstick = 0; mem.lastMv = 0;
    mem.kills = me.kills || 0; mem.sayT = -99; mem.say = ''; mem.dead = false; mem.hide = null; mem.hideT = -99;
    mem.flank = null; mem.flankT = -99; mem.losT = T; mem.tid = null;
  }
  if (!me.alive) { mem.dead = true; mem.aim = null; mem.scanBest = null; return { move: 0, turn: 0, fire: false }; }
  if (mem.dead) { mem.dead = false; mem.aim = null; mem.scanBest = null; mem.stuck = 0; mem.unstick = 0; mem.hide = null; mem.flank = null; mem.lp = [me.x, me.y]; }

  // ---------- 话：很少说，只在收人、收局的时候 ----------
  let say = '';
  const talk = (lines, p) => { if (T - mem.sayT < 12 || Math.random() > p) return; mem.sayT = T; say = lines[Math.floor(Math.random() * lines.length)]; };

  // ---------- 炮弹：谁刚开过炮；按编号缓存整条命的轨迹 ----------
  const live = {};
  for (const b of bullets) { live[b.id] = 1; if (!mem.seen[b.id]) { mem.seen[b.id] = 1; mem.ls[b.owner] = T; } }
  if (F % 60 === 0) { for (const id in mem.bc) if (!live[id]) delete mem.bc[id]; for (const id in mem.seen) if (!live[id]) delete mem.seen[id]; }
  const traj = (b) => { let c = mem.bc[b.id]; if (!c) c = mem.bc[b.id] = { f0: F, a0: b.age, pts: lib.predict(b, LIFE - b.age, FD) || [] }; return c; };

  // ---------- 对手 ----------
  const foes = [];
  for (const k of world.tanks) {
    if (k.id === me.id) continue;
    if (!k.alive) { mem.fp[k.id] = null; delete mem.fe[k.id]; continue; }
    const p = mem.fp[k.id]; let vx = 0, vy = 0;
    if (p && F > p.F) {
      const g = (F - p.F) * FD; vx = (k.x - p.x) / g; vy = (k.y - p.y) / g;
      if (Math.sqrt(vx * vx + vy * vy) > SP * 3) vx = vy = 0; else { vx = p.vx * 0.4 + vx * 0.6; vy = p.vy * 0.4 + vy * 0.6; }
    }
    const s = Math.sqrt(vx * vx + vy * vy), cap = SP * 1.5; if (s > cap) { vx *= cap / s; vy *= cap / s; }
    mem.fp[k.id] = { x: k.x, y: k.y, F, vx, vy };
    if (k.ammo === 0) { if (mem.fe[k.id] === undefined) mem.fe[k.id] = T; } else delete mem.fe[k.id];
    foes.push({ id: k.id, name: k.name, x: k.x, y: k.y, a: k.a, ammo: k.ammo, shielded: !!k.shielded, kills: k.kills || 0, vx, vy, sp: Math.max(1, s / SP) });
  }
  // 我收了人
  if ((me.kills || 0) > mem.kills) { mem.kills = me.kills || 0; if (!foes.length && !brawl) talk(['收工。', '就这样。'], 0.5); else talk(['嗯。', '一个。'], 0.25); }

  // 对面还要几秒才能开下一炮
  const foeWait = (f) => {
    let w = 0;
    if (f.ammo !== undefined && f.ammo <= 0) { const e = mem.fe[f.id]; w = e === undefined ? CLIPR : Math.max(0, e + CLIPR - T); }
    const ls = mem.ls[f.id]; if (ls !== undefined) w = Math.max(w, RLD - (T - ls));
    if (T < CEASE) w = Math.max(w, CEASE - T);
    return w;
  };

  // ---------- 自己卡住了没有 ----------
  const moved = dist(me.x, me.y, mem.lp[0], mem.lp[1]);
  if (moved > SP * 0.5) { mem.stuck = 0; mem.unstick = 0; }
  if (Math.abs(mem.lastMv) > 0.4 && moved < 0.3) mem.stuck++; else mem.stuck = Math.max(0, mem.stuck - 2);
  if (mem.stuck > 20 && mem.unstick <= 0) { mem.unstick = 20; mem.unDir = mem.lastMv > 0 ? -1 : 1; mem.unTurn = Math.random() < 0.5 ? -1 : 1; mem.stuck = 0; }
  mem.lp = [me.x, me.y];
  // 慢慢蹭墙也算卡：一点五秒里一直想走，却没挪出半个车身，就倒出来重新找路
  const win = mem.win || (mem.win = { T, x: me.x, y: me.y, go: 0, n: 0, mv: 0 });
  win.n++; if (Math.abs(mem.lastMv) > 0.4) { win.go++; win.mv += mem.lastMv; }
  if (T - win.T >= 1.5) {
    if (win.go > win.n * 0.6 && dist(me.x, me.y, win.x, win.y) < R * 0.6 && mem.unstick <= 0) {
      mem.unstick = 26; mem.unDir = win.mv > 0 ? -1 : 1; mem.unTurn = Math.random() < 0.5 ? -1 : 1; mem.stuck = 0; mem.flank = null; mem.hide = null;
    }
    mem.win = { T, x: me.x, y: me.y, go: 0, n: 0, mv: 0 };
  }

  // ---------- 威胁：真弹 + 对面马上能开的虚拟弹 ----------
  const invF = me.spawnT > 0 ? F + Math.ceil(me.spawnT / FD) : 0;
  const threats = [];
  for (const b of bullets) {
    if (dist(b.x, b.y, me.x, me.y) > BS * 1.3 + 80) continue;
    const c = traj(b);
    threats.push({ c, own: b.owner === me.id, v: 0 });
  }
  const VH = 0.6;
  const addVirt = (x, y, a, dly) => {
    const m = lib.muzzle(x, y, a); if (lib.hitsWall(m[0], m[1], BR)) return;
    threats.push({ c: { f0: F + dly, a0: 0, pts: lib.trace(m[0], m[1], a, VH, FD) || [] }, own: false, v: 1 });
  };
  for (const f of foes) {
    const d = dist(f.x, f.y, me.x, me.y);
    if (d > BS * VH + CELL) continue;
    const w = foeWait(f); if (w > VH * 0.7) continue;
    const d0 = Math.ceil(w / FD);
    addVirt(f.x, f.y, f.a, d0);
    if (!lib.blocked(f.x, f.y, me.x, me.y)) {
      const aa = Math.atan2(me.y - f.y, me.x - f.x), rd = Math.ceil(Math.abs(norm(aa - f.a)) / (TR * FD));
      if (rd > 2 && rd < 18) addVirt(f.x, f.y, aa, Math.max(rd, d0));
    }
  }

  const slide = (x, y, nx, ny) => !lib.hitsWall(nx, ny) ? [nx, ny] : !lib.hitsWall(nx, y) ? [nx, y] : !lib.hitsWall(x, ny) ? [x, ny] : [x, y];
  // ---------- 躲：几十种走法过一遍弹道 ----------
  const NS = 36, ST = 2;
  const myBoost = me.fast > 0 ? 1.45 : 1;
  const sim = (m1, t1, k1, m2, t2) => {
    let x = me.x, y = me.y, a = me.a, rT = Infinity, vT = Infinity, clr = 99, late = 0;
    for (let k = 1; k <= NS; k++) {
      const mv = k * ST <= k1 ? m1 : m2, tn = k * ST <= k1 ? t1 : t2;
      a += tn * TR * FD * ST;
      if (mv) { const dd = (mv >= 0 ? SP : BK) * myBoost * mv * FD * ST, q = slide(x, y, x + Math.cos(a) * dd, y + Math.sin(a) * dd); x = q[0]; y = q[1]; }
      const f = F + k * ST; if (f < invF) continue;
      const tk = k * ST * FD;
      for (const th of threats) {
        if (th.v && (vT !== Infinity || tk > VH)) continue;
        const i = f - th.c.f0 - 1; if (i < 0 || i >= th.c.pts.length) continue;
        if (th.own && th.c.a0 + (i + 1) * FD < SAFE) continue;
        const p = th.c.pts[i], d = dist(p[0], p[1], x, y) - DEF;
        if (d < 0) { if (th.v) vT = tk; else { rT = tk; break; } }
        else if (!th.v) { const w = d + k * 0.8; if (w < clr) clr = w; }
      }
      if (rT !== Infinity) break;
    }
    if (rT === Infinity) {
      for (let k = NS + 1; k <= NS + 24 && !late; k++) {
        const f = F + k * ST; if (f < invF) continue;
        for (const th of threats) { if (th.v) continue; const i = f - th.c.f0 - 1; if (i < 0 || i >= th.c.pts.length) continue; const p = th.c.pts[i]; if (dist(p[0], p[1], x, y) < DEF + 2) { late = 1; break; } }
      }
    }
    return { rT, vT, clr, late };
  };
  const evade = (gm, gt) => {
    let mv = gm, tn = gt;
    if (threats.length) {
      const g = sim(gm, gt, 0, gm, gt);
      if (g.rT !== Infinity || g.vT !== Infinity || g.clr < 5 || g.late) {
        const cands = [[gm, gt, 0, gm, gt, g]];
        for (const m of [1, 0.5, 0, -0.5, -1]) {
          for (const t of [-1, 0, 1]) cands.push([m, t, 0, m, t]);
          if (gt !== 0 && Math.abs(gt) !== 1) cands.push([m, gt, 0, m, gt]);
        }
        for (const t of [-1, 1]) for (const m2 of [1, -1]) cands.push([0, t, 12, m2, 0], [m2 * 0.3, t, 10, m2, 0]);
        cands.push([1, 0.5, 0, 1, 0.5], [1, -0.5, 0, 1, -0.5]);
        let best = -1e9;
        for (const c of cands) {
          const r = c[5] || sim(c[0], c[1], c[2], c[3], c[4]);
          const eff = Math.min(r.rT, r.vT + 0.35);
          const s = (eff === Infinity ? 150 : eff * 100) + Math.min(r.clr, 30) * 0.6 - r.late * 20 - 4 * Math.abs(c[0] - gm) - 2 * Math.abs(c[1] - gt);
          if (s > best) { best = s; mv = c[0]; tn = c[1]; }
        }
      }
    }
    return [clamp(mv, -1, 1), clamp(tn, -1, 1)];
  };
  if (!foes.length) { const e = evade(0, 0); return { move: e[0], turn: e[1], fire: false, say }; }
  // ---------- 盯谁 ----------
  const sees = (k) => !lib.blocked(me.x, me.y, k.x, k.y);
  let tg = null, bs = -1e9;
  for (const f of foes) {
    const d = dist(me.x, me.y, f.x, f.y); let s = -d;
    if (sees(f)) s += 200; if (f.ammo === 0) s += 150; if (f.shielded) s -= 350; if (f.id === mem.tid) s += 120; s += f.kills * 10;
    if (s > bs) { bs = s; tg = f; }
  }
  if (tg.id !== mem.tid) { mem.tid = tg.id; mem.snap = null; mem.aim = null; mem.scanBest = null; }
  const tgD = dist(me.x, me.y, tg.x, tg.y), los = sees(tg), tgWait = foeWait(tg);
  if (los) mem.losT = T;
  const close = los && tgD < CELL * 2.2;      // 贴脸：谁先对准谁赢

  // ---------- 逃跑网：对手接下来 1.2 秒可能在哪 ----------
  const PS = 2, PN = 36;                    // 每 2 帧一个点
  const PM = [[1, 0], [1, -1], [1, 1], [1, -0.4], [1, 0.4], [-1, 0], [-1, -1], [-1, 1], [0, 0], [0.5, 0]];
  const P = [];
  {
    let x = tg.x, y = tg.y; const arr = [[x, y]];
    for (let i = 1; i <= PN; i++) { const q = slide(x, y, x + tg.vx * PS * FD, y + tg.vy * PS * FD); x = q[0]; y = q[1]; arr.push(q); }
    P.push(arr);
    for (const pm of PM) {
      let x2 = tg.x, y2 = tg.y, a = tg.a; const ar = [[x2, y2]];
      const sp = (pm[0] >= 0 ? SP : BK) * tg.sp * pm[0] * PS * FD;
      for (let i = 1; i <= PN; i++) { a += pm[1] * TR * PS * FD; if (sp) { const q = slide(x2, y2, x2 + Math.cos(a) * sp, y2 + Math.sin(a) * sp); x2 = q[0]; y2 = q[1]; } ar.push([x2, y2]); }
      P.push(ar);
    }
  }
  const NP = P.length;
  // 猜测系数：每 12 帧对一次账，它实际走的是哪条
  let gf = mem.gf[tg.id]; if (!gf || gf.length !== NP) gf = mem.gf[tg.id] = new Array(NP).fill(0);
  const SN = 12, sn = mem.snap;
  if (sn && F - sn.F >= SN) {
    if (F - sn.F <= SN + 2) {
      let md = 1e9; const ds = sn.pos.map(q => dist(q[0], q[1], tg.x, tg.y)); for (const d of ds) if (d < md) md = d;
      if (md < R) { let n = 0; for (const d of ds) if (d <= md + 4) n++; for (let p = 0; p < NP; p++) { gf[p] *= 0.95; if (ds[p] <= md + 4) gf[p] += 1 / n; } }
    }
    mem.snap = null;
  }
  if (!mem.snap) mem.snap = { F, pos: P.map(a => a[SN / PS]) };
  const W = []; let wsum = 0;
  for (let p = 0; p < NP; p++) { const w = 1 + Math.min(gf[p], 8) * 0.6 + (p === 0 ? 0.5 : 0); W.push(w); wsum += w; }
  // 已经在飞的弹封住了哪些
  const doomed = new Array(NP).fill(false); let dW = 0;
  for (const b of bullets) {
    if (dist(b.x, b.y, tg.x, tg.y) > (BS + SP) * PN * PS * FD + 40) continue;
    const c = traj(b);
    for (let p = 0; p < NP; p++) {
      if (doomed[p]) continue;
      for (let s = 1; s <= PN; s++) {
        const i = F + s * PS - c.f0 - 1; if (i < 0) continue; if (i >= c.pts.length) break;
        if (b.owner === tg.id && c.a0 + (i + 1) * FD < SAFE) continue;
        const q = c.pts[i], pp = P[p][s];
        if (dist(q[0], q[1], pp[0], pp[1]) < OFF) { doomed[p] = true; dW += W[p]; break; }
      }
    }
  }
  const others = foes.filter(f => f !== tg && dist(f.x, f.y, me.x, me.y) < BS * 1.8).slice(0, 6);

  // ---------- 一发弹值多少 ----------
  const HOR = 1.2;
  // 有盾的打一发只是掀盾；乱斗里两边都干瞪着时，掀了也比站着强
  // 出生护盾掀不掉，只算带盾超过出生护盾时长的
  const shS = mem.shS || (mem.shS = {}); for (const f of foes) { if (!f.shielded) delete shS[f.id]; else if (shS[f.id] === undefined) shS[f.id] = T; }
  const shK = !tg.shielded ? 1 : roam && T - mem.lastFire > 2 && T - shS[tg.id] > (C.spawnShield || 0) + 0.3 ? 0.85 : 0.5;
  const evalShot = (sx, sy, ang, dly) => {
    const m = lib.muzzle(sx, sy, ang); if (lib.hitsWall(m[0], m[1], BR)) return null;
    const tr = lib.trace(m[0], m[1], ang, HOR + 0.4, PS * FD) || [];
    const hit = new Array(NP).fill(false);
    let gain = 0, cov = dW, tmin = Infinity, tmax = 0, selfT = Infinity, bonus = 0;
    for (let i = 0; i < tr.length; i++) {
      const q = tr[i], t = q[2], bx = q[0], by = q[1];
      if ((q[3] >= 1 || t > 0.15) && dist(bx, by, sx, sy) < DEF + 6) { selfT = t; break; }
      let stop = false;
      for (const o of others) if (dist(bx, by, o.x, o.y) < OFF) { if (!o.shielded) { bonus = Math.max(bonus, 0.8); tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); } stop = true; break; }
      if (stop) break;
      const s = Math.round((dly + (i + 1) * PS) / PS); if (s > PN) continue;
      for (let p = 0; p < NP; p++) {
        if (hit[p] || doomed[p]) continue;
        const pp = P[p][s];
        if (dist(bx, by, pp[0], pp[1]) < OFF) { hit[p] = true; gain += W[p]; cov += W[p]; if (t < tmin) tmin = t; if (t > tmax) tmax = t; }
      }
    }
    return { cov: shK * cov / wsum + bonus, gain: gain + bonus, tmin, tmax, selfT };
  };
  // 整条命里，最早什么时候弹回到这个点附近
  const retTime = (sx, sy, ang) => {
    const m = lib.muzzle(sx, sy, ang); if (lib.hitsWall(m[0], m[1], BR)) return Infinity;
    const tr = lib.trace(m[0], m[1], ang, LIFE, PS * FD) || [];
    for (const q of tr) if (q[2] > 0.12 && dist(q[0], q[1], sx, sy) < DEF + 14) return q[2];
    return Infinity;
  };
  const consider = (ang) => {
    const dly = Math.ceil(Math.abs(norm(ang - me.a)) / (TR * FD));
    const s = evalShot(me.x, me.y, ang, dly);
    if (!s || s.gain <= 0 || s.tmin > HOR) return null;
    if (!(s.selfT > 1.0 || (s.cov >= 0.9 && s.selfT > s.tmax + 0.2))) return null;
    return { ang, cov: s.cov, val: s.cov * 3 - dly * FD * (close ? 10 : 2) - s.tmin * (close ? 2 : 0.6) };
  };
  const leadAng = () => {
    let px = tg.x, py = tg.y, t = 0;
    for (let i = 0; i < 3; i++) { t = Math.max(0, dist(me.x, me.y, px, py) - R) / BS; const s = Math.min(PN, Math.round(t / (PS * FD))); px = P[0][s][0]; py = P[0][s][1]; }
    return Math.atan2(py - me.y, px - me.x);
  };

  // ---------- 找角度：每帧扫一小份，加上直瞄 ----------
  if (T > 0.2) {
    if (mem.aim) mem.aim = consider(mem.aim.ang);
    const NA = 72, PER = 5, off = (mem.sweep % 3) / 3;
    for (let j = 0; j < PER; j++) {
      const c = consider(-PI + (mem.scanI + 0.5 + off) * 2 * PI / NA);
      if (c && (!mem.scanBest || c.val > mem.scanBest.val)) mem.scanBest = c;
      if (++mem.scanI >= NA) {
        mem.scanI = 0; mem.sweep++;
        let sb = mem.scanBest; mem.scanBest = null;
        if (sb) { for (const o of [-0.03, 0.03]) { const c2 = consider(sb.ang + o); if (c2 && c2.val > sb.val) sb = c2; } if (!mem.aim || sb.val > mem.aim.val) mem.aim = sb; }
      }
    }
    if (los) {
      const la = leadAng(), base = Math.atan2(tg.y - me.y, tg.x - me.x);
      for (const a of [la, base, (la + base) / 2 + (Math.abs(la - base) > PI ? PI : 0)]) { const c = consider(a); if (c && (!mem.aim || c.val > mem.aim.val)) mem.aim = c; }
    }
  }

  // ---------- 想怎么走 ----------
  const myAmmo = me.ammo === undefined ? CLIP : me.ammo, myClipT = me.clipT || 0;
  const empty = myAmmo <= 0 || myClipT > 0;
  const thr = (brawl ? 0.5 : T < 15 ? 0.66 : T < 35 ? 0.56 : T < 60 ? 0.46 : 0.38) - (tgWait > 0.5 ? 0.1 : 0);
  const turnTo = (ang) => clamp(norm(ang - me.a) / (TR * FD), -1, 1);
  const steer = (tx, ty) => {
    const diff = norm(Math.atan2(ty - me.y, tx - me.x) - me.a), ad = Math.abs(diff);
    if (ad > 2.3 && dist(me.x, me.y, tx, ty) < CELL * 1.6) { const db = norm(diff - PI); return [Math.abs(db) < 0.4 ? -1 : -0.3, clamp(db / (TR * FD) * 0.5, -1, 1)]; }
    return [ad < 0.3 ? 1 : ad < 0.8 ? 0.5 : 0, clamp(diff / (TR * FD) * 0.5, -1, 1)];
  };
  const navTo = (tx, ty) => {
    const p = lib.path(me.x, me.y, tx, ty) || []; let wp = null;
    if (!p.length) wp = [tx, ty];
    else {
      for (let i = Math.min(p.length, 4) - 1; i >= 0; i--) if (!lib.blocked(me.x, me.y, p[i][0], p[i][1], R - 1)) { wp = p[i]; break; }
      if (!wp) { const c = lib.cellOf(me.x, me.y), cc = lib.center(c[0], c[1]); wp = dist(me.x, me.y, cc[0], cc[1]) > 8 ? cc : p[0]; }
    }
    return steer(wp[0], wp[1]);
  };
  // 朝它那条路上我还看得见的最远一个口子
  const watchPt = () => {
    const p = lib.path(me.x, me.y, tg.x, tg.y) || []; let w = p.length ? p[0] : [tg.x, tg.y];
    for (let i = 0; i < Math.min(p.length, 5); i++) { if (!lib.blocked(me.x, me.y, p[i][0], p[i][1])) w = p[i]; else break; }
    return w;
  };

  // 格子步数：从某格出发走到每一格要几步
  const bfs = (c0, r0) => {
    const D = new Array(COLS * ROWS).fill(99), q = [[c0, r0]]; D[r0 * COLS + c0] = 0;
    for (let i = 0; i < q.length; i++) { const [c, r] = q[i], d = D[r * COLS + c]; for (const o of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (lib.canPass(c, r, o[0], o[1])) { const k = (r + o[1]) * COLS + c + o[0]; if (D[k] > d + 1) { D[k] = d + 1; q.push([c + o[0], r + o[1]]); } } }
    return D;
  };
  const myC = lib.cellOf(me.x, me.y), tgC = lib.cellOf(tg.x, tg.y);
  const steps = Math.abs(myC[0] - tgC[0]) + Math.abs(myC[1] - tgC[1]) > 6 ? 9 : (lib.path(me.x, me.y, tg.x, tg.y) || []).length;

  let gm = 0, gt = 0, mode = 'hunt', why = '';   // why：只给 note 用（电话里说「为什么这么走」），不影响打法
  // 大场面里瞄着一个总也开不出去的角度干等：过一阵就放下，先去找人
  if (mem.mode !== 'aim' || T - mem.lastFire < 0.1) mem.aimT = T;
  if (roam && T - mem.aimT > 1.2) { mem.noAim = T + 1.0; mem.aimT = T; mem.aim = null; }
  const aimOk = mem.aim && mem.aim.cov >= thr * (mem.mode === 'aim' ? 0.55 : 0.75) && !(roam && T < (mem.noAim || 0));
  if (mem.unstick > 0) { mem.unstick--; gm = mem.unDir; gt = mem.unTurn * 0.6; mode = 'unstick'; }
  else if (empty && !(myClipT > 0 && myClipT < 0.35)) {
    mode = 'reload';
    if (close && (tgD < CELL * 1.3 || myClipT < 0.8)) { gt = turnTo(leadAng()); gm = tgD < CELL * 1.6 ? -1 : 0; why = gm < 0 ? 'backoff' : 'hold'; }
    else if (steps <= 3 && myClipT > 0.5) {
      // 换弹时它离我只有几步：往它走得远、又看不见我的格子退
      if (!mem.hide || T - mem.hideT > 0.3) {
        mem.hideT = T; mem.hide = null; const Dm = bfs(myC[0], myC[1]), Df = bfs(tgC[0], tgC[1]); let hb = -1e9;
        for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
          const k = r * COLS + c; if (Dm[k] > 3) continue; const q = lib.center(c, r);
          const sc = Df[k] * 1.0 - Dm[k] * 0.5 + (lib.blocked(q[0], q[1], tg.x, tg.y, R * 0.6) ? 1.2 : 0) - (Df[k] < Dm[k] ? 3 : 0);
          if (sc > hb) { hb = sc; mem.hide = q; }
        }
      }
      if (mem.hide && dist(me.x, me.y, mem.hide[0], mem.hide[1]) > 12) { const r = navTo(mem.hide[0], mem.hide[1]); gm = r[0]; gt = r[1]; why = 'hide'; }
      else { const w = watchPt(); gt = turnTo(Math.atan2(w[1] - me.y, w[0] - me.x)); gm = 0; why = 'watch'; }
    }
    else if (los && tgD < CELL * 5) {
      if (!mem.hide || T - mem.hideT > 0.5) {
        mem.hide = null; mem.hideT = T; const c = lib.cellOf(me.x, me.y); let hb = -1e9;
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
          const cx = c[0] + dx, cy = c[1] + dy; if (cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) continue;
          const q = lib.center(cx, cy); if (!lib.blocked(q[0], q[1], tg.x, tg.y, R * 0.6)) continue;
          const pl = (dx || dy) ? (lib.path(me.x, me.y, q[0], q[1]) || []).length : 0; if (pl > 3 || ((dx || dy) && !pl)) continue;
          const dt = dist(q[0], q[1], tg.x, tg.y), s = -pl * CELL - (dt < CELL * 1.5 ? 200 : 0) + Math.min(dt, CELL * 4) * 0.2;
          if (s > hb) { hb = s; mem.hide = q; }
        }
      }
      if (mem.hide) { const r = navTo(mem.hide[0], mem.hide[1]); gm = r[0]; gt = r[1]; why = 'cover'; }
      else { gt = turnTo(Math.atan2(tg.y - me.y, tg.x - me.x)); gm = -0.8; why = 'backoff'; }
    } else if (roam && steps > 4 && !los) { const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1]; why = 'approach'; }   // 还远：边换弹边往那边走
    else { const w = watchPt(); gt = turnTo(Math.atan2(w[1] - me.y, w[0] - me.x)); gm = 0; why = 'watch'; }
  } else if (tgWait > 0.6 && myAmmo >= 2 && steps <= 4 && !(los && tgD < CELL * 1.2)) {
    // 它在换弹：压上去
    mode = 'rush';
    if (aimOk && mem.aim.cov >= thr) gt = turnTo(mem.aim.ang), gm = 0;
    else if (los) { const la = leadAng(); gt = turnTo(la); gm = Math.abs(norm(la - me.a)) < 0.5 ? 1 : 0.2; }
    else { const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1]; }
  } else if (aimOk) {
    mode = 'aim'; gt = turnTo(mem.aim.ang);
    gm = 0;
    if (los && tgD > CELL * 3 && Math.abs(norm(Math.atan2(tg.y - me.y, tg.x - me.x) - me.a)) < 0.5) gm = 0.6;
  } else if (los && tgD < CELL * 3.5) {
    mode = 'face'; const la = leadAng(); gt = turnTo(la);
    const near = tgWait > 0.4 ? CELL * 0.7 : CELL * 1.0, far = tgWait > 0.4 ? CELL * 1.2 : CELL * 2.2;
    if (tgD < near) gm = -0.6; else if (tgD > far && Math.abs(norm(la - me.a)) < 0.5) gm = 0.7; else gm = Math.sin(T * 4 + me.id) > 0 ? 0.4 : -0.4;
  } else {
    mode = 'hunt';
    // 路上顺手捡东西：只捡几步之内的
    let it = null;
    if (roam && !(los && tgD < CELL * 2.5)) {
      let ib = 1e9;
      for (const q of world.items || []) {
        if ((q.type === 'shield' && me.shield > 0) || (q.type === 'triple' && me.triple > 0) || (q.type === 'fast' && me.fast > 0)) continue;
        if (dist(me.x, me.y, q.x, q.y) > CELL * 3.2) continue;
        const pl = (lib.path(me.x, me.y, q.x, q.y) || []).length; if (pl > 3) continue;
        if (pl < ib) { ib = pl; it = q; }
      }
    }
    if (it) { const r = navTo(it.x, it.y); gm = r[0]; gt = r[1]; mode = 'item'; }
    else if (T - mem.losT > (roam ? 2.5 : 7) && tgD < CELL * 5) {
      if (!mem.flank || T - mem.flankT > 5) {
        const c = lib.cellOf(tg.x, tg.y), opts = []; mem.flankT = T; mem.flank = null;
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) { const cx = c[0] + dx, cy = c[1] + dy; if ((!dx && !dy) || cx < 0 || cy < 0 || cx >= COLS || cy >= ROWS) continue; const q = lib.center(cx, cy); if (!lib.blocked(q[0], q[1], tg.x, tg.y) && dist(q[0], q[1], me.x, me.y) > CELL) opts.push(q); }
        if (opts.length) mem.flank = opts[Math.floor(Math.random() * opts.length)];
      }
      if (mem.flank && dist(me.x, me.y, mem.flank[0], mem.flank[1]) > CELL * 0.3) { const r = navTo(mem.flank[0], mem.flank[1]); gm = r[0]; gt = r[1]; mode = 'flank'; }
      else { mem.flank = null; const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1]; }
    } else { const r = navTo(tg.x, tg.y); gm = r[0]; gt = r[1]; }
  }

  let [mv, tn] = evade(gm, gt);
  const dodging = Math.abs(mv - gm) > 0.4 || Math.abs(tn - gt) > 0.6;

  // ---------- 开炮：按下一帧的朝向和位置算 ----------
  let fire = false;
  const clipOk = myAmmo > 0 && myClipT <= 0;
  if (clipOk && T + FD >= CEASE && me.reload <= FD * 1.01 && me.bullets < MAXB) {
    const a1 = norm(me.a + tn * TR * FD), dd = (mv >= 0 ? SP : BK) * myBoost * mv * FD;
    let x1 = me.x + Math.cos(a1) * dd, y1 = me.y + Math.sin(a1) * dd; if (lib.hitsWall(x1, y1)) { x1 = me.x; y1 = me.y; }
    const s = evalShot(x1, y1, a1, 0);
    if (s && s.gain > 0 && s.tmin <= HOR) {
      const fresh = s.gain / wsum, cap = Math.min(MAXB - 1, 3 + (s.cov >= 0.75 && fresh >= 0.2 ? 1 : 0) + (s.cov >= 0.85 && fresh >= 0.3 ? 1 : 0) + (tgWait > 0.5 ? 1 : 0));
      // 弹夹里最后一两发留着：它离得近又有弹时，打空了就是白给
      let need = thr;
      // 乱斗里攥着最后一发干等太久就不攥了：打出去才能换弹
      const hoard = !roam || T - mem.lastFire < 2.5;
      if (hoard && myAmmo === 1 && steps <= 4 && tgWait < CLIPR * 0.5) need = Math.max(need, 0.9);
      else if (hoard && myAmmo === 2 && steps <= 2 && tgWait < 0.3) need = Math.max(need, 0.75);
      const strong = s.cov >= need && fresh >= 0.12 && me.bullets < cap;
      const sup = !strong && s.cov >= 0.3 && me.bullets <= 1 && T - mem.lastFire > 0.8 && myAmmo >= 2;
      if (strong || sup) {
        let ret = retTime(x1, y1, a1);
        if (me.triple > 0) ret = Math.min(ret, retTime(x1, y1, a1 - 0.2), retTime(x1, y1, a1 + 0.2));
        const sure = s.cov >= 0.92 && s.tmax + 0.12 < ret && ret > 0.45;
        if (strong && (ret >= 1.0 || sure)) fire = true;
        else if (sup && ret >= 2.0) fire = true;
      }
    }
  }
  if (fire) mem.lastFire = T;
  mem.lastMv = mv; mem.mode = mode;
  // note：这一刻在干嘛、盯着谁（只往外报，游戏本身不看）
  return { move: mv, turn: tn, fire, say, note: { state: mode, why, target: tg.name, ammo: myAmmo, dodging, foeReloading: tgWait > 0.4 } };
}
