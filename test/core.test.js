'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const TankCore = require('../src/core'); const { runRound, validate, loadBot } = require('../src/runner');
const bot = n => fs.readFileSync(path.join(__dirname, '..', 'bots', n + '.js'), 'utf8');

test('迷宫：同一个种子一样，每格都走得到', () => {
  const C = TankCore(), a = C.makeMaze(7), b = C.makeMaze(7); assert.deepEqual(a.walls, b.walls); assert.notDeepEqual(a.walls, C.makeMaze(8).walls);
  const lib = C.makeLib(a); for (let c = 0; c < a.cols; c++) for (let r = 0; r < a.rows; r++) if (c || r) assert.ok(lib.path(50, 50, (c + .5) * 100, (r + .5) * 100).length > 0, `到不了 ${c},${r}`);
});
test('炮弹：撞墙反弹，不穿墙，到时间消失', () => {
  const C = TankCore(), G = C.createGame({ seed: 3, players: [{ name: 'a' }, { name: 'b' }] }); G.tanks[1].alive = true; G.tanks[1].x = -999; G.tanks[1].y = -999;
  const k = G.tanks[0]; C.step(G, { 0: { fire: true } }); assert.equal(G.bullets.length, 0, '开局停火'); G.t = 2; C.step(G, { 0: { fire: true } }); assert.equal(G.bullets.length, 1); let bounces = 0;
  for (let i = 0; i < 60 * 8 && G.bullets.length; i++) { const b = G.bullets[0]; if (b) { assert.ok(b.x > 0 && b.y > 0 && b.x < G.S.w && b.y < G.S.h, '出界了'); bounces = b.bounces; } k.x = -500; k.y = -500; C.step(G, {}); }
  assert.ok(bounces >= 1, '应该反弹过'); assert.equal(G.bullets.length, 0);
});
test('被打中就出局，最后一个活着的赢', () => {
  const C = TankCore(), S = C.finish({ seed: 1, cols: 6, rows: 9, cell: 100, w: 600, h: 900, walls: [[-10, -10, 620, 10], [-10, 900, 620, 10], [-10, 0, 10, 900], [600, 0, 10, 900]], V: [...Array(6)].map(() => Array(9).fill(0)), H: [...Array(6)].map(() => Array(9).fill(0)) });
  const G = C.createGame({ seed: 1, maze: S, players: [{ name: 'a' }, { name: 'b' }] }); Object.assign(G.tanks[0], { x: 100, y: 450, a: 0 }); Object.assign(G.tanks[1], { x: 400, y: 450, a: Math.PI });
  G.t = 2; C.step(G, { 0: { fire: true } }); for (let i = 0; i < 400 && !G.over; i++) C.step(G, {});
  assert.equal(G.winner, 0); assert.ok(G.events.some(e => e.type === 'kill' && e.victim === 1 && e.killer === 0 && !e.self));
});
test('工具库的弹道预判和真实炮弹一致', () => {
  const C = TankCore(), G = C.createGame({ seed: 11, players: [{ name: 'a' }, { name: 'b' }] }); G.tanks[1].x = -999; const lib = C.makeLib(G.S);
  G.t = 2; C.step(G, { 0: { fire: true } }); const b0 = { ...G.bullets[0] }, pred = lib.predict(b0, 2, 0.5); G.tanks[0].x = -500;
  for (let i = 0; i < 60; i++) C.step(G, {}); const b = G.bullets[0], p = pred[1];
  assert.ok(Math.abs(b.x - p[0]) < 0.01 && Math.abs(b.y - p[1]) < 0.01, `${b.x},${b.y} vs ${p}`);
});
test('沙箱：没有 require，死循环会被掐，错五次停用', () => {
  const S = TankCore().makeMaze(1); assert.throws(() => loadBot('const fs = require("fs"); function tick(){}', S, 0, 1));
  assert.throws(() => loadBot('var x = 1;', S, 0, 1), /tick/);
  const v = TankCore().view(TankCore().createGame({ seed: 1, maze: S, players: [{ name: 'a' }, { name: 'b' }] }), 0);
  const loop = loadBot('function tick(){ while(true){} }', S, 0, 1); for (let i = 0; i < 6; i++) loop.tick(v); assert.ok(loop.dead); assert.match(loop.errors[0].error, /毫秒/);
  assert.throws(() => loadBot('function tick(){ return eval("1") }', S, 0, 1).tick(v) || (() => { throw Error('x'); })());
});
test('沙箱：顺着构造函数拿不到宿主 process，getter/setter 卡不住宿主', () => {
  const S = TankCore().makeMaze(1), v = TankCore().view(TankCore().createGame({ seed: 1, maze: S, players: [{ name: 'a' }, { name: 'b' }] }), 0);
  for (const path of ['this.constructor.constructor', 'globalThis.constructor.constructor', '({}).constructor.constructor', 'lib.constructor.constructor']) {
    const b = loadBot(`function tick(){ let r = 'blocked'; try { const p = ${path}('return process')(); r = typeof p; } catch (e) {} return { say: r }; }`, S, 0, 1);
    assert.deepEqual(b.tick(v), { say: 'blocked' }, path);
  }
  const t0 = Date.now();
  const setter = loadBot("try { Object.defineProperty(globalThis, '__in', { set() { while (true); } }); } catch (e) {} function tick(){ return { say: 'ok' }; }", S, 0, 1);
  assert.deepEqual(setter.tick(v), { say: 'ok' });
  const getter = loadBot('function tick(){ throw { get message() { while (true); } }; }', S, 0, 1); getter.tick(v); assert.match(getter.errors[0].error, /毫秒/);
  const json = loadBot('function tick(){ return { toJSON() { while (true); } }; }', S, 0, 1); json.tick(v); assert.match(json.errors[0].error, /毫秒/);
  assert.throws(() => loadBot('throw { get message() { while (true); } };', S, 0, 1));
  assert.ok(Date.now() - t0 < 3000, '没有卡住');
});
test('自带的机器人能打完一轮，同种子结果一样', () => {
  const bots = [{ name: '莽夫', code: bot('rusher') }, { name: '靶子', code: bot('target') }];
  const a = runRound({ seed: 5, bots }), b = runRound({ seed: 5, bots }); assert.equal(a.winner, b.winner); assert.equal(a.time, b.time); assert.ok(a.frames.length > 10); assert.deepEqual(a.stats.map(s => s.errors), [[], []]);
  assert.ok(validate(bot('rusher')).ok);
});

// 没有内墙的空场，测规则时用
const open = () => { const C = TankCore(); return C.finish({ seed: 1, cols: 13, rows: 6, cell: 100, w: 1300, h: 600, walls: [[-10, -10, 1320, 10], [-10, 600, 1320, 10], [-10, 0, 10, 600], [1300, 0, 10, 600]], V: [...Array(13)].map(() => Array(6).fill(0)), H: [...Array(13)].map(() => Array(6).fill(0)) }); };
test('大乱斗：出局后重生、重生有无敌、到时间按击杀排名', () => {
  const C = TankCore(), G = C.createGame({ seed: 2, maze: open(), mode: 'brawl', maxTime: 12, items: false, players: [{ name: 'a' }, { name: 'b' }] }); const [a, b] = G.tanks;
  G.t = 2; Object.assign(a, { x: 150, y: 150, a: 0 }); Object.assign(b, { x: 230, y: 150 }); C.step(G, { 0: { fire: true } }); for (let i = 0; i < 30 && b.alive; i++) C.step(G, {});
  assert.ok(!b.alive && a.kills === 1 && b.deaths === 1 && !G.over); for (let i = 0; i < 200 && !b.alive; i++) C.step(G, {}); assert.ok(b.alive && b.spawnT > 0, '应该重生并带无敌');
  Object.assign(b, { x: 230, y: 150 }); Object.assign(a, { x: 150, y: 150, a: 0 }); a.reload = 0; C.step(G, { 0: { fire: true } }); for (let i = 0; i < 20; i++) C.step(G, {}); assert.ok(b.alive, '无敌期间打不死');
  while (!G.over) C.step(G, {}); assert.equal(G.winner, 0);
});
test('道具：三连发一次三发，护盾挡一发，加速更快', () => {
  const C = TankCore(), G = C.createGame({ seed: 4, maze: open(), mode: 'brawl', maxTime: 60, items: false, players: [{ name: 'a' }, { name: 'b' }] }); const [a, b] = G.tanks; G.t = 2; b.x = -900; b.y = -900;
  G.items.push({ id: 1, type: 'triple', x: a.x, y: a.y }); C.step(G, {}); assert.ok(a.triple > 0 && !G.items.length); C.step(G, { 0: { fire: true } }); assert.equal(G.bullets.length, 3);
  G.bullets.length = 0; a.bullets = 0; Object.assign(a, { x: 150, y: 150, a: 0, reload: 0, triple: 0 }); Object.assign(b, { x: 230, y: 150, shield: 1, spawnT: 0 }); C.step(G, { 0: { fire: true } }); for (let i = 0; i < 20; i++) C.step(G, {});
  assert.ok(b.alive && b.shield === 0 && G.events.some(e => e.type === 'block'));
  const x0 = a.x; a.fast = 5; a.a = Math.PI / 2; const y0 = a.y; C.step(G, { 0: { move: 1 } }); assert.ok(a.y - y0 > C.CFG.speed * C.CFG.dt * 1.3); void x0;
});
test('台词本：打中了说 kill，被打的说 death，重生后记仇，带上名字和次数', () => {
  const C = TankCore(), voice = { kill: ['{name}，承让。'], death: ['第 {n} 次了，{name}。'], grudge: ['{name}，我回来了。'] };
  const G = C.createGame({ seed: 9, maze: open(), mode: 'brawl', maxTime: 60, items: false, players: [{ name: '甲', voice }, { name: '乙', voice }] }); const [a, b] = G.tanks; G.t = 2; a.v.idleAt = b.v.idleAt = 1e9;
  Object.assign(a, { x: 150, y: 150, a: 0 }); Object.assign(b, { x: 230, y: 150 }); C.step(G, { 0: { fire: true } }); for (let i = 0; i < 30 && b.alive; i++) C.step(G, {});
  const says = () => G.events.filter(e => e.type === 'say').map(e => e.who + ':' + e.text); assert.ok(says().includes('0:乙，承让。'), says().join('|')); assert.ok(says().includes('1:第 1 次了，甲。'));
  for (let i = 0; i < 260 && !b.alive; i++) C.step(G, {}); assert.ok(says().includes('1:甲，我回来了。'), says().join('|'));
});

test('台词本：认得出真人、记得以前的战绩，开场会打招呼', () => {
  const C = TankCore(), voice = { kill: ['通用'], meet: ['{name}，第 {games} 局了。'], meetSelf: ['{name}，上局你打死了自己。'], human: { kill: ['对真人说的'] } };
  const G = C.createGame({ seed: 9, maze: open(), mode: 'brawl', maxTime: 60, items: false, players: [{ name: '小明', human: true }, { name: '甲', voice, rivals: { 小明: { games: 3, wins: 2, losses: 1, last: 'self' } } }] }); const [h, a] = G.tanks; a.v.idleAt = 1e9;
  for (let i = 0; i < 30; i++) C.step(G, {}); const says = () => G.events.filter(e => e.type === 'say').map(e => e.text); assert.deepEqual(says(), ['小明，上局你打死了自己。']);
  G.t = 3; a.v.quiet = 0; Object.assign(a, { x: 150, y: 150, a: 0, reload: 0 }); Object.assign(h, { x: 230, y: 150, spawnT: 0 }); let n = 0; G.RV = () => [.2, .2][n++ % 2]; C.step(G, { 1: { fire: true } }); for (let i = 0; i < 30 && h.alive; i++) C.step(G, {});
  assert.ok(says().includes('对真人说的'), says().join('|'));
});

test('本人上场：指令车身照办，说的话进事件，过期恢复自由', () => {
  const C = TankCore();
  const G = C.createGame({ seed: 5, players: [{ name: '甲' }, { name: '乙' }], maze: open(), mode: 'duel', maxTime: 60 });
  Object.assign(G.tanks[0], { x: 200, y: 300, a: 0 }); Object.assign(G.tanks[1], { x: 600, y: 300, a: Math.PI });
  C.command(G, 0, { say: '不打了，就这样吧', orders: { truce: ['乙'], ttl: 5 } });
  C.command(G, 1, { orders: { fire: 'hold', ttl: 5 } });
  for (let i = 0; i < 240; i++) C.step(G, { 0: { fire: true }, 1: { fire: true } });
  assert.equal(G.events.filter(e => e.type === 'fire').length, 0, '停火期间谁都没开炮');
  assert.ok(G.events.some(e => e.type === 'say' && e.live && e.text === '不打了，就这样吧'));
  assert.equal(C.view(G, 0).me.orders.truce[0], '乙');
  for (let i = 0; i < 120; i++) C.step(G, { 0: { fire: true }, 1: {} });
  assert.ok(G.events.some(e => e.type === 'fire' && e.who === 0), '指令过期后照常开炮');
  const H = C.createGame({ seed: 6, players: [{ name: '甲' }, { name: '乙' }], maze: open(), mode: 'duel', maxTime: 60 });
  Object.assign(H.tanks[0], { x: 200, y: 300, a: Math.PI / 2 }); Object.assign(H.tanks[1], { x: 900, y: 300, a: 0 });
  C.command(H, 0, { orders: { maxShots: 1, ttl: 60 } });
  for (let i = 0; i < 200 && !H.over; i++) C.step(H, { 0: { fire: true }, 1: {} });
  assert.equal(H.events.filter(e => e.type === 'fire' && e.who === 0).length, 1, '只准一发');
});

test('弹夹：一夹打完要换弹，换完又能打；旁观的人不上场', () => {
  const C = TankCore(), G = C.createGame({ seed: 8, players: [{ name: '看客', spectator: true }, { name: '甲' }, { name: '乙' }], maze: open(), mode: 'brawl', maxTime: 60, items: false });
  assert.equal(G.tanks[0].alive, false); Object.assign(G.tanks[1], { x: 200, y: 300, a: Math.PI / 2 }); Object.assign(G.tanks[2], { x: 1100, y: 100, a: 0 });
  const fires = () => G.events.filter(e => e.type === 'fire' && e.who === 1).length; let n = 0;
  while (fires() < C.CFG.clip && n++ < 600) C.step(G, { 1: { fire: true, turn: 1 } });
  assert.equal(fires(), C.CFG.clip); assert.equal(C.view(G, 1).me.ammo, 0); assert.ok(C.view(G, 1).me.clipT > 0);
  for (let i = 0; i < 30; i++) C.step(G, { 1: { fire: true, turn: 1 } }); assert.equal(fires(), C.CFG.clip, '换弹时开不了炮');
  for (let i = 0; i < 90; i++) C.step(G, { 1: { turn: 1 } }); assert.equal(C.view(G, 1).me.ammo, C.CFG.clip);
  for (let i = 0; i < 300; i++) C.step(G, {}); assert.equal(G.tanks[0].alive, false, '旁观的人不会重生');
});
