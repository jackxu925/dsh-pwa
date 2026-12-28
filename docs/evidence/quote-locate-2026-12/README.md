# 引用「定位」位置不准确 · 修复前后对照

390×844、DPR 2、移动端触屏模拟；合成 60+ 段长助手消息（单条消息约 5000px 高）。
同样在第 50 段选中片段「四十二」，添加注解并保存后回到对话底部，再点输入区上方引用总览条右侧的「定位」。

| 文件 | 表现 |
|---|---|
| `before-locate.png` | 修复前（`5d32545` 的 `web/app.js`）：点定位后停在第 28–35 段，引用的第 50 段片段根本不在可视区内。 |
| `after-locate.png` | 修复后：点定位后第 50 段的「四十二」带高亮与编号气泡恰好居中显示在可视区中间。 |

## 根因与修复点

1. **滚动目标错了**：原 `jumpToFirstQuote` 对整条 `[data-qk]` 消息外框做 `scrollIntoView({block:'center', behavior:'smooth'})`。长消息有几千像素高，外框居中后引用片段还在屏幕外一两屏；且只闪了 `root` 里第一个气泡而非当前引用对应的气泡。现在改为在该引用自身的首个 `mark.qhl` / `.qbdg` 上做 `#chat-scroll` 内居中。
2. **定位被抢回半路或底部**：`smooth` 动画会被运行期约 80ms 一次的 `renderChat` 重建截断；动画初期 `s.follow` 仍为 `true`（离底 <120px 时不会自动置 false）时 `scrollBottom` 会直接拉回底部；键盘收起动画改变 `clientHeight` 也会让居中算偏。现在跳转前先 `s.follow = false` 并 blur 活动输入框，瞬时写 `scrollTop`，并在 60/160/320/560ms 补算几帧（用户一旦手动滑动立即交还滚动权）。
3. **Element 容器边界锚点偏移失真**：`range.startContainer` 是 `<p>` 等元素节点（跨段/长按选区常见）时，旧 `TreeWalker` 只匹配 Text 节点导致 `start` 为 null，退化到 `indexOf` 永远命中第一处同名文本。现在用 `Range` 片段 `cloneContents().textContent.length` 计算精确字符偏移与出现序号。
4. **重叠引用/折叠容器/未加载历史漏定位**：
   - `surroundContents` 遇到已有 `<mark>` 部分重叠会抛 `InvalidStateError` 被静默吞掉，改为对单个 Text 节点先截右尾再切左界后包裹，清理时 `normalize()` 合并文本节点；
   - 折叠的 `.tool-run` / `.tool-card` 选区定位前自动展开；
   - 消息不在当前已加载窗口时自动向前翻页（含 gap 补齐）加载后再定位，找不到才给出明确提示。

## 复现与回归

本地浏览器回归脚本（放在 git 忽略的本地 `verify/quote-locate.cjs`，依赖 `verify/node_modules/puppeteer-core` 与本机 Chrome）实测覆盖：长消息定位居中、定位期间 50ms 级 `renderChat` 重建 + 模拟键盘高度变化、Element 边界重复短词锚点、重叠引用高亮覆盖完整度、折叠工具组展开定位、未加载历史自动翻页定位；全部断言通过、零 pageerror。
