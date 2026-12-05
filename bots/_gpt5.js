function tick(me, world, lib, mem) {
  const C = lib.CFG;
  const t = world.t;
  const PI = Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const norm = a => lib.norm(a);
  const hypot = (x, y) => Math.sqrt(x * x + y * y);
  const distance = (a, b) => hypot(a.x - b.x, a.y - b.y);
  const R = C.tankR;
  const BR = C.bulletR;
  const BS = C.bulletSpeed;
  const enemies = (world.tanks || []).filter(k => k.alive && k.id !== me.id);
  const bullets = world.bullets || [];
  const brawl = world.mode === "brawl";
  const cell = world.cell;
  const width = world.w;
  const height = world.h;

  if (!me.alive) {
    mem.wasDead = true;
    return { move: 0, turn: 0, fire: false };
  }

  if (!mem.ready || t < mem.time || mem.wasDead) {
    const oldGrudge = mem.grudge;
    mem.ready = true;
    mem.wasDead = false;
    mem.history = {};
    mem.target = null;
    mem.aim = null;
    mem.aimAt = -100;
    mem.prediction = null;
    mem.progress = { t: t, x: me.x, y: me.y };
    mem.escape = null;
    mem.lastShot = t;
    mem.lastTalk = -100;
    mem.lastRelocate = -100;
    mem.side = Math.random() < 0.5 ? -1 : 1;
    mem.grudge = oldGrudge || {};
    mem.cover = null;
    mem.item = null;
  }
  const elapsed = clamp(t - (mem.time == null ? t : mem.time), 1 / 120, 0.1);
  mem.time = t;

  if (!enemies.length) return { move: 0, turn: 0, fire: false };

  function speak(text) {
    if (t - mem.lastTalk < 15) return "";
    mem.lastTalk = t;
    return text.slice(0, 28);
  }

  function pointSegmentDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const den = dx * dx + dy * dy;
    const u = den > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / den, 0, 1) : 0;
    return hypot(px - ax - u * dx, py - ay - u * dy);
  }

  const records = [];
  for (const k of enemies) {
    const key = String(k.id);
    const old = mem.history[key];
    let vx = 0;
    let vy = 0;
    let still = 0;
    if (old && t > old.t) {
      const dt = t - old.t;
      vx = (k.x - old.x) / dt;
      vy = (k.y - old.y) / dt;
      if (hypot(vx, vy) > C.speed * 2) {
        vx = 0;
        vy = 0;
      } else {
        still = hypot(vx, vy) < C.speed * 0.04 ? old.still + dt : 0;
      }
    }
    // [patch] 记下对面连续带盾多久：远超出生护盾的，是捡来的盾，打一发能掀掉
    const shSince = k.shielded ? (old && old.shSince != null ? old.shSince : t) : null;
    mem.history[key] = { x: k.x, y: k.y, t: t, still: still, shSince: shSince };
    const d = distance(me, k);
    const visible = !lib.blocked(me.x, me.y, k.x, k.y);
    const reloading = k.clipT > 0 || k.ammo === 0;
    const rival = me.rivals && me.rivals[k.name];
    const debt = rival ? Math.max(0, (rival.losses || 0) - (rival.wins || 0)) : 0;
    let score = -d + (visible ? cell * 2.3 : 0);
    if (k.id === mem.target) score += cell * 1.6;
    if (reloading && visible) score += cell * 1.9;
    if (k.shielded || k.spawnT > 0) score -= cell * 5;
    if (brawl) score += Math.min(k.kills || 0, 12) * R * 0.45;
    score += Math.min(debt, 3) * R * 0.3;
    records.push({
      tank: k, vx: vx, vy: vy, still: still,
      d: d, visible: visible, empty: reloading, score: score
    });
  }
  records.sort((a, b) => b.score - a.score);
  const target = records[0];
  const foe = target.tank;
  const name = String(foe.name || "你");
  const changed = mem.target !== foe.id;
  if (changed) {
    mem.target = foe.id;
    mem.targetSince = t;
    mem.aim = null;
    mem.cover = null;
  }

  const own = bullets.filter(b => b.owner === me.id);
  const ownCount = Math.max(own.length, me.bullets || 0);
  const empty = me.clipT > 0 || me.ammo === 0;
  const canFire = t >= 1.5 && !empty &&
    !(me.reload > 0) && ownCount < C.maxBullets;
  let say = "";

  /*
   * 子弹轨迹每隔几帧更新，新增炮弹立即刷新。
   * 保存绝对时间，避免把旧轨迹当成刚刚预测的轨迹。
   */
  const horizon = 0.84;
  let signature = "";
  const nearby = [];
  for (const b of bullets) {
    const speed = hypot(b.vx, b.vy);
    const reach = (speed + Math.max(C.speed, C.back)) * horizon + R * 4;
    const d = hypot(b.x - me.x, b.y - me.y);
    if (d <= reach) {
      nearby.push({ b: b, d: d });
      signature += String(b.id) + ",";
    }
  }
  nearby.sort((a, b) => a.d - b.d);

  if (!mem.prediction || t - mem.prediction.t >= 0.075 ||
      mem.prediction.signature !== signature) {
    const paths = [];
    for (const entry of nearby) {
      const b = entry.b;
      const remaining = Math.max(0, C.bulletLife - (b.age || 0));
      if (remaining <= 0) continue;
      const raw = lib.predict(b, Math.min(horizon + 0.12, remaining), 0.07);
      const points = [[b.x, b.y, t]];
      for (const p of raw) {
        const absolute = t + p[2];
        if (absolute > points[points.length - 1][2] + 0.000001) {
          points.push([p[0], p[1], absolute]);
        }
      }
      if (points.length > 1) paths.push({ owner: b.owner, points: points });
    }
    mem.prediction = { t: t, signature: signature, paths: paths };
  }
  const paths = mem.prediction.paths;

  function bulletPosition(path, at) {
    const p = path.points;
    if (at < p[0][2] || at > p[p.length - 1][2]) return null;
    let lo = 0;
    let hi = p.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (p[mid][2] <= at) lo = mid;
      else hi = mid;
    }
    const a = p[lo];
    const b = p[hi];
    const u = clamp((at - a[2]) / Math.max(0.000001, b[2] - a[2]), 0, 1);
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  }

  function evaluate(control, goal, duration) {
    let x = me.x;
    let y = me.y;
    let a = me.a;
    let danger = 0;
    let clearance = cell;
    let collisions = 0;
    const route = [[x, y, 0]];
    const steps = 10;
    const dt = duration / steps;
    const speed = control.move >= 0 ? C.speed : C.back;

    for (let s = 1; s <= steps; s++) {
      const oldX = x;
      const oldY = y;
      a = norm(a + control.turn * C.turn * dt);
      const nx = x + Math.cos(a) * control.move * speed * dt;
      const ny = y + Math.sin(a) * control.move * speed * dt;
      if (!lib.hitsWall(nx, ny)) {
        x = nx;
        y = ny;
      } else {
        collisions++;
      }
      route.push([x, y, s * dt]);

      const at0 = t + (s - 1) * dt;
      const at1 = t + s * dt;
      for (const path of paths) {
        const p0 = bulletPosition(path, at0);
        const p1 = bulletPosition(path, at1);
        if (!p0 && !p1) continue;
        const b0 = p0 || p1;
        const b1 = p1 || p0;
        const gap = pointSegmentDistance(
          0, 0,
          b0[0] - oldX, b0[1] - oldY,
          b1[0] - x, b1[1] - y
        );
        clearance = Math.min(clearance, gap);
        const safe = R + BR + R * 0.22;
        if (gap < safe) {
          danger += (safe - gap + R) * (steps - s + 3);
        } else if (gap < safe + R) {
          danger += (safe + R - gap) * 0.18;
        }
      }
    }
    const progress = goal ?
      hypot(me.x - goal[0], me.y - goal[1]) - hypot(x - goal[0], y - goal[1]) : 0;
    return {
      move: control.move,
      turn: control.turn,
      route: route,
      danger: danger,
      clearance: clearance,
      score: -danger * 35 + Math.min(clearance, R * 5) +
        progress * 0.45 - collisions * R * 0.45
    };
  }

  /*
   * 导航和交火是硬分支。
   * 无弹威胁时不让短期打分否决 goto，也不允许瞄准死锁。
   */
  let state = "advance";
  let goal = [foe.x, foe.y];
  let control;
  let aimAngle = null;

  if (empty) {
    state = "reload";
    if (target.visible) {
      if (!mem.cover || t - mem.cover.t > 0.7 ||
          hypot(me.x - mem.cover.x, me.y - mem.cover.y) < R) {
        let best = null;
        let bestScore = -Infinity;
        const cr = lib.cellOf(me.x, me.y);
        for (let dc = -2; dc <= 2; dc++) {
          for (let dr = -2; dr <= 2; dr++) {
            const c = cr[0] + dc;
            const r = cr[1] + dr;
            if (c < 0 || r < 0 || c >= world.cols || r >= world.rows) continue;
            const p = lib.center(c, r);
            if (lib.hitsWall(p[0], p[1])) continue;
            const route = lib.path(me.x, me.y, p[0], p[1]);
            if (!route.length && hypot(p[0] - me.x, p[1] - me.y) > cell) continue;
            const walk = route.length * cell;
            const covered = lib.blocked(p[0], p[1], foe.x, foe.y);
            const score = (covered ? cell * 5 : 0) - walk -
              hypot(p[0] - me.x, p[1] - me.y) * 0.3 +
              hypot(p[0] - foe.x, p[1] - foe.y) * 0.18;
            if (score > bestScore) {
              bestScore = score;
              best = { x: p[0], y: p[1], t: t };
            }
          }
        }
        mem.cover = best;
      }
      if (mem.cover) goal = [mem.cover.x, mem.cover.y];
      control = lib.goto(me, goal[0], goal[1]);
    } else {
      const p = lib.path(me.x, me.y, foe.x, foe.y);
      const next = p.length ? p[0] : goal;
      control = {
        move: 0,
        turn: clamp(norm(lib.angleTo(me.x, me.y, next[0], next[1]) - me.a) /
          Math.max(C.turn * 0.15, 0.001), -1, 1)
      };
    }
    if (mem.state !== state && target.visible) say = speak(name + "，换完这夹再找你。");
  } else {
    let item = null;
    if (brawl && !(target.visible && target.d < cell * 2.1)) {
      let best = -Infinity;
      for (const it of world.items || []) {
        if (it.type === "shield" && me.shield > 0) continue;
        if (it.type === "triple" && me.triple > 0) continue;
        if (it.type === "fast" && me.fast > 0) continue;
        const d = hypot(it.x - me.x, it.y - me.y);
        if (d > cell * 3) continue;
        const route = lib.path(me.x, me.y, it.x, it.y);
        const walk = route.length ? route.length * cell : d;
        if (walk > cell * 4) continue;
        const value = it.type === "shield" ? cell * 3.6 :
          it.type === "triple" ? cell * 2.8 : cell * 2.1;
        const score = value - walk;
        if (score > best && score > 0) {
          best = score;
          item = it;
        }
      }
    }

    if (item) {
      state = "pickup";
      goal = [item.x, item.y];
      control = lib.goto(me, goal[0], goal[1]);
    } else if (!target.visible) {
      state = "advance";
      control = lib.goto(me, goal[0], goal[1]);

      // 反弹角只是路上的射击机会，永远不拿它替代前进。
      if (canFire && target.d < cell * 4 &&
          ownCount < Math.max(1, C.maxBullets - 2) &&
          t - mem.aimAt >= 0.55) {
        mem.aimAt = t;
        mem.aim = lib.aim(me, foe, world.tanks);
        mem.aimTarget = foe.id;
        mem.aimOrigin = [me.x, me.y];
      }
      if (mem.aim && mem.aimTarget === foe.id &&
          t - mem.aimAt < 0.25 &&
          hypot(me.x - mem.aimOrigin[0], me.y - mem.aimOrigin[1]) < R &&
          Math.abs(norm(mem.aim.angle - me.a)) < 0.12) {
        aimAngle = mem.aim.angle;
      }
    } else {
      state = target.empty ? "rush" : "fight";

      // 直射提前量：仅外推到第一面墙，避免瞄准穿墙的幽灵。
      const rx = foe.x - me.x;
      const ry = foe.y - me.y;
      const qa = target.vx * target.vx + target.vy * target.vy - BS * BS;
      const qb = 2 * (rx * target.vx + ry * target.vy);
      const qc = rx * rx + ry * ry;
      let flight = target.d / BS;
      const disc = qb * qb - 4 * qa * qc;
      if (Math.abs(qa) > 0.000001 && disc >= 0) {
        const root = Math.sqrt(disc);
        const u = (-qb - root) / (2 * qa);
        const v = (-qb + root) / (2 * qa);
        if (u > 0 && v > 0) flight = Math.min(u, v);
        else if (u > 0) flight = u;
        else if (v > 0) flight = v;
      }
      flight = clamp(flight, 0, C.bulletLife);
      let px = foe.x;
      let py = foe.y;
      const leadSteps = 8;
      for (let i = 1; i <= leadSteps; i++) {
        const nx = clamp(foe.x + target.vx * flight * i / leadSteps, R, width - R);
        const ny = clamp(foe.y + target.vy * flight * i / leadSteps, R, height - R);
        if (lib.hitsWall(nx, ny)) break;
        px = nx;
        py = ny;
      }
      if (lib.blocked(me.x, me.y, px, py)) {
        px = foe.x;
        py = foe.y;
      }
      aimAngle = lib.angleTo(me.x, me.y, px, py);
      const diff = norm(aimAngle - me.a);
      const turn = clamp(diff / Math.max(C.turn * 0.14, 0.001), -1, 1);
      const stalledFire = t - mem.lastShot > 2.2;
      const desired = target.empty ? R * 4 :
        target.still > 0.5 ? R * 7 :
        foe.human ? R * 9 : R * 10;
      let move = target.d > desired + R * 2 ? 1 :
        target.d < desired - R * 2 ? -0.85 :
        Math.sin(t * 2.1 + mem.side) > 0 ? 0.42 : -0.42;

      if (Math.abs(diff) > 0.45) move = 0;
      if (stalledFire && target.d > R * 9 && Math.abs(diff) < 0.35) move = 0.7;
      if (target.still > 0.5 && target.d <= desired + R * 2) move = 0;
      control = { move: move, turn: turn };

      if (state === "rush" && mem.state !== state) {
        say = speak(name + "，你在换弹。");
      }
    }
  }

  control = {
    move: clamp(control && control.move || 0, -1, 1),
    turn: clamp(control && control.turn || 0, -1, 1)
  };

  // 卡住只看真实位移，且仅在确实尝试行驶时累计。
  if (Math.abs(control.move) > 0.45) {
    if (t - mem.progress.t > 0.65) {
      const moved = hypot(me.x - mem.progress.x, me.y - mem.progress.y);
      if (moved < R * 0.45) {
        mem.escape = {
          until: t + 0.36,
          move: control.move > 0 ? -1 : 1,
          turn: mem.side
        };
        mem.side = -mem.side;
      }
      mem.progress = { t: t, x: me.x, y: me.y };
    }
  } else {
    mem.progress = { t: t, x: me.x, y: me.y };
  }
  if (mem.escape && t < mem.escape.until) {
    control = { move: mem.escape.move, turn: mem.escape.turn };
    state = "unstick";
  }

  let chosen = evaluate(control, goal, horizon);
  const stationary = paths.length ?
    evaluate({ move: 0, turn: control.turn }, goal, horizon) : null;
  const danger = chosen.danger > 0 || (stationary && stationary.danger > 0);

  if (danger) {
    const options = [
      control,
      { move: 1, turn: 0 },
      { move: -1, turn: 0 },
      { move: 1, turn: -1 },
      { move: 1, turn: 1 },
      { move: -1, turn: -1 },
      { move: -1, turn: 1 },
      { move: 0, turn: control.turn }
    ];
    const escape = lib.dodge(me, bullets);
    if (escape) options.push(escape);
    for (const option of options) {
      const test = evaluate(option, goal, horizon);
      if (test.score > chosen.score) chosen = test;
    }
    state = "dodge";
  }

  let fire = false;
  if (canFire && state !== "reload" && state !== "unstick") {
    const shot = lib.shot(me, me.a, world.tanks);
    const hitTank = shot && shot.hit != null ?
      world.tanks.find(k => k.id === shot.hit) : null;
    const confirmed = hitTank && hitTank.id !== me.id && hitTank.alive &&
      !(hitTank.spawnT > 0);
    const diff = aimAngle == null ? PI : Math.abs(norm(aimAngle - me.a));
    const sh0 = mem.history[String(foe.id)].shSince;
    const enemyVulnerable = (!foe.shielded || (brawl && sh0 != null && t - sh0 > C.spawnShield + 0.5)) && !(foe.spawnT > 0);
    const pressure = target.visible && enemyVulnerable &&
      diff < Math.atan2(R * 0.6, Math.max(R, target.d)) &&
      t - mem.lastShot > Math.max(C.reload * 2, 0.55) &&
      target.d < BS * Math.min(C.bulletLife, 1.5) &&
      ownCount < Math.max(1, C.maxBullets - 2);

    if (shot && !shot.self && shot.hit !== me.id && (confirmed || pressure)) {
      const bank = shot.bounces > 0;
      const bankLimit = brawl ? 1 : 2;
      const ammoOK = me.ammo == null || me.ammo > 1 || !bank;
      const crowdedOK = !bank || ownCount < bankLimit;
      if (ammoOK && crowdedOK && !(me.triple > 0)) {
        fire = true;
      } else if (ammoOK && crowdedOK && me.triple > 0) {
        // 三连发的侧弹角未在接口中给出，宁可不用未知弹道赌命。
        fire = false;
      }

      if (fire) {
        const muzzle = lib.muzzle(me.x, me.y, me.a);
        const end = Math.min(C.bulletLife,
          confirmed && shot.t > 0 ? shot.t + 0.08 : C.bulletLife);
        const trace = lib.trace(muzzle[0], muzzle[1], me.a, end, 0.055);
        const route = chosen.route;
        let previous = [muzzle[0], muzzle[1], 0];
        for (const p of trace) {
          const mid = (previous[2] + p[2]) * 0.5;
          if (mid <= horizon) {
            const index = clamp(Math.floor(mid / horizon * 10), 0, 9);
            const a = route[index];
            const b = route[index + 1];
            const u = clamp((mid - a[2]) / Math.max(0.000001, b[2] - a[2]), 0, 1);
            const x = a[0] + (b[0] - a[0]) * u;
            const y = a[1] + (b[1] - a[1]) * u;
            if (p[2] > 0.055 &&
                pointSegmentDistance(x, y, previous[0], previous[1], p[0], p[1]) <
                  R + BR + R * 0.3) {
              fire = false;
              break;
            }
          } else if (bank &&
                     pointSegmentDistance(
                       me.x, me.y, previous[0], previous[1], p[0], p[1]
                     ) < R * 2.6 + BR) {
            fire = false;
            break;
          }
          previous = p;
        }
      }
    }
  }

  if (fire) {
    mem.lastShot = t;
    mem.lastRelocate = t;
  }

  // [patch] 外层防卡：1.5 秒里一直在给油门却没挪出半个车身，下一帧起倒出来换个方向。
  const wd = mem.watch || (mem.watch = { t: t, x: me.x, y: me.y, sum: 0, abs: 0, n: 0 });
  wd.n++; wd.sum += chosen.move; wd.abs += Math.abs(chosen.move);
  if (t - wd.t >= 1.5) {
    if (wd.abs / wd.n > 0.3 && hypot(me.x - wd.x, me.y - wd.y) < R * 0.6 &&
        !(mem.escape && t < mem.escape.until)) {
      mem.escape = { until: t + 0.4, move: wd.sum > 0 ? -1 : 1, turn: mem.side };
      mem.side = -mem.side;
    }
    mem.watch = { t: t, x: me.x, y: me.y, sum: 0, abs: 0, n: 0 };
  }
  // [patch] 没弹要躲时，不倒车顶墙。
  if (!danger && chosen.move < 0 &&
      lib.hitsWall(me.x - Math.cos(me.a) * R * 0.5, me.y - Math.sin(me.a) * R * 0.5)) {
    chosen = { move: 0, turn: chosen.turn };
  }

  // 确认没有即时威胁时，保持既定导航或瞄准，不重新择优站桩。
  mem.state = state;
  return {
    move: clamp(chosen.move, -1, 1),
    turn: clamp(chosen.turn, -1, 1),
    fire: fire,
    say: say
  };
}
