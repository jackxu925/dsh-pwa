# 最近活跃会话列表日期分组重复 / 顺序错乱 · Before / After

用户反馈（2027-01-02，飞书）：DSH PWA 的「最近活跃」对话列表日期显示有问题，依次出现「置顶、今天、昨天、近 7 天、更早」，之后又出现一个「今天」。

## 结论

- **根因**：`renderList` 的 `visible` 直接遍历 `S.sessions`，其中除 `session/list` 当前页拉回来的会话外，还可能有只由 `session/control` 投影基线（或深链打开、follow 等路径）创建的占位会话——`sess()` 默认 `updatedAt: 0`，而投影基线带来的 `title` 让它们通过了 `!s.blank || s.running || s.title || s.createdHere` 的可见过滤。列表按 `updatedAt` 降序排序，这些 0 时间戳会话被排在最末（「更早」之后）；旧 `listDayKey()` 却把 `!ts` 判成 `today`，于是列表末尾又生成了一个「今天」日期头。
- **修复**（本分支）：
  1. 新增 `listTs()` 统一归一化时间戳（缺失 / 非数值 / 非正数 → `0`），排序与日期分组共用同一口径；
  2. `listDayKey()` 对 0 返回 `older`（「更早」），不再算「今天」；
  3. 时间视图改为按固定顺序 `today → yesterday → week → older` 逐桶输出，同一 key 只输出一个日期头，日期头不会重复或倒序。
- 仅改 `web/app.js`（日期分组与排序口径），无样式、接口或交互改动。

## 文件

| 文件 | 说明 |
|---|---|
| `before-390x1200.png` | **Before**（`origin/main` @ `c3288b0`）：日期头依次为 置顶 / 今天 / 昨天 / 近 7 天 / 更早 / **今天**，末尾「今天」里是没有时间戳的占位会话「早先的运维排查」 |
| `after-390x1200.png` | **After**（本分支）：同一场景、同一数据，日期头为 置顶 / 今天 / 昨天 / 近 7 天 / **更早**，占位会话归入「更早」，无第二个「今天」 |

## 方法

- 运行环境：本机系统 Chrome（`puppeteer-core` 无头驱动），390×1200、DPR 2、移动端视口、浅色主题（`prefers-color-scheme: light` + `localStorage['dsh-pwa-theme']=light`），列表模式固定为「最近活跃」（`dshm-list-mode=time`）。
- 宿主：本地 stub 复刻 `POST /api/session/list` 与 `/api/remote.mux`（`session/control`、`$events`、`workspace/follow`）。`session/list` 当前页返回 6 个合成会话：置顶 1、今天 2、昨天 1、近 7 天 1、更早 1；另有一个只存在于 `session/control` 投影基线、不在 `session/list` 当前页里的占位会话（无 `updatedAt`，与真实宿主当前页之外但仍在内存/投影里的会话等价）。置顶偏好按真实实现写入 `localStorage['dshm-pinned']`。
- **Before** = `git archive origin/main web`（`c3288b0`）；**After** = 本 PR 的 `web/`。两侧使用同一 stub、同一会话数据、同一视口与主题；截图内容均为合成数据，不含真实会话。
- 同一场景另在 390×844 复核：页面无报错、日期头序列一致。

## 验证

| 场景 | Before（`c3288b0`） | After（本 PR） |
|---|---|---|
| 日期头序列 | 置顶 → 今天 → 昨天 → 近 7 天 → 更早 → **今天** | 置顶 → 今天 → 昨天 → 近 7 天 → 更早 |
| 占位会话「早先的运维排查」 | 位于末尾重复的「今天」下 | 位于「更早」下 |
| 各日期头卡片归属 | 今天：整理会议要点、今天的发布检查；昨天：昨天的模型对比；近 7 天：本周的测试记录；更早：上月的目录整理 | 与 Before 相同（更早额外包含占位会话） |
| 390×844 / 390×1200 | 复现上述重复「今天」 | 无重复、顺序固定 |

- 零 `pageerror` / console error；`node --check web/app.js`、`node test/smoke.mjs` 通过。

## 限制

- 截图来自 stub 宿主的真实前端页面，未连接真实 DSH 实例或真机 iPhone 复采；真实宿主的 `session/list` 条目本身总带 `updatedAt`（`max(createdAt, lastPromptAt)`），触发重复分组的是客户端从 control 投影/深链建立、没有时间戳的占位会话，本场景按同一路径（control 投影基线带 `title`、`session/list` 当前页不含该会话）复现。
- 「加载更早」分页仍会把这些只存在于内存中的占位会话保留在「更早」末尾（时间戳为空），等对应页加载后原地补全时间与摘要；本次只修正用户反馈的日期分组与顺序问题。
