function tick(me, world, lib, mem) {
  const C = lib.CFG, t = world.t;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const norm = a => lib.norm(a);
  const sq = x => x * x;
  const dist = (x, y, X, Y) => Math.sqrt(sq(x - X) + sq(y - Y));
  const R = C.tankR, BR = C.bulletR, B = C.bulletSpeed, collisionR = R + BR; // collisionR 原稿漏了定义，代补
  const cell = world.cell;
  const bullets = world.bullets || [];
  const tanks = world.tanks || [];
  const brawl = world.mode === "brawl";

  if (!me.alive) {
    mem.dead = true;
    return { move: 0, turn: 0, fire: false };
  }

  if (!mem.ready || mem.dead || t < mem.t) {
    mem.ready = true;
    mem.dead = false;
    mem.t = t;
    mem.n = 0;
    mem.history = {};
    mem.heard = {};
    mem.cd = {};
    mem.lastSay = -Infinity;
    mem.lastFire = -Infinity;
    mem.lastFight = t;
    mem.target = null;
    mem.aim = null;
    mem.aimT = -Infinity;
    mem.hide = null;
    mem.flank = null;
    mem.forceT = -Infinity;
    mem.anchor = { x: me.x, y: me.y, a: me.a, t };
    mem.state = "";
  }

  const dt = clamp(t - mem.t || 1 / 60, 1 / 240, 0.1);
  mem.t = t;
  mem.n++;
  let say = "";
  function talk(kind, text, gap) {
    const last = mem.cd[kind];
    if (say || t - mem.lastSay < 5 ||
        (last !== undefined && t - last < (gap || 18))) return;
    say = text.slice(0, 28);
    mem.cd[kind] = t;
    mem.lastSay = t;
  }

  const foes = [];
  for (const k of tanks) {
    if (!k.alive || k.id === me.id) continue;
    const key = "k" + k.id;
    const old = mem.history[key];
    let vx = 0, vy = 0;
    if (old && t > old.t && t - old.t < 0.5) {
      vx = (k.x - old.x) / (t - old.t);
      vy = (k.y - old.y) / (t - old.t);
      if (vx * vx + vy * vy > sq(C.speed * 2)) {
        vx = vy = 0;
      } else {
        vx = old.vx * 0.25 + vx * 0.75;
        vy = old.vy * 0.25 + vy * 0.75;
      }
    }
    mem.history[key] = { x: k.x, y: k.y, vx, vy, t };
    foes.push({
      id: k.id, name: k.name || "那辆车",
      x: k.x, y: k.y, a: k.a, alive: true,
      shielded: !!k.shielded, ammo: k.ammo, clipT: k.clipT,
      kills: k.kills || 0, human: !!k.human, say: k.say || "",
      vx, vy, d: dist(me.x, me.y, k.x, k.y)
    });
  }
  if (!foes.length) return { move: 0, turn: 0, fire: false };

  foes.sort((a, b) => a.d - b.d);
  const nearest = foes[0];
  let foe = nearest, targetScore = -Infinity;
  for (let i = 0; i < Math.min(6, foes.length); i++) {
    const k = foes[i];
    k.visible = !lib.blocked(me.x, me.y, k.x, k.y);
    const rival = me.rivals && me.rivals[k.name];
    const debt = rival ? Math.max(0, (rival.losses || 0) - (rival.wins || 0)) : 0;
    const score = -k.d +
      (k.visible ? cell * 2 : 0) +
      (k.id === mem.target ? cell * 1.4 : 0) +
      (k.ammo === 0 || k.clipT > 0 ? cell * 1.5 : 0) -
      (k.shielded ? cell * 4 : 0) +
      Math.min(debt, 2) * R +
      Math.min(k.kills, 5) * R * 0.2;
    if (score > targetScore) {
      targetScore = score;
      foe = k;
    }
  }

  if (foe.id !== mem.target) {
    mem.target = foe.id;
    mem.targetT = t;
    mem.aim = null;
    mem.aimT = -Infinity;
    mem.flank = null;
    mem.hide = null;
    const rival = me.rivals && me.rivals[foe.name];
    if (rival && rival.losses > rival.wins) {
      talk("rival", "还欠" + foe.name + " " +
        (rival.losses - rival.wins) + "局，记着呢。", 30);
    }
  }

  const visible = !!foe.visible;
  const empty = me.ammo === 0 || me.clipT > 0;
  const enemyEmpty = foe.ammo === 0 || foe.clipT > 0;
  const direct = Math.atan2(foe.y - me.y, foe.x - me.x);

  const heardKey = "k" + foe.id;
  if (foe.say && mem.heard[heardKey] !== foe.say) {
    mem.heard[heardKey] = foe.say;
    if (foe.human && /别打|停火|等等|等一下/.test(foe.say)) {
      talk("reply", "听见了。真要停，让车里的我说。", 24);
    } else if (/来啊|过来|不敢|躲/.test(foe.say)) {
      talk("reply", "听到了，正往" + foe.name + "那边走。", 24);
    }
  }

  // 只取短期内物理上可能接近的炮弹；自己的弹不例外。
  const horizon = Math.min(C.bulletLife,
    Math.max(C.reload * 4, cell * 2 / B));
  const reach = (B + C.speed * 2) * horizon + R * 3;
  const near = [];
  for (const b of bullets) {
    if (b.age >= C.bulletLife) continue;
    const d = dist(me.x, me.y, b.x, b.y);
    if (d <= reach) near.push({ b, d });
  }
  near.sort((a, b) => a.d - b.d);

  // 无动作保底独立于交火、瞄准与运动评分。
  const anchor = mem.anchor;
  if (dist(me.x, me.y, anchor.x, anchor.y) > R * 0.18 ||
      Math.abs(norm(me.a - anchor.a)) > 0.05 ||
      mem.lastFire >= anchor.t) {
    mem.anchor = { x: me.x, y: me.y, a: me.a, t };
  } else if (t - anchor.t >= 1.5) {
    mem.forceT = t + 0.5;
    mem.anchor = { x: me.x, y: me.y, a: me.a, t };
    mem.aim = null;
  }

  let state, gx = foe.x, gy = foe.y;
  let navigation = false;
  if (t < mem.forceT) {
    state = "脱困";
    gx = nearest.x;
    gy = nearest.y;
    navigation = true;
  } else if (empty) {
    state = "换弹";
    if (visible) {
      if (!mem.hide || t - mem.hide.t > C.reload * 5) {
        const cc = Math.floor(me.x / cell);
        const rr = Math.floor(me.y / cell);
        let best = null, score = -Infinity;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const c = cc + dx, r = rr + dy;
            if (c < 0 || r < 0 || c >= world.cols || r >= world.rows) continue;
            const p = lib.center(c, r);
            if (lib.hitsWall(p[0], p[1])) continue;
            const travel = dist(me.x, me.y, p[0], p[1]);
            const cover = lib.blocked(p[0], p[1], foe.x, foe.y);
            const s = (cover ? cell * 4 : 0) - travel +
              dist(p[0], p[1], foe.x, foe.y) * 0.5;
            if (s > score) {
              score = s;
              best = { x: p[0], y: p[1], t };
            }
          }
        }
        mem.hide = best;
      }
      if (mem.hide) {
        gx = mem.hide.x;
        gy = mem.hide.y;
        navigation = true;
      }
    }
  } else {
    let item = null, itemScore = Infinity;
    if (!visible || foe.d > cell * 4) {
      for (const it of world.items || []) {
        if (it.type === "triple" &&
            typeof C.tripleSpread !== "number" &&
            typeof C.spread !== "number") continue;
        const dd = dist(me.x, me.y, it.x, it.y);
        const weight = it.type === "shield" && !me.shield ? 0.55 : 1;
        if (dd < cell * 3 && dd < foe.d * 0.65 &&
            dd * weight < itemScore) {
          itemScore = dd * weight;
          item = it;
        }
      }
    }
    if (item) {
      state = "抢道具";
      gx = item.x;
      gy = item.y;
      navigation = true;
      talk("item", (item.type === "shield" ? "那层盾" :
        item.type === "fast" ? "加速" : "三连发") + "在路边，拿了再打。", 22);
    } else if (visible) {
      state = enemyEmpty && !foe.shielded ? "抢换弹" :
        foe.shielded ? "拉开" : "交火";
    } else {
      state = "追踪";
      navigation = true;
      if (t - mem.lastFight > C.clipReload + C.bulletLife &&
          foe.d < cell * 6) {
        state = "包抄";
        if (!mem.flank || t > mem.flank.until) {
          const c = Math.floor(foe.x / cell);
          const r = Math.floor(foe.y / cell);
          const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
          let pick = null, score = Infinity;
          for (let j = 0; j < dirs.length; j++) {
            const x = c + dirs[j][0], y = r + dirs[j][1];
            if (x < 0 || y < 0 || x >= world.cols || y >= world.rows) continue;
            const p = lib.center(x, y);
            if (lib.hitsWall(p[0], p[1]) ||
                dist(me.x, me.y, p[0], p[1]) < R * 2) continue;
            const s = dist(me.x, me.y, p[0], p[1]) +
              (lib.blocked(p[0], p[1], foe.x, foe.y) ? cell * 2 : 0);
            if (s < score) {
              score = s;
              pick = { x: p[0], y: p[1],
                until: t + cell * 4 / C.speed };
            }
          }
          mem.flank = pick;
        }
        if (mem.flank &&
            dist(me.x, me.y, mem.flank.x, mem.flank.y) > R) {
          gx = mem.flank.x;
          gy = mem.flank.y;
        }
      }
    }
  }

  if (state !== mem.state) {
    mem.state = state;
    if (state === "换弹") {
      const remaining = me.clipT > 0 ? me.clipT : C.clipReload;
      talk("reload", "剩" + Math.ceil(remaining * 10) / 10 + "秒，先找墙挡着。", 18);
    } else if (state === "抢换弹") {
      talk("rush", foe.name + "空夹了，这段路归我。", 18);
    } else if (state === "包抄") {
      talk("flank", "隔着墙耗什么，我换个门。", 22);
    } else if (state === "脱困") {
      talk("stuck", "卡这儿了，挪。", 20);
    }
  }

  // 直射时低频调用 aim；遮挡时不为反弹搜索停下导航。
  if (visible && !empty &&
      (t - mem.aimT > C.reload * 0.55 || !mem.aim ||
       dist(me.x, me.y, mem.ax, mem.ay) > R * 0.6 ||
       dist(foe.x, foe.y, mem.fx, mem.fy) > R * 0.6)) {
    mem.aim = lib.aim(me, foe, tanks);
    mem.aimT = t;
    mem.ax = me.x;
    mem.ay = me.y;
    mem.fx = foe.x;
    mem.fy = foe.y;
  }
  const aim = visible && mem.aim &&
    typeof mem.aim.angle === "number" ? mem.aim.angle : direct;
  const error = norm(aim - me.a);
  const aimTurn = clamp(error / (C.turn * dt * 2), -1, 1);
  let move = 0, turn = aimTurn;

  if (navigation) {
    const go = lib.goto(me, gx, gy);
    move = go.move;
    turn = go.turn;
  } else if (empty) {
    move = visible ? -1 : 0;
  } else if (visible) {
    const desired = state === "抢换弹" ? R * 5 :
      state === "拉开" ? cell * 4 : cell * 2.6;
    move = foe.d > desired + R * 2 ? 1 :
      foe.d < desired - R * 2 ? -0.85 :
      Math.sin((t - mem.lastFire) / C.reload) > 0 ? 0.55 : -0.55;
    if (Math.abs(error) > Math.PI / 3) move *= 0.15;
    mem.lastFight = t;
  }

  // 避险采用同步相对轨迹，避免把擦肩而过算成安全。
  const tracks = [];
  const stepCount = 6, step = horizon / stepCount;
  for (let i = 0; i < Math.min(near.length, brawl ? 10 : 8); i++) {
    const b = near[i].b;
    tracks.push({
      own: b.owner === me.id,
      points: lib.predict(b, Math.min(horizon, C.bulletLife - b.age), step)
    });
  }

  function segOrigin(ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const den = dx * dx + dy * dy;
    const u = den ? clamp(-(ax * dx + ay * dy) / den, 0, 1) : 0;
    return sq(ax + dx * u) + sq(ay + dy * u);
  }

  function evaluate(m, tr, extra) {
    let x = me.x, y = me.y, a = me.a;
    let risk = 0, bump = 0;
    const all = extra ? tracks.concat(extra) : tracks;
    for (let j = 0; j < stepCount; j++) {
      const ox = x, oy = y;
      a = norm(a + tr * C.turn * step);
      // 更小的子步检测墙，避免大步跨过薄墙。
      const velocity = m >= 0 ? m * C.speed : m * C.back;
      for (let sub = 0; sub < 3; sub++) {
        const nx = x + Math.cos(a) * velocity * step / 3;
        const ny = y + Math.sin(a) * velocity * step / 3;
        if (!lib.hitsWall(nx, ny)) {
          x = nx;
          y = ny;
        } else bump++;
      }
      const ta = j * step, tb = ta + step;
      for (const track of all) {
        const pp = track.points;
        for (let k = 1; k < pp.length; k++) {
          const p = pp[k - 1], q = pp[k];
          const lo = Math.max(ta, p[2]), hi = Math.min(tb, q[2]);
          if (hi <= lo || q[2] <= p[2]) continue;
          const u = (lo - ta) / step, v = (hi - ta) / step;
          const s = (lo - p[2]) / (q[2] - p[2]);
          const z = (hi - p[2]) / (q[2] - p[2]);
          const ax = ox + (x - ox) * u - p[0] - (q[0] - p[0]) * s;
          const ay = oy + (y - oy) * u - p[1] - (q[1] - p[1]) * s;
          const bx = ox + (x - ox) * v - p[0] - (q[0] - p[0]) * z;
          const by = oy + (y - oy) * v - p[1] - (q[1] - p[1]) * z;
          const dd = segOrigin(ax, ay, bx, by);
          const radius = collisionR + R * 0.15;
          if (dd < radius * radius) {
            risk += (track.own ? 20000 : 12000) *
              (1 + (horizon - lo) / horizon);
          } else if (dd < sq(radius + R)) {
            risk += (sq(radius + R) - dd) / sq(radius + R) * 30;
          }
        }
      }
    }
    return { risk, bump };
  }

  // 无炮弹就严格执行导航/瞄准，不让评分制造站桩。
  let selectedRisk = 0;
  if (tracks.length && state !== "脱困") {
    const options = [
      [move, turn], [1, turn], [-1, turn], [0, turn],
      [1, -1], [1, 1], [-1, -1], [-1, 1]
    ];
    let best = Infinity, chosen = options[0];
    for (const o of options) {
      const e = evaluate(o[0], o[1], null);
      const score = e.risk + e.bump * 2 +
        Math.abs(o[0] - move) * 2 + Math.abs(o[1] - turn) * 4;
      if (score < best) {
        best = score;
        chosen = o;
        selectedRisk = e.risk;
      }
    }
    move = chosen[0];
    turn = chosen[1];
  }

  let fire = false;
  const ready = !empty && me.reload <= 0 &&
    me.bullets < C.maxBullets && t >= 1.5;
  const tolerance = Math.atan2(R * 0.7, Math.max(foe.d, R));
  if (ready && state !== "脱困" &&
      (visible && Math.abs(error) < tolerance ||
       mem.n % 9 === 0 && !navigation)) {
    const shot = lib.shot(me, me.a, tanks);
    if (shot && !shot.self && shot.hit !== me.id) {
      const hit = foes.find(k => k.id === shot.hit);
      const pressure = visible && !foe.shielded &&
        Math.abs(error) < tolerance &&
        me.bullets < Math.max(1, C.maxBullets - 2) &&
        (me.ammo === undefined || me.ammo > 1);
      fire = !!hit || pressure;
      if (me.ammo === 1 && !hit) fire = false;
      if (selectedRisk >= 12000) fire = false;

      // 检查新弹与本帧计划移动是否交叉，不只检查静止自伤。
      if (fire) {
        const angles = [me.a];
        if (me.triple > 0) {
          const spread = typeof C.tripleSpread === "number"
            ? C.tripleSpread : C.spread;
          if (typeof spread !== "number") {
            fire = false;
          } else {
            angles.push(me.a - spread, me.a + spread);
          }
        }
        const fresh = [];
        for (const angle of angles) {
          if (!fire) break;
          const check = angle === me.a ? shot : lib.shot(me, angle, tanks);
          if (!check || check.self || check.hit === me.id) {
            fire = false;
            break;
          }
          const muzzle = lib.muzzle(me.x, me.y, angle);
          const mx = Array.isArray(muzzle) ? muzzle[0] : muzzle.x;
          const my = Array.isArray(muzzle) ? muzzle[1] : muzzle.y;
          fresh.push({
            own: true,
            points: lib.trace(mx, my, angle, horizon, step / 2)
          });
        }
        if (fire) {
          const oldRisk = evaluate(move, turn, null).risk;
          const newRisk = evaluate(move, turn, fresh).risk;
          if (newRisk > oldRisk + 100) fire = false;
        }
      }
    }
  }

  if (fire) {
    mem.lastFire = t;
    mem.lastFight = t;
    mem.anchor = { x: me.x, y: me.y, a: me.a, t };
    if (me.ammo !== undefined && me.ammo <= 2) {
      talk("ammo", "夹里剩" + Math.max(0, me.ammo - 1) + "发，不能乱撒。", 20);
    }
  }

  return {
    move: clamp(move, -1, 1),
    turn: clamp(turn, -1, 1),
    fire,
    say
  };
}
