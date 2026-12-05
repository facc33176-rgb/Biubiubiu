'use strict';
// 能分享的对局链接：签名只认这一局，换口令/改对局号/改签名都不认；tank_match、tank_live_match、tank_report 回的就是它
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { shareUrl, verifyShare, shareToken } = require('../src/share');
const { createStore } = require('../src/store'), { createArena } = require('../src/arena'), { createLive } = require('../src/live'), { createMcp } = require('../src/mcp');
const bot = f => fs.readFileSync(path.join(__dirname, '..', 'bots', f + '.js'), 'utf8');

test('签名只认这一局和这把口令', () => {
  const u = shareUrl('https://x/tank', 'k1', '261204092922-df00');
  const v = u.split('?r=')[1];
  assert.match(u, /^https:\/\/x\/tank\/\?r=261204092922-df00\.[A-Za-z0-9_-]{22}$/);
  assert.equal(verifyShare('k1', v), '261204092922-df00');
  assert.equal(verifyShare('k2', v), null, '换了口令');
  assert.equal(verifyShare('k1', v.replace('df00', 'df01')), null, '改对局号');
  assert.equal(verifyShare('k1', '261204092922-df00'), null, '没签名');
  assert.equal(verifyShare('k1', v.slice(0, -1) + (v.endsWith('A') ? 'B' : 'A')), null, '改签名');
  assert.equal(verifyShare('', v), null); assert.equal(shareToken('', 'x'), null);
  assert.equal(shareUrl('https://x/tank', '', 'abc'), 'https://x/tank/#/match/abc', '没口令时照旧');
});

test('MCP 回给 AI 的就是能分享的链接', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-share-'));
  let T = 1e12; const now = () => T;
  const arena = createArena(createStore(dir, { now }), { baseUrl: 'https://x/tank', token: 'k1' });
  for (const [f, n] of [['lan', '岚'], ['rusher', '莽夫']]) arena.store.saveBot({ name: n, code: bot(f) });
  const live = createLive(arena, { dataDir: dir, now, lead: 3000, gap: 2000, base: 'https://x/tank' });
  const mcp = createMcp(arena, null, live); let id = 0;
  const tool = (name, a) => mcp.handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: a } }).result.content[0].text;
  const t = tool('tank_match', { bots: ['岚', '莽夫'], rounds: 1, seed: 1 });
  const mid = t.match(/比赛编号：(\S+)/)[1], link = t.match(/https:\/\/x\/tank\/\?r=(\S+)/)[1];
  assert.equal(verifyShare('k1', link), mid);
  assert.match(tool('tank_report', { match_id: mid }), new RegExp('\\?r=' + link.replace('.', '\\.')));
  const lt = tool('tank_live_match', { bots: ['岚', '莽夫'], rounds: 1, seed: 2 });
  const l = live.list()[0], ll = lt.match(/(?:直播中|程序对打|回放)：https:\/\/x\/tank\/\?r=(\S+)/)[1];
  assert.equal(verifyShare('k1', ll), l.matchId);
  assert.equal(live.codeOf(l.matchId), l.code, '还在放：交出观战码');
  T = l.endAt + 1;
  assert.equal(live.codeOf(l.matchId), null, '放完：看回放');
  fs.rmSync(dir, { recursive: true, force: true });
});
