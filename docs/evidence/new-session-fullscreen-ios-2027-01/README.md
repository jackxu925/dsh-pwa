# 新会话页「全屏」只出现毛玻璃（iOS 层叠上下文）· Before / After

用户反馈（2027-01-01，飞书）：发新消息时点击「全屏」看不到全屏编辑层，页面只变成一片毛玻璃。

## 结论

- **根因**：`#view-new` 里，展开层 `.new-composer-wrap.expanded` 原来放在滚动容器 `.scroll` 内部，而遮罩 `#new-composer-scrim` 是 `.scroll` 的兄弟（z-index 50）。iOS WebKit 的 `-webkit-overflow-scrolling: touch` 会把滚动容器变成层叠上下文 / 包含块：展开层（z-index 60）被关在这个上下文里，整体画在遮罩之下，于是用户只看到遮罩的毛玻璃背景，看不到编辑层；同时它的包含块变成 `.scroll`，也拿不到整屏高度。对话页 composer 的展开键一直是正常的，正是因为它的 `.composer-wrap` 直接挂在 `#view-chat` 下、不在任何滚动容器里。
- **复现**（桌面 Chromium 注入 `#view-new .scroll { transform: translateZ(0) }` 模拟 iOS 合成滚动容器的层叠/包含块）：Before 下 `elementFromPoint(195,400)` 命中 `#new-composer-scrim`，展开层矩形变成 `390×765 @ y=79`（相对 `.scroll`），被遮罩盖住；不注入时桌面 Chromium / WebKit 都不会出现，所以此前截图与自动化检查没有暴露。
- **修复**（本分支）：
  1. 把输入卡与「开始会话」移出 `.scroll`，放进 `#view-new` 直属的 `.new-dock`；「说点什么开始」小标题仍留在上方可滚动区。展开层与遮罩现在同属 `#view-new` 的层叠上下文，z-index 比较成立，且 `position:absolute` 的包含块是整页。
  2. `#view-new > .scroll` 改为 `flex: 0 1 auto; min-height: 0`：选项区空间够时按内容高度占位（390×844 收起态输入卡/标题/开始按钮坐标与 Before 逐像素一致），不够时（矮屏/键盘弹起）才收缩并滚动，输入区 dock 始终完整留在可视区；`.new-dock` 补 `env(safe-area-inset-bottom)`（聚焦时归零，避免键盘上方多余空隙）。
  3. 仅改 DOM 结构与 5 行 CSS；发送、附件上传、历史替换、Esc/遮罩/收起交互不变。

## 文件

| 文件 | 说明 |
|---|---|
| `before-collapsed-390.png` | **Before**（`origin/main` @ `fdf18c3`）；390×844 收起态，用作布局对照 |
| `after-collapsed-390.png` | **After**；同一用例收起态：输入卡 `x=12 y=426 366×128`、输入框 `x=13 y=427 364×84`、标题 `y=382 h=44`、开始按钮 `x=16 y=570 358×52`，与 Before 完全一致 |
| `before-frosted-ios-sim-390.png` | **Before** + iOS 层叠上下文模拟（`.scroll{transform:translateZ(0)}`）点「全屏」后：只有毛玻璃遮罩，编辑层被压在下面（中心点命中 `#new-composer-scrim`） |
| `after-fullscreen-ios-sim-390.png` | **After** + 同一模拟：全屏编辑层正常出现（`390×822 @ y=22`，中心点命中 `#new-input`） |
| `after-fullscreen-390.png` | **After** 正常 390×844 全屏（浅色） |
| `after-collapsed-short-390x420.png` | **After**；390×420（键盘高度）收起态：选项区可滚（`clientHeight 151 / scrollHeight 369`），输入卡与开始按钮完整可见（`start.bottom=404`） |
| `after-fullscreen-short-390x420.png` | **After**；390×420 全屏：展开层 `390×398 @ y=22`，输入区 `h=231`，开始按钮 `bottom=410` |

## 方法

- 本机 Chromium（`puppeteer-core` 驱动系统 Chrome）+ `ws` stub 宿主；390×844 DPR 2、浅色为主，另测 1440×900 深色；390×420 模拟键盘高度。另用 Playwright WebKit（桌面）带同一层叠模拟复核：全屏层居中命中 `#new-input`、矩形 `390×822 @ y=22`、零报错。
- **Before** = `git archive origin/main web`（当前主线 `fdf18c3`）；**After** = 本 PR `web/`。两侧使用同一 stub、同一段输入文字与同一模拟样式；截图数据均为合成内容（`project` / `Stub 1`）。

## 验证（24/24 项浏览器检查通过，零 pageerror）

| 场景 | Before (`fdf18c3`) | After（本 PR） |
|---|---|---|
| iOS 层叠模拟下点「全屏」 | 中心命中 `#new-composer-scrim`，编辑层在遮罩下（`390×765 @ y=79`，仍在 `.scroll` 内） | 中心命中 `#new-input`，展开层 `390×822 @ y=22`，输入区 `h=655`，开始按钮 `bottom=834` |
| 收起态布局（390×844） | 输入卡 `12,426 366×128` / 标题 `y=382 h=44` / 开始按钮 `16,570 358×52` | 与 Before 完全一致 |
| 全屏交互 | — | 触屏展开 / 收起、Esc、遮罩点按、焦点进出、字数、展开态输入均正常 |
| 390×420 矮屏 / 键盘高度 | — | 收起：dock `y=208 h=212`、开始按钮 `bottom=404`、选项区可滚；全屏：`390×398`、输入区 `h=231`、开始按钮 `bottom=410` |
| 1440×900 | — | 收起卡片 `756px` 居中；全屏 `1440×878`、输入区 `h=711`，层在遮罩上 |
| 深色 + 层叠模拟 | — | 全屏 `390×822 @ y=22`，层顶为 `#new-input` |
| 原有功能回归 | — | 图片+文件上传/首条 prompt 仍为 `text,image,file`，上传字节与原文件一致；上传失败留页重试复用会话；创建后 Back 回首页（历史 3→3）；对话页 composer 展开仍正常（`390×822 @ y=22`，顶为 `#chat-input`） |

- `node --check web/app.js`、`node test/smoke.mjs` 通过。

## 限制

- 未在真机 iPhone 上复采；iOS 特有行为用「给同一滚动容器强制层叠/包含块」在 Chromium 与 Playwright WebKit 中复现与验证。修复本身是把展开层移出滚动容器（与一直正常的对话 composer 同构），不依赖任何 iOS 私有行为。
- 桌面 Chromium / WebKit 不注入模拟时复现不出该问题（`-webkit-overflow-scrolling: touch` 在桌面 WebKit 不生效），所以 Before 截图必然带模拟样式；已在图注与验证表中注明。
- 390×420 为缩小视口模拟键盘高度，非真机安全区/键盘动画复采。
