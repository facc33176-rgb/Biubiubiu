'use strict';
// 能分享的对局链接（12/4）：/tank/?r=对局号.签名。签名＝用签名密钥（12/5 起是单独的 TANK_SHARE_SECRET，没配才退回口令）对「这一局」做的 HMAC，只能看这一局（直播时看直播、放完看回放），
// 不能下指令、不能进别的页面。前面的网关用同一把验；签名密钥一换，旧链接全部作废（作废家口令不影响）。
const crypto = require('crypto');
const ID = /^[\w-]{1,40}$/, SIG = /^[A-Za-z0-9_-]{22}$/;
const sign = (token, id) => crypto.createHmac('sha256', String(token)).update('tank-replay:' + id).digest('base64url').slice(0, 22);
function shareToken(token, id) { return token && ID.test(String(id || '')) ? `${id}.${sign(token, id)}` : null; }
function shareUrl(base, token, id) { const s = shareToken(token, id); return s ? `${base}/?r=${s}` : `${base}/#/match/${id}`; }
// 对了返回对局号，不对返回 null
function verifyShare(token, value) {
  const m = String(value || '').match(/^([\w-]{1,40})\.([A-Za-z0-9_-]{22})$/);
  if (!token || !m || !SIG.test(m[2])) return null;
  const want = Buffer.from(sign(token, m[1])), got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? m[1] : null;
}
module.exports = { shareToken, shareUrl, verifyShare };
