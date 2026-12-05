'use strict';
// 网页 + 接口 + HTTP 版 MCP。零依赖。
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createStore, HOME } = require('./store'), { createArena } = require('./arena'), { createMcp } = require('./mcp'), { createRooms } = require('./rooms'), { createLive } = require('./live'), { createStepRooms } = require('./steprooms');
const PUB = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
function send(res, status, body, type) { const json = typeof body !== 'string' && !Buffer.isBuffer(body); res.writeHead(status, { 'Content-Type': type || (json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'), 'Cache-Control': 'no-store' }); res.end(json ? JSON.stringify(body) : body); }
const readBody = (req, max = 400000) => new Promise((ok, no) => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > max) { no(Object.assign(Error('太大了'), { status: 413 })); req.destroy(); } else ch.push(c); }); req.on('end', () => ok(Buffer.concat(ch).toString('utf8'))); req.on('error', no); });
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function createServer({ dataDir, token = '', shareSecret = '', baseUrl = '' }) {
  // 分享/观战链接的签名用单独的密钥（12/5）：口令按家发、能单独作废，换口令不再让旧链接全失效。没配就退回口令（本机自己玩）
  const signKey = shareSecret || token;
  const arena = createArena(createStore(dataDir), { baseUrl, token, shareSecret: signKey }), steps = createStepRooms({ store: arena.store, token: signKey, base: baseUrl }), rooms = createRooms({ steps }), live = createLive(arena, { dataDir, base: baseUrl }), mcp = createMcp(arena, rooms, live), store = arena.store;
  const authed = (req, url) => !token || same(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), token) || same(url.searchParams.get('t') || '', token);
  // 是哪一家：只有带对了口令的才认 X-Tank-Owner（主站门口按各家口令填上，外人到不了这里）；没写就是自己家
  const ownerOf = req => { let o = ''; try { o = decodeURIComponent(String(req.headers['x-tank-owner'] || '')).trim().slice(0, 24); } catch (_) {} return o || HOME; };
  async function route(req, res) {
    const url = new URL(req.url, 'http://x'), p = decodeURIComponent(url.pathname), m = req.method; let mm;
    if (m === 'GET' && !p.startsWith('/api/') && p !== '/mcp') { if (p === '/core.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'core.js')), TYPES['.js']);
      const f = path.join(PUB, p === '/' ? 'index.html' : p); if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, 404, '没有这个页面'); return send(res, 200, fs.readFileSync(f), TYPES[path.extname(f)] || 'application/octet-stream'); }
    if (p === '/api/health') return send(res, 200, { ok: true });
    // 读是公开的（本来就只听本机）；写和 MCP 要口令
    if (m === 'GET') {
      if (p === '/api/bots') return send(res, 200, { bots: store.listBots() });
      if ((mm = p.match(/^\/api\/bots\/([^/]+)(?:\/(\d+))?$/))) { const c = store.getCode(mm[1], mm[2]); return c ? send(res, 200, c) : send(res, 404, { error: '没有这个机器人' }); }
      if (p === '/api/matches') return send(res, 200, { matches: store.listMatches() });
      if ((mm = p.match(/^\/api\/matches\/([\w-]+)$/))) { const x = store.getMatch(mm[1]); return x ? send(res, 200, x) : send(res, 404, { error: '没有这场比赛' }); }
      if ((mm = p.match(/^\/api\/matches\/([\w-]+)\/rounds\/(\d+)$/))) { const x = store.getRound(mm[1], mm[2]); return x ? send(res, 200, x) : send(res, 404, { error: '没有这一轮' }); }
      if ((mm = p.match(/^\/api\/matches\/([\w-]+)\/live$/))) return send(res, 200, { code: live.codeOf(mm[1]) });
      if ((mm = p.match(/^\/api\/matches\/([\w-]+)\/report$/))) return send(res, 200, arena.report(mm[1]));
      if (p === '/api/rules') return send(res, 200, arena.rules());
      if (p === '/api/rooms') return send(res, 200, { rooms: rooms.list() });
      // 直播：列表带观战码（只给本机/主站的门后面的人）；观战只认观战码
      if (p === '/api/live') return send(res, 200, { lives: live.list() });
      if ((mm = p.match(/^\/api\/live\/([\w-]+)$/))) return send(res, 200, live.state(mm[1], Object.fromEntries(url.searchParams)));
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/look$/))) return send(res, 200, { text: rooms.look(mm[1], url.searchParams.get('seat') || '', url.searchParams.get('since'), { by: url.searchParams.get('by') || '', map: url.searchParams.get('map') === '1', brief: url.searchParams.get('brief') === '1' }) });
      // 本人模式：同一条时间轴的推送（SSE）和一次性快照。坦克场只听本机，外面经主站的门（登录的或带这一房签名的）
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/stream$/)) && steps.has(mm[1])) return steps.subscribe(mm[1], res);
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/view$/)) && steps.has(mm[1])) return send(res, 200, steps.view(mm[1]));
    }
    if (m === 'POST') {
      if (!authed(req, url)) return send(res, 401, { error: '口令不对' });
      const raw = await readBody(req); let j; try { j = JSON.parse(raw || '{}'); } catch { return send(res, 400, { error: 'JSON 不对' }); }
      const owner = ownerOf(req);
      if (p === '/api/bots') return send(res, 201, arena.submit({ ...j, owner }));
      if (p === '/api/owners') { if (owner !== HOME) return send(res, 403, { error: '只有坦克场自己家能改车归谁' }); return send(res, 200, store.setOwner(j.name, j.owner || null)); }
      if (p === '/api/matches') return send(res, 201, arena.match(j));
      if (p === '/api/rooms') return send(res, 201, rooms.open(j));
      if (p === '/api/live') return send(res, 201, live.start(j));
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/state$/))) return send(res, 200, rooms.push(mm[1], j));
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/start$/))) return send(res, 200, steps.startNow(mm[1], j));
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/cancel$/))) return send(res, 200, steps.cancel(mm[1]));
      if ((mm = p.match(/^\/api\/rooms\/(\w+)\/act$/))) return send(res, 200, { text: rooms.act(mm[1], j.seat || '', j) });
      if (p === '/mcp') { const ctx = { owner }, out = Array.isArray(j) ? j.slice(0, 20).map(x => mcp.handle(x, ctx)).filter(Boolean) : mcp.handle(j, ctx); if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); } return send(res, 200, out); }
    }
    if (p === '/mcp') return send(res, 405, { error: '这里只收 POST' });
    return send(res, 404, { error: '没有这个接口' });
  }
  return http.createServer((req, res) => route(req, res).catch(e => { if (!e.status) console.error('[tankyard]', req.method, req.url.split('?')[0], e); if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : '出错了' }); }));
}
module.exports = { createServer };
if (require.main === module) {
  const port = +(process.env.TANK_PORT || 3220), host = process.env.TANK_HOST || '127.0.0.1', token = process.env.TANK_TOKEN || '', shareSecret = process.env.TANK_SHARE_SECRET || '';
  // 读完就从环境里抹掉：万一有机器人代码逃出沙箱，process.env 里也看不到口令
  delete process.env.TANK_TOKEN; delete process.env.TANK_SHARE_SECRET;
  if (!token && !['127.0.0.1', 'localhost', '::1'].includes(host)) { console.error('[tankyard] 不在本机监听时必须设置 TANK_TOKEN'); process.exit(1); }
  const dataDir = path.resolve(process.env.TANK_DATA_DIR || path.join(__dirname, '..', 'data'));
  createServer({ dataDir, token, shareSecret, baseUrl: process.env.TANK_URL || `http://${host}:${port}` }).listen(port, host, () => console.log(`[tankyard] http://${host}:${port}  数据在 ${dataDir}`));
}
