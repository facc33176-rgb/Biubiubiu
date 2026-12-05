'use strict';
// 本人模式（连续跑版）：半速不停等；本人车只照计划 + 反射动；条件命中插队；小招只认白名单；30 秒没新计划变灰只守不追
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createStore } = require('../src/store'), { createStepRooms, sign } = require('../src/steprooms'), { createRooms } = require('../src/rooms');
function setup(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-step-')), store = createStore(dir);
  for (const [f, n] of [['lan', '岚'], ['rusher', '莽夫'], ['rusher', '折线']]) store.saveBot({ name: n, code: fs.readFileSync(path.join(__dirname, '..', 'bots', f + '.js'), 'utf8') });
  let T = 1e12; const clock = { now: () => T, go: ms => { T += ms; } };
  const steps = createStepRooms({ store, token: 'k', base: 'https://x/tank', now: clock.now, set: () => null, clear: () => {}, ...o });
  return { dir, store, clock, steps, rooms: createRooms({ steps, now: clock.now }) };
}
const pos = (steps, id, name) => { const r = steps._room(id), k = r.G.tanks.find(t => t.name === name); return { x: k.x, y: k.y, a: k.a, shots: k.shots, alive: k.alive }; };
// 走 ms 毫秒的墙上时间，每 100 毫秒推一下（和服务器的定时器一样）
const run = (steps, clock, id, ms) => { for (let t = 0; t < ms; t += 100) { clock.go(100); steps._pump(id); } };

test('等两个本人到齐才开；开了就半速连续跑，从不等人', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, host: '玩家', mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }], seed: 11 });
  assert.match(o.watch, /^https:\/\/x\/tank\/\?room=[0-9A-F]{6}\.[\w-]{16}$/);
  assert.equal(o.sig, sign('k', o.id)); assert.ok(steps.okSig(o.id, o.sig)); assert.ok(!steps.okSig(o.id, 'x'.repeat(16)));
  assert.equal(steps.view(o.id).phase, 'waiting');
  assert.match(rooms.look(o.id, '岚', null, { by: '聊天里的岚' }), /还在等本人进车/);
  // 开打前就能交开局计划
  assert.match(rooms.act(o.id, '岚', { plan: { queue: ['去中间'], note: '先去中间' } }), /开打那一刻/);
  steps._pump(o.id); assert.equal(steps.view(o.id).phase, 'waiting', '一个人到了不开');
  rooms.look(o.id, '折线', null, { by: '朋友' }); steps._pump(o.id);
  let v = steps.view(o.id); assert.equal(v.phase, 'playing'); assert.equal(v.speed, 0.5);
  assert.deepEqual(v.seats.map(s => [s.label, s.by]), [['本人·岚', '聊天里的岚'], ['本人·折线', '朋友']]);
  assert.equal(v.seats[0].plan, '先去中间', '车头挂计划');
  const a0 = pos(steps, o.id, '岚'), b0 = pos(steps, o.id, '折线');
  // 谁都没再交东西：2 秒墙上时间 = 1 秒游戏时间，照样往前走
  run(steps, clock, o.id, 2000);
  v = steps.view(o.id); const t1 = steps._room(o.id).G.t;
  assert.ok(Math.abs(t1 - 1) < 0.05, '半速：两秒走一秒游戏 ' + t1);
  assert.ok(v.packets.length >= 3 && v.packets.every(p => p.dur >= 400 && p.dur <= 600), '每半秒一包');
  const p = v.packets.at(-1); assert.equal(p.frames[0], v.packets.at(-2).frames.at(-1), '包和包首尾相接');
  assert.ok(Math.abs(p.at - (p.at - p.dur) - p.dur) < 1 && p.at > clock.now(), '观众晚一点放，包先到');
  const a1 = pos(steps, o.id, '岚'), b1 = pos(steps, o.id, '折线');
  assert.ok(Math.hypot(a1.x - a0.x, a1.y - a0.y) > 30, '岚照开局计划走了');
  assert.ok(Math.hypot(b1.x - b0.x, b1.y - b0.y) < 1 && b1.shots === 0, '朋友没计划：原地守，不追不开炮');
});

test('计划：队列按顺序、追加到队尾、条件命中插队；看得到队里还剩什么', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }], seed: 5 });
  rooms.look(o.id, '岚'); rooms.look(o.id, '折线'); steps._pump(o.id);
  let r = rooms.act(o.id, '岚', { plan: { queue: [{ goto: '右上拐角' }, { fire_at: '折线', max: 2, chase: true }], if: [{ when: '折线在 300 像素内', do: '退到最近墙后' }, { when: '血≤1', do: '开盾' }] } });
  assert.match(r, /队里还剩 2 个：去右上拐角→打折线2发（追）/); assert.match(r, /没有血量/, '看不懂的条件说清楚没收');
  r = rooms.act(o.id, '岚', { plan: { queue: [{ hold: 2 }] } });
  assert.match(r, /队里还剩 3 个：去右上拐角→打折线2发（追）→守2秒/, '追加到队尾');
  run(steps, clock, o.id, 200);
  const look = rooms.look(o.id, '岚', null, { brief: true });
  assert.match(look, /你的计划：正在做：去右上拐角；队里还剩 2 个/); assert.match(look, /条件：折线在 300 内→退到墙后/); assert.doesNotMatch(look, /地图（/, 'brief 不带地图');
  // replace 清掉重来
  r = rooms.act(o.id, '岚', { plan: { queue: ['守3秒'], replace: true } }); assert.match(r, /没事做.*队里还剩 1 个：守3秒/);
  // 条件命中：把朋友搬到岚旁边
  const R = steps._room(o.id), me = R.G.tanks[0], wa = R.G.tanks[1]; rooms.act(o.id, '岚', { plan: { if: [{ when: { near: '折线', within: 300 }, do: { say: '太近了' } }], queue: ['守5秒'], replace: true } });
  run(steps, clock, o.id, 300); wa.x = me.x + 120; wa.y = me.y; run(steps, clock, o.id, 600);
  assert.ok(R.events.some(e => /条件「折线在 300 内」命中/.test(e.text)), '条件命中记进战况');
  assert.ok(R.G.events.some(e => e.type === 'say' && e.live && e.text === '太近了'), '命中后做了插队的动作');
  assert.throws(() => rooms.act(o.id, '岚', { plan: { queue: ['飞起来'] } }), /没有能用的动作/);
  assert.throws(() => rooms.act(o.id, '岚', { orders: { fire: 'hold' } }), /plan/);
});

test('打谁、什么时候开炮全听计划：fire_at 最多开 max 发', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }], seed: 3 });
  rooms.look(o.id, '岚'); rooms.look(o.id, '折线'); steps._pump(o.id);
  const R = steps._room(o.id), me = R.G.tanks[0], wa = R.G.tanks[1];
  // 摆到同一格两边、中间没墙
  const [c, w] = R.L.cellOf(me.x, me.y); let d = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dc, dr]) => R.L.canPass(c, w, dc, dr));
  const [x2, y2] = R.L.center(c + d[0], w + d[1]); wa.x = x2; wa.y = y2;
  run(steps, clock, o.id, 4000); assert.equal(me.shots, 0, '没计划不开炮');
  rooms.act(o.id, '岚', { plan: { queue: [{ fire_at: '折线', max: 2 }] } });
  run(steps, clock, o.id, 8000);
  assert.ok(me.shots >= 1 && me.shots <= 2, '最多两发：' + me.shots);
  assert.equal(wa.shots, 0, '朋友一直没计划，一炮没开');
});

test('局里现写小招：规则表、只认白名单、有时长上限', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }], seed: 9 });
  rooms.look(o.id, '岚'); rooms.look(o.id, '折线'); steps._pump(o.id);
  const r = rooms.act(o.id, '岚', { plan: { queue: [{ run: { name: '绕柱子打川', secs: 99, rules: [{ if: '看得见折线', do: { aim: '折线', fire: true, eval: 'process.exit()' } }, { if: 'else', do: { orbit: { around: '折线', r: 200 } } }] } }] } });
  assert.match(r, /小招「绕柱子打川」/); assert.match(r, /「eval」不在白名单/);
  const R = steps._room(o.id), P = R.seats[0].pilot; run(steps, clock, o.id, 1000);
  assert.equal(P.cur.k, 'run'); assert.equal(P.cur.secs, 20, '最多 20 秒');
  const me = R.G.tanks[0], a = [me.x, me.y]; run(steps, clock, o.id, 3000); assert.ok(Math.hypot(me.x - a[0], me.y - a[1]) > 20, '小招在开车');
  run(steps, clock, o.id, 40000); assert.ok(!P.cur || P.cur.k !== 'run', '到点交还');
});

test('本人 30 秒没新计划：变灰、清掉计划、只守不追；交一个就恢复', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }], seed: 7 });
  rooms.look(o.id, '岚'); rooms.look(o.id, '折线'); steps._pump(o.id);
  rooms.act(o.id, '折线', { plan: { queue: [{ hold: 30 }] } });
  rooms.act(o.id, '岚', { plan: { queue: [{ fire_at: '折线', chase: true, ttl: 60 }] } });
  run(steps, clock, o.id, 20000);
  rooms.act(o.id, '折线', { plan: { queue: [{ hold: 30 }] } });
  run(steps, clock, o.id, 11000);
  const v = steps.view(o.id), R = steps._room(o.id);
  if (v.phase === 'playing') {
    const s = v.seats.find(x => x.name === '岚'); assert.equal(s.state, 'idle'); assert.equal(s.label, '本人没新计划，车只守不追'); assert.equal(s.plan, '原地守，只躲不追');
    assert.ok(R.events.some(e => /岚 本人 30 秒没交新计划/.test(e.text)));
    const me = R.G.tanks[0], a = [me.x, me.y, me.shots]; run(steps, clock, o.id, 3000);
    if (!R.G.bullets.length) assert.ok(Math.hypot(me.x - a[0], me.y - a[1]) < 2 && me.shots === a[2], '只守不追');
    rooms.act(o.id, '岚', { say: '回来了', plan: { queue: ['守1秒'] } }); assert.equal(steps.view(o.id).seats[0].label, '本人·岚');
  }
});

test('超时没来的车默认不开；只剩一辆就不开局；选「车自己开」挂灰标', () => {
  const { steps, rooms, clock } = setup();
  const o = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }, { bot: '莽夫' }] });
  rooms.look(o.id, '岚'); clock.go(91e3); steps._pump(o.id);
  let v = steps.view(o.id); assert.equal(v.phase, 'playing'); assert.deepEqual(v.names, ['岚', '莽夫'], '朋友没来，这辆不开');
  assert.equal(v.seats.find(s => s.name === '折线').label, '本人没来，这辆不开');
  const o2 = rooms.open({ step: true, mode: 'duel', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }] });
  rooms.look(o2.id, '岚'); clock.go(91e3); steps._pump(o2.id);
  v = steps.view(o2.id); assert.equal(v.phase, 'cancelled'); assert.match(v.msg, /本人没来/);
  const o3 = rooms.open({ step: true, mode: 'duel', noShow: 'auto', cars: [{ bot: '岚', seat: true }, { bot: '折线', seat: true }] });
  rooms.look(o3.id, '岚'); clock.go(91e3); steps._pump(o3.id);
  assert.equal(steps.view(o3.id).seats.find(s => s.name === '折线').label, '本人没来，车自己在开');
});

test('一局打完存成比赛能看回放', () => {
  const { steps, rooms, clock, store } = setup();
  const o = rooms.open({ step: true, mode: 'duel', start: 'now', cars: [{ bot: '岚', seat: true }, { bot: '莽夫' }] });
  for (let i = 0; i < 2500 && steps.view(o.id).phase === 'playing'; i++) { clock.go(100); steps._pump(o.id); }
  const v = steps.view(o.id); assert.equal(v.phase, 'over'); assert.ok(v.matchId);
  const R = store.getRound(v.matchId, 1); assert.ok(R.frames.length > 40 && R.names.length === 2);
});
