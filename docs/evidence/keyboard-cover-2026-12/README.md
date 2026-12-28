# 键盘弹起后输入框仍被遮住 · Before / After

用户反馈：**「有时候点输入框，那个输入框并没有被键盘给拱起来，反而是被键盘给遮住了，导致我没办法看到输入框的内容」**（真机 iPhone，PWA v1.22.3，iOS 18.7 / Safari 27.2 UA）。

## 结论

- **Before**（`origin/main` @ `6927307`）：键盘态只由「`focusin` + 一次 `visualViewport` resize/scroll 事件」驱动。iOS WebKit 上最后一帧视口事件会迟到甚至丢（Safari 标签页有整段没有 `resize` 事件的实测记录；回前台时键盘已经在、页面同样收不到事件）；而 iOS 收起键盘常保留焦点，**再点同一个输入框不会再发 `focusin`**。这两条路都没有第二次读取当前几何的机会，`#app` 就一直停在未钉住态，composer 落到键盘后面，输入框整块看不到。这就是「有时候」的来源：取决于那一拍视口事件有没有到。
- **After**（本分支）：判定基线改用「见过的最大可视高度」（不再依赖可能被键盘一起压矮的 `innerHeight`）；焦点后按 `0/80/220/480/800ms` **补读当前 `visualViewport` 几何**，视口事件后再补 250ms 落定读一次；用 `document.activeElement` 判断真有输入框持有焦点，`focusout` 延后一拍再复原（输入框之间切换不闪未钉住态）；重复点按、`pointerdown`、回前台都走同一条补读。应用被精确钉到可视视口后，输入框贴在键盘上沿。

## 文件

| 文件 | 说明 |
|---|---|
| `before-after-keyboard-reopen-390x844.png` | **主线对照**：点输入框 → 键盘弹起，但最后一帧视口事件丢失。左 Before（输入框 794–844，键盘上沿 508，完全盖住）；右 After（输入框 458–508，完整露出） |
| `before-keyboard-reopen-390x844.png` | 上述场景 Before 原图（`origin/main` 的 `web/app.js`） |
| `after-keyboard-reopen-390x844.png` | 上述场景 After 原图（本分支） |
| `before-after-resume-390x844.png` | 第二场景对照：切到别的 App 再回来，键盘已经在但页面没收到视口事件。Before 同样被遮住，After 露出 |
| `before-resume-390x844.png` / `after-resume-390x844.png` | 上述场景 Before / After 原图（Before 两场景末态相同，两张原图字节一致） |

## 方法

- 运行环境：本机 Chromium 157（puppeteer-core 25.11 驱动系统 Chrome），390×844 / DPR 2 / 深色（`prefers-color-scheme: dark`），无头模式。
- 宿主：本地 stub 服务，按真实协议提供 `POST /api/session/list`、`/api/remote.mux` WebSocket（`session/control`、`workspace/follow`、`$events`、`session/follow`）。只有一个合成会话「键盘测试会话」+ 28 条合成消息，路径 `/Users/harness/kb`，不涉及任何真实会话或私人内容。
- 键盘：页面内注入替身 `visualViewport`（可改 `height`/`offsetTop` 并派发事件）+ 屏幕底部的已标注测试浮层「iOS 键盘（模拟 336px）」，与 #149 的证据方法一致。
- 两个场景都从「已打开会话、列表在底部」开始，点一次 `#chat-input` 后让键盘进入 336px 弹起态：
  1. **事件丢失**：键盘弹起只改 `visualViewport` 的几何，**不派发 resize/scroll**（模拟最后一帧事件丢失）；
  2. **回前台**：先聚焦输入框（键盘未弹），再把键盘置为弹起态且不派发事件，然后派发 `visibilitychange`（模拟后台期间键盘已弹出、回前台页面没有收到视口事件）。
- **Before** = `git show origin/main:web/app.js`（同一份 `style.css` / `index.html`）；**After** = 本分支的 `web/`。同一 stub、同一会话、同一视口、同一主题；消息时间戳固定，两次运行渲染的日期/时间文字一致。
- 截图后量 `#app`、`.composer-wrap`、`#chat-input` 的矩形，与键盘上沿（`visualViewport.offsetTop + height`）比较。

## 验证

单位 px，视口 390×844，键盘 336（上沿 508）：

| 场景 | Before (`origin/main`) | After (本分支) |
|---|---|---|
| 点输入框 + 末帧事件丢失 | `#app` 0–844；composer 794–844；输入框 801–840 → **落在键盘后面，看不到** | `#app` 0–508；composer 458–508；输入框 465–504 → **完整露出** |
| 回前台时键盘已在、无事件 | 同上一行（未钉住） | `#app` 0–508；composer 458–508 → **完整露出** |
| 正常弹键盘（事件齐全） | 钉住 | 钉住（无回退） |
| 键盘收起 | 复原（内联 top/height 清空） | 复原（清空） |
| Agent 提问卡里的自定义回答输入框（时间线底部） | 露出 | 露出（406–446，位于 composer 458 之上） |
| 新会话页首条消息输入框（`.scroll` 内） | 露出（#149 的 reveal） | 露出（328–418） |
| 展开编辑器 + 键盘 | 可用 | 输入框 79–452，位于 app 0–508 内 |
| 失焦到页面空白 | 复原 | 复原 |

- 两个场景的所有运行均零 `pageerror`、零 console error。
- `node --check web/app.js`、`node test/smoke.mjs` 通过（routes / media / voice / search / diag 套件）。

## 限制

- 这是 Chromium + 替身 `visualViewport` 的真实前端截图，**不是 iOS 真机复采**；截图证明的是「视口事件丢失/回前台无事件时前端会补读并钉住」，不能证明这台 iPhone 上丢的正好是这一拍事件。真机仍需用户点几下输入框确认。
- 如果设备的 `visualViewport` 长期停在错误值且完全不派发事件，JS 无法从页面内判断键盘高度（iOS 不提供键盘高度 API），本修法不会覆盖那种状态；需要真机进一步取证。
- 合成会话内容仅用于排版，不涉及真实数据。
