'use strict';
// 擂台：交机器人、开打、出战报。HTTP 接口和 MCP 工具都调这一层。
const { runRound, validate } = require('./runner'); const TankCore = require('./core'); const { HOME } = require('./store');
const E = (msg, status = 400) => Object.assign(Error(msg), { status });

function createArena(store, o = {}) {
  const base = o.baseUrl || '', { shareUrl } = require('./share'), share = id => shareUrl(base, o.shareSecret || o.token, id);
  const KINDS = ['kill', 'revenge', 'streak', 'trick', 'death', 'selfkill', 'respawn', 'grudge', 'pickup', 'block', 'near', 'idle', 'win', 'meet', 'meetSelf', 'meetLost', 'meetWon'];
  function cleanVoice(v, nested) { if (!v || typeof v !== 'object') return undefined; const out = {}; for (const k of KINDS) if (Array.isArray(v[k])) { const l = v[k].filter(x => typeof x === 'string' && x.trim()).slice(0, 12).map(x => x.trim().slice(0, 40)); if (l.length) out[k] = l; } if (!nested) { const h = cleanVoice(v.human, true); if (h) out.human = h; } return Object.keys(out).length ? out : undefined; }
  function submit({ name, code, author, note, voice, owner }) { owner = owner || HOME;
    const old = store.meta(name); if (old && !store.canEdit(old, owner)) store.saveBot({ name, code: '', owner });   // 别家的车：试跑之前就拒（saveBot 会抛 403 和原因）
    let v; try { v = validate(code); } catch (e) { throw E('这段代码跑不起来：' + e.message); }
    if (!v.ok) throw E('试跑时出错：' + v.errors.map(x => x.error).join('；'));
    const r = store.saveBot({ name, code, author, note, voice: cleanVoice(voice), owner }); return { ...r, msPerTick: v.msPerTick, message: r.same ? `和 ${name} 的第 ${r.version} 版一模一样，没有新存。` : `${name} 第 ${r.version} 版存好了。` + (r.version === 1 ? `下一步：tank_match 打 ["${name}", "靶子"] 看它能不能动、会不会开炮，再用 tank_report 看战报。` : '') }; }
  function match({ bots, rounds = 5, seed, feed = false, live = false }) {
    if (!Array.isArray(bots) || bots.length < 2 || bots.length > 4) throw E('要 2 到 4 个机器人');
    const picked = bots.map(b => { const [n, v] = String(b).split('@'); const c = store.getCode(n, v); if (!c) throw E(`没有这个机器人：${b}`, 404); return c; });
    if (new Set(picked.map(p => p.name)).size !== picked.length) throw E('同一个机器人不能自己打自己');
    rounds = Math.max(1, Math.min(20, +rounds || 5)); seed = Number.isFinite(+seed) ? +seed : Math.floor(Math.random() * 1e9);
    const out = [], score = picked.map(() => 0); let draws = 0;
    for (let i = 0; i < rounds; i++) { const order = picked.map((_, k) => (k + i) % picked.length);   // 轮流换出生位，谁也不占便宜
      const r = runRound({ seed: seed + i, feed, bots: order.map(k => ({ name: picked[k].name, code: picked[k].code, voice: picked[k].voice })) });
      const back = order; const fix = idx => (idx === null ? null : back[idx]); r.winner = fix(r.winner);
      r.events.forEach(e => { for (const key of ['who', 'victim', 'killer', 'winner']) if (typeof e[key] === 'number') e[key] = back[e[key]]; });
      const stats = []; r.stats.forEach((s, k) => { stats[back[k]] = s; }); r.stats = stats; r.order = back;
      if (r.feed) { for (const it of r.feed.items) for (const key of ['who', 'killer', 'victim', 'from', 'winner']) if (typeof it[key] === 'number') it[key] = back[it[key]]; r.feed.snaps = r.feed.snaps.map(([t, rows]) => { const o = []; rows.forEach((row, k) => { o[back[k]] = row; }); return [t, o]; }); }
      if (r.winner === null) draws++; else score[r.winner]++; store.applyResult(picked.map(p => p.name), r.winner); out.push(r); }
    const m = { at: new Date().toISOString(), seed, ...(live ? { live: true } : {}), bots: picked.map(p => ({ name: p.name, version: p.version })), score, draws,
      rounds: out.map(r => ({ seed: r.seed, winner: r.winner, time: r.time, stats: r.stats, events: r.events.filter(e => e.type !== 'fire'), shots: r.events.filter(e => e.type === 'fire').length })) };
    const id = store.saveMatch(m, out.map(r => { const frames = r.frames.map(f => { const t = []; r.order.forEach((orig, k) => { t[orig * 4] = f[0][k * 4]; t[orig * 4 + 1] = f[0][k * 4 + 1]; t[orig * 4 + 2] = f[0][k * 4 + 2]; t[orig * 4 + 3] = f[0][k * 4 + 3]; }); return [t, f[1], f[2] || [], (f[3] || []).map(k => r.order[k])]; }); return { ...r, frames }; }));
    return { id, summary: summary(m), watch: share(id) };
  }
  function summary(m) { const names = m.bots.map(b => `${b.name}(第${b.version}版)`); return `${names.join(' 对 ')}，打了 ${m.rounds.length} 轮：` + m.bots.map((b, i) => `${b.name} ${m.score[i]} 胜`).join('，') + `，平 ${m.draws}。`; }
  // 给写机器人的 agent 看的战报：每一轮怎么死的、谁的炮弹、弹了几下、有没有打到自己
  function report(id, round) { const m = store.getMatch(id); if (!m) throw E('没有这场比赛', 404); const name = i => (i === null || i === undefined ? '没人' : m.bots[i].name); const lines = [summary(m), ''];
    m.rounds.forEach((r, i) => { if (round && +round !== i + 1) return; lines.push(`第 ${i + 1} 轮（种子 ${r.seed}，${r.time} 秒）：${r.winner === null ? '平局' : name(r.winner) + ' 赢'}`);
      for (const e of r.events) { if (e.type === 'kill') lines.push(`  ${e.t}s  ${name(e.victim)} 出局：${e.self ? '被自己的炮弹打中' : '被 ' + name(e.killer) + ' 打中'}（这发飞了 ${e.age} 秒，反弹 ${e.bounces} 次，位置 ${e.x},${e.y}）`); if (e.type === 'end' && e.reason === 'timeout') lines.push(`  ${e.t}s  超时，没分出胜负`); }
      r.stats.forEach(s => { lines.push(`  ${s.name}：开了 ${s.shots} 炮，打掉 ${s.kills} 个${s.selfKill ? '，自杀' : ''}，每帧 ${s.msPerTick} 毫秒${s.disabled ? '，出错太多被停用' : ''}`); for (const er of s.errors) lines.push(`    出错 @${er.t}s：${er.error}`); }); });
    return lines.join('\n'); }
  const rules = () => require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', 'RULES.md'), 'utf8');
  return { share, submit, match, report, rules, store, cfg: TankCore().CFG };
}
module.exports = { createArena };
