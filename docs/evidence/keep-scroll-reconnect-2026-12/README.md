# 断连重连保持对话阅读位置 · Before / After

用户反馈：在对话里翻到比较靠上的位置时，如果 DSH 断连，重连后整个对话会被拖到最下面，还得重新往上翻；希望断连不改变用户当前正在看的位置。

## 结论

- **Before**（`origin/main` @ `25344bf`）：断连瞬间阅读位置不动；但重连后 follow 流重取快照时，`Mux.handlers.follow` 的 `snapshot` 分支无条件 `renderChat(s, true)` 强制钉底，视口从第 8 轮直接跳到第 17 轮（最新一条），「↓」提示也被清掉。
- **After**（本分支）：首次打开会话仍落到最新一条；已加载会话在重连 / 回前台 / `reloadCurrent` 再取快照时沿用 `s.follow`——用户本来在底部就继续吸底，上滑读历史则按「视野顶部那条内容 + 它距视口顶的距离」原样对回。上例重连后仍停在第 8 轮，实测与断连前相差 1px。

## 文件

| 文件 | 说明 |
|---|---|
| `before-390.png` | **Before**，`origin/main`；同一断连脚本重连后的截图：已跳到最新一条（第 17 轮） |
| `after-390.png` | **After**，本分支；同一会话、同一阅读起点，重连后仍在第 7–8 轮 |
| `reading-position-390.png` | 断连前的阅读位置（Before / After 两次运行截图逐像素一致，SHA-256 相同），供对照 |
| `disconnected-390.png` | 断连瞬间（离线条出现）：阅读位置不动 |
| `before-new-messages-390.png` | **Before**：断连期间会话新增 4 条消息，重连后跳到最新一条，无「↓」提示 |
| `after-new-messages-390.png` | **After**：同场景保持阅读位置，底部出现「↓」新消息提示 |

## 方法

- 运行环境：本机 Chromium（puppeteer-core 驱动系统 Chrome），390×844 / DPR 2 / 浅色（`prefers-color-scheme: light` + `localStorage['dsh-pwa-theme']=light`），无头模式。
- 宿主：本地 stub 服务复刻 dsh web 的 `POST /api/<ns>/<method>` 与 `/api/remote.mux`（`session/control`、`$events`、`workspace/follow`、`session/follow`）。`session/follow` 的 snapshot 返回 34 条合成消息（新增消息场景为 42 条）；控制端点 `drop` 摧毁全部 WS 模拟断连，客户端 1 秒后自动重连并重取 follow 快照。
- 流程：从列表打开会话（落在最新）→ 滚到时间线约 40% 处 → 截「断连前」「断连瞬间」→ `drop` → 等连接胶囊恢复「已连接」且 follow 快照重新落地 → 截图并量 `#chat-scroll` 的 `scrollTop`、视野顶部 `[data-k]` 节点及它距容器顶的距离。
- **Before** = `git show 25344bf:web/app.js`（`origin/main`）+ 同一份 `style.css`；**After** = 本分支的 `web/`。同一 stub、同一视口、同一主题、同一阅读起点；消息时间戳固定，断连前两张截图逐像素一致。
- 截图中的会话标题、路径、消息内容全部是合成测试数据，不涉及真实会话。

## 验证

关键量（`#chat-scroll`；anchor = 视野顶部那条消息，单位 px）：

| 场景 | Before (`origin/main`) | After (本分支) |
|---|---|---|
| 断连前 | a14 @ 3.5，scrollTop 1728 | a14 @ 3.5，scrollTop 1728 |
| 断连瞬间 | a14 @ 3.5（不动） | a14 @ 3.5（不动） |
| 重连后 | **u29 @ -16.9，到底（bottomGap 3）** | **a14 @ 2.5，偏移 1px** |
| 原本就在底部时重连 | bottomGap 0 → 0 | bottomGap 0 → 0 |
| 从列表重开会话 | bottomGap 0 | bottomGap 0 |
| 断连期间新增 4 条消息 | **u37 @ -41.6，到底；无「↓」** | **a12 @ 4.4，偏移 0；「↓」出现** |
| 断连中继续滚动再重连 | **u37 @ -41.6，到底** | **u19 @ 2.7，偏移 1px** |

- 两次运行均零 `pageerror`；重连前后都实际重新拿过 follow 快照（快照计数 1 → 3）。
- `node --check web/app.js`、`node test/smoke.mjs` 通过。

## 限制

- 这是 stub 宿主上的真实前端截图，不是对真实 DSH 会话、真实网络抖动或 iOS WebKit 惯性滚动的复采；重连路径与真实 `/api/remote.mux` 相同。
- 真机 iPhone 上的断连 / 回前台手感仍需在设备上确认；Chromium 无头环境无法复现 iOS 的滚动惯性细节。
