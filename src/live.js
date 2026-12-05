'use strict';
// 直播（12/3）：开一场比赛，服务器先一口气算完（结果和普通擂台一样），再按真实速度一帧帧放给观战的人。
// 谁打开观战链接都看同一个时刻；中途进来的从当前时刻接着看，之前的事在旁边列着。还没放到的帧、事件、胜负一律不给。
// 观战码：每场单独一串随机码，只能看这一场，比赛放完 30 分钟后作废；拿着它碰不到别的接口（交机器人、开打还是要口令）。
// 记录存在数据目录 live/ 下，坦克场重启（同步换版本）后接着放。
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const FPS = 30;                      // 回放帧：每 2 个 tick 记一帧，tick 是 1/60 秒
const CODE = /^[A-Za-z0-9_-]{16,64}$/;
const E = (msg, status = 400) => Object.assign(Error(msg), { status });

function createLive(arena, { dataDir, now = Date.now, lead = 6000, gap = 5000, keep = 30 * 60e3, max = 3, base = '' } = {}) {
  const store = arena.store, dir = dataDir ? path.join(dataDir, 'live') : null, lives = new Map(), cache = new Map();
  if (dir) { fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) { try { const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); if (r.endAt + keep > now()) lives.set(r.code, r); else fs.unlinkSync(path.join(dir, f)); } catch (_) {} } }
  const sweep = () => { for (const [c, r] of lives) if (r.endAt + keep < now()) { lives.delete(c); if (dir) try { fs.unlinkSync(path.join(dir, r.matchId + '.json')); } catch (_) {} } };
  const round = (r, n) => { const k = r.matchId + '.' + n; let v = cache.get(k); if (!v) { v = store.getRound(r.matchId, n); if (!v) return null; v.ev = (v.events || []).filter(e => e.type !== 'fire'); cache.set(k, v); if (cache.size > 24) cache.delete(cache.keys().next().value); } return v; };
  const watchUrl = code => `${base}/?w=${code}`;
  const title = r => r.names.join(' 对 ');
  const active = () => { sweep(); return [...lives.values()].filter(r => r.endAt > now()); };

  function start({ bots, rounds = 3, seed, delay } = {}) {
    if (active().length >= max) throw E(`同时最多 ${max} 场直播，等一场放完再开`, 429);
    rounds = Math.max(1, Math.min(9, +rounds || 3));
    const m = arena.match({ bots, rounds, seed, feed: true, live: true });
    const meta = store.getMatch(m.id), code = crypto.randomBytes(16).toString('base64url');
    let at = now() + Math.max(2000, Math.min(60000, Number.isFinite(+delay) ? +delay * 1000 : lead));
    const sched = [];
    for (let i = 1; i <= rounds; i++) { const R = store.getRound(m.id, i), dur = Math.round(R.frames.length / FPS * 1000); sched.push({ at, dur }); at += dur + gap; }
    const r = { code, matchId: m.id, names: meta.bots.map(b => b.name), versions: meta.bots.map(b => b.version), rounds, startAt: sched[0].at, endAt: sched.at(-1).at + sched.at(-1).dur, sched, created: now() };
    store.setLive(m.id, r.endAt);
    lives.set(code, r); if (dir) fs.writeFileSync(path.join(dir, m.id + '.json'), JSON.stringify(r));
    return { code, matchId: m.id, title: title(r), rounds, startAt: r.startAt, endAt: r.endAt, watch: watchUrl(code), share: arena.share ? arena.share(m.id) : watchUrl(code) };
  }

  // 现在放到哪：phase waiting 等开场 / playing 第 round 轮在放 / break 两轮之间 / over 放完了
  function where(r, T) {
    if (T < r.startAt) return { phase: 'waiting', idx: -1 };
    let idx = 0; for (let i = 0; i < r.sched.length; i++) if (r.sched[i].at <= T) idx = i;
    const s = r.sched[idx];
    if (T < s.at + s.dur) return { phase: 'playing', idx };
    return { phase: idx === r.sched.length - 1 ? 'over' : 'break', idx };
  }
  function scoreOf(r, m, T) { const score = r.names.map(() => 0); let draws = 0; const done = [];
    r.sched.forEach((s, i) => { if (s.at + s.dur <= T) { const w = m.rounds[i].winner; if (w === null) draws++; else score[w]++; done.push({ n: i + 1, winner: w }); } }); return { score, draws, done }; }
  // 旁边列着的事：已放完的轮全部 + 这一轮放到现在的（打掉谁、谁赢）
  function logOf(r, m, T) { const out = [], nm = i => r.names[i] ?? '?';
    r.sched.forEach((s, i) => { if (s.at > T) return; const el = Math.min(s.dur, T - s.at) / 1000, R = m.rounds[i];
      for (const e of R.events) if (e.type === 'kill' && e.t <= el) out.push({ r: i + 1, t: e.t, text: e.self ? `${nm(e.victim)} 被自己的炮弹打中` : `${nm(e.killer)} 打掉了 ${nm(e.victim)}${e.bounces ? `（弹了 ${e.bounces} 下）` : ''}` });
      if (s.at + s.dur <= T) out.push({ r: i + 1, t: R.time, text: R.winner === null ? '这轮平局' : `${nm(R.winner)} 赢了这轮`, win: true }); });
    return out.slice(-60); }

  // 观战：code 是观战码；q.round 是网页手上这轮（从 1 数），q.from 帧、q.ei 事件、q.fi 看点 都是已经拿到多少；第一次来不带
  function state(code, q = {}) {
    if (!CODE.test(String(code || ''))) throw E('观战码不对', 404);
    sweep(); const r = lives.get(String(code)); if (!r) throw E('这场直播没有了，或者已经过期', 404);
    const T = now(), w = where(r, T), m = store.getMatch(r.matchId); if (!m) throw E('这场比赛的记录不见了', 404);
    const { score, draws, done } = scoreOf(r, m, T);
    const out = { matchId: r.matchId, title: title(r), names: r.names, versions: r.versions, rounds: r.rounds, startAt: r.startAt, endAt: r.endAt, now: T, phase: w.phase,
      round: w.idx + 1, sched: r.sched, score, draws, done, log: logOf(r, m, T) };
    if (w.idx < 0) return out;
    // 帧：这一轮（或刚放完的这一轮）从网页说的位置给到现在；新来的从现在往前 1.5 秒给起
    const n = w.idx + 1, R = round(r, n); if (!R) return out;
    const s = r.sched[n - 1], el = Math.min(s.dur, T - s.at) / 1000, cur = Math.min(R.frames.length - 1, Math.floor(el * FPS));
    const fresh = +q.round !== n;
    const from = fresh ? Math.max(0, cur - Math.round(1.5 * FPS)) : Math.max(0, Math.min(cur + 1, +q.from || 0));
    const evAll = R.ev.filter(e => e.t <= el), items = (R.feed?.items || []).filter(e => e.t <= el);
    const ei = fresh ? 0 : Math.max(0, +q.ei || 0), fi = fresh ? 0 : Math.max(0, +q.fi || 0);
    let snap = null; for (const sn of (R.feed?.snaps || [])) if (sn[0] <= el) snap = sn; else break;
    Object.assign(out, { at: s.at, dur: s.dur, el, from, cur, frames: R.frames.slice(from, cur + 1), ei: evAll.length, events: evAll.slice(ei), fi: items.length, feed: items.slice(fi), snap, ...(fresh ? { maze: R.maze, cfg: R.cfg, joinT: from / FPS } : {}) });
    return out;
  }
  // 主站/玩家自己用的列表（带观战码；坦克场的读接口只听本机，外面要经主站的门）
  const list = () => active().concat([...lives.values()].filter(r => r.endAt <= now())).map(r => ({ code: r.code, matchId: r.matchId, title: title(r), rounds: r.rounds, startAt: r.startAt, endAt: r.endAt, phase: where(r, now()).phase, watch: watchUrl(r.code), share: arena.share ? arena.share(r.matchId) : watchUrl(r.code) }));
  // 分享链接（?r=）打开时：这一局还在放就交出观战码接着看直播，放完了给 null 看回放
  const codeOf = matchId => { const r = active().find(x => x.matchId === matchId); return r ? r.code : null; };
  const has = code => CODE.test(String(code || '')) && lives.has(String(code));
  return { start, state, list, has, watchUrl, codeOf };
}
module.exports = { createLive, FPS };
