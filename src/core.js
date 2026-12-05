// Tankyard 核心：迷宫、物理、对局，以及给机器人用的工具库。
// 一个文件、零依赖，Node 和浏览器共用；沙箱里的机器人也是拿这份源码去算弹道，所以预判和真实物理一模一样。
function TankCore() {
  'use strict';
  const CFG = { cols: 13, rows: 6, cell: 100, wall: 10, tankR: 21, speed: 245, back: 175, turn: 5.3, bulletR: 5, bulletSpeed: 415, bulletLife: 5, reload: 0.22, maxBullets: 6, clip: 5, clipReload: 1.6, dt: 1 / 60, maxTime: 90, graceEnd: 1.6, safeMuzzle: 0.1, ceasefire: 1.5, respawn: 3, spawnShield: 1.8, itemEvery: 5, buffTime: 9 };

  function rng(seed) { let a = (seed >>> 0) || 1; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const norm = a => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---------- 迷宫：先挖一棵生成树保证连通，再随机拆掉一些墙，留出绕路和反弹的空间 ----------
  function makeMaze(seed, o = {}) {
    const cols = o.cols || CFG.cols, rows = o.rows || CFG.rows, cell = CFG.cell, T = CFG.wall, R = rng(seed);
    const V = [], H = [];                       // V[c][r]：格 (c,r) 和 (c+1,r) 之间有没有墙；H[c][r]：(c,r) 和 (c,r+1)
    for (let c = 0; c < cols; c++) { V.push(new Array(rows).fill(1)); H.push(new Array(rows).fill(1)); }
    const seen = new Set(), stack = [[Math.floor(R() * cols), Math.floor(R() * rows)]]; seen.add(stack[0].join());
    while (stack.length) {
      const [c, r] = stack[stack.length - 1], opts = [];
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nc = c + dc, nr = r + dr; if (nc >= 0 && nr >= 0 && nc < cols && nr < rows && !seen.has(nc + ',' + nr)) opts.push([nc, nr, dc, dr]); }
      if (!opts.length) { stack.pop(); continue; }
      const [nc, nr, dc, dr] = opts[Math.floor(R() * opts.length)];
      if (dc === 1) V[c][r] = 0; else if (dc === -1) V[nc][r] = 0; else if (dr === 1) H[c][r] = 0; else H[c][nr] = 0;
      seen.add(nc + ',' + nr); stack.push([nc, nr]);
    }
    const open = o.open === undefined ? 0.22 : o.open;
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) { if (c < cols - 1 && V[c][r] && R() < open) V[c][r] = 0; if (r < rows - 1 && H[c][r] && R() < open) H[c][r] = 0; }
    const w = cols * cell, h = rows * cell, walls = [[-T, -T, w + 2 * T, T], [-T, h, w + 2 * T, T], [-T, 0, T, h], [w, 0, T, h]];
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      if (c < cols - 1 && V[c][r]) walls.push([(c + 1) * cell - T / 2, r * cell - T / 2, T, cell + T]);
      if (r < rows - 1 && H[c][r]) walls.push([c * cell - T / 2, (r + 1) * cell - T / 2, cell + T, T]);
    }
    return finish({ seed, cols, rows, cell, w, h, walls, V, H });
  }
  // 给每个格子记下附近的墙，查碰撞时只看这几堵
  function finish(S) {
    const near = []; for (let i = 0; i < S.cols * S.rows; i++) near.push([]);
    S.walls.forEach((q, i) => { const c0 = clamp(Math.floor((q[0] - 30) / S.cell), 0, S.cols - 1), c1 = clamp(Math.floor((q[0] + q[2] + 30) / S.cell), 0, S.cols - 1), r0 = clamp(Math.floor((q[1] - 30) / S.cell), 0, S.rows - 1), r1 = clamp(Math.floor((q[1] + q[3] + 30) / S.cell), 0, S.rows - 1); for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) near[r * S.cols + c].push(i); });
    S.near = near; return S;
  }
  const nearWalls = (S, x, y) => S.near[clamp(Math.floor(y / S.cell), 0, S.rows - 1) * S.cols + clamp(Math.floor(x / S.cell), 0, S.cols - 1)];
  function hitsWall(S, x, y, rad) { const ids = nearWalls(S, x, y); for (let k = 0; k < ids.length; k++) { const q = S.walls[ids[k]]; const cx = clamp(x, q[0], q[0] + q[2]), cy = clamp(y, q[1], q[1] + q[3]); if ((x - cx) * (x - cx) + (y - cy) * (y - cy) < rad * rad) return true; } return false; }
  function pushOut(S, p, rad) { for (let it = 0; it < 3; it++) { const ids = nearWalls(S, p.x, p.y); for (let k = 0; k < ids.length; k++) { const q = S.walls[ids[k]]; const cx = clamp(p.x, q[0], q[0] + q[2]), cy = clamp(p.y, q[1], q[1] + q[3]); let dx = p.x - cx, dy = p.y - cy; const d2 = dx * dx + dy * dy; if (d2 < rad * rad) { const d = Math.sqrt(d2) || 0.0001; if (d2 === 0) { dx = 1; dy = 0; } p.x = cx + dx / d * rad; p.y = cy + dy / d * rad; } } } }
  // 炮弹走一小步：横竖分开判，撞墙就反向。返回这一步有没有反弹
  function segDist(ax, ay, bx, by, px, py) { const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy; const t = L ? clamp(((px - ax) * dx + (py - ay) * dy) / L, 0, 1) : 0; return Math.hypot(ax + dx * t - px, ay + dy * t - py); }
  function stepBullet(S, b, dt) {
    let bounced = false; const nx = b.x + b.vx * dt; if (hitsWall(S, nx, b.y, CFG.bulletR)) { b.vx = -b.vx; bounced = true; } else b.x = nx;
    const ny = b.y + b.vy * dt; if (hitsWall(S, b.x, ny, CFG.bulletR)) { b.vy = -b.vy; bounced = true; } else b.y = ny; return bounced;
  }

  // ---------- 对局 ----------
  // mode: 'duel' 一命一局，最后活着的赢；'brawl' 大乱斗，死了重生，到时间按击杀数排名
  function spawnSpot(G, R, far) { const S = G.S; let best = null, bestD = -1; for (let tries = 0; tries < 40; tries++) { const c = Math.floor(R() * S.cols), r = Math.floor(R() * S.rows), x = (c + .5) * S.cell, y = (r + .5) * S.cell; let d = 1e9; for (const k of G.tanks) if (k.alive) d = Math.min(d, dist(k.x, k.y, x, y)); for (const b of G.bullets) d = Math.min(d, dist(b.x, b.y, x, y) * 1.5); if (d > bestD) { bestD = d; best = [x, y]; } if (d >= far) break; } return best; }
  function createGame(o) {
    const S = o.maze || makeMaze(o.seed, o), R = rng((o.seed || 1) * 7919 + 13), mode = o.mode || 'duel';
    const G = { S, mode, tanks: [], bullets: [], items: [], sparks: [], t: 0, tick: 0, events: [], over: false, winner: null, endAt: null, nextBullet: 1, nextItem: 1, maxTime: o.maxTime || CFG.maxTime, R, RV: rng((o.seed || 1) * 104729 + 7), itemAt: (o.items === undefined ? mode === 'brawl' : o.items) ? 3 : Infinity };
    const far = Math.min(Math.max(5.5 * S.cell, 0.38 * Math.hypot(S.w, S.h)), Math.hypot(S.w, S.h) / Math.sqrt(o.players.length) * 0.8);
    o.players.forEach((p, i) => { const [x, y] = spawnSpot(G, R, far); G.tanks.push({ id: i, name: p.name, color: p.color || '', voice: p.voice || null, human: !!p.human, rivals: p.rivals || null, x, y, a: Math.floor(R() * 4) * Math.PI / 2, alive: !p.spectator, spectator: !!p.spectator, ammo: CFG.clip, clipT: 0, reload: 0, bullets: 0, say: '', sayT: 0, shots: 0, kills: 0, deaths: 0, streak: 0, respawnAt: p.spectator ? Infinity : 0, spawnT: 0, shield: 0, triple: 0, fast: 0, v: { lastKiller: null, killed: {}, killedBy: {}, last: {}, quiet: 0, nearT: -9, idleAt: 4 + R() * 6 } }); });
    return G;
  }
  // ---------- 说话：每辆车有自己的台词本和自己的记忆（谁打过它、它打过谁、连杀了几个） ----------
  function speak(G, k, kind, vars, target) { const vo = k.voice; if (!vo || G.t < k.v.quiet) return false; if ((kind === 'near' || kind === 'idle' || kind === 'pickup' || kind === 'block' || kind === 'respawn') && G.RV() < .55) return false; let lines = vo[kind]; if (target && target.human && vo.human && vo.human[kind] && vo.human[kind].length && (!lines || !lines.length || G.RV() < .85)) lines = vo.human[kind]; if (!lines || !lines.length) return false;
    const rec = target && k.rivals && k.rivals[target.name]; if (rec) vars = { games: rec.games + 1, wins: rec.wins, losses: rec.losses, ...vars }; let i = Math.floor(G.RV() * lines.length); if (lines.length > 1 && i === k.v.last[kind]) i = (i + 1) % lines.length; k.v.last[kind] = i;
    const text = String(lines[i]).replace(/\{(\w+)\}/g, (_, key) => (vars && vars[key] !== undefined ? vars[key] : '')).slice(0, 28); if (!text) return false; if (k.sayLive && k.sayT > 0) return false; k.sayLive = false; k.say = text; k.sayT = 2.6; k.v.quiet = G.t + 2.2; G.events.push({ t: +G.t.toFixed(2), type: 'say', who: k.id, text }); return true; }
  function step(G, inputs) {
    if (G.over) return; const S = G.S, dt = CFG.dt; G.t += dt; G.tick++; const ev0 = G.events.length;
    for (const k of G.tanks) {
      if (!k.alive) { if (G.mode === 'brawl' && G.t >= k.respawnAt) { const [x, y] = spawnSpot(G, G.R, 5 * S.cell); Object.assign(k, { x, y, a: Math.floor(G.R() * 4) * Math.PI / 2, alive: true, reload: .3, spawnT: CFG.spawnShield, shield: 0, triple: 0, fast: 0, ammo: CFG.clip, clipT: 0 }); G.events.push({ t: +G.t.toFixed(2), type: 'spawn', who: k.id, x: Math.round(x), y: Math.round(y) }); const lk = k.v.lastKiller; if (!(lk !== null && lk !== k.id && G.tanks[lk] && speak(G, k, 'grudge', { name: G.tanks[lk].name, n: k.v.killedBy[lk] }, G.tanks[lk]))) speak(G, k, 'respawn', {}); } if (k.sayT > 0) k.sayT -= dt; continue; }
      const inp = k.orders ? obey(G, k, inputs[k.id] || {}) : inputs[k.id] || {}; const mv = clamp(+inp.move || 0, -1, 1), tr = clamp(+inp.turn || 0, -1, 1), boost = k.fast > 0 ? 1.45 : 1;
      k.a = norm(k.a + tr * CFG.turn * dt); const sp = (mv >= 0 ? CFG.speed : CFG.back) * boost; k.x += Math.cos(k.a) * mv * sp * dt; k.y += Math.sin(k.a) * mv * sp * dt; pushOut(S, k, CFG.tankR);
      if (k.reload > 0) k.reload -= dt; if (k.clipT > 0) { k.clipT -= dt; if (k.clipT <= 0) { k.clipT = 0; k.ammo = CFG.clip; } } if (k.sayT > 0) k.sayT -= dt; if (k.spawnT > 0) k.spawnT -= dt; if (k.triple > 0) k.triple -= dt; if (k.fast > 0) k.fast -= dt;
      if (typeof inp.say === 'string' && inp.say && inp.say !== k.say && G.t - (k.ownSayT || -9) > 3) { k.say = inp.say.slice(0, 28); k.sayT = 2.6; k.ownSayT = G.t; k.sayLive = false; G.events.push({ t: +G.t.toFixed(2), type: 'say', who: k.id, text: k.say }); }
      if (inp.fire && G.t >= CFG.ceasefire && k.reload <= 0 && k.ammo > 0 && k.bullets < CFG.maxBullets) { const angs = k.triple > 0 ? [0, -0.2, 0.2] : [0]; let fired = false;
        for (const da of angs) { const a = k.a + da, mx = k.x + Math.cos(a) * (CFG.tankR + CFG.bulletR + 3), my = k.y + Math.sin(a) * (CFG.tankR + CFG.bulletR + 3); if (hitsWall(S, mx, my, CFG.bulletR)) continue; G.bullets.push({ id: G.nextBullet++, owner: k.id, x: mx, y: my, vx: Math.cos(a) * CFG.bulletSpeed, vy: Math.sin(a) * CFG.bulletSpeed, age: 0, bounces: 0 }); k.bullets++; fired = true; if (!da) G.events.push({ t: +G.t.toFixed(2), type: 'fire', who: k.id, x: Math.round(mx), y: Math.round(my), a: +k.a.toFixed(2) }); }
        if (fired) { k.shots++; k.reload = CFG.reload; if (--k.ammo <= 0) { k.ammo = 0; k.clipT = CFG.clipReload; } if (k.orders) k.orders.shots++; } } }
    for (let i = 0; i < G.tanks.length; i++) for (let j = i + 1; j < G.tanks.length; j++) { const a = G.tanks[i], b = G.tanks[j]; if (!a.alive || !b.alive) continue; const d = dist(a.x, a.y, b.x, b.y); if (d < CFG.tankR * 2 && d > 0) { const o2 = (CFG.tankR * 2 - d) / 2, ux = (b.x - a.x) / d, uy = (b.y - a.y) / d; a.x -= ux * o2; a.y -= uy * o2; b.x += ux * o2; b.y += uy * o2; pushOut(S, a, CFG.tankR); pushOut(S, b, CFG.tankR); } }
    for (let i = G.bullets.length - 1; i >= 0; i--) { const b = G.bullets[i], px = b.x, py = b.y; b.age += dt; if (stepBullet(S, b, dt)) { b.bounces++; if (G.sparks.length < 60) G.sparks.push([b.x, b.y]); } let dead = b.age > CFG.bulletLife;
      if (!dead) for (const k of G.tanks) { if (!k.alive || (k.id === b.owner && b.age < CFG.safeMuzzle)) continue; const d = segDist(px, py, b.x, b.y, k.x, k.y);   // 按这一帧走过的整段算，快弹贴边擦过也不会穿过去
        if (d < CFG.tankR * 0.92 + CFG.bulletR) { dead = true; const own = G.tanks[b.owner];
          if (k.spawnT > 0) break;
          if (k.shield > 0) { k.shield--; G.events.push({ t: +G.t.toFixed(2), type: 'block', who: k.id, x: Math.round(k.x), y: Math.round(k.y) }); speak(G, k, 'block', { name: own.name }, own); break; }
          k.alive = false; k.deaths++; k.streak = 0; k.respawnAt = G.t + CFG.respawn; k.v.lastKiller = b.owner; k.v.killedBy[b.owner] = (k.v.killedBy[b.owner] || 0) + 1;
          G.events.push({ t: +G.t.toFixed(2), type: 'kill', victim: k.id, killer: b.owner, self: b.owner === k.id, bounces: b.bounces, age: +b.age.toFixed(2), x: Math.round(k.x), y: Math.round(k.y) });
          if (b.owner === k.id) { k.v.quiet = 0; speak(G, k, 'selfkill', {}); }
          else { own.kills++; own.streak++; own.v.killed[k.id] = (own.v.killed[k.id] || 0) + 1; k.v.quiet = 0; speak(G, k, 'death', { name: own.name, n: k.v.killedBy[b.owner] }, own);
            if (own.alive) { own.v.quiet = 0; const vars = { name: k.name, n: own.v.killed[k.id], streak: own.streak }; if (!(own.v.lastKiller === k.id && speak(G, own, 'revenge', vars, k)) && !(own.streak >= 3 && !k.human && speak(G, own, 'streak', vars, k)) && !(b.bounces >= 3 && speak(G, own, 'trick', { ...vars, b: b.bounces }, k))) speak(G, own, 'kill', vars, k); if (own.v.lastKiller === k.id) own.v.lastKiller = null; } }
          break; }
        else if (d < 48 && k.id !== b.owner && G.t - k.v.nearT > 6 && b.age > .3) { k.v.nearT = G.t; speak(G, k, 'near', { name: G.tanks[b.owner].name }, G.tanks[b.owner]); } }
      if (dead) { G.tanks[b.owner].bullets--; G.bullets.splice(i, 1); } }
    // 道具：三连发、护盾、加速
    if (G.t >= G.itemAt) { G.itemAt = G.t + CFG.itemEvery * (0.6 + G.R() * 0.8) * Math.max(.35, 12 / (S.cols * S.rows / 6)); if (G.items.length < Math.max(3, Math.round(S.cols * S.rows / 40))) { const c = Math.floor(G.R() * S.cols), r = Math.floor(G.R() * S.rows); G.items.push({ id: G.nextItem++, type: ['triple', 'shield', 'fast'][Math.floor(G.R() * 3)], x: (c + .5) * S.cell, y: (r + .5) * S.cell, born: G.t }); } }
    for (let i = G.items.length - 1; i >= 0; i--) { const it = G.items[i]; for (const k of G.tanks) { if (!k.alive || dist(k.x, k.y, it.x, it.y) > CFG.tankR + 16) continue; if (it.type === 'triple') k.triple = CFG.buffTime; else if (it.type === 'fast') k.fast = CFG.buffTime; else k.shield = 1; G.events.push({ t: +G.t.toFixed(2), type: 'pickup', who: k.id, item: it.type, x: it.x, y: it.y }); speak(G, k, 'pickup', { item: { triple: '三连发', shield: '护盾', fast: '加速' }[it.type] }); G.items.splice(i, 1); break; } }
    // 闲着的时候，看见人就嘴欠一句
    for (const k of G.tanks) { if (!k.alive || !k.voice || G.t < k.v.idleAt) continue; k.v.idleAt = G.t + 7 + G.RV() * 9; let foe = null, bd = 420; for (const o of G.tanks) if (o.alive && o.id !== k.id) { const d = dist(k.x, k.y, o.x, o.y); if (d < bd) { bd = d; foe = o; } } const hm = G.tanks.find(o => o.human && o.alive && o.id !== k.id && dist(k.x, k.y, o.x, o.y) < 520); if (hm && k.voice.human) foe = hm; if (foe) speak(G, k, 'idle', { name: foe.name }, foe); }
    // 开场：跟老对手打个招呼（同一本台词只让一辆车说）
    if (G.tick === 24) { const said = new Set(); for (const k of G.tanks) { if (!k.voice || !k.rivals || said.has(k.voice)) continue; const tg = G.tanks.find(o => o.id !== k.id && k.rivals[o.name] && k.rivals[o.name].games > 0); if (!tg) continue; const r = k.rivals[tg.name], kind = { self: 'meetSelf', lost: 'meetLost', won: 'meetWon' }[r.last]; said.add(k.voice); k.v.quiet = 0; if (!(kind && speak(G, k, kind, { name: tg.name }, tg))) speak(G, k, 'meet', { name: tg.name }, tg); } }
    const alive = G.tanks.filter(k => k.alive);
    if (G.mode === 'brawl') { if (G.t >= G.maxTime) { G.over = true; let top = null, tie = false; for (const k of G.tanks) { if (!top || k.kills > top.kills) { top = k; tie = false; } else if (k.kills === top.kills) tie = true; } G.winner = tie || !top ? null : top.id; G.events.push({ t: +G.t.toFixed(2), type: 'end', winner: G.winner, reason: 'time' }); if (top && !tie && top.alive) speak(G, top, 'win', {}); } }
    else { if (alive.length <= 1 && G.endAt === null) G.endAt = G.t + (G.bullets.length ? CFG.graceEnd : 0.4);   // 最后一发可能把自己也带走，等一下再宣布
      if ((G.endAt !== null && (G.t >= G.endAt || !alive.length)) || G.t >= G.maxTime) { G.over = true; G.winner = alive.length === 1 ? alive[0].id : null; G.events.push({ t: +G.t.toFixed(2), type: 'end', winner: G.winner, reason: G.t >= G.maxTime ? 'timeout' : alive.length ? 'last' : 'draw' }); if (alive.length === 1) speak(G, alive[0], 'win', {}); } }
    void ev0;
  }
  // 机器人每一帧看到的东西
  // ---- 本人上场：车里坐着一个人（或者一个真的在场的 AI），隔几秒说句话、下个指令，车身照办 ----
  // 指令：{ fire:'hold' 不开炮 | stance:'flee' 只躲不打 / 'stay' 原地不动 | follow:'名字' 跟着走且不打它 | target:'名字' 追着它（only 为真时只打它）
  //        truce:['名字'] 不打这些人 | maxShots:n 这条指令期间最多开 n 炮 | ttl:秒（默认 30，过期恢复自由）}
  function command(G, id, o) { const k = G.tanks[id]; if (!k || !o) return false;
    if (typeof o.say === 'string' && o.say.trim()) { k.say = o.say.trim().replace(/\s+/g, ' ').slice(0, 40); k.sayT = 4; k.ownSayT = G.t; k.sayLive = true; G.events.push({ t: +G.t.toFixed(2), type: 'say', who: id, text: k.say, live: true }); }
    if (o.orders === null) k.orders = null;
    else if (o.orders && typeof o.orders === 'object') { const r = o.orders, name = v => (typeof v === 'string' && v ? v.slice(0, 24) : '');
      k.orders = { fire: r.fire === 'hold' ? 'hold' : '', stance: r.stance === 'flee' || r.stance === 'stay' ? r.stance : '', follow: name(r.follow), target: name(r.target), only: !!r.only, truce: Array.isArray(r.truce) ? r.truce.map(name).filter(Boolean).slice(0, 12) : [], maxShots: Number.isFinite(+r.maxShots) && r.maxShots !== null && r.maxShots !== undefined ? Math.max(0, Math.floor(+r.maxShots)) : null, until: G.t + clamp(+r.ttl || 30, 3, 180), shots: 0 }; }
    return true; }
  function obey(G, k, inp) { const o = k.orders; if (G.t > o.until) { k.orders = null; return inp; }
    const L = G._lib || (G._lib = makeLib(G.S)), out = Object.assign({}, inp), who = n => n ? G.tanks.find(t => t.alive && t.id !== k.id && t.name === n) : null, fol = who(o.follow), tgt = who(o.target);
    if (o.stance || fol || (tgt && L.blocked(k.x, k.y, tgt.x, tgt.y))) { const esc = L.dodge(k, G.bullets); let go = null;
      if (esc) go = esc;
      else if (o.stance === 'stay') go = { move: 0, turn: out.turn || 0 };
      else if (o.stance === 'flee') { let near = null, nd = 1e9; for (const t of G.tanks) if (t.alive && t.id !== k.id) { const d = dist(k.x, k.y, t.x, t.y); if (d < nd) { nd = d; near = t; } }
        if (near && nd < 700) { let best = null, bs = -1e9; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, x = clamp(k.x + Math.cos(a) * 320, 30, G.S.w - 30), y = clamp(k.y + Math.sin(a) * 320, 30, G.S.h - 30), s = dist(x, y, near.x, near.y) - (L.blocked(k.x, k.y, x, y, CFG.tankR) ? 150 : 0); if (s > bs) { bs = s; best = [x, y]; } } go = L.goto(k, best[0], best[1]); } else go = { move: 0, turn: 0 }; }
      else if (fol) go = dist(k.x, k.y, fol.x, fol.y) > 170 || L.blocked(k.x, k.y, fol.x, fol.y) ? L.goto(k, fol.x, fol.y) : { move: 0, turn: clamp(norm(Math.atan2(fol.y - k.y, fol.x - k.x) - k.a) * 3, -1, 1) };
      else go = L.goto(k, tgt.x, tgt.y);
      out.move = go.move; out.turn = go.turn; }
    if (out.fire) { if (o.fire === 'hold' || o.stance === 'flee' || (o.maxShots !== null && o.shots >= o.maxShots)) out.fire = false;
      else if (o.truce.length || fol || (tgt && o.only)) { const s = L.shot(k, k.a, G.tanks.map(t => ({ id: t.id, x: t.x, y: t.y, alive: t.alive, shielded: false }))), hit = s && s.hit !== null ? G.tanks[s.hit] : null;
        if (hit && (o.truce.includes(hit.name) || (fol && hit.id === fol.id))) out.fire = false; if (tgt && o.only && !(hit && hit.id === tgt.id)) out.fire = false; } }
    return out; }
  function view(G, id) { const me = G.tanks[id]; return { t: +G.t.toFixed(3), mode: G.mode, me: { id, x: me.x, y: me.y, a: me.a, reload: Math.max(0, me.reload), bullets: me.bullets, ammo: me.ammo, clipT: Math.max(0, me.clipT), alive: me.alive, kills: me.kills, shield: me.shield, triple: Math.max(0, me.triple), fast: Math.max(0, me.fast), spawnT: Math.max(0, me.spawnT), rivals: me.rivals || {}, orders: me.orders || null }, tanks: G.tanks.map(k => ({ id: k.id, name: k.name, human: !!k.human, ammo: k.ammo, say: k.sayT > 0 ? k.say : '', x: k.x, y: k.y, a: k.a, alive: k.alive, kills: k.kills, shielded: k.spawnT > 0 || k.shield > 0 })), bullets: G.bullets.map(b => ({ id: b.id, owner: b.owner, x: b.x, y: b.y, vx: b.vx, vy: b.vy, age: b.age, bounces: b.bounces })), items: G.items.map(it => ({ id: it.id, type: it.type, x: it.x, y: it.y })) }; }

  // ---------- 给机器人的工具库：全部基于同一套物理 ----------
  function makeLib(S) {
    const cellOf = (x, y) => [clamp(Math.floor(x / S.cell), 0, S.cols - 1), clamp(Math.floor(y / S.cell), 0, S.rows - 1)];
    const center = (c, r) => [(c + .5) * S.cell, (r + .5) * S.cell];
    const canPass = (c, r, dc, dr) => { const nc = c + dc, nr = r + dr; if (nc < 0 || nr < 0 || nc >= S.cols || nr >= S.rows) return false; if (dc === 1) return !S.V[c][r]; if (dc === -1) return !S.V[nc][r]; if (dr === 1) return !S.H[c][r]; return !S.H[c][nr]; };
    // 从 (x,y) 到 (tx,ty) 的格子路线（一串格子中心，不含起点格）
    function path(x, y, tx, ty) { const [c0, r0] = cellOf(x, y), [c1, r1] = cellOf(tx, ty); if (c0 === c1 && r0 === r1) return []; const prev = new Map(), q = [[c0, r0]]; prev.set(c0 + ',' + r0, null);
      for (let i = 0; i < q.length; i++) { const [c, r] = q[i]; if (c === c1 && r === r1) break; for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (!canPass(c, r, dc, dr)) continue; const key = (c + dc) + ',' + (r + dr); if (prev.has(key)) continue; prev.set(key, [c, r]); q.push([c + dc, r + dr]); } }
      const out = []; let cur = [c1, r1]; if (!prev.has(c1 + ',' + r1)) return out; while (cur && !(cur[0] === c0 && cur[1] === r0)) { out.push(center(cur[0], cur[1])); cur = prev.get(cur[0] + ',' + cur[1]); } return out.reverse(); }
    // 两点之间有没有墙挡着（pad：把线当成多粗）
    function blocked(x1, y1, x2, y2, pad) { const d = dist(x1, y1, x2, y2), n = Math.max(1, Math.ceil(d / 6)), rad = pad === undefined ? CFG.bulletR : pad; for (let i = 0; i <= n; i++) if (hitsWall(S, x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n, rad)) return true; return false; }
    // 从某点朝某角度打一发，炮弹之后的轨迹：[[x,y,t,bounces],...]，每 step 秒一个点
    function trace(x, y, angle, secs, stepSecs) { const b = { x, y, vx: Math.cos(angle) * CFG.bulletSpeed, vy: Math.sin(angle) * CFG.bulletSpeed }; return predict(b, secs === undefined ? 3 : secs, stepSecs); }
    function predict(b0, secs, stepSecs) { const b = { x: b0.x, y: b0.y, vx: b0.vx, vy: b0.vy }, out = [], every = Math.max(1, Math.round((stepSecs || 0.05) / CFG.dt)), left = Math.min(secs === undefined ? 2 : secs, CFG.bulletLife - (b0.age || 0)); let bn = 0;
      for (let i = 1, n = Math.round(left / CFG.dt); i <= n; i++) { if (stepBullet(S, b, CFG.dt)) bn++; if (i % every === 0) out.push([b.x, b.y, i * CFG.dt, bn]); } return out; }
    // 站在 (x,y) 不动，多少秒后会被场上的炮弹打到（没有就是 Infinity）
    function threat(x, y, bullets, horizon, margin) { let best = Infinity; const rad = CFG.tankR + CFG.bulletR + (margin === undefined ? 6 : margin); for (const b of bullets) { if (dist(b.x, b.y, x, y) > CFG.bulletSpeed * (horizon || 1.5) + rad) continue; const pts = predict(b, horizon || 1.5, 0.034); for (const p of pts) { if (p[2] >= best) break; if (dist(p[0], p[1], x, y) < rad) { best = p[2]; break; } } } return best; }
    const muzzle = (x, y, a) => [x + Math.cos(a) * (CFG.tankR + CFG.bulletR + 3), y + Math.sin(a) * (CFG.tankR + CFG.bulletR + 3)];
    const angleTo = (x1, y1, x2, y2) => Math.atan2(y2 - y1, x2 - x1), wall = (x, y, rad) => hitsWall(S, x, y, rad === undefined ? CFG.tankR : rad);
    // ---- 下面是「现成的招」：最容易写错的几件事，库里替你做对 ----
    // 这一炮打出去会怎样。me 是开炮的车，a 是角度，tanks 是 world.tanks。
    // 返回 null（炮口顶墙开不了）或 { hit: 打中谁的 id 或 null, t: 几秒后, bounces, self: 会不会先弹回来打到自己 }
    function shot(me, a, tanks, secs) { const m = muzzle(me.x, me.y, a); if (hitsWall(S, m[0], m[1], CFG.bulletR)) return null; const pts = trace(m[0], m[1], a, secs === undefined ? 2.2 : secs, 0.034), R = CFG.tankR;
      for (const p of pts) { for (const k of tanks) { if (!k.alive || k.id === me.id || k.shielded) continue; if (dist(p[0], p[1], k.x, k.y) < R * 0.85) return { hit: k.id, t: p[2], bounces: p[3], self: false }; } if (p[2] > 0.18 && dist(p[0], p[1], me.x, me.y) < R + CFG.bulletR + 10) return { hit: null, t: p[2], bounces: p[3], self: true }; } return { hit: null, t: Infinity, bounces: 0, self: false }; }
    // 朝 foe 该瞄哪个角度：看得见就直瞄（foe 带 vx、vy 就算提前量），看不见就扫一圈找不会打到自己的反弹角。
    // 返回 { angle, direct, t, bounces } 或 null（现在没有打得中的角度）
    function aim(me, foe, tanks, n) { const d = dist(me.x, me.y, foe.x, foe.y);
      if (!blocked(me.x, me.y, foe.x, foe.y)) { const lead = d / CFG.bulletSpeed, a = angleTo(me.x, me.y, foe.x + (foe.vx || 0) * lead, foe.y + (foe.vy || 0) * lead), s = shot(me, a, tanks, lead + 0.6); if (s && !s.self) return { angle: a, direct: true, t: lead, bounces: 0 }; }
      let best = null; n = n || 40; for (let i = 0; i < n; i++) { const a = -Math.PI + (i + .5) / n * Math.PI * 2, s = shot(me, a, tanks, 2.0); if (!s || s.self || s.hit !== foe.id) continue; const cost = Math.abs(norm(a - me.a)) / CFG.turn + s.t; if (!best || cost < best.cost) best = { angle: a, direct: false, t: s.t, bounces: s.bounces, cost }; } return best; }
    // 要不要躲、怎么躲：站着不动 horizon 秒内会挨打，就在几种走法里挑最安全的，返回 { move, turn }；不用躲返回 null
    function dodge(me, bullets, horizon) { const hz = horizon === undefined ? 1.0 : horizon; if (threat(me.x, me.y, bullets, hz) === Infinity) return null; let best = null, bs = -1;
      for (const mv of [1, -1, 0.5, 0]) for (const tr of [0, 1, -1]) { let x = me.x, y = me.y, a = me.a, bump = false; for (let s = 0; s < 4; s++) { const tau = 0.07; a += tr * CFG.turn * tau; const sp = mv >= 0 ? CFG.speed : CFG.back, nx = x + Math.cos(a) * mv * sp * tau, ny = y + Math.sin(a) * mv * sp * tau; if (mv && hitsWall(S, nx, ny, CFG.tankR + 1)) { bump = true; break; } x = nx; y = ny; }
        const th = threat(x, y, bullets, hz + 0.5), score = (th === Infinity ? 9 : th) - (bump ? .5 : 0) + (mv ? .04 : 0); if (score > bs) { bs = score; best = { move: mv, turn: tr }; } } return best; }
    // 朝一个点开过去（会自己拐弯，背对着且很近时会倒车）
    function steer(me, x, y) { const diff = norm(angleTo(me.x, me.y, x, y) - me.a), ad = Math.abs(diff); if (ad > 2.7 && dist(me.x, me.y, x, y) < 70) return { move: -1, turn: clamp(norm(diff - Math.PI) * 4, -1, 1) }; return { move: ad < 1.2 ? clamp(Math.cos(ad) * 1.25 - 0.25, 0, 1) : 0, turn: Math.abs(diff) < 0.04 ? 0 : clamp(diff * 3.2, -1, 1) }; }
    // 沿着迷宫的路走到 (x,y)：能直线看到的拐点就直接抄近道
    function goto(me, x, y) { const p = path(me.x, me.y, x, y); if (!p.length) return steer(me, x, y); let wp = p[0]; if (blocked(me.x, me.y, wp[0], wp[1], CFG.tankR - 4)) { const c = cellOf(me.x, me.y), m = center(c[0], c[1]); if (dist(me.x, me.y, m[0], m[1]) > 14) return steer(me, m[0], m[1]); } for (let i = Math.min(p.length, 4) - 1; i >= 1; i--) if (!blocked(me.x, me.y, p[i][0], p[i][1], CFG.tankR + 3)) { wp = p[i]; break; } return steer(me, wp[0], wp[1]); }
    return { CFG, norm, dist, clamp, angleTo, cellOf, center, canPass, path, blocked, trace, predict, threat, muzzle, hitsWall: wall, shot, aim, dodge, steer, goto };
  }
  return { CFG, rng, norm, dist, clamp, makeMaze, finish, createGame, step, view, command, makeLib, hitsWall, stepBullet };
}
if (typeof module !== 'undefined') module.exports = TankCore;
