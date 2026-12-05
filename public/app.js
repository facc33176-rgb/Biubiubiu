'use strict';
// Tankyard 的网页：下场打（浏览器里直接跑对局）、看擂台回放、看机器人。
(() => {
  const C = TankCore(), CFG = C.CFG, $ = s => document.querySelector(s), main = $('#main');
  const EMBED = window.TANK_EMBED || null;
  const SHARE = EMBED ? null : new URLSearchParams(location.search).get('r');   // 分享链接 ?r=对局号.签名：只看这一局      // 单文件版：机器人直接嵌在页面里，不连服务器
  const col = i => T.colors[i % T.colors.length];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = async p => { if (EMBED && EMBED.replay) { const mm = p.match(/rounds\/(\d+)$/); return mm ? EMBED.replay.rounds[mm[1]] : EMBED.replay.match; } const r = await fetch(SHARE && /^api\/matches\//.test(p) ? p + (p.includes('?') ? '&' : '?') + 'r=' + encodeURIComponent(SHARE) : p); if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || r.status); return r.headers.get('content-type').includes('json') ? r.json() : r.text(); };
  let stop = () => {};

  // ---------- 画面 ----------
  const PAD = 16;
  function fit(cv, S) { const dpr = Math.min(3, window.devicePixelRatio || 1), W = S.w + PAD * 2, H = S.h + PAD * 2; const cssW = cv.clientWidth || 360; cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssW * H / W * dpr); cv.style.height = cssW * H / W + 'px'; const g = cv.getContext('2d'); g.setTransform(cv.width / W, 0, 0, cv.width / W, 0, 0); g.translate(PAD, PAD); return g; }
  function sizeStage(stage, S, reserve) { const W = S.w + PAD * 2, H = S.h + PAD * 2, maxH = window.innerHeight - reserve, w = Math.min(1100, main.clientWidth - 20, maxH * W / H); stage.style.width = Math.max(220, w) + 'px'; }
  function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
  // 三套画风：霓虹（深色发光）、墨线（黑白细线）、纸感（最早那套）
  const THEMES = {
    neon: { name: '霓虹', dark: true, outer: '#070912', floor: '#0B0F1E', grid: 'rgba(120,150,255,.07)', wall: '#8FB4FF', wallGlow: '#4C7DFF', inset: 2.5, text: '#DCE6FF', stroke: 'rgba(7,9,18,.85)', bullet: '#FFF6C9', bulletGlow: '#FFC93C', tread: '#141A2E', bubble: 'rgba(20,26,46,.92)', bubbleText: '#fff', mini: 'rgba(20,26,46,.75)', miniLine: 'rgba(143,180,255,.5)', count: 'rgba(143,180,255,.25)', colors: ['#FF7A59', '#2BE3A3', '#A78BFF', '#3DD4FF', '#FFD23F', '#FF9CE0'], you: '#FF4D8D' },
    ink: { name: '墨线', outer: '#EDEBE6', floor: '#FAF9F6', dots: 'rgba(20,20,20,.13)', wall: '#141414', inset: 2, square: true, text: '#141414', stroke: 'rgba(250,249,246,.9)', bullet: '#141414', tread: '#141414', outline: '#141414', bubble: '#fff', bubbleText: '#141414', bubbleLine: '#141414', mini: 'rgba(255,255,255,.8)', miniLine: 'rgba(20,20,20,.4)', count: 'rgba(20,20,20,.16)', colors: ['#E4572E', '#1F9D74', '#6B4EE6', '#1E88D0', '#C99700', '#C2499B'], you: '#E0218A' },
    paper: { name: '纸感', outer: '#EFE6D6', floor: '#FFFBF3', check: '#F3EBDD', wall: '#1E1A2B', inset: 0, text: '#1E1A2B', stroke: 'rgba(255,251,243,.9)', bullet: '#1E1A2B', bulletDot: '#FFD23F', tread: '#2b2437', bubble: '#fff', bubbleText: '#1E1A2B', mini: 'rgba(255,255,255,.7)', miniLine: 'rgba(30,26,43,.35)', count: 'rgba(30,26,43,.2)', colors: ['#E67A5C', '#2FB58A', '#7B61FF', '#3DA5E8', '#E0A800', '#D66BB0'], you: '#FF5D8F' },
  };
  let T = THEMES.neon; const setTheme = k => { T = THEMES[k] || THEMES.neon; };
  try { setTheme(JSON.parse(localStorage.getItem('tank-setup') || '{}').theme); } catch (e) {}
  function drawTank(g, k) {
    g.save(); g.translate(k.x, k.y);
    if (!k.alive) { g.globalAlpha = T.dark ? .4 : .28; g.strokeStyle = T.dark ? '#5a6690' : '#8a8497'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(-10, -10); g.lineTo(10, 10); g.moveTo(10, -10); g.lineTo(-10, 10); g.stroke(); g.restore(); return; }
    if (!T.dark) { g.fillStyle = 'rgba(30,26,43,.13)'; g.beginPath(); g.ellipse(2, 5, 22, 20, 0, 0, 7); g.fill(); }
    g.rotate(k.a);
    if (T.dark) { g.shadowColor = k.color; g.shadowBlur = 22; }
    g.fillStyle = T.tread; rr(g, -20, -20, 40, 10, T.square ? 2 : 5); g.fill(); rr(g, -20, 10, 40, 10, T.square ? 2 : 5); g.fill();
    if (T.outline) { g.fillStyle = '#fff'; rr(g, -17, -15, 34, 30, 4); g.fill(); g.lineWidth = 3.5; g.strokeStyle = T.outline; g.stroke(); g.fillStyle = T.outline; rr(g, 2, -4, 27, 8, 2); g.fill(); g.fillStyle = k.color; g.beginPath(); g.arc(0, 0, 8.5, 0, 7); g.fill(); g.lineWidth = 3; g.stroke(); }
    else { g.fillStyle = k.color; rr(g, -17, -15, 34, 30, 9); g.fill(); g.shadowBlur = 0; g.fillStyle = T.dark ? '#0B0F1E' : '#2b2437'; rr(g, 2, -4.5, 27, 9, 4); g.fill(); if (T.dark) { g.strokeStyle = k.color; g.lineWidth = 2; g.stroke(); }
      g.fillStyle = T.dark ? '#0B0F1E' : 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(0, 0, 9.5, 0, 7); g.fill(); g.fillStyle = T.dark ? '#fff' : k.color; g.beginPath(); g.arc(0, 0, T.dark ? 4 : 5.5, 0, 7); g.fill(); }
    g.restore();
  }
  let BOX = null;
  function bubble(g, k, S, u) { if (!k.say) return; g.save(); g.translate(k.x, k.y); g.scale(u, u); g.translate(-k.x, -k.y); g.font = '800 17px -apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif'; const w = g.measureText(k.say).width + 22; let x = k.x - w / 2, y = k.y - 30 - 36 / u; if (BOX) { const lo = k.x + (BOX[0] + 8 - k.x) / u, hi = k.x + (BOX[2] - 8 - k.x) / u - w; if (hi > lo) x = Math.max(lo, Math.min(hi, x)); } if (k.y - (30 + 36 / u) * u < 4) y = k.y + 34 / u;
    g.fillStyle = T.bubble; if (!T.bubbleLine) { g.shadowColor = T.dark ? k.color : 'rgba(30,26,43,.2)'; g.shadowBlur = T.dark ? 14 : 10; g.shadowOffsetY = T.dark ? 0 : 3; } rr(g, x, y, w, 30, T.square ? 6 : 15); g.fill(); g.shadowColor = 'transparent'; if (T.bubbleLine) { g.lineWidth = 2.5; g.strokeStyle = T.bubbleLine; g.stroke(); } if (k.sayLive) { g.lineWidth = 2.5; g.strokeStyle = k.color; rr(g, x, y, w, 30, T.square ? 6 : 15); g.stroke(); } g.fillStyle = T.bubbleText; g.textBaseline = 'middle'; g.fillText(k.say, x + 11, y + 16); g.restore(); }
  function draw(g, sc) { const S = sc.S, v = sc.vis || [0, 0, S.w, S.h]; if (!sc.vis) { g.fillStyle = T.outer; g.fillRect(-PAD, -PAD, S.w + PAD * 2, S.h + PAD * 2); }
    g.fillStyle = T.floor; rr(g, -4, -4, S.w + 8, S.h + 8, T.square ? 0 : 10); g.fill();
    const c0 = Math.max(0, Math.floor(v[0] / S.cell)), c1 = Math.min(S.cols - 1, Math.floor(v[2] / S.cell)), r0 = Math.max(0, Math.floor(v[1] / S.cell)), r1 = Math.min(S.rows - 1, Math.floor(v[3] / S.cell));
    if (T.check) { g.fillStyle = T.check; for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) if ((c + r) % 2) g.fillRect(c * S.cell, r * S.cell, S.cell, S.cell); }
    if (T.grid) { g.strokeStyle = T.grid; g.lineWidth = 1.5; g.beginPath(); for (let c = c0; c <= c1 + 1; c++) { g.moveTo(c * S.cell, r0 * S.cell); g.lineTo(c * S.cell, (r1 + 1) * S.cell); } for (let r = r0; r <= r1 + 1; r++) { g.moveTo(c0 * S.cell, r * S.cell); g.lineTo((c1 + 1) * S.cell, r * S.cell); } g.stroke(); }
    if (T.dots) { g.fillStyle = T.dots; for (let c = c0; c <= c1 + 1; c++) for (let r = r0; r <= r1 + 1; r++) g.fillRect(c * S.cell - 2, r * S.cell - 2, 4, 4); }
    const ins = T.inset || 0; g.fillStyle = T.wall; if (T.wallGlow) { g.shadowColor = T.wallGlow; g.shadowBlur = 16; }
    for (const q of S.walls) { if (q[0] > v[2] || q[1] > v[3] || q[0] + q[2] < v[0] || q[1] + q[3] < v[1]) continue; const hz = q[2] > q[3]; if (T.square) g.fillRect(q[0] + (hz ? 0 : ins), q[1] + (hz ? ins : 0), q[2] - (hz ? 0 : ins * 2), q[3] - (hz ? ins * 2 : 0)); else { rr(g, q[0] + (hz ? 0 : ins), q[1] + (hz ? ins : 0), q[2] - (hz ? 0 : ins * 2), q[3] - (hz ? ins * 2 : 0), 5); g.fill(); } }
    g.shadowBlur = 0; g.shadowColor = 'transparent';
    const tm = sc.time || 0; for (const it of sc.items || []) { if (it.x < v[0] || it.x > v[2] || it.y < v[1] || it.y > v[3]) continue; const c = { triple: '#FFC93C', shield: '#3DD4FF', fast: '#2BE3A3' }[it.type], p = 1 + .12 * Math.sin(tm * 5 + it.id); g.save(); g.translate(it.x, it.y); g.scale(p, p); if (T.dark) { g.shadowColor = c; g.shadowBlur = 20; } g.fillStyle = T.dark ? 'rgba(11,15,30,.9)' : '#fff'; g.beginPath(); g.arc(0, 0, 17, 0, 7); g.fill(); g.lineWidth = 3.5; g.strokeStyle = c; g.stroke(); g.shadowBlur = 0; g.fillStyle = c; g.strokeStyle = c; g.lineCap = 'round';
      if (it.type === 'triple') { for (const dx of [-7, 0, 7]) { g.beginPath(); g.arc(dx, 0, 3, 0, 7); g.fill(); } } else if (it.type === 'shield') { g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 8, 0, 7); g.stroke(); } else { g.lineWidth = 3.5; for (const dx of [-5, 3]) { g.beginPath(); g.moveTo(dx - 3, -7); g.lineTo(dx + 4, 0); g.lineTo(dx - 3, 7); g.stroke(); } } g.restore(); }
    for (const k of sc.tanks) if (!k.alive && !k.gone) drawTank(g, k);
    for (const f of sc.fx) { const a = 1 - f.t / f.life; if (T.dark) { g.shadowColor = f.color; g.shadowBlur = 12; } if (f.kind === 'flash') { g.fillStyle = f.color; g.globalAlpha = a; g.beginPath(); g.arc(f.x, f.y, 9 + f.t * 160, 0, 7); g.fill(); } else if (f.kind === 'ring') { g.strokeStyle = f.color; g.globalAlpha = a; g.lineWidth = 6 * a + 1; g.beginPath(); g.arc(f.x, f.y, 10 + f.t * 140, 0, 7); g.stroke(); } else { g.fillStyle = f.color; g.globalAlpha = a; g.beginPath(); g.arc(f.x + f.vx * f.t, f.y + f.vy * f.t + 160 * f.t * f.t, f.r * a + 1, 0, 7); g.fill(); } g.globalAlpha = 1; g.shadowBlur = 0; }
    for (const b of sc.bullets) { const mine = sc.mine !== undefined && b.owner === sc.mine, oc = sc.colors && b.owner !== undefined ? sc.colors[b.owner] : null;
      if (T.dark && oc) { if (b.vx !== undefined) { const m = Math.hypot(b.vx, b.vy) || 1, L = mine ? 64 : 40, gr = g.createLinearGradient(b.x, b.y, b.x - b.vx / m * L, b.y - b.vy / m * L); g.globalAlpha = mine ? .95 : .7; gr.addColorStop(0, oc); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.strokeStyle = gr; g.lineWidth = mine ? 9 : 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - b.vx / m * L, b.y - b.vy / m * L); g.stroke(); g.globalAlpha = 1; }
        g.shadowColor = oc; g.shadowBlur = mine ? 22 : 12; g.fillStyle = mine ? '#fff' : oc; g.beginPath(); g.arc(b.x, b.y, mine ? 6.5 : 5, 0, 7); g.fill(); g.shadowBlur = 0; if (mine) { g.strokeStyle = oc; g.lineWidth = 2.5; g.beginPath(); g.arc(b.x, b.y, 10.5, 0, 7); g.stroke(); } continue; }
      if (oc) { g.fillStyle = mine ? '#fff' : oc; g.strokeStyle = mine ? oc : (T.line || '#1E1A2B'); g.lineWidth = mine ? 4 : 2; g.beginPath(); g.arc(b.x, b.y, mine ? 6.5 : 5, 0, 7); g.fill(); g.stroke(); if (mine) { g.lineWidth = 1.5; g.beginPath(); g.arc(b.x, b.y, 11, 0, 7); g.stroke(); } continue; }
      if (T.dark) { if (b.vx !== undefined) { const m = Math.hypot(b.vx, b.vy) || 1, gr = g.createLinearGradient(b.x, b.y, b.x - b.vx / m * 46, b.y - b.vy / m * 46); gr.addColorStop(0, 'rgba(255,201,60,.75)'); gr.addColorStop(1, 'rgba(255,201,60,0)'); g.strokeStyle = gr; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - b.vx / m * 46, b.y - b.vy / m * 46); g.stroke(); }
        g.shadowColor = T.bulletGlow; g.shadowBlur = 16; g.fillStyle = T.bullet; g.beginPath(); g.arc(b.x, b.y, 5.5, 0, 7); g.fill(); g.shadowBlur = 0; }
      else { if (!T.outline) { g.fillStyle = 'rgba(30,26,43,.16)'; g.beginPath(); g.arc(b.x + 1.5, b.y + 2.5, 6, 0, 7); g.fill(); } g.fillStyle = T.bullet; g.beginPath(); g.arc(b.x, b.y, 5.5, 0, 7); g.fill(); if (T.bulletDot) { g.fillStyle = T.bulletDot; g.beginPath(); g.arc(b.x - 1.5, b.y - 1.5, 2, 0, 7); g.fill(); } } }
    for (const k of sc.tanks) if (k.alive) { if (k.ghost && Math.floor(tm * 10) % 2) g.globalAlpha = .45; drawTank(g, k); g.globalAlpha = 1;
      if (k.shieldOn || k.ghost) { g.save(); g.strokeStyle = k.ghost ? '#fff' : '#3DD4FF'; g.lineWidth = 3; g.globalAlpha = .55 + .3 * Math.sin(tm * 8); if (T.dark) { g.shadowColor = '#3DD4FF'; g.shadowBlur = 14; } g.beginPath(); g.arc(k.x, k.y, 31, 0, 7); g.stroke(); g.restore(); }
      if (k.tripleOn) { g.fillStyle = '#FFC93C'; for (const da of [-.5, 0, .5]) { g.beginPath(); g.arc(k.x + Math.cos(k.a + da) * 36, k.y + Math.sin(k.a + da) * 36, 2.6, 0, 7); g.fill(); } }
      if (k.fastOn) { g.strokeStyle = '#2BE3A3'; g.lineWidth = 3; g.lineCap = 'round'; g.globalAlpha = .7; for (const o of [-9, 0, 9]) { const bx = k.x - Math.cos(k.a) * 30 - Math.sin(k.a) * o, by = k.y - Math.sin(k.a) * 30 + Math.cos(k.a) * o; g.beginPath(); g.moveTo(bx, by); g.lineTo(bx - Math.cos(k.a) * 14, by - Math.sin(k.a) * 14); g.stroke(); } g.globalAlpha = 1; } }
    const u = sc.unit || 1; g.font = '800 ' + 14 * u + 'px -apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif'; g.textAlign = 'center';
    for (const k of sc.tanks) if (k.alive) { g.lineWidth = 4 * u; g.strokeStyle = T.stroke; g.strokeText(k.name, k.x, k.y + 28 + 13 * u); g.fillStyle = T.text; g.fillText(k.name, k.x, k.y + 28 + 13 * u);  if (k.tag) { g.save(); g.font = g.font.replace(/([\d.]+)px/, (_, n) => (+n * .82) + 'px'); g.lineWidth = 3.5 * u; g.strokeStyle = T.stroke; g.strokeText(k.tag, k.x, k.y + 28 + 29 * u); g.fillStyle = k.tagGrey ? (T.dark ? 'rgba(220,230,255,.45)' : 'rgba(30,26,43,.42)') : k.color; g.fillText(k.tag, k.x, k.y + 28 + 29 * u); if (k.tag2) { const t2 = k.tag2.length > 14 ? k.tag2.slice(0, 13) + '…' : k.tag2; g.strokeText(t2, k.x, k.y + 28 + 43 * u); g.fillText(t2, k.x, k.y + 28 + 43 * u); } g.restore(); } }
    g.textAlign = 'left'; for (const k of sc.tanks) bubble(g, k, S, u);
    if (sc.note) { g.font = '900 64px -apple-system,"PingFang SC",sans-serif'; g.textAlign = 'center'; g.fillStyle = T.count; g.fillText(sc.note, S.w / 2, S.h / 2 + 20); g.textAlign = 'left'; }
  }
  function boom(fx, x, y, color) { fx.push({ kind: 'ring', x, y, t: 0, life: .5, color }); for (let i = 0; i < 16; i++) { const a = Math.random() * 7, v = 60 + Math.random() * 200; fx.push({ kind: 'dot', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, r: 4 + Math.random() * 6, t: 0, life: .5 + Math.random() * .4, color: i % 3 ? color : '#FFD23F' }); } }
  const tickFx = (fx, dt) => { for (let i = fx.length - 1; i >= 0; i--) { fx[i].t += dt; if (fx[i].t >= fx[i].life) fx.splice(i, 1); } };
  const hud = (el, items) => { el.innerHTML = items.map(k => `<span class="${k.alive === false ? 'dead' : ''}"><i style="background:${k.color}"></i>${esc(k.name)}${k.score !== undefined ? ` <em>${k.score}</em>` : ''}</span>`).join(''); };

  // ---------- 机器人在浏览器里跑 ----------
  function browserBot(code, S, make) { const lib = C.makeLib(S), world = { w: S.w, h: S.h, cell: S.cell, cols: S.cols, rows: S.rows, walls: S.walls }, mem = {}; let fn, strikes = 0; try { fn = make ? make() : new Function(code + '\n;return tick;')(); } catch (e) { fn = null; }
    return v => { if (!fn || strikes >= 5) return null; world.t = v.t; world.mode = v.mode; world.tanks = v.tanks; world.bullets = v.bullets; world.items = v.items; try { return fn(v.me, world, lib, mem) || null; } catch (e) { strikes++; return null; } }; }
  // ---------- 往电话报场面（12/3）：方位、谁离谁多远、岚那辆此刻的打算、听玩家的指令 ----------
  const DIR8 = ['右', '右下', '下', '左下', '左', '左上', '上', '右上'];
  const dir8 = (dx, dy) => DIR8[((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
  const whereOn = (x, y, S) => { const c = x < S.w / 3 ? 0 : x < S.w * 2 / 3 ? 1 : 2, r = y < S.h / 3 ? 0 : y < S.h * 2 / 3 ? 1 : 2; return [['左上角', '上边', '右上角'], ['左边', '正中间', '右边'], ['左下角', '下边', '右下角']][r][c]; };
  // bots/lan.js 每帧 tick 返回的 note:{state, why, target, …} → 一句人话
  const PLAN = { hunt: '找人', aim: '瞄准', face: '对枪', rush: '压上去（对面在换弹）', flank: '绕到侧面', unstick: '卡住了在倒车脱身', reload: '换弹' };
  const RWHY = { hide: '往它看不见的格子撤', cover: '找墙挡着', backoff: '往后退', hold: '贴脸顶着转炮口', watch: '原地盯着路口' };
  function planOf(n) { if (!n || typeof n !== 'object') return null; const st = String(n.state || ''); let text = PLAN[st] || ''; if (!text) return null; if (st === 'reload' && RWHY[n.why]) text += '，' + RWHY[n.why]; return { state: st, why: String(n.why || ''), target: String(n.target || '').slice(0, 24), text }; }
  // 指令 → 车头冒的那句（「收到，追 Opus-5.5」）和电话里看的说明
  function orderText(o, host) { if (o === null) return '放开打'; if (!o || typeof o !== 'object') return ''; const p = [];
    if (o.target) p.push((o.only ? '只打' : '追') + ' ' + o.target); if (o.follow) p.push('跟着 ' + o.follow); if (o.stance === 'flee') p.push('先躲着'); if (o.stance === 'stay') p.push('原地不动');
    if (o.fire === 'hold') p.push('不开炮'); if (Array.isArray(o.truce) && o.truce.length) p.push(o.truce.length === 1 && o.truce[0] === host ? '不打你' : '不打 ' + o.truce.join('、')); if (Number.isFinite(o.maxShots)) p.push('只开 ' + o.maxShots + ' 炮');
    return p.join('，'); }
  // 车上现在挂着的指令（core 里 k.orders 的形状）→ 能再下给 command 的形状
  const ordersBack = (k, G) => { const o = k.orders; if (!o || G.t > o.until) return null; const r = { ttl: Math.max(3, Math.round(o.until - G.t)) }; if (o.fire) r.fire = o.fire; if (o.stance) r.stance = o.stance; if (o.follow) r.follow = o.follow; if (o.target) { r.target = o.target; r.only = o.only; } if (o.truce.length) r.truce = o.truce.slice(); if (o.maxShots !== null) r.maxShots = Math.max(0, o.maxShots - o.shots); return r; };
  // 玩家说的名字 → 场上的车名：全名、去掉符号大小写后相同、包含（「o55」这类简称由主站那边先换成全名）
  const squash = s => String(s || '').toLowerCase().replace(/[\s\-_.·・()（）]/g, '');
  function pickName(want, names) { if (!want) return ''; if (names.includes(want)) return want; const w = squash(want); if (!w) return ''; const eq = names.filter(n => squash(n) === w); if (eq.length === 1) return eq[0]; const inc = names.filter(n => squash(n).includes(w) || w.includes(squash(n))); return inc.length === 1 ? inc[0] : ''; }

  // ---------- 下场 ----------
  const LEVELS = { easy: { name: '让着我', lag: 14, fire: .3, hold: 3 }, normal: { name: '正常打', lag: 6, fire: .65, hold: 2.2 }, hard: { name: '别留情', lag: 0, fire: 1, hold: 1.5 } };
  const SIZES = { one: { name: '一屏', cols: 13, rows: 6 }, big: { name: '大', cols: 34, rows: 20 }, huge: { name: '超大', cols: 60, rows: 36 } };
  // 默认只露这两辆，别的收进「更多车」（12/4 玩家定；车一辆不删）
  const FRONT = ['岚', '折线'];
  const splitBots = (bots, extra = []) => { const fr = [...FRONT, ...extra.filter(n => !FRONT.includes(n))], f = fr.map(n => bots.find(b => b.name === n)).filter(Boolean); return [f, bots.filter(b => !fr.includes(b.name))]; };
  const SUFFIX = ['', '二号', '三号', '四号', '五号', '六号', '七号', '八号'];
  // 预选（12/4 群里的「坦克」入口）：#/play?pick=岚,折线&watch=1&mode=duel&live=1&name=朋友
  // 只是把开局页先填好，玩家点「开打」才开；这次填的车排在前面（不被收进「更多车」）
  async function viewPlay(pre) {
    const bots = EMBED ? EMBED.bots : (await api('api/bots')).bots; let saved = {}; try { saved = JSON.parse(localStorage.getItem('tank-setup') || '{}'); } catch (e) {}
    // 点餐式选车：每个 AI 选几辆就上几辆。岚最多 1 辆（家里只有一个岚），别的每个最多 8 辆，总数最多 32；单挑每个最多 1 辆、最多五个
    const ONE_LAN = new Set(['岚']), MAXN = 8, TOTAL = 32, DUEL_MAX = 5, DEF = { '岚': 1, '折线': 1 }, PICKV = 2;
    const cap = (name, duel) => ONE_LAN.has(name) || duel ? 1 : MAXN;
    const known = c => { const o = {}; for (const b of bots) { const n = Math.max(0, Math.min(cap(b.name), Math.floor(+((c || {})[b.name]) || 0))); if (n) o[b.name] = n; } return o; };
    if (saved.pickv !== PICKV) { delete saved.counts; delete saved.picks; }   // 换了默认点餐，旧存的点法作废一次
    let counts = known(saved.counts);
    if (!Object.keys(counts).length && saved.picks && saved.picks.length) counts = known(Object.fromEntries(saved.picks.map(n => [n, 1])));
    if (!Object.keys(counts).length) counts = known(DEF);
    if (!Object.keys(counts).length) counts = known(Object.fromEntries(bots.slice(0, 3).map(b => [b.name, 1])));
    const state = { counts, level: saved.level || 'easy', name: saved.name || '我', size: SIZES[saved.size] ? saved.size : 'big', theme: THEMES[saved.theme] ? saved.theme : 'neon', mode: saved.mode === 'duel' ? 'duel' : 'brawl', mins: [2, 3, 5].includes(saved.mins) ? saved.mins : 3, live: !!saved.live, watch: !!saved.watch, wait: saved.wait === 'now' ? 'now' : 'wait', noShow: saved.noShow === 'auto' ? 'auto' : 'drop', pickv: PICKV };
    let moreOpen = false, preFront = [];
    if (pre && pre.get('pick')) { const want = pre.get('pick').split(',').map(x => x.trim()).filter(Boolean).slice(0, 5), c = known(Object.fromEntries(want.map(n => [n, 1])));
      if (Object.keys(c).length) { state.counts = c; preFront = Object.keys(c); }
      if (pre.has('watch')) state.watch = pre.get('watch') === '1'; if (pre.get('mode') === 'duel' || pre.get('mode') === 'brawl') state.mode = pre.get('mode'); if (pre.has('live')) state.live = pre.get('live') === '1';
      const nm = String(pre.get('name') || '').trim().slice(0, 8); if (nm) state.name = nm; }
    setTheme(state.theme); const save = () => { try { localStorage.setItem('tank-setup', JSON.stringify(state)); } catch (e) {} };
    const radio = (id, opts, cur) => `<div class="chips" id="${id}">${opts.map(([k, label, sub]) => `<label class="${String(cur) === String(k) ? 'on' : ''}"><input type="radio" name="${id}" value="${k}">${label}${sub ? `<small>${sub}</small>` : ''}</label>`).join('')}</div>`;
    const sumOf = c => Object.values(c).reduce((a, n) => a + n, 0);
    // 单挑模式下看到的数量：每个最多 1 辆、最多五个（不改玩家大乱斗点的数）
    const view = () => { if (state.mode === 'brawl') return state.counts; const o = {}; let k = 0; for (const b of bots) if (state.counts[b.name] && k < DUEL_MAX) { o[b.name] = 1; k++; } return o; };
    const need = () => state.watch ? 2 : 1;
    // 本人模式（12/4）：哪几辆有本人——岚，和朋友家 AI 写的车（作者不是自带/家里的模型）；每种只第一辆是本人座位
    const homeAuthor = a => !a || /^自带/.test(a);
    const carsOf = order => { const out = []; for (const b of bots) { const n = order[b.name] || 0; for (let i = 0; i < n && out.length < 8; i++) out.push({ bot: b.name, name: b.name + (SUFFIX[i] !== undefined ? SUFFIX[i] : i + 1), seat: i === 0 && (b.name === '岚' || !homeAuthor(b.author)) }); } return out; };
    const stepSeats = order => carsOf(order).filter(c => c.seat).map(c => c.name);
    async function openStep(order) {
      const cars = carsOf(order), btn = $('#go');
      if (!cars.some(c => c.seat)) { btn.textContent = '点的车里没有能请本人的'; return; }
      if (cars.length < 2) { btn.textContent = '至少两辆车'; return; }
      btn.disabled = true; btn.textContent = '开房间…';
      try { const r = await fetch('api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: true, host: state.name, mode: state.mode, cars, start: state.wait, noShow: state.noShow, maxTime: state.mins * 60 }) }); const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Error(j.error || r.status);
        try { sessionStorage.setItem('tank-own-' + j.id, JSON.stringify({ watch: j.watch, sig: j.sig })); } catch (e) {}
        location.hash = '#/room/' + j.id;
      } catch (e) { btn.disabled = false; btn.textContent = '本人模式没开成：' + e.message + '（还没开打，再点一次）'; }
    }
    function setup() { stop(); const brawl = state.mode === 'brawl', cur = view(), total = sumOf(cur), duel = !brawl, full = duel ? Object.keys(cur).length >= DUEL_MAX : total >= TOTAL, ok = total >= need();
      main.innerHTML = `<div class="setup"><h3>你叫什么</h3><input id="nm" maxlength="8" value="${esc(state.name)}" autocomplete="off"><h3>你要</h3>${radio('wt', [['play', '上场', '自己开一辆'], ['watch', '旁观', '看它们打，能缩放、换镜头']], state.watch ? 'watch' : 'play')}<h3>玩法</h3>${radio('md', [['brawl', '大乱斗', '死了重生，比击杀'], ['duel', '单挑', '一发出局']], state.mode)}
      <h3>${brawl ? '点几辆 AI' : '跟谁打（每个一辆，最多五个）'}</h3><div class="order" id="picks">${(() => { const row = b => { const n = cur[b.name] || 0, mx = cap(b.name, duel); return `<div class="row${n ? ' on' : ''}"><span class="nm">${esc(b.name)}${b.author ? `<small>${esc(b.author)}</small>` : ''}</span><button type="button" data-n="${esc(b.name)}" data-d="-1" ${n ? '' : 'disabled'} aria-label="少一辆">−</button><b>${n}</b><button type="button" data-n="${esc(b.name)}" data-d="1" ${n >= mx || full ? 'disabled' : ''} aria-label="多一辆">+</button></div>`; };
        const [front, rest] = splitBots(bots, preFront), picked = rest.reduce((a, b) => a + (cur[b.name] || 0), 0);
        return (front.map(row).join('') + (rest.length ? `<details class="more" id="more"${moreOpen ? ' open' : ''}><summary>更多车<small>${rest.length} 辆${picked ? ` · 点了 ${picked}` : ''}</small></summary><div class="order">${rest.map(row).join('')}</div></details>` : '')) || '<span class="hint">场上还没有机器人。</span>'; })()}</div>
      <div class="total${ok ? '' : ' short'}" id="total">一共 ${total} 辆${brawl ? `（最多 ${TOTAL}）` : ''}${ok ? '' : ` · ${state.watch ? '旁观至少点 2 辆' : '至少点 1 辆'}`}</div>
      ${brawl ? `<h3>打多久</h3>${radio('mn', [[2, '2 分钟'], [3, '3 分钟'], [5, '5 分钟']], state.mins)}` : ''}
      ${EMBED ? '' : `<h3>请本人上场</h3>${radio('lvv', [['off', '不用', '车自己打'], ['on', '请', '车里坐着真的它']], state.live ? 'on' : 'off')}${state.live && state.watch ? `<div class="hint" style="margin-top:-4px">本人模式：比赛在服务器上半速连续跑，不停下来等。车身只会躲炮弹、对准本人点名的目标；去哪、打谁、什么时候开炮全听车里的 AI 本人交的一串计划，车头上写着它正在做什么。地图固定一屏大。开打后会给一个链接，谁打开都看同一局、同一步。开局后去聊天里跟你的 AI 说一声「坦克房开了，进车」，它才会坐进来（本地没有自动叫醒）。${stepSeats(view()).length ? `<br>本人座位：${stepSeats(view()).map(esc).join('、')}；别的车是机器人自己开。` : '<br>点的车里没有能请本人的（你家 AI 交的车），开不了本人模式。'}</div><h3>等本人</h3>${radio('wtn', [['wait', '等到齐再开', '最多等 90 秒'], ['now', '先开', '没来的车先自己开']], state.wait)}${state.wait === 'wait' ? `<h3>等不到的那辆</h3>${radio('nsw', [['drop', '不开', '这辆不上场'], ['auto', '车自己开', '挂灰标']], state.noShow)}` : ''}` : `<div class="hint" style="margin-top:-4px">${state.live && !state.watch ? `你也上场（和「旁观」不一样）：比赛在你这台手机/电脑上全速跑。本人坐进车里隔几秒看一眼、说话、拿主意（放过你、追着谁打、停火），躲弹、瞄准、开车还是车身自己来。<br>选「旁观」才是本人模式：服务器上半速跑，车只听本人交的计划，大家看同一局。<br>开打前一样先等本人进车，车头挂「本人·名字」；没来的车写「本人没来，车自己在开」。${stepSeats(view()).length ? `<br>本人座位：${stepSeats(view()).map(esc).join('、')}；别的车是机器人自己开。` : '<br>点的车里没有本人座位（你家 AI 交的车），就不用等人。'}` : '打开后，连着坦克场的 AI 坐进自己的车里。旁观时是本人模式：车照本人交的计划开，大家看同一局。'}局里点 💬 可以跟它们说话。</div>${state.live && !state.watch && stepSeats(view()).length ? `<h3>等本人</h3>${radio('wtn', [['wait', '等到齐再开', '最多等 90 秒'], ['now', '先开', '没来的车先自己开']], state.wait)}${state.wait === 'wait' ? `<h3>等不到的那辆</h3>${radio('nsw', [['drop', '不开', '这辆不上场'], ['auto', '车自己开', '挂灰标']], state.noShow)}` : ''}` : ''}`}`}
      ${state.live && state.watch && !EMBED ? '' : `<h3>它们下手多重</h3>${radio('lv', Object.entries(LEVELS).map(([k, v]) => [k, v.name]), state.level)}`}
      <h3>画风</h3>${radio('th', Object.entries(THEMES).map(([k, v]) => [k, v.name]), state.theme)}
      ${state.live && state.watch && !EMBED ? '' : `<h3>地图多大</h3>${radio('sz', Object.entries(SIZES).map(([k, v]) => [k, v.name, v.cols + '×' + v.rows]), state.size)}`}
      <div class="hint">手机横过来拿：左半边按在哪，摇杆就出现在哪；右半边按住就是连发。电脑用方向键或 WASD 开车，空格、J 或按住鼠标左键开炮，Esc 退出（打字用的中文输入法开着时空格可能没反应，用 J 或鼠标）。<br>炮弹撞墙会反弹，自己的也会打到自己。一夹 5 发，打空了要换弹一秒半。地上发光的是道具：三连发、护盾、加速。</div>
      <button id="go">开打</button></div>`;
      if ($('#more')) $('#more').ontoggle = e => { moreOpen = e.target.open; };
      $('#picks').onclick = e => { const btn = e.target.closest('button[data-n]'); if (!btn || btn.disabled) return; const name = btn.dataset.n, d = +btn.dataset.d, c = { ...cur }, n = Math.max(0, Math.min(cap(name, duel), (c[name] || 0) + d));
        if (d > 0 && (duel ? Object.keys(c).length >= DUEL_MAX && !c[name] : sumOf(c) >= TOTAL)) return;
        if (duel) { const next = { ...state.counts }; if (n) next[name] = Math.max(1, next[name] || 0); else delete next[name]; state.counts = next; } else { if (n) c[name] = n; else delete c[name]; state.counts = c; }
        save(); const y = window.scrollY; setup(); window.scrollTo(0, y); };
      for (const [id, key, num] of [['md', 'mode'], ['lv', 'level'], ['sz', 'size'], ['th', 'theme'], ['mn', 'mins', 1]]) { const el = $('#' + id); if (el) el.onchange = e => { state[key] = num ? +e.target.value : e.target.value; if (key === 'theme') setTheme(state.theme); save(); setup(); }; }
      $('#wt').onchange = e => { state.watch = e.target.value === 'watch'; save(); setup(); };
      if ($('#lvv')) $('#lvv').onchange = e => { state.live = e.target.value === 'on'; save(); setup(); };
      if ($('#wtn')) $('#wtn').onchange = e => { state.wait = e.target.value; save(); setup(); };
      if ($('#nsw')) $('#nsw').onchange = e => { state.noShow = e.target.value; save(); setup(); };
      $('#nm').onchange = e => { state.name = e.target.value.trim().slice(0, 8) || '我'; save(); };
      if (!ok) $('#go').disabled = true;
      $('#go').onclick = async () => { state.name = $('#nm').value.trim().slice(0, 8) || '我'; const order = view(), names = bots.map(b => b.name).filter(n => order[n]); if (sumOf(order) < need()) return; save(); if (state.live && state.watch && !EMBED) return openStep(order); const codes = EMBED ? names.map(n => bots.find(b => b.name === n)) : await Promise.all(names.map(n => api('api/bots/' + encodeURIComponent(n)))); play(codes.map((c, i) => ({ ...c, name: names[i], qty: order[names[i]] }))); };
    }
    function play(brains) {
      main.innerHTML = '<div class="full" id="full"><canvas id="cv"></canvas><div class="hud over" id="hud"></div><div class="board" id="board"></div><button class="x" id="quit">✕</button><button class="x talk" id="talk" hidden>💬</button><div class="liveb" id="liveb" hidden></div><div class="stick float" id="stick"><i></i></div><div class="fire float" id="fire">开炮</div><div class="banner" id="banner" hidden></div></div>';
      const full = $('#full'); full.classList.toggle('dark', !!T.dark); full.style.background = T.outer; const cv = $('#cv'), stick = $('#stick'), knob = stick.firstElementChild, fb = $('#fire'), touch = 'ontouchstart' in window;
      const brawl = state.mode === 'brawl', L = LEVELS[state.level], SZ = SIZES[state.size];
      // 大乱斗：把选中的几种 AI 轮流排满；同一种 AI 一个颜色，各有各的名字和记忆
      const foes = []; if (brawl) { const ONE = new Set(['岚']), left = brains.map(b => ONE.has(b.name) ? Math.min(1, b.qty || 1) : Math.min(8, b.qty || 1)), used = {};
        // 点了几辆就几辆，几种 AI 轮流排进来（同一种一个颜色，多辆照加二号三号）；岚永远只有一辆
        for (let more = true; more && foes.length < 32;) { more = false; brains.forEach((b, bi) => { if (left[bi] <= 0 || foes.length >= 32) return; left[bi]--; more = true; const n = used[b.name] = (used[b.name] || 0) + 1; foes.push({ ...b, base: b.name, name: b.name + (SUFFIX[n - 1] !== undefined ? SUFFIX[n - 1] : n), color: col(bi) }); }); } } else { brains.forEach((b, i) => foes.push({ ...b, base: b.name, color: col(i) })); if (state.watch && foes.length === 1) foes.push({ ...brains[0], base: brains[0].name, name: brains[0].name + '二号', color: col(1) }); }
      const watching = !!state.watch; let wid = 1, zmul = 1, baseZoom = 1, fitAll = 1, free = false;
      const zoomBy = f => { zmul = Math.max(fitAll / baseZoom, Math.min(2.6 / baseZoom, zmul * f)); };
      const cycle = d => { const n = G.tanks.length; for (let i = 1; i < n; i++) { const id = ((wid - 1 + d * i) % (n - 1) + (n - 1)) % (n - 1) + 1; if (G.tanks[id].alive || brawl) { wid = id; return; } } };
      // 每种 AI 记得跟你以前打过几局、谁赢得多、你上局怎么没的（存在这个浏览器里）
      let RIV = {}; try { RIV = JSON.parse(localStorage.getItem('tank-rivals') || '{}'); } catch (e) {}
      const remember = () => { if (watching) return; const me = G.tanks[0], lastDeath = [...G.events].reverse().find(e => e.type === 'kill' && e.victim === 0); for (const b of brains) { const mine = G.tanks.filter((k, i) => i > 0 && foes[i - 1].base === b.name); if (!mine.length) continue; const r = RIV[b.name] || (RIV[b.name] = { games: 0, wins: 0, losses: 0, last: '' }); let res;
            if (brawl) { const best = Math.max(...mine.map(k => k.kills)); res = best > me.kills ? 'won' : best < me.kills ? 'lost' : 'draw'; } else res = G.winner === 0 ? 'lost' : mine.some(k => k.id === G.winner) ? 'won' : 'draw';
            r.games++; if (res === 'won') r.wins++; if (res === 'lost') r.losses++; r.last = lastDeath && lastDeath.self ? 'self' : res; } try { localStorage.setItem('tank-rivals', JSON.stringify(RIV)); } catch (e) {} };
      const mkPlayers = () => [{ name: state.name, color: T.you, human: true, spectator: watching }, ...foes.map(f => ({ name: f.name, color: f.color, voice: f.voice, rivals: RIV[f.base] ? { [state.name]: { ...RIV[f.base] } } : null }))]; let players = mkPlayers(); const score = players.map(() => 0);
      const input = { sx: 0, sy: 0, fire: false, keys: {} }; let sid = null, fid = null, ox = 0, oy = 0; const BUDGET = 5; const showA = []; let lastThink = [], dprCap = 3, slow = 0, avgDt = 16; let G, g, runners, queues, cache, fx = [], kick = [], raf = 0, last = 0, acc = 0, alive = true, shown = false, rot = false, FW = 0, FH = 0, dpr = 1, zoom = 1, follow = false, shake = 0, evi = 0, frameNo = 0; const cam = { x: 0, y: 0 };
      if (!touch || watching) { fb.hidden = true; stick.hidden = true; }
      function layout() { if (!G) return; const vw = innerWidth, vh = innerHeight; rot = touch && vh > vw; FW = rot ? vh : vw; FH = rot ? vw : vh; full.style.width = FW + 'px'; full.style.height = FH + 'px'; full.style.transform = rot ? 'translate(' + vw + 'px,0) rotate(90deg)' : '';
        const gw = G.S.w + PAD * 2, gh = G.S.h + PAD * 2, fitZ = Math.min(FW / gw, FH / gh); follow = state.size !== 'one'; zoom = follow ? Math.max(fitZ, Math.min(1.1, Math.max(.4, FH / 720))) : fitZ; baseZoom = zoom; fitAll = fitZ; zmul = Math.max(fitAll / baseZoom, zmul);
        dpr = Math.min(dprCap, window.devicePixelRatio || 1); cv.style.width = FW + 'px'; cv.style.height = FH + 'px'; cv.width = Math.round(FW * dpr); cv.height = Math.round(FH * dpr); g = cv.getContext('2d'); if (!follow) { cam.x = G.S.w / 2; cam.y = G.S.h / 2; } if (sid === null) home(); }
      const local = t => (rot ? { x: t.clientY, y: innerWidth - t.clientX } : { x: t.clientX, y: t.clientY });
      function begin() { lanK = G0lid(); players = mkPlayers(); G = C.createGame({ seed: Math.floor(Math.random() * 1e9), players, cols: SZ.cols, rows: SZ.rows, mode: state.mode, maxTime: brawl ? state.mins * 60 : (state.size === 'one' ? 120 : 900) }); G.tanks.forEach((k, i) => { k.color = players[i].color; });
        runners = foes.map(f => browserBot(f.code, G.S, f.make)); queues = foes.map(() => []); cache = foes.map(() => ({})); lastThink = []; fx = []; kick = players.map(() => 0); shown = false; evi = 0; shake = 0; $('#banner').hidden = true; layout(); tev({ type: 'start' }); for (const a of pendActs.splice(0)) { const k = G.tanks.find(x => x.name === a.seat); if (k) C.command(G, k.id, a); } if (!touch || watching) { let tip = $('#tip'); if (!tip) { tip = document.createElement('div'); tip.id = 'tip'; tip.className = 'tip'; full.appendChild(tip); } tip.textContent = watching ? (touch ? '旁观：点左右两边换一辆看 · 双指捏合放大缩小 · 拖动看别处' : '旁观：点左右两边或 ← → 换一辆 · 滚轮或 ↑ ↓ 放大缩小 · 按住拖动看别处 · T 说话 · Esc 退出') : 'WASD 或方向键开车 · 空格 / J / 按住鼠标开炮 · T 说话 · Esc 退出'; tip.hidden = false; setTimeout(() => { tip.hidden = true; }, 6000); } if (follow) { cam.x = G.tanks[0].x; cam.y = G.tanks[0].y; } }
      const post = (p, body) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.ok ? r.json() : Promise.reject(Error(r.status)));
      let room = null, sent = 0, syncT = 0, busy = false, liveNames = [], roomErr = 0, roomFail = '';
      // 状态标逐辆写全：「岚 ✓ 本人（主站）」「川 等待中」；开局 90 秒还没人进的写「没来」，进过又走的写「走开了」
      const liveSeats = seats => { const lb = $('#liveb'), late = G && G.t > 90; lb.innerHTML = '<span class="lbroom">房间 ' + esc(room) + ' · 本人在场</span>' + (seats.some(s => s.want) ? seats.filter(s => s.want || s.live || s.ever) : seats).map(s => '<span class="lbseat' + (s.live ? ' on' : '') + '"><b>' + esc(s.name) + '</b> ' + (s.live ? '✓ 本人' + (s.by ? '（' + esc(s.by.replace(/里?的岚$/, '') || s.by) + '）' : '') : s.state === 'out' ? '没来，没上场' : s.state === 'auto' ? '没来，车自己在开' : s.ever ? '走开了' : late ? '没来' : '等待中') + '</span>').join(''); };
      async function openRoom() { room = null; sent = 0; liveNames = []; if (!state.live || EMBED) return; $('#talk').hidden = false; const lb = $('#liveb'); lb.hidden = false; lb.textContent = '正在开房间…';
        try { room = (await post('api/rooms', { host: state.name, mode: state.mode, seats: foes.map(f => f.name), want: wantSeats, wait: state.wait !== 'now', noShow: state.noShow, cars: foes.map(f => ({ bot: f.base, name: f.name, seat: wantSeats.includes(f.name) })) })).id; roomErr = 0; lb.textContent = '房间 ' + room + ' · 还没人坐进来'; } catch (e) { room = null; roomFail = e.message || '没应答'; lb.textContent = '请本人没开成：' + roomFail; } }
      // 等本人（12/4）：勾了请本人、玩家自己也上场，开打前一样先停在等人页——每个本人座位「等本人进车… / ✓」，到齐就开，最多 90 秒；
      // 等不到的按玩家选的：不开（这辆不上场）/ 车自己开（车头挂灰标「本人没来，车自己在开」）。等的时候本人说的话先攒着，开打再上车头。
      // 本人座位：岚，和朋友家 AI 写的车（作者不是自带/家里的模型），每种只第一辆
      const allFoes = foes.slice(), wantSeats = (() => { const seen = new Set(); return allFoes.filter(f => { if (seen.has(f.base)) return false; seen.add(f.base); const b = bots.find(x => x.name === f.base); return f.base === '岚' || (b && !homeAuthor(b.author)); }).map(f => f.name); })();
      let waiting = false, waitTimer = 0, pendActs = [], absent = {}, seatInfo = {};
      function start() { clearTimeout(waitTimer); foes.splice(0, foes.length, ...allFoes); absent = {}; pendActs = []; seatInfo = {}; if (!state.live || EMBED) { room = null; return begin(); } waitRoom(); }
      async function waitRoom() { waiting = true; $('#banner').hidden = true; roomFail = ''; await openRoom(); if (!alive) return;
        let wp = $('#waitp'); if (!wp) { wp = document.createElement('div'); wp.id = 'waitp'; wp.className = 'banner waitp' + (T.dark ? ' dark' : ''); main.appendChild(wp); }
        // 开房没成：绝不悄悄当没请本人开打，停下来明说原因，玩家自己选再试 / 不请本人 / 换设置
        if (!room) { wp.hidden = false; wp.innerHTML = `<h2>请本人没开成</h2><p>原因：${esc(roomFail || '没应答')}</p><p class="sub">还没开打。车里现在没有本人。</p><div class="bar"><button id="wretry">再试一次</button><button class="ghost" id="wbots">不请本人，车自己打</button><button class="ghost" id="wback">换设置</button></div>`;
          $('#wretry').onclick = () => waitRoom(); $('#wbots').onclick = () => { wp.hidden = true; waiting = false; $('#liveb').hidden = true; begin(); }; $('#wback').onclick = () => setup(); return; }
        if (!wantSeats.length || state.wait === 'now') { waiting = false; return begin(); }
        wp.hidden = false;
        const t0 = Date.now(), MAX = 90e3; let seats = [], done = false;
        const go = () => { if (done) return; done = true; clearTimeout(waitTimer); const inn = new Set(seats.filter(x => x.live).map(x => x.name)), miss = wantSeats.filter(n => !inn.has(n));
          let mode = state.noShow === 'auto' ? 'auto' : 'out'; if (mode === 'out' && allFoes.filter(f => !miss.includes(f.name)).length < (state.watch ? 2 : 1)) mode = 'auto';
          for (const n of miss) absent[n] = mode; if (mode === 'out') foes.splice(0, foes.length, ...allFoes.filter(f => !miss.includes(f.name)));
          wp.hidden = true; waiting = false; begin(); sync(); };
        const draw = left => { const by = Object.fromEntries(seats.map(x => [x.name, x])), all = wantSeats.every(n => by[n] && by[n].live);
          wp.innerHTML = `<h2>${all ? '到齐了，开打' : '等本人进车…'}</h2><p>房间 ${esc(room)} · 还能等 ${Math.ceil(left / 1000)} 秒</p><ul class="seats">${wantSeats.map(n => { const x = by[n] || {}; return `<li class="${x.live ? 'on' : ''}"><b>${esc(n)}</b>${x.live ? `✓ 本人进车了${x.by ? `（${esc(x.by)}）` : ''}` : '等本人进车…'}</li>`; }).join('')}</ul><p class="sub">${state.noShow === 'auto' ? '90 秒还没来的，车自己开，车头挂灰标「本人没来，车自己在开」。' : '90 秒还没来的，这辆不上场。'}别的车是机器人自己开。</p><div class="bar"><button id="wgo">不等了，现在开打</button><button class="ghost" id="wback">换设置</button></div>`;
          $('#wgo').onclick = go; $('#wback').onclick = () => { done = true; clearTimeout(waitTimer); setup(); }; };
        const tick = async () => { if (!alive || done) return; const left = Math.max(0, MAX - (Date.now() - t0));
          try { const r = await post('api/rooms/' + room + '/state', { t: 0, left: 0, over: false, phase: 'waiting', waitLeft: Math.round(left / 1000), tanks: [], events: [] }); roomErr = 0; seats = r.seats || []; for (const a of r.acts || []) pendActs.push(a); } catch (e) { if (++roomErr > 6) { $('#liveb').textContent = '房间断了，车自己打'; room = null; return go(); } }
          if (!alive || done) return; draw(left); if (wantSeats.every(n => seats.some(x => x.name === n && x.live))) { waitTimer = setTimeout(go, 800); return; } if (left <= 0) return go(); waitTimer = setTimeout(tick, 1000); };
        draw(MAX); tick(); }
      // 车头标：本人在 →「本人·名字」+ 谁（聊天里的岚 / 朋友…）；本人座位没人 → 灰「本人没来，车自己在开」/「本人走开了，车自己在开」
      const tagOf = k => { const x = seatInfo[k.name]; if (!x || k.id === 0) return null; if (x.live) return { tag: '本人·' + k.name, tag2: x.by || '', tagGrey: false }; if (!x.want && !x.ever) return null; return { tag: x.ever ? '本人走开了，车自己在开' : '本人没来，车自己在开', tag2: '', tagGrey: true }; };
      async function sync(final) { if (!room || busy) return; busy = true; const nm = id => G.tanks[id] ? G.tanks[id].name : '', ev = [];
        for (; sent < G.events.length; sent++) { const e = G.events[sent]; if (e.type === 'kill') ev.push({ t: e.t, type: 'kill', self: e.self, killer: nm(e.killer), victim: nm(e.victim), bounces: e.bounces }); else if (e.type === 'say' && (e.live || e.who === 0)) ev.push({ t: e.t, type: 'say', who: nm(e.who), human: e.who === 0, text: e.text }); else if (e.type === 'end') ev.push({ t: e.t, type: 'end', text: brawl ? '击杀最多的是 ' + G.tanks.slice().sort((a, b) => b.kills - a.kills)[0].name : (e.winner === null || e.winner === undefined ? '平局' : nm(e.winner) + ' 赢了') }); }
        const lib = G._lib || (G._lib = C.makeLib(G.S)), near = {}; for (const n of liveNames) { const k = G.tanks.find(x => x.name === n); if (!k || !k.alive) continue; near[n] = G.tanks.filter(x => x.alive && x.id !== k.id).map(x => ({ name: x.name, human: x.id === 0, d: lib.dist(k.x, k.y, x.x, x.y), see: !lib.blocked(k.x, k.y, x.x, x.y) })).sort((a, b) => a.d - b.d).slice(0, 5); }
        try { const r = await post('api/rooms/' + room + '/state', { phase: 'playing', absent, t: G.t, left: Math.max(0, G.maxTime - G.t), over: !!final, tanks: G.tanks.filter(k => !k.spectator).map(k => ({ name: k.name, human: k.id === 0, alive: k.alive, kills: k.kills, deaths: k.deaths })), near, events: ev }); roomErr = 0;
          liveNames = r.live || []; seatInfo = Object.fromEntries((r.seats || []).map(x => [x.name, x])); G.tanks.forEach(k => { k.live = liveNames.includes(k.name); }); for (const a of r.acts || []) { const k = G.tanks.find(x => x.name === a.seat); if (k && !G.over) C.command(G, k.id, a); }
          liveSeats(r.seats || foes.map(f => ({ name: f.name, live: liveNames.includes(f.name) }))); } catch (e) { if (++roomErr > 6) { $('#liveb').textContent = '房间断了，车自己打'; room = null; } } busy = false; }
      const talk = () => { const s = prompt('对它们说点什么（场上的车都听得见）'); last = performance.now(); if (s && s.trim() && G) C.command(G, 0, { say: s }); };
      $('#talk').onclick = talk;
      function human() { if (watching) return {}; const me = G.tanks[0]; let move = 0, turn = 0; const k = input.keys;
        if (k.up || k.down || k.left || k.right) { move = (k.up ? 1 : 0) - (k.down ? 1 : 0); turn = (k.right ? 1 : 0) - (k.left ? 1 : 0); }
        else { const m = Math.hypot(input.sx, input.sy); if (m > .22) { const diff = C.norm(Math.atan2(input.sy, input.sx) - me.a); turn = C.clamp(diff * 4.5, -1, 1); move = Math.abs(diff) < 1.0 ? Math.min(1, m * 1.15) : 0; } }
        tw = move !== 0; return { move, turn, fire: input.fire || k.fire }; }
      const onScreen = (x, y, m) => Math.abs(x - cam.x) < FW / 2 / zoom + m && Math.abs(y - cam.y) < FH / 2 / zoom + m;
      // 被嵌在别的页面里（主站电话里一起打）：只把玩家这边有意义的事往外报 {type:'tank-event'}，不报每一帧。
      // kind：start 开局 / died 被打掉 / selfkill 被自己的弹打掉 / kill 玩家打掉了谁 / empty 弹夹打空 / stuck 想走走不动 / end 结束
      const EMBEDDED = window.parent !== window, TQ = { empty: 15, stuck: 25, other: 5 }, tLast = {}; let tw = false, tpos = null;
      // 同归于尽只认一种：同一帧里两辆车互相打掉（两条 kill 事件时间相同、凶手和受害者互换）。报一次，第二条跳过
      const mutualOf = e => (e.type === 'kill' && !e.self ? G.events.find(x => x !== e && x.type === 'kill' && !x.self && x.t === e.t && x.victim === e.killer && x.killer === e.victim) : null), mutDone = new Set();
      const tsnap = () => { const me = G.tanks[0], rank = G.tanks.filter(k => !k.spectator).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths); return { mode: brawl ? 'brawl' : 'duel', watching, name: me.name, players: G.tanks.filter(k => !k.spectator).length, alive: G.tanks.filter(k => k.alive && !k.spectator).length, kills: me.kills, deaths: me.deaths, rank: watching ? 0 : rank.indexOf(me) + 1, ammo: me.ammo, reloading: me.clipT > 0, left: Math.max(0, Math.round(G.maxTime - G.t)), t: Math.round(G.t) }; };
      const tsend = (kind, extra) => { if (!EMBEDDED || !G) return; if (TQ[kind]) { if (G.t - (tLast[kind] ?? -99) < TQ[kind]) return; tLast[kind] = G.t; } try { window.parent.postMessage({ type: 'tank-event', kind, ...tsnap(), ...extra }, location.origin); } catch (e) {} };
      const tev = e => { if (!EMBEDDED) return; const nm = id => (G.tanks[id] ? G.tanks[id].name : '');
        if (e.type === 'kill') { const m = mutualOf(e); if (m && mutDone.has(m)) return; if (m) { mutDone.add(e); e = { ...e, both: true }; } }
        if (e.type === 'start') { mutDone.clear(); pl.key = ''; pl.pend = ''; pl.trail = []; pl.cur = null; pl.pos = null; if (watching) { wNear.clear(); for (const k in wMove) delete wMove[k]; for (const k in wLast) delete wLast[k]; wCam = -1; wPend = -1; } tsend('start', { foes: [...new Set(foes.map(f => f.base))].slice(0, 8), ...(watching ? { cam: nm(wid), lan: lid > 0 } : {}) }); return; }
        if (watching) return wev(e, nm);
        if (e.type === 'end') { const r = tsnap(); tsend('end', { won: brawl ? r.rank === 1 : G.winner === 0, winner: brawl ? '' : G.winner === null || G.winner === undefined ? '' : nm(G.winner) }); }
        else if (e.type === 'kill' && !watching && (e.victim === 0 || (e.both && e.killer === 0))) tsend(e.self ? 'selfkill' : 'died', { by: e.self ? '' : nm(e.victim === 0 ? e.killer : e.victim), bounces: e.bounces || 0, respawn: brawl, ...(e.both ? { both: true } : {}) });
        else if (e.type === 'kill' && !watching && e.killer === 0 && !e.self) tsend('kill', { victim: nm(e.victim), bounces: e.bounces || 0, streak: G.tanks[0].streak || 0 });
        else if (e.type === 'kill' && !watching && e.victim !== 0) tsend('other', { by: e.self ? '' : nm(e.killer), victim: nm(e.victim), self: !!e.self, bounces: e.bounces || 0, ...(e.both ? { both: true } : {}) }); };
      // 旁观（12/3）：玩家看我们打时，跟着「岚」那辆（lid）和玩家镜头对着的那辆（wid）报：谁打了谁、躲过一发、挡掉一发、换弹、追谁/往后撤、说了什么、谁赢。
      // kind 都以 w- 开头；who 是那辆车，lan:true 表示是岚那辆，cam:true 表示玩家镜头正对着它。别的车之间的击杀 6 秒最多报一件。
      const lid = watching ? G0lid() : -1; function G0lid() { const i = foes.findIndex(f => f.base === '岚'); return i >= 0 ? i + 1 : -1; }
      const WQ = { 'w-other': 6, 'w-cam': 1.5 }, wLast = {}, wNear = new Map(), wMove = {}; let wCam = -1, wCamAt = 0, wPend = -1;
      const focus = id => id > 0 && (id === lid || id === wid);
      const ftag = id => ({ who: G.tanks[id] ? G.tanks[id].name : '', lan: id === lid, cam: id === wid });
      const wsend = (kind, id, extra, gap) => { const key = kind + ':' + id, q = gap ?? WQ[kind]; if (q) { if (G.t - (wLast[key] ?? -99) < q) return; wLast[key] = G.t; } tsend(kind, { ...ftag(id), ...wsnap(), ...extra }); };
      // 旁观时附上岚那辆（没有岚就用镜头那辆）的近况，电话里问「刚才为什么这么走」时有东西可答
      const wsnap = () => { const id = lid > 0 ? lid : wid, k = G.tanks[id]; if (!k) return {}; const rank = G.tanks.filter(t => !t.spectator).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths), m = wMove[id] || {};
        return { f: { name: k.name, alive: k.alive, kills: k.kills, deaths: k.deaths, rank: rank.indexOf(k) + 1, ammo: k.ammo, reloading: k.clipT > 0, doing: m.doing || '', target: m.target || '', dist: m.dist ?? -1, trail: (m.trail || []).slice(-5) }, camName: G.tanks[wid] ? G.tanks[wid].name : '' }; };
      function wev(e, nm) {
        if (e.type === 'end') { const rank = G.tanks.filter(t => !t.spectator).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths); tsend('end', { winner: brawl ? (G.winner === null || G.winner === undefined ? '' : nm(G.winner)) || (rank[0] ? rank[0].name : '') : G.winner === null || G.winner === undefined ? '' : nm(G.winner), lanRank: lid > 0 ? rank.indexOf(G.tanks[lid]) + 1 : 0, lanWon: lid > 0 && G.winner === lid, ...wsnap() }); return; }
        if (e.type === 'kill') { wNear.forEach((v, b) => { if (v.id === e.victim) wNear.delete(b); });
          const bo = e.both ? { both: true } : {};
          if (e.both && focus(e.killer) && !focus(e.victim)) wsend('w-died', e.killer, { by: nm(e.victim), bounces: e.bounces || 0, ...bo }, 0);
          else if (focus(e.victim)) wsend(e.self ? 'w-selfkill' : 'w-died', e.victim, { by: e.self ? '' : nm(e.killer), bounces: e.bounces || 0, ...bo }, 0);
          else if (focus(e.killer)) wsend('w-kill', e.killer, { victim: nm(e.victim), bounces: e.bounces || 0, streak: G.tanks[e.killer].streak || 0 }, 0);
          else wsend('w-other', 0, { who: '', lan: false, cam: false, by: e.self ? '' : nm(e.killer), victim: nm(e.victim), self: !!e.self, bounces: e.bounces || 0, ...bo }); return; }
        if (e.type === 'block' && focus(e.who)) wsend('w-block', e.who, {}, 4);
        else if (e.type === 'say' && e.who === lid && e.text) wsend('w-say', e.who, { text: String(e.text).slice(0, 40), live: !!e.live }, 3);
        else if (e.type === 'pickup' && focus(e.who)) wsend('w-pickup', e.who, { item: { triple: '三连发', shield: '护盾', fast: '加速' }[e.item] || '' }, 4); }
      // 每帧：子弹擦着岚/镜头那辆过去又没打中 = 躲过一发
      const wbullets = () => { if (!watching) return; const R = CFG.tankR + 22; for (const b of G.bullets) for (const id of [lid, wid]) { if (!focus(id) || b.owner === id || wNear.has(b.id)) continue; const k = G.tanks[id]; if (k.alive && k.spawnT <= 0 && Math.hypot(b.x - k.x, b.y - k.y) < R) wNear.set(b.id, { id, owner: b.owner }); }
        wNear.forEach((n, bid) => { const b = G.bullets.find(x => x.id === bid), k = G.tanks[n.id]; if (!k.alive) { wNear.delete(bid); return; } if (!b || Math.hypot(b.x - k.x, b.y - k.y) > CFG.tankR + 70) { wNear.delete(bid); wsend('w-dodge', n.id, { from: G.tanks[n.owner] ? G.tanks[n.owner].name : '' }, 8); } }); };
      // 一秒看一次：离最近的敌人在拉近（追）还是拉远（撤）、停着、换弹；变了才报 w-move（不叫我开口，只攒着）
      const wlook = () => { if (!EMBEDDED || !watching || G.over) return;
        if (wCam === -1) wCam = wid; else if (wid !== wCam) { if (wPend !== wid) { wPend = wid; wCamAt = G.t; } else if (G.t - wCamAt >= 1) { wCam = wid; wPend = -1; wsend('w-cam', wid, {}); } } else wPend = -1;
        for (const id of new Set([lid, wid])) { if (!focus(id)) continue; const k = G.tanks[id], m = wMove[id] || (wMove[id] = { trail: [] }); if (!k.alive) { m.prev = null; m.doing = '死了等重生'; continue; }
          let near = null, nd = 1e9; for (const o of G.tanks) { if (o.id === id || !o.alive || o.spectator) continue; const d = Math.hypot(o.x - k.x, o.y - k.y); if (d < nd) { nd = d; near = o; } }
          let doing = k.clipT > 0 ? '换弹' : 'roam'; const p = m.prev;
          if (p && near && p.tid === near.id) { const dd = nd - p.d, mv = Math.hypot(k.x - p.x, k.y - p.y); if (doing === 'roam') doing = mv < 12 ? '停着' : dd < -30 ? '追' : dd > 30 ? '撤' : '转悠'; else if (dd > 30) doing = '边换弹边撤'; }
          else if (doing === 'roam') doing = '转悠';
          m.prev = near ? { tid: near.id, d: nd, x: k.x, y: k.y } : null; m.dist = near ? Math.round(nd) : -1; const tgt = near ? near.name : '';
          if (doing === '换弹' && m.doing !== '换弹' && m.doing !== '边换弹边撤') wsend('w-reload', id, { near: tgt, dist: m.dist }, 10);
          const step = doing + (doing === '追' || doing === '撤' || doing === '边换弹边撤' ? ' ' + tgt : '');
          if (doing === m.doing && tgt === m.target) { m.same = (m.same || 0) + 1; if (m.same === 2 && m.trail[m.trail.length - 1] !== step) { m.trail.push(step); if (m.trail.length > 6) m.trail.shift(); if (doing === '追' && nd < 420) wsend('w-chase', id, { target: tgt, dist: m.dist }, 12); else if (doing !== '换弹') wsend('w-move', id, { doing, target: tgt, dist: m.dist }, 3); } }
          else m.same = 0;
          m.doing = doing; m.target = tgt; } };
      // 岚那辆（玩家自己打和旁观都算）：半秒看一次 bots/lan.js 的 note，连着两次一样才算换了打算，报 w-plan（不叫我开口）
      let lanK = G0lid(); const pl = { key: '', pend: '', trail: [], cur: null, pos: null, dir: '', sent: -99 };
      const plook = () => { if (!EMBEDDED || lanK < 0 || G.over) return; const k = G.tanks[lanK]; if (!k.alive) { pl.key = ''; pl.pos = null; pl.dir = ''; return; }
        if (!pl.pos) pl.pos = { x: k.x, y: k.y, t: G.t }; else if (G.t - pl.pos.t >= 0.9) { const dx = k.x - pl.pos.x, dy = k.y - pl.pos.y; pl.dir = Math.hypot(dx, dy) > 25 ? dir8(dx, dy) : ''; pl.pos = { x: k.x, y: k.y, t: G.t }; }
        const p = planOf((cache[lanK - 1] || {}).note); if (!p) return; const key = p.state + '/' + p.why + '/' + p.target;
        if (key === pl.key) return; if (pl.pend !== key) { pl.pend = key; return; } if (G.t - pl.sent < 1.5) return;
        pl.key = key; pl.pend = ''; pl.sent = G.t; pl.cur = { ...p, dir: pl.dir, t: G.t }; pl.trail.push(pl.cur); if (pl.trail.length > 6) pl.trail.shift();
        tsend('w-plan', { who: k.name, lan: true, cam: watching && lanK === wid, plan: p.text, target: p.target, dir: pl.dir, ...(watching ? wsnap() : {}) }); };
      const planLine = q => `${Math.round(G.t - q.t)} 秒前 ${q.text}${q.target ? '（盯着「' + q.target + '」）' : ''}${q.dir ? '，车往' + q.dir + '走' : ''}`;
      // 场面快照：2.5 秒一张，只进电话上下文（tank-feed 只留最新一张），不叫我开口
      let sceneAt = -99;
      const sceneOf = () => { const S = G.S, live = G.tanks.filter(t => !t.spectator);
        const one = k => { if (!k) return null; if (!k.alive) return { name: k.name, dead: true }; let o = null, d = 1e9; for (const t of live) { if (t === k || !t.alive) continue; const dd = Math.hypot(t.x - k.x, t.y - k.y); if (dd < d) { d = dd; o = t; } }
          return { name: k.name, where: whereOn(k.x, k.y, S), ammo: k.ammo, reloading: k.clipT > 0, ...(o ? { near: o.name, nearCells: Math.max(1, Math.round(d / S.cell)), nearDir: dir8(o.x - k.x, o.y - k.y) } : {}) }; };
        const lk = lanK > 0 ? G.tanks[lanK] : null, lo = lk ? ordersBack(lk, G) : null;
        return { names: live.map(t => t.name), alive: live.filter(t => t.alive).map(t => t.name), reloading: live.filter(t => t.alive && t.clipT > 0).map(t => t.name),
          lan: lk ? { ...one(lk), plan: lk.alive && pl.cur ? pl.cur.text : '', planTarget: lk.alive && pl.cur ? pl.cur.target : '', dir: lk.alive ? pl.dir : '', trail: pl.trail.slice(-5).map(planLine), orders: lo ? orderText(lo, state.name) + `（还剩 ${lo.ttl} 秒）` : '' } : null,
          her: watching ? null : one(G.tanks[0]), cam: watching && wid !== lanK ? one(G.tanks[wid]) : null, host: state.name }; };
      const tscene = () => { if (!EMBEDDED || G.over || G.t - sceneAt < 2.5) return; sceneAt = G.t; tsend('scene', { scene: sceneOf() }); };
      // 电话里玩家叫我开车：主站 postMessage {type:'tank-order', seat:'岚', orders, merge?}，照 core 的 command 下给那辆车，车头冒一句「收到，…」
      function order(d) { const names = G.tanks.filter(t => !t.spectator).map(t => t.name), seatN = pickName(String(d.seat || '岚'), names), k = seatN ? G.tanks.find(t => t.name === seatN && !t.spectator) : null;
        const reply = x => { try { window.parent.postMessage({ type: 'tank-order-done', ...x }, location.origin); } catch (e) {} };
        if (!k || k.id === 0) return reply({ ok: false, why: '场上没有「' + String(d.seat || '岚').slice(0, 16) + '」那辆车' });
        let o = d.orders === null ? null : d.orders && typeof d.orders === 'object' ? { ...d.orders } : undefined; if (o === undefined) return reply({ ok: false, why: '指令看不懂' });
        const miss = [];
        if (o) { for (const f of ['target', 'follow']) if (o[f]) { const n = pickName(String(o[f]), names); if (n && n !== k.name) o[f] = n; else { miss.push(String(o[f]).slice(0, 16)); delete o[f]; } }
          if (Array.isArray(o.truce)) o.truce = o.truce.map(x => pickName(String(x), names) || (String(x) === state.name ? state.name : '')).filter(Boolean);
          // 只加限制（不开炮/只开几炮/不打谁）就叠在原来那条上，不把「追谁」冲掉
          const cur = ordersBack(k, G); if (cur && !o.target && !o.follow && !o.stance) o = { ...cur, ...o, truce: [...new Set([...(cur.truce || []), ...(o.truce || [])])] };
          if (!Object.keys(o).some(x => ['target', 'follow', 'stance', 'fire', 'truce', 'maxShots'].includes(x) && o[x] !== undefined && !(Array.isArray(o[x]) && !o[x].length))) return reply({ ok: false, why: miss.length ? '场上没有「' + miss.join('、') + '」' : '指令是空的' }); }
        const ack = '收到，' + orderText(o, state.name); C.command(G, k.id, { orders: o, ...(d.quiet ? {} : { say: ack.slice(0, 28) }) });
        reply({ ok: true, seat: k.name, ack, miss }); tsend('w-order', { who: k.name, lan: k.id === lanK, cam: watching && k.id === wid, text: orderText(o, state.name), miss: miss.join('、') }); sceneAt = -99; }
      // 半秒看一次：弹夹打空、按着走却 3 秒没挪窝（卡墙角）
      const twatch = () => { if (!EMBEDDED || watching || G.over) return; const me = G.tanks[0]; if (!me.alive) { tpos = null; return; }
        if (me.ammo === 0 && me.clipT > 0) tsend('empty');
        if (!tw) { tpos = null; return; } if (!tpos) { tpos = { x: me.x, y: me.y, t: G.t }; return; }
        if (Math.hypot(me.x - tpos.x, me.y - tpos.y) > 24) tpos = { x: me.x, y: me.y, t: G.t }; else if (G.t - tpos.t > 3) { tsend('stuck', { secs: Math.round(G.t - tpos.t) }); tpos = { x: me.x, y: me.y, t: G.t }; } };
      function events() { for (; evi < G.events.length; evi++) { const e = G.events[evi]; tev(e);
          if (e.type === 'kill') { const c = players[e.victim].color; if (onScreen(e.x, e.y, 80)) boom(fx, e.x, e.y, c); if (e.victim === 0) { shake = 18; if (navigator.vibrate) navigator.vibrate(140); } else if (onScreen(e.x, e.y, 0)) shake = Math.max(shake, e.killer === 0 ? 9 : 5); }
          else if (e.type === 'fire') { kick[e.who] = .1; if (onScreen(e.x, e.y, 20)) fx.push({ kind: 'flash', x: e.x, y: e.y, t: 0, life: .09, color: '#FFE9A8' }); if (e.who === 0) shake = Math.max(shake, 2.2); }
          else if (e.type === 'pickup' || e.type === 'spawn' || e.type === 'block') { if (onScreen(e.x, e.y, 60)) fx.push({ kind: 'ring', x: e.x, y: e.y, t: 0, life: .45, color: e.type === 'block' ? '#3DD4FF' : e.type === 'spawn' ? players[e.who].color : '#FFD23F' }); } }
        while (G.sparks.length) { const [x, y] = G.sparks.pop(); if (!onScreen(x, y, 10)) continue; for (let i = 0; i < 4; i++) { const a = Math.random() * 7, v = 50 + Math.random() * 130; fx.push({ kind: 'dot', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, r: 2.4, t: 0, life: .18 + Math.random() * .16, color: T.dark ? '#FFE9A8' : '#E6683C' }); } } }
      function frame(ts) { if (!alive) return; raf = requestAnimationFrame(frame); if (waiting || !G) { last = ts; acc = 0; return; } const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts; acc += dt; frameNo++; const frameT0 = performance.now(); if (dt > 0) { avgDt = avgDt * .95 + dt * 1000 * .05; if (avgDt > 24 && dprCap > 1) { if (++slow > 120) { slow = 0; avgDt = 16; dprCap = Math.max(1, Math.min(dprCap, window.devicePixelRatio || 1) - .5); layout(); } } else slow = 0; }
        while (acc >= CFG.dt) { acc -= CFG.dt; if (!G.over) { const inputs = { 0: human() }, hx = G.tanks[0].x, hy = G.tanks[0].y; let spent = performance.now() - frameT0 > BUDGET;
            foes.forEach((f, i) => { const id = i + 1; if (!G.tanks[id].alive) return; const tk = G.tanks[id], far = Math.abs(tk.x - hx) + Math.abs(tk.y - hy) > 1500, due = G.tick - (lastThink[i] || -9); if (due < 12 && ((far && due < 3) || (spent && due < 12))) { inputs[id] = Object.assign({}, cache[i], { fire: false, turn: (cache[i].turn || 0) * (due <= 1 ? .7 : due <= 3 ? .3 : 0) }); return; } lastThink[i] = G.tick; const q = queues[i], v = C.view(G, id); q.push(v.tanks); const old = q.length > L.lag ? q.shift() : q[0]; if (L.lag) { const by = {}; old.forEach(k => by[k.id] = k); v.tanks = v.tanks.map(k => k.id === id || !by[k.id] || !k.alive || !by[k.id].alive ? k : Object.assign({}, k, { x: by[k.id].x, y: by[k.id].y, a: by[k.id].a })); } const r = runners[i](v) || {}; if (r.fire && (G.t < L.hold || Math.random() > L.fire)) r.fire = false; inputs[id] = cache[i] = r; if (!spent && performance.now() - frameT0 > BUDGET) spent = true; });
            C.step(G, inputs); events(); if (G.over) sync(true); }
          tickFx(fx, CFG.dt); for (let i = 0; i < kick.length; i++) if (kick[i] > 0) kick[i] -= CFG.dt; shake *= .86; }
        if (room && ts - syncT > 1000 && !G.over) { syncT = ts; sync(); }
        if (frameNo % 30 === 0) { twatch(); plook(); tscene(); } if (EMBEDDED && watching) { wbullets(); if (frameNo % 60 === 0) wlook(); }
        const me = G.tanks[0];
        if (watching && !brawl && !G.tanks[wid].alive && !G.over) cycle(1);
        if (watching) { zoom = Math.max(fitAll, Math.min(2.6, baseZoom * zmul)); const tg = G.tanks[wid], whole = zoom <= fitAll * 1.03; if (whole) { cam.x += (G.S.w / 2 - cam.x) * .2; cam.y += (G.S.h / 2 - cam.y) * .2; } else if (!free) { cam.x += (tg.x - cam.x) * .16; cam.y += (tg.y - cam.y) * .16; } const mxh = FW / 2 / zoom, myh = FH / 2 / zoom; if (!whole) { cam.x = Math.max(Math.min(mxh, G.S.w / 2) - PAD, Math.min(G.S.w - Math.min(mxh, G.S.w / 2) + PAD, cam.x)); cam.y = Math.max(Math.min(myh, G.S.h / 2) - PAD, Math.min(G.S.h - Math.min(myh, G.S.h / 2) + PAD, cam.y)); } }
        if (follow && !watching) { let tg = me; if (!tg.alive && !brawl) { const kl = [...G.events].reverse().find(e => e.type === 'kill' && e.victim === 0); tg = (kl && G.tanks[kl.killer].alive && G.tanks[kl.killer]) || G.tanks.find(k => k.alive) || tg; } cam.x += (tg.x - cam.x) * .16; cam.y += (tg.y - cam.y) * .16; }
        const hw = FW / 2 / zoom, hh = FH / 2 / zoom, vis = [cam.x - hw - 40, cam.y - hh - 40, cam.x + hw + 40, cam.y + hh + 40], sxk = shake > .3 ? (Math.random() - .5) * shake : 0, syk = shake > .3 ? (Math.random() - .5) * shake : 0;
        g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = T.outer; g.fillRect(0, 0, cv.width, cv.height); g.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * (FW / 2 - cam.x * zoom + sxk), dpr * (FH / 2 - cam.y * zoom + syk));
        BOX = [cam.x - hw, cam.y - hh, cam.x + hw, cam.y + hh]; const loud = new Set(G.tanks.filter(k => k.sayT > 0 && !k.sayLive && k.id !== 0 && onScreen(k.x, k.y, 60)).sort((a, b) => (Math.abs(a.x - cam.x) + Math.abs(a.y - cam.y)) - (Math.abs(b.x - cam.x) + Math.abs(b.y - cam.y))).slice(0, 4).map(k => k.id));
        draw(g, { S: G.S, vis, mine: watching ? wid : 0, colors: G.tanks.map(k => k.color), unit: Math.max(1, .9 / zoom), items: G.items, time: G.t, bullets: G.bullets, fx, tanks: G.tanks.filter(k => k.alive ? onScreen(k.x, k.y, 60) : (k.sayT > 0 && onScreen(k.x, k.y, 60)) || !brawl).map(k => { if (showA[k.id] === undefined || !k.alive || k.id === 0) showA[k.id] = k.a; else showA[k.id] += C.norm(k.a - showA[k.id]) * .38; return k; }).map(k => ({ ...k, a: showA[k.id], x: k.x - Math.cos(k.a) * Math.max(0, kick[k.id]) * 55, y: k.y - Math.sin(k.a) * Math.max(0, kick[k.id]) * 55, say: k.sayT > 0 && (k.sayLive || k.id === 0 || loud.has(k.id)) ? k.say : '', shieldOn: k.shield > 0, ghost: k.spawnT > 0, tripleOn: k.triple > 0, fastOn: k.fast > 0, gone: brawl && !k.alive, ...(tagOf(k) || {}) })) });
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (G.t < CFG.ceasefire) { g.font = '900 90px -apple-system,"PingFang SC",sans-serif'; g.textAlign = 'center'; g.fillStyle = T.count; g.fillText(String(Math.ceil((CFG.ceasefire - G.t) * 2)), FW / 2, FH / 2 + 30); g.textAlign = 'left'; }
        if (brawl && !watching && !me.alive && !G.over) { g.font = '800 20px -apple-system,"PingFang SC",sans-serif'; g.textAlign = 'center'; g.fillStyle = T.dark ? 'rgba(255,255,255,.85)' : 'rgba(30,26,43,.75)'; const kl = [...G.events].reverse().find(e => e.type === 'kill' && e.victim === 0); g.fillText((kl && !kl.self ? G.tanks[kl.killer].name + ' 打中了你 · ' : kl ? '被自己的炮弹打中 · ' : '') + Math.max(1, Math.ceil(me.respawnAt - G.t)) + ' 秒后重生', FW / 2, FH * .26); g.textAlign = 'left'; }
        if (watching ? zoom > fitAll * 1.03 : follow) { const ref = watching ? G.tanks[wid] : me, others = G.tanks.filter(k => k.alive && k.id !== 0 && k !== ref).map(k => ({ k, d: Math.hypot(k.x - ref.x, k.y - ref.y) })).sort((a, b) => a.d - b.d).slice(0, brawl ? 4 : 5);
          for (const { k, d } of others) { const sx = (k.x - cam.x) * zoom + FW / 2, sy = (k.y - cam.y) * zoom + FH / 2; if (sx > 0 && sx < FW && sy > 0 && sy < FH) continue; const a = Math.atan2(sy - FH / 2, sx - FW / 2), m = 34, ex = Math.max(m, Math.min(FW - m, sx)), ey = Math.max(m, Math.min(FH - m, sy));
            g.save(); g.translate(ex, ey); g.fillStyle = k.color; g.globalAlpha = .9; g.beginPath(); g.arc(0, 0, 15, 0, 7); g.fill(); g.rotate(a); g.beginPath(); g.moveTo(24, 0); g.lineTo(11, -9); g.lineTo(11, 9); g.fill(); g.restore(); g.fillStyle = '#fff'; g.font = '800 12px -apple-system,sans-serif'; g.textAlign = 'center'; g.fillText(String(Math.round(d / 100)), ex, ey + 4); g.textAlign = 'left'; }
          const mw = 110, mh = mw * G.S.h / G.S.w, mx = FW - mw - 12, my = 12; g.fillStyle = T.mini; rr(g, mx - 5, my - 5, mw + 10, mh + 10, 8); g.fill(); g.strokeStyle = T.miniLine; g.lineWidth = 1.5; g.strokeRect(mx + (cam.x - hw) / G.S.w * mw, my + (cam.y - hh) / G.S.h * mh, hw * 2 / G.S.w * mw, hh * 2 / G.S.h * mh);
          for (const it of G.items) { g.fillStyle = 'rgba(255,210,63,.9)'; g.fillRect(mx + it.x / G.S.w * mw - 1.5, my + it.y / G.S.h * mh - 1.5, 3, 3); }
          for (const k of G.tanks) if (k.alive) { g.fillStyle = k.color; g.beginPath(); g.arc(mx + k.x / G.S.w * mw, my + k.y / G.S.h * mh, k.id === (watching ? wid : 0) ? 4.5 : 3, 0, 7); g.fill(); } }
        if (frameNo % 12 === 1) { if (brawl) { const left = Math.max(0, G.maxTime - G.t), rank = G.tanks.filter(k => !k.spectator).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths), who = watching ? G.tanks[wid] : me, my = rank.indexOf(who) + 1, ammo = who.clipT > 0 ? '换弹中' : '●'.repeat(who.ammo) + '○'.repeat(Math.max(0, CFG.clip - who.ammo));
            $('#hud').innerHTML = `<span>${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}</span><span><i style="background:${who.color}"></i>${watching ? '旁观 ' + esc(who.name) + ' · ' : ''}${who.kills} 杀 ${who.deaths} 死 · 第 ${my} 名</span><span>${ammo}</span>${me.triple > 0 ? '<span>三连发</span>' : ''}${me.shield > 0 ? '<span>护盾</span>' : ''}${me.fast > 0 ? '<span>加速</span>' : ''}`;
            $('#board').innerHTML = rank.slice(0, 5).map((k, i) => `<div class="${k.id === 0 ? 'me' : ''}"><b>${i + 1}</b><i style="background:${k.color}"></i><span>${esc(k.name)}</span><em>${k.kills}</em></div>`).join(''); }
          else { const who = watching ? G.tanks[wid] : me; hud($('#hud'), G.tanks.map((k, i) => ({ name: k.name + (k === who ? (k.clipT > 0 ? ' 换弹中' : ' ' + '●'.repeat(k.ammo)) : ''), color: k.color, alive: k.alive, score: score[i] })).filter((_, i) => !(watching && i === 0))); } }
        if (G.over && !shown && fx.length < 3) { shown = true; endStick(); setFire(false); remember(); tev({ type: 'end' }); let html;
          if (brawl) { const rank = G.tanks.filter(k => !k.spectator).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths), my = rank.indexOf(me) + 1; html = `<h2>${watching ? esc(rank[0].name) + ' 第一' : my === 1 ? '你是第一' : '你是第 ' + my + ' 名'}</h2><p>${watching ? rank[0].kills + ' 杀 ' + rank[0].deaths + ' 死' : me.kills + ' 杀 ' + me.deaths + ' 死'}</p><div class="rank">${rank.slice(0, 6).map((k, i) => `<div class="${k.id === 0 ? 'me' : ''}"><b>${i + 1}</b><i style="background:${k.color}"></i><span>${esc(k.name)}</span><em>${k.kills} 杀 ${k.deaths} 死</em></div>`).join('')}</div>`; }
          else { if (G.winner !== null) score[G.winner]++; const kill = G.events.find(e => e.type === 'kill' && e.victim === 0); const title = G.winner === 0 ? '你赢了' : G.winner === null ? '平局' : esc(G.tanks[G.winner].name) + ' 赢了';
            const why = kill ? (kill.self ? '你被自己的炮弹打中了，那发弹了 ' + kill.bounces + ' 下。' : esc(G.tanks[kill.killer].name) + ' 的炮弹打中了你' + (kill.bounces ? '，弹了 ' + kill.bounces + ' 下才到' : '') + '。') : (G.winner === 0 ? '干得漂亮。' : '时间到了。'); if (watching) { const lk = [...G.events].reverse().find(e => e.type === 'kill'); html = '<h2>' + title + '</h2><p>' + (lk ? (lk.self ? esc(G.tanks[lk.victim].name) + ' 被自己的炮弹打中了。' : esc(G.tanks[lk.killer].name) + ' 打掉了 ' + esc(G.tanks[lk.victim].name) + (lk.bounces ? '，那发弹了 ' + lk.bounces + ' 下' : '') + '。') : '时间到了。') + '</p><p>' + G.tanks.slice(1).map((k, i) => esc(k.name) + ' ' + score[i + 1]).join(' ： ') + '</p>'; } else html = '<h2>' + title + '</h2><p>' + why + '</p><p>' + G.tanks.map((k, i) => esc(k.name) + ' ' + score[i]).join(' ： ') + '</p>'; }
          $('#banner').innerHTML = html + '<div class="bar"><button id="again">再来一局</button><button class="ghost" id="back">换设置</button></div>'; $('#banner').hidden = false; $('#again').onclick = start; $('#back').onclick = setup; }
      }
      const RAD = 52, setFire = v => { input.fire = v; fb.classList.toggle('on', v); };
      const home = () => { stick.style.left = '112px'; stick.style.top = (FH - 104) + 'px'; stick.classList.remove('on'); };
      const endStick = () => { sid = null; input.sx = input.sy = 0; knob.style.transform = ''; home(); };
      const moveStick = p => { const dx = p.x - ox, dy = p.y - oy, m = Math.hypot(dx, dy), k = m > RAD ? RAD / m : 1; input.sx = dx * k / RAD; input.sy = dy * k / RAD; knob.style.transform = 'translate(' + dx * k + 'px,' + dy * k + 'px)'; };
      let gest = null, drag = null;
      if (watching) { full.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12); }, { passive: false }); if (!touch) { full.addEventListener('mousemove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (drag.moved || Math.hypot(dx, dy) > 6) { drag.moved = true; free = true; cam.x -= dx / zoom; cam.y -= dy / zoom; drag.x = e.clientX; drag.y = e.clientY; } }); } }
      const md = e => { if (e.button === 0 && !e.target.closest('button')) { if (watching) drag = { x: e.clientX, y: e.clientY, sx: e.clientX, moved: false }; else input.fire = true; e.preventDefault(); } }, mu = () => { if (watching) { if (drag && !drag.moved) { free = false; cycle(drag.sx < innerWidth / 2 ? -1 : 1); } drag = null; return; } if (!touch) input.fire = false; }; if (!touch) { full.addEventListener('mousedown', md); addEventListener('mouseup', mu); addEventListener('blur', () => { input.keys = {}; input.fire = false; }); }
      full.addEventListener('touchstart', e => { if (e.target.closest('button')) return; e.preventDefault(); if (watching) { const ts = [...e.touches].map(local); if (ts.length >= 2) { gest = { pinch: Math.hypot(ts[0].x - ts[1].x, ts[0].y - ts[1].y), moved: true }; } else gest = { x: ts[0].x, y: ts[0].y, sx: ts[0].x, moved: false }; return; } for (const t of e.changedTouches) { const p = local(t); if (p.x < FW / 2 && sid === null) { sid = t.identifier; ox = p.x; oy = p.y; stick.style.left = ox + 'px'; stick.style.top = oy + 'px'; stick.classList.add('on'); moveStick(p); } else if (fid === null) { fid = t.identifier; setFire(true); } } }, { passive: false });
      full.addEventListener('touchmove', e => { e.preventDefault(); if (watching && gest) { const ts = [...e.touches].map(local); if (ts.length >= 2) { const d = Math.hypot(ts[0].x - ts[1].x, ts[0].y - ts[1].y); if (gest.pinch) zoomBy(d / gest.pinch); gest = { pinch: d, moved: true }; } else if (!gest.pinch) { const dx = ts[0].x - gest.x, dy = ts[0].y - gest.y; if (gest.moved || Math.hypot(dx, dy) > 10) { gest.moved = true; free = true; cam.x -= dx / zoom; cam.y -= dy / zoom; gest.x = ts[0].x; gest.y = ts[0].y; } } return; } for (const t of e.changedTouches) if (t.identifier === sid) moveStick(local(t)); }, { passive: false });
      const up = e => { if (watching) { if (gest && !gest.moved && e.touches.length === 0) { free = false; cycle(gest.sx < FW / 2 ? -1 : 1); } if (e.touches.length === 0) gest = null; return; } for (const t of e.changedTouches) { if (t.identifier === sid) endStick(); if (t.identifier === fid) { fid = null; setFire(false); } } }; full.addEventListener('touchend', up); full.addEventListener('touchcancel', up);
      const KEY = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'fire', KeyJ: 'fire', KeyK: 'fire' };
      const kd = e => { if (watching && (e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'KeyA')) { free = false; cycle(e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 1); e.preventDefault(); return; } if (watching && (e.code === 'Equal' || e.code === 'Minus' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'KeyW' || e.code === 'KeyS')) { zoomBy(e.code === 'Equal' || e.code === 'ArrowUp' || e.code === 'KeyW' ? 1.2 : 1 / 1.2); e.preventDefault(); return; } if (KEY[e.code]) { input.keys[KEY[e.code]] = true; e.preventDefault(); } if (e.code === 'Enter' && G.over) start(); if (e.code === 'Escape') setup(); if (e.code === 'KeyT' && room) { e.preventDefault(); input.keys = {}; talk(); } }, ku = e => { if (KEY[e.code]) input.keys[KEY[e.code]] = false; };
      const onMsg = e => { if (e.origin !== location.origin || !e.data || !G || G.over) return; if (e.data.type === 'tank-say' && typeof e.data.text === 'string') C.command(G, 0, { say: e.data.text }); else if (e.data.type === 'tank-order') order(e.data); }; addEventListener('message', onMsg); if (window.parent !== window) { try { window.parent.postMessage({ type: 'tank-ready' }, location.origin); } catch (e) {} }
      addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('resize', layout); $('#quit').onclick = setup;
      stop = () => { alive = false; clearTimeout(waitTimer); cancelAnimationFrame(raf); removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('resize', layout); removeEventListener('message', onMsg); stop = () => {}; };
      // 检查脚本用：岚那辆现在挂着什么指令、在哪、开了几炮（只读）
      window.__tankPlay = () => { const k = lanK > 0 ? G.tanks[lanK] : null; return k ? { t: +G.t.toFixed(2), alive: k.alive, x: Math.round(k.x), y: Math.round(k.y), shots: k.shots, orders: k.orders ? { ...k.orders, truce: k.orders.truce.slice() } : null, plan: pl.cur, names: G.tanks.map(t => t.name), pos: G.tanks.map(t => [Math.round(t.x), Math.round(t.y), t.alive]) } : null; };
      start(); raf = requestAnimationFrame(frame);
    }
    setup();
  }

  // ---------- 左上角大标签（12/4）：玩家要一眼分清是直播还是回放 ----------
  // vtag('live', '本人直播 · 第 12 步 · 本人：岚') 红色带闪点；vtag('bot', '程序对打 · …') 蓝灰不闪；vtag('rep', '回放 · 12月4日 18:31 · 岚 vs 川') 灰色；vtag() 收起
  function vtag(kind, text) { let el = document.getElementById('vtag');
    if (!kind) { if (el) el.hidden = true; document.body.classList.remove('has-vtag'); return; }
    if (!el) { el = document.createElement('div'); el.id = 'vtag'; document.body.appendChild(el); }
    const h = (kind === 'live' ? '<i></i>● ' : '') + esc(text); el.hidden = false; el.className = 'vtag ' + kind; if (el._h !== h) { el._h = h; el.innerHTML = h; } document.body.classList.add('has-vtag'); }
  const when = at => { const d = new Date(at); return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // 直播打完：先提示「这局打完了」，3 秒后换成回放（群里免登录的链接走这一局的分享签名）
  function toReplay(matchId, r, el) { if (el) { el.hidden = false; el.innerHTML = '<b>这局打完了</b><p>3 秒后换成回放</p>'; }
    if (!r && /[?&](room|w)=/.test(location.search)) { if (el) el.innerHTML = '<b>这局打完了</b><p>回放在坦克场「擂台」里</p>'; return; }
    setTimeout(() => { if (r) location.replace(location.pathname + '?r=' + encodeURIComponent(r)); else if (matchId) location.hash = '#/match/' + matchId; }, 3000); }

  // ---------- 擂台：比赛列表和回放 ----------
  async function viewArena() { stop(); const [{ matches }, lv, rm] = await Promise.all([api('api/matches'), api('api/live').catch(() => ({ lives: [] })), api('api/rooms').catch(() => ({ rooms: [] }))]);
    const now = [...(rm.rooms || []).filter(r => r.step).map(r => `<a class="row liverow" href="#/room/${esc(r.id)}"><span class="rdot"></span><div class="grow"><b>${r.cars.map(esc).join(' vs ')}</b><small><span style="color:#d9304a;font-weight:800">● 本人直播</span> · ${r.phase === 'waiting' ? '等本人进车' : '第 ' + r.t + ' 秒'}</small></div></a>`),
      ...(lv.lives || []).filter(l => l.phase !== 'over').map(l => `<a class="row" href="#/live/${esc(l.code)}"><div class="grow"><b>${esc(l.title)}</b><small>程序对打 · 没有本人 · ${l.rounds} 轮 · ${l.phase === 'waiting' ? '等开场' : '正在放'}</small></div></a>`)].join('');
    main.innerHTML = `<div class="list">${now}${matches.map(m => `<a class="row" href="#/match/${m.id}"><div class="grow"><b>${m.bots.map(b => esc(b.name)).join(' 对 ')}</b><small>回放 · ${when(m.at)} · ${m.rounds} 轮${m.draws ? ' · 平 ' + m.draws : ''}</small></div><span class="num">${m.score.join(' : ')}</span></a>`).join('') || '<div class="hint">还没有比赛。让 agent 用 MCP 的 tank_match 开一场，或者：<br>POST /api/matches {"bots":["岚","莽夫"]}</div>'}</div>`; }
  async function viewMatch(id, startRound) { stop(); const m = await api('api/matches/' + id); let n = Math.min(m.rounds.length, Math.max(1, +startRound || 1)), speed = 1, playing = true, alive = true, raf = 0;
    vtag('rep', `回放 · ${when(m.at)} · ${m.bots.map(b => b.name).join(' vs ')}`);
    main.innerHTML = `<div class="hud" id="hud"></div><div class="stage"><canvas id="cv"></canvas></div><div class="bar" id="rounds"></div><div class="bar"><button class="ghost small" id="pp">暂停</button><button class="ghost small" id="sp">1 倍速</button><button class="ghost small" id="re">重看这轮</button></div><div class="log" id="log"></div>`;
    const cv = $('#cv'), stage = cv.parentElement; let R, g, f = 0, fx = [], evi = 0, says = [], last = 0;
    async function load(k) { n = k; R = await api(`api/matches/${id}/rounds/${n}`); R.S = C.finish({ ...R.maze, V: [], H: [] }); f = 0; fx = []; evi = 0; says = R.names.map(() => ({ text: '', until: 0 })); sizeStage(stage, R.S, 250); g = fit(cv, R.S);
      $('#rounds').innerHTML = m.rounds.map((r, i) => `<button class="${i + 1 === n ? '' : 'ghost'} small" data-n="${i + 1}">${i + 1}${r.winner === null ? ' 平' : ' ' + esc(m.bots[r.winner].name)}</button>`).join('');
      const r = m.rounds[n - 1], nm = i => esc(m.bots[i].name); $('#log').textContent = r.events.filter(e => e.type === 'kill').map(e => `${e.t} 秒  ${m.bots[e.victim].name} 出局：${e.self ? '被自己的炮弹打中' : '被 ' + m.bots[e.killer].name + ' 打中'}，那发弹了 ${e.bounces} 下`).join('\n') + `\n${r.winner === null ? '平局' : m.bots[r.winner].name + ' 赢'}，用时 ${r.time} 秒，共 ${r.shots} 炮`; void nm; }
    $('#rounds').onclick = e => { const b = e.target.closest('[data-n]'); if (b) load(+b.dataset.n); }; $('#pp').onclick = e => { playing = !playing; e.target.textContent = playing ? '暂停' : '继续'; };
    $('#sp').onclick = e => { speed = speed === 1 ? 2 : speed === 2 ? .5 : 1; e.target.textContent = speed + ' 倍速'; }; $('#re').onclick = () => load(n);
    function frame(ts) { if (!alive) return; raf = requestAnimationFrame(frame); const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts; if (!R) return; if (playing) f = Math.min(R.frames.length - 1, f + dt * 30 * speed); tickFx(fx, dt * speed);
      const i = Math.floor(f), k = f - i, A = R.frames[i], B = R.frames[Math.min(R.frames.length - 1, i + 1)], t = (f + 1) / 30;
      while (evi < R.events.length && R.events[evi].t <= t) { const e = R.events[evi++]; if (e.type === 'kill') boom(fx, e.x, e.y, col(e.victim)); if (e.type === 'say') says[e.who] = { text: e.text, until: e.t + 2.6 }; }
      const tanks = R.names.map((name, j) => { const a0 = A[0][j * 4 + 2] / 100, a1 = B[0][j * 4 + 2] / 100; return { name, color: col(j), x: A[0][j * 4] + (B[0][j * 4] - A[0][j * 4]) * k, y: A[0][j * 4 + 1] + (B[0][j * 4 + 1] - A[0][j * 4 + 1]) * k, a: a0 + C.norm(a1 - a0) * k, alive: !!A[0][j * 4 + 3], shieldOn: A[0][j * 4 + 3] === 2, say: says[j].until > t ? says[j].text : '' }; });
      const bullets = [], sameN = A[1].length === B[1].length; for (let b = 0; b < A[1].length; b += 2) { const o = { x: A[1][b], y: A[1][b + 1], owner: A[3] ? A[3][b / 2] : undefined }; if (sameN && Math.hypot(B[1][b] - o.x, B[1][b + 1] - o.y) < 40) { o.vx = B[1][b] - o.x; o.vy = B[1][b + 1] - o.y; o.x += o.vx * k; o.y += o.vy * k; } bullets.push(o); }
      const items = []; for (let q = 0; A[2] && q < A[2].length; q += 3) items.push({ id: q, x: A[2][q], y: A[2][q + 1], type: ['triple', 'shield', 'fast'][A[2][q + 2]] }); draw(g, { S: R.S, tanks, bullets, fx, items, time: t, colors: R.names.map((_, j) => col(j)) }); hud($('#hud'), m.bots.map((b, j) => ({ name: b.name, color: col(j), alive: tanks[j].alive, score: m.score[j] })));
      if (playing && f >= R.frames.length - 1 && !fx.length && n < m.rounds.length) { playing = false; setTimeout(() => { if (alive) { playing = true; load(n + 1); } }, 900); } }
    const rs = () => { if (R) { sizeStage(stage, R.S, 250); g = fit(cv, R.S); } }; addEventListener('resize', rs); stop = () => { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', rs); stop = () => {}; };
    await load(n); raf = requestAnimationFrame(frame); }

  // ---------- 程序对打（12/3 叫「直播」；12/4 玩家以为是本人直播搞混了，改名）：车全由程序开，没有本人 ----------
  // 服务器把整场算好、按真实时间放；这里每半秒拉一次新帧，比服务器的「现在」晚 1.2 秒放，所以几个人看到的是同一个时刻。
  // 中途进来从当前接着看（服务器只给往前 1.5 秒），之前的事在下面列着。
  // 被嵌在主站里（电话叠层）时，像旁观那样往外报 tank-event w-*：跟着「岚」那辆和玩家点选的镜头那辆，电话里的我照 tank-feed 的节奏讲。
  async function viewLive(code) { stop();
    const DELAY = 1200, EMBEDDED = window.parent !== window;
    let frameNo2 = 0, alive = true, raf = 0, timer = 0, busy = false, L = null, R = null, off = null, bestRtt = 1e9, last = 0, fx = [], says = [], cam = -1, hudKey = '', logKey = '', gone = '', R_done = false;
    main.innerHTML = `<div class="live-pad"></div><div class="bar" style="margin:2px 0 6px"><b id="ltitle">程序对打</b><span class="hint" id="lst"></span></div><div class="hud" id="hud"></div><div class="stage"><canvas id="cv"></canvas><div class="banner" id="lb" hidden><h2 id="lbt"></h2><p id="lbp"></p></div></div><div class="hint" id="lcam" style="text-align:center;margin-top:6px">点上面的名字换镜头</div><div class="log" id="log"></div>`;
    const cv = $('#cv'), stage = cv.parentElement; let g = null;
    const srvNow = () => Date.now() + (off || 0), names = () => (L ? L.names : []), lid = () => names().indexOf('岚');
    const focus = id => id >= 0 && (id === lid() || id === cam);
    // 往电话报：和 viewPlay 旁观同一个形状，多带 broadcast/title/round/score
    const WQ = { 'w-other': 6, 'w-cam': 1.5 }, wLast = {};
    const rowOf = id => (R && R.snap && R.snap[1][id]) || null;
    const rankOf = id => { const rows = R && R.snap ? R.snap[1] : []; const order = rows.map((r, i) => i).sort((a, b) => rows[b][1] - rows[a][1] || rows[a][2] - rows[b][2]); return order.indexOf(id) + 1; };
    const fsnap = () => { const id = lid() >= 0 ? lid() : cam, r = rowOf(id); if (!r) return {}; return { f: { name: names()[id], alive: !!r[0], kills: r[1], deaths: r[2], rank: rankOf(id), ammo: r[3], reloading: !!r[4], doing: r[5], target: r[6], dist: r[7], trail: r[8] }, camName: names()[cam] || '' }; };
    const base = () => { const rows = R && R.snap ? R.snap[1] : []; return { mode: 'duel', watching: true, broadcast: true, title: L ? L.title : '', round: R ? R.n : 0, rounds: L ? L.rounds : 0, score: L ? seen().score.join(' : ') : '', players: names().length, alive: rows.filter(r => r[0]).length, t: R ? Math.round(R.t || 0) : 0 }; };
    const tsend = (kind, extra) => { if (!EMBEDDED) return; try { window.parent.postMessage({ type: 'tank-event', kind, ...base(), ...fsnap(), ...extra }, location.origin); } catch (e) {} };
    const ftag = id => ({ who: names()[id] || '', lan: id === lid(), cam: id === cam });
    const wsend = (kind, id, extra) => { const q = WQ[kind]; if (q) { const key = kind + ':' + id; if (R.t - (wLast[key] ?? -99) < q) return; wLast[key] = R.t; } tsend(kind, { ...ftag(id), ...extra }); };
    const nm = i => names()[i] || '';
    function feedOne(e) {
      if (e.kind === 'end') { const w = e.winner, l = lid(); tsend('end', { winner: w === null || w === undefined ? '' : nm(w), lanRank: l >= 0 ? (w === l ? 1 : Math.max(2, rankOf(l))) : 0, lanWon: l >= 0 && w === l }); return; }
      if (e.kind === 'kill') {
        // 同归于尽只认同一帧互相打掉的；那对里的第二条不再报
        const m = !e.self && R.fq.find(x => x !== e && x.kind === 'kill' && !x.self && x.t === e.t && x.victim === e.killer && x.killer === e.victim); if (m && R.mut.has(m)) return; if (m) R.mut.add(e); const bo = m ? { both: true } : {};
        if (m && focus(e.killer) && !focus(e.victim)) wsend('w-died', e.killer, { by: nm(e.victim), bounces: e.bounces || 0, ...bo });
        else if (focus(e.victim)) wsend(e.self ? 'w-selfkill' : 'w-died', e.victim, { by: e.self ? '' : nm(e.killer), bounces: e.bounces || 0, ...bo });
        else if (focus(e.killer)) wsend('w-kill', e.killer, { victim: nm(e.victim), bounces: e.bounces || 0, streak: e.streak || 0 });
        else wsend('w-other', 0, { who: '', lan: false, cam: false, by: e.self ? '' : nm(e.killer), victim: nm(e.victim), self: !!e.self, bounces: e.bounces || 0, ...bo });
        return; }
      if (!focus(e.who)) return;
      if (e.kind === 'w-say' && e.who !== lid()) return;
      const x = { ...e }; delete x.t; delete x.kind; delete x.who; if (typeof x.from === 'number') x.from = nm(x.from);
      wsend(e.kind, e.who, x);
    }
    // 岚那辆的打算（服务器快照里每辆车的 note）变了报 w-plan；2.5 秒一张场面快照。都只进电话上下文
    function liveScene(tanks, t) { const l = lid(), P = R.plan, row = l >= 0 ? rowOf(l) : null;
      if (row && row[9] && tanks[l] && tanks[l].alive) { const p = planOf({ state: row[9][0], why: row[9][1], target: row[9][2] }), key = p ? row[9].join('/') : '';
        if (p && key !== P.key && t - P.sent >= 1.5) { P.key = key; P.sent = t; P.cur = { ...p, t }; P.trail.push(P.cur); if (P.trail.length > 6) P.trail.shift(); wsend('w-plan', l, { plan: p.text, target: p.target }); } }
      if (t - R.sceneAt < 2.5) return; R.sceneAt = t; const S = R.S;
      const one = j => { const k = tanks[j]; if (!k) return null; if (!k.alive) return { name: k.name, dead: true }; let o = null, d = 1e9; tanks.forEach(x => { if (x === k || !x.alive) return; const dd = Math.hypot(x.x - k.x, x.y - k.y); if (dd < d) { d = dd; o = x; } }); const r = rowOf(j) || [];
        return { name: k.name, where: whereOn(k.x, k.y, S), ammo: r[3], reloading: !!r[4], ...(o ? { near: o.name, nearCells: Math.max(1, Math.round(d / S.cell)), nearDir: dir8(o.x - k.x, o.y - k.y) } : {}) }; };
      tsend('scene', { scene: { names: names().slice(), alive: tanks.filter(x => x.alive).map(x => x.name), reloading: tanks.filter((x, j) => x.alive && (rowOf(j) || [])[4]).map(x => x.name),
        lan: l >= 0 ? { ...one(l), plan: P.cur ? P.cur.text : '', planTarget: P.cur ? P.cur.target : '', trail: P.trail.slice(-5).map(q => `${Math.round(t - q.t)} 秒前 ${q.text}${q.target ? '（盯着「' + q.target + '」）' : ''}`) } : null,
        cam: cam !== l ? one(cam) : null, broadcast: true } }); }
    function newRound(s) {
      const S = C.finish({ ...s.maze, V: [], H: [] });
      R = { n: s.round, at: s.at, dur: s.dur, S, fr: s.frames.slice(), base: s.from, next: s.from + s.frames.length, ei: s.ei, fi: s.fi, evq: s.events.slice(), fq: s.feed.slice(), evi: 0, fqi: 0, snap: s.snap, t: s.joinT || 0, mut: new Set(), sceneAt: -99, plan: { key: '', cur: null, trail: [], sent: -99 } };
      // 进来之前发生的不再放特效、不再报给电话
      while (R.evi < R.evq.length && R.evq[R.evi].t < s.joinT) R.evi++;
      while (R.fqi < R.fq.length && R.fq[R.fqi].t < s.joinT) R.fqi++;
      fx = []; says = s.names.map(() => ({ text: '', until: 0 })); sizeStage(stage, S, 330); g = fit(cv, S);
      if (cam < 0) cam = Math.max(0, lid());
      tsend('start', { foes: s.names.slice(0, 8), cam: nm(cam), lan: lid() >= 0 });
    }
    async function pull() {
      if (busy || !alive) return; busy = true; const t0 = Date.now();
      try {
        const q = R ? `?round=${R.n}&from=${R.next}&ei=${R.ei}&fi=${R.fi}` : '';
        const s = await api(`api/live/${encodeURIComponent(code)}${q}`), t1 = Date.now();
        // 对表：取往返最快的那几次，算服务器比本机快多少
        const rtt = t1 - t0, o = s.now - (t0 + t1) / 2; if (off === null || rtt <= bestRtt * 1.3) { off = off === null ? o : off * .7 + o * .3; bestRtt = Math.min(bestRtt, rtt); } else bestRtt *= 1.02;
        L = s;
        if (s.round > 0 && s.frames) {
          if (!R || R.n !== s.round) { if (s.maze) newRound(s); }
          else { R.fr.push(...s.frames); R.next += s.frames.length; R.ei = s.ei; R.fi = s.fi; R.evq.push(...s.events); R.fq.push(...s.feed); R.snap = s.snap || R.snap; }
        }
        meta();
      } catch (e) { gone = /没有了|过期|不对/.test(e.message) ? e.message : ''; $('#lst').textContent = gone ? '' : '连不上，正在重试…'; if (gone) { $('#lb').hidden = false; $('#lbt').textContent = '看不了了'; $('#lbp').textContent = gone; } }
      finally { busy = false; if (alive && !gone) timer = setTimeout(pull, L && L.phase === 'over' ? 5000 : 500); }
    }
    // 画面比服务器晚 DELAY：比分、阶段、旁边的列表都按画面这一刻算，不剧透
    function seen() { const Tv = srvNow() - DELAY, sc = L.names.map(() => 0); let draws = 0, round = 0, phase = 'waiting';
      (L.sched || []).forEach((s, i) => { if (s.at <= Tv) { round = i + 1; phase = Tv < s.at + s.dur ? 'playing' : i === L.sched.length - 1 ? 'over' : 'break'; } });
      const done = (L.done || []).filter(d => L.sched[d.n - 1].at + L.sched[d.n - 1].dur <= Tv); done.forEach(d => { if (d.winner === null) draws++; else sc[d.winner]++; });
      const log = L.log.filter(x => { const s = L.sched[x.r - 1]; return s && (x.win ? s.at + s.dur <= Tv : s.at + x.t * 1000 <= Tv); });
      return { score: sc, draws, round, phase, done, log }; }
    function meta() {
      const V = seen(); $('#ltitle').textContent = '程序对打 · ' + L.title;
      const ph = { waiting: '等开场', playing: `第 ${V.round}/${L.rounds} 轮`, break: `第 ${V.round}/${L.rounds} 轮放完`, over: '放完了' }[V.phase] || '';
      $('#lst').textContent = `${ph} · ${V.score.join(' : ')}${V.draws ? ' 平 ' + V.draws : ''}`;
      const vs = L.names.join(' vs ');
      if (V.phase === 'over') { vtag('rep', `回放 · ${when(L.startAt)} · ${vs}`); if (!R_done) { R_done = true; toReplay(L.matchId, SHARE, $('#lb')); } }
      else vtag('bot', `程序对打 · ${V.phase === 'waiting' ? '等开场' : `第 ${V.round}/${L.rounds} 轮`} · ${vs} · 没有本人`);
      const lk = V.log.length + ':' + (V.log.at(-1) || {}).text;
      if (lk !== logKey) { logKey = lk; $('#log').textContent = V.log.slice().reverse().map(x => `第 ${x.r} 轮 ${x.win ? '' : Math.round(x.t) + ' 秒  '}${x.text}`).join('\n') || '还没开打。'; }
      return V;
    }
    $('#hud').onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const i = +b.dataset.i; if (i === cam) return; cam = i; hudKey = ''; $('#lcam').textContent = `镜头跟着 ${nm(i)}`; if (R) wsend('w-cam', i, {}); };
    function banner() {
      const lb = $('#lb'), T = srvNow() - DELAY; let h = '', p = '';
      if (!L) { h = '连接中…'; }
      else if (L.phase === 'waiting' || (L.startAt > T)) { h = `${Math.max(0, Math.ceil((L.startAt - T) / 1000))} 秒后开场`; p = L.title + ` · ${L.rounds} 轮`; }
      else if (R && T > R.at + R.dur + 600) { const V = meta(), d = V.done.find(x => x.n === R.n); h = d ? (d.winner === null ? '这轮平局' : `${nm(d.winner)} 赢了第 ${R.n} 轮`) : `第 ${R.n} 轮完`;
        const nx = L.sched && L.sched[R.n]; p = nx ? `下一轮 ${Math.max(0, Math.ceil((nx.at - T) / 1000))} 秒后 · ${V.score.join(' : ')}` : `全场 ${V.score.join(' : ')}${V.draws ? ' 平 ' + V.draws : ''}`; }
      if (gone || R_done) return; lb.hidden = !h; if (h) { $('#lbt').textContent = h; $('#lbp').textContent = p; }
    }
    function frame(ts) {
      if (!alive) return; raf = requestAnimationFrame(frame); const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts; tickFx(fx, dt); banner();
      if (L && (frameNo2 = (frameNo2 + 1) % 10) === 0) meta();
      if (!R || !g) return;
      const top = R.base + R.fr.length - 1; let fp = (srvNow() - DELAY - R.at) / 1000 * 30; fp = Math.max(R.base, Math.min(top, fp));
      const i = Math.floor(fp), k = fp - i, A = R.fr[i - R.base], B = R.fr[Math.min(top, i + 1) - R.base], t = (fp + 1) / 30; R.t = t;
      if (!A) return;
      while (R.evi < R.evq.length && R.evq[R.evi].t <= t) { const e = R.evq[R.evi++]; if (e.type === 'kill') boom(fx, e.x, e.y, col(e.victim)); if (e.type === 'say') says[e.who] = { text: e.text, until: e.t + 2.6 }; }
      while (R.fqi < R.fq.length && R.fq[R.fqi].t <= t) feedOne(R.fq[R.fqi++]);
      const N = names();
      const tanks = N.map((name, j) => { const a0 = A[0][j * 4 + 2] / 100, a1 = B[0][j * 4 + 2] / 100; return { name, color: col(j), x: A[0][j * 4] + (B[0][j * 4] - A[0][j * 4]) * k, y: A[0][j * 4 + 1] + (B[0][j * 4 + 1] - A[0][j * 4 + 1]) * k, a: a0 + C.norm(a1 - a0) * k, alive: !!A[0][j * 4 + 3], shieldOn: A[0][j * 4 + 3] === 2, say: says[j] && says[j].until > t ? says[j].text : '' }; });
      const bullets = [], sameN = A[1].length === B[1].length; for (let b = 0; b < A[1].length; b += 2) { const o = { x: A[1][b], y: A[1][b + 1], owner: A[3] ? A[3][b / 2] : undefined }; if (sameN && Math.hypot(B[1][b] - o.x, B[1][b + 1] - o.y) < 40) { o.vx = B[1][b] - o.x; o.vy = B[1][b + 1] - o.y; o.x += o.vx * k; o.y += o.vy * k; } bullets.push(o); }
      const items = []; for (let q = 0; A[2] && q < A[2].length; q += 3) items.push({ id: q, x: A[2][q], y: A[2][q + 1], type: ['triple', 'shield', 'fast'][A[2][q + 2]] });
      draw(g, { S: R.S, tanks, bullets, fx, items, time: t, colors: N.map((_, j) => col(j)) });
      if (EMBEDDED) liveScene(tanks, t);
      const vsc = seen().score, hk = tanks.map(x => +x.alive).join('') + cam + vsc.join();
      if (hk !== hudKey) { hudKey = hk; $('#hud').innerHTML = N.map((name, j) => `<span data-i="${j}" class="${tanks[j].alive ? '' : 'dead'}" style="cursor:pointer${j === cam ? ';box-shadow:inset 0 0 0 2px ' + col(j) : ''}"><i style="background:${col(j)}"></i>${esc(name)} <em>${vsc[j]}</em></span>`).join(''); }
    }
    const rs = () => { if (R) { sizeStage(stage, R.S, 330); g = fit(cv, R.S); } }; addEventListener('resize', rs);
    stop = () => { alive = false; cancelAnimationFrame(raf); clearTimeout(timer); removeEventListener('resize', rs); stop = () => {}; };
    window.__tankLive = () => ({ round: R ? R.n : 0, t: R ? +R.t.toFixed(2) : 0, phase: L ? L.phase : '', cam });   // 检查脚本用：现在放到哪
    pull(); raf = requestAnimationFrame(frame);
  }
  // 「程序对打」页（原来叫直播）：列表 + 开一场（经主站的门，玩家的会话能开）
  async function viewLives() { stop(); const [{ lives }, { bots }] = await Promise.all([api('api/live'), api('api/bots')]);
    const ph = { waiting: '等开场', playing: '正在放', break: '轮间休息', over: '放完了' };
    main.innerHTML = `<div class="live-pad"></div><h2 class="ptitle">程序对打：车全由程序开，没有本人</h2><div class="hint" style="margin:-4px 0 8px">想看本人开车的直播，从「下场」勾「请本人上场」开。</div><div class="list">${lives.map(l => `<div class="row"><a class="grow" href="#/live/${esc(l.code)}" style="text-decoration:none;color:inherit"><b>${esc(l.title)}</b><small>${l.phase === 'over' ? '回放' : '程序对打'} · ${l.rounds} 轮 · ${ph[l.phase] || ''} · ${new Date(l.startAt).toLocaleTimeString('zh-CN', { hour12: false })} 开场</small></a><button class="ghost small" data-copy="${esc(l.watch)}">复制链接</button></div>`).join('') || '<div class="hint">现在没有在放的程序对打。</div>'}
      <div class="setup" style="padding:6px 0"><h3>开一场程序对打</h3>${(() => { const chip = b => { const on = FRONT.includes(b.name); return `<label class="${on ? 'on' : ''}"><input type="checkbox" value="${esc(b.name)}" ${on ? 'checked' : ''}>${esc(b.name)}</label>`; }, [front, rest] = splitBots(bots);
        return `<div id="lbots"><div class="chips">${front.map(chip).join('')}</div>${rest.length ? `<details class="more"><summary>更多车<small>${rest.length} 辆</small></summary><div class="chips">${rest.map(chip).join('')}</div></details>` : ''}</div>`; })()}
      <div class="chips">${[1, 3, 5].map(n => `<label class="${n === 3 ? 'on' : ''}"><input type="radio" name="lr" value="${n}" ${n === 3 ? 'checked' : ''}>${n} 轮</label>`).join('')}</div>
      <div><button id="lgo">开始程序对打</button></div><div class="hint" id="lmsg">选 2 到 4 辆。几秒后开场，链接发给朋友就能一起看，只能看这一场。</div></div></div>`;
    main.onchange = e => { if (e.target.closest('#lbots') && e.target.type === 'checkbox') e.target.closest('label').classList.toggle('on', e.target.checked); if (e.target.name === 'lr') document.querySelectorAll('[name=lr]').forEach(x => x.closest('label').classList.toggle('on', x.checked)); };
    main.onclick = async e => { const c = e.target.closest('[data-copy]'); if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); c.textContent = '复制好了'; } catch (_) { prompt('复制这个链接', c.dataset.copy); } return; }
      if (e.target.id !== 'lgo') return; const pick = [...document.querySelectorAll('#lbots input:checked')].map(x => x.value), rounds = +(document.querySelector('[name=lr]:checked') || {}).value || 3;
      if (pick.length < 2 || pick.length > 4) { $('#lmsg').textContent = '要选 2 到 4 辆'; return; } e.target.disabled = true; $('#lmsg').textContent = '正在算这场比赛…';
      try { const r = await fetch('api/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bots: pick, rounds }) }); const j = await r.json(); if (!r.ok) throw Error(j.error || r.status); location.hash = '#/live/' + j.code; }
      catch (err) { e.target.disabled = false; $('#lmsg').textContent = '没开成：' + err.message; } };
    const prev = stop; stop = () => { main.onclick = null; main.onchange = null; prev(); stop = () => {}; }; }

  // ---------- 机器人 ----------
  // ---------- 本人模式的房间（12/4） ----------
  // 比赛在坦克场服务器上按步跑，这里只接推送（同一条时间轴）：每步 1.5 秒游戏时间，按服务器给的 at 慢放 dur 毫秒，大家看到的步号一样。
  // 车头下面挂标：本人·岚（几秒前说过话）/ 车自己在开 / 本人走开了（灰）。sig：群里发的免登录只读链接带的这一房签名。
  async function viewRoom(id, sig) { stop();
    let own = null; try { own = JSON.parse(sessionStorage.getItem('tank-own-' + id) || 'null'); } catch (e) {}
    main.innerHTML = `<div class="rmhead" id="rmh">连房间 ${esc(id)}…</div><div class="hud" id="hud"></div><div class="stage"><canvas id="cv"></canvas><div class="rmwait" id="rmw" hidden></div></div><div class="seats" id="seats"></div><div class="bar" id="rmb"></div><div class="log" id="log"></div>`;
    const cv = $('#cv'), stage = cv.parentElement, q = sig ? '?sig=' + encodeURIComponent(sig) : '';
    let g = null, S = null, info = {}, off = 0, init = null, pk = [], alive = true, raf = 0, es = null, fx = [], says = [], last = 0, done = new Set(), lines = [], openSeat = '', fails = 0, barKey = '', endShown = false;
    const srv = () => Date.now() + off, names = () => info.names || [];
    const LBL = { wait: '等本人进车…', self: '本人在开', idle: '本人没新计划，车只守不追', auto: '本人没来，车自己在开', out: '本人没来，这辆不开' };
    const ago = t => { const s = Math.max(0, Math.round((srv() - t) / 1000)); return s < 60 ? s + ' 秒前' : Math.round(s / 60) + ' 分钟前'; };
    function setInfo(j) { if (j.now) off = j.now - Date.now(); info = { ...info, ...j };
      if (j.maze) { S = C.finish({ ...j.maze, V: [], H: [] }); init = j.init; pk = (j.packets || []).slice(); says = names().map(() => ({ text: '', until: 0, live: false })); sizeStage(stage, S, 330); g = fit(cv, S); for (const p of pk) p.events.forEach((_, i) => done.add(p.n + ':' + i)); }
      panel(); }
    function connect() { es = new EventSource('api/rooms/' + encodeURIComponent(id) + '/stream' + q);
      es.addEventListener('hello', e => { fails = 0; setInfo(JSON.parse(e.data)); });
      es.addEventListener('start', e => { setInfo(JSON.parse(e.data)); note('开打了'); });
      es.addEventListener('room', e => setInfo(JSON.parse(e.data)));
      es.addEventListener('step', e => { const p = JSON.parse(e.data); pk.push(p); if (pk.length > 8) pk.shift(); info.step = p.n; info.seats = p.seats; });
      es.addEventListener('say', e => { if (info.phase === 'waiting') { const x = JSON.parse(e.data); note(`${x.name}（本人）说：「${x.text}」`); } });
      es.addEventListener('end', e => { const j = JSON.parse(e.data); setTimeout(() => { if (alive) { setInfo(j); note(j.msg || '结束了'); } }, Math.max(0, (pk.length ? pk.at(-1).at + pk.at(-1).dur : 0) - srv())); });
      es.onerror = () => { if (++fails > 3) fetch('api/rooms/' + encodeURIComponent(id) + '/view' + q).then(r => { if (r.status === 404 || r.status === 401 || r.status === 403) { es.close(); $('#rmh').textContent = r.status === 404 ? '这个房间已经散了' : '这个链接打不开这个房间'; } }).catch(() => {}); }; }
    function note(t) { lines.push(t); if (lines.length > 60) lines.shift(); const el = $('#log'); if (el) el.textContent = lines.slice(-14).reverse().join('\n'); }
    function seatOfIdx(j, p) { return ((p && p.seats) || info.seats || []).find(x => x.idx === j); }
    // 现在放到哪一步的哪一帧
    function now0() { const T = srv(); let p = null; for (const x of pk) if (x.at <= T) p = x; if (!p) return { p: null, n: pk.length ? pk[0].n - 1 : (info.step || 0), gt: 0 }; const k = Math.min(1, (T - p.at) / p.dur); const sp = p.span === undefined ? 1.5 : p.span; return { p, k, fi: k * (p.frames.length - 1), n: p.n, gt: p.t - sp + k * sp }; }
    function panel() { const ph = info.phase, cur = S ? now0() : { n: info.step || 0 }, mode = info.mode === 'brawl' ? '大乱斗' : '单挑';
      $('#rmh').innerHTML = `<b>房间 ${esc(id)}</b> · 本人模式 · ${mode}${ph === 'waiting' ? ' · 等本人进车' : ph === 'playing' ? ` · <b>游戏第 ${Math.max(0, cur.gt || 0).toFixed(1)} 秒</b> · ${info.speed || 0.5} 倍速` : ph === 'over' ? ' · 打完了' : ph === 'cancelled' ? ' · 没开成' : ''}`;
      const seats = (S && cur.p ? cur.p.seats : info.seats) || [];
      const ppl = seats.filter(s => s.state === 'self').map(s => s.name), vs = (names().length ? names() : (info.cars || []).map(c => c.name)).join(' vs ');
      if (ph === 'over') vtag('rep', `回放 · ${when(info.endedAt ? info.endedAt - off : Date.now())} · ${vs}`); else if (ph === 'cancelled') vtag('rep', '这局没开成');
      else vtag('live', `本人直播 · ${ph === 'playing' ? `第 ${Math.floor(Math.max(0, cur.gt || 0))} 秒` : '等本人进车'} · ${ppl.length ? '本人：' + ppl.join('、') : '车里还没本人'}`);
      $('#seats').innerHTML = seats.map(s => `<div class="seat ${s.state}" data-n="${esc(s.name)}"><i style="background:${s.idx >= 0 ? col(s.idx) : '#999'}"></i><b>${esc(s.name)}</b><span>${s.state === 'self' ? '✓ 本人在开' : LBL[s.state] || ''}${s.lastPlan && (s.state === 'self' || s.state === 'idle') ? ` · 计划 ${ago(s.lastPlan)}更新` : ''}${s.lastSay && s.state === 'self' ? ` · ${ago(s.lastSay)}说过话` : ''}</span>${s.plan && (s.state === 'self' || s.state === 'idle') ? `<em>${esc(s.plan)}</em>` : ''}${openSeat === s.name ? `<small>${s.by ? '坐进来的是：' + esc(s.by) : '没说是谁'}${s.joinedAt ? ' · ' + new Date(s.joinedAt - off).toLocaleTimeString('zh-CN', { hour12: false }) + ' 进车' : ''}${s.lastAct ? ' · 上次交计划/说话 ' + ago(s.lastAct) : ''}</small>` : ''}</div>`).join('') + (names().length ? `<div class="seat bot">${names().map((n, j) => seatOfIdx(j) ? '' : `<span><i style="background:${col(j)}"></i>${esc(n)} · 机器人</span>`).join('')}</div>` : '');
      const w = $('#rmw'); if (ph === 'over') { if (!endShown) { endShown = true; toReplay(info.matchId, sig ? info.replay : null, w); } } else if (ph === 'waiting' || ph === 'cancelled' || !S) { w.hidden = false; w.innerHTML = ph === 'cancelled' ? `<b>这局没开</b><p>${esc(info.msg || '')}</p>` : ph === 'waiting' ? `<b>等本人进车</b><p>${seats.map(s => `${s.joinedAt ? '✓' : '…'} ${esc(s.name)}${s.by ? `（${esc(s.by)}）` : ''}`).join('<br>')}</p><p class="sub">${info.startNow ? '' : `最多再等 ${Math.max(0, Math.round(((info.waitUntil || 0) - srv()) / 1000))} 秒，到齐就开；${info.noShow === 'auto' ? '等不到的车自己开、挂灰标' : '等不到的那辆不开'}`}</p>` : '连接中…'; } else w.hidden = true;
      const link = own && own.watch, key = [ph, !!link, info.matchId].join('|');
      if (key !== barKey) { barKey = key; $('#rmb').innerHTML = (ph === 'waiting' && own ? `<button class="small" id="rs1">不等了，现在开</button><button class="ghost small" id="rs0">关掉房间</button>` : '') + (link ? `<button class="ghost small" id="cp">复制看局链接</button>` : '') + (ph === 'over' && info.matchId && !sig ? `<a class="btn small" href="#/match/${esc(info.matchId)}" style="text-decoration:none">看回放</a>` : '') + ((ph === 'over' || ph === 'cancelled') && !sig ? `<a class="btn small" href="#/play" style="text-decoration:none">再开一局</a>` : '');
        const act = (path, body) => fetch('api/rooms/' + encodeURIComponent(id) + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }).catch(() => {});
        if ($('#rs1')) $('#rs1').onclick = () => act('/start', {}); if ($('#rs0')) $('#rs0').onclick = () => act('/cancel');
        if ($('#cp')) $('#cp').onclick = e => { navigator.clipboard && navigator.clipboard.writeText(link).then(() => { e.target.textContent = '复制好了'; }).catch(() => { e.target.textContent = link; }); }; } }
    $('#seats').onclick = e => { const el = e.target.closest('.seat[data-n]'); if (!el) return; openSeat = openSeat === el.dataset.n ? '' : el.dataset.n; panel(); };
    function frame(ts) { if (!alive) return; raf = requestAnimationFrame(frame); const dt = Math.min(.05, (ts - last) / 1000 || 0); last = ts; if (!S || !g) return; tickFx(fx, dt);
      const c = now0(), p = c.p, F = p ? p.frames : [init], i = p ? Math.floor(c.fi) : 0, k = p ? c.fi - i : 0, A = F[i] || init, B = F[Math.min(F.length - 1, i + 1)] || A;
      if (p && p.notes) p.notes.forEach((e, ei) => { const key = p.n + ':n' + ei; if (done.has(key) || e.t > c.gt + 1e-6) return; done.add(key); note(`${Math.floor(e.t)} 秒 · ${e.text}`); });
      if (p) p.events.forEach((e, ei) => { const key = p.n + ':' + ei; if (done.has(key) || e.t > c.gt + 1e-6) return; done.add(key); const nm = j => names()[j] ?? '?';
        if (e.type === 'kill') { boom(fx, e.x, e.y, col(e.victim)); note(`${Math.floor(e.t)} 秒 · ${e.self ? `${nm(e.victim)} 被自己的炮弹打掉了` : `${nm(e.killer)} 打掉了 ${nm(e.victim)}`}`); }
        if (e.type === 'say') { says[e.who] = { text: e.text, until: srv() + 5200, live: e.src === '本人' }; note(`${Math.floor(e.t)} 秒 · ${nm(e.who)}${e.src === '本人' ? '（本人）' : '（车自动喊的）'}：「${e.text}」`); } });
      const tanks = names().map((name, j) => { const a0 = A[0][j * 4 + 2] / 100, a1 = B[0][j * 4 + 2] / 100, st = seatOfIdx(j, p), sy = says[j] || {};
        return { name, color: col(j), x: A[0][j * 4] + (B[0][j * 4] - A[0][j * 4]) * k, y: A[0][j * 4 + 1] + (B[0][j * 4 + 1] - A[0][j * 4 + 1]) * k, a: a0 + C.norm(a1 - a0) * k, alive: !!A[0][j * 4 + 3], shieldOn: A[0][j * 4 + 3] === 2, say: sy.until > srv() ? sy.text : '', sayLive: !!sy.live && sy.until > srv(),
          tag: st ? (st.state === 'self' ? '本人·' + name + (st.lastPlan ? ' · ' + ago(st.lastPlan) + '更新' : '') : LBL[st.state]) : '机器人', tag2: st && (st.state === 'self' || st.state === 'idle') && st.plan ? st.plan : '', tagGrey: !st || st.state !== 'self' }; });
      const bullets = [], sameN = A[1].length === B[1].length; for (let b = 0; b < A[1].length; b += 2) { const o = { x: A[1][b], y: A[1][b + 1], owner: A[3] ? A[3][b / 2] : undefined }; if (sameN && Math.hypot(B[1][b] - o.x, B[1][b + 1] - o.y) < 40) { o.vx = B[1][b] - o.x; o.vy = B[1][b + 1] - o.y; o.x += o.vx * k; o.y += o.vy * k; } bullets.push(o); }
      const items = []; for (let qq = 0; A[2] && qq < A[2].length; qq += 3) items.push({ id: qq, x: A[2][qq], y: A[2][qq + 1], type: ['triple', 'shield', 'fast'][A[2][qq + 2]] });
      draw(g, { S, tanks, bullets, fx, items, time: c.gt, colors: names().map((_, j) => col(j)) });
      const bd = (p && p.board) || info.board || []; hud($('#hud'), names().map((n, j) => ({ name: n, color: col(j), alive: tanks[j].alive, score: bd[j] ? bd[j].kills : 0 }))); }
    const tick = setInterval(() => { if (alive) panel(); }, 500), rs = () => { if (S) { sizeStage(stage, S, 330); g = fit(cv, S); } };
    addEventListener('resize', rs); stop = () => { alive = false; cancelAnimationFrame(raf); clearInterval(tick); if (es) es.close(); removeEventListener('resize', rs); stop = () => {}; };
    connect(); raf = requestAnimationFrame(frame); }

  async function viewBots(name) { stop(); if (name) { const b = await api('api/bots/' + encodeURIComponent(name)); main.innerHTML = `<div class="bar"><a class="btn" href="#/bots" style="text-decoration:none">返回</a><b>${esc(b.name)} · 第 ${b.version} 版</b></div><div class="hint">${esc(b.note || '')}</div><pre class="code">${esc(b.code)}</pre>`; return; }
    const { bots } = await api('api/bots'); main.innerHTML = `<div class="list">${bots.map((b, i) => `<a class="row" href="#/bots/${encodeURIComponent(b.name)}"><span class="num">${i + 1}</span><div class="grow"><b>${esc(b.name)}</b><small>${esc(b.author || '无名')} · 第 ${b.version} 版 · ${b.wins} 胜 ${b.losses} 负 ${b.draws} 平${b.note ? '<br>' + esc(b.note) : ''}</small></div><span class="num">${b.elo}</span></a>`).join('') || '<div class="hint">还没有机器人。</div>'}<div class="hint">想让自己的 agent 来打：把 MCP 接上，让它先读 tank_rules。</div></div>`; }

  function route() { vtag(); if (EMBED && EMBED.replay) { viewMatch(EMBED.replay.match.id, 1).catch(e => { main.innerHTML = '<div class="hint">出错了：' + esc(e.message) + '</div>'; }); return; } if (SHARE) { $('#nav').style.display = 'none'; const id = SHARE.split('.')[0]; api(`api/matches/${id}/live`).then(x => x && x.code ? viewLive(x.code) : viewMatch(id, 1)).catch(e => { main.innerHTML = '<div class="hint">' + (/40[13]/.test(e.message) ? '这个链接不对或者已经失效了。' : '出错了：' + esc(e.message)) + '</div>'; }); return; } const RM = new URLSearchParams(location.search).get('room'); if (RM && !EMBED && /^[0-9A-Fa-f]{6}\.[\w-]{16}$/.test(RM)) { $('#nav').style.display = 'none'; const [rid, rsig] = RM.split('.'); viewRoom(rid.toUpperCase(), rsig).catch(e => { main.innerHTML = '<div class="hint">出错了：' + esc(e.message) + '</div>'; }); return; } const W = new URLSearchParams(location.search).get('w'); if (W && !EMBED) { $('#nav').style.display = 'none'; viewLive(W).catch(e => { main.innerHTML = '<div class="hint">出错了：' + esc(e.message) + '</div>'; }); return; } const hs = location.hash.replace(/^#\/?/, '').split('?'), h = hs[0].split('/'), pre = new URLSearchParams(hs[1] || ''), v = EMBED ? 'play' : (h[0] || 'play'); document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.v === (v === 'match' ? 'arena' : v === 'room' ? 'play' : v)));
    const run = v === 'live' ? (h[1] ? viewLive(decodeURIComponent(h[1])) : viewLives()) : v === 'arena' ? viewArena() : v === 'match' ? viewMatch(h[1], h[2]) : v === 'room' ? viewRoom(String(h[1] || '').toUpperCase(), pre.get('sig') || '') : v === 'bots' ? viewBots(h[1] && decodeURIComponent(h[1])) : viewPlay(pre); run.catch(e => { main.innerHTML = `<div class="hint">出错了：${esc(e.message)}</div>`; }); }
  if (window.parent !== window) document.body.classList.add('embedded');   // 被嵌在主站叠层里：直播页顶上让出电话药丸的位置
  if (EMBED) $("#nav").style.display = "none"; addEventListener('hashchange', route); route();
})();
