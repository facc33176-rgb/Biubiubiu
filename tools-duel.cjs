// 本地打擂：node tools-duel.cjs lan rusher 100
const fs = require('fs'), path = require('path'); const { runRound } = require('./src/runner');
const [a, b, n = 60, c] = process.argv.slice(2); const names = [a, b].concat(c && isNaN(c) ? [c] : []);
const bots = names.map(x => ({ name: x, code: fs.readFileSync(path.join(__dirname, 'bots', x + '.js'), 'utf8') }));
const w = new Array(bots.length).fill(0); let draw = 0, tt = 0, self = new Array(bots.length).fill(0), ms = new Array(bots.length).fill(0), errs = 0; const t0 = Date.now();
for (let i = 0; i < +n; i++) { const order = bots.map((_, k) => (k + i) % bots.length), r = runRound({ seed: 1000 + i, bots: order.map(k => bots[k]), record: false }); if (r.winner === null) draw++; else w[order[r.winner]]++; tt += r.time; r.stats.forEach((s, k) => { if (s.selfKill) self[order[k]]++; ms[order[k]] += s.msPerTick; errs += s.errors.length; }); }
console.log(names.map((x, i) => `${x} ${w[i]}胜(自杀${self[i]},${(ms[i] / n).toFixed(2)}ms/帧)`).join('  '), ` 平${draw}  平均${(tt / n).toFixed(1)}秒  报错${errs}  用时${((Date.now() - t0) / 1000).toFixed(1)}s`);
