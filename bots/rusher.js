// 莽夫：认准最近的对手，沿着路冲过去，看得见就开炮。不躲子弹。
function tick(me, world, lib, mem) {
  let foe = null, best = 1e9;
  for (const k of world.tanks) if (k.alive && k.id !== me.id) { const d = lib.dist(me.x, me.y, k.x, k.y); if (d < best) { best = d; foe = k; } }
  if (!foe) return { move: 0, turn: 0 };
  const see = !lib.blocked(me.x, me.y, foe.x, foe.y);
  let tx = foe.x, ty = foe.y;
  if (!see) { const p = lib.path(me.x, me.y, foe.x, foe.y); if (p.length) { tx = p[0][0]; ty = p[0][1]; } }
  const diff = lib.norm(lib.angleTo(me.x, me.y, tx, ty) - me.a);
  return { turn: lib.clamp(diff * 4, -1, 1), move: Math.abs(diff) < 0.6 ? 1 : 0.2, fire: see && Math.abs(diff) < 0.08 && best > 60, say: see ? '看见你了！' : '' };
}
