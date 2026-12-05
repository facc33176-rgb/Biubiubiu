'use strict';
// 存档：机器人的每一版代码、每一场比赛，都是数据目录里的普通文件。
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const NAME = /^(?!\.)[\w\u4e00-\u9fa5.-]{1,24}$/;
// 车名有主人（12/5，口令按家发）：第一次交这个名字的那一家就是主人，别家交同名直接拒。
// HOME＝坦克场自己家（本机、没带家名的口令）；LEGACY＝改成按家发口令之前那把共用口令（还没划给哪家的老车，它和 HOME 都能改）。
const HOME = '主站', LEGACY = '旧口令';
const E403 = msg => Object.assign(Error(msg), { status: 403 });
function createStore(dir, { now = Date.now } = {}) {
  const B = path.join(dir, 'bots'), M = path.join(dir, 'matches'); fs.mkdirSync(B, { recursive: true }); fs.mkdirSync(M, { recursive: true });
  const metaFile = n => path.join(B, n, 'meta.json'); const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const write = (f, v) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, typeof v === 'string' ? v : JSON.stringify(v)); fs.renameSync(tmp, f); };
  const check = n => { if (!NAME.test(String(n || ''))) throw Object.assign(Error('名字只能用中文、字母、数字、下划线、短横线和点，最长 24 个字'), { status: 400 }); return String(n); };
  function meta(name) { return readJson(metaFile(check(name)), null); }
  // 一次性：自带的车划给自己家
  for (const n of fs.readdirSync(B)) { const m = readJson(metaFile(n), null); if (m && !m.owner && m.author === '自带') { m.owner = HOME; write(metaFile(n), m); } }
  const canEdit = (m, owner) => (m.owner ? m.owner === owner : owner === HOME || owner === LEGACY);
  function listBots() { return fs.readdirSync(B).map(n => readJson(metaFile(n), null)).filter(Boolean).map(m => ({ name: m.name, author: m.author, owner: m.owner || null, version: m.versions.length, note: m.versions.at(-1).note, updated: m.versions.at(-1).at, elo: Math.round(m.elo), wins: m.w, losses: m.l, draws: m.d })).sort((a, b) => b.elo - a.elo); }
  function getCode(name, version) { const m = meta(name); if (!m) return null; const v = version ? +version : m.versions.length; if (!(v >= 1 && v <= m.versions.length)) return null; return { name: m.name, author: m.author, version: v, note: m.versions[v - 1].note, voice: m.voice || null, code: fs.readFileSync(path.join(B, m.name, `v${v}.js`), 'utf8') }; }
  function saveBot({ name, code, author = '', note = '', voice, owner = HOME }) { check(name); owner = String(owner || HOME);
    const old = meta(name); if (old && !canEdit(old, owner)) throw E403(old.owner ? `「${name}」是别家的车，换个名字吧` : `「${name}」是改口令之前的老车，还没划给哪一家；请坦克场主人在设置里把它划给你家`);
    const d = path.join(B, name); fs.mkdirSync(d, { recursive: true }); const m = old || { name, author: String(author).slice(0, 40), owner, versions: [], elo: 1000, w: 0, l: 0, d: 0 };
    const sha = crypto.createHash('sha256').update(code).digest('hex').slice(0, 12); if (voice) { m.voice = voice; write(metaFile(name), m); } if (m.versions.length && m.versions.at(-1).sha === sha) return { name, version: m.versions.length, same: true };
    m.versions.push({ v: m.versions.length + 1, note: String(note).slice(0, 200), at: new Date().toISOString(), sha }); write(path.join(d, `v${m.versions.length}.js`), code); write(metaFile(name), m); return { name, version: m.versions.length }; }
  // 每一轮按两两对战算 Elo
  function applyResult(names, winnerIdx) { const ms = names.map(n => meta(n)); if (ms.some(x => !x)) return; const old = ms.map(m => m.elo);
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) { const s = winnerIdx === null ? .5 : winnerIdx === i ? 1 : winnerIdx === j ? 0 : .5; if (winnerIdx !== null && winnerIdx !== i && winnerIdx !== j) continue; const e = 1 / (1 + 10 ** ((old[j] - old[i]) / 400)), k = 20; ms[i].elo += k * (s - e); ms[j].elo += k * ((1 - s) - (1 - e)); }
    ms.forEach((m, i) => { if (winnerIdx === null) m.d++; else if (winnerIdx === i) m.w++; else m.l++; write(metaFile(m.name), m); }); }
  function saveMatch(match, rounds) { const id = new Date().toISOString().replace(/[-:T]/g, '').slice(2, 14) + '-' + crypto.randomBytes(2).toString('hex'); match.id = id;
    rounds.forEach((r, i) => { write(path.join(M, `${id}.r${i + 1}.json`), { maze: r.maze, cfg: r.cfg, frames: r.frames, events: r.events, names: match.bots.map(b => b.name), winner: r.winner, time: r.time, ...(r.feed ? { feed: r.feed } : {}) }); });
    write(path.join(M, `${id}.json`), match); return id; }
  const getMatch = id => /^[\w-]+$/.test(id) ? readJson(path.join(M, `${id}.json`), null) : null;
  const getRound = (id, n) => /^[\w-]+$/.test(id) && /^\d+$/.test(String(n)) ? readJson(path.join(M, `${id}.r${n}.json`), null) : null;
  function listMatches(limit = 30) { return fs.readdirSync(M).filter(f => /^[\w-]+\.json$/.test(f) && !/\.r\d+\.json$/.test(f)).sort().reverse().slice(0, limit).map(f => { const m = readJson(path.join(M, f), null); return m && !(m.live && !(m.liveUntil < now())) && { id: m.id, at: m.at, bots: m.bots, score: m.score, draws: m.draws, rounds: m.rounds.length }; }).filter(Boolean); }
  // 直播：算好的比赛先藏着，放完（liveUntil 过了）才进擂台列表
  function setLive(id, until) { const f = path.join(M, `${id}.json`), m = readJson(f, null); if (!m) return; m.liveUntil = until; write(f, m); }
  // 只有自己家能改归属（主站设置里「划给这家」）；owner 为空＝退回成没主的老车
  function setOwner(name, owner) { const m = meta(name); if (!m) throw Object.assign(Error('没有这个机器人'), { status: 404 }); if (owner) m.owner = String(owner).slice(0, 24); else delete m.owner; write(metaFile(name), m); return { name, owner: m.owner || null }; }
  return { setOwner, canEdit, setLive, listBots, getCode, saveBot, applyResult, saveMatch, getMatch, getRound, listMatches, meta };
}
module.exports = { createStore, NAME, HOME, LEGACY };
