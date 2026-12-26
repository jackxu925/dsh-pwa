# 首页运行中会话持续自动刷新 · Before / After

用户反馈：对话列表页里正在运行中的对话应该一直自动刷新，这样在首页就能一直看到它们最新的动态；并问现在是不是已经这样了。

## 结论

- **Before**（本 PR 基线 `origin/main` @ `9d5e5fb`）：运行中卡片只在 `api-session/activity` 时补拉一次。宿主的这个通知只在该会话出现**用户发言**时发出（`session/event` 过滤 `user/message`），Agent 执行中的 assistant / 工具事件不会触发它——服务端已经提交第二段回复 6.5 秒后，卡片仍停在第一段；一整轮里看到的是同一段旧文字，或者「正在思考…」，直到轮结束/手动下拉。
- **After**（本分支）：首页可见且在线时，只要有运行中的会话，就每 ~3 秒拉一次 `session/list` + 本轮尾部 `session/page`；静默期服务端提交的新文字会在下一拍自动出现。进入会话、切后台、断线、没有运行中的会话时轮询自动停；回到首页立即补一拍，会话结束也停。
- 额外回归：卡片 ⋯ 菜单打开、长按卡片预览、内联改名期间先不重建列表（菜单不会被刷新关掉、预览层下不会换 DOM），交互结束后下一拍落地；`_liveFetching` 改为 `finally` 复位，避免交互守卫的提前 `return` 把该会话的补拉永久卡死。

## 文件

| 文件 | 说明 |
|---|---|
| `before-390.png` | **Before**，`origin/main` @ `9d5e5fb`；服务端已提交第二段 6.5 秒后，卡片仍停在第一段 |
| `after-390.png` | **After**，本分支；同一场景同一时刻，卡片已自动刷新到第二段 |
| `after-menu-open.png` | 回归：卡片 ⋯ 菜单打开时轮询继续跑，但不重建列表、不关菜单 |
| `after-peek-open.png` | 回归：长按展开预览时轮询继续跑，但不重建列表；预览内仍可看到已刷新的实时文字 |

## 方法

- 运行环境：本机 Chromium（puppeteer-core 驱动系统 Chrome），390×844 / DPR 2 / 浅色（`prefers-color-scheme: light` + `localStorage['dsh-pwa-theme']=light`），无头模式。
- 宿主：本地 stub 服务复刻 `POST /api/<endpoint>` 与 `/api/remote.mux`（`session/control`、`$events`、`workspace/follow`、`session/follow`）。一个合成运行中会话，固定时间戳。
- 场景：首屏先让卡片显示第一段；随后服务端追加一条已提交的 `assistant/message` 并把 `projections.asOfSeq` 从 2 推进到 3，**不发任何 WS 事件**（模拟长工具调用/等审批的静默期）；6.5 秒后截静止列表。
- **Before** = `git archive origin/main web` 的真实静态文件；**After** = 本分支的 `web/`。同一条时间线、同一 stub、同一视口、同一主题；两张图里的卡片标题、问题和第一段文字完全一致。
- 截图会话/消息全部为合成内容；标题、路径、`home-live-refresh` 工作区名只用于截图，不对应真实会话。

## 验证

关键量（stub 端的 `session/list` / `session/page` 调用次数与卡片文字）：

| 场景 | Before (`origin/main`) | After (本分支) |
|---|---|---|
| 首屏 | 第一段；page 1 次（seq 2） | 第一段；page 1 次（seq 2） |
| 静默期提交第二段 6.5s 后 | **仍第一段**；page 1 次 | **第二段**；page 2 次（seq 2→3） |
| 再发一次 activity 事件后 | 第三段（旧机制仍工作） | 第三段（旧机制仍工作） |
| 卡片 ⋯ 菜单打开时 | 无轮询，卡片不动 | 菜单保持打开，卡片暂不换 |
| 关闭菜单 4.2s 后 | 无更新 | 第四段（下一拍落地） |
| 按住预览时 | 无轮询，卡片不动 | 预览层保持，卡片暂不换 |
| 松手 4.2s 后 | 无更新 | 第五段 |
| 进入会话 6s | 无首页请求 | 无首页请求（list 13→13，page 11→11） |
| 回到列表 5s | 不恢复 | 轮询恢复（list 13→15） |
| 会话结束后 5.5s + 5.5s | 本来就停 | 自动停（list 17→17，page 12→12） |

- 全程零 `pageerror`；`node --check web/app.js`、`node test/smoke.mjs` 通过。

## 限制

- 这是 stub 宿主上的真实前端截图，不是对真实 DSH 会话、真实网络延迟或 iOS WebKit 的复采；接口路径与真实 `/api` 相同。
- 后台会话拿不到未提交的流式草稿（`session/list` 的 `turnOutline` 只在 `turn/end` 提交 response），所以卡片按「已提交的 assistant/message」更新，通常每步/每段一次，而不是逐 token。这个粒度与现有运行中卡片的数据来源一致。
- 轮询只发生在首页可见、在线、且有运行中会话时；后台标签页/锁屏不消耗请求。
