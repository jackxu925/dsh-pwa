# 相关会话条：子 / 母对话直接显示并可切换 · Before / After

用户反馈：一个对话里如果有子对话或者母对话，应该像 Agent 团队条那样显示在会话页面，而不是藏在那 3 个点（⋯）里面；每个子对话的当前状态要有区分，并且可以方便地切换查看进度。

## 结论

- **Before**（`origin/main` @ `4d31336`）：父会话页没有任何子会话信号；子会话只出现在 ⋯ 菜单的「子会话 4 个」一行，点开还要再进一层谱系单。子会话页的谱系条只显示「上级 › 自己」和模式 chip（可继续 / 一次性），看不到同级，也不能直接在会话间切换。
- **After**（本分支 @ `aecc19e`，视觉代码提交）：会话页导航栏下方常驻「相关会话条」。
  - 父会话页：横滑列出全部直接子会话，每格带头像、名字和实时状态（运行中 / 待处理 / 只读 / 上级离线 / 空闲等），点一格直接进入该子会话。
  - 子会话页：上级固定在左侧（滚动同级时不会消失），横滑区第一格是当前会话（薄荷色描边 +「这里」），后面是全部同级和它自己的下级。
  - 横滑到两端时渐隐消失；右侧「全部 N」保留完整谱系单。⋯ 菜单里的「子会话」行已移除。

## 文件

| 文件 | 说明 |
|---|---|
| `before-parent.png` | 390×844 深色，`origin/main`：父会话页，无子会话入口 |
| `after-parent.png` | 390×844 深色，本分支：同一父会话，相关会话条列出子会话 |
| `before-menu.png` | 390×844 深色，`origin/main`：⋯ 菜单里的「子会话 4 个」入口 |
| `after-menu.png` | 390×844 深色，本分支：同一菜单，子会话行已移除，入口在页面顶部 |
| `before-child.png` | 390×844 深色，`origin/main`：子会话页只有「上级 › 自己」+ 模式 chip |
| `after-child.png` | 390×844 深色，本分支：上级固定 + 当前会话 + 同级列表；可点同级就地切换 |
| `after-switch.png` | 390×844 深色，点击同级的「核对门店 Excel 公式与运费」后，标题与当前格切换，上级仍在左侧 |
| `after-parent-status.png` | 390×844 深色，运行中的子会话刚结束、另一个子会话收到审批请求：状态实时刷新 |
| `after-parent-status-end.png` | 同一状态横滑到末端：一次性子会话显示「只读」，待审批子会话显示橙色「待处理」 |
| `after-parent-light.png` | 390×844 浅色，父会话页 |
| `after-child-light.png` | 390×844 浅色，子会话页 |
| `after-kids.png` | 390×844 深色，点相关会话条右侧「子会话 4」仍打开完整谱系单（保留深层级/长名字的查看入口） |
| `after-parent-320.png` | 320×568 深色，窄屏下父会话页的横滑与「子会话 4」不挤出页面 |
| `after-child-320.png` | 320×568 深色，窄屏下上级固定 + 当前会话完整可见 |

## 方法

- 运行环境：本机 Chromium（Playwright），390×844 / DPR 2 / 深色为基准；浅色与 320 宽使用同一套 fixture 和静态壳。
- **静态壳**：本地静态服务器提供本仓库真实的 `web/index.html`、`web/manifest.webmanifest` 和图标；`/m/app.js`、`/m/style.css` 由 Playwright 按模式替换：
  - Before：`git show origin/main:web/app.js` / `git show origin/main:web/style.css`（即 `4d31336`）。
  - After：本分支工作区文件。
- **宿主**：Playwright 拦截 `/api/*` 并用 `routeWebSocket` 模拟 `/api/remote.mux`。`session/list` 返回合成父会话 + 4 个合成子会话；`session/follow` 返回合成消息；`session/projections`、`session/page`、`$events` 均返回最小可用数据。没有读取任何真实会话、消息或工作区。
- **fixture**：父会话「整理本月竞品价格」有四个子会话——运行中（抓取三家门店价格）、空闲（核对门店 Excel 公式与运费）、一次性只读（汇总成价格周报）、空闲（导出 PDF 给门店）。截图后发送一条 `api-session/status`（抓取结束）和一条 `approval/request`（导出等审批），验证状态差异化与实时刷新。所有会话标题、消息、路径均为合成内容。
- 同一场景、同一视口、同一主题下对比：Before/After 使用完全相同的 fixture、URL、静态壳和主题；After 只是换成本分支的 JS/CSS。

## 验证

在 Chromium + 合成宿主上实际跑过：

- 父会话页：相关会话条高度 52px，列出 4 个子会话；初始状态为「运行中 / 空闲 / 只读 / 空闲」；横滑 `scrollLeft` 392px 可到达末端。
- 子会话页：上级固定并且 `getBoundingClientRect` 完整可见；横滑区为当前 + 3 个同级；点按「抓取三家门店价格」进入 `#/s/child-scrape`，再点同级「核对门店 Excel 公式与运费」切换为 `#/s/child-check`，标题与「这里」标记同步；点左侧上级回到 `#/s/session-parent`。
- 状态实时刷新：发送 `api-session/status` 后抓取格从「运行中」变「空闲」；审批 waterfall 到达后导出格变橙色「待处理」，无需重开会话。
- 菜单：Before 的 ⋯ 菜单有「子会话 4 个」，After 同一菜单不再有该行；相关会话条右侧的「子会话 4」仍能打开完整谱系单，行内状态与顶部条一致。
- 团队场景（不在截图中）：合成团队 Lead + 2 名成员 + 1 个非队友子会话时，Lead 的相关会话条只列非队友子会话（成员由团队条承载），“全部 3”打开完整目录；成员子会话页显示上级固定 + 自己 + 2 个同级，不会漏掉非队友的那个同级。
- 390 深色 / 390 浅色 / 320×568：页面无横向溢出（`documentElement.scrollWidth <= innerWidth`），窄屏横滑区域可滚动。
- 全程零 `pageerror` / console error；`node --check web/app.js`、`node test/smoke.mjs` 通过。

## 限制

- 这是合成 fixture 上的真实前端截图，不是真实 DSH 数据的复采；真实父会话的 `subagentCatalog` 结构和状态来源已在本地 `session/list` 实测核对过，但截图内容不对应任何真实会话。
- 横滑交互通过脚本设置 `scrollLeft` 和点击验证，没有在 iPhone 真机上复采手指横滑；`-webkit-overflow-scrolling` 与 `mask-image` 在 iOS Safari 上的表现仍需真机确认。
- 截图未覆盖「启动中 / 失败」两种团队创建态（状态代码支持，fixture 未构造）；也没有覆盖点击「全部 N」打开谱系单后的截图（谱系单本身未改动，只把入口从 ⋯ 菜单换成相关会话条）。
