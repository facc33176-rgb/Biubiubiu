function tick(me, world, lib, mem) {
  const PI = Math.PI, TAU = PI * 2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const norm = x => {
    x = (x + PI) % TAU;
    return (x < 0 ? x + TAU : x) - PI;
  };
  const d2 = (x, y, X, Y) => (x - X) * (x - X) + (y - Y) * (y - Y);
  const dt = 0.06;
  const radius = 27;
  const enemies = world.tanks.filter(t => t.alive && t.id !== me.id);
  if (!me.alive || !enemies.length) return { move: 0, turn: 0, fire: false };

  if (!mem.started || world.t < mem.lastTime) {
    mem.started = true;
    mem.frame = 0;
    mem.history = {};
    mem.shot = null;
    mem.scan = 0;
    mem.lastMove = 0;
    mem.lastTurn = 0;
    mem.stuck = 0;
    mem.lastX = me.x;
    mem.lastY = me.y;
  }
  mem.frame++;
  mem.lastTime = world.t;

  const foes = enemies.map(e => {
    const old = mem.history[e.id];
    let vx = 0, vy = 0;
    if (old) {
      const elapsed = world.t - old.t;
      if (elapsed > 0.0001 && elapsed < 0.3) {
        vx = clamp((e.x - old.x) / elapsed, -155, 155);
        vy = clamp((e.y - old.y) / elapsed, -155, 155);
        vx = old.vx * 0.55 + vx * 0.45;
        vy = old.vy * 0.55 + vy * 0.45;
      }
    }
    mem.history[e.id] = { x: e.x, y: e.y, t: world.t, vx: vx, vy: vy };
    return { id: e.id, x: e.x, y: e.y, a: e.a, vx: vx, vy: vy };
  });

  function future(e, t) {
    // Straight movement is useful briefly; uncertainty grows rapidly after turns.
    const horizon = Math.min(t, 0.85);
    let x = e.x, y = e.y;
    const steps = Math.max(1, Math.ceil(horizon / 0.10));
    for (let i = 0; i < steps; i++) {
      const X = x + e.vx * horizon / steps;
      const Y = y + e.vy * horizon / steps;
      if (lib.hitsWall(X, Y)) break;
      x = X; y = Y;
    }
    return [x, y];
  }

  function closestRelative(ax, ay, bx, by, cx, cy, dx, dy) {
    const x = ax - cx, y = ay - cy;
    const vx = (bx - ax) - (dx - cx);
    const vy = (by - ay) - (dy - cy);
    const vv = vx * vx + vy * vy;
    const u = vv > 1e-9 ? clamp(-(x * vx + y * vy) / vv, 0, 1) : 0;
    return (x + vx * u) * (x + vx * u) +
           (y + vy * u) * (y + vy * u);
  }

  let foe = foes[0], bestPath = null, nearest = Infinity;
  for (const e of foes) {
    const p = lib.path(me.x, me.y, e.x, e.y);
    const visible = !lib.blocked(me.x, me.y, e.x, e.y);
    let cost = visible ? Math.sqrt(d2(me.x, me.y, e.x, e.y)) :
      p.length * (world.cell || 100) + 90;
    if (cost < nearest) {
      nearest = cost;
      foe = e;
      bestPath = p;
    }
  }
  const visible = !lib.blocked(me.x, me.y, foe.x, foe.y);
  const distance = Math.sqrt(d2(me.x, me.y, foe.x, foe.y));

  let goalX = foe.x, goalY = foe.y;
  if (!visible && bestPath && bestPath.length) {
    goalX = bestPath[0][0];
    goalY = bestPath[0][1];
    // Skip a corner only when the entire tank has a clear corridor.
    for (let i = 1; i < Math.min(bestPath.length, 4); i++) {
      const X = bestPath[i][0], Y = bestPath[i][1];
      const angle = Math.atan2(Y - me.y, X - me.x);
      const ox = -Math.sin(angle) * 22, oy = Math.cos(angle) * 22;
      if (!lib.blocked(me.x, me.y, X, Y) &&
          !lib.blocked(me.x + ox, me.y + oy, X + ox, Y + oy) &&
          !lib.blocked(me.x - ox, me.y - oy, X - ox, Y - oy)) {
        goalX = X; goalY = Y;
      } else break;
    }
  }

  function interceptAngle(e) {
    let t = Math.sqrt(d2(me.x, me.y, e.x, e.y)) / 265;
    let p = [e.x, e.y];
    for (let i = 0; i < 3; i++) {
      p = future(e, t);
      t = Math.max(0, (Math.sqrt(d2(me.x, me.y, p[0], p[1])) - 28) / 265);
    }
    return Math.atan2(p[1] - me.y, p[0] - me.x);
  }

  function muzzle(a) {
    const p = lib.muzzle(me.x, me.y, a);
    if (Array.isArray(p)) return p;
    if (p && typeof p.x === "number") return [p.x, p.y];
    return [me.x + Math.cos(a) * 29, me.y + Math.sin(a) * 29];
  }

  function evaluateShot(a, horizon, keepTrace) {
    const m = muzzle(a);
    if (lib.blocked(me.x, me.y, m[0], m[1]))
      return { score: -Infinity };
    const tr = lib.trace(m[0], m[1], a, horizon, 0.055);
    if (!tr || !tr.length) return { score: -Infinity };
    let score = -Infinity, hitTime = Infinity, hitFoe = null;
    let previous = [m[0], m[1], 0, 0];
    for (let i = 0; i < tr.length; i++) {
      const q = tr[i];
      const t = q[2];
      if (!(t > previous[2])) { previous = q; continue; }
      for (const e of foes) {
        const p0 = future(e, previous[2]);
        const p1 = future(e, t);
        const dd = closestRelative(
          previous[0], previous[1], q[0], q[1],
          p0[0], p0[1], p1[0], p1[1]
        );
        const miss = Math.sqrt(dd);
        const allowed = t < 0.55 ? 23 : t < 1.15 ? 20 : 16;
        if (miss < allowed) {
          const s = 160 - t * 32 - miss * 2.1 - (q[3] || 0) * 5;
          if (s > score) {
            score = s;
            hitTime = t;
            hitFoe = e.id;
          }
        }
      }
      previous = q;
    }
    return {
      score: score, time: hitTime, foe: hitFoe,
      trace: keepTrace ? tr : null
    };
  }

  // Refresh a small set of possible ricochet shots, spreading the work over frames.
  if (mem.frame % 5 === 1) {
    let winner = null;
    const candidates = [interceptAngle(foe), Math.atan2(foe.y - me.y, foe.x - me.x)];
    if (mem.shot && world.t - mem.shot.t < 0.6) candidates.push(mem.shot.a);
    const walls = world.walls || [];
    for (let j = 0; j < 4 && walls.length; j++) {
      const w = walls[(mem.scan + j) % walls.length];
      const cx = w[0] + w[2] / 2;
      const cy = w[1] + w[3] / 2;
      if (w[2] >= w[3]) {
        const y = me.y < cy ? w[1] - 5 : w[1] + w[3] + 5;
        candidates.push(Math.atan2(2 * y - foe.y - me.y, foe.x - me.x));
      } else {
        const x = me.x < cx ? w[0] - 5 : w[0] + w[2] + 5;
        candidates.push(Math.atan2(foe.y - me.y, 2 * x - foe.x - me.x));
      }
    }
    for (let j = 0; j < 4; j++)
      candidates.push(((mem.scan * 4 + j) % 96) * TAU / 96);
    mem.scan += 4;
    for (const a of candidates) {
      const r = evaluateShot(a, 3.0, false);
      const value = r.score - Math.abs(norm(a - me.a)) * 8;
      if (r.score > 15 && (!winner || value > winner.value))
        winner = { a: a, value: value, t: world.t, x: me.x, y: me.y };
    }
    mem.shot = winner;
  }

  let aim = interceptAngle(foe);
  let bankAim = false;
  if (mem.shot && world.t - mem.shot.t < 0.35 &&
      d2(me.x, me.y, mem.shot.x, mem.shot.y) < 28 * 28) {
    aim = mem.shot.a;
    bankAim = true;
  }

  const goalAngle = Math.atan2(goalY - me.y, goalX - me.x);
  const fighting = visible || bankAim;
  const intendedAngle = fighting ? aim : goalAngle;
  const angleError = norm(intendedAngle - me.a);
  const desiredTurn = clamp(angleError / (3.4 * 0.14), -1, 1);

  let desiredMove;
  if (!fighting) {
    const forwardError = Math.abs(norm(goalAngle - me.a));
    const backwardError = Math.abs(norm(goalAngle - me.a - PI));
    desiredMove = backwardError + 0.35 < forwardError ? -1 :
      forwardError < 0.8 ? 1 : 0;
  } else if (distance < 180 && visible) {
    desiredMove = -0.7;
  } else if (distance > 360 && visible && Math.abs(angleError) < 0.5) {
    desiredMove = 0.65;
  } else {
    desiredMove = 0;
  }

  const horizon = 1.44;
  const count = Math.round(horizon / dt);
  const threats = [];
  for (const b of world.bullets) {
    const remaining = Math.max(0, 6.5 - (b.age || 0));
    if (remaining <= 0) continue;
    const tr = lib.predict(b, Math.min(horizon + dt, remaining), dt);
    if (!tr || !tr.length) continue;
    const samples = [[b.x, b.y, 0]];
    for (const p of tr) if (p[2] > 0) samples.push(p);
    threats.push(samples);
  }

  function sample(path, t, state) {
    let i = state.i;
    while (i + 1 < path.length && path[i + 1][2] < t - 1e-8) i++;
    state.i = i;
    if (i + 1 >= path.length) {
      const p = path[path.length - 1];
      return t <= p[2] + 0.001 ? [p[0], p[1]] : null;
    }
    const a = path[i], b = path[i + 1];
    const u = clamp((t - a[2]) / Math.max(1e-8, b[2] - a[2]), 0, 1);
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  }

  function simulate(move, turn) {
    let x = me.x, y = me.y, a = me.a;
    let score = 0, impact = Infinity, minClear = Infinity, wallSteps = 0;
    const plan = [[x, y, 0]];
    const states = threats.map(() => ({ i: 0 }));
    for (let k = 1; k <= count; k++) {
      const t = k * dt;
      let steering = turn;
      let drive = move;
      if (t > 0.48) {
        const targetA = fighting ? aim : Math.atan2(goalY - y, goalX - x);
        const err = norm(targetA - a);
        steering = clamp(err / (3.4 * 0.18), -1, 1);
        if (!fighting) {
          const f = Math.abs(err), r = Math.abs(norm(err - PI));
          drive = r + 0.35 < f ? -1 : f < 0.8 ? 1 : 0;
        }
      }
      a = norm(a + steering * 3.4 * dt);
      const speed = drive >= 0 ? drive * 150 : drive * 105;
      const X = x + Math.cos(a) * speed * dt;
      const Y = y + Math.sin(a) * speed * dt;
      let nx = x, ny = y;
      if (!lib.hitsWall(X, Y)) { nx = X; ny = Y; }
      else if (Math.abs(drive) > 0.1) wallSteps++;

      for (let j = 0; j < threats.length; j++) {
        const p0 = sample(threats[j], t - dt, states[j]);
        const p1 = sample(threats[j], t, states[j]);
        if (!p0 || !p1) continue;
        const clearance = Math.sqrt(closestRelative(
          x, y, nx, ny, p0[0], p0[1], p1[0], p1[1]
        ));
        minClear = Math.min(minClear, clearance);
        if (clearance < radius && impact === Infinity) impact = t;
        if (clearance < 65)
          score -= (65 - clearance) * (65 - clearance) * 0.025 / (0.35 + t);
      }
      x = nx; y = ny;
      plan.push([x, y, t]);
    }

    if (impact !== Infinity) score -= 1000000 + (horizon - impact) * 300000;
    if (minClear !== Infinity) score += Math.min(minClear, 100) * 0.7;
    score -= wallSteps * 7;
    score -= Math.abs(turn - mem.lastTurn) * 1.4;
    score -= Math.abs(move - mem.lastMove) * 1.0;

    if (!fighting) {
      const before = Math.sqrt(d2(me.x, me.y, goalX, goalY));
      const after = Math.sqrt(d2(x, y, goalX, goalY));
      score += (before - after) * 0.65;
      score -= Math.abs(norm(Math.atan2(goalY - y, goalX - x) - a)) * 7;
    } else {
      score -= Math.abs(norm(aim - a)) * 14;
      const endDistance = Math.sqrt(d2(x, y, foe.x, foe.y));
      score -= Math.abs(endDistance - 275) * (visible ? 0.025 : 0);
      score -= Math.abs(move - desiredMove) * 3;
      // Avoid sitting in an opponent's barrel line when another safe route exists.
      for (const e of foes) {
        const ea = Math.atan2(y - e.y, x - e.x);
        const err = Math.abs(norm(ea - e.a));
        if (err < 0.18 && !lib.blocked(e.x, e.y, x, y))
          score -= (0.18 - err) * 100;
      }
    }
    return { move: move, turn: turn, score: score, plan: plan, impact: impact };
  }

  const turns = [desiredTurn, -1, 0, 1];
  const moves = [desiredMove, 1, 0, -1];
  let best = null;
  for (let i = 0; i < moves.length; i++) {
    if (moves.slice(0, i).some(v => Math.abs(v - moves[i]) < 0.01)) continue;
    for (let j = 0; j < turns.length; j++) {
      if (turns.slice(0, j).some(v => Math.abs(v - turns[j]) < 0.01)) continue;
      const r = simulate(moves[i], turns[j]);
      if (!best || r.score > best.score) best = r;
    }
  }

  // Detect persistent contact with a wall without mistaking deliberate aim for a jam.
  if (mem.frame % 18 === 0) {
    const moved = d2(me.x, me.y, mem.lastX, mem.lastY);
    mem.stuck = Math.abs(mem.lastMove) > 0.4 && moved < 9 ? mem.stuck + 1 : 0;
    mem.lastX = me.x;
    mem.lastY = me.y;
  }
  if (mem.stuck >= 2 && !fighting) {
    const escape = simulate(-1, mem.stuck % 2 ? 1 : -1);
    if (escape.impact === Infinity && escape.score > best.score - 100) best = escape;
    if (mem.stuck > 5) mem.stuck = 0;
  }

  let fire = false;
  if (world.t >= 1.5 && me.reload <= 0 && me.bullets < 5) {
    const shot = evaluateShot(me.a, 3.5, true);
    if (shot.score > 30 && shot.trace) {
      let safe = true;
      const m = muzzle(me.a);
      let prev = [m[0], m[1], 0, 0];
      const state = { i: 0 };
      const tankPlan = best.plan;
      for (const q of shot.trace) {
        if (!(q[2] > prev[2])) { prev = q; continue; }
        const t0 = prev[2], t1 = q[2];
        const last = tankPlan[tankPlan.length - 1];
        const p0 = t0 <= last[2] ? sample(tankPlan, t0, state) : [last[0], last[1]];
        const p1 = t1 <= last[2] ? sample(tankPlan, t1, state) : [last[0], last[1]];
        if (p0 && p1) {
          const clearance = Math.sqrt(closestRelative(
            prev[0], prev[1], q[0], q[1], p0[0], p0[1], p1[0], p1[1]
          ));
          if (clearance < 30) { safe = false; break; }
        }
        prev = q;
      }
      fire = safe && best.impact > 0.30;
    }
  }

  mem.lastMove = best.move;
  mem.lastTurn = best.turn;
  return {
    move: best.move,
    turn: best.turn,
    fire: fire,
    say: fire ? "借个墙，送你一颗星星。" : ""
  };
}
