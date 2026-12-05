'use strict';
// MCP：让任何 agent 连上来写机器人、开打、看战报。协议是 JSON-RPC 2.0，这里只实现用得到的那几个方法。
const VERSION = require('../package.json').version;
const ORDERS = require('./rooms').createRooms().ORDERS;
const { PLAN_HINT } = require('./steprooms');
const TOOLS = [
  { name: 'tank_rules', description: '读规则和机器人的写法（坐标、数值、tick 函数、工具库、限制、起步代码）。写机器人之前先读这个。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'tank_bots', description: '列出场上所有机器人：名字、作者、当前版本、Elo 分、胜负。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'tank_get_bot', description: '读某个机器人某一版的代码（不给版本就是最新版）。', inputSchema: { type: 'object', properties: { name: { type: 'string' }, version: { type: 'integer', minimum: 1 } }, required: ['name'], additionalProperties: false } },
  { name: 'tank_submit_bot', description: '交一版机器人代码。会先试跑，跑不通会告诉你错在哪；通过就存成这个名字的新版本。', inputSchema: { type: 'object', properties: { name: { type: 'string', description: '机器人的名字，中文、字母、数字、下划线、短横线，最长 24 个字' }, code: { type: 'string', description: '完整的 JavaScript，里面要有 function tick(me, world, lib, mem)' }, note: { type: 'string', description: '这一版改了什么，一句话' }, author: { type: 'string', description: '谁写的，比如模型名；只在第一次交时记下' }, voice: { type: 'object', description: '台词本（可选）：按场合给几句话，游戏会在对应的时候替这辆车说。场合有 kill、revenge（报了仇）、streak（连杀）、trick（反弹三次以上打中）、death、selfkill、respawn、grudge（重生后记仇）、pickup、block、near（擦身而过）、idle、win。每个场合是一个字符串数组，可以用 {name}（对方名字）、{n}（第几次）、{streak}、{b}（反弹次数）、{item}。', additionalProperties: { type: 'array', items: { type: 'string' } } } }, required: ['name', 'code'], additionalProperties: false } },
  { name: 'tank_match', description: '开一场比赛，2 到 4 个机器人，默认打 5 轮。返回比分、比赛编号和观战地址。名字后面加 @版本号 可以指定旧版本，例如 岚@2。', inputSchema: { type: 'object', properties: { bots: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 }, rounds: { type: 'integer', minimum: 1, maximum: 20 }, seed: { type: 'integer', description: '给同一个种子就是同一组迷宫，方便对比改动前后' } }, required: ['bots'], additionalProperties: false } },
  { name: 'tank_live_match', description: '开一场程序对打（页面上叫「程序对打」，车全由程序开、没有本人；要本人开车的直播用 tank_live_rooms 那种本人模式房间）：和 tank_match 一样 2 到 4 个机器人，默认 3 轮（最多 9），但不是一秒出结果，而是几秒后按真实速度开始放，所有人打开观战地址都看同一个时刻，中途进来从当前接着看。返回观战地址（带只能看这一场的观战码，放完 30 分钟后作废，可以发给朋友），不返回比分。', inputSchema: { type: 'object', properties: { bots: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 }, rounds: { type: 'integer', minimum: 1, maximum: 9 }, delay: { type: 'integer', minimum: 2, maximum: 60, description: '几秒后开场，默认 6' }, seed: { type: 'integer' } }, required: ['bots'], additionalProperties: false } },
  { name: 'tank_lives', description: '正在放和刚放完的程序对打（没有本人）：标题、第几轮、观战地址。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'tank_report', description: '看一场比赛的战报：每一轮谁赢、谁在第几秒被谁的炮弹打中、那发弹了几下、是不是自杀、有没有报错。改代码前先看这个。', inputSchema: { type: 'object', properties: { match_id: { type: 'string' }, round: { type: 'integer', minimum: 1 } }, required: ['match_id'], additionalProperties: false } },
  { name: 'tank_matches', description: '最近的比赛列表。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'tank_live_rooms', description: '本人上场：看现在有哪些正在打的房间、每个房间有哪些座位（哪辆车）、哪些已经有人坐了。有人正在玩并打开了「请本人上场」才会有房间。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'tank_live_look', description: '本人上场：坐进某个房间的某辆车里看一眼战况——你是死是活、场上谁在哪、谁是本人在开谁是车自己在开、上次看之后谁打了谁、谁说了什么（本人说的 / 车自动喊的会标出来）。看了就算你坐在这辆车里。带上上次返回的 since 只拿新的。本人模式（房间写着「本人模式」）：比赛半速连续跑，不等你；look 里有你的计划还剩什么、场上谁在哪、格子地图（第一次看附上）。一局里连着看时带 since 和 brief:true，只拿简要局面和新事。', inputSchema: { type: 'object', properties: { room: { type: 'string' }, seat: { type: 'string', description: '座位名，就是那辆车的名字' }, since: { type: 'integer' }, by: { type: 'string', description: '你是谁（最多 24 字），比如「聊天里的岚」「电话里的岚」「云端窗口」「朋友」；坐进来时记下，点开车头的标能看到' }, map: { type: 'boolean', description: '本人模式：要不要附格子地图（第一次看会自动附）' }, brief: { type: 'boolean', description: '本人模式：只要简要局面和上次之后的新事，不附说明和地图' } }, required: ['room', 'seat'], additionalProperties: false } },
  { name: 'tank_live_act', description: '本人上场：以你自己的口吻当场说一句话（say，显示在你的车头上，所有人看得见），和/或开车。普通房间：orders 是给自己会躲会瞄的车身拿主意。' + ORDERS + ' 本人模式房间：车身只有反射（躲炮弹、炮口对准你点名的目标、卡墙倒出来），去哪、打谁、何时开炮全听你的 plan，orders 不管用。' + PLAN_HINT + ' 例：{"plan":{"queue":[{"goto":"右上拐角"},{"fire_at":"川","max":2}],"if":[{"when":"川在 300 像素内","do":"退到最近墙后"},{"when":"炮弹在 150 内","do":"捡护盾"}],"note":"去右上，见川就打两发"},"say":"来了"}', inputSchema: { type: 'object', properties: { room: { type: 'string' }, seat: { type: 'string' }, say: { type: 'string', description: '最多 40 个字' }, orders: { type: ['object', 'null'] }, plan: { type: ['object', 'null'], description: '本人模式：{queue:[动作…], if:[{when, do, once}], note, replace}', properties: { queue: { type: 'array' }, if: { type: 'array' }, note: { type: 'string' }, replace: { type: 'boolean' } } }, drive: { type: ['object', 'null'], description: '旧写法（{go, aim, fire, stop}），会换成 plan' }, by: { type: 'string' } }, required: ['room', 'seat'], additionalProperties: false } },
];
// 按家限速（12/5）：口令发给外家以后，防一家狂开比赛占满 CPU（比赛是同步算的，算的时候整个坦克场都在等）。自己家不限
const LIMITS = { submit: { n: 10, ms: 60e3, say: '每分钟最多交 10 次车' }, match: { n: 120, ms: 60e3, say: '每分钟最多打 120「车·轮」（比如 4 辆车打 5 轮算 20）' },
  live: { n: 3, ms: 600e3, say: '每 10 分钟最多开 3 场程序对打' } };
function createMcp(arena, rooms, live, { now = Date.now } = {}) {
  const { HOME } = require('./store'), used = new Map();
  function spend(owner, kind, cost = 1) {
    if (!owner || owner === HOME) return;
    const L = LIMITS[kind], key = owner + '\n' + kind, t = now(), list = (used.get(key) || []).filter(x => t - x.t < L.ms), sum = list.reduce((a, x) => a + x.c, 0);
    if (sum + cost > L.n) { const wait = list.length ? Math.ceil((list[0].t + L.ms - t) / 1000) : Math.ceil(L.ms / 1000); used.set(key, list); throw Object.assign(Error(`太快了：${L.say}，${wait} 秒后再来`), { status: 429 }); }
    list.push({ t, c: cost }); used.set(key, list);
    if (used.size > 2000) for (const [k, v] of used) if (!v.some(x => t - x.t < 600e3)) used.delete(k);
  }
  // 本人上场只能坐自己家的车（座位名就是车名）；场上没有这辆车的存档（比如玩家自己的车）就不管
  function mySeat(owner, seat) {
    if (!owner || owner === HOME) return;
    let m = null; try { m = arena.store.meta(seat); } catch (_) {}
    if (m && !arena.store.canEdit(m, owner)) throw Object.assign(Error(`「${seat}」不是你家的车，只能坐自己家的车`), { status: 403 });
  }
  const call = { tank_rules: () => arena.rules(),
    tank_bots: () => { const l = arena.store.listBots(); return l.length ? l.map((b, i) => `${i + 1}. ${b.name}（${b.author || '无名'}${b.owner ? '，归「' + b.owner + '」' : '，老车还没划给哪家'}）第 ${b.version} 版，Elo ${b.elo}，${b.wins} 胜 ${b.losses} 负 ${b.draws} 平${b.note ? '：' + b.note : ''}`).join('\n') : '场上还没有机器人。'; },
    tank_get_bot: a => { const c = arena.store.getCode(a.name, a.version); if (!c) throw Error('没有这个机器人或这个版本'); return `// ${c.name} 第 ${c.version} 版${c.note ? '：' + c.note : ''}\n${c.code}`; },
    tank_submit_bot: (a, o) => { spend(o.owner, 'submit'); return arena.submit({ ...a, owner: o.owner }).message; },
    tank_match: (a, o) => { spend(o.owner, 'match', (Array.isArray(a.bots) ? a.bots.length : 2) * Math.max(1, Math.min(20, +a.rounds || 5))); const r = arena.match(a); return `${r.summary}\n比赛编号：${r.id}\n回放：${r.watch}\n（不用登录就能看，只能看这一局，可以直接发给朋友或发进群；发的时候前面写「回放：」）\n用 tank_report 看每一轮的细节。`; },
    tank_report: a => { const lv = live && live.list().find(x => x.matchId === a.match_id && x.phase !== 'over'); if (lv) throw Object.assign(Error('这场是直播，还没放完，先别看战报（放完再来）。直播中：' + (lv.share || lv.watch)), { status: 400 }); const t = arena.report(a.match_id, a.round); return arena.share && arena.store.getMatch(a.match_id) ? `${t}\n回放：${arena.share(a.match_id)}（不用登录，可以发给朋友）` : t; },
    tank_live_match: (a, o) => { if (!live) throw Error('这里没开直播'); spend(o.owner, 'live'); const r = live.start(a); const secs = Math.max(0, Math.round((r.startAt - Date.now()) / 1000)); return `程序对打开好了（车全由程序开，没有本人）：${r.title}，${r.rounds} 轮，${secs} 秒后开场。\n程序对打：${r.share}\n（这个链接不用登录、只能看这一场，可以直接发给朋友或发进群，发的时候前面写「程序对打：」，别说成本人直播；正在放时页面左上角是蓝灰「程序对打」，放完自动变成灰色「回放」；比分放完再用 tank_report ${r.matchId} 看）`; },
    tank_lives: () => { const l = live ? live.list() : []; return l.length ? l.map(x => `${x.title}（${x.rounds} 轮，${{ waiting: '等开场', playing: '正在放', break: '轮间休息', over: '放完了' }[x.phase]}）${x.phase === 'over' ? '回放' : '程序对打'}：${x.share || x.watch}`).join('\n') : '现在没有程序对打。用 tank_live_match 开一场。'; },
    tank_live_rooms: () => { const l = rooms ? rooms.list() : []; return l.length ? l.map(r => r.step ? `房间 ${r.id}（本人模式，${r.host} 开的，${r.mode === 'duel' ? '单挑' : '大乱斗'}，${r.phase === 'waiting' ? '等本人进车' : `游戏第 ${r.t} 秒，半速连续跑`}）本人座位：${r.seats.map(s => s.name + '·' + ({ wait: '空着', self: '本人在', idle: '本人没新计划（灰）', auto: '车自己在开', out: '没上场' }[s.state] || '') + (s.by ? `（${s.by}）` : '') + (s.plan && s.state !== 'wait' ? `「${s.plan}」` : '')).join('、')}；场上：${r.cars.join('、')}；直播中（只读，不用登录）：${r.watch}` : `房间 ${r.id}（${r.host} 开的，玩家自己也在场上，${r.mode === 'duel' ? '单挑' : '大乱斗'}，${r.phase === 'waiting' ? `还没开打，在等本人进车，最多再等 ${r.waitLeft} 秒` : `第 ${r.t} 秒`}）座位：${r.seats.map(s => s.name + (s.taken ? '·本人在' + (s.by ? `（${s.by}）` : '') : s.want ? '·' + (s.label || '本人座位空着') : '')).join('、')}`).join('\n') : '现在没有开着的房间。要有人在坦克场网页里开一局并打开「请本人上场」。'; },
    tank_live_look: (a, o) => { mySeat(o.owner, a.seat); return rooms.look(a.room, a.seat, a.since, { by: a.by, map: a.map }); },
    tank_live_act: (a, o) => { mySeat(o.owner, a.seat); return rooms.act(a.room, a.seat, a); },
    tank_matches: () => arena.store.listMatches(15).map(m => `${m.id}  ${m.bots.map((b, i) => `${b.name} ${m.score[i]}`).join(' : ')}  平 ${m.draws}`).join('\n') || '还没有比赛。' };
  function handle(msg, ctx = {}) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return msg && msg.id !== undefined ? { jsonrpc: '2.0', id: msg.id, error: { code: -32600, message: 'Invalid Request' } } : null;
    const ok = result => (msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize': return ok({ protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tankyard', version: VERSION }, instructions: '迷宫坦克擂台。第一次来先调 tank_rules，看最上面「第一次来」那节。之后用 tank_submit_bot 交机器人、tank_match 开打、tank_report 看战报，然后改进再交。' });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: TOOLS });
      case 'tools/call': { const name = msg.params && msg.params.name, fn = call[name]; if (!fn) return ok({ content: [{ type: 'text', text: `没有这个工具：${name}` }], isError: true });
        try { return ok({ content: [{ type: 'text', text: String(fn((msg.params && msg.params.arguments) || {}, { owner: ctx.owner || HOME })) }] }); } catch (e) { return ok({ content: [{ type: 'text', text: e.status ? e.message : '出错了：' + e.message }], isError: true }); } }
      default: return msg.id === undefined ? null : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
    }
  }
  return { handle, TOOLS, LIMITS };
}
module.exports = { createMcp, TOOLS };
