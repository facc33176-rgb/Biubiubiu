'use strict';
// 本人模式的「计划」（12/4 改）：游戏不停，半速连续跑；本人一次交「一串动作 + 几条条件」，车照着做，
// 本人趁车在执行的时候想下一串、追加到队尾。车身自己只有反射：躲炮弹、炮口对准本人点名的目标、撞墙脱困；
// 去哪、打谁、什么时候开炮/撤/捡盾都不自己定。没有计划时原地守，只躲不追。
// 「小招」（run）是一张受限的规则表，不是代码：只读局面（白名单条件）、只输出移动/瞄准/开火，有时长上限。
const REACT = +(process.env.TANK_REACT || 0.2), HORIZON = +(process.env.TANK_HORIZON || 0.6);
const MAX_Q = 12, MAX_IF = 6, MAX_RULES = 10, MAX_RUN = 20, MAX_JSON = 4000;
const E = msg => Object.assign(Error(msg), { status: 400 });
const s24 = v => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 24);
const bareName = v => String(v ?? '').replace(/[（(].*$/, '').trim();
const ANY = /^(任何人|任何车|谁|随便谁|最近的(人|车|敌人|对手)?|敌人|对手|\*|any)$/i;
const ITEM = { 护盾: 'shield', 盾: 'shield', shield: 'shield', 三连发: 'triple', 三连: 'triple', triple: 'triple', 加速: 'fast', fast: 'fast', 道具: 'any', any: 'any' };
const ITEM_CN = { shield: '护盾', triple: '三连发', fast: '加速', any: '道具' };

const PLAN_HINT = '本人模式下车不停、半速连续跑，你交「计划」：tank_live_act 带 plan:{queue:[动作…], if:[{when:条件, do:动作}], note:"一句话说你在干嘛", replace:false}。'
  + 'queue 按顺序做，默认追加到队尾（replace:true 清掉重来）；if 是条件，命中时插到最前面先做（once:false 可以反复触发），给了 if 就整组换掉。'
  + '动作：{goto:目标}（目标是 [列,行] 格子、车名、"左上/右上/左下/右下/中间/左边/右边/上边/下边"、"右3" 这样的方向几格、{x,y}）；'
  + '{fire_at:"车名", max:2, chase:false}（炮口对准它、能打中就开，最多 max 发；chase:true 打不着就追过去）；'
  + '{aim:"车名"或角度}（守着的时候炮口盯着它）；{hold:秒}（原地守）；{cover:"车名"}（退到附近挡着它的墙后）；{grab:"护盾/三连发/加速/道具"}（去捡最近的）；{say:"…"}（做到这一步时说）；'
  + '{run:{name:"绕柱子打川", secs:12, rules:[{if:条件, do:{move,turn,go,aim,fire,orbit:{around:"川",r:220}}}, {if:"else", do:{…}}]}}（局里现写小招：规则表从上往下第一条成立的生效，只能移动/瞄准/开火，最多 20 秒）。'
  + '每个动作可加 ttl:秒（到点没做完就跳过）。也能写成一句话："去右上"、"打川两发"、"退到最近墙后"、"捡护盾"、"守3秒"。'
  + '条件：{near:"川",within:300}（"川在 300 内"）、{sees:"川"}（"看得见川"）、{dead:"川"}（"川倒了"）、{ammo_le:0}（"弹夹空"）、{bullet_within:150}（"炮弹在 150 内"）、{shield:true/false}（"有盾/没盾"）、{after:秒}、{dist:{to:"川",lt:200}}，可以套 all/any/not；车名可以写「任何人」。'
  + '这游戏一发就倒、没有血量，没有开盾按钮，护盾只能捡（{grab:"护盾"}）。反射一直开着：炮弹打过来车自己躲，fire_at/aim 点了名炮口自己对准，卡墙自己倒出来。';

function createPlanner(C) {
  const CFG = C.CFG;
  // ---------- 解析 ----------
  function place(str, S) {
    const t = str.replace(/(拐角|角落|角|那边|那儿|那里|附近)$/, '');
    const c1 = S.cols - 1, r1 = S.rows - 1, mc = Math.floor(S.cols / 2), mr = Math.floor(S.rows / 2);
    const P = { 左上: [0, 0], 右上: [c1, 0], 左下: [0, r1], 右下: [c1, r1], 中间: [mc, mr], 中央: [mc, mr], 正中: [mc, mr], 左边: [0, mr], 右边: [c1, mr], 上边: [mc, 0], 下边: [mc, r1], 最左: [0, mr], 最右: [c1, mr] };
    return P[t] || null;
  }
  function spot(v, ctx) {
    const S = ctx.S;
    if (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)) return { cell: [C.clamp(Math.floor(v[0]), 0, S.cols - 1), C.clamp(Math.floor(v[1]), 0, S.rows - 1)] };
    if (v && typeof v === 'object' && Number.isFinite(+v.x) && Number.isFinite(+v.y)) return { pt: [C.clamp(+v.x, 20, S.w - 20), C.clamp(+v.y, 20, S.h - 20)] };
    if (typeof v === 'string') { const t = bareName(v.trim());
      if (ctx.names.includes(t)) return { car: t };
      if (ANY.test(t)) return { car: '*' };
      const p = place(t, S); if (p) return { cell: p, label: t };
      const m = t.match(/^(上|下|左|右|up|down|left|right)\s*(\d*)\s*格?$/i); if (m) { const D = { 上: [0, -1], 下: [0, 1], 左: [-1, 0], 右: [1, 0], up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }; return { dir: D[m[1].toLowerCase()] || D[m[1]], n: Math.max(1, Math.min(12, +m[2] || 1)), label: t }; }
    }
    return null;
  }
  const who = (v, ctx) => { const t = bareName(v); if (ANY.test(t)) return '*'; if (ctx.names.includes(t)) return t; return null; };
  const num = (v, d, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' ? C.clamp(+v, lo, hi) : d);
  const CN_NUM = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 };
  const n2 = s => (s === undefined ? undefined : CN_NUM[s] || +s);

  function cond(c, ctx, warn) {
    if (c === 'else' || c === '否则' || c === true) return { k: 'else' };
    if (typeof c === 'string') { const t = c.replace(/\s+/g, ' ').trim(); let m;
      if ((m = t.match(/^(.+?) ?(?:在|离我)? ?(\d+) ?(?:像素|px)? ?(?:以内|内|之内)$/))) { const w = who(m[1], ctx); if (w) return { k: 'near', who: w, within: +m[2] }; }
      if ((m = t.match(/^炮弹 ?(?:在|离我)? ?(\d+) ?(?:像素|px)? ?(?:以内|内|之内)$/))) return { k: 'bullet', within: +m[1] };
      if ((m = t.match(/^(?:看得?见|能看到|看到)(.+)$/))) { const w = who(m[1], ctx); if (w) return { k: 'sees', who: w }; }
      if ((m = t.match(/^(.+?)(?:倒了|死了|被打掉了?|没了)$/))) { const w = who(m[1], ctx); if (w) return { k: 'dead', who: w }; }
      if (/^(弹夹空|没子弹|没弹|换弹中?)$/.test(t)) return { k: 'ammo', le: 0 };
      if (/^(有盾|有护盾)$/.test(t)) return { k: 'shield', want: true };
      if (/^(没盾|没护盾|没有护盾)$/.test(t)) return { k: 'shield', want: false };
      if ((m = t.match(/^(\d+(?:\.\d+)?) ?秒(?:后|以后)$/))) return { k: 'after', secs: +m[1] };
      if (/血/.test(t)) { warn(`「${t}」：这游戏一发就倒，没有血量，这条没收`); return null; }
      warn(`条件「${t.slice(0, 30)}」看不懂，没收`); return null; }
    if (!c || typeof c !== 'object' || Array.isArray(c)) { warn('有一个条件不是对象也不是一句话，没收'); return null; }
    if (Array.isArray(c.all) || Array.isArray(c.any)) { const list = (c.all || c.any).slice(0, 6).map(x => cond(x, ctx, warn)).filter(Boolean); return list.length ? { k: c.all ? 'all' : 'any', list } : null; }
    if ('not' in c) { const x = cond(c.not, ctx, warn); return x ? { k: 'not', x } : null; }
    if ('near' in c) { const w = who(c.near, ctx); if (w) return { k: 'near', who: w, within: num(c.within, 300, 20, 2000) }; }
    if ('sees' in c) { const w = who(c.sees, ctx); if (w) return { k: 'sees', who: w }; }
    if ('dead' in c) { const w = who(c.dead, ctx); if (w) return { k: 'dead', who: w }; }
    if ('ammo_le' in c) return { k: 'ammo', le: num(c.ammo_le, 0, 0, 5) };
    if ('bullet_within' in c) return { k: 'bullet', within: num(c.bullet_within, 150, 20, 800) };
    if ('shield' in c) return { k: 'shield', want: !!c.shield };
    if ('after' in c) return { k: 'after', secs: num(c.after, 5, 0, 300) };
    if (c.dist && typeof c.dist === 'object') { const w = who(c.dist.to, ctx); if (w) return { k: 'dist', who: w, lt: Number.isFinite(+c.dist.lt) ? +c.dist.lt : null, gt: Number.isFinite(+c.dist.gt) ? +c.dist.gt : null }; }
    warn(`条件 ${JSON.stringify(c).slice(0, 40)} 看不懂（车名要写场上的名字），没收`); return null;
  }

  function action(a, ctx, warn) {
    if (typeof a === 'string') { const t = a.replace(/\s+/g, '').trim(); let m;
      if (/^(退到?|躲到?|撤到?)(最近的?)?(墙|掩体)(后面?|后头)?$|^(找掩护|躲起来|撤退|撤)$/.test(t)) return { k: 'cover', who: '*' };
      if ((m = t.match(/^(?:开盾|捡|去捡)(护盾|盾|三连发|三连|加速|道具)?$/))) return { k: 'grab', item: ITEM[m[1] || '护盾'] };
      if ((m = t.match(/^(?:打|揍|轰)(.+?)(一|两|二|三|四|五|\d)?(?:发|炮|下)?$/))) { const w = who(m[1], ctx); if (w) return { k: 'fire', who: w, max: n2(m[2]) || 2, chase: false, ttl: 8 }; }
      if ((m = t.match(/^(?:追|追着|追过去打)(.+)$/))) { const w = who(m[1], ctx); if (w) return { k: 'fire', who: w, max: 2, chase: true, ttl: 12 }; }
      if ((m = t.match(/^(?:守|原地守|停|等)(\d+(?:\.\d+)?)?秒?$/))) return { k: 'hold', secs: num(m[1], 3, 0.2, 30) };
      if ((m = t.match(/^(?:去|到|开到|走到)(.+)$/))) { const sp = spot(m[1], ctx); if (sp) return { k: 'goto', to: sp, ttl: 15 }; }
      warn(`动作「${t.slice(0, 30)}」看不懂，跳过`); return null; }
    if (!a || typeof a !== 'object' || Array.isArray(a)) { warn('有一个动作不是对象也不是一句话，跳过'); return null; }
    const ttl = d => num(a.ttl, d, 0.5, 60);
    if ('goto' in a) { const sp = spot(a.goto, ctx); if (sp) return { k: 'goto', to: sp, ttl: ttl(15) }; warn(`goto 看不懂：${JSON.stringify(a.goto).slice(0, 30)}`); return null; }
    if ('fire_at' in a) { const w = who(a.fire_at, ctx); if (w) return { k: 'fire', who: w, max: Math.round(num(a.max, 2, 1, 10)), chase: !!a.chase, ttl: ttl(a.chase ? 12 : 8) }; warn(`fire_at 不认识「${s24(a.fire_at)}」`); return null; }
    if ('aim' in a) { if (a.aim === null) return { k: 'aim', who: null, ang: null }; if (Number.isFinite(+a.aim) && typeof a.aim !== 'boolean') return { k: 'aim', who: null, ang: (+a.aim) * Math.PI / 180 }; const w = who(a.aim, ctx); if (w) return { k: 'aim', who: w, ang: null }; warn(`aim 不认识「${s24(a.aim)}」`); return null; }
    if ('hold' in a) return { k: 'hold', secs: num(a.hold, 3, 0.2, 30) };
    if ('cover' in a) { const w = a.cover === true || a.cover === '' ? '*' : who(a.cover, ctx); return { k: 'cover', who: w || '*', ttl: ttl(6) }; }
    if ('grab' in a) return { k: 'grab', item: ITEM[s24(a.grab)] || 'any', ttl: ttl(12) };
    if ('say' in a) { const t = String(a.say || '').trim().slice(0, 40); return t ? { k: 'say', text: t } : null; }
    if ('run' in a) return ctrl(a.run, ctx, warn);
    warn(`动作 ${JSON.stringify(a).slice(0, 40)} 看不懂，跳过`); return null;
  }
  // 局里现写的小招：只认白名单字段
  function ctrl(o, ctx, warn) {
    if (!o || typeof o !== 'object' || !Array.isArray(o.rules) || !o.rules.length) { warn('run 要有 rules 列表'); return null; }
    if (o.rules.length > MAX_RULES) warn(`小招最多 ${MAX_RULES} 条规则，多的没收`);
    const rules = [];
    for (const r of o.rules.slice(0, MAX_RULES)) {
      if (!r || typeof r !== 'object') continue;
      const c = cond(r.if === undefined ? 'else' : r.if, ctx, warn); if (!c) continue;
      const d = r.do && typeof r.do === 'object' ? r.do : {}, out = {};
      if (Number.isFinite(+d.move)) out.move = C.clamp(+d.move, -1, 1);
      if (Number.isFinite(+d.turn)) out.turn = C.clamp(+d.turn, -1, 1);
      if (d.go !== undefined) { const sp = spot(d.go, ctx); if (sp) out.go = sp; else warn(`小招里 go 看不懂：${JSON.stringify(d.go).slice(0, 30)}`); }
      if (d.orbit && typeof d.orbit === 'object') { const around = spot(d.orbit.around, ctx); if (around) out.orbit = { around, r: num(d.orbit.r, 220, 60, 600), dir: d.orbit.dir === -1 || d.orbit.dir === 'ccw' ? -1 : 1 }; else warn('orbit 的 around 看不懂'); }
      if (d.aim !== undefined) { const w = Number.isFinite(+d.aim) && typeof d.aim !== 'boolean' ? null : who(d.aim, ctx); if (w) out.aim = w; else if (Number.isFinite(+d.aim)) out.aimA = (+d.aim) * Math.PI / 180; }
      if (d.fire) out.fire = true;
      for (const k of Object.keys(d)) if (!['move', 'turn', 'go', 'orbit', 'aim', 'fire'].includes(k)) warn(`小招里「${s24(k)}」不在白名单（只能 move/turn/go/orbit/aim/fire），没收`);
      rules.push({ c, d: out });
    }
    if (!rules.length) { warn('小招里没有一条能用的规则'); return null; }
    return { k: 'run', name: s24(o.name) || '小招', secs: num(o.secs, 10, 1, MAX_RUN), rules };
  }

  // 交来的 plan → { queue, conds, note, replace, warns }
  function parse(p, ctx) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw E('plan 要是一个对象：{queue:[…], if:[…], note:"…"}。' + PLAN_HINT);
    if (JSON.stringify(p).length > MAX_JSON) throw E(`plan 太长了（最多 ${MAX_JSON} 字），写短一点`);
    const warns = [], warn = w => { if (warns.length < 8) warns.push(w); };
    const q = p.queue === undefined ? [] : Array.isArray(p.queue) ? p.queue : [p.queue];
    if (q.length > MAX_Q) warn(`队列最多 ${MAX_Q} 个动作，多的没收`);
    const queue = q.slice(0, MAX_Q).map(a => action(a, ctx, warn)).filter(Boolean);
    let conds = null;
    if (p.if !== undefined) { const l = Array.isArray(p.if) ? p.if : [p.if]; if (l.length > MAX_IF) warn(`条件最多 ${MAX_IF} 条`);
      conds = l.slice(0, MAX_IF).map(x => { if (!x || typeof x !== 'object') return null; const c = cond(x.when, ctx, warn); if (!c) return null; const dl = (Array.isArray(x.do) ? x.do : [x.do]).slice(0, 4).map(a => action(a, ctx, warn)).filter(Boolean); if (!dl.length) { warn('有一条条件没有能做的 do'); return null; } return { c, do: dl, once: x.once !== false, was: false, text: condText(c) }; }).filter(Boolean); }
    if (!queue.length && conds === null && !p.replace && !p.stop) throw E('plan 里没有能用的动作或条件。' + (warns.length ? warns.join('；') + '。' : '') + PLAN_HINT);
    return { queue, conds, note: String(p.note || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 24), replace: !!(p.replace || p.stop), warns };
  }

  // ---------- 说成人话 ----------
  const spotText = sp => sp.car ? (sp.car === '*' ? '最近的车' : sp.car) : sp.label || (sp.cell ? `[${sp.cell[0]},${sp.cell[1]}]` : sp.pt ? `x${Math.round(sp.pt[0])},y${Math.round(sp.pt[1])}` : '?');
  const W = w => (w === '*' ? '最近的车' : w);
  function condText(c) { switch (c.k) {
    case 'near': return `${W(c.who)}在 ${c.within} 内`; case 'sees': return `看得见${W(c.who)}`; case 'dead': return `${W(c.who)}倒了`; case 'ammo': return c.le ? `弹夹≤${c.le}` : '弹夹空';
    case 'bullet': return `炮弹在 ${c.within} 内`; case 'shield': return c.want ? '有盾' : '没盾'; case 'after': return `${c.secs} 秒后`;
    case 'dist': return `离${W(c.who)}${c.lt !== null ? '<' + c.lt : ''}${c.gt !== null ? '>' + c.gt : ''}`; case 'all': return c.list.map(condText).join('且'); case 'any': return c.list.map(condText).join('或');
    case 'not': return '不是' + condText(c.x); default: return '其余'; } }
  function describe(a) { switch (a.k) {
    case 'goto': return '去' + spotText(a.to); case 'fire': return `打${W(a.who)}${a.max}发${a.chase ? '（追）' : ''}`; case 'aim': return a.who ? `盯着${W(a.who)}` : a.ang !== null ? `炮口朝${Math.round(a.ang * 180 / Math.PI)}度` : '不盯谁';
    case 'hold': return `守${a.secs}秒`; case 'cover': return '退到墙后'; case 'grab': return '捡' + ITEM_CN[a.item]; case 'say': return `说「${a.text.slice(0, 8)}」`; case 'run': return `小招「${a.name}」`; default: return '?'; } }

  // ---------- 执行 ----------
  function newPilot() { return { queue: [], cur: null, conds: [], watch: null, note: '', planT: 0, stuck: { x: 0, y: 0, t: 0, back: 0 }, aimC: null, dodgeC: null, log: [] }; }
  function give(P, plan, G) {
    if (plan.replace) { P.queue = []; P.cur = null; }
    P.queue.push(...plan.queue); if (P.queue.length > MAX_Q) { P.queue.splice(0, P.queue.length - MAX_Q); plan.warns.push(`队里最多 ${MAX_Q} 个，前面的挤掉了；想重来写 replace:true`); }
    if (plan.conds !== null) P.conds = plan.conds;
    P.note = plan.note || (plan.replace || !P.note ? '' : P.note); P.planT = G ? G.t : 0;
  }
  function clearAll(P) { P.queue = []; P.cur = null; P.conds = []; P.note = ''; }
  function text(P) { if (P.note) return P.note; const l = [P.cur, ...P.queue].filter(Boolean).slice(0, 3).map(describe); return l.length ? l.join('→') : '原地守，只躲不追'; }

  function makeCtx(G, L, k) {
    const foes = G.tanks.filter(t => t.alive && t.id !== k.id && !t.spectator);
    const nearest = () => { let b = null, bd = 1e9; for (const t of foes) { const d = C.dist(k.x, k.y, t.x, t.y); if (d < bd) { bd = d; b = t; } } return b; };
    const foe = w => (w === '*' ? nearest() : foes.find(t => t.name === w) || null);
    return { foes, foe };
  }
  function check(G, L, k, P, c, X) { switch (c.k) {
    case 'else': return true;
    case 'near': { const f = X.foe(c.who); return !!f && C.dist(k.x, k.y, f.x, f.y) <= c.within; }
    case 'sees': { const f = X.foe(c.who); return !!f && !L.blocked(k.x, k.y, f.x, f.y); }
    case 'dead': return c.who === '*' ? false : !X.foe(c.who);
    case 'ammo': return k.clipT > 0 ? true : k.ammo <= c.le;
    case 'bullet': return G.bullets.some(b => b.owner !== k.id && C.dist(b.x, b.y, k.x, k.y) <= c.within);
    case 'shield': return (k.shield > 0) === c.want;
    case 'after': return G.t - P.planT >= c.secs;
    case 'dist': { const f = X.foe(c.who); if (!f) return false; const d = C.dist(k.x, k.y, f.x, f.y); return (c.lt === null || d < c.lt) && (c.gt === null || d > c.gt); }
    case 'all': return c.list.every(x => check(G, L, k, P, x, X)); case 'any': return c.list.some(x => check(G, L, k, P, x, X)); case 'not': return !check(G, L, k, P, c.x, X);
    default: return false; } }
  function where(G, L, k, sp, X) {
    if (sp.car) { const f = X.foe(sp.car); return f ? [f.x, f.y] : null; }
    if (sp.cell) return L.center(sp.cell[0], sp.cell[1]);
    if (sp.pt) return sp.pt; return null;
  }
  // 退到墙后：附近 3 格里挑一个和对方之间隔着墙、走得最近的格子
  function coverSpot(G, L, k, w, X) {
    const f = X.foe(w); if (!f) return null; const [c0, r0] = L.cellOf(k.x, k.y), seen = new Map([[c0 + ',' + r0, 0]]), q = [[c0, r0]]; let best = null, bs = -1e9;
    for (let i = 0; i < q.length; i++) { const [c, r] = q[i], d = seen.get(c + ',' + r); const [x, y] = L.center(c, r);
      const s = (L.blocked(x, y, f.x, f.y, CFG.tankR) ? 1000 : 0) + C.dist(x, y, f.x, f.y) * 0.3 - d * 120; if (s > bs) { bs = s; best = [x, y]; }
      if (d >= 3) continue; for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!L.canPass(c, r, dc, dr)) continue; const key = (c + dc) + ',' + (r + dr); if (seen.has(key)) continue; seen.set(key, d + 1); q.push([c + dc, r + dr]); } }
    return best;
  }
  const turnTo = (k, a) => { const d = C.norm(a - k.a); return Math.abs(d) < 0.02 ? 0 : C.clamp(d * 4, -1, 1); };
  const tanksOf = G => G.tanks.map(t => ({ id: t.id, x: t.x, y: t.y, alive: t.alive, shielded: t.spawnT > 0 || t.shield > 0 }));

  // 每个 tick：返回这辆车的输入；say(text) 用来让车头冒本人预先写好的话，note(text) 记战况
  function tick(G, L, k, P, hooks = {}) {
    const X = makeCtx(G, L, k);
    // 条件：每 6 tick 看一次，从「不成立」变「成立」那一下触发
    if (G.tick % 6 === 0 && P.conds.length) {
      for (const cd of P.conds.slice()) { const v = check(G, L, k, P, cd.c, X);
        if (v && !cd.was) { if (P.cur) { P.queue.unshift(P.cur); P.cur = null; } P.queue.unshift(...cd.do.map(a => ({ ...a }))); hooks.note && hooks.note(`条件「${cd.text}」命中 → ${cd.do.map(describe).join('→')}`); if (cd.once) P.conds.splice(P.conds.indexOf(cd), 1); }
        cd.was = v; }
    }
    // 取下一个动作
    for (let guard = 0; !P.cur && P.queue.length && guard < 6; guard++) { const a = { ...P.queue.shift(), t0: G.t, shots0: k.shots };
      if (a.k === 'say') { hooks.say && hooks.say(a.text); continue; }
      if (a.k === 'aim') { P.watch = a.who ? { who: a.who } : a.ang !== null ? { ang: a.ang } : null; continue; }
      if (a.to && a.to.dir) { let [c, r] = L.cellOf(k.x, k.y); for (let i = 0; i < a.to.n && L.canPass(c, r, a.to.dir[0], a.to.dir[1]); i++) { c += a.to.dir[0]; r += a.to.dir[1]; } a.to = { cell: [c, r], label: a.to.label }; }
      if (a.k === 'cover') { const p = coverSpot(G, L, k, a.who, X); if (!p) continue; a.to = { pt: p, label: '墙后' }; }
      if (a.k === 'grab') { let best = null, bd = 1e9; for (const it of G.items) if (a.item === 'any' || it.type === a.item) { const d = C.dist(k.x, k.y, it.x, it.y); if (d < bd) { bd = d; best = it; } } if (!best) { hooks.note && hooks.note(`场上没有${ITEM_CN[a.item]}，跳过「${describe(a)}」`); continue; } a.itemId = best.id; a.to = { pt: [best.x, best.y], label: ITEM_CN[best.type] }; }
      P.cur = a; }
    let inp = { move: 0, turn: 0 }, aimed = null;   // aimed：本人点了名、炮口该对着的角度
    const a = P.cur;
    if (a) { const el = G.t - a.t0; let done = el > (a.ttl || a.secs || 15);
      if (a.k === 'goto' || a.k === 'cover' || a.k === 'grab') { const p = where(G, L, k, a.to, X);
        if (!p || (a.k === 'grab' && !G.items.some(it => it.id === a.itemId))) done = true;
        else { const near = a.to.car ? 150 : 16, d = C.dist(k.x, k.y, p[0], p[1]); if (d <= near && (!a.to.car || !L.blocked(k.x, k.y, p[0], p[1]))) done = a.k !== 'grab' || done; else { const g = L.goto(k, p[0], p[1]); inp.move = g.move; inp.turn = g.turn; } } }
      else if (a.k === 'fire') { const f = X.foe(a.who);
        if (!f || k.shots - a.shots0 >= a.max) done = true;
        else { if (!P.aimC || G.tick - P.aimC.tick >= 6 || P.aimC.who !== f.id) P.aimC = { tick: G.tick, who: f.id, sol: L.aim(k, f, tanksOf(G), 24) };
          const sol = P.aimC.sol;
          // 开炮前按车头现在的朝向把弹道真算一遍，确认打得中才开（反弹几下的角度差一点就偏，不确认会一直空炮）
          const ok = sol && Math.abs(C.norm(sol.angle - k.a)) < 0.12 && (() => { const v = L.shot(k, k.a, tanksOf(G), 2.2); return !!v && !v.self && v.hit === f.id; })();
          if (sol && !ok) a.miss = (a.miss || 0) + 1; else a.miss = 0;
          if (ok) { aimed = k.a; inp.fire = true; }
          else if (sol && a.miss < 40) { aimed = sol.angle; inp.turn = turnTo(k, sol.angle); }
          else if (a.chase) { const g = L.goto(k, f.x, f.y); inp.move = g.move; inp.turn = g.turn; if (a.miss >= 40 && G.tick % 60 === 0) P.aimC = null; }
          else inp.turn = turnTo(k, Math.atan2(f.y - k.y, f.x - k.x)); } }
      else if (a.k === 'hold') { if (el >= a.secs) done = true; }
      else if (a.k === 'run') { if (el >= a.secs) done = true; else runRules(G, L, k, P, a, X, inp); if (inp._aim !== undefined) { aimed = inp._aim; delete inp._aim; } }
      if (done) { P.cur = null; P.aimC = null; }
    }
    // 守着（没在走）：炮口盯着本人点名的目标，不开炮
    if (!inp.move && !inp.turn && aimed === null && P.watch) { const f = P.watch.who ? X.foe(P.watch.who) : null; const ang = f ? Math.atan2(f.y - k.y, f.x - k.x) : P.watch.ang; if (ang !== null && ang !== undefined) inp.turn = turnTo(k, ang); }
    // 反射一：躲炮弹（每 2 tick 算一次）。像人一样有反应时间：炮弹飞了 REACT 秒才看见，只躲 HORIZON 秒内会打到的；
    // 不然车身算得比谁都准，只守着的车永远打不死
    if (G.tick % 2 === 0 || !P.dodgeC) { const seen = G.bullets.filter(b => b.owner === k.id || b.age >= REACT); P.dodgeC = seen.length ? L.dodge(k, seen, HORIZON) : null; }
    if (P.dodgeC) { inp.move = P.dodgeC.move; inp.turn = P.dodgeC.turn; if (aimed === null || Math.abs(C.norm(aimed - k.a)) > 0.06) inp.fire = false; }
    // 反射二：卡墙了倒出来
    const st = P.stuck;
    if (st.back > 0) { st.back--; inp.move = -0.8; inp.turn = 1; }
    else if (inp.move) { if (G.t - st.t > 0.6) { if (C.dist(k.x, k.y, st.x, st.y) < 4) st.back = 20; st.x = k.x; st.y = k.y; st.t = G.t; } }
    else { st.x = k.x; st.y = k.y; st.t = G.t; }
    return inp;
  }
  function runRules(G, L, k, P, a, X, inp) {
    if (!a.pick || G.tick % 6 === 0) a.pick = a.rules.find(r => check(G, L, k, P, r.c, X)) || null;
    const d = a.pick && a.pick.d; if (!d) return;
    if (d.go) { const p = where(G, L, k, d.go.dir ? { cell: L.cellOf(k.x + d.go.dir[0] * CFG.cell * d.go.n, k.y + d.go.dir[1] * CFG.cell * d.go.n) } : d.go, X); if (p) { const g = L.goto(k, p[0], p[1]); inp.move = g.move; inp.turn = g.turn; } }
    if (d.orbit) { const c = where(G, L, k, d.orbit.around, X); if (c) { const ang = Math.atan2(k.y - c[1], k.x - c[0]) + d.orbit.dir * 0.7, x = C.clamp(c[0] + Math.cos(ang) * d.orbit.r, 30, G.S.w - 30), y = C.clamp(c[1] + Math.sin(ang) * d.orbit.r, 30, G.S.h - 30); const g = L.goto(k, x, y); inp.move = g.move; inp.turn = g.turn; } }
    if (d.move !== undefined) inp.move = d.move; if (d.turn !== undefined) inp.turn = d.turn;
    let ang = null; if (d.aim) { const f = X.foe(d.aim); if (f) ang = Math.atan2(f.y - k.y, f.x - k.x); } else if (d.aimA !== undefined) ang = d.aimA;
    if (ang !== null) { inp._aim = ang; if (!inp.move) inp.turn = turnTo(k, ang); }
    if (d.fire) inp.fire = ang === null || Math.abs(C.norm(ang - k.a)) < 0.08;
  }
  // look 里给本人看的：正在做 / 队里还剩 / 条件
  function status(P) {
    const out = [`正在做：${P.cur ? describe(P.cur) : '没事做，原地守（只躲不追）'}`];
    out.push(P.queue.length ? `队里还剩 ${P.queue.length} 个：${P.queue.slice(0, 6).map(describe).join('→')}${P.queue.length > 6 ? '…' : ''}` : '队里空了');
    if (P.conds.length) out.push('条件：' + P.conds.map(c => `${c.text}→${c.do.map(describe).join('→')}`).join('；'));
    if (P.watch) out.push('守着时炮口盯着：' + (P.watch.who ? W(P.watch.who) : Math.round(P.watch.ang * 180 / Math.PI) + ' 度'));
    return out.join('；');
  }
  // 旧的 drive 指令换成计划（兼容）
  function fromDrive(d) {
    if (d === null || d.stop) return { queue: [], replace: true };
    const q = []; if ('go' in d && d.go !== null) q.push({ goto: d.go }); if ('aim' in d && d.aim !== null) q.push({ aim: d.aim });
    if (d.fire && 'aim' in d && typeof d.aim === 'string') q.push({ fire_at: d.aim, max: d.fire === true ? 1 : +d.fire || 1 });
    return { queue: q, replace: true };
  }
  return { parse, give, clearAll, text, tick, status, describe, newPilot, fromDrive };
}
module.exports = { createPlanner, PLAN_HINT };
