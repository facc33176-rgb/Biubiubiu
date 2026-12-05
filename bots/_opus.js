function tick(me, world, lib, mem) {
  try {
    return brain(me, world, lib, mem);
  } catch (e) {
    return { move: 0, turn: 0.3, fire: false };
  }
}

function brain(me, world, lib, mem) {
  const PI = Math.PI;
  const R = 21, BR = 5, BS = 265, SP = 150, BSP = 105, TR = 3.4;
  const CR = R + BR;
  const MAXB = 3;
  const dist = (a, b, c, d) => { const dx = c - a, dy = d - b; return Math.sqrt(dx * dx + dy * dy); };
  const norm = (a) => { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; };
  const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));

  if (!me.alive) return { move: 0, turn: 0, fire: false };

  if (!mem.init) {
    mem.init = 1; mem.n = 0; mem.fp = {}; mem.fv = {}; mem.ff = {}; mem.seenB = {};
    mem.scanI = 0; mem.scanBest = null; mem.aim = null; mem.aimT = -9;
    mem.stuck = 0; mem.unstick = 0; mem.unDir = -1; mem.unTurn = 1;
    mem.lp = [me.x, me.y]; mem.lastMv = 0; mem.sayT = -9; mem.sayTxt = '';
  }
  mem.n++;
  const el = mem.n / 60;
  const cell = world.cell || 100;

  // ---------- foes & tracking ----------
  const foes = [];
  for (const k of world.tanks) {
    if (k.id === me.id || !k.alive) continue;
    foes.push(k);
    const p = mem.fp[k.id];
    let vx = 0, vy = 0;
    if (p) {
      vx = (k.x - p[0]) * 60; vy = (k.y - p[1]) * 60;
      const o = mem.fv[k.id];
      if (o) { vx = o[0] * 0.5 + vx * 0.5; vy = o[1] * 0.5 + vy * 0.5; }
    }
    const s = Math.sqrt(vx * vx + vy * vy);
    if (s > SP) { vx *= SP / s; vy *= SP / s; }
    mem.fv[k.id] = [vx, vy];
    mem.fp[k.id] = [k.x, k.y];
  }
  const cnt = {};
  for (const b of world.bullets) {
    cnt[b.owner] = (cnt[b.owner] || 0) + 1;
    if (!mem.seenB[b.id]) { mem.seenB[b.id] = 1; mem.ff[b.owner] = el; }
  }

  let say = '';
  const talk = (txt) => { if (el - mem.sayT > 3) { mem.sayT = el; mem.sayTxt = txt; } };

  if (!foes.length) return { move: 0, turn: 0, fire: false, say: '收工' };

  let foe = foes[0], fbest = 1e18;
  for (const f of foes) { const d = dist(me.x, me.y, f.x, f.y); if (d < fbest) { fbest = d; foe = f; } }
  const fd = fbest;

  // ---------- foe position prediction ----------
  const STEP = 1 / 40;
  const fv = mem.fv[foe.id] || [0, 0];
  const epos = [[foe.x, foe.y]];
  {
    let x = foe.x, y = foe.y;
    for (let i = 1; i <= 28; i++) {
      const nx = x + fv[0] * STEP, ny = y + fv[1] * STEP;
      if (lib.hitsWall(nx, ny)) break;
      x = nx; y = ny; epos.push([x, y]);
    }
  }
  const foeAt = (t) => {
    let i = Math.round(t / STEP);
    if (i < 0) i = 0;
    if (i >= epos.length) i = epos.length - 1;
    return epos[i];
  };

  const muz = (x, y, a) => {
    const m = lib.muzzle(x, y, a);
    if (Array.isArray(m)) return m;
    if (m && typeof m.x === 'number') return [m.x, m.y];
    return [x + Math.cos(a) * (R + 6), y + Math.sin(a) * (R + 6)];
  };

  // ---------- shot evaluation ----------
  const evalShot = (sx, sy, ang, delay, T) => {
    const m = muz(sx, sy, ang);
    if (lib.blocked(sx, sy, m[0], m[1])) return null;
    const tr = lib.trace(m[0], m[1], ang, T, STEP);
    if (!tr || !tr.length) return null;
    const t0 = dist(m[0], m[1], tr[0][0], tr[0][1]) / BS;
    let ht = Infinity, selfT = Infinity;
    for (let i = 0; i < tr.length; i++) {
      const p = tr[i];
      const t = t0 + i * STEP;
      const bx = p[0], by = p[1], bn = p[3] || 0;
      if (bn >= 1 && selfT === Infinity && dist(bx, by, sx, sy) < CR + 14) selfT = t;
      if (ht === Infinity) {
        const q = foeAt(t + delay);
        if (dist(bx, by, q[0], q[1]) < CR - 2) ht = t;
        else if (t + delay < 0.35 && dist(bx, by, foe.x, foe.y) < CR - 2) ht = t;
        else {
          for (const f of foes) {
            if (f === foe) continue;
            if (dist(bx, by, f.x, f.y) < CR - 2) { ht = t; break; }
          }
        }
      }
      if (selfT !== Infinity && ht === Infinity) break;
      if (ht !== Infinity && (selfT !== Infinity || t > ht + 0.4)) break;
    }
    return { ht, selfT };
  };
  const good = (s) => s && s.ht <= 1.8 && s.selfT > s.ht + 0.35;

  const leadAng = (sx, sy) => {
    let t = fd / BS, px = foe.x, py = foe.y;
    for (let i = 0; i < 3; i++) { const q = foeAt(t); px = q[0]; py = q[1]; t = dist(sx, sy, px, py) / BS; }
    return Math.atan2(py - sy, px - sx);
  };

  const consider = (ang) => {
    const rot = Math.abs(norm(ang - me.a)) / TR;
    const s = evalShot(me.x, me.y, ang, rot, 2.0);
    if (!good(s)) return null;
    return { ang: ang, cost: rot + s.ht };
  };

  // ---------- aim scanning (rolling) ----------
  if (el > 0.8) {
    const NA = 72, PER = 18;
    for (let j = 0; j < PER; j++) {
      const ang = -PI + (mem.scanI + 0.5) * 2 * PI / NA;
      const c = consider(ang);
      if (c && (!mem.scanBest || c.cost < mem.scanBest.cost)) mem.scanBest = c;
      mem.scanI++;
      if (mem.scanI >= NA) {
        mem.scanI = 0;
        const sb = mem.scanBest;
        mem.scanBest = null;
        if (sb) {
          const hits = [];
          for (let o = -3; o <= 3; o++) {
            const a2 = sb.ang + o * 0.016;
            if (consider(a2)) hits.push(a2);
          }
          if (hits.length) sb.ang = hits[Math.floor(hits.length / 2)];
          mem.aim = sb; mem.aimT = el;
        }
      }
    }
    const direct = [Math.atan2(foe.y - me.y, foe.x - me.x), leadAng(me.x, me.y)];
    for (const a of direct) {
      const c = consider(a);
      if (c) {
        const fresh = mem.aim && el - mem.aimT < 0.3;
        if (!fresh || c.cost < mem.aim.cost) { mem.aim = c; mem.aimT = el; }
      }
    }
  }

  // ---------- navigation ----------
  const clearLine = (x1, y1, x2, y2) => {
    if (lib.blocked(x1, y1, x2, y2)) return false;
    const dx = x2 - x1, dy = y2 - y1, L = Math.sqrt(dx * dx + dy * dy) || 1;
    const ox = -dy / L * (R - 2), oy = dx / L * (R - 2);
    return !lib.blocked(x1 + ox, y1 + oy, x2 + ox, y2 + oy) && !lib.blocked(x1 - ox, y1 - oy, x2 - ox, y2 - oy);
  };
  const steer = (tx, ty) => {
    const diff = norm(Math.atan2(ty - me.y, tx - me.x) - me.a);
    const ad = Math.abs(diff);
    if (ad > 2.4 && dist(me.x, me.y, tx, ty) < 160) {
      const db = norm(diff - PI);
      return [Math.abs(db) < 0.4 ? -1 : -0.3, clamp(db * 4, -1, 1)];
    }
    return [ad < 0.3 ? 1 : (ad < 0.8 ? 0.45 : 0), clamp(diff * 4, -1, 1)];
  };
  const navTo = (tx, ty) => {
    const p = lib.path(me.x, me.y, tx, ty) || [];
    let wp = null;
    if (!p.length) wp = [tx, ty];
    else {
      for (let i = Math.min(p.length, 4) - 1; i >= 0; i--) {
        if (clearLine(me.x, me.y, p[i][0], p[i][1])) { wp = p[i]; break; }
      }
      if (!wp) {
        const cx = (Math.floor(me.x / cell) + 0.5) * cell, cy = (Math.floor(me.y / cell) + 0.5) * cell;
        wp = dist(me.x, me.y, cx, cy) > 10 ? [cx, cy] : p[0];
      }
    }
    return steer(wp[0], wp[1]);
  };

  // ---------- stuck detection ----------
  const moved = dist(me.x, me.y, mem.lp[0], mem.lp[1]);
  if (Math.abs(mem.lastMv) > 0.4 && moved < 0.4) mem.stuck++;
  else mem.stuck = Math.max(0, mem.stuck - 2);
  if (mem.stuck > 18 && mem.unstick <= 0) {
    mem.unstick = 24;
    mem.unDir = mem.lastMv > 0 ? -1 : 1;
    mem.unTurn = Math.random() < 0.5 ? -1 : 1;
    mem.stuck = 0;
  }
  mem.lp = [me.x, me.y];

  // ---------- goal ----------
  let gm = 0, gt = 0;
  const los = !lib.blocked(me.x, me.y, foe.x, foe.y);
  const aimOk = mem.aim && el - mem.aimT < 0.3;
  if (mem.unstick > 0) {
    mem.unstick--;
    gm = mem.unDir; gt = mem.unTurn * 0.6;
  } else if (aimOk && el > 0.9) {
    const diff = norm(mem.aim.ang - me.a);
    gt = clamp(diff * 6, -1, 1); gm = 0;
  } else if (los && fd < 420) {
    const diff = norm(leadAng(me.x, me.y) - me.a);
    gt = clamp(diff * 5, -1, 1); gm = 0;
  } else {
    const r = navTo(foe.x, foe.y);
    gm = r[0]; gt = r[1];
  }

  // ---------- threats ----------
  const H = 0.9, DT = 1 / 30, NS = 27;
  const threats = [];
  for (const b of world.bullets) {
    const d = dist(b.x, b.y, me.x, me.y);
    if (d > (BS + SP) * H + 60) continue;
    const pts = lib.predict(b, H + 0.05, DT);
    if (!pts || !pts.length) continue;
    threats.push({ pts: pts, t0: dist(b.x, b.y, pts[0][0], pts[0][1]) / BS, skip0: b.owner === me.id && !b.bounces, v: false });
  }
  for (const f of foes) {
    const lastF = mem.ff[f.id] === undefined ? -9 : mem.ff[f.id];
    const can = el >= 1.35 && (cnt[f.id] || 0) < 5 && el - lastF >= 0.36;
    if (!can) continue;
    if (dist(f.x, f.y, me.x, me.y) > (BS + SP) * H + 80) continue;
    const m = muz(f.x, f.y, f.a);
    const pts = lib.trace(m[0], m[1], f.a, H, DT);
    if (pts && pts.length) threats.push({ pts: pts, t0: dist(m[0], m[1], pts[0][0], pts[0][1]) / BS + 1 / 60, skip0: false, v: true });
    if (!lib.blocked(f.x, f.y, me.x, me.y)) {
      const aa = Math.atan2(me.y - f.y, me.x - f.x);
      const dly = Math.abs(norm(aa - f.a)) / TR;
      if (dly > 0.05 && dly < 0.45) {
        const m2 = muz(f.x, f.y, aa);
        const p2 = lib.trace(m2[0], m2[1], aa, H, DT);
        if (p2 && p2.length) threats.push({ pts: p2, t0: dist(m2[0], m2[1], p2[0][0], p2[0][1]) / BS + dly + 1 / 60, skip0: false, v: true });
      }
    }
  }

  const sim = (mv, tn) => {
    let x = me.x, y = me.y, a = me.a, rT = Infinity, vT = Infinity, clr = 99;
    const sp = mv >= 0 ? mv * SP : mv * BSP;
    for (let k = 1; k <= NS; k++) {
      const t = k * DT;
      a += tn * TR * DT;
      const nx = x + Math.cos(a) * sp * DT, ny = y + Math.sin(a) * sp * DT;
      if (!lib.hitsWall(nx, ny)) { x = nx; y = ny; }
      else if (!lib.hitsWall(nx, y)) x = nx;
      else if (!lib.hitsWall(x, ny)) y = ny;
      for (let q = 0; q < threats.length; q++) {
        const th = threats[q];
        if (th.v ? vT !== Infinity : rT !== Infinity) continue;
        const i = Math.round((t - th.t0) / DT);
        if (i < 0 || i >= th.pts.length) continue;
        const p = th.pts[i];
        if (th.skip0 && !p[3]) continue;
        const dx = p[0] - x, dy = p[1] - y;
        const d = Math.sqrt(dx * dx + dy * dy) - CR;
        if (!th.v && d < clr) clr = d;
        if (d < 3) { if (th.v) vT = t; else rT = t; }
      }
      if (rT !== Infinity && vT !== Infinity) break;
    }
    return { rT: rT, vT: vT, clr: clr };
  };

  let choice = [gm, gt];
  if (threats.length) {
    const gr = sim(gm, gt);
    if (!(gr.rT === Infinity && gr.vT === Infinity && gr.clr > 6)) {
      const cands = [[gm, gt, gr]];
      for (const mv of [1, 0.5, 0, -0.5, -1]) for (const tn of [-1, 0, 1]) cands.push([mv, tn, null]);
      let bs = -1e18;
      for (const c of cands) {
        const r = c[2] || sim(c[0], c[1]);
        const eff = Math.min(r.rT, r.vT + 0.2);
        const s = (eff === Infinity ? 200 : eff * 60) + Math.min(r.clr, 40) * 0.4
          - 2.5 * (Math.abs(c[0] - gm) + Math.abs(c[1] - gt));
        if (s > bs) { bs = s; choice = [c[0], c[1]]; }
      }
      if (gr.rT !== Infinity) talk('想打我？');
    }
  }

  // ---------- fire ----------
  let fire = false;
  if (el >= 1.5 && me.reload <= 0 && me.bullets < MAXB) {
    const s = evalShot(me.x, me.y, me.a, 0, 2.0);
    if (good(s)) {
      fire = true;
      const lines = ['接着', '这发算我的', '别躲了', '看弹道', '叮'];
      talk(lines[Math.floor(Math.random() * lines.length)]);
    }
  }

  mem.lastMv = choice[0];
  if (el - mem.sayT < 1.5) say = mem.sayTxt;
  return { move: clamp(choice[0], -1, 1), turn: clamp(choice[1], -1, 1), fire: fire, say: say };
}
