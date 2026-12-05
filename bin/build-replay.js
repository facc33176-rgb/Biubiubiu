#!/usr/bin/env node
'use strict';
// 把一场比赛打成一个能单独打开的回放页：node bin/build-replay.js <比赛编号> [输出文件]
const fs = require('fs'), path = require('path'), R = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const { createStore } = require('../src/store'); const store = createStore(path.resolve(process.env.TANK_DATA_DIR || path.join(__dirname, '..', 'data')));
const id = process.argv[2], match = store.getMatch(id); if (!match) { console.error('没有这场比赛'); process.exit(1); }
const rounds = {}; match.rounds.forEach((_, i) => { rounds[i + 1] = store.getRound(id, i + 1); });
const title = match.bots.map(b => b.name).join(' 对 ');
const html = `<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${title} · Tankyard 回放</title><style>${R('public', 'app.css').replace(/env\(safe-area-inset-(top|bottom)\)/g, '0px')}</style></head>
<body><header><b>${title}</b><nav id="nav"></nav></header><main id="main"></main>
<script>${R('src', 'core.js')}</script>
<script>window.TANK_EMBED = { bots: [], replay: ${JSON.stringify({ match, rounds })} };</script>
<script>${R('public', 'app.js')}</script></body></html>`;
const out = process.argv[3] || path.join(__dirname, '..', 'dist', 'replay-' + id + '.html'); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, html); console.log(out, (html.length / 1024).toFixed(0) + 'KB');
