'use strict';
// 本人上场的「座位」：比赛在开局那个人的浏览器里跑，这里只是个信箱。
// 浏览器每隔一两秒把战况递上来、把车里的人说的话和下的指令取走；坐在车里的 AI 用 look 看战况、用 act 说话下指令。
// 只放内存，不落盘：房间没人递战况 60 秒就散。
const crypto = require('crypto');
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').slice(0, n) : '');
const ORDERS = '指令（可选，都可以不给）：fire:"hold" 不开炮；stance:"flee" 只躲不打 / "stay" 原地不动；follow:"名字" 跟着它走且不打它；target:"名字" 追着它，加 only:true 就只打它；truce:["名字"] 不打这些人；maxShots:数字 这条指令期间最多开几炮；ttl:秒数（默认 30，到点恢复自由）。给 orders:null 是立刻恢复自由。';
function createRooms({ now = Date.now, steps = null } = {}) {
  const rooms = new Map();
  const isStep = id => !!steps && steps.has(id);
  const sweep = () => { for (const [id, r] of rooms) if (now() - r.seen > 60e3) rooms.delete(id); };
  const get = id => { sweep(); const r = rooms.get(String(id || '').toUpperCase()); if (!r) throw Object.assign(Error('没有这个房间，可能已经散了。用 tank_live_rooms 看现在开着哪些。'), { status: 404 }); return r; };
  const seatOf = (r, seat) => { const s = r.seats[seat]; if (!s) throw Object.assign(Error(`这个房间没有「${seat}」这个座位。座位有：${Object.keys(r.seats).join('、')}`), { status: 404 }); return s; };
  function open(o) { if (o && o.step) { if (!steps) throw Object.assign(Error('这里没开本人模式'), { status: 400 }); return steps.open(o); } sweep(); if (rooms.size >= 40) throw Object.assign(Error('房间太多了，等会儿再开'), { status: 429 });
    const names = (Array.isArray(o.seats) ? o.seats : []).map(n => str(n, 24)).filter(Boolean).slice(0, 24); if (!names.length) throw Object.assign(Error('要有座位'), { status: 400 });
    let id; do id = crypto.randomBytes(3).toString('hex').toUpperCase(); while (rooms.has(id));
    // want：本人座位（岚、朋友家 AI 的车）；wait：开局先等这几位本人进车（12/4 玩家自己上场也要等人），浏览器那边停着不开打，等到齐或 90 秒
    const want = (Array.isArray(o.want) ? o.want : []).map(n => str(n, 24)).filter(n => names.includes(n)), wait = !!o.wait && want.length > 0;
    const r = { id, host: str(o.host, 12) || '房主', mode: o.mode === 'duel' ? 'duel' : 'brawl', created: now(), seen: now(), seats: {}, tanks: [], near: {}, t: 0, left: 0, over: false, events: [], seq: 0, phase: wait ? 'waiting' : 'playing', waitLeft: wait ? 90 : 0, noShow: o.noShow === 'auto' ? 'auto' : 'drop' };
    for (const n of names) r.seats[n] = { look: 0, acts: [], orders: '', want: want.includes(n), absent: '' }; rooms.set(id, r); return { id, wait, phase: r.phase, seats: want }; }
  // 座位现在怎样：self 本人在 / wait 等本人进车 / out 等不到没上场 / left 本人走开了车自己开 / auto 本人没来车自己开 / bot 机器人座位没人
  const LABEL = { self: '本人在', wait: '等本人进车…', out: '本人没来，这辆没上场', left: '本人走开了，车自己在开', auto: '本人没来，车自己在开', bot: '机器人' };
  const isLive = s => now() - s.look < 45e3;
  const seatState = (r, s) => isLive(s) ? 'self' : s.absent === 'out' ? 'out' : r.phase === 'waiting' && s.want ? 'wait' : s.ever ? 'left' : s.want ? 'auto' : 'bot';
  const seatsOut = r => Object.keys(r.seats).map(n => { const s = r.seats[n], st = seatState(r, s); return { name: n, live: st === 'self', by: s.by || '', ever: !!s.ever, want: !!s.want, state: st, label: LABEL[st] }; });
  const whoLine = r => { const xs = seatsOut(r).filter(x => x.want || x.ever); return xs.length ? '本人座位：' + xs.map(x => `${x.name}·${x.label}${x.by ? `（${x.by}）` : ''}`).join('、') : ''; };
  function line(e) { const t = Math.round(+e.t || 0) + '秒 ';
    if (e.type === 'kill') return e.self ? `${t}${str(e.victim, 24)} 被自己弹回来的炮弹打死了` : `${t}${str(e.killer, 24)} 打掉了 ${str(e.victim, 24)}${e.bounces ? `（弹了 ${+e.bounces} 下）` : ''}`;
    if (e.type === 'say') return `${t}${str(e.who, 24)}${e.human ? '（真人）' : ''}说：「${str(e.text, 60)}」`;
    if (e.type === 'end') return `${t}比赛结束：${str(e.text, 80)}`; return ''; }
  // 浏览器递战况，顺手取走车里的人要说的话
  function push(id, o) { if (isStep(id)) throw Object.assign(Error('本人模式的房间在服务器上跑，不收战况'), { status: 400 }); const r = get(id); r.seen = now(); r.t = +o.t || 0; r.left = +o.left || 0; r.over = !!o.over;
    if (r.phase === 'waiting') { if (o.phase === 'waiting') r.waitLeft = Math.max(0, Math.round(+o.waitLeft || 0)); else { r.phase = 'playing'; r.waitLeft = 0; } }
    // absent：等到点没来的本人座位，{名字: 'out' 不上场 / 'auto' 车自己开}
    if (o.absent && typeof o.absent === 'object') for (const n of Object.keys(o.absent).slice(0, 24)) if (r.seats[n]) r.seats[n].absent = o.absent[n] === 'out' ? 'out' : 'auto';
    if (Array.isArray(o.tanks)) r.tanks = o.tanks.slice(0, 40).map(k => ({ name: str(k.name, 24), human: !!k.human, alive: !!k.alive, kills: +k.kills || 0, deaths: +k.deaths || 0 }));
    if (o.near && typeof o.near === 'object') { r.near = {}; for (const n of Object.keys(o.near).slice(0, 24)) if (r.seats[n] && Array.isArray(o.near[n])) r.near[n] = o.near[n].slice(0, 6).map(x => ({ name: str(x.name, 24), human: !!x.human, d: Math.round(+x.d || 0), see: !!x.see })); }
    for (const e of (Array.isArray(o.events) ? o.events : []).slice(0, 60)) { const text = line(e); if (text) r.events.push({ seq: ++r.seq, text, who: str(e.who, 24) }); } if (r.events.length > 300) r.events.splice(0, r.events.length - 300);
    const acts = []; for (const n in r.seats) { const s = r.seats[n]; for (const a of s.acts) acts.push({ seat: n, ...a }); s.acts = []; }
    const live = Object.keys(r.seats).filter(n => isLive(r.seats[n]));
    // seats：每个座位写全——谁在车里（by）、来过没有、是不是本人座位、现在怎样，页面上那条「本人在场」和车头标按它写
    return { acts, live, phase: r.phase, seats: seatsOut(r) }; }
  function list() { sweep(); return (steps ? steps.list() : []).concat([...rooms.values()].filter(r => !r.over && now() - r.seen < 20e3).map(r => ({ id: r.id, host: r.host, mode: r.mode, t: Math.round(r.t), left: Math.round(r.left), phase: r.phase, waitLeft: r.waitLeft, seats: seatsOut(r).map(x => ({ name: x.name, taken: x.live, by: x.by, want: x.want, state: x.state, label: x.label })) }))); }
  function look(id, seat, since, o = {}) { if (isStep(id)) return steps.look(id, seat, since, o); const r = get(id), s = seatOf(r, seat); s.look = now(); s.ever = true; if (str(o.by, 24).trim()) s.by = str(o.by, 24).trim(); const me = r.tanks.find(k => k.name === seat), from = Number.isFinite(+since) ? +since : Math.max(0, r.seq - 12);
    const ev = r.events.filter(e => e.seq > from).slice(-25), near = r.near[seat] || [], board = r.tanks.slice().sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).slice(0, 10);
    if (r.phase === 'waiting') { const xs = seatsOut(r).filter(x => x.want), inn = xs.filter(x => x.live), out = xs.filter(x => !x.live);
      return [`房间 ${r.id} · ${r.mode === 'duel' ? '单挑' : '大乱斗'} · 房主 ${r.host} · 还没开打，在等本人进车（最多再等 ${r.waitLeft} 秒）`,
        `你坐进「${seat}」了${s.want ? '' : '（这辆不是本人座位，也算你坐进来了）'}。` + (inn.length ? '已进车：' + inn.map(x => x.name + (x.by ? `（${x.by}）` : '')).join('、') + '。' : '') + (out.length ? '还在等：' + out.map(x => x.name).join('、') + '。' : '本人都到齐了，马上开打。'),
        `等的时候可以先说一句（act 的 say），开打后车头会显示。下次看带上 since=${r.seq}。`].join('\n'); }
    if (s.absent === 'out') return `房间 ${r.id}：开局时等不到「${seat}」的本人，这辆没上场，这局坐不进去了。等下一局。`;
    return [`房间 ${r.id} · ${r.mode === 'duel' ? '单挑' : '大乱斗'} · 房主 ${r.host} · 第 ${Math.round(r.t)} 秒${r.over ? '，已结束' : r.left ? `，还剩 ${Math.round(r.left)} 秒` : ''}${now() - r.seen > 8e3 && !r.over ? '（房主那边有一会儿没动静了）' : ''}`,
      me ? `你坐在「${seat}」里：${me.alive ? '活着' : '被打掉了，等重生'}，${me.kills} 杀 ${me.deaths} 死。${s.orders ? '你上一条指令：' + s.orders : '现在没有指令，车自己看着办。'}` : `你坐在「${seat}」里，比赛还没递来战况。`,
      whoLine(r),
      board.length ? '场上：' + board.map(k => `${k.name}${k.human ? '（真人）' : ''} ${k.kills}杀${k.deaths}死${k.alive ? '' : '·倒'}`).join('，') : '',
      near.length ? '你附近：' + near.map(x => `${x.name}${x.human ? '（真人）' : ''} ${x.d} 像素${x.see ? '、看得见' : '、隔着墙'}`).join('；') : (me && me.alive ? '你附近没人。' : ''),
      ev.length ? '上次看之后发生的事：\n' + ev.map(e => '- ' + e.text).join('\n') : '上次看之后没什么新鲜事。',
      `下次看带上 since=${r.seq}，只给你新的。车身自己会躲会打，你管说话和拿主意；一句话最多 40 个字。`].filter(Boolean).join('\n'); }
  function act(id, seat, o) { if (isStep(id)) return steps.act(id, seat, o); const r = get(id), s = seatOf(r, seat); s.look = now(); s.ever = true; if (str(o.by, 24).trim()) s.by = str(o.by, 24).trim(); if (r.over) return '这局已经结束了，话没递过去。'; const a = {};
    if (str(o.say, 80).trim()) a.say = str(o.say, 80).trim().slice(0, 40);
    if (o.orders === null) { a.orders = null; s.orders = ''; } else if (o.orders && typeof o.orders === 'object') { const j = JSON.stringify(o.orders); if (j.length > 600) throw Object.assign(Error('指令太长了'), { status: 400 }); a.orders = JSON.parse(j); s.orders = j; }
    if (!('say' in a) && !('orders' in a)) throw Object.assign(Error('要么说句话（say），要么下个指令（orders）。' + ORDERS), { status: 400 });
    if (s.acts.length >= 4) s.acts.shift(); s.acts.push(a); return `递过去了${a.say ? `，你会说：「${a.say}」` : ''}${'orders' in a ? (a.orders ? '，车身开始照指令办' : '，车身恢复自由') : ''}。一两秒后生效。`; }
  return { open, push, list, look, act, ORDERS, steps };
}
module.exports = { createRooms };
