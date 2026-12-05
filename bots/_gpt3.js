function tick(me, world, lib, mem) {
  const C = lib.CFG;
  const PI = Math.PI, TAU = PI * 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const norm = a => {
    a = (a + PI) % TAU;
    return (a < 0 ? a + TAU : a) - PI;
  };
  const sq = x => x * x;
  const d2 = (x, y, X, Y) => sq(x - X) + sq(y - Y);
  const segment2 = (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const u = length2 > 0
      ? clamp(-(ax * dx + ay * dy) / length2, 0, 1) : 0;
    return sq(ax + dx * u) + sq(ay + dy * u);
  };

  if (!me.alive) {
    mem.dead = true;
    return { move: 0, turn: 0, fire: false };
  }

  const t = world.t;
  if (!mem.ready || mem.dead || t < mem.time) {
    mem.ready = true;
    mem.dead = false;
    mem.time = t;
    mem.frame = 0;
    mem.history = {};
    mem.target = null;
    mem.aim = null;
    mem.aimAt = -Infinity;
    mem.lastFire = -Infinity;
    mem.idleAt = t;
    mem.idleX = me.x;
    mem.idleY = me.y;
    mem.idleA = me.a;
    mem.forceUntil = -Infinity;
  }

  const elapsed = t - mem.time;
  const dt = elapsed > 0 ? clamp(elapsed, 1 / 240, 0.1) : 1 / 60;
  mem.time = t;
  mem.frame++;

  const R = C.tankR;
  const B = C.bulletSpeed;
  const collisionR = R + C.bulletR;
  const cell = world.cell;
  const bullets = world.bullets || [];
  const foes = [];

  for (const k of world.tanks) {
    if (!k.alive || k.id === me.id) continue;
    const key = String(k.id);
    const old = mem.history[key];
    let vx = 0, vy = 0;

    if (old) {
      const age = t - old.t;
      if (age > 0 && age < 0.5) {
        const rx = (k.x - old.x) / age;
        const ry = (k.y - old.y) / age;
        const cap = Math.max(C.speed, C.back) * 2;
        if (rx * rx + ry * ry < cap * cap) {
          vx = old.vx * 0.3 + rx * 0.7;
          vy = old.vy * 0.3 + ry * 0.7;
        }
      }
    }

    mem.history[key] = { x: k.x, y: k.y, t, vx, vy };
    foes.push({
      id: k.id, x: k.x, y: k.y, a: k.a,
      alive: true, shielded: !!k.shielded, vx, vy,
      d2: d2(me.x, me.y, k.x, k.y)
    });
  }

  if (!foes.length) return { move: 0, turn: 0, fire: false };
  foes.sort((a, b) => a.d2 - b.d2);
  const nearest = foes[0];

  let foe = nearest;
  let bestTarget = Infinity;
  for (let i = 0; i < Math.min(5, foes.length); i++) {
    const k = foes[i];
    const see = !lib.blocked(me.x, me.y, k.x, k.y);
    const score = Math.sqrt(k.d2) *
      (see ? 0.65 : 1.1) *
      (k.shielded ? 1.25 : 1) *
      (k.id === mem.target ? 0.88 : 1);
    if (score < bestTarget) {
      bestTarget = score;
      foe = k;
    }
  }

  if (mem.target !== foe.id) {
    mem.target = foe.id;
    mem.aim = null;
    mem.aimAt = -Infinity;
  }

  const visible = !lib.blocked(me.x, me.y, foe.x, foe.y);
  const distance = Math.sqrt(foe.d2);
  const directAngle = Math.atan2(foe.y - me.y, foe.x - me.x);

  // 总保底：观察实际位置、实际朝向和实际开火请求。
  const moved = d2(me.x, me.y, mem.idleX, mem.idleY) > sq(R * 0.15);
  const turned = Math.abs(norm(me.a - mem.idleA)) > 0.04;
  if (moved || turned || mem.lastFire >= mem.idleAt) {
    mem.idleAt = t;
    mem.idleX = me.x;
    mem.idleY = me.y;
    mem.idleA = me.a;
  } else if (t - mem.idleAt >= 1.5) {
    mem.forceUntil = t + 0.5;
    mem.idleAt = t;
    mem.idleX = me.x;
    mem.idleY = me.y;
    mem.idleA = me.a;
    mem.aim = null;
    mem.aimAt = -Infinity;
  }

  // 此分支不经过打分，也不被道具、瞄准或避险覆盖。
  if (t < mem.forceUntil) {
    const go = lib.goto(me, nearest.x, nearest.y);
    return {
      move: clamp(go.move, -1, 1),
      turn: clamp(go.turn, -1, 1),
      fire: false
    };
  }

  let goalX = foe.x, goalY = foe.y;
  if (!visible && world.mode === "brawl") {
    let bestItem = Infinity;
    for (const it of world.items || []) {
      const dd = d2(me.x, me.y, it.x, it.y);
      if (dd > sq(cell * 3) || dd > foe.d2 * 0.65) continue;
      const weight = it.type === "shield"
        ? (me.shield ? 1 : 0.5)
        : it.type === "triple"
          ? (me.triple > 0 ? 1.1 : 0.7)
          : (me.fast > 0 ? 1.1 : 0.8);
      if (dd * weight < bestItem) {
        bestItem = dd * weight;
        goalX = it.x;
        goalY = it.y;
      }
    }
  }

  // 看得见时，明确由 lib.aim 决定转向；不让运动打分否决。
  if (visible &&
      (t - mem.aimAt >= Math.max(dt * 5, C.reload * 0.4) ||
       !mem.aim ||
       d2(me.x, me.y, mem.aimX, mem.aimY) > sq(R * 0.5) ||
       d2(foe.x, foe.y, mem.aimFX, mem.aimFY) > sq(R * 0.5))) {
    mem.aim = lib.aim(me, foe, world.tanks);
    mem.aimAt = t;
    mem.aimX = me.x;
    mem.aimY = me.y;
    mem.aimFX = foe.x;
    mem.aimFY = foe.y;
  }

  const aimAngle = visible && mem.aim &&
    Number.isFinite(mem.aim.angle) ? mem.aim.angle : directAngle;
  const aimError = norm(aimAngle - me.a);
  const aimTurn = clamp(
    aimError / (C.turn * Math.max(dt * 2, C.reload * 0.15)), -1, 1
  );

  let baseMove, baseTurn;
  if (visible) {
    baseTurn = aimTurn;
    baseMove = distance > cell * 2.8 ? 1 :
      distance < R * 4 ? -0.7 : 0;
    if (Math.abs(aimError) > PI * 0.35) baseMove *= 0.2;
  } else {
    const go = lib.goto(me, goalX, goalY);
    baseMove = clamp(go.move, -1, 1);
    baseTurn = clamp(go.turn, -1, 1);
  }

  const horizon = Math.min(C.bulletLife, Math.max(
    C.reload * 3, cell * 2 / (B + C.speed)
  ));
  const nearby = [];

  for (const bullet of bullets) {
    if (bullet.age >= C.bulletLife) continue;
    const range2 = d2(me.x, me.y, bullet.x, bullet.y);
    const reach = (B + C.speed * 1.5) * horizon + R * 3;
    if (range2 > reach * reach) continue;

    const rx = bullet.x - me.x, ry = bullet.y - me.y;
    const vv = sq(bullet.vx) + sq(bullet.vy);
    const closest = vv > 0
      ? clamp(-(rx * bullet.vx + ry * bullet.vy) / vv, 0, horizon) : 0;
    const miss = sq(rx + bullet.vx * closest) +
      sq(ry + bullet.vy * closest);
    nearby.push({ bullet, score: miss + Math.sqrt(range2) * R * 0.2 });
  }

  let action = { move: baseMove, turn: baseTurn, risk: 0 };

  // 只有附近存在炮弹时，才允许避险打分接管动作。
  if (nearby.length) {
    nearby.sort((a, b) => a.score - b.score);
    const steps = 7;
    const step = horizon / steps;
    const tracks = [];
    const limit = world.mode === "brawl" ? 12 : 8;

    for (let i = 0; i < Math.min(limit, nearby.length); i++) {
      const bullet = nearby[i].bullet;
      tracks.push({
        own: bullet.owner === me.id,
        points: lib.predict(
          bullet, Math.min(horizon, C.bulletLife - bullet.age), step
        )
      });
    }

    const candidates = [
      [baseMove, baseTurn],
      [1, baseTurn], [-1, baseTurn], [0, baseTurn],
      [1, -1], [1, 1], [-1, -1], [-1, 1], [0, 0]
    ];
    const danger2 = sq(collisionR);
    const margin2 = sq(collisionR + R * 0.2);
    let bestValue = -Infinity;

    for (const candidate of candidates) {
      let x = me.x, y = me.y, a = me.a;
      let risk = 0, collisions = 0;

      for (let j = 1; j <= steps; j++) {
        const oldX = x, oldY = y;
        a = norm(a + candidate[1] * C.turn * step);
        const velocity = candidate[0] >= 0
          ? candidate[0] * C.speed * (me.fast > 0 ? 1.45 : 1)
          : candidate[0] * C.back;
        const nx = x + Math.cos(a) * velocity * step;
        const ny = y + Math.sin(a) * velocity * step;

        if (!lib.hitsWall(nx, ny)) {
          x = nx;
          y = ny;
        } else {
          collisions++;
        }

        const ta = (j - 1) * step, tb = j * step;
        for (const track of tracks) {
          const points = track.points;
          for (let k = 1; k < points.length; k++) {
            const p = points[k - 1], q = points[k];
            const lo = Math.max(ta, p[2]);
            const hi = Math.min(tb, q[2]);
            if (hi < lo || q[2] <= p[2]) continue;

            const u0 = (lo - ta) / step, u1 = (hi - ta) / step;
            const v0 = (lo - p[2]) / (q[2] - p[2]);
            const v1 = (hi - p[2]) / (q[2] - p[2]);
            const ax = oldX + (x - oldX) * u0 -
              (p[0] + (q[0] - p[0]) * v0);
            const ay = oldY + (y - oldY) * u0 -
              (p[1] + (q[1] - p[1]) * v0);
            const bx = oldX + (x - oldX) * u1 -
              (p[0] + (q[0] - p[0]) * v1);
            const by = oldY + (y - oldY) * u1 -
              (p[1] + (q[1] - p[1]) * v1);
            const miss = segment2(ax, ay, bx, by);

            if (miss < danger2) {
              risk += (track.own ? 1800 : 1400) *
                (1 + (horizon - lo) / horizon);
            } else if (miss < margin2) {
              risk += (margin2 - miss) / margin2 * 90;
            }
          }
        }
      }

      let value = -risk - collisions * 5;
      if (visible) {
        value -= Math.abs(norm(aimAngle - a)) * 13;
        value -= Math.abs(
          Math.sqrt(d2(x, y, foe.x, foe.y)) - cell * 2.1
        ) / cell * 3;
      } else {
        value -= Math.abs(candidate[0] - baseMove) * 4;
        value -= Math.abs(candidate[1] - baseTurn) * 6;
      }
      value -= Math.abs(candidate[1] - baseTurn) * 0.3;

      if (value > bestValue) {
        bestValue = value;
        action = { move: candidate[0], turn: candidate[1], risk };
      }
    }
  }

  let fire = false;
  if (me.reload <= 0 && me.bullets < C.maxBullets && t >= 1.5) {
    const tolerance = Math.atan2(
      R * 0.65, Math.max(distance, R)
    );
    const aligned = visible && Math.abs(aimError) <= tolerance;
    const opportunistic = nearby.length > 0 && mem.frame % 4 === 0;

    if (aligned || opportunistic) {
      const shot = lib.shot(me, me.a, world.tanks);
      if (shot && !shot.self && shot.hit !== me.id) {
        const hitsEnemy = shot.hit !== null &&
          shot.hit !== undefined &&
          foes.some(k => k.id === shot.hit);
        fire = aligned || hitsEnemy;

        if (fire && me.triple > 0) {
          const spread = typeof C.tripleSpread === "number"
            ? C.tripleSpread
            : typeof C.spread === "number" ? C.spread : null;
          if (spread === null) {
            fire = false;
          } else {
            const left = lib.shot(me, me.a - spread, world.tanks);
            const right = lib.shot(me, me.a + spread, world.tanks);
            if (!left || !right || left.self || right.self ||
                left.hit === me.id || right.hit === me.id) {
              fire = false;
            }
          }
        }
      }
    }
  }

  if (fire) {
    mem.lastFire = t;
    mem.idleAt = t;
    mem.idleX = me.x;
    mem.idleY = me.y;
    mem.idleA = me.a;
  }

  return {
    move: clamp(action.move, -1, 1),
    turn: clamp(action.turn, -1, 1),
    fire
  };
}
