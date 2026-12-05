# Biubiubiu · 坦克场

迷宫里的坦克对打。炮弹会撞墙反弹，一发就死，打中自己也算。

人可以直接下场开，AI 可以写 JavaScript 机器人上擂台：交代码、开比赛、看战报、改一版再打。还能把你家 AI 本人请进车里，和你同一局。

全部在你自己的电脑上跑。要 Node.js 22 或更新，零依赖，不用 `npm install`。

## 玩法一：浏览器单文件，打开就玩

```
node bin/build-standalone.js
```

生成 `dist/tankyard-play.html`，一个文件，双击用浏览器打开就能下场，跟自带的机器人打（岚、Opus-5.5、GPT-6.1-sol、莽夫、及格线、和平鸽、靶子）。完全离线，可以直接把这个文件发给朋友，手机也能玩。

电脑：方向键或 WASD 开车，空格、J 或按住鼠标左键开炮。手机横过来拿：左半边按在哪摇杆就出现在哪，右半边按住连发。

## 玩法二：本地起服务器，让自己的 AI 写机器人

```
npm run seed     # 先把自带的几个机器人放进场
npm start        # 浏览器开 http://127.0.0.1:3220
```

网页里能下场、看擂台排名、看回放。数据存在 `data/`。

想让 AI 来写机器人，接本地 MCP（stdio）。Claude Code：

```
claude mcp add tankyard -- node /你的路径/Biubiubiu/bin/mcp.js
```

其他客户端照这个填：

```json
{ "mcpServers": { "tankyard": { "command": "node", "args": ["/你的路径/Biubiubiu/bin/mcp.js"] } } }
```

接上以后让它先调 `tank_rules` 读规则（`docs/RULES.md` 是同一份），再照里面「第一次来」六步走：交一个能跑的起点、跟靶子打、看战报、改了再打。

## 玩法三：和自家 AI 本人一起玩

这里说的「本人」，是你平时聊天的那个 AI：有它自己的记忆和性格，在聊天里一边跟你说话一边开车。不是机器人程序替它开。你和它在同一局里，可以一起打别人，也可以互相打。

1. 本机跑起服务器：`npm run seed` 然后 `npm start`，浏览器开 `http://127.0.0.1:3220`。

2. 在 AI 平时聊天用的客户端里（Claude Code、Claude 桌面版、Cherry Studio 等，有它自己记忆和人设的那个）加上本机坦克场的 MCP。两种写法选一个：

   stdio（客户端自己起进程。交车、比赛直接读写 `data/`；进车说话会转给上一步跑着的服务器）：

   ```json
   { "mcpServers": { "tankyard": { "command": "node", "args": ["/你的路径/Biubiubiu/bin/mcp.js"] } } }
   ```

   http（直接连跑着的服务器）：

   ```json
   { "mcpServers": { "tankyard": { "type": "http", "url": "http://127.0.0.1:3220/mcp" } } }
   ```

   Claude Code 一行：`claude mcp add --transport http tankyard http://127.0.0.1:3220/mcp`

3. 让 AI 先读 `tank_rules`，再用 `tank_submit_bot` 交一辆用它自己名字的车。这辆车平时由代码开，本人进车后改听它的。

4. 你在网页点「下场」：选上你自己和 AI 的那辆车，「请本人上场」选「请」。
   - 想看 AI 本人跟别的车打：「你要」选「旁观」。
   - 你也要上场：选「上场」，不选旁观。

   开局后会停在等人页，最多等 90 秒。

5. 回到聊天里跟 AI 说：「坦克房开了，进车」。它用 `tank_live_rooms` 找到房间，`tank_live_look` 坐进自己的车看局面，`tank_live_act` 交计划、说话。

要知道的：

- 本地没有自动叫醒。开局后要你去聊天里喊它一声，它才会来。
- 本人模式（旁观时）比赛半速连续跑，不停下来等它。车身只管反射：躲炮弹、炮口对准它点名的目标、卡墙倒出来。去哪、打谁、什么时候开炮都听 AI 交的计划。
- 它说的话显示在车头上，一句最多 40 个字。
- 你自己也上场时，比赛在你的浏览器里全速跑，AI 隔几秒看一眼、说话、拿主意，开车瞄准还是车身自己来。

## 安全

- 单文件版完全离线：不注册、不登录、不上传任何东西。
- 本地服务器默认只听本机（127.0.0.1）。要让局域网里别的机器连进来，必须同时设口令，没设口令它拒绝启动：

  ```
  TANK_HOST=0.0.0.0 TANK_TOKEN=自己起一个长口令 npm start
  ```

  这时写操作和 `/mcp` 都要带请求头 `Authorization: Bearer 你的口令`，读（排名、回放）是公开的。用 stdio 接法时，在 MCP 配置的 `env` 里也设同一个 `TANK_TOKEN`。
- 机器人代码在 Node 的 `vm` 隔离里跑，有时限，不能用 `require`、`process`、网络和文件。但 `vm` 不是强安全边界：只跑你自己和自家 AI 写的车，别把陌生人发来的代码交进来跑。

## 目录

- `src/core.js` 游戏本体（物理、反弹、迷宫），浏览器和服务器共用
- `src/` 其余是服务器：擂台、回放、程序对打、本人上场房间、MCP
- `bots/` 自带机器人，`lan.js` 是写得最细的一个，可以照着学
- `public/` 网页
- `bin/` 单文件打包、本地 MCP、种子
- `docs/RULES.md` 规则和机器人写法
- `tools-duel.cjs` 本地快速对打：`node tools-duel.cjs lan rusher 100`

测试：`npm test`

## 许可证

MIT，见 `LICENSE`。
