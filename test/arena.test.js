'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createStore } = require('../src/store'), { createArena } = require('../src/arena'), { createMcp } = require('../src/mcp'), { createServer } = require('../src/server');
const bot = n => fs.readFileSync(path.join(__dirname, '..', 'bots', n + '.js'), 'utf8'); const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tank-'));

test('交机器人：坏代码被拒，好代码存成新版本，一样的不重复存', () => {
  const a = createArena(createStore(tmp()));
  assert.throws(() => a.submit({ name: 'x', code: 'function nope(){}' }), /tick/); assert.throws(() => a.submit({ name: '坏 名字', code: bot('rusher') }), /名字/);
  assert.throws(() => a.submit({ name: 'x', code: 'function tick(){ return undefinedThing.x }' }), /试跑/);
  assert.equal(a.submit({ name: '莽夫', code: bot('rusher') }).version, 1); assert.ok(a.submit({ name: '莽夫', code: bot('rusher') }).same);
  assert.equal(a.submit({ name: '莽夫', code: bot('rusher') + '\n// v2' }).version, 2); assert.equal(a.store.getCode('莽夫', 1).version, 1);
});
test('开打：比分对得上，回放存下了，战报看得懂，Elo 动了', () => {
  const a = createArena(createStore(tmp())); a.submit({ name: '岚', code: bot('lan') }); a.submit({ name: '靶子', code: bot('target') });
  const r = a.match({ bots: ['岚', '靶子'], rounds: 4, seed: 99 }), m = a.store.getMatch(r.id);
  assert.equal(m.score[0] + m.score[1] + m.draws, 4); assert.ok(m.score[0] >= 2, '岚应该赢多数：' + r.summary);
  const rd = a.store.getRound(r.id, 2); assert.ok(rd.frames.length > 5 && rd.frames[0][0].length === 8); assert.deepEqual(rd.names, ['岚', '靶子']);
  const rep = a.report(r.id); assert.match(rep, /第 1 轮/); assert.match(rep, /出局|超时|平局/);
  const bots = a.store.listBots(); assert.ok(bots[0].name === '岚' && bots[0].elo > 1000);
  assert.throws(() => a.match({ bots: ['岚'] })); assert.throws(() => a.match({ bots: ['岚', '没有'] }), /没有这个机器人/);
  assert.equal(a.match({ bots: ['岚', '靶子'], rounds: 2, seed: 5 }).summary, a.match({ bots: ['岚', '靶子'], rounds: 2, seed: 5 }).summary, '同种子同结果');
});
test('MCP：握手、列工具、整套流程走一遍', () => {
  const mcp = createMcp(createArena(createStore(tmp()))); let id = 0; const rpc = (method, params) => mcp.handle({ jsonrpc: '2.0', id: ++id, method, params }).result; const tool = (name, args) => rpc('tools/call', { name, arguments: args });
  assert.equal(rpc('initialize', { protocolVersion: '2025-06-18' }).serverInfo.name, 'tankyard'); assert.equal(mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal(rpc('tools/list').tools.length, 12); assert.match(tool('tank_rules', {}).content[0].text, /function tick/);
  assert.ok(tool('tank_submit_bot', { name: 'a', code: 'nope' }).isError);
  assert.match(tool('tank_submit_bot', { name: '莽夫', code: bot('rusher'), author: 't' }).content[0].text, /存好了/); tool('tank_submit_bot', { name: '靶子', code: bot('target') });
  const txt = tool('tank_match', { bots: ['莽夫', '靶子'], rounds: 2 }).content[0].text, mid = txt.match(/比赛编号：(\S+)/)[1];
  assert.match(tool('tank_report', { match_id: mid }).content[0].text, /第 2 轮/); assert.match(tool('tank_bots', {}).content[0].text, /莽夫/); assert.match(tool('tank_get_bot', { name: '莽夫' }).content[0].text, /function tick/);
  assert.ok(tool('nope', {}).isError); assert.equal(mcp.handle({ jsonrpc: '2.0', id: 9, method: 'x/y' }).error.code, -32601);
});
test('HTTP：读公开，写要口令，/mcp 能用', async () => {
  const srv = createServer({ dataDir: tmp(), token: 'test-placeholder-token' }); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (p, body, tok) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(body) });
  assert.equal((await post('/api/bots', { name: '莽夫', code: bot('rusher') })).status, 401);
  assert.equal((await post('/api/bots', { name: '莽夫', code: bot('rusher') }, 'test-placeholder-token')).status, 201); await post('/api/bots', { name: '靶子', code: bot('target') }, 'test-placeholder-token');
  assert.equal((await (await fetch(base + '/api/bots')).json()).bots.length, 2);
  const m = await (await post('/api/matches', { bots: ['莽夫', '靶子'], rounds: 1 }, 'test-placeholder-token')).json(); assert.ok((await (await fetch(`${base}/api/matches/${m.id}/rounds/1`)).json()).frames.length);
  const r = await (await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tank_bots', arguments: {} } }, 'test-placeholder-token')).json(); assert.match(r.result.content[0].text, /莽夫/);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401); assert.match(await (await fetch(base + '/core.js')).text(), /TankCore/);
  srv.close();
});

test('本人上场的座位：递战况、看一眼、说话下指令、被取走', () => {
  const { createRooms } = require('../src/rooms'); let clock = 1e6; const R = createRooms({ now: () => clock });
  const { id } = R.open({ host: '玩家', mode: 'brawl', seats: ['岚', '莽夫'] });
  let r = R.push(id, { t: 12, left: 100, tanks: [{ name: '玩家', human: true, alive: true, kills: 1 }, { name: '岚', alive: true }], events: [{ t: 11, type: 'kill', killer: '玩家', victim: '莽夫', bounces: 2 }, { t: 12, type: 'say', who: '玩家', human: true, text: '岚你别打我' }, { t: 12, type: 'fire', who: '岚' }] });
  const B = { want: false, state: 'bot', label: '机器人' };
  assert.deepEqual(r, { acts: [], live: [], phase: 'playing', seats: [{ name: '岚', live: false, by: '', ever: false, ...B }, { name: '莽夫', live: false, by: '', ever: false, ...B }] });
  const text = R.look(id, '岚', undefined, { by: '聊天里的岚' }); assert.match(text, /玩家（真人）说：「岚你别打我」/); assert.match(text, /弹了 2 下/); assert.match(text, /since=2/);
  assert.match(R.act(id, '岚', { say: '不打你，我去收拾莽夫', orders: { truce: ['玩家'], target: '莽夫' } }), /递过去了/);
  r = R.push(id, { t: 14 }); assert.equal(r.acts.length, 1); assert.equal(r.acts[0].seat, '岚'); assert.deepEqual(r.acts[0].orders.truce, ['玩家']); assert.deepEqual(r.live, ['岚']); assert.deepEqual(r.seats, [{ name: '岚', live: true, by: '聊天里的岚', ever: true, want: false, state: 'self', label: '本人在' }, { name: '莽夫', live: false, by: '', ever: false, ...B }]);
  assert.equal(R.push(id, { t: 15 }).acts.length, 0);
  assert.throws(() => R.look(id, '没这辆'), /没有「没这辆」/); assert.throws(() => R.act(id, '岚', {}), /要么说句话/);
  assert.equal(R.list()[0].seats.find(s => s.name === '岚').taken, true);
  clock += 61e3; assert.equal(R.list().length, 0); assert.throws(() => R.look(id, '岚'), /没有这个房间/);
});

test('玩家自己上场也先等本人：等人阶段、谁坐进来、没来的不上场/车自己开、工具房间列表写全', () => {
  const { createRooms } = require('../src/rooms'), { createMcp } = require('../src/mcp'); let clock = 2e6; const R = createRooms({ now: () => clock }), M = createMcp({ store: {} }, R);
  const o = R.open({ host: '玩家', mode: 'duel', seats: ['岚', '川', '莽夫'], want: ['岚', '川', '不存在'], wait: true, noShow: 'drop' });
  assert.equal(o.wait, true); assert.equal(o.phase, 'waiting'); assert.deepEqual(o.seats, ['岚', '川']);
  let r = R.push(o.id, { phase: 'waiting', waitLeft: 80, t: 0, tanks: [], events: [] }); assert.equal(r.phase, 'waiting');
  assert.deepEqual(r.seats.map(x => x.state), ['wait', 'wait', 'bot']);
  let text = R.look(o.id, '岚', null, { by: '聊天里的岚' }); assert.match(text, /还没开打，在等本人进车（最多再等 80 秒）/); assert.match(text, /已进车：岚（聊天里的岚）/); assert.match(text, /还在等：川/);
  assert.match(R.act(o.id, '岚', { say: '等川来' }), /递过去了/);
  r = R.push(o.id, { phase: 'waiting', waitLeft: 70 }); assert.equal(r.acts[0].say, '等川来'); assert.deepEqual(r.seats.map(x => x.label), ['本人在', '等本人进车…', '机器人']);
  const listed = M.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'tank_live_rooms', arguments: {} } }).result.content[0].text;
  assert.match(listed, /玩家自己也在场上/); assert.match(listed, /在等本人进车，最多再等 70 秒/); assert.match(listed, /岚·本人在（聊天里的岚）、川·等本人进车…、莽夫/);
  const rooms = R.list(); assert.equal(rooms[0].phase, 'waiting'); assert.equal(rooms[0].seats[0].by, '聊天里的岚'); assert.equal(rooms[0].seats[1].want, true);
  // 90 秒到了川没来：玩家选了「不开」，川不上场
  r = R.push(o.id, { phase: 'playing', absent: { 川: 'out' }, t: 1, left: 100, tanks: [{ name: '玩家', human: true, alive: true }, { name: '岚', alive: true }, { name: '莽夫', alive: true }] });
  assert.equal(r.phase, 'playing'); assert.deepEqual(r.seats.map(x => x.state), ['self', 'out', 'bot']);
  text = R.look(o.id, '岚', null, {}); assert.match(text, /第 1 秒/); assert.match(text, /本人座位：岚·本人在（聊天里的岚）、川·本人没来，这辆没上场/);
  assert.match(R.look(o.id, '川', null, { by: '朋友' }), /这辆没上场/);
  // 另一间：车自己开，没来的挂灰标
  const o2 = R.open({ host: '玩家', mode: 'brawl', seats: ['岚', '川'], want: ['岚', '川'], wait: true, noShow: 'auto' });
  r = R.push(o2.id, { phase: 'playing', absent: { 川: 'auto', 岚: 'auto' }, t: 1 }); assert.deepEqual(r.seats.map(x => x.label), ['本人没来，车自己在开', '本人没来，车自己在开']);
  R.look(o2.id, '川', null, { by: '朋友' }); clock += 50e3; r = R.push(o2.id, { t: 50 }); assert.equal(r.seats[1].state, 'left'); assert.equal(r.seats[1].label, '本人走开了，车自己在开');
  // 不带 want 的老房间照旧直接开打
  assert.equal(R.open({ host: '玩家', seats: ['岚'] }).phase, 'playing');
});

test('车名有主人：别家交同名被拒，老车只有自己家和旧口令能改，自己家能划归属', () => {
  const s = createStore(tmp()), a = createArena(s);
  assert.equal(a.submit({ name: '川', code: bot('rusher'), owner: '朋友家' }).version, 1);
  assert.throws(() => a.submit({ name: '川', code: bot('rusher') + '\n//x', owner: '路人家' }), e => e.status === 403 && /别家/.test(e.message));
  assert.throws(() => a.submit({ name: '川', code: bot('rusher') + '\n//x' }), e => e.status === 403);   // 自己家也不能顶掉别家的车
  assert.equal(a.submit({ name: '川', code: bot('rusher') + '\n//2', owner: '朋友家' }).version, 2);
  // 改口令之前的老车：没有 owner
  a.submit({ name: '折线', code: bot('rusher') }); s.setOwner('折线', null);
  assert.throws(() => a.submit({ name: '折线', code: bot('rusher') + '\n//x', owner: '路人家' }), /还没划给哪一家/);
  assert.equal(a.submit({ name: '折线', code: bot('rusher') + '\n//2', owner: '旧口令' }).version, 2);
  assert.equal(s.meta('折线').owner, undefined, '旧口令改了也不认领');
  s.setOwner('折线', '朋友家'); assert.equal(a.submit({ name: '折线', code: bot('rusher') + '\n//3', owner: '朋友家' }).version, 3);
  assert.throws(() => a.submit({ name: '折线', code: bot('rusher') + '\n//4', owner: '旧口令' }), /别家/);
  assert.equal(s.listBots().find(b => b.name === '川').owner, '朋友家');
});
test('MCP 按家限速、只能坐自己家的车；自己家不限', () => {
  let clock = 1e6; const s = createStore(tmp()), a = createArena(s), mcp = createMcp(a, { look: () => '看到了', act: () => '好' }, null, { now: () => clock }); let id = 0;
  const tool = (name, args, owner) => mcp.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }, { owner }).result;
  a.submit({ name: '莽夫', code: bot('rusher') }); a.submit({ name: '外家车', code: bot('target'), owner: '外家' });
  for (let i = 0; i < 10; i++) assert.ok(!tool('tank_submit_bot', { name: '外家车', code: bot('target') + '\n//' + i }, '外家').isError, '第 ' + i + ' 次');
  const r = tool('tank_submit_bot', { name: '外家车', code: bot('target') + '\n//over' }, '外家'); assert.ok(r.isError); assert.match(r.content[0].text, /太快了/);
  clock += 61e3; assert.ok(!tool('tank_submit_bot', { name: '外家车', code: bot('target') + '\n//later' }, '外家').isError, '一分钟后又能交');
  assert.match(tool('tank_match', { bots: ['莽夫', '外家车'], rounds: 20 }, '外家').content[0].text, /比赛编号/);   // 2×20=40
  tool('tank_match', { bots: ['莽夫', '外家车'], rounds: 20 }, '外家'); tool('tank_match', { bots: ['莽夫', '外家车'], rounds: 20 }, '外家');
  assert.match(tool('tank_match', { bots: ['莽夫', '外家车'], rounds: 1 }, '外家').content[0].text, /太快了/);
  assert.ok(!tool('tank_match', { bots: ['莽夫', '外家车'], rounds: 1 }).isError, '自己家不限');
  assert.match(tool('tank_live_act', { room: 'R', seat: '莽夫', say: 'hi' }, '外家').content[0].text, /不是你家的车/);
  assert.equal(tool('tank_live_act', { room: 'R', seat: '外家车', say: 'hi' }, '外家').content[0].text, '好');
  assert.equal(tool('tank_live_look', { room: 'R', seat: '玩家' }, '外家').content[0].text, '看到了', '不是存档里的车不管');
});
test('HTTP：X-Tank-Owner 只在口令对时算数，/api/owners 只有自己家能用', async () => {
  const srv = createServer({ dataDir: tmp(), token: 'test-placeholder-token', shareSecret: 'share-secret-x' }); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (p, body, owner) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-placeholder-token', ...(owner ? { 'X-Tank-Owner': encodeURIComponent(owner) } : {}) }, body: JSON.stringify(body) });
  assert.equal((await post('/api/bots', { name: '外家车', code: bot('rusher') }, '外家')).status, 201);
  assert.equal((await post('/api/bots', { name: '外家车', code: bot('rusher') + '\n//2' })).status, 403);
  assert.equal((await post('/api/owners', { name: '外家车', owner: '主站' }, '外家')).status, 403);
  assert.equal((await post('/api/owners', { name: '外家车', owner: '新家' })).status, 200);
  assert.equal((await (await fetch(base + '/api/bots')).json()).bots[0].owner, '新家');
  const m = await (await post('/api/matches', { bots: ['外家车', '外家车@1'], rounds: 1 })).json(); assert.ok(m.error);   // 自己打自己照旧拒
  srv.close();
});
