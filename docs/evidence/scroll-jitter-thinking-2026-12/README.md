# 思考 / 流式输出时在对话区上下滑动强烈抖动 · Before / After

用户反馈：当一个对话里有正在思考的时候，上下滑动对话框会出现非常强的抖动。

## 结论

- **Before**（基线 `origin/main` @ `479fd62`）：会话在思考时，每来一段思考流都会在 `s.follow` 为真时把 `scrollTop` 写回底部；而 `follow` 只有在 scroll 事件里离底超过 120px 才会置 false。用户刚开始上滑（离开底部不足 120px）时下一个 25ms 思考片段就把位置抢回底部，手指/惯性还在滑，`scrollTop` 在底部和手指位置之间反复翻转（实测 300px 的触摸上滑只前进 20px、翻转 29 次、总行程 570px，松手后弹回底部），肉眼就是强烈抖动、翻不动历史。事件路径（`assistant/chunk`，中途进会话 / 断线续看时启用）更严重：每段增量还会 `scheduleRender` 整表重建（约 80ms 一次），清空重建打断滚动并让旧消息反复播 `msgin` 动画（42 次反向 / 592px 行程 / 只前进 22px）。
- **After**（本分支）：① 以真实输入事件（`touchstart/touchmove/touchend/touchcancel`、`wheel`）作为「用户正在滚动」的依据：手势期间 `scrollBottom` 不再写 `scrollTop`；用户滚动时一离开底部（gap > 4）立刻 `follow=false`，只有真正回到底部才恢复跟随，程序化/排版滚动仍保留原来的 120px 迟滞；手势中触发的整表重建走元素锚点守住阅读位置。② `assistant/chunk` 增量不再触发 `scheduleRender`（`foldEvent → renderLive` 已就地更新气泡，`block-end` 也补上 `renderLive`），只在 assistant/message 等结构性事件重建时间线。同一 300px 上滑：0 次反向、单调前进 285px、停在上滑位置并出现「↓ 新消息」，两条流式路径一致。
- 回归：底部不触摸时思考流仍自动吸底；上滑后滑回底部恢复跟随并随回复流式增长持续吸底；无思考时上滑行为不变；桌面滚轮上滑不抖；滚动中整表重建保持阅读位置；既有「断连重连保持阅读位置」回归套件 12/12 通过。

## 文件

| 文件 | 说明 |
|---|---|
| `before-390.png` | **Before**，`origin/main` @ `479fd62`；思考中做了同样的 300px 上滑手势并等待 1s：位置被抢回底部，仍停在第 12 轮 +「正在思考…」气泡 |
| `after-390.png` | **After**，本分支；同一会话、同一时刻：停在上滑到的第 9–11 轮，底部出现「↓ 新消息」 |
| `scroll-trace.png` | 两条流式路径（assistant-stream / assistant/chunk）在同一手势期间逐帧记录的 `scrollTop` 轨迹：Before 在底部来回翻转，After 单调上滑后保持不动 |
| `after-return-bottom-390.png` | 回归：滑回底部后恢复跟随，回复文字持续变长（scrollHeight 3318 → 4783）期间始终吸底 |

## 方法

- 运行环境：本机 Chromium（puppeteer-core 驱动系统 Chrome），390×844 / DPR 2 / 浅色（`prefers-color-scheme: light` + `localStorage['dsh-pwa-theme']=light`），无头模式。
- 宿主：本地 stub 服务复刻 `POST /api/<endpoint>` 与 `/api/remote.mux`（`session/control`、`$events`、`workspace/follow`、`session/follow`）。一个合成会话（24 条固定时间戳消息），思考流每 25ms 一段；分别走实时流 `assistant-stream` 帧与事件流 `assistant/chunk` 事件。
- 手势：CDP 触摸事件，从 `(195, 360)` 下滑到 `(195, 660)`（15 步 × 16ms），即手指下滑 300px、内容上滑翻看旧消息；`requestAnimationFrame` 逐帧记录 `scrollTop`，松手 1.02s 后截主图，再等 0.9s 确认稳定。
- **Before** = `git archive origin/main web` 的静态文件（`479fd62`）；**After** = 本分支 `web/`。同一 stub、同一视口、同一主题、同一 `scrollTop` 起点（2582）；两次运行截图里的会话标题、消息与时间戳完全一致。
- 截图中的会话标题、路径、消息内容全部是合成测试数据，不对应任何真实会话。

## 验证

关键量（`#chat-scroll`；触摸上滑 300px 期间逐帧采样）：

| 场景 | Before (`origin/main` @ `479fd62`) | After（本分支） |
|---|---|---|
| 实时流 · 思考中触摸上滑 | **29 次反向、总行程 570px、只离开底部 20px**，松手后弹回底部（gap 0，follow=true） | **0 次反向、单调上移 285px**，停在 2297（gap 285，follow=false，出现「↓ 新消息」） |
| 事件流 · 思考中触摸上滑 | **42 次反向、总行程 592px、只离开底部 22px**，弹回底部 | **0 次反向、单调上移 285px**，停在 2297（gap 285） |
| 滚动中整表重建（连续 3 个 `step/start` 事件） | 已弹回底部，无阅读位置可保 | 锚点位移 0px（实时流）/ 1px（事件流），停在 gap 285 |
| 底部不触摸 · 思考流 | 跟随，gap 0 | 跟随，gap 0 |
| 滑回底部后回复流式增长 | 跟随，gap 0；高度 3318 → 4783 | 跟随，gap 0；高度 3318 → 4783 |
| 无思考时上滑 200px | 暂停跟随，gap 185 | 暂停跟随，gap 185 |
| 桌面滚轮上滑两格 | 实时流：120px 后停跟，2 次反向；事件流：弹回底部，6 次反向 | 240px 单调上移，0 次反向，follow=false |
| 断连重连阅读位置回归套件 | — | 12/12 通过（重连前后锚点偏差 ≤ 4px、底部仍吸底、新消息提示正常） |
| 深色主题整轮复测 | — | 10/10 通过，零 `pageerror` |

- 全程零 `pageerror`；`node --check web/app.js`、`node test/smoke.mjs`（routes / media / voice / search / diag）通过。

## 限制

- 这是 stub 宿主上的真实前端截图与逐帧轨迹，不是真机 iPhone / 真实 DSH 会话或 iOS WebKit 惯性滚动的复采。触摸滚动由 Chromium CDP 触摸事件在 390×844 视口触发；iOS 的惯性滚动细节仍需真机确认。
- 真实 DSH 宿主实时思考走 `assistant-stream` 帧，事件路径用于中途进会话/断线续看；两条路径都已覆盖。
