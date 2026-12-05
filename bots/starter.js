// 及格线：全用库里现成的招。会躲、会找角度、不打自己、会捡道具。照着它改，起点就不低。
function tick(me, world, lib, mem) {
  const C = lib.CFG, foes = world.tanks.filter(k => k.alive && k.id !== me.id);
  if (!foes.length) return { move: 0, turn: 0 };
  // 记一下每个对手的速度，瞄准时算提前量
  mem.last = mem.last || {};
  for (const k of foes) { const p = mem.last[k.id]; k.vx = p ? (k.x - p.x) * 60 : 0; k.vy = p ? (k.y - p.y) * 60 : 0; mem.last[k.id] = { x: k.x, y: k.y }; }
  let foe = foes[0]; for (const k of foes) if (lib.dist(me.x, me.y, k.x, k.y) < lib.dist(me.x, me.y, foe.x, foe.y)) foe = k;

  // 1. 先保命
  const esc = lib.dodge(me, world.bullets);
  // 2. 现在这个朝向开炮：打得中人、又不会弹回来打自己，才开
  const now = lib.shot(me, me.a, world.tanks);
  const fire = !!(now && now.hit !== null && !now.self && me.reload <= 0 && me.bullets < C.maxBullets - 2);
  if (esc) return { move: esc.move, turn: esc.turn, fire };
  // 3. 隔几帧找一次瞄准角（看不见会自动找反弹）
  mem.n = (mem.n || 0) + 1;
  if (mem.n % 6 === 1) mem.aim = lib.aim(me, foe, world.tanks);
  if (mem.aim) { const diff = lib.norm(mem.aim.angle - me.a), d = lib.dist(me.x, me.y, foe.x, foe.y); return { turn: lib.clamp(diff * 5, -1, 1), move: d < 160 ? -0.7 : d > 380 ? 0.6 : 0, fire }; }
  // 4. 没角度：附近有道具先去捡，不然沿路摸过去
  let tx = foe.x, ty = foe.y;
  for (const it of world.items || []) if (lib.dist(me.x, me.y, it.x, it.y) < 350) { tx = it.x; ty = it.y; break; }
  const go = lib.goto(me, tx, ty);
  return { move: go.move, turn: go.turn, fire };
}
