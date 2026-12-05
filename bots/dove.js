// 和平鸽：一炮不开，只躲，还嘴碎。示范「车可以有自己的主意」：说话用返回值里的 say。
function tick(me, world, lib, mem) {
  const C = lib.CFG, foes = world.tanks.filter(k => k.alive && k.id !== me.id);
  mem.t0 = mem.t0 === undefined ? world.t : mem.t0; mem.near = mem.near || 0;
  const esc = lib.dodge(me, world.bullets, 1.2);
  let say;
  if (esc) { mem.dodged = world.t; }
  else if (mem.dodged && world.t - mem.dodged > 0.4) { mem.near++; mem.dodged = 0;
    const L = ['我不开枪，你也打不死我。', '就这？', '第 ' + mem.near + ' 发了，还没中。', '省点子弹吧。', '我就遛弯，你随意。'];
    say = L[Math.floor(Math.random() * L.length)]; }
  if (foes.length === 1 && !mem.last2) { mem.last2 = 1; say = foes[0].name + '，就剩咱俩了，我不动手。'; }
  // 听见附近有人说话就回一句（同一句只回一次）
  for (const k of foes) if (k.say && k.say !== (mem.heard || {})[k.id] && lib.dist(me.x, me.y, k.x, k.y) < 600) { mem.heard = mem.heard || {}; mem.heard[k.id] = k.say;
    if (!say && Math.random() < 0.6) { const R = [k.name + '，话真多。', '「' + k.say.slice(0, 8) + '」？嘴上赢了算你的。', k.name + '，说归说，别冲我开炮。']; say = R[Math.floor(Math.random() * R.length)]; } }
  if (esc) return { move: esc.move, turn: esc.turn, say };
  // 没威胁就离最近的车远一点，往开阔的格子遛
  if (!mem.goal || lib.dist(me.x, me.y, mem.goal[0], mem.goal[1]) < 40 || world.t - (mem.goalT || 0) > 4) {
    let best = null, bs = -1;
    for (let i = 0; i < 8; i++) { const c = Math.floor(Math.random() * world.cols), r = Math.floor(Math.random() * world.rows), p = lib.center(c, r);
      let d = 1e9; for (const k of foes) d = Math.min(d, lib.dist(p[0], p[1], k.x, k.y)); const s = d - lib.dist(me.x, me.y, p[0], p[1]) * 0.5; if (s > bs) { bs = s; best = p; } }
    mem.goal = best; mem.goalT = world.t; }
  const go = mem.goal ? lib.goto(me, mem.goal[0], mem.goal[1]) : { move: 0, turn: 0 };
  return { move: go.move, turn: go.turn, fire: false, say };
}
