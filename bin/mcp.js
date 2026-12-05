#!/usr/bin/env node
'use strict';
// 本地 stdio 版 MCP：claude mcp add tankyard -- node /路径/tankyard/bin/mcp.js
// 交车、开比赛、看战报直接读写数据目录，不用开服务器。
// 本人上场和程序对打（tank_live_*、tank_lives）的房间活在网页服务器的内存里：这几样转给本机跑着的服务器（npm start），
// 地址 TANK_URL，默认 http://127.0.0.1:3220；服务器设了 TANK_TOKEN 的话这边也设同一个。
const path = require('path'), readline = require('readline');
const { createStore } = require('../src/store'), { createArena } = require('../src/arena'), { createMcp } = require('../src/mcp');
const dir = path.resolve(process.env.TANK_DATA_DIR || path.join(__dirname, '..', 'data'));
const base = (process.env.TANK_URL || `http://127.0.0.1:${process.env.TANK_PORT || 3220}`).replace(/\/+$/, ''), token = process.env.TANK_TOKEN || '';
const mcp = createMcp(createArena(createStore(dir), { baseUrl: base }));
const LIVE = /^tank_live_|^tank_lives$/;

async function forward(msg) {
  try {
    const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(msg), signal: AbortSignal.timeout(15000) });
    if (r.status === 401) throw Error('服务器设了口令，这边也要设同一个 TANK_TOKEN');
    if (!r.ok) throw Error('服务器回了 ' + r.status);
    return await r.json();
  } catch (e) {
    const why = e.cause && e.cause.code === 'ECONNREFUSED' ? `连不上 ${base}：本人上场要先在坦克场目录里 npm start 把服务器跑起来，再在网页里开局` : e.message;
    return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: why }], isError: true } };
  }
}
async function handle(msg) {
  if (msg && msg.method === 'tools/call' && LIVE.test((msg.params && msg.params.name) || '')) return forward(msg);
  return mcp.handle(msg);
}
readline.createInterface({ input: process.stdin }).on('line', async line => { if (!line.trim()) return; let msg; try { msg = JSON.parse(line); } catch { return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); }
  const out = Array.isArray(msg) ? (await Promise.all(msg.map(handle))).filter(Boolean) : await handle(msg); if (out && (!Array.isArray(out) || out.length)) process.stdout.write(JSON.stringify(out) + '\n'); });
