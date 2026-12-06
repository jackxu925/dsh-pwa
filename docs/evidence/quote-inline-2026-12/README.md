# 引用原文高亮 + 编号气泡 · Before / After

同一真实 PWA 壳、390×844、DPR 3、深色主题；两张截图使用同一段合成会话、同样的 5 条引用与 1 条注解。
**Before** = `origin/main` 的 `web/app.js` + `web/style.css`（`4d31336`）；**After** = 本分支 `agent/quote-limit-ux-753dc14317b4`。
会话文案为截图用示例（真实 PWA 的 DOM/样式/按钮/引用逻辑，内容为合成），不含真实会话内容。

| 文件 | 说明 |
|---|---|
| `before-composer-390.png` | 引用 5 条后的输入区：横向 chips 只能看到 2 条，其余要横滑；原文没有标记。 |
| `after-composer-390.png` | 同一 5 条引用：原文片段高亮 + 编号气泡，输入区总览显示 5/12 与原文 104 字，点总览定位第一条。 |
| `before-bubble-390.png` | 发出后的消息：5 条引用块全部铺开，正文被推到下面。 |
| `after-bubble-390.png` | 同一消息：>2 条引用默认折叠为「引用 5 条 · 1 条注解」，正文先露出来；点摘要展开。 |
| `after-sheet-390.png` | 点编号气泡打开的注解面板：显示第 3/5 条、原文与注解，可保存或删除。 |

## 复现方式

宿主是真实 `dsh web` PWA 的静态页面；用 Playwright + 本机 Chrome 加载 `web/`，stub `/api/session/list` 与 `/api/pwa.diag`，把合成会话注入 `window.__dsh` 后走真实渲染 / 点击 / 选区 / 注解面板。Before 只把 `/m/app.js`、`/m/style.css` 换成 `origin/main` 的版本，其余（DOM / 合成文案 / 点按路径）完全一致。截图前清掉 toast、隐藏列表页 FAB，固定会话时间与滚动位置。

## 验证

- 5 条混排（选区片段 + 整条消息 + 工具调用）高亮 / 编号 / 总览正常；点气泡改注解、删除后编号重排。
- 聊天区重建后按锚点找回原文，高亮和编号恢复。
- 超长引用出现「较长」提醒；第 13 条被上限挡住；重复引用不新增。
- 已发送消息 >2 条折叠、点开可见、长引用可逐条展开全文。
- 390×844 深/浅、320 窄屏；零 pageerror；`node --check web/app.js`、`node test/smoke.mjs` 通过。
- 限制：截图在 Chromium 里跑；iOS 真机的选区 / 长按菜单手感和键盘弹起仍需在设备上确认。
