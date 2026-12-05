function tick(me, world, lib, mem) {
  const PI = Math.PI, TAU = 2 * PI;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const norm = a => {
    a = (a + PI) % TAU;
    return (a < 0 ? a + TAU : a) - PI;
  };
  const dist2 = (x, y, X, Y) => (x - X) * (x - X) + (y - Y) * (y - Y);

  if (!me.alive) return { move: 0, turn: 0, fire: false };

  if (!mem.init || world.t < mem.time) {
    mem.init = true;
    mem.frame = 0;
    mem.history = {};
    mem.scan = 0;
    mem.aim = null;
    mem.path = [];
    mem.pathAt = -10;
    mem.lastMove = 0;
    mem.lastTurn = 0;
    mem.checkAt = world.t;
    mem.checkX = me.x;
    mem.checkY = me.y;
    mem.jam = 0;
    mem.escapeUntil = -1;
    mem.escapeSign = 1;
    mem.lastFire = -10;
  }
  mem.frame++;
  mem.time = world.t;

  function relativeDistance(ax, ay, bx, by, cx, cy, dx, dy) {
    const x = ax - cx, y = ay - cy;
    const vx = bx - ax - dx + cx;
    const vy = by - ay - dy + cy;
    const vv = vx * vx + vy * vy;
    const u = vv > 1e-9 ? clamp(-(x * vx + y * vy) / vv, 0, 1) : 0;
    return (x + u * vx) * (x + u * vx) +
           (y + u * vy) * (y + u * vy);
  }

  const foes = [];
  let target = null, nearest = Infinity;
  for (const e of world.tanks) {
    if (!e.alive || e.id === me.id) continue;
    const old = mem.history[e.id];
    let vx = 0, vy = 0;
    if (old) {
      const elapsed = world.t - old.t;
      if (elapsed > 0.00001 && elapsed < 0.3) {
        vx = clamp((e.x - old.x) / elapsed, -150, 150);
        vy = clamp((e.y - old.y) / elapsed, -150, 150);
        vx = 0.35 * old.vx + 0.65 * vx;
        vy = 0.35 * old.vy + 0.65 * vy;
      }
    }
    mem.history[e.id] = { x: e.x, y: e.y, vx: vx, vy: vy, t: world.t };
    const f = { id: e.id, x: e.x, y: e.y, a: e.a, vx: vx, vy: vy, future: [] };
    for (let i = 0; i <= 32; i++) {
      if (!i) {
        f.future.push([e.x, e.y]);
      } else {
        const p = f.future[i - 1];
        const X = p[0] + vx * 0.1, Y = p[1] + vy * 0.1;
        if (i > 10 || lib.hitsWall(X, Y)) {
          f.future.push([p[0], p[1]]);
          vx = 0; vy = 0;
        } else {
          f.future.push([X, Y]);
        }
      }
    }
    foes.push(f);
    const dd = dist2(me.x, me.y, e.x, e.y);
    if (dd < nearest) { nearest = dd; target = f; }
  }
  if (!target) return { move: 0, turn: 0, fire: false };

  function future(f, t) {
    const u = clamp(t * 10, 0, 31.999);
    const i = Math.floor(u), v = u - i;
    const a = f.future[i], b = f.future[i + 1];
    return [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v];
  }

  function muzzle(a) {
    const p = lib.muzzle(me.x, me.y, a);
    if (Array.isArray(p)) return [p[0], p[1]];
    if (p && typeof p.x === "number") return [p.x, p.y];
    return [me.x + Math.cos(a) * 28, me.y + Math.sin(a) * 28];
  }

  function intercept(f) {
    let t = Math.max(0, (Math.sqrt(dist2(me.x, me.y, f.x, f.y)) - 28) / 265);
    let p = [f.x, f.y];
    for (let i = 0; i < 3; i++) {
      p = future(f, t);
      t = Math.max(0, (Math.sqrt(dist2(me.x, me.y, p[0], p[1])) - 28) / 265);
    }
    return Math.atan2(p[1] - me.y, p[0] - me.x);
  }

  const visible = !lib.blocked(me.x, me.y, target.x, target.y);
  const distance = Math.sqrt(nearest);
  const lead = intercept(target);

  function shotValue(a, horizon) {
    const m = muzzle(a);
    if (lib.blocked(me.x, me.y, m[0], m[1])) return null;
    const trace = lib.trace(m[0], m[1], a, horizon, 0.07);
    if (!trace || !trace.length) return null;

    let previous = [m[0], m[1], 0, 0];
    let value = -Infinity, hitTime = Infinity;
    let returnTime = Infinity;
    for (const q of trace) {
      const t = q[2];
      if (!(t > previous[2])) continue;

      // The muzzle starts close to our collision circle. An outgoing shell
      // is not a returning shell: never reject a shot just for being born.
      const bounced = (q[3] || 0) > 0;
      if (bounced || previous[2] >= 0.14) {
        const self = relativeDistance(
          previous[0], previous[1], q[0], q[1],
          me.x, me.y, me.x, me.y
        );
        if (self < 29 * 29) returnTime = Math.min(returnTime, t);
      }

      for (const f of foes) {
        const p0 = future(f, previous[2]), p1 = future(f, t);
        const miss = Math.sqrt(relativeDistance(
          previous[0], previous[1], q[0], q[1],
          p0[0], p0[1], p1[0], p1[1]
        ));
        const allowance = t < 0.8 ? 25 : 23;
        if (miss < allowance) {
          const v = 160 - 27 * t - 1.4 * miss - 5 * (q[3] || 0);
          if (v > value) { value = v; hitTime = t; }
        }

        // A second hypothesis handles opponents that stop to aim or dodge.
        if (t > 0.35) {
          const staticMiss = Math.sqrt(relativeDistance(
            previous[0], previous[1], q[0], q[1],
            f.x, f.y, f.x, f.y
          ));
          if (staticMiss < 22) {
            const v = 125 - 25 * t - staticMiss - 5 * (q[3] || 0);
            if (v > value) { value = v; hitTime = t; }
          }
        }
      }
      previous = q;
    }
    if (returnTime < 0.40) value = -Infinity;
    return { value: value, time: hitTime, trace: trace, muzzle: m, returnTime: returnTime };
  }

  // Do a bounded amount of aiming work; never scan the entire map in a tick.
  if (mem.frame % 6 === 1) {
    const angles = [lead, Math.atan2(target.y - me.y, target.x - me.x)];
    if (mem.aim && world.t - mem.aim.t < 0.65) angles.push(mem.aim.a);

    const walls = world.walls || [];
    for (let i = 0; i < 3 && walls.length; i++) {
      const w = walls[(mem.scan + i) % walls.length];
      if (w[2] >= w[3]) {
        const edge = me.y < w[1] + w[3] / 2 ? w[1] - 5 : w[1] + w[3] + 5;
        angles.push(Math.atan2(2 * edge - target.y - me.y, target.x - me.x));
      } else {
        const edge = me.x < w[0] + w[2] / 2 ? w[0] - 5 : w[0] + w[2] + 5;
        angles.push(Math.atan2(target.y - me.y, 2 * edge - target.x - me.x));
      }
    }
    for (let i = 0; i < 3; i++)
      angles.push(((mem.scan + i) % 72) * TAU / 72);
    mem.scan += 3;

    let winner = null;
    for (const a of angles) {
      const s = shotValue(a, 2.8);
      if (!s || s.value < 35) continue;
      const score = s.value - 11 * Math.abs(norm(a - me.a));
      if (!winner || score > winner.score)
        winner = { a: a, score: score, x: me.x, y: me.y, t: world.t };
    }
    mem.aim = winner;
  }

  let aim = lead;
  let banking = false;
  if (mem.aim && world.t - mem.aim.t < 0.48 &&
      dist2(me.x, me.y, mem.aim.x, mem.aim.y) < 18 * 18) {
    aim = mem.aim.a;
    banking = !visible;
  }

  if (world.t - mem.pathAt > 0.22 || mem.targetId !== target.id) {
    mem.path = lib.path(me.x, me.y, target.x, target.y) || [];
    mem.pathAt = world.t;
    mem.targetId = target.id;
  }

  let gx = target.x, gy = target.y;
  if (!visible && mem.path.length) {
    gx = mem.path[0][0]; gy = mem.path[0][1];
    // Keep corners centered: a point-visible shortcut can trap a circular tank.
    if (dist2(me.x, me.y, gx, gy) < 14 * 14 && mem.path.length > 1) {
      gx = mem.path[1][0]; gy = mem.path[1][1];
    }
  }

  if (world.t - mem.checkAt >= 0.5) {
    const moved = dist2(me.x, me.y, mem.checkX, mem.checkY);
    mem.jam = Math.abs(mem.lastMove) > 0.45 && moved < 36 ? mem.jam + 1 : 0;
    mem.checkX = me.x; mem.checkY = me.y; mem.checkAt = world.t;
    if (mem.jam >= 2) {
      mem.escapeUntil = world.t + 0.65;
      mem.escapeSign = -mem.escapeSign;
      mem.jam = 0;
      mem.pathAt = -10;
    }
  }

  const fighting = visible || banking;
  const goalAngle = Math.atan2(gy - me.y, gx - me.x);
  const heading = fighting ? aim : goalAngle;
  const headingError = norm(heading - me.a);
  let desiredTurn = clamp(headingError * 5, -1, 1);
  let desiredMove = 0;

  if (!fighting) {
    const front = Math.abs(headingError);
    const back = Math.abs(norm(headingError - PI));
    desiredMove = back + 0.55 < front ? -1 : front < 0.65 ? 1 : 0;
  } else if (visible) {
    if (distance > 220) desiredMove = Math.abs(headingError) < 0.5 ? 1 : 0;
    else if (distance < 105) desiredMove = -1;
    else desiredMove = Math.abs(headingError) < 0.4 ? 0.25 : 0;
  }
  if (world.t < mem.escapeUntil && !visible) {
    desiredMove = -1;
    desiredTurn = mem.escapeSign;
  }

  const STEP = 0.075, STEPS = 18, HORIZON = STEP * STEPS;
  const threats = [];

  function resample(raw, x, y, life) {
    const path = [[x, y]];
    let index = 0;
    const points = [[x, y, 0]];
    for (const p of raw) if (p[2] > 0) points.push(p);
    for (let k = 1; k <= STEPS; k++) {
      const t = k * STEP;
      if (t > life + 0.001) { path.push(null); continue; }
      while (index + 1 < points.length && points[index + 1][2] < t) index++;
      if (index + 1 >= points.length) {
        const q = points[points.length - 1];
        path.push(t <= q[2] + 0.005 ? [q[0], q[1]] : null);
      } else {
        const p = points[index], q = points[index + 1];
        const u = clamp((t - p[2]) / Math.max(1e-8, q[2] - p[2]), 0, 1);
        path.push([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]);
      }
    }
    return path;
  }

  for (const b of world.bullets) {
    const life = Math.max(0, 6.5 - (b.age || 0));
    if (life <= 0) continue;
    // A shell cannot travel more than this distance within our planning window.
    if (dist2(me.x, me.y, b.x, b.y) > 620 * 620) continue;
    const raw = lib.predict(b, Math.min(HORIZON + STEP, life), STEP);
    if (raw && raw.length) threats.push(resample(raw, b.x, b.y, life));
  }

  let readyShot = null;
  if (world.t >= 1.5 && me.reload <= 0 && me.bullets < 5 &&
      world.t - mem.lastFire >= 0.42) {
    const s = shotValue(me.a, 3.2);
    if (s && s.value > 35) readyShot = s;
  }

  function simulate(move, turn, ownShell) {
    let x = me.x, y = me.y, a = me.a;
    let score = 0, impact = Infinity, wall = 0;
    let ownImpact = false;
    let closest = 1000;
    const plan = [[x, y]];
    for (let k = 1; k <= STEPS; k++) {
      const t = k * STEP;
      let steering = turn, drive = move;
      if (k > 5) {
        const destination = fighting ? aim : Math.atan2(gy - y, gx - x);
        const err = norm(destination - a);
        steering = clamp(err * 5, -1, 1);
        if (!fighting) {
          const reverse = Math.abs(norm(err - PI)) + 0.55 < Math.abs(err);
          drive = reverse ? -1 : Math.abs(err) < 0.7 ? 1 : 0;
        }
      }
      a = norm(a + steering * 3.4 * STEP);
      const speed = drive >= 0 ? drive * 150 : drive * 105;
      const X = x + Math.cos(a) * speed * STEP;
      const Y = y + Math.sin(a) * speed * STEP;
      let nx = x, ny = y;
      if (!lib.hitsWall(X, Y)) { nx = X; ny = Y; }
      else {
        wall += Math.abs(drive);
        // Approximate collision sliding without letting the tank cross walls.
        if (!lib.hitsWall(X, y)) nx = X;
        else if (!lib.hitsWall(x, Y)) ny = Y;
      }

      for (let j = 0; j < threats.length; j++) {
        const p = threats[j][k - 1], q = threats[j][k];
        if (!p || !q) continue;
        const dd = relativeDistance(x, y, nx, ny, p[0], p[1], q[0], q[1]);
        closest = Math.min(closest, dd);
        if (dd < 28 * 28) impact = Math.min(impact, t);
        if (dd < 52 * 52) {
          const miss = Math.sqrt(dd);
          score -= (52 - miss) * (52 - miss) * 0.018 / (t + 0.25);
        }
      }

      if (ownShell) {
        const p = ownShell[k - 1], q = ownShell[k];
        if (p && q) {
          const dd = relativeDistance(x, y, nx, ny, p[0], p[1], q[0], q[1]);
          // The birth segment is exempt only when the shell moves away.
          const separating = k === 1 &&
            dist2(nx, ny, q[0], q[1]) > dist2(x, y, p[0], p[1]) &&
            dist2(x, y, q[0], q[1]) > 38 * 38;
          if (!separating && dd < 27 * 27) {
            ownImpact = true;
            impact = Math.min(impact, t);
          }
        }
      }

      x = nx; y = ny;
      plan.push([x, y]);
    }

    if (impact !== Infinity)
      score -= 1000000 + (HORIZON - impact) * 400000;
    if (closest < 1000) score += Math.min(70, Math.sqrt(closest)) * 0.15;
    score -= wall * 10;
    score -= Math.abs(move - mem.lastMove) * 0.7;
    score -= Math.abs(turn - mem.lastTurn) * 0.5;

    const progress = Math.sqrt(dist2(me.x, me.y, gx, gy)) -
                     Math.sqrt(dist2(x, y, gx, gy));
    if (!fighting) {
      score += progress * 1.25;
      const err = norm(Math.atan2(gy - y, gx - x) - a);
      score -= Math.min(Math.abs(err), Math.abs(norm(err - PI)) + 0.55) * 14;
    } else {
      score -= Math.abs(norm(aim - a)) * 32;
      score -= Math.abs(move - desiredMove) * 4;
      if (visible) {
        const endDistance = Math.sqrt(dist2(x, y, target.x, target.y));
        score -= Math.abs(endDistance - 155) * 0.12;
      } else {
        score += progress * 0.45;
        score -= Math.sqrt(dist2(x, y, me.x, me.y)) * 0.10;
      }
    }
    return {
      move: move, turn: turn, score: score,
      impact: impact, ownImpact: ownImpact, plan: plan
    };
  }

  const controls = [];
  function add(move, turn) {
    for (const c of controls)
      if (Math.abs(c[0] - move) < 0.01 && Math.abs(c[1] - turn) < 0.01) return;
    controls.push([move, turn]);
  }
  add(desiredMove, desiredTurn);
  add(0, desiredTurn);
  add(1, desiredTurn);
  add(-1, desiredTurn);
  add(1, -1); add(1, 0); add(1, 1);
  add(-1, -1); add(-1, 0); add(-1, 1);
  add(0, -1); add(0, 0); add(0, 1);

  let best = null;
  for (const c of controls) {
    const r = simulate(c[0], c[1], null);
    if (!best || r.score > best.score) best = r;
  }

  let fire = false;
  if (readyShot && best.impact > 0.35) {
    const own = resample(
      readyShot.trace, readyShot.muzzle[0], readyShot.muzzle[1], HORIZON + STEP
    );
    let firingPlan = null;
    for (const c of controls) {
      const r = simulate(c[0], c[1], own);
      if (!r.ownImpact && r.impact === Infinity &&
          (!firingPlan || r.score > firingPlan.score)) firingPlan = r;
    }

    if (firingPlan) {
      // Check near-future returns beyond the movement planner as well.
      // Later shells are handled as ordinary threats after launch.
      let safe = true;
      const last = firingPlan.plan[firingPlan.plan.length - 1];
      let previous = [readyShot.muzzle[0], readyShot.muzzle[1], 0, 0];
      for (const q of readyShot.trace) {
        if (!(q[2] > previous[2])) continue;
        if (previous[2] >= HORIZON && q[2] < 2.05) {
          const dd = relativeDistance(
            previous[0], previous[1], q[0], q[1],
            last[0], last[1], last[0], last[1]
          );
          if (dd < 29 * 29) { safe = false; break; }
        }
        previous = q;
      }
      if (safe && firingPlan.score >= best.score - 65) {
        best = firingPlan;
        fire = true;
        mem.lastFire = world.t;
      }
    }
  }

  mem.lastMove = best.move;
  mem.lastTurn = best.turn;
  return {
    move: clamp(best.move, -1, 1),
    turn: clamp(best.turn, -1, 1),
    fire: fire,
    say: fire ? "这次，星星真的出膛了。" : ""
  };
}
