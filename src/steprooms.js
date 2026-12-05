'use strict';
// 本人模式（12/4 晚改版，取代「按步停等」）：开局勾了「请本人上场」，比赛在坦克场服务器上跑一条时间轴：
// - 不停等、连续跑：整局半速（speed 0.4～0.6，默认 0.5），游戏从不为等 AI 暂停。
// - 本人座位的车身只有反射（躲炮弹、炮口对准本人点名的目标、卡墙倒出来），没有自己的战术；
//   本人交「计划」（一串动作 + 几条条件，见 plan.js），车照着做，本人趁执行时想下一串、追加到队尾；没计划就原地守，只躲不追。
// - 本人 30 秒没交新计划：标变灰、清掉剩下的计划，车只守不追。
// - 等人：本人座位都坐进来才开（默认最多 90 秒）；超时没来的车按开局时选的：不开（默认）或车自己开、挂灰标。
// - 同频：一个房间一条时间轴，每 0.5 秒推一包画面（SSE），所有观看页和 AI 的 look 都从这里拿，页面显示游戏秒数。
// - 谁在：每个座位记下坐进来的是谁（by），说过的话标来源（本人说的 / 车自动喊的），车头挂当前计划一句话。
// 只放内存；打完存成一场普通比赛（matchId），擂台里能看回放。
const crypto = require('crypto');
const { shareToken } = require('./share');
const TankCore = require('./core');
const { loadBot } = require('./runner');
const { createPlanner, PLAN_HINT } = require('./plan');

const FRAME_EVERY = 2;            // 每 2 tick 记一帧，和回放一样 30 帧/秒
const E = (msg, status = 400) => Object.assign(Error(msg), { status });
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
const DRIVE_HINT = PLAN_HINT;   // 老名字留着给别的文件引用
const deg = a => Math.round(((a * 180 / Math.PI) % 360 + 360) % 360);

function sign(token, id) { return crypto.createHmac('sha256', String(token || 'tankyard')).update('room:' + id).digest('base64url').slice(0, 16); }

function createStepRooms({ store, token = '', base = '', now = Date.now, set = setTimeout, clear = clearTimeout,
  tickMs = 100, emitMs = 500, lagMs = 1200, joinMs = 90e3, idleMs = 30e3, keepMs = 30 * 60e3 } = {}) {
  const rooms = new Map();
  const C = TankCore(), CFG = C.CFG, PL = createPlanner(C);

  const sweep = () => { for (const [id, r] of rooms) if ((r.phase === 'over' || r.phase === 'cancelled') && now() - r.endedAt > keepMs) { closeAll(r); rooms.delete(id); } };
  const has = id => rooms.has(String(id || '').toUpperCase());
  const get = id => { const r = rooms.get(String(id || '').toUpperCase()); if (!r) throw E('没有这个房间，可能已经散了。用 tank_live_rooms 看现在开着哪些。', 404); return r; };
  const seatOf = (r, n) => { const s = r.seats.find(x => x.name === n); if (!s) throw E(`这个房间里「${n}」不是本人座位。本人座位有：${r.seats.map(x => x.name).join('、') || '（没有）'}`, 404); return s; };
  const watchUrl = r => `${base}/?room=${r.id}.${sign(token, r.id)}`;
  const okSig = (id, sig) => { const a = Buffer.from(sign(token, String(id || '').toUpperCase())), b = Buffer.from(String(sig || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); };

  // 座位现在的状态：wait 等本人进车 / self 本人在开 / idle 本人 30 秒没新计划、车只守不追 / auto 本人没来、车自己在开 / out 本人没来、这辆不开
  function seatState(r, s) {
    if (s.out) return 'out';
    if (r.phase === 'waiting') return s.joinedAt ? 'self' : 'wait';
    if (!s.joinedAt) return r.noShow === 'auto' || r.startNow ? 'auto' : 'out';
    if (now() - Math.max(s.lastPlan || 0, s.joinedAt) > idleMs) return 'idle';
    return 'self';
  }
  const LABEL = { wait: '等本人进车…', self: '本人', idle: '本人没新计划，车只守不追', auto: '本人没来，车自己在开', out: '本人没来，这辆不开' };
  function seatsOut(r) { return r.seats.map(s => { const st = seatState(r, s); return { name: s.name, idx: r.cars.findIndex(c => c.name === s.name), state: st, label: st === 'self' ? '本人·' + s.name : LABEL[st], by: s.by || '', joinedAt: s.joinedAt || 0, lastAct: s.lastAct || 0, lastSay: s.lastSay || 0, lastPlan: s.lastPlan || 0, plan: st === 'self' || st === 'idle' ? PL.text(s.pilot) : '' }; }); }

  // ---------- 推送 ----------
  function emit(r, type, data) { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const res of r.subs) { try { res.write(msg); } catch (_) { r.subs.delete(res); } } }
  function closeAll(r) { for (const res of r.subs) { try { res.end(); } catch (_) {} } r.subs.clear(); }
  const roomInfo = r => ({ id: r.id, host: r.host, mode: r.mode, phase: r.phase, step: r.n, t: r.G ? +r.G.t.toFixed(2) : 0, maxTime: r.maxTime, waitUntil: r.waitUntil, noShow: r.noShow, startNow: r.startNow,
    cars: r.cars.map(c => ({ name: c.name, bot: c.bot, seat: !!c.seat })), names: r.G ? r.G.tanks.map(k => k.name) : null, seats: seatsOut(r), msg: r.msg || '', matchId: r.matchId || null, replay: r.matchId ? shareToken(token, r.matchId) : null, endedAt: r.endedAt || null, winner: r.winner ?? null, now: now(), speed: r.speed, lagMs });
  function hello(r) {
    const out = roomInfo(r);
    if (r.G) Object.assign(out, { maze: { cols: r.G.S.cols, rows: r.G.S.rows, cell: r.G.S.cell, w: r.G.S.w, h: r.G.S.h, walls: r.G.S.walls }, cfg: { tankR: CFG.tankR, bulletR: CFG.bulletR }, init: r.init, packets: r.packets.slice(-4), board: board(r) });
    return out;
  }
  function subscribe(id, res) {
    const r = get(id); sweep();
    if (r.subs.size >= 60) throw E('看的人太多了', 429);
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\nevent: hello\ndata: ${JSON.stringify(hello(r))}\n\n`);
    r.subs.add(res);
    const hb = setInterval(() => { try { res.write(`: ${now()}\n\n`); } catch (_) {} }, 15e3); hb.unref?.();
    res.on('close', () => { clearInterval(hb); r.subs.delete(res); });
  }
  const view = id => hello(get(id));   // 不走推送的（测试、兜底轮询）

  // ---------- 开房 ----------
  function open(o = {}) {
    sweep(); if ([...rooms.values()].filter(r => r.phase === 'waiting' || r.phase === 'playing').length >= 6) throw E('同时开着的本人房间太多了，等一局打完', 429);
    const list = (Array.isArray(o.cars) ? o.cars : []).slice(0, 8).map(c => ({ bot: str(c.bot || c.name, 24), name: str(c.name || c.bot, 24), seat: !!c.seat })).filter(c => c.bot && c.name);
    if (list.length < 2) throw E('本人模式要 2 到 8 辆车');
    if (new Set(list.map(c => c.name)).size !== list.length) throw E('车名重了');
    for (const c of list) { c.code = store.getCode(c.bot); if (!c.code) throw E('没有这个机器人：' + c.bot, 404); }
    if (!list.some(c => c.seat)) throw E('本人模式要至少一个本人座位');
    let id; do id = crypto.randomBytes(3).toString('hex').toUpperCase(); while (rooms.has(id));
    const mode = o.mode === 'brawl' ? 'brawl' : 'duel';
    const r = { id, step: true, host: str(o.host, 12) || '房主', mode, created: now(), phase: 'waiting', cars: list, seats: list.filter(c => c.seat).map(c => ({ name: c.name, by: '', joinedAt: 0, lastLook: 0, lastAct: 0, lastSay: 0, lastPlan: 0, plans: 0, pilot: PL.newPilot(), pending: [], wasIdle: false, out: false })), speed: Math.max(0.4, Math.min(0.6, +o.speed || 0.5)),
      noShow: o.noShow === 'auto' ? 'auto' : 'drop', startNow: o.start === 'now', waitUntil: now() + Math.max(5e3, Math.min(joinMs, (+o.wait || joinMs / 1000) * 1000)),
      maxTime: mode === 'duel' ? CFG.maxTime : Math.max(30, Math.min(180, +o.maxTime || 120)), seed: Number.isFinite(+o.seed) ? +o.seed : Math.floor(Math.random() * 1e9),
      G: null, n: 0, packets: [], frames: [], subs: new Set(), timer: null, evi: 0, lastAt: 0, simAt: 0, carry: 0, buf: [], notes: [], events: [], seq: 0, msg: '' };
    rooms.set(id, r);
    note(r, `房间开了，等本人进车：${r.seats.map(s => s.name).join('、')}`);
    if (r.startNow) begin(r); else plan(r);
    return { id, step: true, watch: watchUrl(r), sig: sign(token, id), seats: r.seats.map(s => s.name), waitUntil: r.waitUntil };
  }
  // 战况流水（look 用）：步号 + 一句话
  function note(r, text, who = '', show = false) { const sec = r.G ? Math.floor(r.G.t) : 0; r.events.push({ seq: ++r.seq, step: r.n, sec, text, who }); if (show && r.G) r.notes.push({ t: +r.G.t.toFixed(2), text }); if (r.events.length > 400) r.events.splice(0, r.events.length - 400); }

  // 房主说「不等了」：没来的按 noShow 办
  function startNow(id, o = {}) { const r = get(id); if (r.phase !== 'waiting') return roomInfo(r); if (o.noShow === 'auto' || o.noShow === 'drop') r.noShow = o.noShow; begin(r); return roomInfo(r); }
  function cancel(id) { const r = get(id); if (r.phase === 'over' || r.phase === 'cancelled') return roomInfo(r); finish(r, 'cancelled', '房主把房间关了'); return roomInfo(r); }

  function begin(r) {
    if (r.phase !== 'waiting') return;
    if (!r.startNow) for (const s of r.seats) if (!s.joinedAt && r.noShow === 'drop') s.out = true;
    const cars = r.cars.filter(c => !(c.seat && r.seats.find(s => s.name === c.name).out));
    if (cars.length < 2) { const gone = r.seats.filter(s => s.out).map(s => s.name); return finish(r, 'cancelled', `本人没来（${gone.join('、')}），场上不够两辆，这局没开`); }
    const dropped = r.cars.filter(c => !cars.includes(c)).map(c => c.name);
    r.cars = cars;
    r.G = C.createGame({ seed: r.seed, mode: r.mode, maxTime: r.maxTime, items: r.mode === 'brawl', players: cars.map(c => ({ name: c.name, voice: c.seat ? null : c.code.voice })) });
    for (let i = 0; i < cars.length; i++) { const c = cars[i]; try { c.runner = loadBot(c.code.code, r.G.S, i, r.seed); } catch (e) { c.runner = { tick: () => null, dead: true }; } }
    r.L = C.makeLib(r.G.S);
    r.phase = 'playing'; r.startedAt = now(); r.lastAt = now(); r.simAt = now(); r.carry = 0; r.n = 0; r.init = frameOf(r.G); r.lastFrame = r.init;
    for (const s of r.seats) if (s.joinedAt && !s.lastPlan) s.lastPlan = now();   // 进车就算刚交过，免得开打前等的那会儿算进 30 秒
    for (const s of r.seats) for (const p of s.pending.splice(0)) giveSeat(r, s, p);
    note(r, `开打了${dropped.length ? `（${dropped.join('、')} 本人没来，这辆不开）` : ''}`);
    emit(r, 'start', hello(r));
    plan(r);
  }

  // 等人时到点看一眼；开打后每 0.1 秒推进一点（半速），每 0.5 秒推一包
  function plan(r) {
    clear(r.timer); r.timer = null;
    if (r.phase === 'over' || r.phase === 'cancelled') return;
    const at = r.phase === 'waiting' ? Math.min(r.waitUntil, now() + 1000) : now() + tickMs;
    r.timer = set(() => pump(r), Math.max(10, at - now())); r.timer?.unref?.();
  }
  function pump(r) {
    if (r.phase === 'waiting') {
      if (r.seats.every(s => s.joinedAt) || now() >= r.waitUntil) return begin(r);
      return plan(r);
    }
    if (r.phase !== 'playing') return;
    advance(r);
    plan(r);
  }

  // ---------- 本人座位的车：计划 + 反射 ----------
  function giveSeat(r, s, p) { PL.give(s.pilot, p, r.G); s.lastPlan = now(); s.plans++; s.wasIdle = false; }
  function runTicks(r, n) {
    const G = r.G, states = {}; for (const s of r.seats) states[s.name] = seatState(r, s);
    for (const s of r.seats) { if (states[s.name] === 'idle' && !s.wasIdle) { s.wasIdle = true; PL.clearAll(s.pilot); note(r, `${s.name} 本人 ${Math.round(idleMs / 1000)} 秒没交新计划，车只守不追`, s.name, true); } }
    for (let i = 0; i < n && !G.over; i++) {
      const inputs = {};
      for (const k of G.tanks) {
        if (!k.alive) continue;
        const car = r.cars[k.id], s = car.seat ? r.seats.find(x => x.name === car.name) : null, st = s ? states[s.name] : 'bot';
        if (st === 'self' || st === 'idle') inputs[k.id] = PL.tick(G, r.L, k, s.pilot, { say: t => { C.command(G, k.id, { say: t }); s.lastSay = now(); }, note: t => note(r, `${s.name}：${t}`, s.name, true) });
        else inputs[k.id] = (car.runner && car.runner.tick(C.view(G, k.id))) || {};
      }
      C.step(G, inputs);
      if (G.tick % FRAME_EVERY === 0) r.buf.push(frameOf(G));
    }
  }
  function advance(r) {
    const t = now(), G = r.G; r.carry += Math.max(0, t - r.simAt) * r.speed * 60 / 1000; r.simAt = t;
    let n = Math.floor(r.carry); r.carry -= n; if (n > 90) { n = 90; r.carry = 0; }   // 服务器卡了就少算，不追帧
    if (n) runTicks(r, n);
    if (t - r.lastAt >= emitMs || G.over) emitPacket(r, t);
  }
  function frameOf(G) { return [G.tanks.map(k => [Math.round(k.x), Math.round(k.y), Math.round(k.a * 100), k.alive ? (k.spawnT > 0 || k.shield > 0 ? 2 : 1) : 0]).flat(), G.bullets.map(b => [Math.round(b.x), Math.round(b.y)]).flat(), G.items.map(it => [Math.round(it.x), Math.round(it.y), ['triple', 'shield', 'fast'].indexOf(it.type)]).flat(), G.bullets.map(b => b.owner)]; }

  // 推一包：上一包最后一帧 + 这 0.5 秒的新帧；观众晚 lagMs 放，所以包总是先到
  function emitPacket(r, t) {
    const G = r.G, dur = Math.max(1, t - r.lastAt), at = r.lastAt + lagMs, frames = [r.lastFrame, ...r.buf];
    const span = r.buf.length * FRAME_EVERY / 60;
    r.frames.push(...r.buf); if (r.buf.length) r.lastFrame = r.buf[r.buf.length - 1]; r.buf = [];
    r.n++; r.lastAt = t;
    const evs = [];
    for (; r.evi < G.events.length; r.evi++) { const e = G.events[r.evi]; if (e.type === 'fire') continue; const o = { ...e }; if (e.type === 'say') o.src = e.live ? '本人' : '车'; evs.push(o); const text = lineOf(r, e); if (text) note(r, text, e.who !== undefined ? G.tanks[e.who]?.name : ''); }
    const pk = { n: r.n, at, dur, t: +G.t.toFixed(2), span, frames, events: evs, notes: r.notes.splice(0), seats: seatsOut(r), board: board(r), over: G.over };
    r.packets.push(pk); if (r.packets.length > 6) r.packets.shift();
    emit(r, 'step', pk);
    if (G.over) { r.winner = G.winner; finish(r, 'over', G.winner === null ? '这局平了' : `${G.tanks[G.winner].name} 赢了`); }
  }
  function lineOf(r, e) { const nm = i => r.G.tanks[i]?.name ?? '?';
    if (e.type === 'kill') return e.self ? `${nm(e.victim)} 被自己弹回来的炮弹打掉了` : `${nm(e.killer)} 打掉了 ${nm(e.victim)}${e.bounces ? `（弹了 ${e.bounces} 下）` : ''}`;
    if (e.type === 'say') return `${nm(e.who)}${e.live ? '（本人）' : '（车自动喊的）'}说：「${String(e.text).slice(0, 40)}」`;
    if (e.type === 'pickup') return `${nm(e.who)} 捡到了${{ triple: '三连发', shield: '护盾', fast: '加速' }[e.item] || '道具'}`;
    if (e.type === 'end') return e.winner === null ? '比赛结束：平局' : `比赛结束：${nm(e.winner)} 赢了`;
    return ''; }
  const board = r => r.G ? r.G.tanks.map(k => ({ name: k.name, alive: k.alive, kills: k.kills, deaths: k.deaths })) : [];

  function finish(r, phase, msg) {
    clear(r.timer); r.timer = null; r.phase = phase; r.msg = msg; r.endedAt = now(); note(r, msg);
    if (phase === 'over' && r.G && store.saveMatch) {
      try {
        const G = r.G, stats = G.tanks.map(k => ({ name: k.name, alive: k.alive, shots: k.shots, kills: k.kills, deaths: k.deaths, selfKill: G.events.some(e => e.type === 'kill' && e.victim === k.id && e.self), diedAt: null, errors: [], disabled: false, msPerTick: 0 }));
        const m = { at: new Date(now()).toISOString(), seed: r.seed, room: r.id, people: r.seats.filter(s => s.joinedAt).map(s => s.name), bots: r.cars.map(c => ({ name: c.name, version: c.code.version })), score: r.cars.map((_, i) => (G.winner === i ? 1 : 0)), draws: G.winner === null ? 1 : 0,
          rounds: [{ seed: r.seed, winner: G.winner, time: +G.t.toFixed(2), stats, events: G.events.filter(e => e.type !== 'fire'), shots: G.events.filter(e => e.type === 'fire').length }] };
        r.matchId = store.saveMatch(m, [{ maze: { cols: G.S.cols, rows: G.S.rows, cell: G.S.cell, w: G.S.w, h: G.S.h, walls: G.S.walls }, cfg: { tankR: CFG.tankR, bulletR: CFG.bulletR }, frames: [r.init, ...r.frames], events: G.events, winner: G.winner, time: +G.t.toFixed(2) }]);
      } catch (_) { /* 存不上就只是没有回放 */ }
    }
    emit(r, 'end', roomInfo(r));
  }

  // ---------- AI 用：look / act ----------
  function asciiMap(r, me) {
    const S = r.G.S, mark = {}, lab = []; let ch = 65;
    r.G.tanks.forEach(k => { if (!k.alive) return; const c = Math.floor(k.x / S.cell), w = Math.floor(k.y / S.cell); const sym = k.id === me ? '@' : String.fromCharCode(ch++); mark[c + ',' + w] = (mark[c + ',' + w] || '') + sym; if (k.id !== me) lab.push(`${sym}=${k.name}`); });
    for (const it of r.G.items) { const key = Math.floor(it.x / S.cell) + ',' + Math.floor(it.y / S.cell); mark[key] = (mark[key] || '') + '*'; }
    const head = '   ' + Array.from({ length: S.cols }, (_, c) => String(c).padStart(2, ' ') + ' ').join('');
    const lines = [head, '   +' + '--+'.repeat(S.cols)];
    for (let w = 0; w < S.rows; w++) {
      let row = String(w).padStart(2, ' ') + ' |', bot = '   +';
      for (let c = 0; c < S.cols; c++) { row += (mark[c + ',' + w] || '').padEnd(2, ' ').slice(0, 2) + (c === S.cols - 1 || S.V[c][w] ? '|' : ' '); bot += (w === S.rows - 1 || S.H[c][w] ? '--' : '  ') + '+'; }
      lines.push(row, bot);
    }
    return '地图（列在上、行在左；@=你' + (lab.length ? '，' + lab.join('，') : '') + '，*=道具；| 和 -- 是墙）：\n' + lines.join('\n');
  }
  // brief：只要简要局面 + 上次之后的新事（AI 一局里连着看时用，省得每次重读一大段）
  function lookText(r, s, since, o = {}) {
    const G = r.G, head = `房间 ${r.id} · 本人模式 · ${r.mode === 'duel' ? '单挑' : '大乱斗'} · 房主 ${r.host} · ${r.speed} 倍速连续跑`;
    const others = r.seats.filter(x => x !== s).map(x => `${x.name}：${seatState(r, x) === 'self' ? '本人在' : LABEL[seatState(r, x)]}${x.by ? `（${x.by}）` : ''}`);
    if (r.phase === 'waiting') return [head, `还在等本人进车，最多再等 ${Math.max(0, Math.round((r.waitUntil - now()) / 1000))} 秒。你坐在「${s.name}」里，已经算你到了。`, others.length ? '别的本人座位：' + others.join('；') : '', '人齐了就开打。游戏不会停下来等你：先交一串计划，车照着做，你趁它在做的时候想下一串、追加上去。现在就可以先交开局计划。', o.brief ? '' : PLAN_HINT].filter(Boolean).join('\n');
    if (r.phase === 'cancelled') return `${head}\n这局没开：${r.msg}`;
    const k = G.tanks.find(t => t.name === s.name), L = r.L, brief = !!o.brief;
    const from = Number.isFinite(+since) && since !== null && since !== '' ? +since : Math.max(0, r.seq - 12), ev = r.events.filter(e => e.seq > from).slice(-25);
    const out = [`${brief ? '' : head + ' · '}游戏第 ${G.t.toFixed(1)} 秒${r.phase === 'over' ? '，已结束：' + r.msg : `，还剩 ${Math.max(0, Math.round(r.maxTime - G.t))} 秒`}`];
    if (!k) out.push(`「${s.name}」这局没上场（${LABEL[seatState(r, s)]}）。`);
    else {
      const [mc, mr] = L.cellOf(k.x, k.y);
      out.push(`你（${k.name}）：${k.alive ? `活着，格子 [${mc},${mr}]，车头朝 ${deg(k.a)} 度，弹夹 ${k.clipT > 0 ? '换弹中' : k.ammo + ' 发'}${k.shield > 0 ? '，有护盾' : ''}${k.triple > 0 ? '，三连发' : ''}${k.fast > 0 ? '，加速' : ''}${k.spawnT > 0 ? '，刚出生无敌' : ''}` : r.mode === 'brawl' ? '被打掉了，等重生' : '被打掉了'}；${k.kills} 杀 ${k.deaths} 死。`);
      out.push('你的计划：' + PL.status(s.pilot) + (seatState(r, s) === 'idle' ? '（你太久没交新计划，标已经变灰，交一个就恢复）' : ''));
      if (k.alive) {
        const foes = G.tanks.filter(t => t.id !== k.id).map(t => { const [c, w] = L.cellOf(t.x, t.y), d = Math.round(C.dist(k.x, k.y, t.x, t.y)); const car = r.cars[t.id], ss = car.seat ? r.seats.find(x => x.name === car.name) : null;
          return `${t.name}${ss ? `（${seatState(r, ss) === 'self' ? '本人在开' : LABEL[seatState(r, ss)]}）` : '（机器人）'}：${t.alive ? `[${c},${w}]，离你 ${d}，${deg(Math.atan2(t.y - k.y, t.x - k.x))} 度方向，${L.blocked(k.x, k.y, t.x, t.y) ? '隔着墙' : '看得见'}` : '倒了'}，${t.kills} 杀 ${t.deaths} 死`; });
        out.push('场上：\n' + foes.map(x => '- ' + x).join('\n'));
        const danger = G.bullets.filter(b => C.dist(b.x, b.y, k.x, k.y) < 260).map(b => `${b.owner === k.id ? '你自己的' : G.tanks[b.owner].name + '的'}炮弹离你 ${Math.round(C.dist(b.x, b.y, k.x, k.y))}`);
        if (danger.length) out.push('附近的炮弹（车会自己躲）：' + danger.slice(0, 4).join('；'));
        if (G.items.length && !brief) out.push('道具：' + G.items.map(it => `${{ triple: '三连发', shield: '护盾', fast: '加速' }[it.type]}在 [${L.cellOf(it.x, it.y).join(',')}]`).join('；'));
        else if (G.items.length) out.push('道具：' + G.items.map(it => `${{ triple: '三连发', shield: '护盾', fast: '加速' }[it.type]}[${L.cellOf(it.x, it.y).join(',')}]`).join(' '));
      }
    }
    if (o.map || (!brief && (s.looks || 0) <= 1)) out.push(asciiMap(r, k ? k.id : -1));
    out.push(ev.length ? '上次看之后：\n' + ev.map(e => `- ${e.sec ?? 0}秒 ${e.text}`).join('\n') : '上次看之后没什么新鲜事。');
    if (r.phase === 'playing') out.push(`下次看带 since=${r.seq}${brief ? '' : '（加 brief 只要简要局面）'}。${brief ? '' : '\n' + PLAN_HINT + '说话用 say（最多 40 字，车头上大家都看得见）。'}`);
    else out.push(`下次看带 since=${r.seq}。`);
    return out.join('\n');
  }

  function touch(r, s, by) { const t = now(); s.lastLook = t; if (by) s.by = str(by, 24); if (!s.joinedAt) { s.joinedAt = t; note(r, `${s.name} 本人进车了${s.by ? `（${s.by}）` : ''}`, s.name, true); if (r.phase === 'waiting') emit(r, 'room', roomInfo(r)); if (r.phase === 'waiting' && r.seats.every(x => x.joinedAt)) set(() => pump(r), 0); } }
  function look(id, seat, since, o = {}) { const r = get(id), s = seatOf(r, seat); s.looks = (s.looks || 0) + 1; touch(r, s, o.by); return lookText(r, s, since, o); }

  const ctxOf = r => ({ names: r.cars.map(x => x.name), S: r.G ? r.G.S : C.makeMaze(r.seed, { cols: CFG.cols, rows: CFG.rows }) });
  function act(id, seat, o = {}) {
    const r = get(id), s = seatOf(r, seat); touch(r, s, o.by);
    if (r.phase === 'over' || r.phase === 'cancelled') return '这局已经结束了，没递过去。';
    if (o.orders !== undefined && o.drive === undefined && o.plan === undefined) throw E('本人模式下车没有自己的战术，orders（跟着谁、只躲不打）不管用，要交 plan。' + PLAN_HINT);
    const say = str(o.say, 80).slice(0, 40);
    let raw = o.plan;
    if (raw === undefined && o.drive !== undefined) { if (o.drive !== null && typeof o.drive !== 'object') throw E('drive 要是一个对象。' + PLAN_HINT); raw = PL.fromDrive(o.drive); }
    if (!say && raw === undefined) throw E('要么说句话（say），要么交计划（plan）。' + PLAN_HINT);
    if (s.out) return '这辆车这局没上场，话没递过去。';
    const t = now(); s.lastAct = t;
    let reply = '收到';
    if (raw !== undefined) {
      const p = PL.parse(raw === null ? { replace: true } : raw, ctxOf(r));
      if (r.phase === 'playing') { giveSeat(r, s, p); reply += `。现在：${PL.status(s.pilot)}`; }
      else { s.pending.push(p); s.lastPlan = t; reply += '，开打那一刻开始照做'; }
      if (p.warns.length) reply += `。没收的：${p.warns.join('；')}`;
    }
    if (say) { s.lastSay = t; if (r.G) { const k = r.G.tanks.find(x => x.name === s.name); if (k) C.command(r.G, k.id, { say }); } else note(r, `${s.name}（本人）说：「${say}」`, s.name); reply += `。车头会冒「${say}」`; emit(r, 'say', { name: s.name, text: say, at: t, step: r.n }); }
    if (r.phase === 'playing') reply += `。游戏第 ${r.G.t.toFixed(1)} 秒，没停，接着跑。`;
    else reply += '。还没开打。';
    return reply;
  }

  function list() { sweep(); return [...rooms.values()].filter(r => r.phase === 'waiting' || r.phase === 'playing').map(r => ({ id: r.id, step: true, host: r.host, mode: r.mode, phase: r.phase, n: r.n, t: r.G ? Math.round(r.G.t) : 0, left: r.G ? Math.round(r.maxTime - r.G.t) : r.maxTime,
    seats: r.seats.map(s => ({ name: s.name, taken: !!s.joinedAt && now() - Math.max(s.lastLook, s.lastAct) < 45e3, state: seatState(r, s), by: s.by, plan: PL.text(s.pilot) })), cars: r.cars.map(c => c.name), watch: watchUrl(r) })); }

  return { open, look, act, list, has, view, subscribe, startNow, cancel, okSig, sign: id => sign(token, id), watchUrl: id => watchUrl(get(id)), DRIVE_HINT, PLAN_HINT, _pump: id => pump(get(id)), _room: id => get(id) };
}
module.exports = { createStepRooms, sign, DRIVE_HINT, PLAN_HINT };
