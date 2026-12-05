'use strict';
// 在 vm 沙箱里跑机器人的代码。沙箱里只有 Math、JSON 和工具库，没有 require、没有网络、没有文件。
// 注意：Node 的 vm 本身不是安全边界。下面做了几道加固，线上再用独立进程 + Node 权限模式 + 内存上限兜底（tools/tankyard-start.sh）。
const vm = require('vm'), fs = require('fs'), path = require('path');
const TankCore = require('./core'); const { createWatchFeed } = require('./feed'); const CORE_SRC = fs.readFileSync(path.join(__dirname, 'core.js'), 'utf8').replace(/\nif \(typeof module[^\n]*\n?$/, '\n');
const TICK_MS = 30, LOAD_MS = 300, MAX_STRIKES = 5, MAX_CODE = 60000;

// 12/5 加固（坦克场开源、口令给外家）：以前沙箱是用普通 {} 建的，机器人代码能顺着 this.constructor.constructor 拿到宿主的 Function，
// 一句话就逃出来拿到 process（实测过）。现在：① 沙箱是没有原型的空对象，摸不到宿主的构造函数；② 启动参数再加
// --disallow-code-generation-from-strings，宿主那边也不许把字符串编成代码；③ 宿主读写沙箱只走事先钉死的数据格子，
// 不碰机器人能装 getter/setter 的地方（不然一个死循环 getter 能绕过 30 毫秒超时卡死整个进程）；报错文字也在沙箱里、超时之内取。
const SLOT = { value: '', writable: true, enumerable: false, configurable: false };
function newContext() {
  const sb = Object.create(null);
  for (const k of ['__in', '__err']) Object.defineProperty(sb, k, { ...SLOT });
  return vm.createContext(sb, { codeGeneration: { strings: false, wasm: false } });
}
const ERR_MSG = new vm.Script(`(() => { let m = '出错了'; try { const e = __err; m = String(e && typeof e === 'object' && 'message' in e ? e.message : e); } catch (_) {} __err = ''; return m.slice(0, 200); })()`);
// 超时报错不是机器人能造的，只看自有的数据属性（不碰 getter）
const isTimeout = e => { try { const d = e && (typeof e === 'object') && Object.getOwnPropertyDescriptor(e, 'code'); return !!d && 'value' in d && d.value === 'ERR_SCRIPT_EXECUTION_TIMEOUT'; } catch (_) { return false; } };
function errText(ctx, e) {
  if (isTimeout(e)) return `超过 ${LOAD_MS} 毫秒`;
  if (e instanceof Error) return String(e.message).slice(0, 200);   // 宿主自己的错
  try { ctx.__err = e; const m = ERR_MSG.runInContext(ctx, { timeout: LOAD_MS }); return typeof m === 'string' ? m : '出错了'; } catch (_) { return '出错了'; }
}

function loadBot(code, S, id, seed) {
  if (typeof code !== 'string' || !code.trim()) throw Error('代码是空的');
  if (code.length > MAX_CODE) throw Error(`代码太长（上限 ${MAX_CODE} 字符）`);
  const ctx = newContext();
  const stat = JSON.stringify({ seed: S.seed, cols: S.cols, rows: S.rows, cell: S.cell, w: S.w, h: S.h, walls: S.walls, V: S.V, H: S.H });
  vm.runInContext(CORE_SRC, ctx, { timeout: LOAD_MS });
  vm.runInContext(`const __C = TankCore(); const __S = __C.finish(JSON.parse(${JSON.stringify(stat)})); const lib = __C.makeLib(__S);
    const world = { w: __S.w, h: __S.h, cell: __S.cell, cols: __S.cols, rows: __S.rows, walls: __S.walls }; const mem = {}; Math.random = __C.rng(${(seed || 1) * 31 + id * 977 + 5});`, ctx, { timeout: LOAD_MS });
  try { vm.runInContext(code, ctx, { timeout: LOAD_MS, filename: 'bot.js' }); } catch (e) { throw Error(errText(ctx, e)); }
  let kind; try { kind = vm.runInContext('typeof tick', ctx, { timeout: LOAD_MS }); } catch (e) { throw Error(errText(ctx, e)); }
  if (kind !== 'function') throw Error('没找到 tick 函数：代码里要有 function tick(me, world, lib, mem) { ... }');
  // 返回值是字符串：正常是 JSON，出错是 \u0001 开头的错误文字。全在超时之内算完
  const call = new vm.Script(`(() => { try { const d = JSON.parse(__in); world.t = d.t; world.mode = d.mode; world.tanks = d.tanks; world.bullets = d.bullets; world.items = d.items; const r = tick(d.me, world, lib, mem); const o = JSON.stringify(r === undefined ? null : r); return typeof o === 'string' ? o : 'null'; }
    catch (e) { let m = '出错了'; try { m = String(e && typeof e === 'object' && 'message' in e ? e.message : e); } catch (_) {} return '\u0001' + m.slice(0, 200); } })()`);
  const bot = { strikes: 0, errors: [], dead: false, ms: 0, calls: 0,
    tick(view) { if (bot.dead) return null; const t0 = performance.now();
      try { ctx.__in = JSON.stringify(view); const out = call.runInContext(ctx, { timeout: TICK_MS }); if (typeof out !== 'string') throw Error('tick 的结果不对');
        if (out.charCodeAt(0) === 1) throw Error(out.slice(1));
        const r = JSON.parse(out); bot.ms += performance.now() - t0; bot.calls++; return r && typeof r === 'object' ? r : null; }
      catch (e) { bot.strikes++; const msg = isTimeout(e) ? `tick 超过 ${TICK_MS} 毫秒` : e instanceof Error ? String(e.message).slice(0, 200) : '出错了'; if (bot.errors.length < 5) bot.errors.push({ t: view.t, error: msg }); if (bot.strikes >= MAX_STRIKES) bot.dead = true; return null; } } };
  return bot;
}

// 打一轮。bots: [{name, code}]。返回结果、事件、统计，record 时带回放帧（每 2 帧记一次，坐标取整）
function runRound({ seed, bots, record = true, cols, rows, mode, maxTime, feed = false }) {
  const G = TankCore().createGame({ seed, cols, rows, mode, maxTime, players: bots.map(b => ({ name: b.name, voice: b.voice })) });
  const runners = bots.map((b, i) => { try { return loadBot(b.code, G.S, i, seed); } catch (e) { return { dead: true, errors: [{ t: 0, error: '加载失败：' + String(e.message).slice(0, 200) }], strikes: 99, tick: () => null, ms: 0, calls: 0 }; } });
  const frames = [], C = TankCore().CFG, core = TankCore(), W = feed ? createWatchFeed(G, C) : null;
  while (!G.over) {
    const inputs = {}; for (const k of G.tanks) if (k.alive) inputs[k.id] = runners[k.id].tick(core.view(G, k.id)) || {};
    core.step(G, inputs); if (W) W.tick(inputs);
    if (record && G.tick % 2 === 0) frames.push([G.tanks.map(k => [Math.round(k.x), Math.round(k.y), Math.round(k.a * 100), k.alive ? (k.spawnT > 0 || k.shield > 0 ? 2 : 1) : 0]).flat(), G.bullets.map(b => [Math.round(b.x), Math.round(b.y)]).flat(), G.items.map(it => [Math.round(it.x), Math.round(it.y), ['triple', 'shield', 'fast'].indexOf(it.type)]).flat(), G.bullets.map(b => b.owner)]);   // 最后一项是每发弹的主人，回放按主人上色
  }
  const stats = G.tanks.map((k, i) => ({ name: k.name, alive: k.alive, shots: k.shots, kills: k.kills, deaths: k.deaths, selfKill: G.events.some(e => e.type === 'kill' && e.victim === i && e.self), diedAt: (G.events.find(e => e.type === 'kill' && e.victim === i) || {}).t ?? null, errors: runners[i].errors, disabled: runners[i].strikes >= MAX_STRIKES, msPerTick: runners[i].calls ? +(runners[i].ms / runners[i].calls).toFixed(3) : 0 }));
  return { seed, winner: G.winner, time: +G.t.toFixed(2), events: G.events, stats, maze: { cols: G.S.cols, rows: G.S.rows, cell: G.S.cell, w: G.S.w, h: G.S.h, walls: G.S.walls }, frames: record ? frames : undefined, feed: W ? W.done() : undefined, cfg: { tankR: C.tankR, bulletR: C.bulletR } };
}
// 交上来之前先验一下：能加载、能跑几百帧不出错
function validate(code) {
  const S = TankCore().makeMaze(4242); const G = TankCore().createGame({ seed: 4242, maze: S, players: [{ name: 'a' }, { name: 'b' }] });
  const bot = loadBot(code, S, 0, 4242); for (let i = 0; i < 240 && !bot.dead; i++) { const r = bot.tick(TankCore().view(G, 0)); TankCore().step(G, { 0: r || {}, 1: { turn: 1, move: 1, fire: i % 40 === 0 } }); if (G.over) break; }
  return { ok: !bot.errors.length, errors: bot.errors, msPerTick: bot.calls ? +(bot.ms / bot.calls).toFixed(3) : 0 };
}
module.exports = { loadBot, runRound, validate, TICK_MS, MAX_CODE };
