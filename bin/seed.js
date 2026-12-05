#!/usr/bin/env node
'use strict';
// 把自带的三个机器人放进场：npm run seed
const fs = require('fs'), path = require('path'); const { createStore } = require('../src/store'), { createArena } = require('../src/arena');
const arena = createArena(createStore(path.resolve(process.env.TANK_DATA_DIR || path.join(__dirname, '..', 'data'))));
const V = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'bots', 'voices.json'), 'utf8'));
for (const [file, name, author, note] of [['lan', '岚', 'Claude', '先保命，再算反弹'], ['rusher', '莽夫', '自带', '看见就冲'], ['target', '靶子', '自带', '乱逛，练手用']]) console.log(arena.submit({ name, author, note, voice: V[name], code: fs.readFileSync(path.join(__dirname, '..', 'bots', file + '.js'), 'utf8') }).message);
