'use strict';
// 直播：算好按时放，不给还没放到的东西；中途进来从当前接着；观战码只认这一场
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createStore } = require('../src/store'), { createArena } = require('../src/arena'), { createLive } = require('../src/live');
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-live-'));
  let T = 1e12; const clock = { now: () => T, go: ms => { T += ms; } }; const arena = createArena(createStore(dir, { now: clock.now }));
  for (const [f, n] of [['lan', '岚'], ['rusher', '莽夫']]) arena.store.saveBot({ name: n, code: fs.readFileSync(path.join(__dirname, '..', 'bots', f + '.js'), 'utf8') });   // 直接存，不走试跑（机器忙时试跑会超 30 毫秒，和直播无关）
  return { dir, arena, clock, live: createLive(arena, { dataDir: dir, now: clock.now, lead: 3000, gap: 2000, base: 'https://x/tank' }) };
}
test('直播按时间放、不剧透、中途进场能接上', () => {
  const { dir, arena, clock, live } = setup();
  const r = live.start({ bots: ['岚', '莽夫'], rounds: 2, seed: 7 });
  assert.match(r.watch, /^https:\/\/x\/tank\/\?w=[\w-]{20,}$/);
  assert.equal(arena.store.listMatches().length, 0, '放完前不进擂台列表');
  let s = live.state(r.code); assert.equal(s.phase, 'waiting'); assert.equal(s.frames, undefined); assert.deepEqual(s.score, [0, 0]);
  clock.go(3000 + 2000);
  s = live.state(r.code); assert.equal(s.phase, 'playing'); assert.equal(s.round, 1); assert.ok(s.maze, '新来的拿到迷宫');
  assert.ok(Math.abs(s.cur - 60) <= 1, '两秒放到第 60 帧'); assert.ok(s.frames.length <= 47, '只从现在往前给 1.5 秒');
  assert.ok(s.events.every(e => e.t <= 2) && s.feed.every(e => e.t <= 2), '没放到的事件不给');
  assert.ok(!s.log.some(x => x.win), '这轮没放完不说谁赢');
  const s2 = live.state(r.code, { round: 1, from: s.cur + 1, ei: s.ei, fi: s.fi }); assert.equal(s2.maze, undefined); assert.equal(s2.frames.length, 0);
  clock.go(1000); const s3 = live.state(r.code, { round: 1, from: s.cur + 1, ei: s.ei, fi: s.fi }); assert.ok(s3.frames.length >= 29 && s3.frames.length <= 31, '一秒 30 帧');
  // 第一轮放完
  clock.go(s.dur); s = live.state(r.code); assert.equal(s.done.length, 1); assert.ok(s.log.some(x => x.win)); assert.ok(['break', 'playing'].includes(s.phase));
  clock.go(400000); s = live.state(r.code); assert.equal(s.phase, 'over'); assert.equal(s.score.reduce((a, b) => a + b, 0) + s.draws, 2);
  assert.equal(arena.store.listMatches().length, 1, '放完进擂台列表');
  const full = arena.store.getRound(s.matchId, 1); assert.ok(full.feed && full.feed.snaps.length > 2, '记了旁观事件流');
  assert.throws(() => live.state('nope-nope-nope-nope-nope'), /没有了/); assert.throws(() => live.state('../x'), /不对/);
  clock.go(31 * 60e3); assert.throws(() => live.state(r.code), /没有了/, '放完 30 分钟作废');
  fs.rmSync(dir, { recursive: true, force: true });
});
test('重启后接着放', () => {
  const { dir, arena, clock, live } = setup();
  const r = live.start({ bots: ['岚', '莽夫'], rounds: 1, seed: 3 });
  const again = createLive(arena, { dataDir: dir, now: clock.now });
  clock.go(4000); assert.equal(again.state(r.code).phase, 'playing');
  fs.rmSync(dir, { recursive: true, force: true });
});
