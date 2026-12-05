'use strict';
// 直播用的「旁观事件流」（12/3）：服务器跑一轮时顺手记下每辆车的看点，和网页旁观（app.js wev/wbullets/wlook）同一套口径：
// 谁打了谁、躲过一发、护盾挡掉、捡道具、车头说话、换弹、追谁/往后撤；外加每秒一行全场近况（snaps）。
// 直播网页按时间放出来，只挑「岚」那辆和玩家镜头那辆往电话报（tank-event w-*），所以这里每辆车都记。
// items: {t, kind, who, ...}；kind=kill 时是 {killer, victim, self, bounces, streak}，网页按镜头决定报成 w-kill / w-died / w-other。
// snaps: [t, [[alive, kills, deaths, ammo, reloading, doing, target, dist, trail, note], ...每辆车]]
// note 是那辆车自己报的打算（bots/lan.js tick 返回的 note:{state, why, target}，12/3 起），没有就是 null
const noteOf = r => { const n = r && r.note; if (!n || typeof n !== 'object' || typeof n.state !== 'string') return null; return [n.state.slice(0, 12), String(n.why || '').slice(0, 12), String(n.target || '').slice(0, 24)]; };
function createWatchFeed(G, CFG) {
  const items = [], snaps = [], near = new Map(), mv = {}, last = {};
  let evi = 0, nextLook = 0, lastIn = {};
  const T = () => +G.t.toFixed(2);
  const gate = (kind, id, gap) => { const k = kind + ':' + id; if (G.t - (last[k] ?? -99) < gap) return false; last[k] = G.t; return true; };
  const item = (kind, who, extra) => items.push({ t: T(), kind, who, ...extra });
  function look() {
    for (const k of G.tanks) {
      const m = mv[k.id] || (mv[k.id] = { trail: [], doing: '', target: '', dist: -1 });
      if (!k.alive) { m.prev = null; m.doing = '死了等重生'; continue; }
      let nb = null, nd = 1e9;
      for (const o of G.tanks) { if (o.id === k.id || !o.alive) continue; const d = Math.hypot(o.x - k.x, o.y - k.y); if (d < nd) { nd = d; nb = o; } }
      let doing = k.clipT > 0 ? '换弹' : 'roam'; const p = m.prev;
      if (p && nb && p.tid === nb.id) { const dd = nd - p.d, step = Math.hypot(k.x - p.x, k.y - p.y); if (doing === 'roam') doing = step < 12 ? '停着' : dd < -30 ? '追' : dd > 30 ? '撤' : '转悠'; else if (dd > 30) doing = '边换弹边撤'; }
      else if (doing === 'roam') doing = '转悠';
      m.prev = nb ? { tid: nb.id, d: nd, x: k.x, y: k.y } : null; m.dist = nb ? Math.round(nd) : -1; const tgt = nb ? nb.name : '';
      if (doing === '换弹' && m.doing !== '换弹' && m.doing !== '边换弹边撤' && gate('w-reload', k.id, 10)) item('w-reload', k.id, { near: tgt, dist: m.dist });
      const step = doing + (doing === '追' || doing === '撤' || doing === '边换弹边撤' ? ' ' + tgt : '');
      if (doing === m.doing && tgt === m.target) {
        m.same = (m.same || 0) + 1;
        if (m.same === 2 && m.trail[m.trail.length - 1] !== step) {
          m.trail.push(step); if (m.trail.length > 6) m.trail.shift();
          if (doing === '追' && nd < 420) { if (gate('w-chase', k.id, 12)) item('w-chase', k.id, { target: tgt, dist: m.dist }); }
          else if (doing !== '换弹' && gate('w-move', k.id, 3)) item('w-move', k.id, { doing, target: tgt, dist: m.dist });
        }
      } else m.same = 0;
      m.doing = doing; m.target = tgt;
    }
    snaps.push([T(), G.tanks.map(k => { const m = mv[k.id] || {}; return [k.alive ? 1 : 0, k.kills, k.deaths, k.ammo, k.clipT > 0 ? 1 : 0, m.doing || '', m.target || '', m.dist ?? -1, (m.trail || []).slice(-5), noteOf(lastIn[k.id])]; })]);
  }
  function tick(inputs) {
    if (inputs) lastIn = inputs;
    for (; evi < G.events.length; evi++) {
      const e = G.events[evi];
      if (e.type === 'kill') {
        near.forEach((v, key) => { if (v.id === e.victim) near.delete(key); });
        items.push({ t: e.t, kind: 'kill', killer: e.killer, victim: e.victim, self: !!e.self, bounces: e.bounces || 0, streak: e.self || !G.tanks[e.killer] ? 0 : G.tanks[e.killer].streak || 0 });
      } else if (e.type === 'block' && gate('w-block', e.who, 4)) item('w-block', e.who, {});
      else if (e.type === 'say' && e.text && gate('w-say', e.who, 3)) item('w-say', e.who, { text: String(e.text).slice(0, 40), live: !!e.live });
      else if (e.type === 'pickup' && gate('w-pickup', e.who, 4)) item('w-pickup', e.who, { item: { triple: '三连发', shield: '护盾', fast: '加速' }[e.item] || '' });
      else if (e.type === 'end') items.push({ t: e.t, kind: 'end', winner: G.winner ?? null });
    }
    // 子弹擦着车过去又没打中 = 躲过一发
    const R = CFG.tankR + 22;
    for (const b of G.bullets) for (const k of G.tanks) {
      const key = b.id + ':' + k.id;
      if (b.owner === k.id || !k.alive || k.spawnT > 0 || near.has(key)) continue;
      if (Math.hypot(b.x - k.x, b.y - k.y) < R) near.set(key, { id: k.id, bid: b.id, owner: b.owner });
    }
    near.forEach((n, key) => {
      const b = G.bullets.find(x => x.id === n.bid), k = G.tanks[n.id];
      if (!k.alive) { near.delete(key); return; }
      if (!b || Math.hypot(b.x - k.x, b.y - k.y) > CFG.tankR + 70) { near.delete(key); if (gate('w-dodge', n.id, 8)) item('w-dodge', n.id, { from: n.owner }); }
    });
    if (G.t >= nextLook) { nextLook += 1; look(); }
  }
  function done() { if (!snaps.length || snaps[snaps.length - 1][0] < T()) look(); return { items, snaps }; }
  return { tick, done };
}
module.exports = { createWatchFeed };
