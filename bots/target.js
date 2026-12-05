// 靶子：乱逛，偶尔开一炮。拿来练手。
function tick(me, world, lib, mem) {
  if (!mem.until || world.t > mem.until) { mem.turn = (Math.random() - .5) * 2; mem.until = world.t + .4 + Math.random() * 1.2; }
  const ahead = lib.hitsWall(me.x + Math.cos(me.a) * 40, me.y + Math.sin(me.a) * 40);
  return { move: ahead ? -0.6 : 1, turn: ahead ? 1 : mem.turn * .6, fire: Math.random() < .012, say: world.t < 2 ? '我只是路过' : '' };
}
