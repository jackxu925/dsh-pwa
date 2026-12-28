<img width="1200" height="630" alt="og-image" src="assets/og-image.png" />

# dsh-pwa

[English](README.md) | 中文

**把 DeepSeek Harness 装进口袋。** 为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）打造的手机优先 PWA：挂在 `dsh web` 服务的 `/m` 路径下 —— 从流式对话、审批提问，到提醒中心、交付物文件、全文搜索，桌面端日常要管的事，手机上都能办。手机上零安装：用 Safari/Chrome 打开 → *分享 → 添加到主屏幕* → 全屏 App。iOS 和 Android 都能用。

[![npm version](https://img.shields.io/npm/v/dsh-pwa)](https://www.npmjs.com/package/dsh-pwa)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![PWA ready](https://img.shields.io/badge/PWA-ready-brightgreen)](web/manifest.webmanifest)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

![手机上的 dsh-pwa 会话列表与对话](assets/screenshot-sessions.png)

## 为什么是 PWA，而不是原生 App？

| | **dsh-pwa** | saya-ch/dsh-mobile | 官方 web UI + Tailscale |
|---|---|---|---|
| 形态 | PWA，手机零安装 | 安卓原生 App + 插件 | 桌面优先的网页 UI |
| iOS | ✅（Safari → 添加到主屏幕） | ❌（仅安卓） | ✅（浏览器打开） |
| 安卓 | ✅ | ✅ | ✅ |
| 远程访问 | 沿用 `dsh web`（局域网 / Tailscale / 任意反向代理） | 内建：局域网、Tailscale Funnel、cpolar、cloudflared、FRP | 手动 `tailscale serve` |
| 推送通知 | ❌（iOS PWA 限制） | ✅（安卓系统通知） | ❌ |
| 安全模型 | 同源 + dsh `trusted-host` 信任围栏 | 证书固定 + 设备配对 | `trusted-host` 信任围栏 |
| 维护面 | 只有静态文件 —— 和桌面 GUI 用同一套 `/api` | 原生 App + 插件都要维护 | 无（官方 UI） |

如果你要安卓系统通知和证书固定的设备配对，去看 [saya-ch/dsh-mobile](https://github.com/saya-ch/dsh-mobile)。如果你要**最轻、iOS 安卓通吃、手机上什么都不用装**的方案，就是这里。

## 功能

- 🎛 **三态交互模式（文字 | 朗读 | 语音）**：顶栏一个「图标 + 当前模式名」小胶囊，点开三选——平时只占一个按钮位、不铺开抢注意力。**朗读模式**＝键盘输入 + 每轮结束自动播报：回复照常渲染原文，声音走的是宿主 LLM 改写的口语稿（列表念序号、表格转述要点、代码只讲用途、数字按念法改写），浮播报条只有 播放暂停 / 语速 / 停止，播完停驻「播报完成」点 ▶ 即重听；⋯ 菜单里「查看朗读稿」可对照屏幕原文与实际播报稿。**语音模式（对讲机）**＝按住说话、松手发送、上滑取消、播报中按住打断、轻点暂停。两种播报共用同一条管线（改写 → 云端合成并行预取、零缝隙连播、加速不变音色；无 key 时降级系统语音）。语音模式另有**整屏状态色**：录音红 / 识别紫 / 思考琥珀 / 播报蓝。录音链路带抗风噪处理（100Hz 高通 + 自动电平归一），上限 2 分钟到点自动发送，识别失败音频保留、轻点即重试；连接抖动/重连只重绘时间线，不会把上一段回复再播一遍。
- 📋 **会话列表**：最后消息摘要（运行中的卡片直接显示并持续刷新 Agent 本轮最新回复，没文字时显示「正在思考…」）、未读点、按日期分组、工作区分组、下拉刷新、"待办"筛选（待审批 / 待回答）、每张卡片右侧 ⋯ 菜单里的置顶 / 取消置顶 / 重命名（卡片内联编辑，不弹二级面板）/ 分叉 / 归档
- 👀 **长按会话预览**：在首页按住任意会话卡 0.38 秒，卡片从原位展开到接近满屏，直接看到最近 8 条文字消息（运行中实时刷新）；保持按住上滑打开会话、下滑关闭预览（只关预览，不会归档——归档走 ⋯ 菜单），中间松手取消；轻点仍然直接打开
- 👥 **Agent 团队与子会话**：Lead 会话卡带团队信号（成员 / 运行中 / 任务进度），会话内团队条打开只读成员名单 + 任务板（含写入范围重叠提示）；任何有上级或直接子会话的会话，顶部常驻一条紧凑的相关会话条：上级钉在左边，子会话头像带状态点并汇总当前状态（运行中 / 待处理 / 只读 / 上级离线 / 空闲），点按整条打开纵向的相关会话列表，逐项查看并切换；会话页不出现横向滑动，子会话也不再藏在 ⋯ 菜单里。成员子会话同样保留谱系与真实模式（可继续 / 一次性），队友消息以团队气泡落在对话流里；不新增首页分区。一次性子会话、以及直接上级离线的可继续子会话保持只读，并给出一键回到上级的入口
- 🗂 **会话信息菜单**：⋯ 菜单顶部显示会话标题、Session ID 与工作路径，后两者点按即可复制；设置按「对话 / 内容 / 管理」分组，图标 + 分隔线更易扫读
- 🔎 **全局搜索**：标题/路径本地筛 + 手机端消息内容索引（按字面子串命中，中文不用分词——`旺佳旺` 能搜到 `海口万达旺佳旺超市`），命中词高亮、直达会话；输入框内 ✕ 一键清空（焦点留在输入框，Esc 同效），有输入时显示范围摘要「标题/路径 N · 消息内容 M」，所有来源都无命中才出一块轻量空态；索引建立中也会先出增量结果
- 💬 **流式对话**：乐观上屏、按天分隔、时间戳、代码块一键复制、图片全屏查看；发送双模式——运行中默认排队、长按插话，排队消息可编辑 / 转插话 / 删除；AI 回复中且输入框为空时发送键呈禁用态，有文字 / 图片 / 引用立即可用；发送后输入框立即清空（输入法提交回声也会再清一次）；输入区可展开为横向铺满的近全屏编辑器，收起键在顶栏
- ✂️ **选区片段引用**：在任意消息（用户 / 助手 / 工具输出 / 团队消息）里框选一段文字，选区旁出现「引用」入口；被引用的片段在原文里高亮并挂编号小气泡，点气泡即可查看/修改注解或删除这条引用；输入区上沿显示引用条数与原文总字数（≤12 条，原文过长会提醒），可与整段 ❝ 引用、工具调用引用混排；发送后气泡里的多条引用默认折叠，点开可看全文和注解。浮钮固定避开 iOS 系统「拷贝 / 查询 / 翻译」菜单
- ✅ 审批、❓ Agent 提问做成可点卡片（危险命令红色二次确认）
- 📦 **交付物与工作区文件**：agent `present` 交付的文件在时间线成卡（图片/视频内联预览、文本直读），一键分享/AirDrop、在 Mac 上打开；⋯ 菜单可浏览整个工作区目录、看本轮改动
- ⏰ **提醒中心**：首页第三档 tab 就地列出 agent 建的全部定时提醒——人话时间、下次倒计时、送达记录；详情可删、可跳回原会话让 agent 改时间
- 👍👎 **消息评价**：对任意助手消息点赞/点踩（再点撤销），与桌面端反馈库实时互通
- 🧠 **上下文透明**：轮级统计（时长 / TTFT / 解码速度 / token）、思考过程抽屉、朗读/语音播报（改写口语稿）、**压缩标记**（上下文浓缩为摘要时时间线有交代，点开看全文）
- 🎯 **目标（Goal）管理**：横幅 + 操作面板（暂停 / 继续 / 编辑 / 删除）+ 时间线标记
- 🖼️ **图片**：发送——拍照 / 相册 / 剪贴板粘贴，自动按模型限制压缩；接收——多图消息按数量换版式（1 张原比例 / 2 张并排 / 3 张上大下两小 / 4 张起 2×2 网格，第 5 张起显示 +N），点开进入画廊：滑动 / 箭头翻页、双击或按钮缩放平移、系统分享 / 保存
- 🔐 **应用内续登**：登录过期时粘贴 `dsh web` 启动链接即可在 App 内直接恢复（绕开 iOS 主屏 App 与 Safari 的 cookie 罐隔离，无需删 App 重装）；宿主热重载瞬间返回的 401 不会被误判成过期——先复核再提示，连接恢复后横幅自动消失
- ➕ **新建会话**：可选 Agent 预设；首条消息输入框可全屏编辑，并支持上传图片与原始文件（图片随首条消息发送，文件先挂到新建的会话上传再随首条消息发出）；创建成功后替换掉「新会话」历史条目，系统 / 浏览器返回直接回首页
- 📳 触感反馈、深浅色主题、按会话自动存草稿、连接状态 pill + 手动重连
- ⚙️ 桌面端自动多出 *设置 → 手机端* 入口，显示手机访问地址 + 一键复制（不用在手机键盘上敲 URL）

完整 UX 审计过程在 [docs/AUDIT.md](docs/AUDIT.md) —— 175 项，全部修复，每项都写了根因。

## 快速开始

前置：已安装桌面版 DSH（`dsh` CLI 可用）。

**1.** 建一个（或复用你现有的）web profile，`~/.dsh/profiles/web/package.json`：

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-pwa": "latest"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-pwa"
      ]
    }
  }
}
```

> 还没发 npm 的话，把依赖换成 `"dsh-pwa": "github:jackxu925/dsh-pwa"`。

**2.** 安装并启动（手机从外部访问时，把你的访问域名加进信任围栏）：

```bash
cd ~/.dsh/profiles/web && npm install
dsh --profile web --host 0.0.0.0 --port 3080 --trusted-host <你的访问域名>
```

**3.** 手机浏览器打开 `http://<主机地址>:3080/m/` → *分享 → 添加到主屏幕*，即为全屏 PWA。
   - 同一局域网/Wi-Fi：`<主机地址>` 填服务器的内网 IP。
   - 出门在外：用 [Tailscale](https://tailscale.com)——第 2 步的 `--trusted-host` 里加上你的 Tailscale 主机名（服务器和手机都要装 Tailscale 并登录同一账号），然后手机打开 `http://<Tailscale主机名>:3080/m/`。

以后升级：`npm update dsh-pwa` 后重启 `dsh web` 即可。本插件挂载静态页面，并新增一个鉴权流式路由用于大体积交付物；协议层仍复用 DSH 自带的 `/api`，跟着你的 DSH 版本走（developer preview 的注意事项见下方 FAQ）。

> **语音模式前置**：语音识别/合成走 DeepSeek 的 `tools/asr` / `tools/tts`。宿主会从环境变量 `DEEPSEEK_API_KEY` 或 DSH 凭证库（`~/.dsh/.credentials.yaml`）解析密钥——配一次即可，`/api/pwa.asr|tts` 路由自带鉴权，手机上零配置。口语稿改写使用宿主当前路由到的模型。

> **全局搜索索引**：手机端自带字面内容索引，首次使用时从会话历史建立，之后只重读有变化的会话，因此不依赖宿主的 `session-query-sqlite` 全文索引（`openAt` 可以保持 `never`）。这是有意的：宿主后端用 FTS5 `unicode61` 分词，中文整段是一个 token，搜不到子串；冷启动建索引时只要有会话在写就永远不收敛。索引缓存位于 `~/.dsh/cache/dsh-pwa-search.json`，删掉即强制重建。只索引用户/助手消息正文，不含工具输出；`~/.dsh/state` 下的内部 agent/工单工作区在任务运行时会持续写入，故意跳过。

## 原理

- 服务端只做一件事：把 `web/` 下的静态页面挂到 `/m`（`lib/routes.js`，自愈式挂载）。
- 页面直接调用 DSH 自己的 `/api` —— 和桌面 GUI 完全相同的协议（`POST /api/<ns>/<method>`、`POST /api/respond`、`ws://…/api/events.mux` 下行帧）。零业务逻辑重复。
- 天然支持 Tailscale：沿用现有的 `trusted-host` 信任围栏。
- 连接诊断：页面把传输层元数据（WebSocket close code/原因、在线时长、前后台、网络类型、重连次数）批量上报到 `/api/pwa.diag`；插件把 NDJSON 写到 `$DSH_HOME/state/dsh-pwa-diag.ndjson`，同时记录 `/api/remote.mux` 的连接建立/关闭。只记传输元数据，不记消息内容；删掉该文件即可清空。

改 `web/` 下任何文件后刷新页面即可（静态文件按请求读取，无需重启）。

## 截图

| 会话列表 | 对话 |
|---|---|
| ![会话列表](assets/screenshot-sessions.png) | ![对话](assets/screenshot-chat.png) |

| 语音模式：顶栏「文字 \| 语音」切换 + 按住说话 | 状态色：录音 / 识别 / 思考 / 播报 |
|---|---|
| ![语音模式切换](assets/screenshot-voice-switch.png) | ![语音状态色](assets/screenshot-voice-states.png) |

## 路线图

适合贡献者的下一步（来自 [docs/AUDIT.md](docs/AUDIT.md) "仍需协议/服务端配合"一节）：

- [x] 排队消息的取消 / 编辑（`session/updateQueue`）
- [x] 移动端会话管理：重命名 / 分叉 / 归档
- [ ] `session/list` 携带末条消息预览与未读计数（服务端）
- [ ] Web Push：后台时审批 / 提问的系统级通知（经 `tailscale serve` 的 https 前提已就绪）
- [ ] Service Worker 离线壳

完整清单：[docs/ROADMAP.md](docs/ROADMAP.md)。看中哪个就提 PR —— 先看 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 参与贡献

原生 JS，无构建步骤，无框架。`web/` 是 App 本体，`lib/` 负责挂载，`client/` 给桌面端注入设置入口。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。欢迎 PR，尤其欢迎认领上面路线图里的项。

## FAQ

**iPhone 能用吗？** 能 —— 这就是它存在的理由。Safari → 分享 → 添加到主屏幕。

**手机上要装东西吗？** 不用，就是个网页。

**暴露出去安全吗？** 和 `dsh web` 本身同样的威胁模型：能访问到这个 URL 的人（你的 tailnet / 局域网）就能操作你的 agent。请放在可信网络里，不要挂到公网。

**离线能用吗？** 不能 —— 需要实时连到你的 `dsh` 服务。

**登录过期怎么办？** 页面会弹「重新登录」：把 Mac 上 `dsh web` 打印的启动链接（或裸 token）粘进去，App 内直接换新登录，不用删 App 重装。

**DSH 升级会挂掉它吗？** 页面和桌面 GUI 用同一套 `/api`，插件本身不带任何协议逻辑，所以它跟着你的 DSH 版本走。但 DSH 还在 developer preview，API 有可能出现 breaking change，到时候插件也要跟着更新。

## License

MIT — 见 [LICENSE](LICENSE)。
