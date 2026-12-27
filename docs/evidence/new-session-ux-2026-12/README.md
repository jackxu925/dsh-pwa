# 新会话页：输入框全屏、图片 / 文件附件、创建后返回首页 · Before / After

用户反馈（2026-12-27，飞书）：

1. 新开始一个对话，那个页面的体验不是很好，那个对话框太小了，能不能直接就可以全屏？
2. 现在也不能上传图片和文件等。
3. 创好了以后返回会留到之前的那个新创建的空白的页面，这时候我觉得返回应该是返回首页。

## 结论

- **Before**（基线 `origin/main` @ `ec58662`）：新会话页只有一个 90px 高的 `contenteditable` 输入框——没有附件入口（页面里不存在文件输入框），也没有展开/全屏入口；新建会话用 `location.hash = '#/s/<id>'` 压入历史，浏览器/系统返回会回到 `#/new`（输入已被清空的空白新建页）。实测：新建后 `history.length` 3→4，返回后 `#/new` 仍为激活视图。
- **After**（本分支 / PR #45，`web/` 的新会话改动；截图采自该实现）：
  - **全屏输入**：输入框改成带工具条的卡片（＋添加图片/文件、全屏）；点「全屏」把同一 contenteditable 展开成与对话 composer 同款的近全屏编辑层（顶栏「收起 / 新会话 / 字数」、遮罩、Esc、焦点进出；附件条与「开始会话」常驻底部）。收起/展开不丢文字或附件。
  - **图片 / 文件附件**：图片沿用对话 composer 的压缩管线，随首条 `session/prompt` 作为 image block 发送；原始文件（PDF / Office / 文本 / HEIC 等，不设 `accept` 过滤）先留在草稿，点「开始会话」后先建会话，再走宿主流式路由 `POST /api/session/uploadFileBinary?sessionId=…&name=…` 上传拿到 `receiptId`，随后以 `{type:'file', receiptId}` 随首条 prompt 发出。草稿条可移除；上传中显示进度，失败留在新建页并标红「上传失败 · 再试会重传」，重试复用已建会话、跳过已上传成功的文件；上传中取消/换目标会 abort 上传并作废在途开始流程。气泡与历史快照支持 file block，渲染为文件名/扩展名/大小的只读文件卡。
  - **返回首页**：创建成功用 `location.replace('#/s/<id>')` 替换 `#/new` 历史条目；浏览器/系统返回落回首页（`/m/`，由 app 视作 `#/`），不再出现空白新建页。实测 `history.length` 3→3，返回后首页列表激活、无残留 `#/new` 条目。

## 文件

| 文件 | 说明 |
|---|---|
| `before-new-390.png` | **Before**，`origin/main` @ `ec58662`；新会话页输入同样一段文字：90px 输入框，没有附件/全屏入口 |
| `after-new-390.png` | **After**，本分支；同一用例：输入卡片带 ＋、提示与「全屏」，草稿条里有 1 张图片 + 1 个 PDF 文件卡 |
| `after-expanded-390.png` | **After**，浅色 390×844；点「全屏」后的编辑层：390×822（距顶 22），编辑区 585px，顶栏收起/字数，附件条与「开始会话」常驻 |
| `after-expanded-390-dark.png` | **After**，深色 390×844；同一全屏状态 |
| `after-new-390-dark.png` | **After**，深色 390×844；收起态（附件草稿条可见） |
| `after-chat-390.png` | **After**；点「开始会话」后进入新会话：首条消息同时带文本、图片与文件卡（`季度报告.pdf · 2.0 KB`），随后为助手回复 |
| `after-upload-failed-390.png` | **After**；模拟上传失败：留在新建页，文件卡标红「上传失败 · 再试会重传」，会话已建但尚未跳转 |
| `after-history-files-390.png` | **After**；从 follow 快照加载的历史消息：持久化的 file block + image block（无乐观草稿）正确渲染为文件卡 + 图片 |
| `after-expanded-320.png` | **After**；320×568 小屏全屏：编辑区 379px，开始按钮完整可见（键盘高度 420 下也保持可见） |
| `after-expanded-1440.png` | **After**；1440×900 桌面全屏：1440×878，编辑区 711px |

## 方法

- 运行环境：本机 Chromium（`puppeteer-core` 驱动系统 Chrome），390×844 / DPR 2 / 浅色为主（`prefers-color-scheme`），另采深色、320×568、1440×900；无头模式。
- 宿主：本地 stub 服务复刻 PWA 使用的 `/api` 一元 RPC（`session/list`、`session/create`、`session/selectModel`、`session/prompt`、`session/attachment` 等）与 `/api/remote.mux` 逻辑流（`session/follow` 快照/事件），以及宿主的原始字节上传路由 `POST /api/session/uploadFileBinary`（返回与 `dsh-client-file-upload` 相同的 `{ok:true,value:{receiptId,file:{attachmentId,name,bytes}}}`）。prompt 准入按宿主 `dsh-api-session-controller` 的约定校验并消费 receipt，再把 `{type:'file', attachment:{…}}` 写进 `user/message` 事件。
- **Before** = `git archive origin/main web` 的静态文件（`ec58662`）；**After** = 本分支 `web/`。同一套 stub、同一视口、同一主题；两张 390×844 主图输入完全相同的一段话，附件区是 After 新增状态（Before 页面没有该控件）。
- 截图中的工作区、会话、文件名与消息均为合成测试数据（`项目` / `Stub 1` / `季度报告.pdf` / `截图样例.png` / `历史合同.docx`），不对应真实会话或私有文件。

## 验证（真实 `web/app.js` + stub 宿主，40/40 通过，零 pageerror）

| 场景 | Before (`origin/main` @ `ec58662`) | After（本分支） |
|---|---|---|
| 新会话页控件 | 无附件按钮/文件输入框/展开按钮/顶栏（`inputHeight=90`） | `添加图片或文件` 按钮 + 无 `accept` 限制的多选文件输入 + `全屏编辑首条消息` 按钮 + 字数 |
| 输入全屏 390×844 | 不存在 | wrap `x=0 y=22 w=390 h=822`，input `h=585`，开始按钮 `bottom=834`，顶栏 `display:flex`，焦点在输入框，遮罩 opacity 1；收起键/触屏点按、Esc、遮罩点按均能收起并把焦点还给全屏键 |
| 全屏 320×568 / 键盘高度 420 / 1440×900 | — | 320×568：wrap `320×546`，input `h=379`；视口缩到 420：input `h=231`、开始按钮 `bottom=410`；1440：wrap `1440×878`、input `h=711`；收起态宽屏卡片 `756px` 居中 |
| 草稿与附件 | 只有文字 | 图片压缩后入草稿（可移除、可重新添加）；PDF 文件卡显示 `PDF · 2.0 KB`；切换全屏/收起后文本（23 字）与附件原样保留 |
| 开始（文本+图片+文件） | 仅文本 `session/prompt` | `session/create` 1 次 → 文件上传 1 次（请求 2035 字节、文件名与原文件逐字节一致）→ `session/prompt` content = `text` + `image` + `file:{receiptId}`（stub 按宿主语义消费 receipt） |
| 创建后的返回 | 历史 3→4；返回后 `#/new`（newActive=true） | 历史 3→3（replace）；返回后落回首页（`hash=''`，由 app 视作 `#/`；列表激活），无残留 `#/new`；纯文本创建与重试后创建同样返回首页 |
| 纯文件首条消息 | — | prompt content 仅 `file`；聊天页显示文件卡 + 助手回复；返回首页 |
| 上传失败 / 重试 | — | 第 1 次点击：建 1 个会话、上传失败 → 留在 `#/new`，文件卡「上传失败 · 再试会重传」，按钮恢复「开始会话」；第 2 次点击：不再新建会话（creates 仍 1）、只重传失败文件、随后跳转并带 file prompt |
| 上传中取消 | — | 点击「取消」后立即回首页；等待 1.3s（超过 900ms 模拟上传延迟）仍在首页，无延迟跳转 |
| 历史快照里的附件块 | — | 无乐观状态直接打开会话：`历史合同.docx · 120.6 KB · DOC` 文件卡 + 通过 `session/attachment` 加载的图片均渲染，助手回复正常 |
| 检查 | — | `node --check web/app.js`、`node test/smoke.mjs`（routes / media / voice / search / diag）通过；40/40 浏览器检查通过；零 pageerror |

## 限制

- 这是 stub 宿主上的真实前端截图与交互验证，不是对真实 DSH 宿主或 iPhone WebKit 的复采；上传路由、receipt 生命周期与 `session/prompt` 的 file part 语义均按本机安装的 `@deepseek-ai/dsh-client-file-upload` 与 `dsh-api-session-controller` 源码对齐（真实宿主版本 `0.2.1-rc.5`）。若宿主版本过旧没有 `/api/session/uploadFileBinary`，上传会停在新建页并提示「当前宿主不支持上传文件，请升级 DSH」，文字/图片仍可正常开始会话。
- 文件附件在气泡里是只读文件卡（名称/扩展名/大小）：当前宿主只暴露图片附件的读取 RPC（`session/attachment`），客户端拿不到原始文件字节，所以不提供点开/下载。
- 未在真机 iOS 上复采键盘弹起/收起与安全区手感；键盘高度用缩小视口模拟。
