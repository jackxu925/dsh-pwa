# 引用注解保存不丢内容 · Before / After

同一真实 PWA 壳、390×844、DPR 3、深色主题；同一段合成会话、同一条选区引用（助手「缓存命中率」）、同一条注解「这里比昨天高了 4 个点」。
**Before** = PR #41 修复前 head `09965c6`（`quote-save` 直接读 blur 后的 DOM，保存逻辑与 `origin/main` 的旧实现相同）；**After** = 本修复提交。
两张图都是：打开该引用的注解面板 → 写注解 → 点「保存注解」→ 重新点编号气泡打开注解面板后的状态。

## 模拟方式

Chromium 里无法复现 iOS 真机的输入法/收起键盘时序，所以在 `#quote-note` 上挂一个一次性的 `blur` 监听，在点「保存注解」导致输入框 blur 时清空它的 `textContent`（等价于 iOS 收起键盘/输入法提交时 DOM 丢内容）：

- **Before**：保存读回空串，重新打开后注解框只剩占位文案（`before-note-390.png`）。
- **After**：保存前的 `pointerdown`/`touchstart` 已快照、`input`/`composition` 持续留草稿，DOM 变空或只剩较短前缀时回退到快照，重新打开后注解完整保留（`after-note-390.png`）。

## 功能检查（真实 `web/app.js` + stub 宿主）

| 场景 | Before | After |
|---|---|---|
| 正常输入（多行） | ✅ | ✅ |
| blur 清空整个注解 | ❌ 丢失 | ✅ 保留全文 |
| blur 丢掉末尾 3 字（只剩前缀） | ❌ 保存残句 | ✅ 保留全文 |
| blur 时输入法把 `nihao` 提交成更短的 `你好` | ✅ 保存「你好」 | ✅ 仍保存「你好」（不被更长的旧草稿覆盖） |
| 空注解 | ✅ | ✅ |
| 关闭按钮收起键盘、删除引用后浮层关闭 / 气泡移除 | — | ✅ |

`node --check web/app.js`、`node test/smoke.mjs` 通过；零 pageerror。限制：Chromium 模拟，不是 iOS 真机输入法复现；真机手感仍需确认。
