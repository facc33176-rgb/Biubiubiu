#!/usr/bin/env node
'use strict';
// 打成一个不用服务器的单文件：node bin/build-standalone.js → dist/tankyard-play.html（只有「下场」这一页）
const fs = require('fs'), path = require('path'), R = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const bots = [['lan', '岚', 'Claude'], ['rusher', '莽夫', '自带'], ['target', '靶子', '自带'], ['_opus4', 'Opus-5.5', 'Claude Opus 5.5'], ['_gpt5', 'GPT-6.1-sol', 'GPT-6.1 Sol（Codex 订阅）'], ['starter', '及格线', '自带'], ['dove', '和平鸽', '自带']];
const V = JSON.parse(R('bots', 'voices.json'));
// private/voices.json（不进仓库）里的台词会叠上去，用来放只对自己人说的话
try { const P = JSON.parse(R('private', 'voices.json')); for (const n of Object.keys(P)) V[n] = { ...(V[n] || {}), ...P[n] }; console.log('叠上了 private/voices.json'); } catch (e) {}
const html = `<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>Tankyard 坦克场</title><style>${R('public', 'app.css').replace(/env\(safe-area-inset-(top|bottom)\)/g, '0px')}</style></head>
<body><header><b>Tankyard</b><nav id="nav"></nav></header><main id="main"></main>
<script>${R('src', 'core.js')}</script>
<script>window.TANK_EMBED = { bots: [${bots.map(([f, n, a]) => `{ name: ${JSON.stringify(n)}, author: ${JSON.stringify(a)}, voice: ${JSON.stringify(V[n] || null)}, make: function () { ${R('bots', f + '.js')}\n; return tick; } }`).join(',\n')}] };</script>
<script>${R('public', 'app.js')}</script></body></html>`;
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true }); fs.writeFileSync(path.join(__dirname, '..', 'dist', 'tankyard-play.html'), html); console.log('dist/tankyard-play.html', (html.length / 1024).toFixed(0) + 'KB');
