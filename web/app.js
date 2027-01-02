/* DSH PWA — phone-native surface.
 * Talks to the harness's own /api (same origin, same trust fence as the
 * desktop GUI), 0.1.2+ Typert gateway protocol:
 *   - unary RPC: POST /api/<ns>/<method>, envelope {args:{request|_request|…}}
 *   - one multiplexed WebSocket /api/remote.mux with logical streams:
 *       session/control (queue/jobs/projection broadcasts, global)
 *       session/follow  (per-session events + assistant streaming)
 *       $events         (api-session/* notifications + approval/question
 *                        waterfalls, answered via POST /api/$events/result)
 * Vanilla JS, no build step, no dependencies.
 */
(function () {
'use strict'

/* ================= 工具函数 ================= */
const $ = (sel, root) => (root || document).querySelector(sel)
const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined && text !== null) e.textContent = text
  return e
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const uuid = () => crypto.randomUUID ? crypto.randomUUID() :
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16)
  })
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch (e) { return undefined } }
const vibrate = (ms) => { try { if (navigator.vibrate) navigator.vibrate(ms) } catch (e) {} }
/* 语义按钮化：div/span 控件补 role=button + tabindex，键盘走全局 Enter/Space 派发 */
function btnize(node, fn) {
  if (!node) return node
  node.setAttribute('role', 'button')
  node.setAttribute('tabindex', '0')
  if (fn) node.onclick = fn
  return node
}
/* 键盘弹起时点输入区附近的按钮：touchend 后 iOS 先收键盘（#app 高度复原、按钮位移），
   浏览器随即将合成的 click 判定为「点到了别处」直接丢弃 —— 表现就是第一次点没反应、要点两次。
   这里统一改为 touchend 就执行动作（手指没滑动才算点按），并吃掉随后的合成 click；
   鼠标/键盘触发仍走 click 路径。 */
function onTap(node, fn) {
  if (!node) return
  let sx = 0, sy = 0, moved = false, touchAt = 0
  node.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY; moved = false
  }, { passive: true })
  node.addEventListener('touchmove', (e) => {
    const t = e.touches[0]
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) moved = true
  }, { passive: true })
  node.addEventListener('touchcancel', () => { moved = true }, { passive: true })
  node.addEventListener('touchend', (e) => {
    if (moved) return
    touchAt = Date.now()
    if (e.cancelable) e.preventDefault()  // 吞掉合成 click，防止与这里重复触发
    fn(e)
  }, { passive: false })
  node.addEventListener('click', (e) => { if (Date.now() - touchAt > 500) fn(e) })
}
/* 复制文本：clipboard API 在非安全上下文（http over Tailscale）不可用，降级 execCommand */
function copyText(t, done) {
  // done(ok)：汇报真实成败——此前 execCommand 抛错也照样回调，失败同样提示「已复制 ✓」
  const fin = (ok) => { if (done) done(ok) }
  if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t).then(() => fin(true), () => fallbackCopy(t, fin)); return }
  fallbackCopy(t, fin)
}
function fallbackCopy(t, fin) {
  const ta = document.createElement('textarea')
  ta.value = t; ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
  document.body.appendChild(ta); ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch (e) { ok = false }
  ta.remove(); fin(ok)
}

/* ---- 内联 SVG 图标（SF Symbols 风格线性字形；emoji 是"套壳感"来源） ---- */
const SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
const ICONS = {
  chat: SVG_OPEN + '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>',
  bolt: SVG_OPEN + '<path d="M13 2 3 14h7l-1 8 10-12h-7l1-8z"/></svg>',
  plus: SVG_OPEN + '<path d="M12 5v14M5 12h14"/></svg>',
  back: SVG_OPEN + '<path d="m15 18-6-6 6-6"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg>',
  send: SVG_OPEN + '<path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  expand: SVG_OPEN + '<path d="M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6"/></svg>',
  chevDown: SVG_OPEN + '<path d="m6 9 6 6 6-6"/></svg>',
  arrowUp: SVG_OPEN + '<path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  arrowDown: SVG_OPEN + '<path d="M12 5v14M19 12l-7 7-7-7"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>',
  folder: SVG_OPEN + '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>',
  warn: SVG_OPEN + '<path d="M12 3 2.5 20h19L12 3z"/><path d="M12 9.5v5"/><circle cx="12" cy="17.2" r=".5" fill="currentColor"/></svg>',
  ask: SVG_OPEN + '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/><path d="M9.3 9a2.8 2.8 0 0 1 5.5.7c0 1.8-2.3 2.2-2.3 3.8"/><circle cx="12.4" cy="16.6" r=".5" fill="currentColor"/></svg>',
  terminal: SVG_OPEN + '<path d="m4 17 6-5-6-5M12 19h8"/></svg>',
  file: SVG_OPEN + '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z"/><path d="M14 3v6h6"/></svg>',
  pencil: SVG_OPEN + '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>',
  search: SVG_OPEN + '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
  thumb: SVG_OPEN + '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.3a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/>',
  thumbDown: SVG_OPEN + '<path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.7a2 2 0 0 0-2 1.7l-1.4 9a2 2 0 0 0 2 2.3zM17 2h2.7A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.3 2H17"/>',
  todo: SVG_OPEN + '<path d="m3 6 2 2 4-4M3 16l2 2 4-4M13 6h8M13 16h8"/></svg>',
  robot: SVG_OPEN + '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4M8 4h8"/><circle cx="9" cy="13" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="13" r="1" fill="currentColor" stroke="none"/></svg>',
  team: SVG_OPEN + '<circle cx="8" cy="12" r="3"/><circle cx="18" cy="7" r="2"/><circle cx="18" cy="17" r="2"/><path d="M10.6 10.7 16 8.1M10.6 13.3l5.4 2.6"/></svg>',
  globe: SVG_OPEN + '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>',
  wrench: SVG_OPEN + '<path d="M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18l3 3 5.7-5.7a4.5 4.5 0 0 0 6-6L14 13l-3-3 3.7-3.7z"/></svg>',
  trash: SVG_OPEN + '<path d="M4 7h16M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2m3 0-.8 12a2 2 0 0 1-2 1.9H8.8a2 2 0 0 1-2-1.9L6 7"/><path d="M10 11v6M14 11v6"/></svg>',
  quote: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 17h3l2-4V7H5v6h3zm8 0h3l2-4V7h-6v6h3z"/></svg>',
  qlist: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/></svg>',   // 微信式竖排三点（问号图标像帮助文档，弃用）
  fork: SVG_OPEN + '<circle cx="6" cy="5" r="2.2"/><circle cx="18" cy="5" r="2.2"/><circle cx="12" cy="19" r="2.2"/><path d="M6 7.2v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2M12 12.2v4.6"/></svg>',
  archive: SVG_OPEN + '<rect x="3" y="4" width="18" height="4.5" rx="1.5"/><path d="M5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5M10 12.5h4"/></svg>',
  pin: SVG_OPEN + '<path d="M12 17v5M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.7l-1.8-.9A2 2 0 0 1 15 10.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
  sliders: SVG_OPEN + '<path d="M4 8h16M4 16h16"/><circle cx="9" cy="8" r="2.2"/><circle cx="15" cy="16" r="2.2"/></svg>',
  lock: SVG_OPEN + '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  sun: SVG_OPEN + '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/></svg>',
  moon: SVG_OPEN + '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  copy: SVG_OPEN + '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: SVG_OPEN + '<path d="m4.5 12.5 5 5 10-11"/></svg>',
  chev: SVG_OPEN + '<path d="m9 6 6 6-6 6"/></svg>',
  close: SVG_OPEN + '<path d="M6 6l12 12M18 6 6 18"/></svg>',
  share: SVG_OPEN + '<path d="M12 15V4M8.5 7.5 12 4l3.5 3.5M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  download: SVG_OPEN + '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg>',
  zoomIn: SVG_OPEN + '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M8 10.5h5M10.5 8v5"/></svg>',
  zoomOut: SVG_OPEN + '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21M8 10.5h5"/></svg>',
  chart: SVG_OPEN + '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  speaker: SVG_OPEN + '<path d="M3 9.5v5h3.5L12 19V5L6.5 9.5z"/><path d="M15.5 8.8a4.6 4.6 0 0 1 0 6.4M18 6.3a8 8 0 0 1 0 11.4"/>',
  mic: SVG_OPEN + '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  brain: SVG_OPEN + '<path d="M9.5 3a2.5 2.5 0 0 0-2.5 2.5c0 .4.1.7.2 1A3.5 3.5 0 0 0 5 13.5a3.5 3.5 0 0 0 2.2 6.2A2.5 2.5 0 0 0 11 21V5.5A2.5 2.5 0 0 0 9.5 3z"/><path d="M14.5 3a2.5 2.5 0 0 1 2.5 2.5c0 .4-.1.7-.2 1a3.5 3.5 0 0 1 2.2 7A3.5 3.5 0 0 1 16.8 19.7 2.5 2.5 0 0 1 13 21V5.5A2.5 2.5 0 0 1 14.5 3z"/></svg>',
  /* 思考图标（用户选定「打字泡」）：气泡里三颗点，live 时 CSS 驱动波浪 */
  think: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l1.9 5.6 5.6 1.9-5.6 1.9L12 18.5l-1.9-5.6-5.6-1.9 5.6-1.9z"/><path d="M18.5 3l.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9-1.9-.6 1.9-.6z" stroke-width="1.2"/></svg>',
}
const icon = (name, size) => {
  const s = document.createElement('span')
  s.className = 'ic'
  s.style.width = (size || 20) + 'px'
  s.style.height = (size || 20) + 'px'
  s.setAttribute('aria-hidden', 'true')
  s.innerHTML = ICONS[name] || ICONS.wrench
  return s
}

function fmtTime(ts) {
  if (!ts) return ''
  const d = new Date(ts), now = new Date()
  const hm = d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')
  if (d.toDateString() === now.toDateString()) return hm
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return '昨天 ' + hm
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日'
  if (d.getFullYear() !== now.getFullYear()) return d.getFullYear() + '年' + md
  return md + ' ' + hm
}
function dayLabel(ts) {
  const d = new Date(ts), now = new Date()
  if (d.toDateString() === now.toDateString()) return '今天'
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return '昨天'
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日'
  return d.getFullYear() !== now.getFullYear() ? d.getFullYear() + '年' + md : md
}

/* 裸 URL → 可点 <a>（点按拉起系统浏览器）。
 * 跳过 [文字](链接) 语法内的地址（负向后顾）；行内代码里的 URL 也链接化
 *（渲染为可点的等宽链接——用户高频场景）。老浏览器不支持 lookbehind 时降级。
 * 字符类排除 `*`：否则 **http://x** 的收尾 ** 会被吞进 URL，随后的粗体替换再把
 * <strong> 注进 href，链接就变成了 …sheet.html%3C/strong%3E 这种坏地址。
 * 排除非 ASCII（\u0080-\uffff）：URL 不含原始中文/全角标点；不排除的话
 * 「http://x.com/a）还有」会把 URL 后面的整句中文都吞进链接。 */
let BARE_URL_RE
try { BARE_URL_RE = new RegExp('(?<!\\]\\()(https?:\\/\\/[^\\s<>"\')\\]`*\\u0080-\\uffff]+)', 'g') }
catch (e) { BARE_URL_RE = /(https?:\/\/[^\s<>"')\]`*\u0080-\uffff]+)/g }
/* 句尾 ASCII 标点不属于链接（中文标点已被字符类挡在外面），移出 <a> 之外 */
const URL_TRAIL_RE = /[.,;:!?…。．，、）)；：！？」』]+$/
/* 在「未转义」的原始文本上切分 URL，再分段转义。
 * 若先 esc() 再匹配，文本里的引号会变成 &quot;，而 & 不在排除列表里，
 * 实体会被整体吞进 URL —— 实测 `href="http://x"` 里的闭引号被吞成 …x%22。 */
function linkifyRaw(text) {
  const re = new RegExp(BARE_URL_RE.source, 'g')  // 独立实例，避免共享 lastIndex
  let out = '', last = 0, m
  while ((m = re.exec(text))) {
    let url = m[0], trail = ''
    const t = url.match(URL_TRAIL_RE)
    if (t) { trail = t[0]; url = url.slice(0, -trail.length) }
    if (url.replace(/^https?:\/\//, '').length === 0) continue  // 退化匹配（如 "http://."）不当链接
    out += esc(text.slice(last, m.index))
    out += '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a>' + esc(trail)
    last = m.index + m[0].length
  }
  return out + esc(text.slice(last))
}
/* 用户气泡专用：裸 URL 转链接（保留换行交给 CSS pre-wrap） */
function linkifyText(text) {
  return linkifyRaw(text)
}

/* 极简 markdown：代码块/行内码/粗体/斜体/链接/标题/列表/引用/表格降级 */
function md(src) {
  const blocks = []
  let s = String(src).replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (m, lang, code) => {
    blocks.push('<div class="code-wrap"><button class="code-copy" type="button">复制</button><pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre></div>')
    return '' + (blocks.length - 1) + ''
  })
  // 裸 URL 自动转可点链接（在原始文本上切分再分段转义；在 md 链接语法与粗体之前，
  // 后续的 `**` 不会进 href —— 详见 linkifyRaw 注释）
  s = linkifyRaw(s)
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>')
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?![\w*])/g, '$1<em>$2</em>')   // 斜体（粗体已先行转换）
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>')                        // 删除线
  s = s.replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">[图]$1</a>')  // 图片语法 → 链接（不残留感叹号）
  s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  const lines = s.split('\n')
  let html = '', para = [], table = [], quote = []
  // 嵌套列表按缩进入栈：每一项先以字符串形式挂着，等子列表关闭时再拼进 <li>，
  // 这样 `1. xxx` 下面缩进的 `- yyy` 会成为该 <li> 内的 <ul>，而不是丢出列表外的段落。
  const lists = []
  let listGap = false   // 列表项之间隔着空行（松散列表）仍属同一列表，编号不能重新从 1 开始
  const listTag = (l) => (l.ordered ? 'ol' : 'ul')
  const closeList = () => {
    const l = lists.pop()
    const frag = '<' + listTag(l) + '>' + l.items.map((it) => '<li>' + it + '</li>').join('') + '</' + listTag(l) + '>'
    if (lists.length) {
      const parent = lists[lists.length - 1]
      parent.items[parent.items.length - 1] += frag
    } else html += frag
  }
  const flushList = () => { listGap = false; while (lists.length) closeList() }
  const indentOf = (ws) => ws.replace(/\t/g, '    ').length
  const addItem = (indent, ordered, text) => {
    while (lists.length && lists[lists.length - 1].indent > indent) closeList()
    if (lists.length && lists[lists.length - 1].indent === indent && lists[lists.length - 1].ordered !== ordered) closeList()
    if (!lists.length || lists[lists.length - 1].indent < indent) lists.push({ ordered, indent, items: [] })
    lists[lists.length - 1].items.push(text)
  }
  const flushPara = () => { if (para.length) { html += '<p>' + para.join('<br>') + '</p>'; para = [] } }
  const flushQuote = () => { if (quote.length) { html += '<blockquote>' + quote.join('<br>') + '</blockquote>'; quote = [] } }
  const flushTable = () => {
    if (table.length >= 2) {
      // | a | b | 行 → 单元格；|---|---| 判定为表头分隔（真表格替代等宽竖线文本，390px 上列才能对齐）
      const rows = table.map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
      const sepIdx = rows.findIndex((r) => r.length && r.every((c) => /^:?-{2,}:?$/.test(c)))
      const isNum = (c) => /^[±+\-]?[\d,.]+[%xkKMB亿万]?$/.test(c.replace(/<[^>]+>/g, '').trim())
      const emit = (r, tag) => {
        html += '<tr>' + r.map((c) => '<' + tag + (tag === 'td' && isNum(c) ? ' class="num"' : '') + '>' + c + '</' + tag + '>').join('') + '</tr>'
      }
      html += '<div class="tbl-wrap"><table>'
      if (sepIdx > 0) {
        emit(rows[0], 'th')
        for (let i = 1; i < rows.length; i++) if (i !== sepIdx) emit(rows[i], 'td')
      } else for (const r of rows) emit(r, 'td')
      html += '</table></div>'
    } else if (table.length) para.push(...table)
    table = []
  }
  for (const raw of lines) {
    const line = raw
    const blk = line.match(/^[ \t]*(\d+)\s*$/)
    if (blk && +blk[1] < blocks.length) { flushPara(); flushList(); flushTable(); flushQuote(); html += blocks[+blk[1]]; continue }
    if (/^\s*\|.*\|\s*$/.test(line)) { flushPara(); flushList(); flushQuote(); table.push(line); continue }
    flushTable()
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) { flushPara(); flushList(); flushQuote(); html += '<h' + (h[1].length + 1) + '>' + h[2] + '</h' + (h[1].length + 1) + '>'; continue }
    // linkifyRaw 已经把 `>` 转义成 `&gt;`，引用必须同时认这两种写法，否则会原样显示成 &gt;
    const bq = line.match(/^(?:>|&gt;)\s?(.*)$/)
    if (bq) { flushPara(); flushList(); quote.push(bq[1]); continue }
    flushQuote()
    const ul = line.match(/^([ \t]*)[-*+]\s+(.*)$/)
    if (ul) { flushPara(); listGap = false; addItem(indentOf(ul[1]), false, ul[2]); continue }
    const ol = line.match(/^([ \t]*)\d+[.)]\s+(.*)$/)
    if (ol) { flushPara(); listGap = false; addItem(indentOf(ol[1]), true, ol[2]); continue }
    if (listGap) flushList()
    // 列表项续行（缩进的普通文本，如两声空格硬换行后的下一行）：并入当前项，别拆成段落
    if (lists.length && /^[ \t]+\S/.test(line)) { const l = lists[lists.length - 1]; l.items[l.items.length - 1] += '<br>' + line.trim(); continue }
    if (line.trim() === '') { flushPara(); if (lists.length) listGap = true; continue }
    flushList()
    para.push(line)
  }
  flushPara(); flushList(); flushTable(); flushQuote()
  return html
}

/* ================= 连接诊断（WS 断开为什么没有日志） ================= */
/* 手机端断线一直没有可查的记录：这里只记传输层元数据——close code/原因/在线时长/
   前后台/网络类型/重连次数，不记消息内容、会话 id、cookie 或 token。事件先进
   localStorage 环形缓冲，上报失败就留到回前台/联网/下次启动再发；服务端写到
   $DSH_HOME/state/dsh-pwa-diag.ndjson（按 event.id 去重，4 MiB 轮转）。 */
const DIAG_PATH = '/api/pwa.diag'
const DIAG_KEY = 'dshm-diag'
const DIAG_MAX = 200
const DIAG_BATCH = 25
const DIAG_APP = (() => {
  try {
    const src = document.currentScript && document.currentScript.src
    const m = src && /[?&]v=([\w.-]+)/.exec(src)
    return m ? m[1] : '1.23.0'
  } catch (e) { return '1.23.0' }
})()
const Diag = {
  sid: (() => {
    try { return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2) } catch (e) { return String(Date.now()) }
  })(),
  seq: 0,
  events: [],
  timer: null,
  flushing: false,
  failures: 0,
  rpcSeen: new Map(),
  load() {
    try {
      const saved = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]')
      if (Array.isArray(saved)) this.events = saved.filter((e) => e && typeof e === 'object').slice(-DIAG_MAX)
    } catch (e) { /* private mode / corrupt value */ }
  },
  save() {
    try { localStorage.setItem(DIAG_KEY, JSON.stringify(this.events.slice(-DIAG_MAX))) } catch (e) { /* quota / private mode */ }
  },
  net() {
    const out = { on: navigator.onLine ? 1 : 0 }
    const c = navigator.connection
    if (c) {
      if (c.effectiveType) out.et = c.effectiveType
      if (c.type) out.ct = c.type
      if (typeof c.rtt === 'number') out.rtt = c.rtt
    }
    return out
  },
  record(kind, fields) {
    const ev = { id: this.sid + ':' + (++this.seq), t: Date.now(), kind, vis: document.visibilityState || '', ...this.net(), ...(fields || {}) }
    this.events.push(ev)
    if (this.events.length > DIAG_MAX) this.events.splice(0, this.events.length - DIAG_MAX)
    this.save()
    this.schedule()
    return ev
  },
  /* rpc 失败节流：同一端点 8s 内只记一条，避免断网轮询把缓冲刷满 */
  recordRpcError(endpoint, error) {
    const key = String(endpoint)
    const now = Date.now()
    if (now - (this.rpcSeen.get(key) || 0) < 8000) return
    this.rpcSeen.set(key, now)
    this.record('rpc_error', { ep: key.slice(0, 80), msg: String((error && error.message) || error).slice(0, 200) })
  },
  schedule() {
    if (this.timer) return
    const delay = this.failures ? Math.min(2000 * Math.pow(2, this.failures - 1), 60000) : 900
    this.timer = setTimeout(() => { this.timer = null; this.flush() }, delay)
  },
  async flush() {
    if (this.flushing || this.events.length === 0 || !navigator.onLine) return
    this.flushing = true
    const batch = this.events.slice(0, DIAG_BATCH)
    try {
      const opts = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        credentials: 'same-origin',
        cache: 'no-store',
        keepalive: true,
      }
      if (AbortSignal.timeout) opts.signal = AbortSignal.timeout(5000)
      const r = await fetch(DIAG_PATH, opts)
      if (r.status === 204) {
        const ids = new Set(batch.map((ev) => ev.id))
        this.events = this.events.filter((ev) => !ids.has(ev.id))
        this.failures = 0
        this.save()
      } else {
        this.failures++
      }
    } catch (e) {
      this.failures++
    }
    this.flushing = false
    if (this.events.length) this.schedule()
  },
  /* 页面隐藏/卸载时用 beacon 兜底；beacon 没有回执，所以事件留在缓冲里，
     下次启动重发，服务端按 event.id 去重，不会重复写。 */
  flushOnHide() {
    if (this.events.length === 0) return
    try {
      if (navigator.sendBeacon) {
        const body = JSON.stringify({ events: this.events.slice(0, DIAG_BATCH) })
        if (navigator.sendBeacon(DIAG_PATH, new Blob([body], { type: 'application/json' }))) return
      }
    } catch (e) { /* fall through to fetch */ }
    this.flush()
  },
  boot() {
    this.load()
    this.record('boot', { app: DIAG_APP })
    this.flush()
    window.addEventListener('online', () => { this.failures = 0; this.record('net', { online: 1 }); this.flush() })
    window.addEventListener('offline', () => this.record('net', { online: 0 }))
    document.addEventListener('visibilitychange', () => {
      const state = document.visibilityState
      this.record('vis', { state })
      if (state === 'hidden') this.flushOnHide()
      else { this.failures = 0; this.flush() }
    })
    window.addEventListener('pagehide', (e) => { this.record('pagehide', { persisted: e.persisted ? 1 : 0 }); this.flushOnHide() })
    window.addEventListener('pageshow', (e) => { this.record('pageshow', { persisted: e.persisted ? 1 : 0 }); this.failures = 0; this.flush() })
    document.addEventListener('freeze', () => this.record('freeze'))
    document.addEventListener('resume', () => { this.record('resume'); this.failures = 0; this.flush() })
  },
}
Diag.boot()

/* ================= API 层 ================= */
/* 一元 RPC：POST /api/<ns>/<method>，payload 必须恰为 {args:{…}}（wire 名
 * _request / request / 或 commands 的扁平字段），method 必须与端点一致。 */
async function rpc(endpoint, args, rpcId, timeoutMs) {
  // Phone surface never consumes request/header audit events: ask the host to
  // drop them from history pages so a weak Tailscale/mobile link does not carry
  // hundreds of KB of invisible prompt/tool JSON per page.
  if (endpoint === 'session/page' && args && args.request) {
    args = { ...args, request: { ...args.request, omitRequestHeaders: true } }
  }
  try {
    const r = await fetch('/api/' + endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: rpcId || uuid(), method: endpoint, payload: { args: args || {} } }),
      // Tailscale 抖动时挂起的请求会让气泡永远停在「发送中」：20s 超时落地成失败态（可点重试）
      signal: AbortSignal.timeout(timeoutMs || 20000),
    })
    if (!r.ok) {
      if (r.status === 401) await confirmAuthExpired()
      throw new Error(endpoint + ': HTTP ' + r.status + (r.status === 401 ? (S.authExpired ? '（登录已过期）' : '（鉴权暂不可用，稍后重试）') : r.status === 403 ? '（主机不在信任名单）' : ''))
    }
    // 走到这里说明服务端认了 cookie：之前若因热重载窗口的瞬时 401 锁存过「登录已过期」，现在撤销。
    clearAuthExpired()
    const full = await r.json()
    if (!full.result || !full.result.ok) {
      const err = full.result && full.result.error
      throw new Error((err && err.message) || (endpoint + ' failed'))
    }
    return full.result.value
  } catch (e) {
    Diag.recordRpcError(endpoint, e)
    throw e
  }
}
/* $events waterfall 应答：审批/提问的决定通过一元 $events/result 回传。
 * outcome: {kind:'result',value} | {kind:'rejected',error:{name,message}} | {kind:'next'} */
async function answerWaterfall(eventId, outcome) {
  if (!S.wfClient || !eventId) return false
  try { await rpc('$events/result', { clientId: S.wfClient, eventId, outcome }); return true }
  catch (e) { return false }
}

/* ================= 状态 ================= */
const S = {
  workspaces: [],           // [{workspaceId, path, title, sessionIds}]
  archived: new Set(),
  // 置顶会话：宿主没有置顶协议，偏好只存本机（localStorage），按会话 id 持久化
  pinned: (() => {
    try {
      const a = JSON.parse(localStorage.getItem('dshm-pinned') || '[]')
      return new Set(Array.isArray(a) ? a.filter((x) => typeof x === 'string') : [])
    } catch (e) { return new Set() }
  })(),
  sessions: new Map(),      // id → sess
  presets: null,            // agentPreset.list 缓存 [{id, name, isDefault}]
  connState: 'connecting',  // connecting | online | offline
  current: null,            // open session id
  todoMode: false,          // 待办过滤
  listMode: (() => { try { return localStorage.getItem('dshm-list-mode') || 'time' } catch (e) { return 'time' } })(),  // 列表视图：time（按最近活跃平铺）| workspace（按工作区分组）| rem（提醒中心）
  rem: { loaded: false, at: 0, loading: false, items: [] },   // 提醒中心：schedule/catalog 的缓存（30s TTL，切 tab 即刷新）
  wsDrill: null,            // 「按工作区」视图下钻的工作区 id（null = 显示工作区列表）；'__other__' = 未分组
  listLoaded: false,        // 首次 session/list 是否已落地（空态分岔用）
  listCursor: null,         // session/list 分页游标（null = 已到最后）
  listLoadingMore: false,   // 列表底部“加载更早”请求进行中
  staleNotice: null,        // 断线期间失效的审批/提问计数（重连后挂条提示，可手动关掉）
  authExpired: false,       // rpc 401 → 顶部常驻横幅（PWA cookie 隔离时给出明确出路）
  glob: { q: '', seq: 0, timer: 0, poll: 0, polls: 0, loading: false, error: false, results: [], hasMore: false, building: false, indexed: 0, total: 0 },  // 全局搜索（本地消息索引 /api/pwa.search；旧宿主回退 session/search）
  es: { mux: null },
  wfClient: null,           // $events ready 帧下发的 clientId（waterfall 应答要用）
  permCatalog: null,        // 进程级权限目录（permissionPresets/catalog）：选项不在会话投影里
  _permCatalogLoading: false,
  _permCatalogError: null,
}
function sess(id) {
  let s = S.sessions.get(id)
  if (!s) {
    s = {
      id, title: null, running: false, blank: true, updatedAt: 0, cwd: '', agentPreset: null,
      loaded: false, hasMore: false, oldestSeq: null,
      createdHere: false,              // 本机创建的会话：即使为空也在列表可见，避免「刚建的会话消失了」
      subagent: false,                 // 子代理会话不在列表显示
      subagentMode: null,              // one-shot / continuable / external / unknown（父目录或自身投影）
      agentLabel: null,                // 子会话的创建标签（父目录里的 label）
      parentSessionId: null,           // 子会话的直接父地址
      agentAvailable: undefined,       // 宿主 summary：这个会话是否持有活 Agent（可继续输入要求父级在线）
      team: null,                      // Lead 的 agentTeam 投影（只读）
      agentCatalog: null,              // 本会话的 subagentCatalog 投影
      items: [],                       // folded chat items（含乐观上屏的 pending 项）
      queue: [],                       // 待发送消息：inbox 投影（next-turn/next-step），兼容旧宿主 queue 帧
      live: null,                      // {turn, step, texts:{idx:text}}
      approvals: new Map(),            // eventId → {eventId, toolName, callId, reason, outcome}
      questions: new Map(),            // eventId → {rpcId, questions, outcome}
      callArgs: new Map(),             // callId → {name, args}
      lastPreview: '',
      lastPrompt: '',                  // 本轮提问：运行中卡片第一行（事件流/投影两路覆盖）
      livePreview: '',                 // 本轮 Agent 最新文字：运行中卡片第二块（尾部补拉）
      turn: null,                      // 最近一轮编号：过滤掉上一轮的旧回复
      turnOpen: false,                 // 投影里最后一轮是否还没收尾（运行中卡片只认这一轮）
      _liveAsOf: 0,                    // 已取到哪一帧的尾部预览（去重）
      _liveFetching: false,            // 同一会话同时只拉一次尾部
      permissions: null,               // 宿主投影 {currentValue}；旧版宿主可能自带 options
      models: null,                    // session/modelCatalog 缓存
      modelSel: null,                  // 当前模型选择 {provider,model,reasoningEffort}（modelSelection.next）
      imageLimits: null,               // imageLimits 投影
      ctxPressure: null,               // {pressureTokens, projectedTokens, contextWindow}
      ctxBreakdown: null,              // {systemTokens, toolsTokens, messageTokens}
      tokenUsage: null,                // {uncachedInputTokens, outputTokens, cacheReadTokens}
      sessionStats: null,              // {turns, steps, llmMs, toolMs}
      todos: null,                     // 宿主 todos 投影（按 turn 重置）：[{content,status}] | null
      _todoCalls: new Set(),           // 已从时间线隐去的 todo_write 工具调用 id
      _pendingCalls: [],               // 待配对的 tool/call id 队列（结果消息不带 id，只能按顺序配）
      _thinkBuf: '',                   // 攒着「只有思考没有正文」的 assistant 消息，挂到下一条内容上
      _todoTimer: null,                // 全部完成后自动收起的定时器
      _todoCollapsed: false,           // 任务条是否已收成一条细线
      follow: true,                  // 用户想在底部（被顶离也会恢复跟随）；主动上滑才置 false
      _resolveLoad: null,              // loadHistory 的快照到达回调
    }
    S.sessions.set(id, s)
  }
  return s
}
/* 首页会话卡：长按展开最近消息（手势状态；DOM 在首次长按时创建） */
const Peek = {
  active: false,
  pressing: false,
  finishing: false,
  sid: null,
  card: null,
  stage: null,
  layer: null,
  target: null,
  start: null,
  gen: 0,
  raw: 0,
  startPointerY: 0,
  intent: null,
  armed: false,
  dragging: false,
  msgs: [],
  liveText: '',
  liveTimer: null,
  suppressUntil: 0,
}

const pendingCount = () => {
  let n = 0
  for (const s of S.sessions.values()) {
    for (const a of s.approvals.values()) if (!a.outcome) n++
    for (const q of s.questions.values()) if (!q.outcome) n++
  }
  return n
}
const hasPending = (s) => {
  for (const a of s.approvals.values()) if (!a.outcome) return true
  for (const q of s.questions.values()) if (!q.outcome) return true
  return false
}
function sessTitle(s) { return s.title || '新会话' }

/* 列表预览：把 markdown / 代码块压成一行可扫读的纯文本。
   turnOutline 的 response/prompt 已经是 120/50 字上限的预览，这里只做去标记与兜底截断。 */
function previewText(raw) {
  let t = String(raw || '')
  if (!t) return ''
  t = t.replace(/```[\s\S]*?```/g, ' ')
  t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  t = t.replace(/^#{1,6}\s+/gm, '')
  t = t.replace(/^>\s?/gm, '')
  t = t.replace(/\s*\|\s*/g, ' ')
  t = t.replace(/-{3,}/g, ' ')
  t = t.replace(/[*_~`]/g, '')
  t = t.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return t.length > 96 ? t.slice(0, 96).replace(/\s+$/, '') + '…' : t
}
/* 工作区短名：优先宿主标题，其次路径末段；绝不把整条绝对路径塞进列表 */
function wsLabelOf(s) {
  const ws = findWs(s)
  const path = (ws && ws.path) || s.cwd || ''
  if (TEMP_WS_RE.test(path)) return 'Agent 临时'
  if (ws) return ws.title || String(ws.path || '').split('/').filter(Boolean).pop() || ''
  return String(s.cwd || '').split('/').filter(Boolean).pop() || ''
}
/* 时间视图的日期分组：今天 / 昨天 / 近 7 天 / 更早（按本机时区）。
   updatedAt 缺失/非法（control 投影或深链打开时建的占位会话、旧缓存项）统一按 0 处理：
   排序落在末尾，分组归入「更早」——不能算「今天」，否则「更早」之后会再冒出一个「今天」。 */
function listTs(ts) {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? n : 0
}
function listDayKey(ts) {
  const t = listTs(ts)
  if (!t) return 'older'
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (t >= start) return 'today'
  if (t >= start - 86400000) return 'yesterday'
  if (t >= start - 6 * 86400000) return 'week'
  return 'older'
}
const LIST_DAY_LABEL = { today: '今天', yesterday: '昨天', week: '近 7 天', older: '更早' }
const LIST_DAY_ORDER = ['today', 'yesterday', 'week', 'older']
/* Agent 临时 worktree 不进新会话首屏，也不在会话列表里显示成一串技术目录名 */
const TEMP_WS_RE = /\/\.dsh\/state\/superagent\/work(?:\/|$)/
/* 冷启动列表没有事件流：宿主已把 turnOutline 的 prompt/response 放进 session/list 投影。
   这是“最后一条消息摘要”的零请求来源；当前打开的会话让事件流继续实时覆盖，不在这里抢。 */
function noteOutlinePreview(s) {
  if (!s || S.current === s.id) return
  const arr = Array.isArray(s.turnOutline) ? s.turnOutline : null
  if (!arr || !arr.length) return
  const last = arr[arr.length - 1]
  if (last && Number.isFinite(last.turn)) s.turn = last.turn
  if (last && last.prompt) s.lastPrompt = previewText(last.prompt)
  s.turnOpen = !!(last && last.prompt && !last.response)
  const txt = previewText(last && (last.response || last.prompt))
  if (txt) s.lastPreview = txt
}

/* ================= Agent 团队 / 子会话 =================
 * 数据全部来自宿主现成投影，手机端只读：
 *   agentTeam        Lead 会话里的成员阶段 + 任务板（不写回）
 *   subagentCatalog  父会话的直接子会话目录（mode/label）
 *   session/list     子会话行带 origin/parentSessionId，状态叠加到成员行
 * 子会话不在主列表铺开，只在团队面板 / 成员会话谱系里按需展开。 */
const TEAM_TONES = ['l', 'r', 'b', 's']
function teamOf(s) {
  return s && s.team && Array.isArray(s.team.members) ? s.team : null
}
/* 从成员子会话向上找团队根（Lead）；最多 8 层防御异常父子环 */
function teamRootOf(s) {
  let cur = s
  for (let i = 0; cur && cur.subagent && cur.parentSessionId && i < 8; i++) {
    cur = S.sessions.get(cur.parentSessionId) || sess(cur.parentSessionId)
  }
  return cur
}
function teamMemberRunning(s, m) {
  if (!m) return false
  if (m.role === 'lead') return !!s.running || (m.id !== s.id && !!((S.sessions.get(m.id) || {}).running))
  const ms = S.sessions.get(m.id)
  return !!(ms && ms.running)
}
function teamStats(s) {
  const team = teamOf(s)
  if (!team) return null
  const members = team.members
  const tasks = (team.tasks || []).filter((t) => t && t.status !== 'deleted')
  return {
    total: members.length,
    teammates: members.filter((m) => m.role === 'teammate').length,
    running: members.filter((m) => teamMemberRunning(s, m)).length,
    provisioning: members.filter((m) => m.phase === 'provisioning').length,
    failed: members.filter((m) => m.phase === 'failed').length,
    tasks,
    active: tasks.filter((t) => t.status === 'in_progress').length,
    pending: tasks.filter((t) => t.status === 'pending').length,
    completed: tasks.filter((t) => t.status === 'completed').length,
  }
}
function hasTeamView(s) {
  const st = teamStats(s)
  return !!st && (st.total > 1 || st.tasks.length > 0)
}
function memberNameOf(s, id) {
  const team = teamOf(s)
  const m = team && team.members.find((x) => x.id === id)
  if (m) return m.name
  const ms = S.sessions.get(id)
  return (ms && ms.agentLabel) || (ms && sessTitle(ms)) || '成员'
}
function teamTone(idx) {
  return idx <= 0 ? 'l' : TEAM_TONES[1 + ((idx - 1) % 3)]
}
function avInitial(name) {
  const t = String(name || '?').trim()
  if (!t) return '?'
  const c = t[0]
  return /[a-z]/.test(c) ? c.toUpperCase() : c
}
function avNode(name, size, tone) {
  const a = el('span', 'av av-' + (tone || 'r') + ' av-' + (size || 24), avInitial(name))
  a.setAttribute('aria-hidden', 'true')
  return a
}
/* 子会话模式标签：目录 mode + 子会话自己的 subagent 投影互为兜底 */
function subagentModeOf(s) {
  if (!s) return null
  if (s.subagentMode) return s.subagentMode
  const p = s.parentSessionId ? S.sessions.get(s.parentSessionId) : null
  const entry = p && Array.isArray(p.agentCatalog) && p.agentCatalog.find((x) => x.id === s.id)
  return (entry && entry.mode) || null
}
function subagentModeLabel(mode) {
  if (mode === 'continuable') return '可继续'
  if (mode === 'one-shot') return '一次性'
  if (mode === 'external') return '外部任务'
  if (mode === 'unknown') return '模式未知'
  return '子会话'
}
/* 子会话可继续则正常输入；一次性 / 模式未知 / 上级离线只读。
 * 注意：子会话（sub-agent）与 Agent 团队是两套东西——团队是 Lead + 队友共享任务板；
 * 子会话是某个会话派生出来的执行会话。用户第一次看到这句提示时经常混淆，正文里说清楚。 */
function subagentReadonly(s) {
  if (!s || !s.subagent) return null
  const mode = subagentModeOf(s)
  if (mode === 'one-shot') return { mode, title: '一次性子会话只读', body: '这是 sub-agent 子会话（不是 Agent 团队）。可以查看完整执行记录，不能继续输入。' }
  if (mode === 'external' || mode === 'unknown') return { mode: mode || 'unknown', title: '这个子会话不能继续', body: '这是 sub-agent 子会话；宿主没有可用的可继续地址，完整记录仍可查看。' }
  // 可继续子会话要求直接上级 Agent 在线（桌面同语义）：上级离线时历史可看，输入不可用
  const parent = s.parentSessionId ? S.sessions.get(s.parentSessionId) : null
  if (mode === 'continuable' && parent && parent.agentAvailable === false && !s.running) {
    return {
      mode, title: '子会话需要上级在线',
      body: '这是 sub-agent 子会话（不是 Agent 团队）。可继续子会话需要直接上级在线；先打开上级会话发一条消息，再回来继续。',
      parentId: s.parentSessionId,
    }
  }
  return null
}
/* 团队 relay：宿主把首块写成「Team message from <name>:」，后面才是正文 */
function parseRelayText(text, senderId) {
  const raw = String(text || '')
  const m = raw.match(/^Team message from ([^:\n]+):\s*/)
  const sender = m ? m[1] : (senderId && S.sessions.get(senderId) && memberNameOf(null, senderId)) || '成员'
  return { sender, body: m ? raw.slice(m[0].length) : raw }
}
function applyChildIdentity(s, sub) {
  const mode = sub && sub.mode ? sub.mode : null
  const modeChanged = !!(mode && s.subagentMode !== mode)
  if (modeChanged) s.subagentMode = mode
  const labelChanged = !!(sub && typeof sub.label === 'string' && s.agentLabel !== sub.label)
  if (sub && typeof sub.label === 'string') s.agentLabel = sub.label
  if (S.current === s.id) {
    if (modeChanged) refreshChatChrome(s)
    else if (labelChanged) {
      const t = $('#chat-title'); if (t) t.textContent = chatTitleOf(s)
      refreshFamilyBandForCurrent()
    }
  } else if (modeChanged || labelChanged) refreshFamilyBandForCurrent()
}
function applyTeam(s, team) {
  const next = team && Array.isArray(team.members) ? team : null
  if (JSON.stringify(next) === JSON.stringify(s.team)) return
  s.team = next
  if (S.current === s.id) refreshChatChrome(s)
  else refreshFamilyBandForCurrent()   // 当前会话可能是这个 Lead 的子会话：成员名/状态在同级格上
  if (kidsSheetSession) renderKidsSheet()
  if (teamSheetRoot === s.id) renderTeamSheet()
  renderListSoon()
}
function applyCatalog(s, cat) {
  const next = Array.isArray(cat) ? cat : []
  if (JSON.stringify(next) === JSON.stringify(s.agentCatalog)) return
  s.agentCatalog = next
  for (const entry of next) {
    if (!entry || !entry.id) continue
    const c = S.sessions.get(entry.id)
    if (!c) continue
    if (!c.parentSessionId) c.parentSessionId = s.id
    if (!c.subagentMode) c.subagentMode = entry.mode
    if (!c.agentLabel && entry.label) c.agentLabel = entry.label
  }
  if (S.current === s.id) refreshChatChrome(s)
  else refreshFamilyBandForCurrent()   // 当前会话可能是这些子会话之一：同级列表变了
  if (kidsSheetSession) renderKidsSheet()
  renderListSoon()
}
/* 目录里的子会话模式补齐到 list 行（list 的缓存投影可能不带 subagent 键） */
function linkChildModes() {
  for (const p of S.sessions.values()) {
    if (!Array.isArray(p.agentCatalog) || !p.agentCatalog.length) continue
    for (const entry of p.agentCatalog) {
      if (!entry || !entry.id) continue
      const c = S.sessions.get(entry.id)
      if (!c) continue
      if (!c.parentSessionId) c.parentSessionId = p.id
      if (!c.subagentMode) c.subagentMode = entry.mode
      if (!c.agentLabel && entry.label) c.agentLabel = entry.label
    }
  }
}
/* 打开子会话前补齐它缺的父地址/模式（团队面板点成员时用） */
function prepareChildSession(id, parentId, mode, label) {
  const c = sess(id)
  c.subagent = true
  if (parentId && !c.parentSessionId) c.parentSessionId = parentId
  if (mode && !c.subagentMode) c.subagentMode = mode
  if (label && !c.agentLabel) c.agentLabel = label
  return c
}
/* 团队面板 / 子会话谱系要最新投影：session/list 的缓存块可能落后于刚结束的会话 */
async function refreshSessionProjections(s) {
  if (!s || s._projRefreshing || s.subagent) return
  s._projRefreshing = true
  try {
    const v = await rpc('session/projections', { request: { sessionId: s.id } })
    if (v && v.values) applyProjection(s, v.values)
  } catch (e) { /* 投影刷新失败就用现有列表值，不打断面板 */ }
  s._projRefreshing = false
}

/* ================= 图片 ================= */
const attachCache = new Map()   // attachmentId → { url, ar? }
const attachPending = new Map() // attachmentId → Promise<dataUrl>

/* 同一个附件并发读取只发一次；气泡、网格和查看器共用这份缓存。 */
function attachmentUrl(s, ref) {
  const id = ref.attachmentId
  if (!s || !s.id) return Promise.reject(new Error('missing session for attachment'))
  const cached = attachCache.get(id)
  if (cached && cached.url) return Promise.resolve(cached.url)
  if (attachPending.has(id)) return attachPending.get(id)
  const p = rpc('session/attachment', { request: { sessionId: s.id, attachmentId: id } })
    .then((v) => {
      const url = 'data:' + (v.attachment.mediaType || ref.mediaType) + ';base64,' + v.data
      attachCache.set(id, Object.assign({}, attachCache.get(id) || {}, { url }))
      return url
    })
    .finally(() => attachPending.delete(id))
  attachPending.set(id, p)
  return p
}

function imageBlocksOf(content) {
  if (!Array.isArray(content)) return []
  return content
    .filter((b) => b && b.type === 'image')
    .map((b) => {
      const a = b.attachment || {}
      return {
        attachmentId: a.attachmentId,
        mediaType: a.mediaType || b.mediaType || 'image/png',
        name: a.name || b.name || '',
        width: a.width || b.width || 0,
        height: a.height || b.height || 0,
        bytes: a.bytes || b.bytes || 0,
      }
    })
    .filter((b) => b.attachmentId)
}

/* 用户消息里的文件附件（宿主准入后是 {type:'file', attachment:{attachmentId,name,bytes}}）。 */
function fileBlocksOf(content) {
  if (!Array.isArray(content)) return []
  return content
    .filter((b) => b && b.type === 'file' && b.attachment && b.attachment.attachmentId)
    .map((b) => ({
      attachmentId: b.attachment.attachmentId,
      name: b.attachment.name || '文件',
      bytes: typeof b.attachment.bytes === 'number' ? b.attachment.bytes : 0,
    }))
}

function imageName(image, index) {
  return (image && image.name) || ('图片 ' + ((index || 0) + 1))
}

function imageAspect(image) {
  if (!image) return ''
  if (image.ar) return image.ar
  if (image.width && image.height) return image.width + ' / ' + image.height
  return ''
}

/* 单图：保留原来的自然宽高布局；点击交给聊天区委派，打开既可切换也可缩放的查看器。 */
function attachImgEl(s, ref, meta) {
  const img = el('img', 'msg-img')
  img.alt = ref.name || '图片'
  img.loading = 'lazy'
  if (meta) {
    img._gallery = meta
    img.tabIndex = 0
    img.setAttribute('role', 'button')
    img.setAttribute('aria-label', '查看图片：' + (ref.name || '图片'))
  }
  const cached = attachCache.get(ref.attachmentId)
  const ar = imageAspect(ref) || (cached && cached.ar)
  if (ar) img.style.aspectRatio = ar  // 首次加载后记住宽高比：之后每次重建都零跳变
  if (cached && cached.url) { img.src = cached.url; return img }
  if (!ar) { img.style.background = 'var(--bg-card-2)'; img.style.minHeight = '80px' }
  attachmentUrl(s, ref)
    .then((url) => {
      img.style.minHeight = ''
      img.onload = () => {
        if (img.naturalWidth) {
          ref.ar = img.naturalWidth + ' / ' + img.naturalHeight
          attachCache.set(ref.attachmentId, Object.assign({}, attachCache.get(ref.attachmentId) || {}, { ar: ref.ar }))
        }
      }
      img.src = url
    })
    .catch(() => {
      // 失败不静默移除：留下可重试的占位，避免消息「少了一块」而用户无感知
      const box = el('button', 'img-fail', '图片加载失败 · 点按重试')
      box.type = 'button'
      box.onclick = (e) => { e.stopPropagation(); box.replaceWith(attachImgEl(s, ref, meta)) }
      img.replaceWith(box)
    })
  return img
}

/* 多图：一条消息只占一块，按数量换版式；第 5 张起收进 +N，查看器里仍能翻到。 */
function imageGridNode(s, images) {
  const usable = images.filter((im) => im && (im.previewUrl || im.attachmentId))
  const grid = el('div', 'msg-gallery')
  const shown = usable.slice(0, 4)
  grid.dataset.count = String(shown.length)
  shown.forEach((image, i) => {
    const tile = el('button', 'msg-shot')
    tile.type = 'button'
    const name = imageName(image, i)
    const openLabel = '打开图片 ' + (i + 1) + ' / ' + usable.length + '：' + name
    tile.setAttribute('aria-label', openLabel)
    const im = el('img')
    im.alt = name
    im.decoding = 'async'
    im.draggable = false
    im.onerror = () => { tile.classList.remove('is-loading'); tile.classList.add('is-error') }
    tile.appendChild(im)
    if (usable.length > 4 && i === 3) tile.appendChild(el('span', 'msg-shot-more', '+' + (usable.length - shown.length)))
    const load = () => {
      tile.classList.remove('is-error')
      if (image.previewUrl) {
        im.src = image.previewUrl
        tile.classList.add('is-loaded')
        return
      }
      tile.classList.add('is-loading')
      attachmentUrl(s, image)
        .then((url) => {
          im.src = url
          tile.classList.remove('is-loading')
          tile.classList.add('is-loaded')
          tile.setAttribute('aria-label', openLabel)
        })
        .catch(() => {
          tile.classList.remove('is-loading')
          tile.classList.add('is-error')
          tile.setAttribute('aria-label', '图片加载失败，点按重试：' + name)
        })
    }
    tile.onclick = () => {
      if (tile.classList.contains('is-error')) { load(); return }
      openImageGallery(s, usable, i, tile)
    }
    load()
    grid.appendChild(tile)
  })
  return grid
}

/* 消息里的图片统一入口：1 张保持原图宽高，多张进网格；两个渲染路径（用户/队友）共用。 */
function appendMessageImages(s, bubble, images) {
  const usable = (images || []).filter((im) => im && (im.previewUrl || im.attachmentId))
  if (!usable.length) return
  if (usable.length === 1) {
    const image = usable[0]
    const meta = { s, images: usable, index: 0 }
    if (image.previewUrl) {
      const im = el('img', 'msg-img')
      im.src = image.previewUrl
      im.alt = image.name || '图片'
      const ar = imageAspect(image)
      if (ar) im.style.aspectRatio = ar
      im._gallery = meta
      im.tabIndex = 0
      im.setAttribute('role', 'button')
      im.setAttribute('aria-label', '查看图片：' + (image.name || '图片'))
      bubble.appendChild(im)
    } else {
      bubble.appendChild(attachImgEl(s, image, meta))
    }
  } else {
    bubble.appendChild(imageGridNode(s, usable))
  }
}
/* 消息里的文件附件：气泡内的只读文件卡（宿主没有给客户端读文件字节的接口，只展示名称/大小）。 */
function appendMessageFiles(bubble, files) {
  const usable = (files || []).filter((f) => f && (f.name || f.attachmentId))
  if (!usable.length) return
  const wrap = el('div', 'msg-files')
  for (const f of usable) {
    const card = el('div', 'msg-file')
    card.setAttribute('aria-label', '附件：' + (f.name || '文件'))
    const ext = extOf(f.name)
    card.appendChild(el('span', 'ext-chip mini ' + extChipClass(ext), extLabel(ext)))
    const mid = el('div', 'mf-mid')
    mid.appendChild(el('div', 'mf-name', f.name || '文件'))
    mid.appendChild(el('div', 'mf-meta', fmtBytes(f.bytes) || '附件'))
    card.appendChild(mid)
    wrap.appendChild(card)
  }
  bubble.appendChild(wrap)
}
/* 读取+压缩（长边 1600 / 超限转 jpeg） */
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { reject(new Error('仅支持 png/jpeg/webp/gif 图片')); return }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        try {
          const maxSide = 1600
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
          let dataUrl = reader.result, mediaType = file.type
          let outW = img.width, outH = img.height
          if (scale < 1 || file.size > 4.5 * 1024 * 1024) {
            const cv = document.createElement('canvas')
            cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale)
            cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height)
            dataUrl = cv.toDataURL('image/jpeg', 0.82); mediaType = 'image/jpeg'
            outW = cv.width; outH = cv.height
          }
          resolve({ mediaType, data: String(dataUrl).split(',')[1], previewUrl: dataUrl, name: file.name || 'image', width: outW, height: outH })
        } catch (e) { reject(e) }
      }
      img.onerror = () => reject(new Error('图片解析失败'))
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

/* ================= 会话事件折叠 ================= */
function textOf(content) {
  if (!Array.isArray(content)) return ''
  return content.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('')
}
/* ---- 轮级耗时：宿主 dsh-session-stats 与桌面轮尾面板的同款公式 ----
   TTFT = 本轮最低步的「发出请求 → 首个 token」；解码时长 = 末 token 时间 − 首 token 时间；
   速度 = Σ输出 token ÷ Σ解码时长（只统计同时有 usage 与首 token 的步）。
   流的 compact 记录形如 {type:'chunk',time,chunk} 或打包 run {type:'text-chunks'|'reasoning-chunks'|'tool-call-chunks', time0, dt[], texts[]|args[], name?} */
function isTokenDelta(chunk) {
  if (!chunk) return false
  switch (chunk.type) {
    case 'text-delta': case 'reasoning-delta': return chunk.text !== ''
    case 'tool-call-delta': return chunk.argumentsDelta !== '' || chunk.name !== undefined
    default: return false
  }
}
function runFirstTokenTime(run) {
  if (!run) return null
  if (run.type === 'tool-call-chunks' && run.name !== undefined) return run.time0
  const frags = run.type === 'tool-call-chunks' ? (run.args || []) : (run.texts || [])
  let time = run.time0
  for (let i = 0; i < frags.length; i++) {
    if (i > 0) time += (run.dt && run.dt[i - 1]) || 0
    if (frags[i] !== '') return time
  }
  return null
}
function streamFirstTokenTime(stream) {
  if (!Array.isArray(stream)) return null
  for (const rec of stream) {
    if (!rec) continue
    const time = rec.type === 'chunk' ? (isTokenDelta(rec.chunk) ? rec.time : null) : runFirstTokenTime(rec)
    if (time !== null && time !== undefined) return time
  }
  return null
}
function usageOutputTokens(usage) {
  if (!usage || typeof usage !== 'object') return null
  const v = usage.outputTokens
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}
/* 一步的耗时读数：{llmMs, ttftMs, decodeMs, outputTokens}（无数据的字段为 null） */
function stepTiming(st, event, d) {
  if (!st) return null
  const first = st.first != null ? st.first : streamFirstTokenTime(d.stream)
  return {
    llmMs: Math.max(0, event.time - st.start),
    ttftMs: first != null ? Math.max(0, first - st.start) : null,
    decodeMs: first != null ? Math.max(0, event.time - first) : null,
    outputTokens: usageOutputTokens(d.usage),
  }
}

/* opts.historical：历史快照/翻页回放，不是刚刚发生的实时事件。
 * foldEvent 里有副作用（turn/end 自动播报/自动朗读），回放历史时绝不能触发——
 * 否则重连时 follow 快照会把上一条回复从头重播一遍（语音模式表现为「第二段还是上一段的声音」）。 */
function foldEvent(s, event, view, opts) {
  const t = event.type, d = event.data || {}
  const historical = !!(opts && opts.historical)
  // 最近一次事件时间（宿主时间轴）+ 收到它的本地时刻：实时 pill 靠这对值把本地时钟换算回宿主时钟
  s._lastEventAt = event.time
  s._lastEventSeenAt = Date.now()
  // 折叠用的临时会话对象（loadEarlier 的分页缓冲）不一定带全字段，这里惰性补齐
  if (!s._todoCalls) s._todoCalls = new Set()
  if (!s._pendingCalls) s._pendingCalls = []
  switch (t) {
    case 'user/message': {
      // 团队成员之间互发的消息是 user/message + agent-message(relay)：以前被当成「注入上下文」丢掉，
      // 手机端就完全看不到队友说了什么。这里单独折成 peer 气泡；其余注入类来源仍然不显示。
      const src = d.source || {}
      const relayText = src.kind === 'agent-message' && src.form === 'relay' ? textOf(d.content) : ''
      // 只有 Team 服务写入的 relay 带「Team message from <name>:」前缀；其它 agent-message
      //（如 Superagent 的工单投递）仍是注入上下文，保持不显示。
      if (/^Team message from [^:\n]+:/.test(relayText)) {
        const parsed = parseRelayText(relayText, src.senderSessionId)
        if (!parsed.body.trim()) return
        s.items.push({ kind: 'peer', text: parsed.body, senderName: parsed.sender, senderId: src.senderSessionId || null, time: event.time, seq: event.seq })
        s.lastPreview = previewText(parsed.body)
        break
      }
      if (src.kind && src.kind !== 'user') return  // 注入类上下文不显示（插话的持久事件也是 user 来源，靠 rpcId 与乐观回显对上）
      const text = textOf(d.content)
      const images = imageBlocksOf(d.content)
      const files = fileBlocksOf(d.content)
      if (!text.trim() && !images.length && !files.length) return
      // 乐观上屏去重：同一 rpcId 的消息已上屏则就地转正
      const rid = d.source && d.source.rpcId
      if (rid) {
        const i = s.items.findIndex((x) => x.kind === 'user' && x.rpcId === rid)
        if (i >= 0) {
          // 转正合并：乐观图片（本地 dataURL + 压缩时已知的宽高比）优先于事件折叠块
          //（折叠块只剩 attachmentId，换了会丢掉尺寸占位、回到 80px 占位再撑开的老路）
          const keepImgs = (s.items[i].images && s.items[i].images.length) ? s.items[i].images : (images.length ? images : null)
          const keepFiles = (s.items[i].files && s.items[i].files.length) ? s.items[i].files : (files.length ? files : null)
          s.items[i] = { ...s.items[i], text: text || s.items[i].text, images: keepImgs, files: keepFiles, pending: false, failed: false, time: event.time }
          s.lastPreview = text || s.lastPreview
          if (text) s.lastPrompt = previewText(text)
          break
        }
      }
      // 插话回显兜底：队列广播的 source 是空对象（拿不到 rpcId），按文本对上就地转正，别重复上屏
      if (text) {
        const t24 = text.slice(0, 24)
        const j = s.items.findIndex((x) => x.kind === 'user' && x.steerEcho && t24 && (x.text || '').slice(0, 24) === t24)
        if (j >= 0) {
          const keepImgs2 = (s.items[j].images && s.items[j].images.length) ? s.items[j].images : (images.length ? images : null)
          const keepFiles2 = (s.items[j].files && s.items[j].files.length) ? s.items[j].files : (files.length ? files : null)
          s.items[j] = { ...s.items[j], text, images: keepImgs2, files: keepFiles2, pending: false, steerEcho: false, failed: false, time: event.time, seq: event.seq, rpcId: rid || s.items[j].rpcId }
          s.lastPreview = text || s.lastPreview
          if (text) s.lastPrompt = previewText(text)
          break
        }
      }
      s.items.push({ kind: 'user', text, images: images.length ? images : null, files: files.length ? files : null, time: event.time, seq: event.seq, rpcId: rid || null })
      s._qStale = true   // 「问过的问题」的缓存/计数作废，下次打开重算
      s.lastPreview = text || (images.length ? '[图片]' : '[文件]')
      s.lastPrompt = previewText(text) || (images.length ? '[图片]' : '[文件]')
      break
    }
    case 'turn/start':
      // 新的一轮开始：上一轮的最新回复不再代表「本轮」，先清掉，等尾部补拉到本轮文字
      s.turn = d.turn
      s.turnOpen = true
      s.livePreview = ''
      break
    case 'step/start':
      // 一步开始：记下发请求的时刻，用来算 TTFT
      s._step = { turn: d.turn, step: d.step, start: event.time, first: null }
      break
    case 'assistant/attempt': {
      // 同一步可能有重试：首 token 时间只认第一次拿到的（与宿主 session-stats 一致）
      const st = s._step
      if (st && st.turn === d.turn && st.step === d.step && st.first == null) {
        const first = streamFirstTokenTime(d.stream)
        if (first != null) st.first = first
      }
      break
    }
    case 'assistant/message': {
      // 结算这一步的耗时读数（早退前先记账，纯思考步也要算）
      const openStep = s._step && s._step.turn === d.turn && s._step.step === d.step ? s._step : null
      if (openStep) {
        const r = stepTiming(openStep, event, d)
        s._step = null
        const tt = s._turnTiming || (s._turnTiming = { llmMs: 0, ttftMs: null, ttftStep: null, decodeMs: 0, decodeTokens: 0, hasDecode: false })
        tt.llmMs += r.llmMs
        if (r.ttftMs !== null && (tt.ttftStep === null || d.step < tt.ttftStep)) { tt.ttftStep = d.step; tt.ttftMs = r.ttftMs }
        if (r.decodeMs !== null && r.outputTokens !== null) { tt.decodeMs += r.decodeMs; tt.decodeTokens += r.outputTokens; tt.hasDecode = true }
      }
      // usage 也要按步累计：纯思考步/工具步不渲染成气泡，但它们的 token 不能丢
      // （桌面的 deriveTurnTokenUsage 也是把本轮各次 attempt 的 usage 全部相加）
      if (d.usage) {
        const tu = s._turnUsage || (s._turnUsage = { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, has: false })
        const u = d.usage
        tu.input += u.inputTokens || 0
        tu.output += u.outputTokens || 0
        tu.total += u.totalTokens || 0
        tu.cacheRead += u.cacheReadTokens || 0
        tu.cacheWrite += u.cacheWriteTokens || 0
        tu.reasoning += u.reasoningTokens || 0
        tu.has = true
      }
      const m = d.message || {}
      const text = textOf(m.content)
      const reasoning = (m.content || []).filter((b) => b && (b.type === 'reasoning' || b.type === 'thinking')).map((b) => b.text || '').join('')
      if (!text.trim() && !reasoning.trim()) return
      endLive(s, d.turn, d.step)
      settleThinkDrawer(s)  // 抽屉若在直播这轮思考：熄灭「正在思考」徽标，正文保留
      // 「只有思考、没有正文」是每个工具步骤前的常态（一轮里能有上百条）：
      // 单独成条会渲染成一排空泡泡，所以先攒着，挂到下一条真正的内容上
      if (!text.trim()) { s._thinkBuf = (s._thinkBuf || '') + reasoning; break }
      s.items.push({ kind: 'assistant', mid: m.id || null, text, reasoning: takeThinkBuf(s) + reasoning, time: event.time, seq: event.seq, turn: d.turn, usage: d.usage || null })
      s.lastPreview = text
      s.livePreview = text
      prevDirtyClear(s.id)
      break
    }
    case 'assistant/chunk': {
      const c = d.chunk || {}
      if (c.type === 'text-delta' && typeof c.text === 'string') {
        if (!s.live || s.live.turn !== d.turn || s.live.step !== d.step) s.live = { turn: d.turn, step: d.step, texts: {} }
        s.live.texts[c.index] = (s.live.texts[c.index] || '') + c.text
        renderLive(s)
      } else if ((c.type === 'reasoning-delta' || c.type === 'thinking-delta') && typeof c.text === 'string') {
        // 思考流（事件路径）：与 WS 路径对称——中途进会话/断线续看时思考也能实时上屏（两路不同时激活，无重复）
        if (!s.live || s.live.turn !== d.turn || s.live.step !== d.step) s.live = { turn: d.turn, step: d.step, texts: {} }
        if (!s.live.reasoning) s.live.reasoning = {}
        s.live.reasoning[c.index] = (s.live.reasoning[c.index] || '') + c.text
        renderLive(s)
      } else if (c.type === 'block-end' && s.live && c.index !== undefined) {
        delete s.live.texts[c.index]
        if (s.live.reasoning) delete s.live.reasoning[c.index]
        renderLive(s)
      }
      break
    }
    case 'tool/call': {
      let args = {}
      try { args = JSON.parse(d.arguments || '{}') } catch (e) {}
      s.callArgs.set(d.callId, { name: d.name, args })
      s._pendingCalls.push(d.callId)
      // todo_write 不入时间线：它的内容已经挂在顶部的常驻任务条上，卡片只会是重复的 JSON
      if (d.name === 'todo_write') { s._todoCalls.add(d.callId); break }
      s.items.push({ kind: 'tool', callId: d.callId, name: d.name, args, state: 'run', result: '', time: event.time, reasoning: takeThinkBuf(s) })
      break
    }
    case 'tool/result': {
      const m = d.message || {}
      let callId = m.toolCallId || m.callId || (m.tool_use && m.tool_use.id) || null
      // 宿主的 tool/result 消息不带 callId（只有 source/content/role/id），按调用顺序出队配对；
      // 带 id 的就从待配对队列里摘掉，避免队列错位
      if (callId) {
        const qi = s._pendingCalls.indexOf(callId)
        if (qi >= 0) s._pendingCalls.splice(qi, 1)
      } else {
        callId = s._pendingCalls.shift() || null
      }
      if (callId && s._todoCalls.has(callId)) { s._todoCalls.delete(callId); break }  // 同上：todo_write 的结果卡也跳过
      let item = callId ? s.items.find((x) => x.kind === 'tool' && x.callId === callId) : null
      if (!item) {  // 兜底：最近一个未完成工具卡
        for (let i = s.items.length - 1; i >= 0; i--) if (s.items[i].kind === 'tool' && s.items[i].state === 'run') { item = s.items[i]; break }
      }
      const card = view && view.for === 'result' && view.view && typeof view.view.card === 'string' ? view.view.card : null
      const text = card || textOf(m.content) || (typeof m.content === 'string' ? m.content : '')
      if (item) {
        item.state = d.error ? 'err' : 'ok'
        item.result = text
        item.endTime = event.time
      } else {
        s.items.push({ kind: 'tool', callId: callId || null, name: 'tool', args: {}, state: d.error ? 'err' : 'ok', result: text, time: event.time, endTime: event.time })
      }
      break
    }
    case 'turn/start':
      s.running = true; s._curTurn = d.turn; s._turnStartAt = event.time
      if (!historical) voiceCancelScheduledSpeak()   // 新的一轮已开始：上一条回复的「稍后播报」作废，别打断用户刚发的消息
      s._step = null
      s._turnTiming = { llmMs: 0, ttftMs: null, ttftStep: null, decodeMs: 0, decodeTokens: 0, hasDecode: false }
      s._turnUsage = null
      startLiveTicker()
      break
    case 'turn/end': {
      s.running = false
      s.turnOpen = false
      if (S.current === s.id) seenMark(s.id, event.seq)   // 正看着：这轮的回复不用再标未读
      // 自动朗读（三态版）：语音=对讲全链路；朗读=同一管线的浮条表面。只播实时轮——
      // 重连快照里的历史 turn/end 不能把旧回复再播一遍（main 的 historical 守卫）。
      if (!historical) {
        const endMode = modeOf(s.id)
        if (endMode === 'voice' && s.loaded && S.current === s.id) {
          const lastA = [...s.items].reverse().find((i) => i.kind === 'assistant' && i.text && i.text.trim())
          if (lastA) voiceScheduleSpeak(s, lastA)
        } else if (endMode === 'read' && s.loaded && S.current === s.id) {
          const lastA = [...s.items].reverse().find((i) => i.kind === 'assistant' && i.text && i.text.trim())
          if (lastA) setTimeout(() => { if (S.current === s.id && modeOf(s.id) === 'read') readSpeak(s, lastA) }, 500)
        }
      }
      // 轮级统计：turn/start→turn/end 的时长 + 本轮各步 usage 汇总（事件驱动累计，纯思考/工具步不渲染但也要算）
      const durMs = s._turnStartAt ? Math.max(0, event.time - s._turnStartAt) : 0
      const curTurn = s._curTurn
      const timing = s._turnTiming || null
      const speed = timing && timing.hasDecode && timing.decodeMs > 0 ? timing.decodeTokens / (timing.decodeMs / 1000) : null
      const agg = s._turnUsage || null   // 事件驱动累计：不渲染成气泡的思考步/工具步也算
      const hadStart = !!s._turnStartAt
      let hostItem = null
      for (let i2 = s.items.length - 1; i2 >= 0; i2--) {
        const it2 = s.items[i2]
        if (it2.kind !== 'assistant' || it2.turn !== curTurn) continue
        it2.turnStats = { durMs, agg, turn: curTurn, timing, speed }
        hostItem = it2
        break   // 只挂本轮最后一条
      }
      // 轮起点落在加载窗口外（长任务会话）：补回真实起点，总时长不该显示成「—」
      if (hostItem && !hadStart) {
        const endAt = event.time
        backfillTurnStart(s, curTurn, (startAt) => {
          if (hostItem.turnStats) { hostItem.turnStats.durMs = Math.max(0, endAt - startAt); scheduleRender(s) }
        })
      }
      s._turnStartAt = null
      s._step = null
      s._turnTiming = null
      s._turnUsage = null
      stopLiveTicker()
      syncLivePill(s)   // 收掉实时 pill（正式 pill 由本轮最后一条助手消息承载）
      endLive(s, null, null)
      const r = d.reason || {}
      if (r.kind === 'error') {
        const msg = (r.error && (r.error.message || r.error.code)) || '未知错误'
        s.items.push({ kind: 'sys', text: '⚠️ 本轮出错：' + msg, time: event.time })
      } else if (r.kind === 'interrupted') {
        s.items.push({ kind: 'sys', text: '⏹ 已中断', time: event.time })
      }
      // 攒下来的思考若一直没等到承载它的内容（例如本轮只说了一句思考就结束），
      // 落成一条极简的「思考过程」行，既不丢内容也不产生空泡泡
      if (s._thinkBuf && s._thinkBuf.trim()) s.items.push({ kind: 'think', reasoning: takeThinkBuf(s), time: event.time })
      break
    }
    case 'session/title': if (d.title) s.title = d.title; break
    case 'feedback/message-put': {
      // 评价多端同步：桌面/别处刚评过 → 更新本会话评价表（表未加载则跳过，打开时的 list 会拿到最新）
      if (d && d.sessionId === s.id && d.item && s._fbLoaded && s._fb) {
        s._fb.set(d.item.messageId, d.item)
        if (S.current === s.id) scheduleRender(s)
      }
      break
    }
    case 'feedback/message-delete': {
      if (d && d.sessionId === s.id && d.messageId && s._fbLoaded && s._fb) {
        s._fb.delete(d.messageId)
        if (S.current === s.id) scheduleRender(s)
      }
      break
    }
    case 'compaction/summary': {
      // 压缩标记：案卷太厚时宿主把较早对话浓缩成摘要——时间线上一行可点开的交代
      s.items.push({ kind: 'sys', compact: { count: (d.shadowedSeqs || []).length, tokens: d.shadowedTokenCount || 0, summary: textOf(d.summary || []), model: d.model || '' }, time: event.time, seq: event.seq })
      if (S.current === s.id) scheduleRender(s)
      break
    }
    case 'schedule/change': {
      // 提醒变更（会话里建/删/改，或送达推进）：提醒中心缓存过期重拉；正在看就刷新
      if (S.rem.loaded) { S.rem.at = 0; loadReminders(true) }
      break
    }
    case 'deliverables/presented': {
      // 交付物：present 工具成功后宿主追加的持久事件（files[].path 为工作区绝对路径）
      const files = (d.files || []).filter((f) => f && f.path)
      if (files.length) {
        s.items.push({ kind: 'dels', files, turn: d.turn, seq: event.seq, time: event.time })
        if (S.current === s.id) { scheduleRender(s); updateDelsStrip(s) }
      }
      break
    }
    case 'workspace/changes': {
      // 本轮有文件改动（明细在宿主内存里，仅活会话可查）——工作区文件单顶部给入口
      s._wsChanged = { turn: d.turn, seq: event.seq }
      break
    }
    case 'compaction/end': {
      if (d && d.error) s.items.push({ kind: 'sys', text: '⚠ 自动压缩失败：' + d.error, time: event.time, seq: event.seq })
      break
    }
    case 'goal/change': {
      // 目标变更标记：create/edit/pause/resume/complete/clear → 极简系统行
      const opMap = { create: '已创建', edit: '已修改', pause: '已暂停', resume: '已恢复', complete: '已完成', clear: '已删除', blocked: '被卡住' }
      const label = opMap[d.operation] || d.operation
      s.items.push({ kind: 'sys', goalMark: '🎯 目标' + label, time: event.time, seq: event.seq })
      if (S.current === s.id) scheduleRender(s)
      break
    }
    case 'model/selection': {
      // 模型切换标记：渲染成极简系统行（→ 名字 · 强度），回看长会话能知道每段是哪个模型
      // 同一手势的连续选择（选模型、紧跟选强度）合并成一条，不刷屏
      const prev = s.items[s.items.length - 1]
      if (prev && prev.kind === 'sys' && prev.modelSel && event.time - (prev.time || 0) < 3000) prev.modelSel = { ...d }
      else s.items.push({ kind: 'sys', modelSel: { ...d }, time: event.time, seq: event.seq })
      if (S.current === s.id) scheduleRender(s)
      break
    }
  }
}

function endLive(s, turn, step) {
  if (!s.live) return
  if (turn === null || (s.live.turn === turn && s.live.step === step)) {
    s.live = null
    const node = $('#live-bubble')
    if (node) node.remove()
  }
}

/* ================= 渲染：工具卡 ================= */
const TOOL_ICONS = { bash: 'terminal', read: 'file', write: 'pencil', edit: 'pencil', glob: 'search', grep: 'search', todo_write: 'todo', subagent: 'robot', web_search: 'globe', web_fetch: 'globe' }
function toolSummary(item) {
  const a = item.args || {}
  const pick = a.command || a.file_path || a.path || a.pattern || a.query || a.url || a.description || a.label || a.objective
  if (pick) return String(pick)
  try { const j = JSON.stringify(a); return j.length > 90 ? j.slice(0, 90) + '…' : j } catch (e) { return '' }
}
function toolNode(item) {
  const card = el('div', 'tool-card')
  const qk = quoteKeyOf(item)
  if (qk) card.dataset.qk = qk
  const head = el('div', 'tool-head')
  head.setAttribute('role', 'button')
  head.setAttribute('tabindex', '0')
  head.setAttribute('aria-expanded', 'false')
  const ico = el('div', 'tool-ico')
  ico.appendChild(icon(TOOL_ICONS[item.name] || 'wrench', 15))
  const mid = el('div'); mid.style.minWidth = '0'; mid.style.flex = '1'
  mid.appendChild(el('div', 'tool-name', item.name))
  mid.appendChild(el('div', 'tool-sum', toolSummary(item)))
  const state = el('span', 'tool-state ' + (item.state === 'ok' ? 'ok' : item.state === 'err' ? 'err' : 'run'), item.state === 'ok' ? '✓' : item.state === 'err' ? '✕' : '…')
  const chev = el('span', 'tool-chev', '▶')
  head.append(ico, mid)
  // 这一步之前的思考挂在这张卡上（原本它是一条只有思考、没有正文的空泡泡）
  if (item.reasoning && item.reasoning.trim()) head.appendChild(thinkDot(() => openThink({ text: item.reasoning, live: false })))
  const tq = el('button', 'meta-ico')
  tq.type = 'button'
  tq.setAttribute('aria-label', '引用这次调用（命令+输出）')
  tq.innerHTML = ICONS.quote
  tq.onclick = (e) => { e.stopPropagation(); quoteNow(S.current, '工具·' + (item.name || '调用'), toolQuoteText(item), { kind: 'tool', key: quoteKeyOf(item) }) }
  head.appendChild(tq)
  head.append(state, chev)
  const body = el('div', 'tool-body')
  const pre = el('pre')
  pre.dataset.selectable = ''   // 选区片段引用：展开后可框选命令/输出
  pre.dataset.label = '工具·' + (item.name || '调用')
  let detail = ''
  if (item.name === 'bash' && item.args.command) detail += '$ ' + item.args.command + '\n'
  if (item.result) detail += (detail ? '\n' : '') + item.result
  if (!detail) { try { detail = JSON.stringify(item.args, null, 2) } catch (e) {} }
  const TRUNC = 4000
  const truncated = detail.length > TRUNC
  pre.textContent = detail.slice(0, TRUNC) || '(无输出)'
  body.appendChild(pre)
  if (truncated) body.appendChild(el('div', 'tool-trunc', '⚠ 输出超过 ' + TRUNC + ' 字符，已截断显示——点「复制」可取完整内容'))
  // 工具卡操作行：复制完整输出（构建日志/检索结果直接可取，不必手动框选）
  if (detail) {
    const acts = el('div', 'tool-acts')
    const cp = el('button', 'tool-copy2')
    cp.type = 'button'
    cp.textContent = '复制'
    cp.onclick = (e) => { e.stopPropagation(); copyText(detail, (ok) => toast(ok ? '已复制完整输出（' + detail.length + ' 字符）' : '复制失败，请重试', !ok)) }
    acts.appendChild(cp)
    body.appendChild(acts)
  }
  const toggle = () => { card.classList.toggle('open'); head.setAttribute('aria-expanded', card.classList.contains('open') ? 'true' : 'false') }
  head.onclick = toggle
  head.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }
  card.append(head, body)
  return card
}
/* 连续工具调用收成一组：运行中默认展开（还能看到它在干什么），轮结束后默认收起，
   让最终回答回到视线；用户点过展开/收起的状态存在 s._runOpen 里，重渲染不丢。 */
function toolRunNode(s, run) {
  const key = 'run:' + (run[0].callId || run[0].time)
  const running = run.some((t) => t.state === 'run')
  const hasErr = run.some((t) => t.state === 'err')
  const explicit = s._runOpen && s._runOpen.get(key)
  const open = explicit != null ? explicit : running
  const card = el('div', 'tool-run' + (open ? ' open' : ''))
  const head = el('button', 'tool-run-head')
  head.type = 'button'
  head.setAttribute('aria-expanded', open ? 'true' : 'false')
  const ico = el('span', 'tool-run-ico'); ico.appendChild(icon('wrench', 15))
  const mid = el('div', 'tool-run-mid')
  mid.appendChild(el('div', 'tool-run-title', '执行了 ' + run.length + ' 步'))
  const counts = new Map()
  for (const t of run) { const n = t.name || 'tool'; counts.set(n, (counts.get(n) || 0) + 1) }
  let types = [...counts.entries()].slice(0, 3).map(([n, c]) => n + ' ×' + c).join(' · ')
  if (counts.size > 3) types += ' 等'
  const start = Math.min(...run.map((t) => t.time || Infinity))
  const end = Math.max(...run.map((t) => t.endTime || t.time || 0))
  const dur = start !== Infinity && end > start ? fmtDur(end - start) : ''
  const sum = [types, dur].filter(Boolean).join(' · ')
  if (sum) mid.appendChild(el('div', 'tool-run-sum', sum))
  head.appendChild(ico)
  head.appendChild(mid)
  head.appendChild(el('span', 'tool-run-state ' + (running ? 'run' : hasErr ? 'err' : 'ok'), running ? '运行中' : hasErr ? '有错误' : '完成'))
  head.appendChild(el('span', 'tool-run-chev', '▶'))
  const body = el('div', 'tool-run-body')
  for (const item of run) body.appendChild(toolNode(item))
  head.onclick = () => {
    const next = !card.classList.contains('open')
    card.classList.toggle('open', next)
    head.setAttribute('aria-expanded', next ? 'true' : 'false')
    if (!s._runOpen) s._runOpen = new Map()
    s._runOpen.set(key, next)
    vibrate(6)
  }
  card.append(head, body)
  return card
}

/* ================= 渲染：审批 / 提问 ================= */
/* 高风险命令：允许前需要二次确认，避免误触放行 */
const DANGER_RE = /(rm\s+-[a-z]*[rf]|\bsudo\b|\bmkfs\b|\bdd\s+if=|git\s+push\b[^\n]*--force|drop\s+table|truncate\s+table|chmod\s+-R\s+777|>\s*\/dev\/sd)/i

function approvalNode(s, a) {
  const card = el('div', 'approval-card')
  const head = el('div', 'approval-head')
  const ico = el('div', 'a-ico'); ico.appendChild(icon('warn', 17))
  head.appendChild(ico)
  const ht = el('div')
  ht.appendChild(el('div', 'a-title', a.toolName + ' 请求你的批准'))
  ht.appendChild(el('div', 'a-sub', a.outcome ? '已处理' : '等待你的决定'))
  head.appendChild(ht)
  card.appendChild(head)
  const call = a.callId && s.callArgs.get(a.callId)
  const cmd = call ? (call.args.command || call.args.file_path || JSON.stringify(call.args)) : ''
  if (cmd) {
    const full = String(cmd)
    const truncated = full.length > 600
    const cmdEl = el('div', 'approval-cmd', truncated ? full.slice(0, 600) + '…' : full)
    card.appendChild(cmdEl)
    if (truncated) {
      // 审批恰恰需要看全参数才能决策：截断处可展开
      const more = el('button', 'cmd-more', '展开全文（' + full.length + ' 字符）')
      more.type = 'button'
      more.onclick = () => { cmdEl.textContent = full; more.remove() }
      card.appendChild(more)
    }
    if (DANGER_RE.test(full)) a._danger = true
  }
  if (a.reason) card.appendChild(el('div', 'approval-reason', a.reason))
  if (a.outcome) {
    const done = el('div', 'approval-done ' + (a.outcome === 'allowed-once' ? 'ok' : a.outcome === 'rejected' ? 'no' : 'mut'))
    const OUTCOME_ZH = { 'allowed-once': '已允许 ✓', 'rejected': '已拒绝 ✕', 'decided-elsewhere': '已在其它端处理', 'cancelled': '已取消' }
    done.textContent = OUTCOME_ZH[a.outcome] || '已处理'
    card.appendChild(done)
    return card
  }
  if (a._danger) card.appendChild(el('div', 'approval-danger', '⚠️ 检测到高风险命令，「允许」需再点一次确认'))
  const btns = el('div', 'approval-btns')
  const deny = el('button', 'b-deny', '拒绝')
  const allow = el('button', 'b-allow', '允许一次')
  deny.onclick = async () => {
    a.outcome = 'rejected'; vibrate(12); rerenderApproval(s, a)
    const ok = await answerWaterfall(a.eventId || a.approvalId, { kind: 'result', value: 'rejected' })
    if (!ok) { toast('发送失败，请重试', true); a.outcome = null; rerenderApproval(s, a) }
    refreshBadges()
  }
  let armed = false, armTimer = null
  allow.onclick = async () => {
    if (a._danger && !armed) {
      armed = true
      allow.textContent = '再次点击确认允许'
      allow.classList.add('armed')
      vibrate([30, 40, 30])
      armTimer = setTimeout(() => { armed = false; allow.textContent = '允许一次'; allow.classList.remove('armed') }, 3000)
      return
    }
    clearTimeout(armTimer)
    a.outcome = 'allowed-once'; vibrate(12); rerenderApproval(s, a)
    const ok = await answerWaterfall(a.eventId || a.approvalId, { kind: 'result', value: 'allowed-once' })
    if (!ok) { toast('发送失败，请重试', true); a.outcome = null; rerenderApproval(s, a) }
    refreshBadges()
  }
  btns.append(deny, allow)
  card.appendChild(btns)
  return card
}
function rerenderApproval(s, a) {
  const old = $('#ap-' + cssId(a.approvalId))
  if (old) { const n = approvalNode(s, a); n.id = 'ap-' + cssId(a.approvalId); old.replaceWith(n) }
}
const cssId = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, '_')

function questionNode(s, q) {
  const card = el('div', 'ask-card')
  card.id = 'q-' + cssId(q.rpcId)
  const head = el('div', 'approval-head')
  const ico = el('div', 'a-ico'); ico.appendChild(icon('ask', 17))
  head.appendChild(ico)
  const ht = el('div')
  ht.appendChild(el('div', 'a-title', 'Agent 提问'))
  ht.appendChild(el('div', 'a-sub', q.outcome ? '已处理' : '等待你的回答'))
  head.appendChild(ht)
  card.appendChild(head)
  if (q.outcome) {
    card.appendChild(el('div', 'ask-done', q.outcome === 'answered' ? '已回答 ✓' : '已取消'))
    // 保留已提交的答案摘要，方便回溯「我当时答了什么」
    if (q.outcome === 'answered' && Array.isArray(q.answerSummary)) {
      for (const line of q.answerSummary) card.appendChild(el('div', 'ask-ans', line))
    }
    return card
  }
  const answers = []
  q.questions.forEach((question, qi) => {
    const ans = { id: question.id, selected: [], custom: undefined }
    answers.push(ans)
    card.appendChild(el('div', 'ask-q', question.question))
    if (question.detail) card.appendChild(el('div', 'ask-q-detail', question.detail))
    const multi = question.multiSelect === true
    ;(question.options || []).forEach((opt) => {
      const row = btnize(el('div', 'ask-opt' + (multi ? ' multi' : '')))
      const radio = el('span', 'radio')
      const txt = el('span')
      txt.appendChild(el('div', 'o-label', opt.label))
      if (opt.description) txt.appendChild(el('div', 'o-desc', opt.description))
      row.append(radio, txt)
      row.onclick = () => {
        vibrate(8)
        if (multi) {
          const i = ans.selected.indexOf(opt.label)
          if (i >= 0) { ans.selected.splice(i, 1); row.classList.remove('sel') } else { ans.selected.push(opt.label); row.classList.add('sel') }
        } else {
          card.querySelectorAll('[data-qi="' + qi + '"]').forEach((o) => o.classList.remove('sel'))
          ans.selected = [opt.label]
          ans.custom = undefined
          const custom = $('[data-custom="' + qi + '"]', card); if (custom) custom.value = ''
          row.classList.add('sel')
        }
        refreshSubmit()
      }
      row.dataset.qi = qi
      card.appendChild(row)
    })
    const customWrap = el('div', 'ask-custom')
    const input = el('input')
    input.placeholder = multi ? '补充说明（可选）' : '或输入自定义回答…'
    input.dataset.custom = qi
    input.oninput = () => {
      if (!multi && input.value.trim()) {
        card.querySelectorAll('[data-qi="' + qi + '"]').forEach((o) => o.classList.remove('sel'))
        ans.selected = []
      }
      ans.custom = input.value.trim() || undefined
      refreshSubmit()
    }
    customWrap.appendChild(input)
    card.appendChild(customWrap)
  })
  const actions = el('div', 'ask-actions')
  const cancel = el('button', 'ask-cancel', '取消')
  const submit = el('button', 'ask-submit', '提交回答')
  const refreshSubmit = () => {
    const ok = answers.every((a) => a.selected.length > 0 || (a.custom && a.custom.trim()))
    submit.classList.toggle('on', ok)
  }
  cancel.onclick = async () => { q.outcome = 'cancelled'; rerenderQuestion(s, q); await answerWaterfall(q.rpcId, { kind: 'rejected', error: { name: 'cancelled', message: 'cancelled from mobile' } }); refreshBadges() }
  submit.onclick = async () => {
    if (!submit.classList.contains('on')) return
    q.answerSummary = answers.map((a) => {
      const parts = a.selected.slice()
      if (a.custom) parts.push(a.custom)
      return parts.join('、')
    }).filter(Boolean)
    q.outcome = 'answered'; vibrate(12); rerenderQuestion(s, q)
    const ok = await answerWaterfall(q.rpcId, { kind: 'result', value: { answers } })
    if (!ok) { toast('发送失败，请重试', true); q.outcome = null; rerenderQuestion(s, q) }
    refreshBadges()
  }
  actions.append(cancel, submit)
  card.appendChild(actions)
  return card
}
function rerenderQuestion(s, q) {
  const old = $('#q-' + cssId(q.rpcId))
  if (old) old.replaceWith(questionNode(s, q))
}

/* ================= 渲染：对话 ================= */
function chatScrollEl() { return $('#chat-scroll') }
function nearBottom(sc) { return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120 }
/* 用户真实滚动输入是否还在进行（触摸未抬手 / 滚轮刚有输入）。
 * scroll 事件分不清程序化写入和用户滚动（重负载下还会滞后上百毫秒），所以「不抢滚动权」只认真实输入事件。 */
function userDrivingScroll(sc) {
  return !!sc && (!!sc._touching || Date.now() < (sc._wheelUntil || 0))
}
/* 钉在底部。iOS WebKit 在惯性滚动/键盘聚焦期间会丢弃单次 scrollTop 赋值——
 * 下一帧再确认一次；用户一旦开始滑动立即放弃，不抢滚动权（hard=强制落底，如首次打开/自己发消息） */
function scrollBottom(sc, force, hard) {
  if (!(force || nearBottom(sc))) return
  if (!hard && userDrivingScroll(sc)) return
  sc._lastStick = Date.now()
  sc._selfScrollAt = Date.now()
  sc.scrollTop = sc.scrollHeight
  requestAnimationFrame(() => {
    if (!hard && userDrivingScroll(sc)) return
    if (Math.abs(sc.scrollHeight - sc.scrollTop - sc.clientHeight) < 160) { sc._selfScrollAt = Date.now(); sc.scrollTop = sc.scrollHeight }
  })
}

/* 「↓」pill 状态机：不在底部→显示「↓」；有新内容→「↓ 新消息」；回到底部→隐藏 */
function updateJumpPill() {
  const p = $('#new-msg-pill')
  if (!p) return
  const sc = chatScrollEl()
  if (!sc || !S.current) { p.classList.remove('show'); return }
  const away = !nearBottom(sc)
  const hasNew = !!sess(S.current)._newBelow
  if (!away) { sess(S.current)._newBelow = false; p.classList.remove('show'); return }
  p.textContent = hasNew ? '↓ 新消息' : '↓'
  p.classList.add('show')
}
function showNewMsgPill() {
  if (!S.current) return
  sess(S.current)._newBelow = true
  updateJumpPill()
}
function hideNewMsgPill() { const p = $('#new-msg-pill'); if (p) p.classList.remove('show') }

/* 图片查看器：单图也能当 1/1 画廊；多图左右滑，双击/按钮缩放，保存/分享。 */
const imgView = {
  s: null, images: [], index: 0, zoom: 1, panX: 0, panY: 0,
  opener: null, open: false, token: 0, drag: null, swipe: null,
}

function ensureImageViewer() {
  let ov = $('#img-viewer')
  if (ov) return ov
  ov = el('div', 'img-viewer')
  ov.id = 'img-viewer'
  ov.setAttribute('role', 'dialog')
  ov.setAttribute('aria-modal', 'true')
  ov.setAttribute('aria-label', '图片预览')
  ov.setAttribute('aria-hidden', 'true')

  const top = el('div', 'ig-top')
  const close = el('button', 'ig-btn')
  close.type = 'button'; close.id = 'ig-close'; close.setAttribute('aria-label', '关闭图片预览')
  close.appendChild(icon('close', 18))
  const count = el('span', 'ig-count'); count.id = 'ig-count'
  const share = el('button', 'ig-btn')
  share.type = 'button'; share.id = 'ig-share'; share.setAttribute('aria-label', '分享图片')
  share.appendChild(icon('share', 18))
  top.append(close, count, share)

  const prev = el('button', 'ig-nav ig-prev')
  prev.type = 'button'; prev.id = 'ig-prev'; prev.setAttribute('aria-label', '上一张')
  prev.appendChild(icon('back', 18))
  const next = el('button', 'ig-nav ig-next')
  next.type = 'button'; next.id = 'ig-next'; next.setAttribute('aria-label', '下一张')
  next.appendChild(icon('chev', 18))

  const stage = el('div', 'ig-stage'); stage.id = 'ig-stage'
  const img = el('img'); img.id = 'ig-img'; img.alt = ''; img.draggable = false
  const status = el('div', 'ig-status'); status.id = 'ig-status'; status.hidden = true
  stage.append(img, status)

  const bottom = el('div', 'ig-bottom')
  const caption = el('div', 'ig-caption'); caption.id = 'ig-caption'
  const meta = el('div', 'ig-meta'); meta.id = 'ig-meta'
  const cap = el('div', 'ig-cap'); cap.append(caption, meta)
  const actions = el('div', 'ig-actions')
  const zoomOut = el('button', 'ig-act')
  zoomOut.type = 'button'; zoomOut.id = 'ig-zoom-out'; zoomOut.setAttribute('aria-label', '缩小图片'); zoomOut.title = '缩小'
  zoomOut.appendChild(icon('zoomOut', 16))
  const zoomIn = el('button', 'ig-act')
  zoomIn.type = 'button'; zoomIn.id = 'ig-zoom-in'; zoomIn.setAttribute('aria-label', '放大图片'); zoomIn.title = '放大'
  zoomIn.appendChild(icon('zoomIn', 16))
  const save = el('button', 'ig-act ig-save')
  save.type = 'button'; save.id = 'ig-save'; save.setAttribute('aria-label', '保存图片')
  save.append(icon('download', 15), document.createTextNode('保存'))
  actions.append(zoomOut, zoomIn, save)
  bottom.append(cap, actions)
  ov.append(top, prev, stage, next, bottom)
  document.body.appendChild(ov)

  close.onclick = closeImageGallery
  share.onclick = shareGalleryImage
  prev.onclick = () => moveGallery(-1)
  next.onclick = () => moveGallery(1)
  zoomOut.onclick = () => setGalleryZoom(imgView.zoom - 1)
  zoomIn.onclick = () => setGalleryZoom(imgView.zoom + 1)
  save.onclick = saveGalleryImage
  img.addEventListener('dblclick', () => setGalleryZoom(imgView.zoom > 1 ? 1 : 2))

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return
    if (imgView.zoom > 1) {
      imgView.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, panX: imgView.panX, panY: imgView.panY }
      stage.classList.add('is-dragging')
      try { stage.setPointerCapture(e.pointerId) } catch (err) {}
    } else {
      imgView.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
  })
  stage.addEventListener('pointermove', (e) => {
    if (!imgView.drag || imgView.drag.id !== e.pointerId) return
    imgView.panX = imgView.drag.panX + (e.clientX - imgView.drag.x)
    imgView.panY = imgView.drag.panY + (e.clientY - imgView.drag.y)
    applyGalleryZoom()
  })
  stage.addEventListener('pointerup', (e) => {
    if (imgView.drag && imgView.drag.id === e.pointerId) {
      imgView.drag = null
      stage.classList.remove('is-dragging')
      return
    }
    if (imgView.swipe && imgView.swipe.id === e.pointerId) {
      const dx = e.clientX - imgView.swipe.x
      const dy = e.clientY - imgView.swipe.y
      imgView.swipe = null
      if (Math.abs(dx) > 46 && Math.abs(dx) > Math.abs(dy) * 1.2) moveGallery(dx < 0 ? 1 : -1)
    }
  })
  stage.addEventListener('pointercancel', () => {
    imgView.drag = null
    imgView.swipe = null
    stage.classList.remove('is-dragging')
  })
  ov.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') return trapGalleryFocus(e)
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveGallery(-1) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveGallery(1) }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setGalleryZoom(imgView.zoom + 1) }
    else if (e.key === '-') { e.preventDefault(); setGalleryZoom(imgView.zoom - 1) }
  })
  return ov
}

function currentGalleryImage() {
  return imgView.images[imgView.index] || null
}

function setGalleryStatus(text, kind) {
  const st = $('#ig-status')
  const stage = $('#ig-stage')
  if (!st) return
  st.className = 'ig-status' + (kind ? ' ' + kind : '')
  st.textContent = ''
  if (!text) { st.hidden = true; if (stage) stage.classList.remove('is-loading'); return }
  st.hidden = false
  if (stage) stage.classList.toggle('is-loading', kind !== 'error')
  if (kind === 'error') {
    const copy = el('span', 'ig-status-t', text)
    const retry = el('button', 'ig-retry', '重试')
    retry.type = 'button'
    retry.onclick = (e) => { e.stopPropagation(); loadGalleryImage() }
    st.append(copy, retry)
  } else {
    st.textContent = text
  }
}

function applyGalleryZoom() {
  const img = $('#ig-img')
  if (!img) return
  img.style.transform = 'translate3d(' + imgView.panX + 'px, ' + imgView.panY + 'px, 0) scale(' + imgView.zoom + ')'
  const stage = $('#ig-stage')
  if (stage) stage.classList.toggle('is-zoomed', imgView.zoom > 1)
}

function setGalleryZoom(next) {
  imgView.zoom = Math.max(1, Math.min(3, next || 1))
  if (imgView.zoom === 1) { imgView.panX = 0; imgView.panY = 0 }
  applyGalleryZoom()
}

function loadGalleryImage() {
  const image = currentGalleryImage()
  const img = $('#ig-img')
  if (!image || !img) return
  const token = ++imgView.token
  imgView.zoom = 1; imgView.panX = 0; imgView.panY = 0
  img.classList.remove('is-loaded')
  img.removeAttribute('src')
  img.alt = imageName(image, imgView.index)
  img.style.transform = 'translate3d(0, 0, 0) scale(1)'
  setGalleryStatus('加载中…')
  const reveal = (url) => {
    if (token !== imgView.token) return
    img.onload = () => {
      if (token !== imgView.token) return
      img.classList.add('is-loaded')
      setGalleryStatus('')
      if (img.naturalWidth && !image.width) {
        image.width = img.naturalWidth
        image.height = img.naturalHeight
        updateGalleryCaption()
      }
    }
    img.onerror = () => {
      if (token !== imgView.token) return
      setGalleryStatus('图片加载失败 · 点按重试', 'error')
    }
    img.src = url
  }
  if (image.previewUrl || image.src) return reveal(image.previewUrl || image.src)
  const cached = image.attachmentId && attachCache.get(image.attachmentId)
  if (cached && cached.url) return reveal(cached.url)
  attachmentUrl(imgView.s, image)
    .then((url) => { if (token === imgView.token) reveal(url) })
    .catch(() => { if (token === imgView.token) setGalleryStatus('图片加载失败 · 点按重试', 'error') })
}

function updateGalleryCaption() {
  const image = currentGalleryImage()
  if (!image) return
  const name = imageName(image, imgView.index)
  const elName = $('#ig-caption')
  const elMeta = $('#ig-meta')
  if (elName) elName.textContent = name
  const parts = []
  if (image.mediaType) parts.push(image.mediaType.replace('image/', '').toUpperCase())
  if (image.width && image.height) parts.push(image.width + ' × ' + image.height)
  if (elMeta) elMeta.textContent = parts.join(' · ')
}

function renderImageViewer() {
  const image = currentGalleryImage()
  if (!image) return
  const total = imgView.images.length
  const count = $('#ig-count')
  if (count) count.textContent = (imgView.index + 1) + ' / ' + total
  const prev = $('#ig-prev'), next = $('#ig-next')
  if (prev) prev.hidden = total < 2
  if (next) next.hidden = total < 2
  updateGalleryCaption()
  const img = $('#ig-img')
  if (img) img.alt = imageName(image, imgView.index)
  loadGalleryImage()
}

function openImageGallery(s, images, index, opener) {
  const usable = (images || []).filter((im) => im && (im.previewUrl || im.attachmentId || im.src))
  if (!usable.length) return
  imgView.s = s
  imgView.images = usable
  imgView.index = Math.max(0, Math.min(index || 0, usable.length - 1))
  imgView.opener = opener || document.activeElement
  imgView.open = true
  imgView.zoom = 1; imgView.panX = 0; imgView.panY = 0
  ensureImageViewer()
  renderImageViewer()
  ovSet('img-viewer', true)
  setTimeout(() => { const c = $('#ig-close'); if (c) c.focus({ preventScroll: true }) }, 30)
}

function closeImageGallery() {
  if (!imgView.open) return
  imgView.open = false
  imgView.token++
  imgView.images = []
  imgView.s = null
  imgView.zoom = 1; imgView.panX = 0; imgView.panY = 0
  ovSet('img-viewer', false)
  const opener = imgView.opener
  imgView.opener = null
  if (opener && opener.isConnected) setTimeout(() => { try { opener.focus({ preventScroll: true }) } catch (e) {} }, 0)
}

function moveGallery(delta) {
  const total = imgView.images.length
  if (total < 2) return
  imgView.index = (imgView.index + delta + total) % total
  imgView.zoom = 1; imgView.panX = 0; imgView.panY = 0
  renderImageViewer()
}

function galleryFileName() {
  const image = currentGalleryImage()
  let name = (image && image.name) || 'image'
  if (!/\.\w+$/.test(name)) {
    const sub = ((image && image.mediaType) || 'image/png').split('/')[1] || 'png'
    name += '.' + sub.replace('jpeg', 'jpg')
  }
  return name
}

function galleryLoadedSrc() {
  const img = $('#ig-img')
  if (!img || !img.classList.contains('is-loaded')) return ''
  return img.getAttribute('src') || ''
}

function saveGalleryImage() {
  const src = galleryLoadedSrc()
  if (!src) { toast('图片还在加载', true); return }
  // Data URL 直接挂 download 在部分 WebKit/Headless 会变成导航而不是下载；
  // 先转成 Blob URL，再触发下载，页面不会被替换。
  fetch(src)
    .then((r) => r.blob())
    .then((blob) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = galleryFileName()
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
      toast('已开始保存图片')
    })
    .catch(() => toast('保存失败，请长按图片使用系统菜单', true))
}

async function shareGalleryImage() {
  const src = galleryLoadedSrc()
  if (!src) { toast('图片还在加载', true); return }
  try {
    const blob = await (await fetch(src)).blob()
    const file = new File([blob], galleryFileName(), { type: blob.type || (currentGalleryImage() && currentGalleryImage().mediaType) || 'image/png' })
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '图片' })
      return
    }
  } catch (e) {
    if (/abort/i.test(String((e && e.message) || e))) return
  }
  saveGalleryImage()
}

function trapGalleryFocus(e) {
  const ov = $('#img-viewer')
  if (!ov) return
  const nodes = Array.from(ov.querySelectorAll('button:not([disabled])')).filter((n) => n.offsetParent !== null)
  if (!nodes.length) return
  const first = nodes[0], last = nodes[nodes.length - 1]
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
}

function skeletonNode() {
  const w = el('div', 'sk-wrap')
  w.appendChild(el('div', 'sk-bubble sk-user'))
  w.appendChild(el('div', 'sk-bubble sk-bot'))
  w.appendChild(el('div', 'sk-bubble sk-bot w60'))
  return w
}

function renderChat(s, forceScroll) {
  if (S.current !== s.id) return
  // 幽灵清扫：double-steer / 事件先到等竞态下留下的「永远插话中」回显——
  // 同文本已有落地消息的删掉；既无原文又无图片的空回显（旧竞态产物）永远对不上事件，也直接清掉
  if (s.items.some((x) => x.steerEcho)) {
    const settled = s.items.filter((x) => x.kind === 'user' && !x.steerEcho && !x.pending).map((x) => (x.text || '').slice(0, 24))
    s.items = s.items.filter((x) => !(x.steerEcho && (
      (!x.text && !(x.images && x.images.length) && !(x.files && x.files.length)) ||
      ((x.text || '').slice(0, 24) !== '' && settled.includes((x.text || '').slice(0, 24)))
    )))
  }
  const sc = chatScrollEl()
  if (!sc) return
  // 钉不钉看「用户意图」而不是此刻位置：图片撑开/内容抖动造成的瞬时脱底不该永久取消跟随；
  // 只有用户真的上滑才置 follow=false。用户手势进行中先按锚点守住视野（不抢滚动、清空重建也不跳位）。
  const stick = !!forceScroll || (s.follow && !userDrivingScroll(sc))
  // 不在底部时先记下「视野顶部那条内容」：清空重建会把 scrollTop 夹回 0（阅读位置直接跳回最上面），
  // 重建后按锚点对回原位——翻页插入旧消息、运行中刷新、图片解码都走这一条路
  const anchor = stick ? null : captureAnchor(sc)
  sc.textContent = ''
  // 更早的消息滚动到顶自动加载（无感），不再给用户一个按钮
  if (s.hasMore) sc.appendChild(el('div', 'auto-load-hint', '· 上滑加载更早 ·'))
  let lastDay = ''
  for (let i = 0; i < s.items.length; i++) {
    const item = s.items[i]
    if (item.time) {
      const day = new Date(item.time).toDateString()
      if (day !== lastDay) { lastDay = day; sc.appendChild(el('div', 'day-sep', dayLabel(item.time))) }
    }
    if (item.kind === 'tool') {
      let j = i
      while (j + 1 < s.items.length && s.items[j + 1].kind === 'tool') j++
      const run = s.items.slice(i, j + 1)
      if (run.length >= 2) {
        const node = toolRunNode(s, run)
        const k = itemKey(run[0])
        if (k && node.dataset) node.dataset.k = k
        sc.appendChild(node)
        i = j
        continue
      }
    }
    sc.appendChild(itemNode(s, item))
  }
  renderChatPending(s, sc)
  reapplyFlash(s, sc)   // 跳转高亮跨重建续命
  syncLivePill(s)   // 运行中的轮：实时统计 pill（挂在刚刷出来的节点上）
  if (anchor) restoreAnchor(sc, anchor)
  refreshChatChrome(s)
  scrollBottom(sc, stick, !!forceScroll)
}
/* 会话视图的低频重渲染：事件流期间合并到每 ~80ms 一次 */
const renderTimers = new Map()
function scheduleRender(s) {
  if (renderTimers.has(s.id)) return
  renderTimers.set(s.id, setTimeout(() => {
    renderTimers.delete(s.id)
    renderChat(s)
    const sc = chatScrollEl()
    if (S.current === s.id && sc && !nearBottom(sc)) showNewMsgPill()
  }, 80))
}
let listTimer = null
function renderListSoon() {
  if (listTimer) return
  listTimer = setTimeout(() => { listTimer = null; renderList() }, 300)
}
/* ================= 任意内容引用（原文高亮 + 编号气泡） ================= */
/* 引用不只是拼进提示词：被引用的原文要能看见、能管理。选中片段后记下消息 key +
   文本偏移；聊天区重建后把片段重新包成 <mark>，旁边挂一个带序号的小气泡。点气泡
   打开原来的注解面板，改注解/删除都走同一条数据。 */
const MAX_QUOTES = 12
const QUOTE_WARN_CHARS = 8000
const quoteDrafts = new Map()   // sessionId → [{id, label, text, note, anchor}]
const quotesOf = (sid) => { if (!quoteDrafts.has(sid)) quoteDrafts.set(sid, []); return quoteDrafts.get(sid) }
let quoteSeq = 0
const quoteChars = (arr) => arr.reduce((n, q) => n + String(q.text || '').length, 0)
const quoteHasNote = (q) => !!(q.note && q.note.trim())
function sameQuoteAnchor(a, b) {
  if (!a || !b) return false
  if (a.kind !== b.kind || a.key !== b.key) return false
  if (a.kind === 'range') return a.sel === b.sel && a.exact === b.exact && a.occurrence === b.occurrence
  if (a.kind === 'message') return a.sel === b.sel
  return true   // 'tool'：同一次工具调用只留一条
}
function addQuote(sid, label, text, anchor) {
  const arr = quotesOf(sid)
  const clean = String(text || '').trim()
  // 同一条原文不重复加；用户再点一次 ❝ 就把已有的那条打开
  const dup = arr.findIndex((q) => anchor ? sameQuoteAnchor(q.anchor, anchor) : (!q.anchor && q.label === label && q.text === clean))
  if (dup >= 0) return dup
  if (arr.length >= MAX_QUOTES) { toast('最多同时引用 ' + MAX_QUOTES + ' 条', true); return -1 }
  const before = quoteChars(arr)
  arr.push({ id: ++quoteSeq, label, text: clean, note: '', anchor: anchor || null })
  if (quoteChars(arr) > QUOTE_WARN_CHARS && before <= QUOTE_WARN_CHARS) toast('引用原文已较长，会占用较多上下文', false)
  vibrate(8)
  renderQuoteStrip()
  return arr.length - 1
}
/* ❝ 一键引用：加完立刻打开注解面板（点引用就是想写注解；iOS 要在同一个手势里同步 focus）。 */
function quoteNow(sid, label, text, anchor) {
  const i = addQuote(sid, label, text, anchor)
  if (i >= 0) openQuoteSheet(sid, i)
}
/* 工具调用的引用全文：命令 + 输出（超长截断） */
function toolQuoteText(item) {
  let t = ''
  if (item.name === 'bash' && item.args && item.args.command) t += '$ ' + item.args.command + '\n'
  if (item.result) t += (t ? '\n' : '') + item.result
  if (!t) { try { t = JSON.stringify(item.args, null, 2) } catch (e) { t = '' } }
  return t.length > 1500 ? t.slice(0, 1500) + '\n…（已截断）' : t
}
/* 发送编排：引用块 > [来源] + 【注】 + 正文 —— 协议只有 text，引用必须拼进文本（模型实际所见） */
function composeQuoted(quotes, body) {
  const parts = []
  for (const q of quotes) {
    parts.push('> [' + q.label + '] ' + q.text.replace(/\n/g, '\n> '))
    if (q.note && q.note.trim()) parts.push('【注】' + q.note.trim())
    parts.push('')
  }
  if (body && body.trim()) parts.push(body.trim())
  return parts.join('\n')
}
/* 回读解析：把宿主存回的引用文本还原成结构（重进会话后气泡仍显示成分层引用块） */
function parseQuotedMessage(text) {
  if (typeof text !== 'string' || !/^> \[/.test(text)) return null
  const lines = text.split('\n')
  const quotes = []
  let i = 0
  while (i < lines.length) {
    while (i < lines.length && lines[i] === '') i++   // 跳过引用块之间的空行
    if (i >= lines.length || !lines[i].startsWith('> ')) break
    const m = lines[i].match(/^> \[([^\]]+)\] ?(.*)$/)
    const label = m ? m[1] : ''
    let t = m ? m[2] : lines[i].slice(2)
    i++
    while (i < lines.length && lines[i].startsWith('> ') && !/^> \[/.test(lines[i])) { t += '\n' + lines[i].slice(2); i++ }
    const q = { label, text: t, note: '' }
    // 【注】可以多行：读到空行或下一条引用为止（注解里的换行必须还原，否则尾巴会漏进正文）
    if (i < lines.length && lines[i].indexOf('【注】') === 0) {
      const nl = [lines[i].slice(3)]
      i++
      while (i < lines.length && lines[i] !== '' && !lines[i].startsWith('> [')) { nl.push(lines[i]); i++ }
      q.note = nl.join('\n')
    }
    quotes.push(q)
  }
  const body = lines.slice(i).join('\n').replace(/^\n+/, '')
  return { quotes, body }
}
/* 引用条（输入框上方）：逐条引用卡横向滑动展示，圆标编号与原文里的数字气泡一一对应。
 * - 点某张引用卡：定位到该条引用在原文里的高亮/编号位置（点哪条跳哪条，不再固定第一条）；
 * - 要修改/打开注解：到定位后的原文位置点对应的数字气泡（气泡点按即打开该条注解面板）；
 * - 卡片上的 ✕：直接移除这一条引用（其余引用自动重排编号）。 */
function renderQuoteStrip() {
  const strip = $('#quote-strip')
  if (!strip) return
  const arr = S.current ? quotesOf(S.current) : []
  strip.classList.toggle('show', arr.length > 0)
  strip.textContent = ''
  // 横向滑动/惯性滚动期间抑制卡片与 ✕ 的误触 click（松手合成 click、惯性滚动中误碰）
  if (!strip._hScrollBound) {
    strip._hScrollBound = true
    strip.addEventListener('scroll', () => { strip._lastHScrollAt = Date.now() }, { passive: true })
    strip.addEventListener('touchstart', (e) => {
      const t = e.touches && e.touches[0]
      strip._downX = t ? t.clientX : 0
      strip._hDragged = false
    }, { passive: true })
    strip.addEventListener('touchmove', (e) => {
      const t = e.touches && e.touches[0]
      if (t && Math.abs(t.clientX - (strip._downX || 0)) > 8) { strip._hDragged = true; strip._lastHScrollAt = Date.now() }
    }, { passive: true })
  }
  arr.forEach((q, i) => {
    const chip = el('div', 'qt-chip')
    chip.setAttribute('role', 'button')
    chip.tabIndex = 0
    const hasNote = quoteHasNote(q)
    chip.setAttribute('aria-label', '引用 ' + (i + 1) + '（' + q.label + '）' + (hasNote ? '，有注解' : '') + '：点按定位到原文对应位置')
    chip.title = hasNote ? ('注解：' + q.note.trim()) : String(q.text || '').slice(0, 120)
    // 圆标写序号 i+1（纯装饰编号，不在气泡按钮内加文本节点影响正文偏移）
    const ico = el('span', 'qi', String(i + 1))
    const tx = el('span', 'qx', q.label + ' · ' + String(q.text || '').split('\n')[0])
    chip.append(ico, tx)
    if (hasNote) chip.appendChild(el('span', 'nd'))
    const rm = el('button', 'rm', '✕')
    rm.type = 'button'
    rm.setAttribute('aria-label', '移除引用 ' + (i + 1))
    rm.onclick = (e) => {
      e.preventDefault(); e.stopPropagation()
      if (strip._hDragged || Date.now() - (strip._lastHScrollAt || 0) < 200) return
      vibrate(8)
      arr.splice(i, 1)
      renderQuoteStrip()
    }
    chip.appendChild(rm)
    chip.onclick = () => {
      if (strip._hDragged || Date.now() - (strip._lastHScrollAt || 0) < 200) return
      vibrate(8)
      jumpToQuote(q.id)
    }
    strip.appendChild(chip)
  })
  syncSendButton()
  refreshQuoteMarks()
}
function fmtNum(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') }
function quoteRootOf(key) {
  const sc = chatScrollEl()
  if (!sc || !key) return null
  try { return sc.querySelector('[data-qk="' + CSS.escape(key) + '"]') } catch (e) { return null }
}
let quoteFlash = { qid: null, until: 0 }
let quoteJumpGen = 0

// 选区引用优先滚到它自己的第一个高亮片段；整条/工具引用滚到它自己的编号气泡。
function quoteScrollTargetIn(root, q) {
  const qid = String(q.id)
  const mark = root.querySelector('mark.qhl[data-qid="' + qid + '"]')
  const badge = root.querySelector('.qbdg[data-qid="' + qid + '"]')
  if (q.anchor && q.anchor.kind === 'range') return mark || badge || root
  return badge || mark || root
}

// 折叠的连续工具组 / 单工具卡会把选区高亮藏起来，定位前先把目标所在折叠层展开。
function ensureQuoteContainersOpen(root, q) {
  if (!root || !root.classList.contains('tool-card')) return
  if (!q.anchor || q.anchor.kind !== 'range') return
  const run = root.closest('.tool-run')
  if (run && !run.classList.contains('open')) {
    const h = run.querySelector('.tool-run-head')
    if (h) h.click()
  }
  if (!root.classList.contains('open')) {
    const h = root.querySelector('.tool-head')
    if (h) h.click()
  }
}

/* 定位指定引用（输入框上方点哪张引用卡就定位哪条）：
 * 1) 滚的是该引用自己的高亮片段/编号气泡，在 #chat-scroll 可视区内居中——不是整条几千像素消息的
 *    外框中心（长消息居中后片段还在屏幕外一两屏）。
 * 2) 先停 s.follow 跟随并 blur 掉还在弹键盘的输入框，瞬时 scrollTop 定位（不用 smooth：会被 80ms
 *    重建截断，或动画初期 gap<120 时 s.follow 仍为 true 被 scrollBottom 拉回底部），并在键盘收起/
 *    视口动画与重建窗口内补几帧按当前 DOM 重算的居中。
 * 3) 目标不在当前 DOM 时，先查 s.items / 向前翻页 / 补 gap 把它加载出来再定位。 */
function jumpToQuote(qid) {
  if (!S.current) return
  const sid = S.current
  const s = sess(sid)
  const q = quotesOf(sid).find((item) => item.id === qid)
  if (!q) return
  const gen = ++quoteJumpGen
  s.follow = false
  if (typeof activeEditable === 'function') {
    const ed = activeEditable()
    if (ed) { try { ed.blur() } catch (e) {} }
  }

  const key = q.anchor && q.anchor.key
  const probe = String(q.text || '').replace(/\s+/g, ' ').trim().slice(0, 28)
  const matchItem = (it) => {
    if (!it || it.kind === 'gap') return false
    if (key) return quoteKeyOf(it) === key
    if (!probe) return false
    const kindOk = q.label === '用户' ? it.kind === 'user'
      : q.label === '助手' ? it.kind === 'assistant'
      : true
    if (!kindOk) return false
    const hay = String((it.kind === 'tool' ? toolQuoteText(it) : (it.text || '')) || '').replace(/\s+/g, ' ')
    return hay.indexOf(probe) >= 0
  }
  const findRoot = () => {
    const sc = chatScrollEl()
    if (!sc) return null
    if (key) { const n = quoteRootOf(key); if (n) return n }
    const it = s.items.find(matchItem)
    const k = it && quoteKeyOf(it)
    if (k) { try { return sc.querySelector('[data-qk="' + CSS.escape(k) + '"]') } catch (e) {} }
    return null
  }
  const flashNow = () => {
    const root = findRoot()
    if (!root) return
    const qid = String(q.id)
    root.querySelectorAll('mark.qhl[data-qid="' + qid + '"]').forEach((m) => m.classList.add('qhl-flash'))
    root.querySelectorAll('.qbdg[data-qid="' + qid + '"]').forEach((b) => {
      if (!b.classList.contains('qbdg-flash')) b.classList.add('qbdg-flash')
    })
  }
  const positionNow = () => {
    if (S.current !== sid || gen !== quoteJumpGen) return false
    const sc = chatScrollEl()
    const root = findRoot()
    if (!sc || !root || sc.clientHeight <= 0) return false
    if (!root.querySelector('.qbdg[data-qid="' + q.id + '"]')) applyQuoteMarks(root, quotesOf(sid))
    ensureQuoteContainersOpen(root, q)
    const target = quoteScrollTargetIn(root, q)
    if (!target || !target.getClientRects().length) return false
    const r = target.getBoundingClientRect()
    const sr = sc.getBoundingClientRect()
    const h = Math.min(r.height || 20, sc.clientHeight)
    const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight)
    const desired = Math.max(0, Math.min(maxTop, sc.scrollTop + (r.top - sr.top) - (sc.clientHeight - h) / 2))
    sc._selfScrollAt = Date.now()
    sc.scrollTop = desired
    quoteFlash = { qid: q.id, until: Date.now() + 1800 }
    flashNow()
    updateJumpPill()
    return true
  }
  const pinUntilSettled = () => {
    if (!positionNow()) return false
    for (const delay of [60, 160, 320, 560]) {
      setTimeout(() => {
        if (gen !== quoteJumpGen || S.current !== sid) return
        const sc = chatScrollEl()
        if (sc && (sc._touching || Date.now() - (sc._userScrollAt || 0) < 350)) return
        positionNow()
      }, delay)
    }
    return true
  }

  if (pinUntilSettled()) return

  ;(async () => {
    if (S.current !== sid || gen !== quoteJumpGen) return
    if (s.items.some(matchItem)) {
      renderChat(s)
      if (pinUntilSettled()) return
    }
    let guard = 0
    while (guard++ < 120 && !findRoot()) {
      if (S.current !== sid || gen !== quoteJumpGen) return
      if (s._loadingEarlier) { await new Promise((r) => setTimeout(r, 100)); continue }
      const filling = s.items.find((it) => it && it.kind === 'gap' && it._filling)
      if (filling) { await new Promise((r) => setTimeout(r, 100)); continue }
      const gap = s.items.find((it) => it && it.kind === 'gap')
      if (gap) { await fillGap(s, gap); continue }
      if (!s.hasMore || s.oldestSeq == null) break
      await loadEarlier(s, { maxMessages: 200, render: false }).catch(() => {})
    }
    if (S.current !== sid || gen !== quoteJumpGen) return
    if (s.items.some(matchItem)) renderChat(s)
    if (pinUntilSettled()) return
    toast('引用的消息不在当前已加载历史里，向上滚动加载后再试', true)
  })().catch(() => { toast('定位失败，请稍后重试', true) })
}
/* 给原文画高亮 + 编号气泡（聊天区每次重建后重新调用；mark/气泡都不影响 textContent 偏移） */
function quoteBadge(i, q) {
  const b = el('button', 'qbdg')
  b.type = 'button'
  b.dataset.qid = String(q.id)
  b.dataset.n = String(i + 1)
  if (quoteFlash.qid === q.id && Date.now() < quoteFlash.until) b.classList.add('qbdg-flash')
  b.setAttribute('aria-label', '引用 ' + (i + 1) + '：查看或修改这条引用的注解')
  b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation(); vibrate(8)
    if (!S.current) return
    const arr = quotesOf(S.current)
    const at = arr.findIndex((x) => x.id === q.id)
    if (at >= 0) openQuoteSheet(S.current, at)
  }
  return b
}
function addToolBadge(root, i, q) {
  const head = root.querySelector('.tool-head') || root
  if (head.querySelector('.qbdg[data-qid="' + q.id + '"]')) return
  const badge = quoteBadge(i, q)
  badge.classList.add('qbdg-tool')
  head.appendChild(badge)
}
function highlightQuoteRange(box, anchor, q, i, inlineBadge) {
  const text = box.textContent
  let start = anchor.start
  let end = anchor.end
  if (!(Number.isInteger(start) && Number.isInteger(end) && end > start && text.slice(start, end) === anchor.exact)) {
    start = findOccurrence(text, anchor.exact, anchor.occurrence || 0)
    if (start < 0) return false
    end = start + anchor.exact.length
  }
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  const nodes = []
  let n
  while ((n = walker.nextNode())) nodes.push(n)
  let pos = 0
  let lastMark = null
  let inserted = false
  for (const node of nodes) {
    const nStart = pos
    const nEnd = pos + node.data.length
    const a = Math.max(start, nStart)
    const b = Math.min(end, nEnd)
    if (a < b) {
      // 只切单个 Text 节点自身的边界再包 <mark>：不像 surroundContents 那样遇到已有
      // <mark> 部分重叠或跨元素边界就抛 InvalidStateError 被吞掉、丢掉这一段高亮。
      const localA = a - nStart
      const localB = b - nStart
      // 先在 localB 截断右尾，再从 localA 切出后半段：target 恰好是 [localA, localB)
      if (localB < node.data.length) node.splitText(localB)
      const piece = localA > 0 ? node.splitText(localA) : node
      const mark = document.createElement('mark')
      mark.className = 'qhl'
      mark.dataset.qid = String(q.id)
      if (quoteFlash.qid === q.id && Date.now() < quoteFlash.until) mark.classList.add('qhl-flash')
      if (piece.parentNode) piece.parentNode.replaceChild(mark, piece)
      mark.appendChild(piece)
      if (mark.parentNode) {
        lastMark = mark
        if (b >= end && inlineBadge) { mark.after(quoteBadge(i, q)); inserted = true; lastMark = null }
      }
    }
    pos = nEnd
    if (pos >= end) break
  }
  if (inlineBadge && !inserted) {
    if (lastMark && lastMark.isConnected) lastMark.after(quoteBadge(i, q))
    else box.appendChild(quoteBadge(i, q))
  }
  return true
}
function applyQuoteMarks(root, arr) {
  const key = root.dataset.qk
  if (!key) return
  const mine = []
  for (let i = 0; i < arr.length; i++) {
    const q = arr[i]
    if (q.anchor && q.anchor.key === key) mine.push({ q, i })
  }
  if (!mine.length) return
  const isTool = root.classList.contains('tool-card')
  if (isTool) root.classList.add('q-quoted')
  const boxes = root.querySelectorAll('[data-selectable]')
  for (const { q, i } of mine) {
    const a = q.anchor
    if (isTool) {
      addToolBadge(root, i, q)
      if (a.kind === 'range') {
        const box = boxes[a.sel || 0]
        if (box) highlightQuoteRange(box, a, q, i, false)
      }
      continue
    }
    const box = a.kind === 'message' && a.sel == null ? root : boxes[a.sel || 0]
    if (!box) continue
    if (a.kind === 'message') {
      const end = box.textContent.length
      if (end) {
        // 整条引用把编号放在开头（选区引用放在片段末尾），长段落不会把气泡挤到下一行
        highlightQuoteRange(box, { start: 0, end, exact: box.textContent, occurrence: 0 }, q, i, false)
        const badge = quoteBadge(i, q)
        const first = box.querySelector('mark.qhl[data-qid="' + q.id + '"]')
        if (first) first.before(badge)
        else box.prepend(badge)
      } else {
        box.prepend(quoteBadge(i, q))
      }
    } else if (a.kind === 'range') {
      highlightQuoteRange(box, a, q, i, true)
    }
  }
}
function clearQuoteMarks(sc) {
  if (!sc) return
  sc.querySelectorAll('mark.qhl').forEach((m) => {
    const p = m.parentNode
    if (!p) return
    while (m.firstChild) p.insertBefore(m.firstChild, m)
    p.removeChild(m)
  })
  sc.querySelectorAll('.qbdg').forEach((b) => b.remove())
  sc.querySelectorAll('.q-quoted').forEach((n) => n.classList.remove('q-quoted'))
  sc.normalize()   // 合并被切开的相邻文本节点，保持后续选区/偏移稳定
}
function refreshQuoteMarks() {
  const sc = chatScrollEl()
  if (!sc) return
  clearQuoteMarks(sc)
  if (!S.current) return
  const arr = quotesOf(S.current)
  if (!arr.length) return
  sc.querySelectorAll('[data-qk]').forEach((root) => applyQuoteMarks(root, arr))
}
function countOccurrences(hay, needle) {
  if (!needle) return 0
  let n = 0, i = 0
  while ((i = hay.indexOf(needle, i)) >= 0) { n++; i += needle.length }
  return n
}
function findOccurrence(hay, needle, occurrence) {
  if (!needle) return -1
  let at = -1, i = 0
  for (let n = 0; n <= occurrence; n++) { at = hay.indexOf(needle, i); if (at < 0) return -1; i = at + needle.length }
  return at
}
/* 注解面板 */
let quoteEdit = { sid: null, i: 0, noteDraft: '', noteAtDown: null }
function openQuoteSheet(sid, i) {
  const arr = quotesOf(sid)
  const q = arr[i]
  if (!q) return
  quoteEdit = { sid, i, noteDraft: q.note || '', noteAtDown: null }
  $('#quote-title').textContent = '引用 ' + (i + 1) + '/' + arr.length + ' · ' + q.label
  const full = $('#quote-full')
  full.textContent = q.text
  const note = $('#quote-note')
  note.textContent = q.note || ''
  ovSet('quote-ov', true)
  focusNote(note)
}
/* 注解框聚焦：必须在用户手势里同步调用——setTimeout 里的 focus 在 iOS 上不弹键盘（v1.4.6 的 320ms 延迟就是那个 bug） */
function focusNote(note) {
  if (!note) return
  try { note.focus({ preventScroll: true }) } catch (e) { try { note.focus() } catch (e2) {} }
  const sel = window.getSelection()
  if (sel && document.activeElement === note) { sel.selectAllChildren(note); sel.collapseToEnd() }  // 光标落末尾
  // 兜底：若首次 focus 没生效，下一帧再试（此时已非手势内，只保证光标在位，键盘靠上面那次同步 focus）
  if (document.activeElement !== note) requestAnimationFrame(() => { if (document.activeElement !== note) { try { note.focus({ preventScroll: true }) } catch (e) {} } })
}
/* 注解保存：点「保存注解」时键盘收起 / 输入法提交可能让 contenteditable 在 blur 时丢内容。
   - input/composition 事件持续留一份草稿；
   - 保存按钮的 pointerdown/touchstart/mousedown（都在 blur 之前）再快照一次；
   - 保存时以 blur 后的 DOM 为准，但 DOM 若变空、或只剩 blur 前文本的较短前缀，就回退到快照；
     输入法把组字提交成更短但不同的文本（如 nihao → 你好）时仍以 DOM 为准。 */
function syncQuoteNoteDraft() {
  if (quoteEdit.sid == null) return
  const note = $('#quote-note')
  if (note) quoteEdit.noteDraft = editableText(note)
}
function snapshotQuoteNote() {
  if (quoteEdit.sid == null) return
  const note = $('#quote-note')
  if (!note) return
  const text = editableText(note)
  quoteEdit.noteAtDown = text
  quoteEdit.noteDraft = text
}
function currentQuoteNote() {
  let out = editableText($('#quote-note'))
  for (const cap of [quoteEdit.noteAtDown, quoteEdit.noteDraft]) {
    if (typeof cap !== 'string' || !cap) continue
    if (!out) { out = cap; continue }
    if (cap.length > out.length && cap.startsWith(out)) out = cap
  }
  return out
}
function blurQuoteNote() {
  const note = $('#quote-note')
  if (note) { try { note.blur() } catch (e) {} }
}
/* 选区 → 原文锚点：记录消息 key、可框选元素的序号、文本起止/精确文本。
   聊天区重建后按 key 找回消息，用文本偏移（对不上就按精确文本第 n 次出现）重画高亮。 */
function textPointOffsetInBox(box, container, offset) {
  try {
    const r = document.createRange()
    r.selectNodeContents(box)
    r.setEnd(container, offset)
    return r.cloneContents().textContent.length
  } catch (e) { return null }
}
function rangeAnchorOf(box, range) {
  const root = box.closest('[data-qk]')
  if (!root || !root.dataset.qk) return null
  const boxes = Array.from(root.querySelectorAll('[data-selectable]'))
  const sel = Math.max(0, boxes.indexOf(box))
  const full = box.textContent
  // 以「box 起点 → 选区边界」Range 片段的 textContent 长度计算偏移：容器是 Element
  // （跨段/长按边界落在 <p> 等元素上）时同样精确，且始终对应 box.textContent 字符位。
  let start = textPointOffsetInBox(box, range.startContainer, range.startOffset)
  let end = textPointOffsetInBox(box, range.endContainer, range.endOffset)
  let exact = ''
  if (start != null && end != null && end > start && start >= 0 && end <= full.length) {
    exact = full.slice(start, end)
  }
  if (!exact) {
    exact = String(range)
    if (!exact) return null
    const at = full.indexOf(exact)
    if (at < 0) return null
    start = at; end = at + exact.length
  }
  return { kind: 'range', key: root.dataset.qk, sel, start, end, exact, occurrence: countOccurrences(full.slice(0, start), exact) }
}
/* ================= 选区片段引用：框选文字 → 「引用」入口 =================
   在消息/工具内容里框选一段文字，出现「引用」入口；点它 = quoteNow(sid, label, 选中文本)，
   与每条消息下方常驻的 ❝ 按钮完全同一条路（进引用总览 + 立即弹注解面板），下游不用改。
   位置：触屏用输入区上沿的宽条（图标 + 字数 + 片段预览 + 取消，方案 A）；鼠标环境仍用贴着
   选区的浮钮。系统原生菜单（拷贝/查询/翻译/共享）必定出现在选区上下那一小段里，空间不够时
   还会翻到另一侧；触屏上贴着选区怎么放都可能被压住。宽条隔着整段对话内容，菜单两个方向都
   够不到；预览也让用户确认自己引的是哪一段。
   触屏要点：pointerdown 必须 preventDefault 保住选区，否则 iOS/Android 会先清选区、click 时读不到文字。 */
const isCoarsePointer = () => matchMedia('(any-pointer: coarse)').matches
function initQuoteSelection() {
  const host = $('#view-chat')
  const pill = $('#qpill')
  const bar = $('#qbar')
  const scroller = $('#chat-scroll')
  const composer = $('.composer-wrap')
  if (!host || !pill || !bar || !scroller) return
  const SELECTABLE = '[data-selectable]'
  const barCount = $('#qbar-count')
  const barPrev = $('#qbar-prev')
  const barX = $('#qbar-x')
  let selTimer = null
  let last = null   // 最近一次通过校验的 {text, label}

  const hide = () => { pill.classList.remove('show'); bar.classList.remove('show') }

  // 读当前选区：必须完整落在同一个 [data-selectable] 元素内（同一气泡，不跨消息）
  function readSelection() {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null
    const text = String(sel).replace(/\s+\n/g, '\n').trim()
    if (!text) return null
    const range = sel.getRangeAt(0)
    const node = range.commonAncestorContainer
    const elm = node.nodeType === 1 ? node : node.parentElement
    const box = elm && elm.closest ? elm.closest(SELECTABLE) : null
    if (!box || !box.contains(range.startContainer) || !box.contains(range.endContainer)) return null
    return { range, text, box, anchor: rangeAnchorOf(box, range) }
  }

  // 鼠标环境：没有系统选择菜单，浮钮贴着选区最顺手（在输入区前翻到选区上方）
  function placePill(range) {
    const hr = host.getBoundingClientRect()
    const pw = pill.offsetWidth || 90
    const ph = pill.offsetHeight || 34
    const composerTop = composer ? composer.getBoundingClientRect().top - hr.top : hr.height
    const rects = [].slice.call(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    if (!rects.length) return null
    const first = rects[0]
    const lastRect = rects[rects.length - 1]
    let x = lastRect.left + lastRect.width / 2 - hr.left
    let y = lastRect.bottom - hr.top + 8
    if (y + ph > composerTop - 6) y = first.top - hr.top - ph - 8
    if (y < 6) return null
    x = Math.max(10 + pw / 2, Math.min(x, hr.width - 10 - pw / 2))
    return { x, y }
  }

  // 触屏：输入区上沿的宽条（方案 A，用户确认）。系统原生菜单只在选区上下的一小段里，
  // 这里隔着整段对话内容，两个方向都够不到；条上带字数与片段预览，比小药丸显眼。
  function placeBar() {
    const hr = host.getBoundingClientRect()
    const composerTop = composer ? composer.getBoundingClientRect().top - hr.top : hr.height
    const y = composerTop - 8 - (bar.offsetHeight || 58)
    return y < 6 ? null : y
  }

  function refresh() {
    if (!host.classList.contains('active')) { hide(); return }
    const ctx = readSelection()
    if (!ctx) { hide(); return }
    last = { text: ctx.text, label: ctx.box.getAttribute('data-label') || '助手', anchor: ctx.anchor }
    if (isCoarsePointer()) {
      const one = ctx.text.replace(/\s+/g, ' ')
      barCount.textContent = String(ctx.text.replace(/\s/g, '').length)
      barPrev.textContent = one.length > 40 ? one.slice(0, 40) + '…' : one
      const y = placeBar()   // 先填内容再量高度：预览行会让条高一点点
      if (y == null) { hide(); return }
      pill.classList.remove('show')
      bar.style.top = Math.round(y) + 'px'
      bar.classList.add('show')
    } else {
      const pos = placePill(ctx.range)
      if (!pos) { hide(); return }
      bar.classList.remove('show')
      pill.style.left = Math.round(pos.x) + 'px'
      pill.style.top = Math.round(pos.y) + 'px'
      pill.classList.add('show')
    }
  }

  // 选区变化：防抖结算（触屏拖句柄会连续触发，只认最后一次）
  document.addEventListener('selectionchange', () => {
    clearTimeout(selTimer)
    selTimer = setTimeout(refresh, 70)
  })
  // 点会话内别处收起（点浮钮/引用条本身不收起，否则选不中）
  document.addEventListener('pointerdown', (e) => { if (!pill.contains(e.target) && !bar.contains(e.target)) hide() }, true)
  scroller.addEventListener('scroll', hide, { passive: true })
  window.addEventListener('resize', hide)

  const cancel = () => {
    const sel = window.getSelection()
    if (sel && sel.removeAllRanges) sel.removeAllRanges()
    hide()
    last = null
  }

  function activate() {
    const ctx = readSelection()
    const text = ctx ? ctx.text : (last && last.text)
    const label = ctx ? (ctx.box.getAttribute('data-label') || '助手') : (last && last.label)
    const anchor = ctx ? ctx.anchor : (last && last.anchor)
    if (!text || !S.current) { hide(); return }
    const sel = window.getSelection()
    if (sel && sel.removeAllRanges) sel.removeAllRanges()
    hide()
    last = null
    quoteNow(S.current, label || '助手', text, anchor)   // 进引用总览 + 弹注解面板
  }

  // 浮钮与引用条共用同一个手势入口；pointerdown preventDefault 保住选区。
  // 走 onTap：iOS 上系统菜单关闭时合成 click 可能被吞掉；touchend 触发更可靠（AUDIT #56）
  ;[pill, bar].forEach((el) => {
    el.addEventListener('pointerdown', (e) => e.preventDefault())
    onTap(el, activate)
  })

  // 取消：先阻止冒泡，避免同一次点按又触发 activate
  if (barX) {
    barX.addEventListener('click', (e) => e.stopPropagation())
    barX.addEventListener('touchend', (e) => e.stopPropagation())
    onTap(barX, cancel)
  }
}
/* 条目的稳定标识：翻页（loadEarlier）后要按它把视口锚回原位。
   用事件自带的 id，不用下标（前面插入旧消息后下标会整体位移）。 */
function itemKey(item) {
  if (!item) return null
  if (item.kind === 'user') return item.seq != null ? 'u' + item.seq : (item.rpcId ? 'r' + item.rpcId : null)
  if (item.kind === 'assistant') return item.seq != null ? 'a' + item.seq : null
  if (item.kind === 'tool') return item.callId ? 't' + item.callId : null
  if (item.kind === 'peer') return item.seq != null ? 'p' + item.seq : null
  return null
}
/* 引用锚点用的消息 key：系统行没有 itemKey，用 seq/time 兜底 */
function quoteKeyOf(item) {
  const k = itemKey(item)
  if (k) return k
  if (item && item.kind === 'sys') return item.seq != null ? 'y' + item.seq : (item.time ? 'y' + item.time : null)
  return null
}
function itemNode(s, item) {
  const k = itemKey(item)
  const node = itemNodeInner(s, item)
  if (k && node && node.dataset) node.dataset.k = k
  const qk = quoteKeyOf(item)
  if (qk && node && node.dataset) node.dataset.qk = qk
  return node
}
function itemNodeInner(s, item) {
  switch (item.kind) {
    case 'user': {
      const m = el('div', 'msg user')
      m.dataset.q = item.rpcId || item.time || ''
      const b = el('div', 'bubble' + (item.pending ? ' pending' : '') + (item.failed ? ' failed' : ''))
      b.dataset.selectable = ''   // 选区片段引用：框选自己发的文字 → 浮动「引用」
      b.dataset.label = '用户'
      const parsed = parseQuotedMessage(item.text)
      if (parsed) {
        // 引用消息：引用块（含来源）+【注】+ 正文分层显示；>2 条默认折叠，正文先露出来
        const many = parsed.quotes.length > 2
        const host = many ? el('div', 'qblocks') : b
        if (many) host.hidden = true
        for (const q of parsed.quotes) {
          const item = el('div', 'qitem')
          item.appendChild(el('div', 'qblk', '[' + q.label + '] ' + q.text))
          if (q.note) item.appendChild(el('div', 'qnote', '【注】' + q.note))
          if (q.text.length > 90) {
            const t = el('button', 'qblk-toggle', '展开全文')
            t.type = 'button'
            t.onclick = (e) => {
              e.stopPropagation()
              const blk = item.querySelector('.qblk')
              const open = !blk.classList.contains('open')
              blk.classList.toggle('open', open)
              t.textContent = open ? '收起' : '展开全文'
            }
            item.appendChild(t)
          }
          host.appendChild(item)
        }
        if (many) {
          const notes = parsed.quotes.filter((q) => q.note && q.note.trim()).length
          const sum = el('button', 'qsum')
          sum.type = 'button'
          sum.setAttribute('aria-expanded', 'false')
          const ic = el('span', 'qsum-ic'); ic.innerHTML = ICONS.quote
          const tx = el('span', 'qsum-tx', '引用 ' + parsed.quotes.length + ' 条' + (notes ? ' · ' + notes + ' 条注解' : ''))
          const chev = el('span', 'qsum-chev', '▾')
          sum.append(ic, tx, chev)
          sum.onclick = () => {
            const open = host.hidden
            host.hidden = !open
            sum.setAttribute('aria-expanded', open ? 'true' : 'false')
            chev.textContent = open ? '▴' : '▾'
          }
          b.append(sum, host)
        }
        if (parsed.body) b.appendChild(el('div', 'qbody', parsed.body))
      } else if (item.text) b.innerHTML = linkifyText(voiceStripHint(item.text))  // 裸 URL 可点；换行由 pre-wrap 保留
      if (item.images) appendMessageImages(s, b, item.images)
      if (item.files) appendMessageFiles(b, item.files)
      m.appendChild(b)
      // meta 行：时间 · 复制（右对齐）；失败态在此重试
      const meta = el('div', 'meta-row')
      meta.appendChild(el('span', 'meta-time', fmtTime(item.time)))
      if (item.pending) meta.appendChild(el('span', 'meta-pending', item.steering ? '插话中…' : '发送中…'))
      if (item.steering && !item.pending) meta.appendChild(el('span', 'meta-steer', '⚡ 插话'))
      if (item.text) {
        const cp = metaIcon('copy', '复制这条消息')
        cp.onclick = () => { vibrate(8); copyText(item.text, (ok) => toast(ok ? '已复制 ✓' : '复制失败，请重试', !ok)) }
        meta.appendChild(cp)
      }
      const uq = metaIcon('quote', '引用这条')
      uq.onclick = () => quoteNow(s.id, '用户', item.text || (item.images && item.images.length ? '[图片]' : '[文件]'), { kind: 'message', key: quoteKeyOf(item), sel: 0 })
      meta.appendChild(uq)
      if (item.failed) {
        const r = el('span', 'retry-send', '发送失败 · 点按重试')
        meta.appendChild(r)
        meta.onclick = () => retrySend(s, item)
      }
      m.appendChild(meta)
      return m
    }
    case 'peer': {
      // 队友消息：头像 + 名字 + 「团队消息」标签，气泡用偏青的团队色区分
      const root = teamRootOf(s) || s
      const team = teamOf(root)
      const idx = team ? team.members.findIndex((x) => x.id === item.senderId) : -1
      const m = el('div', 'msg peer')
      const head = el('div', 'peer-head')
      head.appendChild(avNode(item.senderName, 22, idx >= 0 ? teamTone(idx) : 'r'))
      head.appendChild(el('span', 'peer-name', item.senderName))
      head.appendChild(el('span', 'peer-tag', '团队消息'))
      head.appendChild(el('span', 'peer-time', fmtTime(item.time)))
      const b = el('div', 'bubble')
      b.dataset.selectable = ''   // 选区片段引用：框选团队消息内文字 → 浮动「引用」
      b.dataset.label = '团队·' + (item.senderName || '消息')
      if (item.text) b.innerHTML = md(item.text)
      if (item.images) appendMessageImages(s, b, item.images)
      m.append(head, b)
      if (item.text) {
        const meta = el('div', 'meta-row')
        meta.appendChild(el('span', 'meta-time', fmtTime(item.time)))
        const cp = metaIcon('copy', '复制这条消息')
        cp.onclick = () => { vibrate(8); copyText(item.text, (ok) => toast(ok ? '已复制 ✓' : '复制失败，请重试', !ok)) }
        meta.appendChild(cp)
        m.appendChild(meta)
      }
      return m
    }
    case 'assistant': {
      const m = el('div', 'msg bot')
      if (item.seq != null) m.dataset.seq = String(item.seq)   // 实时 pill 靠它定位「本轮最后一条助手消息」
      const b = el('div', 'bubble')
      b.dataset.selectable = ''   // 选区片段引用：框选回答内文字 → 浮动「引用」
      b.dataset.label = '助手'
      b.innerHTML = md(item.text)
      m.appendChild(b)
      // meta 行：时间 · 复制 · 思考（左对齐）
      const meta = el('div', 'meta-row')
      if (item.time) meta.appendChild(el('span', 'meta-time', fmtTime(item.time)))
      if (item.text) {
        const cp = metaIcon('copy', '复制这条消息')
        cp.onclick = () => { vibrate(8); copyText(item.text, (ok) => toast(ok ? '已复制 ✓' : '复制失败，请重试', !ok)) }
        meta.appendChild(cp)
        const sp = metaIcon('speaker', '朗读这条回答')
        sp.classList.add('tts-ico')
        sp.onclick = () => { vibrate(8); ttsToggle(s, item) }
        meta.appendChild(sp)
      }
      const aq = metaIcon('quote', '引用这条回答')
      aq.onclick = () => quoteNow(s.id, '助手', item.text, { kind: 'message', key: quoteKeyOf(item), sel: 0 })
      meta.appendChild(aq)
      // 消息评价（👍/👎）：常驻小图标，再点同向 = 撤销；状态来自 messageFeedback/list（打开会话时拉取）
      if (item.mid) {
        const cur = (s._fb && s._fb.get(item.mid)) || null
        const up = metaIcon('thumb', cur && cur.rating === 'positive' ? '撤销好评' : '这条有帮助')
        if (cur && cur.rating === 'positive') up.classList.add('on')
        up.onclick = () => rateMsg(s, item, 'positive')
        meta.appendChild(up)
        const dn = metaIcon('thumbDown', cur && cur.rating === 'negative' ? '撤销差评' : '这条没帮助')
        if (cur && cur.rating === 'negative') dn.classList.add('on')
        dn.onclick = () => rateMsg(s, item, 'negative')
        meta.appendChild(dn)
      }
      if (item.reasoning && item.reasoning.trim()) meta.appendChild(thinkDot(() => openThink({ text: item.reasoning, live: false })))
      // 轮级统计 pill（P1 方案）：只挂在轮的最后一条助手消息上（turnStats 由 turn/end 计算）；
      // 运行中的轮由 syncLivePill 往同一位置挂实时 pill，轮结束就地换成正式 pill（不跳位）
      if (item.turnStats) {
        const pill = el('button', 'stat-pill')
        pill.type = 'button'
        fillStatPill(pill, item.turnStats)
        pill.onclick = () => { vibrate(8); openTurnStatsSheet(s, item) }
        meta.appendChild(pill)
      }
      // 分叉（移植桌面端「轮尾 branch」语义）：只在已完成的轮次上开放；子代理会话不开放
      if (item.seq != null && !s.subagent && turnComplete(s, item)) {
        const fk = metaIcon('fork', '从这里分叉：复制「到这条回答为止」的历史成新会话')
        fk.onclick = (e) => { e.stopPropagation(); vibrate(8); showForkConfirm(fk, s, item) }
        meta.appendChild(fk)
      }
      m.appendChild(meta)
      return m
    }
    case 'tool': return toolNode(item)
    case 'dels': return delsNode(s, item)
    case 'gap': {
      // seek 跳转留下的未加载段：滚动靠近会自动补齐（fillGap），行本身只是个轻占位
      const g = el('div', 'gap-row', '· 这一段还没加载 ·')
      g.dataset.gap = '1'
      return g
    }
    case 'think': {
      // 兜底形态：只有思考没有正文，且后面没有内容可挂 → 一行极简入口，不是空泡泡
      const row = el('div', 'think-row')
      row.appendChild(thinkDot(() => openThink({ text: item.reasoning, live: false })))
      row.appendChild(el('span', null, '思考过程'))
      return row
    }
    case 'sys': {
      const d = el('div', null)
      d.style.cssText = 'align-self:center;font-size:12.5px;color:var(--text-3);padding:4px 0;display:flex;align-items:center;gap:6px'
      if (item.goalMark) {
        d.appendChild(el('span', 'msw-dot'))
        d.appendChild(el('span', 'msw-tx', item.goalMark))
        return d
      }
      if (item.modelSel) {
        // 模型切换标记行：名字由目录解析（目录没到就用原始 id，目录到了再刷）
        const dot = el('span', 'msw-dot')
        d.appendChild(dot)
        d.appendChild(el('span', 'msw-tx', '→ ' + modelNameOf(s, item.modelSel)))
        return d
      }
      if (item.compact) {
        // 压缩标记行：点开看摘要全文（被压缩条数 / tokens / 摘要模型）
        d.style.cursor = 'pointer'
        d.setAttribute('role', 'button')
        d.setAttribute('tabindex', '0')
        d.appendChild(el('span', 'msw-dot'))
        d.appendChild(el('span', 'msw-tx', '📦 已压缩 · 前 ' + (item.compact.count || '?') + ' 条 → 摘要'))
        const openCp = () => { vibrate(8); openCompactSheet(item.compact) }
        d.onclick = openCp
        d.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCp() } }
        return d
      }
      d.appendChild(el('span', null, item.text))
      const sq = el('button', 'meta-ico sys-q')
      sq.type = 'button'
      sq.setAttribute('aria-label', '引用这条系统消息')
      sq.innerHTML = ICONS.quote
      sq.onclick = () => quoteNow(S.current, '系统', item.text, { kind: 'message', key: quoteKeyOf(item), sel: null })
      d.appendChild(sq)
      return d
    }
  }
  return el('div')
}
function renderChatPending(s, sc) {
  // 排队/插话 chip 已上移至输入框上方的固定条（renderQueueStrip），不再混入对话流
  for (const a of s.approvals.values()) {
    const n = approvalNode(s, a); n.id = 'ap-' + cssId(a.approvalId); sc.appendChild(n)
  }
  for (const q of s.questions.values()) sc.appendChild(questionNode(s, q))
  if (s.live) renderLive(s, true)
}
function renderLive(s, rebuild) {
  if (S.current !== s.id) return
  const sc = chatScrollEl()
  if (!sc) return
  let node = $('#live-bubble')
  if (!node) {
    node = el('div', 'msg bot')
    node.id = 'live-bubble'
    node.appendChild(el('div', 'bubble'))
    const meta = el('div', 'meta-row')
    meta.appendChild(thinkDot(() => openThink({ session: s, live: true }), true))
    node.appendChild(meta)
    sc.appendChild(node)
  }
  const b = node.querySelector('.bubble')
  const text = Object.keys(s.live.texts).sort((a, b) => a - b).map((k) => s.live.texts[k]).join('')
  const reasoningText = s.live.reasoning ? Object.keys(s.live.reasoning).sort((a, b) => a - b).map((k) => s.live.reasoning[k]).join('') : ''
  const thinking = !!reasoningText && !text
  b.textContent = (thinking ? '正在思考…' : '') + text
  b.appendChild(el('span', 'caret'))
  pumpThinkDrawer(s)  // 抽屉开着时实时灌入
  syncLivePill(s)     // 本轮还没有已结算的助手消息时，实时 pill 挂在直播气泡的 meta 行上
  if (s.follow) scrollBottom(sc, true)
  if (!nearBottom(sc)) showNewMsgPill()  // 用户在翻历史：不打断阅读，提示有新内容
}
/* meta 行通用小图标钮（复制等） */
function metaIcon(name, label) {
  const d = el('button', 'meta-ico')
  d.type = 'button'
  d.setAttribute('aria-label', label || name)
  d.innerHTML = ICONS[name] || ''
  return d
}
/* ---- 消息评价（👍/👎）：messageFeedback/{list,put,delete}，CAS 版本号（ifVersion）；再点同向 = 撤销 ----
   打开会话时拉一次全量列表（轻），桌面/多端的变更经 feedback/message-put|delete 事件同步进同一张表 */
function loadFb(s, force) {
  if (!force && (s._fbLoading || s._fbLoaded)) return
  s._fbLoading = true
  rpc('messageFeedback/list', { request: { sessionId: s.id } }).then((v) => {
    s._fb = new Map(v && v.ok && v.value && Array.isArray(v.value.items) ? v.value.items.map((it) => [it.messageId, it]) : [])
  }).catch(() => {
    /* 静默：评价拉不到不阻聊天，图标显示为未评价态；下次打开会话再试 */
  }).finally(() => {
    s._fbLoading = false
    s._fbLoaded = true
    if (S.current === s.id) scheduleRender(s)
  })
}
async function rateMsg(s, item, rating) {
  vibrate(8)
  if (!item.mid) return
  if (!s._fbLoaded) { toast('评价还没就绪，稍后再试', true); return }
  const cur = (s._fb && s._fb.get(item.mid)) || null
  try {
    if (cur && cur.rating === rating) {
      const v = await rpc('messageFeedback/delete', { request: { sessionId: s.id, messageId: item.mid, ifVersion: cur.version } })
      if (v && v.ok) { s._fb.delete(item.mid); toast(rating === 'positive' ? '已撤销好评' : '已撤销差评') }
      else { toast('别处刚改过这条评价，已刷新', true); loadFb(s, true); return }
    } else {
      const v = await rpc('messageFeedback/put', { request: { sessionId: s.id, messageId: item.mid, rating, ifVersion: cur ? cur.version : null } })
      if (v && v.ok) { s._fb.set(item.mid, v.value); toast('谢谢反馈 ✓') }
      else { toast('别处刚改过这条评价，已刷新', true); loadFb(s, true); return }
    }
  } catch (e) { toast('评价失败：' + e.message, true); return }
  if (S.current === s.id) scheduleRender(s)
}
/* 压缩摘要单：被压缩条数 / tokens / 摘要全文；临时浮层与「模型选择」同构（nm-ov 模式） */
function openCompactSheet(cp) {
  let ov = $('#cp-ov')
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = 'cp-ov'
    ov.innerHTML = '<div class="sheet q-sheet"><div class="grabber"></div><div class="qd-head"><span class="qd-title">压缩摘要</span><span class="qd-cnt"></span><button class="think-close" id="cp-close" type="button" aria-label="关闭">✕</button></div><div class="qd-list" id="cp-list"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) ovSet('cp-ov', false) })
    $('#cp-close').onclick = () => ovSet('cp-ov', false)
  }
  const list = $('#cp-list')
  list.textContent = ''
  list.appendChild(el('div', 'cp-meta', '被压缩 ' + (cp.count || '?') + ' 条 · 约 ' + fmtTok(cp.tokens || 0) + ' tokens' + (cp.model ? ' · 摘要模型 ' + cp.model : '')))
  list.appendChild(el('div', 'cp-body', cp.summary && cp.summary.trim() ? cp.summary : '（本次压缩没有生成摘要文本）'))
  list.appendChild(el('div', 'sheet-note', '上下文太长时，宿主把较早的对话浓缩成这段摘要再继续——之后模型的「记忆」以它为准，更早的细节可能被略过。'))
  ovSet('cp-ov', true)
}
/* 「只有思考没有正文」的 assistant 消息先攒在会话上，交给下一条内容承载（避免空泡泡） */
function takeThinkBuf(s) {
  const t = s._thinkBuf || ''
  s._thinkBuf = ''
  return t
}
/* 思考小图标（meta 行内）：live=紫色三点波浪，静态=灰色 */
function thinkDot(onTap, live) {
  const d = el('button', 'meta-ico think' + (live ? ' live' : ''))
  d.type = 'button'
  d.setAttribute('aria-label', live ? '查看正在进行的思考' : '查看思考过程')
  d.innerHTML = ICONS.think
  d.onclick = (e) => { e.stopPropagation(); vibrate(8); onTap() }
  return d
}
/* 思考抽屉：底部拉起，直播中实时滚动 */
const thinkDrawer = { session: null, live: false }
function openThink(opts) {
  const ov = $('#think-overlay'), dr = $('#think-drawer'), body = $('#think-body'), liveBadge = $('#think-live')
  thinkDrawer.session = opts.session || null
  thinkDrawer.live = !!opts.live
  body.textContent = opts.live ? liveReasoningText(opts.session) : (opts.text || '')
  liveBadge.classList.toggle('on', !!opts.live)
  ovSet('think-overlay', true); dr.classList.add('open')
  body.scrollTop = body.scrollHeight
}
function liveReasoningText(s) {
  if (!s || !s.live || !s.live.reasoning) return ''
  return Object.keys(s.live.reasoning).sort((a, b) => a - b).map((k) => s.live.reasoning[k]).join('')
}
function closeThink() {
  ovSet('think-overlay', false)
  const dr = $('#think-drawer')
  if (dr) dr.classList.remove('open')
  thinkDrawer.session = null; thinkDrawer.live = false
}
/* 抽屉打开期间，思考流增量实时灌入 */
function pumpThinkDrawer(s) {
  if (!thinkDrawer.session || thinkDrawer.session.id !== s.id) return
  if (!$('#think-drawer').classList.contains('open')) return
  const body = $('#think-body')
  body.textContent = liveReasoningText(s)
  body.scrollTop = body.scrollHeight
}
function settleThinkDrawer(s) {
  if (s && thinkDrawer.session && thinkDrawer.session.id !== s.id) return
  const b = $('#think-live')
  if (b) b.classList.remove('on')
  // 直播结束时把最终完整思考（来自事件的 reasoning 块）灌入抽屉，用户无感续读
  if (s && thinkDrawer.session && thinkDrawer.session.id === s.id) {
    const body = $('#think-body')
    const last = [...s.items].reverse().find((i) => i.kind === 'assistant' && i.reasoning && i.reasoning.trim())
    if (body && last && last.reasoning.trim()) body.textContent = last.reasoning
    thinkDrawer.live = false
  }
}


/* ================= 渲染：会话列表 ================= */
function statusBadge(s) {
  for (const a of s.approvals.values()) if (!a.outcome) return ['approval', '等待审批']
  for (const q of s.questions.values()) if (!q.outcome) return ['question', '等待回答']
  if (s.running) return ['running', '运行中']
  return ['done', '空闲']
}
/* 会话 → 工作区归属：严格跟随宿主注册表（workspace/follow 的 sessionIds）。
 * 曾有「cwd 相同也归入」的兜底——但宿主对未挂载的会话显示「未归类」（cwd 只是它创建时的目录），
 * 兜底会让手机和桌面口径分叉（实测：cwd 恰好等于某工作区路径的未挂载会话被错误归组）。 */
function findWs(s) {
  return S.workspaces.find((w) => (w.sessionIds || []).includes(s.id)) || null
}
/* 置顶会话：宿主没有置顶协议，偏好只存本机；列表里置顶项单独成组放在最前。 */
function splitPinned(list) {
  const pinned = [], rest = []
  for (const s of list) (S.pinned.has(s.id) ? pinned : rest).push(s)
  return [pinned, rest]
}
function pinGroup() {
  const h = el('div', 'ws-group pin-group')
  h.appendChild(icon('pin', 14))
  h.appendChild(el('span', null, '置顶'))
  return h
}
function savePinned() { try { localStorage.setItem('dshm-pinned', JSON.stringify([...S.pinned])) } catch (e) {} }

/* 搜索框内的清除键：只跟「输入框有没有值」走（空格也算），清空后保持焦点。
   视觉 18px，热区 44×44；绝对定位，不推文字、不撑高。 */
function syncSearchX() {
  const inp = $('#search'), x = $('#search-x')
  if (!inp || !x) return
  const on = inp.value.length > 0
  x.classList.toggle('on', on)
  x.setAttribute('aria-hidden', on ? 'false' : 'true')
  x.tabIndex = on ? 0 : -1
}
function clearSearch() {
  const inp = $('#search')
  if (!inp) return
  if (inp.value) {
    inp.value = ''
    inp.dispatchEvent(new Event('input', { bubbles: true }))
  }
  inp.focus({ preventScroll: true })
  vibrate(8)
}
function syncListSeg(qRaw) {
  const seg = $('#list-seg')
  if (!seg) return
  const input = $('#search')
  const q = qRaw != null ? qRaw : (input ? input.value.trim() : '')
  const h = location.hash || '#/'
  // 分段控件在“搜索中”让位给范围摘要；列表页待办过滤/会话页仍和原来一样隐藏
  seg.style.display = (h === '#/' && !S.todoMode && !q) ? 'flex' : 'none'
}
function renderList() {
  // 卡片内联改名期间冻结重绘：后台投影/流式帧的 300ms 列表刷新会换掉正在输入的 DOM，
  // 中文输入法组字被打断、未提交的草稿也会丢。改名结束（保存/取消）后统一重绘。
  if (inlineRename) return
  closeCardMenu(false)
  const wrap = $('#session-list')
  if (!wrap) return
  wrap.textContent = ''
  const qRaw = ($('#search').value || '').trim()
  const q = qRaw.toLowerCase()
  let visible = [...S.sessions.values()]
    .filter((s) => !s.blank || s.running || s.title || s.createdHere)
    .filter((s) => !s.subagent)
    .filter((s) => !S.archived.has(s.id))
    .filter((s) => !q || sessTitle(s).toLowerCase().includes(q) || (s.cwd || '').toLowerCase().includes(q))
    .sort((a, b) => listTs(b.updatedAt) - listTs(a.updatedAt))
  // 同步分段控件的选中态
  document.querySelectorAll('.seg-btn').forEach((b) => { const on = b.dataset.mode === S.listMode; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false') })
  // 清除键/范围摘要/分段控件都先同步，再走各分支——否则在“待办”或“自动化”页里
  // 开始搜索后再清空，会停在搜索态的隐藏分段控件上。
  syncSearchX()
  syncListSeg(qRaw)
  updateSearchScope(qRaw, visible.length)
  // 提醒中心：第三档就地渲染（同屏切换，无中间页）；搜索时仍回落到会话结果
  if (S.listMode === 'rem' && !q) { setListTitle('自动化'); renderRemList(wrap); return }
  setListTitle(null)  // 大标题默认「会话」；下钻工作区时再覆盖为工作区名
  if (S.todoMode && !qRaw) {
    visible = visible.filter(hasPending)
    if (!visible.length) {
      wrap.appendChild(el('div', 'empty-state', '没有待处理的事项 ✓'))
      return
    }
    const [pinned, rest] = splitPinned(visible)
    if (pinned.length) {
      wrap.appendChild(pinGroup())
      for (const s of pinned) wrap.appendChild(sessionCard(s))
    }
    if (rest.length) {
      const g = el('div', 'ws-group')
      g.appendChild(icon('bolt', 14))
      g.appendChild(el('span', null, '待处理（' + rest.length + '）'))
      wrap.appendChild(g)
      for (const s of rest) wrap.appendChild(sessionCard(s))
    }
    appendLoadMore(wrap)
    return
  }
  // 搜索是跨「标题/路径 + 消息内容」的一个结果面：先给会话命中，再把消息命中接在下面；
  // 未命中标题/路径只是范围信息，不再先铺一块空状态。
  if (qRaw) {
    if (visible.length) {
      wrap.appendChild(searchSectionHead('会话', 'chat'))
      for (const s of visible) wrap.appendChild(sessionCard(s, true))
    }
    renderGlobSection(wrap, qRaw, visible.length > 0)
    return
  }
  if (!visible.length) {
    if (!S.listLoaded) {
      wrap.appendChild(el('div', 'empty-state', '正在加载会话…'))
      return
    }
    wrap.appendChild(el('div', 'empty-state', '还没有会话\n点右下角 ＋ 新建'))
    return
  }
  // 「继续上次会话」置顶入口已移除：两级工作区视图 + 「最近活跃」时间视图都能一步直达最近对话
  // 按时间视图：置顶会话单独成组放在最前，其余按最近活跃降序，
  // 再按「今天 / 昨天 / 近 7 天 / 更早」分组；日期头不给数量，避免每个头都变成一屏噪声。
  if (S.listMode === 'time') {
    const [pinned, rest] = splitPinned(visible)
    if (pinned.length) {
      wrap.appendChild(pinGroup())
      for (const s of pinned) wrap.appendChild(sessionCard(s, true))
    }
    // 固定按「今天 → 昨天 → 近 7 天 → 更早」输出；同一 key 只出一个日期头。
    const byDay = new Map()
    for (const s of rest) {
      const key = listDayKey(s.updatedAt)
      if (!byDay.has(key)) byDay.set(key, [])
      byDay.get(key).push(s)
    }
    for (const key of LIST_DAY_ORDER) {
      const items = byDay.get(key)
      if (!items || !items.length) continue
      wrap.appendChild(el('div', 'list-day', LIST_DAY_LABEL[key]))
      for (const s of items) wrap.appendChild(sessionCard(s, true))
    }
    appendLoadMore(wrap)
    return
  }
  /* 按工作区视图：两级结构 ——
     第一级只显示工作区行（不铺开里面的对话），按组内最近活跃降序；
     点进去才看到该工作区下的会话卡，同样按最近活跃降序。 */
  const byWs = new Map()
  const ungrouped = []
  for (const s of visible) {
    const ws = findWs(s)
    if (ws) { if (!byWs.has(ws.workspaceId)) byWs.set(ws.workspaceId, []); byWs.get(ws.workspaceId).push(s) }
    else ungrouped.push(s)
  }
  const wsSorted = S.workspaces
    .map((ws) => ({ id: ws.workspaceId, name: ws.title || ws.path, iconName: 'folder', list: byWs.get(ws.workspaceId) }))
    .filter((x) => x.list && x.list.length)
  if (ungrouped.length) wsSorted.push({ id: '__other__', name: '未分类', iconName: 'chat', list: ungrouped })
  // 工作区本身按「组内最近活跃」排序（visible 已按 updatedAt 降序，每组第一条即最新）
  wsSorted.sort((a, b) => b.list[0].updatedAt - a.list[0].updatedAt)
  // 下钻态：工作区没了（会话全部归档等）就退回列表
  let drill = wsSorted.find((x) => x.id === S.wsDrill)
  if (S.wsDrill && !drill) S.wsDrill = null
  if (drill) {
    const back = el('div', 'ws-back')
    back.setAttribute('role', 'button'); back.setAttribute('tabindex', '0')
    back.appendChild(el('span', 'wb-arrow', '‹'))
    back.appendChild(el('span', null, '全部工作区'))
    const backFn = () => { vibrate(8); S.wsDrill = null; renderList(); listScrollTop() }
    back.onclick = backFn
    back.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); backFn() } }
    wrap.appendChild(back)
    const [pinned, rest] = splitPinned(drill.list)
    if (pinned.length) {
      wrap.appendChild(pinGroup())
      for (const s of pinned) wrap.appendChild(sessionCard(s))
    }
    for (const s of rest) wrap.appendChild(sessionCard(s))
    appendLoadMore(wrap)
    setListTitle(drill.name)
    return
  }
  setListTitle(null)
  for (const entry of wsSorted) wrap.appendChild(wsRow(entry))
  appendLoadMore(wrap)
}
/* ---- 全局搜索（消息内容）：PWA 本地字符索引（/api/pwa.search） ----
   宿主的 session/search 用 FTS5 unicode61，中文整段是一个 token（旺佳旺 搜不到
   海口万达旺佳旺超市），且冷索引在有会话写入时永远不收敛。手机端改用宿主进程里
   的本地索引：只回 sessionId + snippet，这里拼一层轻 UI。
   350ms 防抖 + seq 乱序守卫；索引建立中会每 2.5s 取一次增量结果。
   旧宿主没有该路由时回退 session/search（404/405）。 */
async function pwaContentSearch(q) {
  let r
  try {
    r = await fetch('/api/pwa.search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: q }),
      signal: AbortSignal.timeout(20000),
    })
  } catch (e) {
    return null   // 连接失败：交给旧通道再试一次，别把搜索卡死在本地
  }
  if (r.status === 404 || r.status === 405 || r.status === 501) return null
  if (!r.ok) throw new Error('content search: HTTP ' + r.status)
  return await r.json()
}
function scheduleGlobSearch() {
  const q = ($('#search').value || '').trim()
  const g = S.glob
  g.q = q
  clearTimeout(g.timer)
  clearTimeout(g.poll)
  g.polls = 0
  g.seq++   // 输入已前进：作废在途响应，旧词结果不能覆盖新词
  g.loading = false
  g.error = false
  g.results = []
  g.hasMore = false
  g.building = false
  g.indexed = 0
  g.total = 0
  if (q.length < 2) return
  // 防抖窗内也算“搜索中”：范围摘要先给反馈，不预支“没有命中”
  g.loading = true
  g.timer = setTimeout(runGlobSearch, 350)
}
async function runGlobSearch() {
  const q = S.glob.q
  if (!q || q.length < 2) return
  const seq = ++S.glob.seq
  S.glob.loading = true
  try {
    let v = await pwaContentSearch(q)
    if (v === null) v = await rpc('session/search', { request: { query: q } })
    if (seq !== S.glob.seq) return   // 输入已前进：丢弃过期响应
    S.glob.loading = false; S.glob.error = false
    S.glob.results = (v && v.items) || []
    S.glob.hasMore = !!(v && v.hasMore)
    S.glob.building = !!(v && v.building)
    S.glob.indexed = Number(v && v.indexed) || 0
    S.glob.total = Number(v && v.total) || 0
    // 索引还在后台建立：结果先出，等增量补齐；同一个词最多续 160 次（约 6 分钟）
    if (S.glob.building && S.glob.q === q && S.glob.polls < 160) {
      S.glob.polls++
      clearTimeout(S.glob.poll)
      S.glob.poll = setTimeout(() => { if (S.glob.q === q) runGlobSearch() }, 2500)
    }
  } catch (e) {
    if (seq !== S.glob.seq) return
    S.glob.loading = false; S.glob.error = true; S.glob.results = []; S.glob.hasMore = false; S.glob.building = false
  }
  if (S.glob.q === q) renderListSoon()
}
/* 有效消息命中（旧宿主/坏数据里可能夹空项） */
function validGlobHits() { return (S.glob.results || []).filter((h) => h && h.sessionId) }
function globIndexing() {
  const g = S.glob
  return !!g.building && (g.total === 0 || g.indexed < g.total)
}
function globProgress() {
  const g = S.glob
  return globIndexing() && g.total ? g.indexed + '/' + g.total : ''
}
function searchSectionHead(label, icName) {
  const h = el('div', 'search-sec')
  h.appendChild(icon(icName, 13))
  h.appendChild(el('span', null, label))
  return h
}
function searchProgress() {
  const p = globProgress()
  const n = el('div', 'search-progress')
  n.appendChild(el('span', 'search-spinner'))
  n.appendChild(el('span', null, p ? '正在建立消息索引 ' + p + '…' : '正在准备消息搜索…'))
  return n
}
function searchEmptyState(q, opts) {
  const o = opts || {}
  const box = el('div', 'search-empty')
  box.setAttribute('role', 'status')
  const ic = el('div', 'se-ic')
  ic.appendChild(icon('search', 20))
  box.appendChild(ic)
  if (o.error) {
    box.appendChild(el('h3', 'se-title', '消息内容暂时没搜成'))
    box.appendChild(el('p', 'se-sub', '标题和路径也没有命中'))
    box.appendChild(el('p', 'se-tip', '稍后再试一次，或换个词'))
    return box
  }
  box.appendChild(el('h3', 'se-title', '没有找到「' + q + '」'))
  if (q.length < 2) {
    box.appendChild(el('p', 'se-sub', '只搜索了会话标题与路径'))
    box.appendChild(el('p', 'se-tip', '再输入 1 个字，就能搜索消息内容'))
  } else {
    box.appendChild(el('p', 'se-sub', '已搜索会话标题、路径和消息内容'))
    box.appendChild(el('p', 'se-tip', '试试更短的关键词，或消息里出现过的词'))
  }
  return box
}
/* 搜索范围摘要：替代分段控件；只有真的 0 命中时让位给空状态 */
function updateSearchScope(qRaw, localCount) {
  const scope = $('#search-scope')
  if (!scope) return
  if (!qRaw) { scope.hidden = true; scope.textContent = ''; scope._html = ''; return }
  const g = S.glob
  const hits = qRaw.length >= 2 && g.q === qRaw ? validGlobHits() : []
  const indexing = qRaw.length >= 2 && g.q === qRaw && globIndexing()
  const searching = qRaw.length >= 2 && (g.q !== qRaw || (g.loading && !hits.length))
  const allZero = qRaw.length >= 2 && g.q === qRaw && !localCount && !hits.length && !g.loading && !g.error && !indexing
  if (allZero) { scope.hidden = true; scope.textContent = ''; scope._html = ''; return }
  let html = '<span>标题/路径 <b>' + localCount + '</b></span><span class="scope-sep" aria-hidden="true"></span>'
  if (qRaw.length < 2) html += '<span class="scope-hint">再输入 1 个字可搜索消息内容</span>'
  else if (searching) html += '<span>消息内容 <span class="scope-live"><span class="search-spinner"></span>搜索中…</span></span>'
  else if (g.error) html += '<span>消息内容 暂不可用</span>'
  else html += '<span>消息内容 <b>' + hits.length + (g.hasMore ? '+' : '') + '</b></span>'
  if (scope._html !== html) { scope.innerHTML = html; scope._html = html }
  scope.hidden = false
}
/* 消息内容段：标题/路径命中已经由 renderList 放在上面；这里只处理消息结果 */
function renderGlobSection(wrap, q, hasLocal) {
  const g = S.glob
  if (q.length < 2) {
    if (!hasLocal) wrap.appendChild(searchEmptyState(q))
    return
  }
  if (g.q !== q) return
  if (g.error) {
    if (!hasLocal) wrap.appendChild(searchEmptyState(q, { error: true }))
    return
  }
  const hits = validGlobHits()
  // 轮询增量时保留已有结果，避免每 2.5s 把结果区闪成“搜索中”
  if (g.loading && !hits.length) return
  const indexing = globIndexing()
  if (hits.length) {
    wrap.appendChild(searchSectionHead('消息内容', 'search'))
    for (const h of hits.slice(0, 20)) wrap.appendChild(globHitNode(h, q))
  }
  if (indexing) { wrap.appendChild(searchProgress()); return }
  if (!hits.length && !hasLocal) { wrap.appendChild(searchEmptyState(q)); return }
  if (g.hasMore) wrap.appendChild(el('div', 'search-note', '结果较多，试试更具体的关键词'))
}
/* 单条命中：会话标题 + 摘要（命中词高亮）+ 工作区提示；点按直达会话 */
function globHitNode(hit, q) {
  const s = S.sessions.get(hit.sessionId)
  const row = el('div', 'glob-hit')
  row.setAttribute('role', 'button')
  row.setAttribute('tabindex', '0')
  row.setAttribute('aria-label', '打开会话：' + (s ? sessTitle(s) : hit.sessionId))
  row.appendChild(el('div', 'gh-title', s ? sessTitle(s) : '会话 ' + String(hit.sessionId).slice(0, 8)))
  row.appendChild(snipNode(hit.snippet || '', q))
  if (s && s.cwd) row.appendChild(el('div', 'gh-ws', s.cwd.split('/').filter(Boolean).pop() || s.cwd))
  const open = () => { vibrate(8); location.hash = '#/s/' + hit.sessionId }
  row.onclick = open
  row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }
  return row
}
/* 摘要节点：命中片段 <mark> 高亮（大小写不敏感），最多 6 段防碎片化 */
function snipNode(snippet, q) {
  const n = el('div', 'gh-snip')
  const low = snippet.toLowerCase(), ql = q.toLowerCase()
  let i = 0, at
  while (ql && (at = low.indexOf(ql, i)) !== -1 && n.childNodes.length < 11) {
    if (at > i) n.appendChild(document.createTextNode(snippet.slice(i, at)))
    n.appendChild(el('mark', null, snippet.slice(at, at + q.length)))
    i = at + q.length
  }
  if (i < snippet.length) n.appendChild(document.createTextNode(snippet.slice(i)))
  return n
}
/* ================= 提醒中心（schedule/*） =================
   数据：schedule/catalog（全量任务 + 原会话绑定，空参数）；详情里的送达记录走 schedule/history；
   删除走 schedule/delete。宿主 Remote update 只支持改名/内容/时间（不支持暂停）——
   「改时间」按已确认的 UX 回原会话让 agent 改，不在手机上填表单。 */
function loadReminders(force) {
  const R = S.rem
  if (R.loading) return
  if (!force && R.loaded && Date.now() - R.at < 30000) return
  R.loading = true
  rpc('schedule/catalog', {}).then((items) => {
    R.items = Array.isArray(items) ? items : []
    R.loaded = true
    R.at = Date.now()
  }).catch(() => {
    /* 静默：拉不到就用旧数据；从未成功过则显示错误空态 */
  }).finally(() => {
    R.loading = false
    if (S.listMode === 'rem') renderListSoon()
  })
}
/* 人话时间：每天 08:30 / 每周一·三 09:00 / 每 30 分钟 / Cron 表达式 / 一次性「11月2日 14:00」 */
function remWhenText(t) {
  try {
    if (t.kind === 'daily') return '每天 ' + remHM(t.time)
    if (t.kind === 'weekly') {
      const names = ['一', '二', '三', '四', '五', '六', '日']
      return '每周' + (t.weekdays || []).map((w) => names[w - 1] || w).join('·') + ' ' + remHM(t.time)
    }
    if (t.kind === 'cron') return 'Cron ' + t.expression
    if (t.kind === 'every') {
      const s = t.everySeconds || 0
      if (s < 3600) return '每 ' + Math.max(1, Math.round(s / 60)) + ' 分钟'
      if (s < 86400) return '每 ' + Math.round(s / 3600) + ' 小时'
      return '每 ' + Math.round(s / 86400) + ' 天'
    }
    const d = new Date(t.scheduledAt)
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + remHM(d.getHours() + ':' + d.getMinutes())
  } catch (e) { return t.kind || '' }
}
function remHM(t) {
  const p = String(t || '').split(':')
  return (p[0] || '00') + ':' + (p[1] || '00')
}
/* 下次触发倒计时（只对 active 有意义；已结束的一次性任务没有下次） */
function remNextText(t) {
  if (t.status !== 'active') return null
  const ms = new Date(t.scheduledAt).getTime() - Date.now()
  if (!Number.isFinite(ms)) return null
  if (ms <= 0) return '即将送达'
  const m = Math.round(ms / 60000)
  if (m < 60) return m + ' 分钟后'
  const h = Math.floor(m / 60)
  if (h < 24) return h + ' 小时后'
  const d = new Date(t.scheduledAt)
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + remHM(d.getHours() + ':' + d.getMinutes())
}
function renderRemList(wrap) {
  const R = S.rem
  if (!R.loaded && R.loading) {
    wrap.appendChild(el('div', 'empty-state', '正在加载提醒…'))
    return
  }
  if (!R.loaded) {
    const box = el('div', 'empty-state')
    box.appendChild(el('div', null, '提醒还没加载出来'))
    const retry = el('button', 'empty-clear', '重试')
    retry.type = 'button'
    retry.onclick = () => { loadReminders(true); renderList() }
    box.appendChild(retry)
    wrap.appendChild(box)
    return
  }
  const items = [...R.items].sort((a, b) => {
    // 活动的按下次触发排前；已结束的沉底
    const ka = a.status === 'active' ? (new Date(a.scheduledAt).getTime() || 0) : Infinity
    const kb = b.status === 'active' ? (new Date(b.scheduledAt).getTime() || 0) : Infinity
    return ka - kb
  })
  if (!items.length) {
    const box = el('div', 'empty-state')
    box.appendChild(el('div', null, '还没有提醒'))
    const teach = el('div', 'rem-teach')
    teach.appendChild(el('div', 'rt-label', '在任意会话里对 agent 说一句'))
    teach.appendChild(el('div', 'rt-bubble', '「每天早上 8 点把昨天的补货数据总结发我」'))
    teach.appendChild(el('div', 'rt-note', '提醒由 agent 创建，到点自动把提示词发回那个会话'))
    box.appendChild(teach)
    wrap.appendChild(box)
    return
  }
  const g = el('div', 'ws-group')
  g.appendChild(icon('bolt', 14))
  g.appendChild(el('span', null, '提醒（' + items.length + '）'))
  wrap.appendChild(g)
  for (const t of items) wrap.appendChild(remRow(t))
}
function remRow(t) {
  const card = el('div', 'rem-card')
  card.setAttribute('role', 'button')
  card.setAttribute('tabindex', '0')
  card.setAttribute('aria-label', '提醒：' + t.title + '，' + remWhenText(t))
  const l1 = el('div', 'rem-l1')
  const when = el('span', 'rem-when', remWhenText(t))
  if (t.status !== 'active') when.classList.add('off')
  l1.appendChild(when)
  const next = remNextText(t)
  if (next) l1.appendChild(el('span', 'rem-next', next))
  else if (t.status !== 'active') l1.appendChild(el('span', 'rem-off-tag', '已结束'))
  card.appendChild(l1)
  card.appendChild(el('div', 'rem-title', t.title || ''))
  const src = S.sessions.get(t.sessionId)
  const l3 = el('div', 'rem-sub')
  l3.appendChild(el('span', 'rem-src', '来自 · ' + (src ? sessTitle(src) : String(t.sessionId || '').slice(0, 8))))
  if (t.lastDelivery && t.lastDelivery.deliveredAt) {
    const d = new Date(t.lastDelivery.deliveredAt)
    const today = new Date()
    const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()
    l3.appendChild(el('span', 'rem-deliv', same ? '今天 ' + remHM(d.getHours() + ':' + d.getMinutes()) + ' 已送达' : (d.getMonth() + 1) + '月' + d.getDate() + '日已送达'))
  }
  card.appendChild(l3)
  const open = () => { vibrate(8); openRemSheet(t) }
  card.onclick = open
  card.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }
  return card
}
/* 提醒详情单：元信息 + 最近送达（懒加载 history）+ 去原会话调整 / 删除（二次确认） */
function openRemSheet(t) {
  let ov = $('#rem-ov')
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = 'rem-ov'
    ov.innerHTML = '<div class="sheet q-sheet"><div class="grabber"></div><div class="qd-head"><span class="qd-title">提醒详情</span><span class="qd-cnt"></span><button class="think-close" id="rem-close" type="button" aria-label="关闭">✕</button></div><div class="qd-list" id="rem-list"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) ovSet('rem-ov', false) })
    $('#rem-close').onclick = () => ovSet('rem-ov', false)
  }
  const list = $('#rem-list')
  list.textContent = ''
  const row = (k, v) => { const r = el('div', 'rm-row'); r.appendChild(el('span', 'rm-k', k)); r.appendChild(el('span', 'rm-v', v)); return r }
  list.appendChild(row('时间', remWhenText(t) + (t.status === 'active' && remNextText(t) ? '（下次 ' + remNextText(t) + '）' : '')))
  list.appendChild(row('标题', t.title || ''))
  if (t.prompt && t.prompt !== t.title) list.appendChild(row('内容', t.prompt))
  if (t.timeZone) list.appendChild(row('时区', t.timeZone))
  const src = S.sessions.get(t.sessionId)
  const srcRow = row('来自会话', src ? sessTitle(src) : String(t.sessionId || '').slice(0, 8) + '…')
  srcRow.classList.add('rm-link')
  srcRow.onclick = () => { ovSet('rem-ov', false); goRemSession(t) }
  list.appendChild(srcRow)
  const hHead = el('div', 'rm-h', '最近送达')
  list.appendChild(hHead)
  const hBox = el('div', 'rm-hist', '加载中…')
  list.appendChild(hBox)
  rpc('schedule/history', { request: { sessionId: t.sessionId, id: t.id, limit: 10 } }).then((v) => {
    hBox.textContent = ''
    const recs = (v && Array.isArray(v.records) && v.records.length) ? v.records : null
    if (!recs) { hBox.appendChild(el('div', 'rm-none', '还没有送达记录')); return }
    for (const r of recs) {
      const d = new Date(r.deliveredAt)
      const item = el('div', 'rmh-item')
      item.appendChild(el('span', 'rmh-t', (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + remHM(d.getHours() + ':' + d.getMinutes())))
      item.appendChild(el('span', 'rmh-p', r.prompt ? (String(r.prompt).slice(0, 40) + (String(r.prompt).length > 40 ? '…' : '')) : '（旧回执无内容）'))
      hBox.appendChild(item)
    }
  }).catch(() => { hBox.textContent = ''; hBox.appendChild(el('div', 'rm-none', '送达记录拉取失败')) })
  const acts = el('div', 'rm-acts')
  const go = el('button', 'rm-go', '去原会话调整时间')
  go.type = 'button'
  go.onclick = () => { ovSet('rem-ov', false); goRemSession(t) }
  const del = el('button', 'rm-del', '删除提醒')
  del.type = 'button'
  del.onclick = async () => {
    if (del.dataset.arm !== '1') { del.dataset.arm = '1'; del.textContent = '再点一次确认删除'; vibrate(12); return }
    del.disabled = true
    del.textContent = '删除中…'
    try {
      await rpc('schedule/delete', { request: { id: t.id, sessionId: t.sessionId } })
      toast('提醒已删除 ✓')
      S.rem.items = S.rem.items.filter((x) => x.id !== t.id)
      ovSet('rem-ov', false)
      renderListSoon()
    } catch (e) { toast('删除失败：' + e.message, true); del.disabled = false; del.textContent = '删除提醒'; delete del.dataset.arm }
  }
  acts.appendChild(go)
  acts.appendChild(del)
  list.appendChild(acts)
  list.appendChild(el('div', 'sheet-note', '提醒由 agent 在会话里创建；改时间/改内容回原会话说一声即可（agent 会调更新工具），删除在这里直接生效。'))
  ovSet('rem-ov', true)
}
/* 回原会话并预填一句调整指令（光标置尾，直接补时间即可） */
function goRemSession(t) {
  location.hash = '#/s/' + t.sessionId
  setTimeout(() => {
    const inp = document.querySelector('#chat-input')
    if (inp) {
      inp.textContent = '把提醒「' + (t.title || '') + '」的时间改成 '
      try { inp.focus() } catch (e) {}
      const r = document.createRange(); r.selectNodeContents(inp); r.collapse(false)
      const sel = window.getSelection(); if (sel) { sel.removeAllRanges(); sel.addRange(r) }
    }
  }, 500)
}
/* ================= 交付物 + 工作区文件 =================
   交付物来自持久事件 deliverables/presented（files[].path 为宿主绝对路径）；
   图片字节走 GET /api/file?path=<abs>（同源 cookie 鉴权，20MiB 上限，mime 按扩展名）；
   视频与分享走 GET /api/pwa.file?path=<abs>（插件自带的鉴权流式路由，支持 Range，无 20MiB 上限）；
   「在 Mac 上打开」走 POST /api/present.open?sessionId&seq&index（交付物专用，旧会话可用）；
   工作区浏览走 workspaceFiles/{list,stat,read}（首参 wire 名 workspaceFileScopeId = 会话 id）；
   workspace/changes 的明细（/api/changes.summary）只在会话还活着时可查，404 就地降级。 */
const EXT_TEXT = new Set(['md', 'txt', 'json', 'js', 'ts', 'mjs', 'css', 'csv', 'log', 'xml', 'yml', 'yaml', 'sh', 'py', 'html', 'htm', 'svg'])
const EXT_IMG = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp'])
const EXT_VIDEO = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv'])
const mediaFileUrl = (absPath) => '/api/pwa.file?path=' + encodeURIComponent(absPath)
function extOf(p) { const m = String(p || '').split('/').pop().match(/\.([A-Za-z0-9]+)$/); return m ? m[1].toLowerCase() : '' }
function extLabel(ext) {
  if (!ext) return 'FILE'
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'XLS'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'bmp'].includes(ext)) return 'IMG'
  if (['html', 'htm'].includes(ext)) return 'HTM'
  if (ext === 'pdf') return 'PDF'
  if (ext === 'md') return 'MD'
  if (['doc', 'docx', 'ppt', 'pptx'].includes(ext)) return 'DOC'
  if (['json', 'js', 'ts', 'py', 'sh', 'yml', 'yaml', 'css', 'xml'].includes(ext)) return 'CODE'
  return ext.slice(0, 4).toUpperCase()
}
function fmtBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return ''
  if (n < 1024) return n + ' B'
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1048576).toFixed(1) + ' MB'
}
/* 时间线交付物卡：一组 = 一次 present 调用 */
function delsNode(s, item) {
  const card = el('div', 'dels-card')
  const head = el('div', 'dels-head')
  head.appendChild(el('span', 'dls-ico', '📦'))
  head.appendChild(el('span', 'dels-h-t', '交付物 · ' + item.files.length + ' 个文件'))
  card.appendChild(head)
  item.files.forEach((f, i) => {
    const row = el('div', 'del-file')
    row.setAttribute('role', 'button')
    row.setAttribute('tabindex', '0')
    row.setAttribute('aria-label', '交付物：' + f.path)
    const chip = el('span', 'ext-chip ' + extChipClass(extOf(f.path)), extLabel(extOf(f.path)))
    row.appendChild(chip)
    const mid = el('div', 'df-mid')
    mid.appendChild(el('div', 'df-name', String(f.path).split('/').pop()))
    if (f.description) mid.appendChild(el('div', 'df-desc', f.description))
    row.appendChild(mid)
    row.appendChild(el('span', 'df-go', '›'))
    const open = () => { vibrate(8); openFilePreview(s, { absPath: f.path, name: String(f.path).split('/').pop(), desc: f.description || '', origin: { seq: item.seq, index: i } }) }
    row.onclick = open
    row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }
    card.appendChild(row)
  })
  return card
}
function extChipClass(ext) {
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'c-xls'
  if (EXT_IMG.has(ext)) return 'c-img'
  if (['html', 'htm'].includes(ext)) return 'c-htm'
  if (ext === 'pdf') return 'c-pdf'
  if (ext === 'md') return 'c-md'
  return ''
}
/* 标题下交付物条：有交付物才出现，点开总清单 */
function updateDelsStrip(s) {
  const strip = document.getElementById('dels-strip')
  if (!strip) return
  const n = s.items.filter((x) => x.kind === 'dels').reduce((a, x) => a + x.files.length, 0)
  strip.style.display = n ? '' : 'none'
  if (n) strip.textContent = '📦 交付物 · ' + n + ' 个文件'
  strip.onclick = () => { vibrate(8); openDelsListSheet(s) }
}
function openDelsListSheet(s) {
  ensureOvSheet('dells-ov', '交付物', 'dells-list')
  const list = $('#dells-list')
  list.textContent = ''
  let n = 0
  for (const it of s.items) {
    if (it.kind !== 'dels') continue
    it.files.forEach((f, i) => {
      n++
      const row = el('div', 'del-file')
      const chip = el('span', 'ext-chip ' + extChipClass(extOf(f.path)), extLabel(extOf(f.path)))
      row.appendChild(chip)
      const mid = el('div', 'df-mid')
      mid.appendChild(el('div', 'df-name', String(f.path).split('/').pop()))
      if (f.description) mid.appendChild(el('div', 'df-desc', f.description))
      row.appendChild(mid)
      row.onclick = () => { vibrate(8); ovSet('dells-ov', false); openFilePreview(s, { absPath: f.path, name: String(f.path).split('/').pop(), desc: f.description || '', origin: { seq: it.seq, index: i } }) }
      list.appendChild(row)
    })
  }
  if (!n) list.appendChild(el('div', 'rm-none', '本会话还没有交付物——让 agent 用 present 工具交付文件即可出现在这里'))
  ovSet('dells-ov', true)
}
/* 通用临时浮层（qd-sheet 同构）：不存在则建 */
function ensureOvSheet(id, title, listId) {
  let ov = document.getElementById(id)
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = id
    ov.innerHTML = '<div class="sheet q-sheet"><div class="grabber"></div><div class="qd-head"><span class="qd-title">' + title + '</span><span class="qd-cnt"></span><button class="think-close" data-ov-close="' + id + '" type="button" aria-label="关闭">✕</button></div><div class="qd-list" id="' + listId + '"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) ovSet(id, false) })
    ov.querySelector('[data-ov-close]').onclick = () => ovSet(id, false)
  }
  return ov
}
/* 关单/换文件时彻底停掉内联播放器：pause + 移除 src + load() 会中断 Range 流。 */
function stopVideos(root) {
  if (!root) return
  for (const v of root.querySelectorAll('video')) {
    try { v.pause(); v.removeAttribute('src'); v.load() } catch (e) {}
  }
}
/* 文件预览单：图片内联（/api/file → blob）、视频内联（/api/pwa.file，支持 Range/拖动进度）、
   文本读首页（workspaceFiles/read），其余二进制只给动作。 */
function openFilePreview(s, opts) {
  ensureOvSheet('fp-ov', '文件', 'fp-list')
  const list = $('#fp-list')
  stopVideos(list)
  list.textContent = ''
  const ext = extOf(opts.absPath)
  const meta = el('div', 'fp-meta')
  meta.appendChild(el('span', 'ext-chip ' + extChipClass(ext), extLabel(ext)))
  const m2 = el('div', 'fp-mid')
  m2.appendChild(el('div', 'fp-name', opts.name))
  m2.appendChild(el('div', 'fp-path', opts.absPath))
  if (opts.desc) m2.appendChild(el('div', 'fp-desc', opts.desc))
  meta.appendChild(m2)
  list.appendChild(meta)
  const body = el('div', 'fp-body', '加载预览…')
  list.appendChild(body)
  const renderPreview = (kind, data) => {
    body.textContent = ''
    body.classList.remove('fit-img')
    if (kind === 'img') {
      const url = URL.createObjectURL(data)
      const img = el('img', 'fp-img')
      img.src = url
      img.alt = opts.name
      body.appendChild(img)
      body.classList.add('fit-img')
    } else if (kind === 'video') {
      const video = el('video', 'fp-video')
      video.controls = true
      video.playsInline = true
      video.setAttribute('playsinline', '')
      video.preload = 'metadata'
      video.addEventListener('error', () => {
        body.textContent = ''
        body.appendChild(el('div', 'fp-none', '这个视频无法在浏览器里播放（编码可能不受支持）——可以分享，或在 Mac 上打开'))
      })
      video.src = data
      body.appendChild(video)
    } else if (kind === 'text') {
      const pre = el('div', 'fp-text', data)
      body.appendChild(pre)
      if (!opts._eof) body.appendChild(el('div', 'fp-more', opts._truncated ? '（内容较长，仅显示开头部分）' : ''))
    } else {
      body.appendChild(el('div', 'fp-none', '这类文件不做内联预览——可以直接分享，或在 Mac 上打开'))
    }
  }
  const loadPreview = () => {
    if (EXT_VIDEO.has(ext)) {
      // 视频走流式路由直接做 <video> 源：不整包进内存，播放器自己按 Range 拖动。
      renderPreview('video', mediaFileUrl(opts.absPath))
    } else if (EXT_IMG.has(ext)) {
      fetch('/api/file?path=' + encodeURIComponent(opts.absPath), { credentials: 'same-origin' }).then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return r.blob()
      }).then((b) => renderPreview('img', b)).catch((e) => {
        body.textContent = ''
        body.appendChild(el('div', 'fp-none', '预览加载失败（' + e.message + '）'))
      })
    } else if (EXT_TEXT.has(ext)) {
      rpc('workspaceFiles/read', { workspaceFileScopeId: s.id, path: opts.wsPath || relPathOf(s, opts.absPath), range: { limit: 2000 } }).then((v) => {
        renderPreview('text', (v && v.text) || '')
      }).catch((e) => {
        body.textContent = ''
        body.appendChild(el('div', 'fp-none', '文本读取失败（' + e.message + '）'))
      })
    } else renderPreview('none')
  }
  loadPreview()
  const acts = el('div', 'rm-acts')
  const share = el('button', 'rm-go', '分享 / AirDrop')
  share.type = 'button'
  share.onclick = async () => {
    share.disabled = true
    share.textContent = '准备分享…'
    try {
      // 大文件（MP4 常见 20MiB+）必须走流式路由；旧版宿主没有该路由时退回 /api/file，
      // 小文件仍可分享，大文件会像以前一样报 413。
      let r = await fetch(mediaFileUrl(opts.absPath), { credentials: 'same-origin' })
      if (r.status === 404) r = await fetch('/api/file?path=' + encodeURIComponent(opts.absPath), { credentials: 'same-origin' })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const blob = await r.blob()
      const file = new File([blob], opts.name, { type: blob.type || 'application/octet-stream' })
      if (!(navigator.canShare && navigator.canShare({ files: [file] }))) throw new Error('此环境不支持分享文件')
      await navigator.share({ files: [file], title: opts.name })
    } catch (e) {
      const msg = String((e && e.message) || e)
      toast(/分享|share/i.test(msg) && /abort/i.test(msg) ? '已取消分享' : '分享失败：' + msg, !/abort/i.test(msg))
    } finally {
      share.disabled = false
      share.textContent = '分享 / AirDrop'
    }
  }
  const mac = el('button', 'rm-del fp-mac', '在 Mac 上打开')
  mac.type = 'button'
  mac.onclick = async () => {
    mac.disabled = true
    try {
      if (opts.origin) {
        const q = '/api/present.open?sessionId=' + encodeURIComponent(s.id) + '&seq=' + encodeURIComponent(opts.origin.seq) + '&index=' + encodeURIComponent(opts.origin.index)
        const r = await fetch(q, { method: 'POST', credentials: 'same-origin' })
        if (r.status === 204) toast('已在 Mac 上打开 ✓')
        else if (r.status === 404) toast('这条交付物记录已失效（文件可能被移动）', true)
        else toast('打开失败（HTTP ' + r.status + '）', true)
      } else {
        await rpc('session/openWorkspacePath', { request: { path: opts.absPath } })
        toast('已在 Mac 上打开 ✓')
      }
    } catch (e) { toast('打开失败：' + ((e && e.message) || e), true) }
    mac.disabled = false
  }
  acts.appendChild(share)
  acts.appendChild(mac)
  list.appendChild(acts)
  ovSet('fp-ov', true)
}
/* 宿主绝对路径 → 工作区相对（workspaceFiles/read 要相对路径；deliverables 给的是绝对路径） */
function relPathOf(s, absPath) {
  const cwd = s.cwd || ''
  if (cwd && String(absPath).startsWith(cwd + '/')) return String(absPath).slice(cwd.length + 1)
  if (cwd && String(absPath).startsWith(cwd)) return String(absPath).slice(cwd.length).replace(/^\//, '')
  return String(absPath).replace(/^\//, '')
}
/* 工作区文件单：面包屑 + 目录浏览（workspaceFiles/list）；点文件 stat 拿绝对路径后走统一预览 */
function openWsSheet(s) {
  ensureOvSheet('ws-ov', '工作区文件', 'ws-list')
  ovSet('ws-ov', true)
  const list = $('#ws-list')
  let cwd = '.'
  const bc = el('div', 'ws-bc')
  const body = el('div', 'ws-body', '加载中…')
  list.textContent = ''
  list.appendChild(bc)
  list.appendChild(body)
  const load = () => {
    body.textContent = '加载中…'
    rpc('workspaceFiles/list', { workspaceFileScopeId: s.id, path: cwd }).then((v) => {
      body.textContent = ''
      renderBc()
      const entries = (v && v.entries) || []
      const dirs = entries.filter((e2) => e2.type === 'directory').sort((a, b) => a.name.localeCompare(b.name))
      const files = entries.filter((e2) => e2.type === 'file').sort((a, b) => a.name.localeCompare(b.name))
      if (!entries.length) body.appendChild(el('div', 'rm-none', '这个目录是空的'))
      for (const e2 of dirs) {
        const row = el('div', 'wse-row')
        row.appendChild(el('span', 'wse-ico', '📁'))
        row.appendChild(el('span', 'wse-name', e2.name))
        row.appendChild(el('span', 'wse-side', '›'))
        row.onclick = () => { vibrate(6); cwd = cwd === '.' ? e2.name : cwd + '/' + e2.name; load() }
        body.appendChild(row)
      }
      for (const e2 of files) {
        const row = el('div', 'wse-row')
        const ext = extOf(e2.name)
        row.appendChild(el('span', 'ext-chip mini ' + extChipClass(ext), extLabel(ext)))
        row.appendChild(el('span', 'wse-name', e2.name))
        row.appendChild(el('span', 'wse-side', fmtBytes(e2.size)))
        row.onclick = () => {
          vibrate(6)
          const p = cwd === '.' ? e2.name : cwd + '/' + e2.name
          rpc('workspaceFiles/stat', { workspaceFileScopeId: s.id, path: p }).then((st) => {
            openFilePreview(s, { absPath: (st && st.absolutePath) || p, name: e2.name, desc: '', wsPath: p })
          }).catch(() => {
            openFilePreview(s, { absPath: p, name: e2.name, desc: '', wsPath: p })
          })
        }
        body.appendChild(row)
      }
      if (v && v.truncated) body.appendChild(el('div', 'rm-none', '条目太多，已截断'))
    }).catch((e) => {
      body.textContent = ''
      const box = el('div', 'rm-none', '读取失败：' + ((e && e.message) || e))
      body.appendChild(box)
    })
  }
  const renderBc = () => {
    bc.textContent = ''
    const root = el('span', 'ws-bc-seg', '工作区')
    root.onclick = () => { cwd = '.'; load() }
    bc.appendChild(root)
    if (cwd !== '.') {
      const parts = cwd.split('/')
      let acc = ''
      parts.forEach((p, i) => {
        acc = acc ? acc + '/' + p : p
        const seg = el('span', 'ws-bc-seg', p)
        seg.onclick = () => { cwd = acc; load() }
        bc.appendChild(el('span', 'ws-bc-sep', '/'))
        bc.appendChild(seg)
      })
    }
  }
  /* 本轮改动条（明细只对活会话有效，404 静默降级为提示文案） */
  if (s._wsChanged && s._wsChanged.seq != null) {
    const strip = el('div', 'ws-chg')
    strip.appendChild(el('span', null, '第 ' + s._wsChanged.turn + ' 轮改动了文件'))
    const btn = el('button', 'ws-chg-btn', '查看明细')
    btn.type = 'button'
    btn.onclick = () => {
      btn.disabled = true
      fetch('/api/changes.summary?sessionId=' + encodeURIComponent(s.id) + '&seq=' + encodeURIComponent(s._wsChanged.seq), { credentials: 'same-origin' }).then((r) => {
        if (r.status === 404) throw new Error('明细已不可用（会话结束后宿主不再保留）')
        if (!r.ok) throw new Error('HTTP ' + r.status)
        return r.json()
      }).then((v) => {
        const paths = []
        const dig = (x) => {
          if (!x) return
          if (typeof x === 'string') { if (x.includes('/')) paths.push(x); return }
          if (Array.isArray(x)) { x.forEach(dig); return }
          if (typeof x === 'object') { if (typeof x.path === 'string') paths.push(x.path); else Object.values(x).forEach(dig) }
        }
        dig(v)
        strip.textContent = ''
        if (paths.length) {
          strip.appendChild(el('span', null, '改动 ' + paths.length + ' 个文件：'))
          paths.slice(0, 3).forEach((p) => strip.appendChild(el('span', 'ws-chg-p', String(p).split('/').pop())))
          if (paths.length > 3) strip.appendChild(el('span', null, '等'))
        } else strip.appendChild(el('span', null, '本轮有文件改动'))
      }).catch((e) => {
        strip.textContent = ''
        strip.appendChild(el('span', null, String((e && e.message) || e)))
      })
    }
    strip.appendChild(btn)
    list.insertBefore(strip, body)
  }
  load()
}
/* 工作区行：图标 + 名称 + 最新会话 · 右侧会话数/时间，点按下钻 */
function wsRow(entry) {
  const row = el('div', 'ws-row')
  row.setAttribute('role', 'button')
  row.setAttribute('tabindex', '0')
  row.setAttribute('aria-label', entry.name + '，' + entry.list.length + ' 个会话')
  const ico = el('div', 'wsr-ico')
  ico.appendChild(icon(entry.iconName, 18))
  const mid = el('div'); mid.style.minWidth = '0'; mid.style.flex = '1'
  mid.appendChild(el('div', 'wsr-title', entry.name))
  mid.appendChild(el('div', 'wsr-sub', sessTitle(entry.list[0])))
  const side = el('div', 'wsr-side')
  side.appendChild(el('div', 'wsr-time', fmtTime(entry.list[0].updatedAt)))
  side.appendChild(el('div', 'wsr-n', entry.list.length + ' 会话'))
  const chev = el('span', 'wsr-chev', '›')
  row.append(ico, mid, side, chev)
  const open = () => { vibrate(8); S.wsDrill = entry.id; renderList(); listScrollTop() }
  row.onclick = open
  row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() } }
  return row
}
/* 列表大标题：下钻时显示工作区名，否则回到「会话」 */
function setListTitle(name) {
  const t = document.querySelector('#view-list .big-title')
  if (t) t.textContent = name || '会话'
}
function listScrollTop() {
  const sc = $('#list-scroll')
  if (sc) sc.scrollTop = 0
}
/* 列表卡上的团队线：最多 4 个头像，超出用 +N；任务只报进行中，没有进行中才退回完成数 */
function teamCardLine(s, st) {
  const team = teamOf(s)
  const line = el('div', 'team-line')
  const stack = el('span', 'av-stack')
  stack.setAttribute('aria-hidden', 'true')
  const shown = team.members.slice(0, 4)
  shown.forEach((m, i) => stack.appendChild(avNode(m.name, 24, teamTone(i))))
  if (team.members.length > shown.length) stack.appendChild(el('span', 'av-more', '+' + (team.members.length - shown.length)))
  const mid = el('span', 'tl-main')
  mid.appendChild(el('b', null, st.total + ' 名成员'))
  mid.appendChild(el('span', null, st.running + ' 运行中'))
  const task = el('span', 'tl-task')
  task.appendChild(el('i'))
  task.appendChild(el('span', null, st.active > 0 ? st.active + ' 任务进行中' : st.completed > 0 ? st.completed + ' 项任务完成' : st.tasks.length + ' 个任务'))
  line.append(stack, mid, task)
  return line
}
/* 运行中卡片：提问 1 行 + 本轮 Agent 最新文字 2 行（没有文字就思考态）。
   与 chat 里「你/它」的层级一致；空着比拿上一轮冒充更诚实。 */
function runningPreviewNode(s, question) {
  const wrap = el('div', 'sr-wrap')
  const q = previewText(question)
  if (q) {
    const row = el('div', 'sr-row sr-you')
    row.appendChild(el('span', 'sr-k', '你'))
    row.appendChild(el('span', 'sr-you-tx', q))
    wrap.appendChild(row)
  }
  const row = el('div', 'sr-row sr-agent')
  row.appendChild(el('span', 'sr-k', 'Agent'))
  const box = el('div', 'sr-a-box')
  const text = previewText(s.livePreview)
  if (text) {
    box.appendChild(el('span', 'sr-a-tx', text))
  } else {
    const think = el('div', 'sr-think')
    const dots = el('span', 'sr-dots')
    dots.appendChild(el('b')); dots.appendChild(el('b')); dots.appendChild(el('b'))
    think.appendChild(dots)
    think.appendChild(el('span', null, '正在思考…'))
    box.appendChild(think)
    box.appendChild(el('div', 'sr-skel'))
  }
  row.appendChild(box)
  wrap.appendChild(row)
  return wrap
}
function sessionCard(s, showWs) {
  const card = el('div', 'session-card')
  card.setAttribute('role', 'button')
  card.setAttribute('tabindex', '0')
  const st = !s.subagent ? teamStats(s) : null
  const teamCard = !!st && hasTeamView(s)
  if (teamCard) card.classList.add('team-card')
  const main = el('div', 's-main')
  const row1 = el('div', 'row1')
  row1.appendChild(el('span', 's-title', sessTitle(s)))
  if (isUnread(s)) {
    const ud = el('span', 's-unread')
    ud.setAttribute('aria-label', '未读')
    row1.appendChild(ud)
  }
  row1.appendChild(el('span', 's-time', fmtTime(s.updatedAt)))
  main.appendChild(row1)
  // 第二行只放“最后一条消息”摘要；运行中换成「你一句 + Agent 最新一句（2 行）」。
  // 没有摘要时宁缺毋滥，空白的新会话给一句「还没有消息」。
  const runQuestion = s.running && s.turnOpen ? (s.lastPrompt || s.lastPreview) : ''
  if (s.running && s.turnOpen && (runQuestion || s.livePreview)) {
    main.appendChild(runningPreviewNode(s, runQuestion))
  } else {
    const prev = previewText(s.lastPreview)
    if (prev) main.appendChild(el('div', 's-preview', prev))
    else if (s.blank) main.appendChild(el('div', 's-preview s-preview-empty', '还没有消息'))
    else if (!showWs) {
      const wl = wsLabelOf(s)
      if (wl) main.appendChild(el('div', 's-preview s-preview-empty', wl))
    }
  }
  // Lead 卡上的团队信号：成员头像 + 运行中人数 + 任务进度；子会话不铺进主列表。
  if (teamCard) {
    const rail = el('span', 'team-rail')
    rail.setAttribute('aria-hidden', 'true')
    card.appendChild(rail)
    main.appendChild(teamCardLine(s, st))
  }
  const row3 = el('div', 'row3')
  const [cls, label] = statusBadge(s)
  // 「空闲」对每一行都成立，重复出现只会抢注意力；只在真的要你处理/正在跑时才出徽标。
  if (cls !== 'done') {
    const b = el('span', 'badge ' + cls)
    b.appendChild(el('span', 'b-dot'))
    b.appendChild(el('span', null, label))
    row3.appendChild(b)
  }
  if (s.agentPreset) row3.appendChild(el('span', 's-meta', s.agentPreset))
  // 时间视图：卡片上标注所属工作区，保持上下文可辨（工作区视图本身已分组，不重复）
  if (showWs) {
    const name = wsLabelOf(s)
    if (name) row3.appendChild(el('span', 's-ws', name))
  }
  if (row3.children.length) main.appendChild(row3)

  // 常驻右侧的 ⋯：不依赖隐藏手势，点开是竖向操作菜单。
  const dots = el('button', 's-dots')
  dots.type = 'button'
  dots.dataset.sid = s.id
  dots.setAttribute('aria-haspopup', 'menu')
  dots.setAttribute('aria-expanded', 'false')
  dots.setAttribute('aria-label', '更多操作：' + sessTitle(s))
  const dotCircle = el('span', 's-dot-circle')
  dotCircle.appendChild(icon('qlist', 18))
  dots.appendChild(dotCircle)
  dots.onclick = (e) => {
    e.stopPropagation()
    if (cardMenuState.sid === s.id) closeCardMenu()
    else openCardMenu(s, dots, e.detail === 0)
  }
  card.append(main, dots)
  card.dataset.sid = s.id
  const open = () => { location.hash = '#/s/' + s.id }
  card.onclick = () => {
    if (card.classList.contains('renaming')) return   // 编辑标题时不触发「打开会话」
    if (cardMenuState.sid) { closeCardMenu(false); return }
    open()
  }
  card.onkeydown = (e) => {
    if (card.classList.contains('renaming')) return
    if (e.target && e.target.closest && e.target.closest('.s-dots')) return
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open() }
  }
  return card
}
/* 会话卡右侧 ⋯ 菜单：常驻入口，点开竖向菜单（替代左滑手势）。 */
const cardMenuState = { sid: null, btn: null }
/* 卡片内联改名：⋯ → 改名直接在卡片标题行里编辑，不再打开二级操作单。
   inlineRename 存在期间 renderList() 冻结——流式帧/投影 300ms 一次的列表重绘
   会把正在输入的 DOM 换掉，中文输入法的组字会被打断、草稿也会丢。 */
let inlineRename = null
function togglePinned(s) {
  const on = !S.pinned.has(s.id)
  if (on) S.pinned.add(s.id)
  else S.pinned.delete(s.id)
  savePinned()
  return on
}
function closeCardMenu(refocus) {
  if (!cardMenuState.sid) return
  const menu = $('#card-menu'), catcher = $('#card-menu-catcher')
  if (menu) { menu.classList.remove('show'); menu.textContent = '' }
  if (catcher) catcher.classList.remove('show')
  if (cardMenuState.btn) cardMenuState.btn.setAttribute('aria-expanded', 'false')
  const btn = cardMenuState.btn
  cardMenuState.sid = null
  cardMenuState.btn = null
  ovPop('card-menu')
  if (refocus && btn && btn.isConnected) btn.focus({ preventScroll: true })
}
function cardMenuRow(act, ico, label, cls) {
  const b = el('button', 'card-menu-row' + (cls ? ' ' + cls : ''))
  b.type = 'button'
  b.setAttribute('role', 'menuitem')
  b.dataset.act = act
  b.appendChild(icon(ico, 18))
  b.appendChild(el('span', null, label))
  return b
}
function cardMenuRows(s) {
  const frag = document.createDocumentFragment()
  frag.appendChild(cardMenuRow('pin', 'pin', S.pinned.has(s.id) ? '取消置顶' : '置顶', 'pin' + (S.pinned.has(s.id) ? ' on' : '')))
  frag.appendChild(cardMenuRow('rename', 'pencil', '改名'))
  frag.appendChild(cardMenuRow('fork', 'fork', '分叉'))
  if (s.running) frag.appendChild(cardMenuRow('stop', 'stop', '停止', 'stop'))
  const sep = el('div', 'card-menu-sep')
  sep.setAttribute('role', 'separator')
  frag.appendChild(sep)
  frag.appendChild(cardMenuRow('archive', 'archive', '归档'))
  return frag
}
function positionCardMenu(btn) {
  const menu = $('#card-menu')
  if (!menu) return
  const r = btn.getBoundingClientRect()
  const mw = menu.offsetWidth, mh = menu.offsetHeight
  let left = Math.min(window.innerWidth - mw - 10, Math.max(10, r.right - mw))
  let top = r.bottom + 6
  if (top + mh > window.innerHeight - 10) top = r.top - mh - 6
  top = Math.max(10, top)
  menu.style.left = Math.round(left) + 'px'
  menu.style.top = Math.round(top) + 'px'
}
function findSessionCard(sid) {
  for (const node of document.querySelectorAll('.session-card')) {
    if (node.dataset.sid === sid) return node
  }
  return null
}
function beginCardRename(s, card) {
  if (!s || !card) return
  if (inlineRename) endCardRename()
  const main = card.querySelector('.s-main')
  if (!main) return
  const row = el('div', 's-rename-row')
  const input = el('input', 's-rename-input')
  input.type = 'text'
  input.value = s.title || ''
  input.placeholder = '会话标题'
  input.setAttribute('aria-label', '会话标题')
  input.setAttribute('enterkeyhint', 'done')
  input.autocomplete = 'off'
  input.spellcheck = false
  const save = el('button', 's-rename-btn s-rename-ok')
  save.type = 'button'
  save.setAttribute('aria-label', '保存标题')
  save.appendChild(icon('check', 18))
  const cancel = el('button', 's-rename-btn s-rename-cancel')
  cancel.type = 'button'
  cancel.setAttribute('aria-label', '取消改名')
  cancel.appendChild(icon('close', 18))
  row.append(input, save, cancel)
  main.prepend(row)
  card.classList.add('renaming')
  // 卡片本体是 role=button；编辑态里放了输入框和按钮，改成 group 让读屏能进到控件，
  // 并按原值在结束时还原。
  const prevRole = card.getAttribute('role')
  const prevTab = card.getAttribute('tabindex')
  card.setAttribute('role', 'group')
  card.removeAttribute('tabindex')
  const st = { sid: s.id, card, row, input, save, cancel, saving: false, prevRole, prevTab }
  inlineRename = st
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return   // 中文输入法组字中的 Enter/Escape 不当作保存/取消
    if (e.key === 'Enter') { e.preventDefault(); saveCardRename() }
    else if (e.key === 'Escape') { e.preventDefault(); cancelCardRename(true) }
  })
  // 键盘开着时点输入框旁的按钮，iOS 会先收键盘导致合成 click 丢位——用项目里的 onTap 走 touchend。
  onTap(save, () => saveCardRename())
  onTap(cancel, () => cancelCardRename(true))
  // iOS 只在手势任务内同步 focus 才会弹出键盘；这一步必须留在 ⋯ 菜单点击的同一拍里。
  // 键盘弹起后通常会把聚焦的输入框滚进可视区，下一帧只兜底列表位置，不抢焦点。
  input.focus({ preventScroll: true })
  input.select()
  requestAnimationFrame(() => {
    if (inlineRename !== st) return
    const r = input.getBoundingClientRect()
    if (r.top < 0 || r.bottom > window.innerHeight) input.scrollIntoView({ block: 'center' })
  })
}
function endCardRename() {
  const st = inlineRename
  if (!st) return null
  inlineRename = null
  try { st.input.blur() } catch (e) {}
  if (st.row && st.row.parentNode) st.row.remove()
  if (st.card) {
    st.card.classList.remove('renaming')
    if (st.prevRole === null) st.card.removeAttribute('role')
    else st.card.setAttribute('role', st.prevRole)
    if (st.prevTab === null) st.card.removeAttribute('tabindex')
    else st.card.setAttribute('tabindex', st.prevTab)
  }
  return st
}
function cancelCardRename(refocus) {
  const st = endCardRename()
  if (!st) return
  if (refocus && st.card && st.card.isConnected) st.card.focus({ preventScroll: true })
}
async function saveCardRename() {
  const st = inlineRename
  if (!st || st.saving) return
  const s = sess(st.sid)
  if (!s) { cancelCardRename(false); return }
  const t = st.input.value.replace(/\s+/g, ' ').trim()
  if (!t) { toast('标题不能为空', true); st.input.focus(); return }
  st.saving = true
  st.save.disabled = true
  st.cancel.disabled = true
  st.input.readOnly = true
  vibrate(8)
  try {
    const v = await rpc('session/rename', { request: { sessionId: s.id, title: t } })
    const title = v && typeof v.title === 'string' && v.title ? v.title : t
    s.title = title
    s._titleAt = Date.now()   // 改名后短窗内本地胜出：在途旧 title 投影/列表响应不得把它改回去
    if (inlineRename === st) endCardRename()
    renderList()
    toast('已重命名 ✓')
  } catch (e) {
    if (inlineRename === st) {
      st.saving = false
      st.save.disabled = false
      st.cancel.disabled = false
      st.input.readOnly = false
      st.input.focus()
      try { st.input.setSelectionRange(st.input.value.length, st.input.value.length) } catch (e2) {}
    }
    toast('重命名失败：' + e.message, true)
  }
}
function openCardMenu(s, btn, focusFirst) {
  closeCardMenu(false)
  const menu = $('#card-menu'), catcher = $('#card-menu-catcher')
  if (!menu || !catcher) return
  cardMenuState.sid = s.id
  cardMenuState.btn = btn
  menu.textContent = ''
  menu.appendChild(cardMenuRows(s))
  catcher.classList.add('show')
  menu.classList.add('show')
  btn.setAttribute('aria-expanded', 'true')
  positionCardMenu(btn)
  menu.onclick = (e) => {
    const row = e.target.closest('.card-menu-row')
    if (row) { e.stopPropagation(); doCardMenuAction(row.dataset.act) }
  }
  catcher.onclick = () => closeCardMenu(false)
  ovPush('card-menu')
  if (focusFirst) requestAnimationFrame(() => { const first = menu.querySelector('.card-menu-row'); if (first) first.focus({ preventScroll: true }) })
}
async function doCardMenuAction(act) {
  const sid = cardMenuState.sid
  if (!sid) return
  const s = sess(sid)
  const card = findSessionCard(sid)
  closeCardMenu(false)
  if (!s) return
  vibrate(8)
  if (act === 'pin') {
    const on = togglePinned(s)
    renderList()
    toast(on ? '已置顶' : '已取消置顶')
    return
  }
  if (act === 'rename') { beginCardRename(s, card); return }
  if (act === 'fork') {
    try { toast('正在分叉…'); const v = await rpc('session/fork', { request: { sessionId: s.id } }); toast('已分叉 ✓'); location.hash = '#/s/' + v.sessionId; flushForkTail(v.sessionId) } catch (e) { toast('分叉失败：' + e.message, true) }
    return
  }
  if (act === 'stop') {
    try { await rpc('session/cancel', { request: { sessionId: s.id } }); s.running = false; renderList(); toast('已发送停止 ■') } catch (e) { toast(e.message, true) }
    return
  }
  if (act === 'archive') {
    try { const av = await rpc('workspace/archiveSession', { request: { sessionId: s.id } }); if (av && Array.isArray(av.archivedSessionIds)) S.archived = new Set(av.archivedSessionIds); S.sessions.delete(s.id); renderList(); toast('已归档（桌面端可恢复）') } catch (e) { toast('归档失败：' + e.message, true) }
  }
}
window.addEventListener('resize', () => closeCardMenu(false))
/* 内联改名：点卡片外的任何地方先收掉编辑（只还原 DOM，不整表重绘，免得把正要点的目标挪走）。 */
document.addEventListener('pointerdown', (e) => {
  if (!inlineRename || inlineRename.saving) return   // 保存请求在途时先别收编辑框，失败还能原地重试
  if (e.target && e.target.closest && e.target.closest('.session-card.renaming')) return
  cancelCardRename(false)
}, true)
/* 长按会话卡 → 操作单（重命名 / 分叉 / 归档 / 停止），对齐桌面能力 */
let sessMenuTimer = null
function initSessionLongPress(sc) {
  if (!sc) return
  // 移动端用卡片右侧的 ⋯ 菜单；长按现在是「展开最近消息预览」，见 initPeekGestures。
  // 桌面调试：右键唤出会话操作单。
  sc.addEventListener('contextmenu', (e) => {
    const card = e.target.closest && e.target.closest('.session-card')
    if (!card) return
    e.preventDefault()
    if (Peek.pressing || Peek.active) return
    openSessionMenu(card.dataset.sid, e.clientX, e.clientY)
  })
}

/* ================= 首页会话卡：长按展开最近消息（原型通过） ================= */
const PEEK_HOLD_MS = 380
const PEEK_MOVE_CANCEL = 8
const PEEK_THRESHOLD = 56
const PEEK_MSGS = 8
const PEEK_MAX_WIDTH = 756

function peekClearSelection() {
  try {
    const sel = window.getSelection && window.getSelection()
    if (sel && sel.rangeCount) sel.removeAllRanges()
  } catch (e) {}
}

/* 让预览卡让开上下两条 HUD；iPhone 的 safe-area 由 env() 决定，用探针读一次 */
function peekSafeInsets() {
  const probe = el('div')
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
    'padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)'
  document.body.appendChild(probe)
  const cs = getComputedStyle(probe)
  const out = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }
  probe.remove()
  return out
}

function peekMessageText(e) {
  if (!e) return ''
  if (e.type === 'user/message' && e.data && e.data.source && e.data.source.kind === 'user') {
    const c = e.data.content
    const t = typeof c === 'string' ? c : textOf(c)
    return String(t || '').replace(/\r/g, '').trim()
  }
  if (e.type === 'assistant/message') {
    const c = e.data && (e.data.message ? e.data.message.content : e.data.content)
    const t = typeof c === 'string' ? c : textOf(c)
    return String(t || '').replace(/\r/g, '').trim()
  }
  return ''
}

function peekFallbackMsgs(s) {
  const out = []
  const q = previewText(s.lastPrompt)
  if (q) out.push({ who: 'you', text: q })
  const a = previewText(s.livePreview || s.lastPreview)
  if (a) out.push({ who: 'ai', text: a, live: !!s.livePreview })
  return out
}

/* 最近消息：沿用列表的 session/page 尾部拉取，只取用户/助手的文字，不进工具/思考。
   一次按住多一次请求；同一 asOf 的尾部缓存 12s。 */
async function peekLoadMessages(s) {
  const asOf = s.asOfSeq || 0
  if (s._peekCache && s._peekCache.asOf === asOf && Date.now() - s._peekCache.at < 12000) {
    return { msgs: s._peekCache.msgs, error: null }
  }
  if (!asOf) return { msgs: peekFallbackMsgs(s), error: null }
  try {
    const pg = await rpc('session/page', { request: { address: { kind: 'session', sessionId: s.id }, throughSeq: asOf, maxMessages: 64 } })
    const recs = (pg.records || []).map((r) => r.event || r).filter(Boolean)
    const msgs = []
    for (const e of recs) {
      const text = peekMessageText(e)
      if (!text) continue
      msgs.push({ who: e.type === 'user/message' ? 'you' : 'ai', text })
    }
    const out = msgs.slice(-PEEK_MSGS)
    s._peekCache = { asOf, at: Date.now(), msgs: out }
    return { msgs: out, error: null }
  } catch (e) {
    return { msgs: peekFallbackMsgs(s), error: e }
  }
}

function peekHeadHTML(s) {
  const ws = wsLabelOf(s)
  const [bcls, blabel] = statusBadge(s)
  const badge = bcls === 'done' ? '' :
    '<span class="badge ' + bcls + '"><span class="b-dot"></span><span>' + esc(blabel) + '</span></span>'
  return '<div class="pk-head">' +
      '<div class="pk-title-row"><div class="pk-title">' + esc(sessTitle(s)) + '</div>' +
        '<span class="pk-time">' + esc(fmtTime(s.updatedAt)) + '</span></div>' +
      '<div class="pk-meta">' + badge +
        (ws ? '<span class="pk-ws">' + esc(ws) + '</span>' : '') +
        '<span class="pk-preview-tag">预览</span></div>' +
    '</div>'
}
function peekLoadingHTML() {
  return '<div class="pk-loading" aria-hidden="true">' +
    '<div class="pk-skel w70"></div><div class="pk-skel w52"></div><div class="pk-skel w62"></div>' +
  '</div>'
}
function peekEmptyHTML(error) {
  return '<div class="pk-note' + (error ? ' err' : '') + '">' +
    (error ? '最近消息读取失败 · 上滑仍然可以打开会话' : '还没有消息') + '</div>'
}
function peekStageHTML(s) {
  return peekHeadHTML(s) +
    '<div class="pk-thread">' + peekLoadingHTML() + '</div>' +
    '<div class="pk-foot"><span class="pk-dot"></span><span class="pk-foot-label">正在读取最近消息…</span>' +
      '<span class="pk-foot-hint">中间松手取消</span></div>'
}
function peekTargetsHTML() {
  return '<div class="peek-backdrop" aria-hidden="true"></div>' +
    '<div class="peek-target" data-dir="open"><div class="pt-ring"></div>' +
      '<div class="pt-copy"><b class="pt-label">打开会话</b><span class="pt-sub">上滑</span></div></div>' +
    '<div class="peek-target" data-dir="close"><div class="pt-ring"></div>' +
      '<div class="pt-copy"><b class="pt-label">关闭预览</b><span class="pt-sub">下滑</span></div></div>'
}
function peekMsgsHTML(msgs) {
  return msgs.map((m) =>
    '<div class="pk-msg ' + (m.who === 'you' ? 'you' : 'bot') + '"><div class="pk-bubble">' + esc(m.text) + '</div></div>'
  ).join('')
}
function peekMarkShort() {
  if (!Peek.stage) return
  const thread = Peek.stage.querySelector('.pk-thread')
  if (!thread) return
  thread.classList.remove('short')
  const cs = getComputedStyle(thread)
  const gap = parseFloat(cs.rowGap) || 0
  const kids = thread.querySelectorAll('.pk-msg')
  let h = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
  for (const k of kids) h += k.getBoundingClientRect().height
  h += Math.max(0, kids.length - 1) * gap
  if (thread.clientHeight - h > 120) thread.classList.add('short')
}
function peekFoot() {
  if (!Peek.stage) return
  const s = sess(Peek.sid)
  const label = Peek.stage.querySelector('.pk-foot-label')
  const dot = Peek.stage.querySelector('.pk-dot')
  if (label) label.textContent = s && s.running ? '运行中 · 实时预览' : '最近消息'
  if (dot) dot.classList.toggle('run', !!(s && s.running))
}
function peekRenderMessages(s, msgs, error) {
  if (!Peek.stage) return
  const thread = Peek.stage.querySelector('.pk-thread')
  if (!thread) return
  Peek.msgs = msgs || []
  if (!Peek.msgs.length) {
    thread.classList.remove('short')
    thread.innerHTML = peekEmptyHTML(error)
  } else {
    thread.innerHTML = peekMsgsHTML(Peek.msgs)
  }
  peekFoot()
  peekSyncLive()
  peekMarkShort()
}
/* 运行中的会话：把列表已经在刷新的 livePreview 接在最后一条后面，按住期间持续更新 */
function peekSyncLive() {
  if (!Peek.active || Peek.finishing || !Peek.stage) return
  const thread = Peek.stage.querySelector('.pk-thread')
  if (!thread) return
  const s = sess(Peek.sid)
  const live = s && s.running ? String(s.livePreview || '') : ''
  const existing = thread.querySelector('[data-peek-live]')
  if (!live) {
    if (existing) existing.remove()
    Peek.liveText = ''
    peekFoot()
    return
  }
  if (existing) {
    const b = existing.querySelector('.pk-bubble')
    if (b) b.textContent = live
    if (b) b.appendChild(el('i', 'pk-caret'))
    Peek.liveText = live
    peekFoot()
    return
  }
  const lastAi = [...Peek.msgs].reverse().find((m) => m.who === 'ai')
  if (lastAi && lastAi.text && (lastAi.text === live || lastAi.text.includes(live))) {
    Peek.liveText = live
    peekFoot()
    return
  }
  const row = el('div', 'pk-msg bot')
  row.dataset.peekLive = '1'
  const bubble = el('div', 'pk-bubble')
  bubble.textContent = live
  bubble.appendChild(el('i', 'pk-caret'))
  row.appendChild(bubble)
  thread.appendChild(row)
  const rows = thread.querySelectorAll('.pk-msg')
  if (rows.length > PEEK_MSGS + 1) rows[0].remove()
  Peek.liveText = live
  peekFoot()
  peekMarkShort()
}

function startPeek(card, startPointerY) {
  if (Peek.active || Peek.finishing || !card) return
  const s = sess(card.dataset.sid)
  if (!s) return
  peekClearSelection()
  hideSelectorMenu()
  const r = card.getBoundingClientRect()
  const ar = $('#app').getBoundingClientRect()
  const safe = peekSafeInsets()
  const side = 10
  const gap = 64
  const width = Math.min(PEEK_MAX_WIDTH, Math.max(240, Math.round(ar.width - side * 2)))
  const target = {
    left: Math.round((ar.width - width) / 2),
    top: Math.round(safe.top + gap),
    width,
    height: Math.max(240, Math.round(ar.height - (safe.top + gap) - (safe.bottom + gap))),
  }
  let layer = $('#peek-layer')
  if (!layer) {
    layer = el('div', 'peek-layer')
    layer.id = 'peek-layer'
    layer.setAttribute('aria-hidden', 'true')
    layer.innerHTML = peekTargetsHTML()
    const openRing = layer.querySelector('.peek-target[data-dir="open"] .pt-ring')
    const closeRing = layer.querySelector('.peek-target[data-dir="close"] .pt-ring')
    if (openRing) openRing.appendChild(icon('arrowUp', 17))
    if (closeRing) closeRing.appendChild(icon('arrowDown', 17))
    $('#app').appendChild(layer)
  }
  layer.className = 'peek-layer on'
  layer.querySelectorAll('.peek-target .pt-ring').forEach((ring) => ring.style.setProperty('--p', '0'))
  const openSubReset = layer.querySelector('.peek-target[data-dir="open"] .pt-sub')
  const closeSubReset = layer.querySelector('.peek-target[data-dir="close"] .pt-sub')
  if (openSubReset) openSubReset.textContent = '上滑'
  if (closeSubReset) closeSubReset.textContent = '下滑'
  const old = layer.querySelector('.peek-stage')
  if (old) old.remove()
  const stage = el('div', 'peek-stage')
  stage.innerHTML = peekStageHTML(s)
  stage.style.left = Math.round(r.left) + 'px'
  stage.style.top = Math.round(r.top) + 'px'
  stage.style.width = Math.round(r.width) + 'px'
  stage.style.height = Math.round(r.height) + 'px'
  layer.appendChild(stage)
  Peek.active = true
  Peek.finishing = false
  Peek.pressing = false
  Peek.sid = s.id
  Peek.card = card
  Peek.stage = stage
  Peek.layer = layer
  Peek.target = target
  Peek.start = { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
  Peek.raw = 0
  Peek.startPointerY = Number(startPointerY) || 0
  Peek.intent = null
  Peek.armed = false
  Peek.dragging = false
  Peek.msgs = []
  Peek.liveText = ''
  Peek.gen += 1
  const gen = Peek.gen
  card.style.visibility = 'hidden'
  $('#app').classList.add('peeking')
  Peek.suppressUntil = Date.now() + 1600
  vibrate(10)
  requestAnimationFrame(() => {
    if (!Peek.active || Peek.gen !== gen) return
    layer.classList.add('show')
    stage.classList.add('expanding')
    void stage.offsetWidth
    stage.style.left = target.left + 'px'
    stage.style.top = target.top + 'px'
    stage.style.width = target.width + 'px'
    stage.style.height = target.height + 'px'
  })
  peekLoadMessages(s).then((res) => {
    if (!Peek.active || Peek.gen !== gen) return
    peekRenderMessages(s, res.msgs, res.error)
  })
  clearInterval(Peek.liveTimer)
  Peek.liveTimer = setInterval(() => {
    if (Peek.active) peekSyncLive()
  }, 700)
}
function hideSelectorMenu() {
  if (cardMenuState.sid) closeCardMenu(false)
}

function peekUpdateDrag(rawY) {
  if (!Peek.active || Peek.finishing || !Peek.stage) return
  const raw = rawY
  if (!Peek.dragging && Math.abs(raw) > 0.5) {
    Peek.dragging = true
    Peek.stage.style.transition = 'none'
  }
  Peek.raw = raw
  const sign = raw < 0 ? -1 : 1
  const abs = Math.abs(raw)
  const eased = abs <= 80 ? abs : 80 + (abs - 80) * 0.4
  const visual = sign * Math.min(eased * 0.12, 6)
  const p = Math.min(1, abs / PEEK_THRESHOLD)
  Peek.stage.style.transform = 'translate3d(0,' + visual + 'px,0) scale(' + (1 - p * 0.006) + ')'
  // 下滑只关预览、不归档（AUDIT #167）：下滑是手机上通用的「取消」手势，绑归档会让人凭直觉一拖就中招；
  // 归档是破坏性动作，只保留 ⋯ 菜单的显式入口。因此只有「上滑打开」能武装提交，下滑过了阈值只提示「松开关闭预览」。
  const intent = abs < 10 ? null : (raw < 0 ? 'open' : 'close')
  Peek.intent = intent
  const armed = abs >= PEEK_THRESHOLD && intent === 'open' ? 'open' : false
  if (armed && !Peek.armed) { Peek.armed = true; vibrate(14) }
  else if (!armed && Peek.armed) Peek.armed = false
  const closeReady = intent === 'close' && abs >= PEEK_THRESHOLD
  const layer = Peek.layer
  layer.classList.toggle('to-open', intent === 'open')
  layer.classList.toggle('to-close', intent === 'close')
  layer.classList.toggle('armed-open', armed === 'open')
  const openRing = layer.querySelector('.peek-target[data-dir="open"] .pt-ring')
  const closeRing = layer.querySelector('.peek-target[data-dir="close"] .pt-ring')
  if (openRing) openRing.style.setProperty('--p', intent === 'open' ? p.toFixed(3) : '0')
  if (closeRing) closeRing.style.setProperty('--p', intent === 'close' ? p.toFixed(3) : '0')
  const openSub = layer.querySelector('.peek-target[data-dir="open"] .pt-sub')
  const closeSub = layer.querySelector('.peek-target[data-dir="close"] .pt-sub')
  if (openSub) openSub.textContent = armed === 'open' ? '松开即生效' : '上滑'
  if (closeSub) closeSub.textContent = closeReady ? '松开关闭预览' : '下滑'
  const foot = Peek.stage.querySelector('.pk-foot-hint')
  if (foot) {
    if (armed === 'open') foot.textContent = '松开打开会话'
    else if (closeReady) foot.textContent = '松开关闭预览'
    else if (intent === 'open') foot.textContent = '继续上滑 · 松开打开'
    else if (intent === 'close') foot.textContent = '继续下滑 · 松开关闭预览'
    else foot.textContent = '中间松手取消'
  }
}

function peekCloseLayer() {
  const layer = Peek.layer
  clearInterval(Peek.liveTimer)
  Peek.liveTimer = null
  Peek.active = false
  Peek.pressing = false
  Peek.finishing = false
  const sid = Peek.sid
  const card = sid ? $('#session-list .session-card[data-sid="' + sid + '"]') : null
  if (card) card.style.visibility = ''
  if (layer) {
    layer.classList.remove('on', 'show', 'to-open', 'to-close', 'armed-open', 'armed-close', 'committing')
    const stage = layer.querySelector('.peek-stage')
    if (stage) stage.remove()
  }
  $('#app').classList.remove('peeking')
  Peek.sid = null
  Peek.card = null
  Peek.stage = null
  Peek.layer = null
  Peek.target = null
  Peek.start = null
  Peek.raw = 0
  Peek.startPointerY = 0
  Peek.intent = null
  Peek.armed = false
  Peek.dragging = false
  Peek.msgs = []
  Peek.liveText = ''
  Peek.suppressUntil = Date.now() + 700
}

function finishPeek(cancelled) {
  if (!Peek.active || Peek.finishing) return
  Peek.finishing = true
  Peek.pressing = false
  // 只有「上滑打开」是提交动作；下滑过阈值 = 顺着手指方向关掉预览（不归档，见 AUDIT #167）。
  const commit = !cancelled && Peek.intent === 'open' && Math.abs(Peek.raw) >= PEEK_THRESHOLD
  const dismiss = !cancelled && Peek.intent === 'close' && Math.abs(Peek.raw) >= PEEK_THRESHOLD
  const intent = Peek.intent
  const sid = Peek.sid
  const stage = Peek.stage
  const layer = Peek.layer
  const start = Peek.start
  const gen = Peek.gen
  Peek.suppressUntil = Date.now() + 1600
  if (commit) vibrate(12)
  layer.classList.add('committing')
  const bd = layer.querySelector('.peek-backdrop')
  if (commit && intent === 'open') {
    stage.style.transition = 'transform .24s cubic-bezier(.2,.9,.25,1), opacity .2s ease'
    stage.style.transform = 'translate3d(0,-44px,0) scale(1.02)'
    stage.style.opacity = '0'
    if (bd) bd.style.opacity = '0'
    setTimeout(() => {
      if (Peek.gen !== gen) return
      peekCloseLayer()
      location.hash = '#/s/' + sid
    }, 240)
    return
  }
  if (dismiss) {
    stage.style.transition = 'transform .22s cubic-bezier(.2,.9,.25,1), opacity .18s ease'
    stage.style.transform = 'translate3d(0,120px,0) scale(.97)'
    stage.style.opacity = '0'
    if (bd) { bd.style.transition = 'opacity .18s ease'; bd.style.opacity = '0' }
    setTimeout(() => {
      if (Peek.gen !== gen) return
      peekCloseLayer()
    }, 200)
    return
  }
  stage.style.transition = 'left .26s cubic-bezier(.32,.72,0,1), top .26s cubic-bezier(.32,.72,0,1), width .26s cubic-bezier(.32,.72,0,1), height .26s cubic-bezier(.32,.72,0,1), border-radius .26s cubic-bezier(.32,.72,0,1), transform .26s cubic-bezier(.32,.72,0,1)'
  stage.style.left = start.left + 'px'
  stage.style.top = start.top + 'px'
  stage.style.width = start.width + 'px'
  stage.style.height = start.height + 'px'
  stage.style.transform = 'translate3d(0,0,0) scale(1)'
  if (bd) bd.style.opacity = '0'
  setTimeout(() => {
    if (Peek.gen !== gen) return
    peekCloseLayer()
  }, 280)
}

function initPeekGestures(sc) {
  if (!sc) return
  let press = null
  const clearPress = () => {
    if (press && press.timer) clearTimeout(press.timer)
    press = null
    Peek.pressing = false
  }
  sc.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (e.isPrimary === false || Peek.active || Peek.finishing) return
    if (S.current) return
    const listView = $('#view-list')
    if (!listView || !listView.classList.contains('active')) return
    peekClearSelection()
    const card = e.target && e.target.closest ? e.target.closest('.session-card') : null
    if (!card || (e.target.closest && e.target.closest('.s-dots'))) return
    if (card.classList.contains('renaming') || inlineRename) return
    if (cardMenuState.sid) return
    const sid = card.dataset.sid
    Peek.pressing = true
    press = { id: e.pointerId, sid, x: e.clientX, y: e.clientY, timer: null }
    press.timer = setTimeout(() => {
      if (!press || Peek.active || Peek.finishing) return
      const cur = $('#session-list .session-card[data-sid="' + sid + '"]')
      const startY = press ? press.y : 0
      clearPress()
      if (cur) startPeek(cur, startY)
    }, PEEK_HOLD_MS)
  })
  window.addEventListener('pointermove', (e) => {
    if (Peek.active) {
      if (Peek.finishing) return
      peekUpdateDrag(e.clientY - Peek.startPointerY)
      return
    }
    if (!press || e.pointerId !== press.id) return
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > PEEK_MOVE_CANCEL) clearPress()
  }, { passive: true })
  window.addEventListener('pointerup', (e) => {
    if (Peek.active && !Peek.finishing) { finishPeek(false); return }
    if (press && e.pointerId === press.id) clearPress()
  })
  window.addEventListener('pointercancel', (e) => {
    if (Peek.active && !Peek.finishing) { finishPeek(true); return }
    if (press && e.pointerId === press.id) clearPress()
  })
  window.addEventListener('blur', () => { if (Peek.active && !Peek.finishing) finishPeek(true); clearPress() })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && Peek.active && !Peek.finishing) finishPeek(true) })
  window.addEventListener('resize', () => { if (Peek.active && !Peek.finishing) finishPeek(true) })
  document.addEventListener('touchmove', (e) => {
    if (Peek.active && e.cancelable) e.preventDefault()
  }, { passive: false })
  document.addEventListener('click', (e) => {
    if (Date.now() < Peek.suppressUntil) { e.preventDefault(); e.stopPropagation() }
  }, true)
  document.addEventListener('selectionchange', () => {
    if (Peek.pressing || Peek.active) peekClearSelection()
  })
  document.addEventListener('selectstart', (e) => {
    if (Peek.pressing || Peek.active) { e.preventDefault(); return }
    const t = e.target
    if (!t || !t.closest) return
    // 列表选区锁不能连内联改名的输入框一起禁掉；输入框里要能拖选标题文字。
    if (t.closest('.s-rename-input')) return
    if (t.closest('#list-scroll')) e.preventDefault()
  })
}

function openSessionMenu(sid, x, y, expandRename) {
  if (inlineRename) cancelCardRename(false)
  const s = sess(sid)
  if (!s) return
  const ov = $('#sess-ov'), sheet = $('#sess-sheet')
  const titleEl = $('#sess-menu-title')
  titleEl.textContent = sessTitle(s)
  // 运行中才显示「停止」
  $('#sess-a-stop').style.display = s.running ? 'flex' : 'none'
  $('#sess-rename-box').classList.remove('show')
  $('#sess-rename-save').classList.remove('show')
  sheet.classList.remove('editing')
  $('#sess-rename-box').textContent = sessTitle(s)
  const sessBody = $('#sess-sheet .q-body')
  if (sessBody) sessBody.scrollTop = 0
  const wire = (id, fn) => { $(id).onclick = fn }
  const expandRenameBox = () => {
    vibrate(8)
    $('#sess-rename-box').classList.add('show')
    $('#sess-rename-save').classList.add('show')
    sheet.classList.add('editing')
    $('#sess-rename-box').focus()
  }
  wire('#sess-a-rename', expandRenameBox)
  if (expandRename) setTimeout(expandRenameBox, 120)  // 左滑「改名」直达编辑
  wire('#sess-rename-save', async () => {
    const t = editableText($('#sess-rename-box')).replace(/\n+/g, ' ')
    if (!t) { toast('标题不能为空', true); return }
    vibrate(8)
    try {
      await rpc('session/rename', { request: { sessionId: sid, title: t } })
      s.title = t
      s._titleAt = Date.now()   // 改名后短窗内本地胜出：在途的旧 title 投影/列表响应不得把它改回去（保存无效 bug）
      closeSessionMenu()
      renderList()
      toast('已重命名 ✓')
    } catch (e) { toast('重命名失败：' + e.message, true) }
  })
  wire('#sess-a-fork', async () => {
    vibrate(8)
    try {
      closeSessionMenu()
      toast('正在分叉…')
      const v = await rpc('session/fork', { request: { sessionId: sid } })
      toast('已分叉 ✓ 正在打开')
      location.hash = '#/s/' + v.sessionId
      flushForkTail(v.sessionId)
    } catch (e) { toast('分叉失败：' + e.message, true) }
  })
  wire('#sess-a-archive', async () => {
    vibrate(8)
    try {
      const av = await rpc('workspace/archiveSession', { request: { sessionId: sid } })
      if (av && Array.isArray(av.archivedSessionIds)) S.archived = new Set(av.archivedSessionIds)
      S.sessions.delete(sid)
      closeSessionMenu()
      renderList()
      toast('已归档（可在桌面端恢复）')
    } catch (e) { toast('归档失败：' + e.message, true) }
  })
  wire('#sess-a-stop', async () => {
    vibrate(8)
    try {
      await rpc('session/cancel', { request: { sessionId: sid } })
      s.running = false
      closeSessionMenu()
      renderList()
      toast('已发送停止 ■')
    } catch (e) { toast(e.message, true) }
  })
  ovSet('sess-ov', true); sheet.classList.add('open')
}
function closeSessionMenu() {
  blurInside($('#sess-sheet'))
  ovSet('sess-ov', false); $('#sess-sheet').classList.remove('open')
}
function refreshBadges() {
  // 待办 chip：有待办才出现（替代被删除的底栏待办 tab）
  const n = pendingCount()
  const chip = $('#todo-chip')
  if (!chip) return
  if (n > 0) {
    chip.style.display = ''
    chip.innerHTML = ''
    chip.appendChild(icon('bolt', 13))
    chip.appendChild(el('span', null, S.todoMode ? '看全部' : '待办'))
    const nb = el('span', 'n', String(n))
    chip.appendChild(nb)
    chip.classList.toggle('act', S.todoMode)
  } else {
    chip.style.display = 'none'
    // 归零退出筛选时必须重渲染：否则列表停留在筛选后的 DOM，而唯一能解除筛选的 chip 已消失（死局）
    if (S.todoMode) { S.todoMode = false; renderList(); updateTabs() }
  }
}

/* ================= 数据加载 ================= */
/* 新版没有 workspace.list：从 session/list 的 cwd 归并出工作区分组 */
function deriveWorkspaces() {
  const map = new Map()
  for (const s of S.sessions.values()) {
    if (s.subagent || !s.cwd) continue
    if (!map.has(s.cwd)) map.set(s.cwd, [])
    map.get(s.cwd).push(s.id)
  }
  S.workspaces = [...map.entries()].map(([path, ids]) => {
    const parts = path.replace(/\/+$/, '').split('/').filter(Boolean)
    return { workspaceId: path, path, title: parts[parts.length - 1] || path, sessionIds: ids }
  })
}
/* 排队/插话消息的落地（宿主 0.2.x）：agent-loop 的 inbox 投影。
   next-turn＝排队等下一轮（操作单里可「立即插话」），next-step＝已插话、等当前步领取。
   早期宿主走的 control 流 queues baseline / queue 帧在新版已不再下发（旧帧解析仍保留在
   Mux.handlers.control 里兼容旧宿）——只认旧帧就会「发完排队消息在界面里凭空消失」。
   s.queue 统一成 [{ id, placement, message }]，id 即宿主 updateQueue 的 itemId。 */
function applyInboxQueue(s, inbox) {
  if (!inbox || typeof inbox !== 'object') return
  const items = []
  const take = (list, placement) => {
    if (!Array.isArray(list)) return
    for (const message of list) {
      if (!message || typeof message.id !== 'string' || !message.id) continue
      const kind = message.source && message.source.kind
      if (kind && kind !== 'user') continue   // 注入的上下文（如 tool 回填的图片）不是用户排队消息
      items.push({ id: message.id, placement, message })
    }
  }
  take(inbox['next-turn'], 'queued')
  take(inbox['next-step'], 'steering')
  s.queue = items
  if (S.current === s.id) renderQueueStrip(s)
}
function applyListValues(s, values) {
  if (!values || typeof values !== 'object') return
  if (typeof values.title === 'string' && values.title) {
    if (s._titleAt && Date.now() - s._titleAt < 5000 && values.title !== s.title) return   // 刚改过名：在途旧 title 一律忽略（真值已由改名 RPC 落地）
    const changed = s.title !== values.title
    s.title = values.title
    // 列表刷新拿到新标题时，若正开着该会话，同步顶栏（否则分叉后 loadBase 先到、投影去重，
    // header 会一直卡在 openSession 那一刻读到的"新会话"）
    if (changed && S.current === s.id) { const t = $('#chat-title'); if (t) t.textContent = chatTitleOf(s) }
    if (changed && S.current !== s.id) refreshFamilyBandForCurrent()
  }
  if (values.permissions && (typeof values.permissions.currentValue === 'string' || Array.isArray(values.permissions.options))) {
    s.permissions = { ...(s.permissions || {}), ...values.permissions }
    if (sheetSession === s.id) refreshSheetViews(s)
  }
  if ('goal' in values) {
    const prev = s.goal
    s.goal = values.goal || null   // null＝目标已清除
    if (S.current === s.id && JSON.stringify(prev) !== JSON.stringify(s.goal)) renderGoalBanner(s)
  }
  if (values.imageLimits) s.imageLimits = values.imageLimits
  if (values.modelSelection && values.modelSelection.next) s.modelSel = values.modelSelection.next
  if ('todos' in values) setTodos(s, values.todos)
  if ('inbox' in values) applyInboxQueue(s, values.inbox)
  if ('agentTeam' in values) applyTeam(s, values.agentTeam)
  if ('subagentCatalog' in values) applyCatalog(s, values.subagentCatalog)
  if ('subagent' in values) applyChildIdentity(s, values.subagent)
  applyStats(s, values)
}

/* ================= 任务清单（todos 投影 → 顶部悬置条） =================
   宿主 dsh-tool-todo 把 todo/write 的全量快照存成 todos 投影，并在 turn/start 时清空，
   所以「这一轮的步骤清单」直接读投影即可：不用自己合并增量，也不会被翻旧历史覆盖。
   显示位置只有一个：会话页导航栏下方的常驻条（对话时间线里不再插卡片）。 */
function setTodos(s, list) {
  const next = Array.isArray(list) && list.length ? list.map((t) => ({ content: String(t.content || ''), status: t.status })) : null
  const same = JSON.stringify(next) === JSON.stringify(s.todos)
  if (same) return
  s.todos = next
  s._todoCollapsed = false
  clearTimeout(s._todoTimer); s._todoTimer = null
  if (S.current === s.id) renderTaskBar(s)
  if (taskSheetSession === s.id) { if (next) renderTaskSheet(s); else closeTaskSheet() }
}
function todoStats(s) {
  const list = s.todos || []
  const done = list.filter((t) => t.status === 'completed').length
  const cur = list.find((t) => t.status === 'in_progress') || (done < list.length ? list[done] : null)
  return { list, total: list.length, done, cur, allDone: list.length > 0 && done === list.length }
}
function renderTaskBar(s) {
  const bar = $('#task-bar')
  if (!bar) return
  if (S.current !== s.id) return
  if (!s.todos || !s.todos.length) { bar.style.display = 'none'; bar.classList.remove('alldone', 'collapsed'); return }
  const { total, done, cur, allDone } = todoStats(s)
  bar.style.display = ''
  bar.classList.toggle('alldone', allDone)
  bar.classList.toggle('collapsed', !!s._todoCollapsed)
  const ic = $('#tb-ic')
  if (ic) {
    ic.textContent = ''
    if (allDone) ic.textContent = '✓'
    else ic.appendChild(icon('todo', 13))
  }
  const curEl = $('#tb-cur')
  if (curEl) curEl.textContent = allDone ? total + ' 项全部完成' : (cur ? cur.content : '')
  const cnt = $('#tb-cnt')
  if (cnt) cnt.textContent = allDone ? '✓' : done + '/' + total
  const fill = $('#tb-fill')
  if (fill) fill.style.width = Math.round(done / total * 100) + '%'
  // 全部完成 → 3 秒后自己收成一条细线（点条/点会话菜单仍可看全量）
  if (allDone && !s._todoCollapsed && !s._todoTimer) {
    s._todoTimer = setTimeout(() => {
      s._todoTimer = null
      if (S.current !== s.id) return
      const st = todoStats(s)
      if (!st.allDone) return
      s._todoCollapsed = true
      renderTaskBar(s)
    }, 3000)
  }
  if (!allDone && s._todoTimer) { clearTimeout(s._todoTimer); s._todoTimer = null }
}
/* ================= Agent 团队 / 子会话 UI =================
 * 会话内团队条 + 团队面板（只读任务板）+ 成员子会话谱系。
 * 不新增首页 Tab：团队是 Lead 会话的属性，入口跟着会话走。 */
let teamSheetRoot = null
let teamTaskFilter = 'all'
let kidsSheetSession = null

function chatTitleOf(s) {
  if (!s) return '新会话'
  if (s.subagent) {
    const root = teamRootOf(s)
    const team = root && teamOf(root)
    const m = team && team.members.find((x) => x.id === s.id)
    if (m) return m.name
    if (s.agentLabel) return s.agentLabel
  }
  return sessTitle(s)
}
function renderTeamBand(s) {
  const band = $('#team-band')
  if (!band) return
  const st = !s.subagent ? teamStats(s) : null
  if (!st || !hasTeamView(s)) { band.style.display = 'none'; return }
  const team = teamOf(s)
  band.style.display = ''
  band.textContent = ''
  const orbits = el('span', 'tb-orbits')
  orbits.setAttribute('aria-hidden', 'true')
  team.members.slice(0, 4).forEach((m, i) => orbits.appendChild(avNode(m.name, i === 0 ? 30 : 22, teamTone(i))))
  if (team.members.length > 4) orbits.appendChild(el('span', 'av-more', '+' + (team.members.length - 4)))
  const mid = el('span', 'tb-mid')
  const title = el('span', 'tb-title')
  title.appendChild(document.createTextNode('团队 '))
  title.appendChild(el('b', null, String(st.total)))
  mid.appendChild(title)
  mid.appendChild(el('span', 'tb-sub', st.running + ' 运行中 · ' + (st.active > 0 ? st.active + ' 任务进行中' : st.completed > 0 ? st.completed + ' 项任务完成' : st.tasks.length + ' 个任务')))
  const side = el('span', 'tb-side')
  side.appendChild(el('span', null, '查看'))
  side.appendChild(icon('chev', 14))
  band.append(orbits, mid, side)
  band.setAttribute('aria-label', '打开团队面板：' + st.total + ' 名成员，' + st.running + ' 运行中')
  band.onclick = () => { vibrate(8); openTeamSheet(s) }
}
/* ---- 相关会话谱系条：上级 / 同级 / 下级 ----
 * 子会话以前只在 ⋯ 菜单里给一个入口、或进子会话后在谱系条上开二级单。
 * 这里把整条直接家族（上级 + 同级 + 直接子会话）常驻在会话页顶部：
 * 每一格都带当前状态（运行中 / 待处理 / 只读 / 上级离线 / 空闲…），点按就地切换。
 * Agent 团队成员的入口由团队条承载；普通会话没有团队条时，团队成员也会出现在这里。
 * 仍保留谱系单（“全部”）给长名字、外部任务和更深层级。 */
let familyRenderedFor = null

function familyKidsOf(s) {
  const cat = Array.isArray(s.agentCatalog) ? s.agentCatalog.filter((e) => e && e.id) : []
  // 团队成员的完整谱系已经在团队条/团队面里；避免同一批成员在两条上各铺一遍。
  // 子会话本身即使有团队也放进谱系条——团队条只挂在 Lead 会话上。
  if (s.subagent || !hasTeamView(s)) return cat
  const teamIds = new Set(teamOf(s).members.map((m) => m.id))
  return cat.filter((e) => !teamIds.has(e.id))
}
function familyMemberOf(s) {
  if (!s) return null
  const root = teamRootOf(s)
  const team = root && teamOf(root)
  return (team && team.members.find((m) => m.id === s.id)) || null
}
/* 每一格只回答一个问题：现在能看什么、能不能继续。
 * 顺序即优先级：还没创建/创建失败 > 有审批/提问 > 正在跑 > 不可继续 > 空闲。 */
function familyStateOf(s) {
  if (!s) return { kind: 'unknown', label: '未加载' }
  const m = familyMemberOf(s)
  if (m && m.phase === 'provisioning') return { kind: 'prov', label: '启动中' }
  if (m && m.phase === 'failed') return { kind: 'fail', label: '失败' }
  if (hasPending(s)) return { kind: 'pend', label: '待处理' }
  if (s.running) return { kind: 'run', label: '运行中' }
  const mode = subagentModeOf(s)
  if (mode === 'one-shot') return { kind: 'ro', label: '只读' }
  if (mode === 'external') return { kind: 'ext', label: '外部' }
  if (mode === 'unknown') return { kind: 'warn', label: '未知' }
  if (mode === 'continuable') {
    const p = s.parentSessionId ? S.sessions.get(s.parentSessionId) : null
    if (p && p.agentAvailable === false) return { kind: 'warn', label: '上级离线' }
  }
  return { kind: 'idle', label: '空闲' }
}
/* 上级固定为独立的返回按钮；其余相关会话收进一个纵向面板。
 * 会话页只保留垂直滚动：这里不再做横向轨道；状态先用头像色点与汇总行表达，
 * 完整名字、模式和状态在「查看」打开的纵向列表里逐项切换。 */
function familyParentOf(s) {
  if (!s.subagent || !s.parentSessionId) return null
  return { kind: 'parent', session: S.sessions.get(s.parentSessionId) || null, parentId: s.parentSessionId }
}
function familyItemsOf(s) {
  const parent = familyParentOf(s)
  const parentId = parent && (parent.session ? parent.session.id : parent.parentId)
  const out = []
  const seen = new Set([s.id])
  // 父会话页：标题栏已经写着「我」，这里只放子会话；
  // 子会话页：当前会话也在头像堆里（薄荷色圈出「这里」），后面接同级与自己的下级。
  if (parent) out.push({ kind: 'current', session: s })
  if (parent) {
    if (parentId) seen.add(parentId)
    const cat = parent.session && Array.isArray(parent.session.agentCatalog) ? parent.session.agentCatalog : []
    for (const entry of cat) {
      if (!entry || !entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      out.push({ kind: 'sibling', session: S.sessions.get(entry.id) || null, entry, parentId })
    }
  }
  for (const entry of familyKidsOf(s)) {
    if (!entry || !entry.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    out.push({ kind: 'child', session: S.sessions.get(entry.id) || null, entry, parentId: s.id })
  }
  return out
}
/* 纵向面板的完整行：先上级、再当前、再同级与下级。
 * 这里用完整的 agentCatalog（不套 familyKidsOf 的团队去重）——列表就是「所有相关会话」，
 * 团队 Lead 的成员在这里也能被找到；顶部摘要条才避免和团队条重复。 */
function familyRowsOf(s) {
  const parent = familyParentOf(s)
  const rows = []
  const seen = new Set([s.id])
  if (parent) {
    rows.push(parent)
    if (parent.session) seen.add(parent.session.id)
  }
  rows.push({ kind: 'current', session: s })
  if (parent && parent.session && Array.isArray(parent.session.agentCatalog)) {
    for (const entry of parent.session.agentCatalog) {
      if (!entry || !entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      rows.push({ kind: 'sibling', session: S.sessions.get(entry.id) || null, entry, parentId: parent.parentId })
    }
  }
  if (Array.isArray(s.agentCatalog)) {
    for (const entry of s.agentCatalog) {
      if (!entry || !entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      rows.push({ kind: 'child', session: S.sessions.get(entry.id) || null, entry, parentId: s.id })
    }
  }
  return rows
}
const FAM_STATE_LABEL = { pend: '待处理', fail: '失败', prov: '启动中', run: '运行中', warn: '需上级', ro: '只读', ext: '外部', unknown: '未加载', idle: '空闲' }
function familySummary(items) {
  if (!items.length) return ''
  if (items.length === 1) {
    const ss = items[0].session
    return ss ? familyStateOf(ss).label : '未加载'
  }
  const counts = new Map()
  for (const it of items) {
    const kind = it.session ? familyStateOf(it.session).kind : 'unknown'
    counts.set(kind, (counts.get(kind) || 0) + 1)
  }
  if (counts.get('idle') === items.length) return '全部空闲'
  const parts = []
  for (const kind of ['pend', 'fail', 'prov', 'run', 'warn', 'ro', 'ext', 'unknown', 'idle']) {
    const n = counts.get(kind)
    if (n) parts.push(n + ' ' + FAM_STATE_LABEL[kind])
  }
  const shown = parts.slice(0, 3)
  const extra = parts.length - shown.length
  return shown.join(' · ') + (extra > 0 ? ' · +' + extra : '')
}
function familySig(parent, items) {
  const one = (it) => {
    const ss = it.session
    const id = (ss && ss.id) || (it.entry && it.entry.id) || ''
    const st = ss ? familyStateOf(ss) : { kind: 'unknown', label: '未加载' }
    const name = ss ? chatTitleOf(ss) : ((it.entry && it.entry.label) || '')
    return it.kind + '~' + id + '~' + name + '~' + st.kind + '~' + st.label
  }
  return (parent ? one(parent) : '') + '||' + items.map(one).join('|') + '||' + familySummary(items)
}
function familyAvatarNode(it, idx) {
  const ss = it.session
  const name = ss ? chatTitleOf(ss) : ((it.entry && it.entry.label) || (it.kind === 'parent' ? '上级会话' : '子会话'))
  const st = ss ? familyStateOf(ss) : { kind: 'unknown', label: '未加载' }
  const wrap = el('span', 'fam-avwrap' + (it.kind === 'current' ? ' current' : ''))
  wrap.appendChild(avNode(name, 30, it.kind === 'parent' ? 'l' : it.kind === 'current' ? 'r' : TEAM_TONES[1 + (idx % 3)]))
  const dot = el('span', 'fam-state fam-avdot ' + st.kind)
  dot.appendChild(el('i', 'fam-dot'))
  wrap.appendChild(dot)
  return wrap
}
function familyRenderParent(parent, slot) {
  if (!parent) {
    slot.style.display = 'none'
    slot.textContent = ''
    slot.onclick = null
    return
  }
  const p = parent.session
  const name = p && p.title ? chatTitleOf(p) : '上级会话'
  const st = p ? familyStateOf(p) : { kind: 'unknown', label: '未加载' }
  slot.style.display = ''
  slot.textContent = ''
  const av = el('span', 'fam-avwrap')
  av.appendChild(avNode(name, 26, 'l'))
  const rel = el('span', 'fam-rel up')
  rel.appendChild(icon('arrowUp', 8))
  av.appendChild(rel)
  const mid = el('span', 'fam-pmid')
  mid.appendChild(el('b', null, name))
  mid.appendChild(el('span', 'fam-sub', '上级 · ' + st.label))
  slot.append(av, mid)
  slot.setAttribute('aria-label', '打开上级会话：' + name + '，' + st.label)
  slot.onclick = () => {
    vibrate(8)
    if (parent.parentId && parent.parentId !== S.current) location.hash = '#/s/' + parent.parentId
  }
}
function renderFamilyBand(s) {
  const band = $('#fam-band')
  if (!band) return
  if (!s || S.current !== s.id) {
    band.style.display = 'none'
    familyRenderedFor = null
    return
  }
  const parent = familyParentOf(s)
  const items = familyItemsOf(s)
  // 没有上级、也没有子会话时不占一条高度
  if (!parent && !items.length) {
    band.style.display = 'none'
    s._famSig = ''
    familyRenderedFor = null
    return
  }
  const sig = familySig(parent, items)
  if (familyRenderedFor === s.id && s._famSig === sig) { band.style.display = ''; return }
  const parentSlot = $('#fam-parent')
  const main = $('#fam-main')
  if (!parentSlot || !main) return
  familyRenderParent(parent, parentSlot)
  main.textContent = ''
  const max = parent ? 3 : 4
  const orbits = el('span', 'fam-orbits')
  orbits.setAttribute('aria-hidden', 'true')
  items.slice(0, max).forEach((it, i) => orbits.appendChild(familyAvatarNode(it, i)))
  if (items.length > max) orbits.appendChild(el('span', 'av-more', '+' + (items.length - max)))
  main.appendChild(orbits)
  const summary = familySummary(items)
  if (!parent) {
    const mid = el('span', 'fam-mid')
    mid.appendChild(el('span', 'fam-title', '子会话 ' + items.length))
    if (summary) mid.appendChild(el('span', 'fam-sub', summary))
    main.appendChild(mid)
  }
  const side = el('span', 'fam-side')
  side.appendChild(el('span', null, '查看'))
  side.appendChild(icon('chev', 14))
  main.appendChild(side)
  main.setAttribute('aria-label', parent
    ? '查看相关会话：当前 ' + chatTitleOf(s) + (items.length > 1 ? '，另有 ' + (items.length - 1) + ' 个同级或下级' : '') + (summary ? '，' + summary : '')
    : '查看 ' + items.length + ' 个子会话' + (summary ? '：' + summary : ''))
  main.onclick = () => { vibrate(8); openKidsSheet(s) }
  band.style.display = ''
  familyRenderedFor = s.id
  s._famSig = sig
  // 冷启动深链进子会话时，父目录可能还没落地：补读一次父投影，同级随之出现
  if (s.subagent && s.parentSessionId) {
    const p = S.sessions.get(s.parentSessionId)
    if (p && !Array.isArray(p.agentCatalog) && !p._famCatalogTried) {
      p._famCatalogTried = true
      refreshSessionProjections(p)
    }
  }
}
/* 状态/标题/投影的实时更新最终都汇到这一条：当前会话的关系条与打开中的纵向列表一起刷新 */
function refreshFamilyBandForCurrent() {
  if (!S.current) return
  const cur = S.sessions.get(S.current)
  if (cur) renderFamilyBand(cur)
  if (kidsSheetSession) renderKidsSheet()
}
function renderReadonlyComposer(s) {
  const box = $('#ro-composer')
  if (!box) return
  const ro = subagentReadonly(s)
  if (ro && composerIsExpanded()) closeComposerExpand({ animate: false, focus: 'none' })
  const composer = document.querySelector('#view-chat .composer')
  box.style.display = ro ? '' : 'none'
  if (composer) composer.style.display = ro ? 'none' : ''
  box.classList.toggle('one-shot', !!ro && ro.mode === 'one-shot')
  box.textContent = ''
  if (!ro) return
  box.appendChild(el('b', null, ro.title))
  box.appendChild(el('span', null, ro.body))
  if (ro.parentId) {
    const btn = el('button', 'ro-open-parent', '打开上级会话')
    btn.type = 'button'
    btn.onclick = () => { if (S.current !== ro.parentId) { vibrate(8); location.hash = '#/s/' + ro.parentId } }
    box.appendChild(btn)
  }
}
function openTeamSheet(s) {
  const root = teamRootOf(s || (S.current ? sess(S.current) : null))
  if (!root) return
  if (!teamOf(root)) { toast('这个会话还没有团队', true); return }
  teamSheetRoot = root.id
  teamTaskFilter = 'all'
  renderTeamSheet()
  const tb = $('#team-body'); if (tb) tb.scrollTop = 0
  ovSet('team-ov', true)
  vibrate(8)
  refreshSessionProjections(root)
}
function closeTeamSheet() {
  teamSheetRoot = null
  ovSet('team-ov', false)
}
function memberStatusNode(root, m) {
  if (m.phase === 'provisioning') {
    const c = el('span', 'mini-chip warm')
    c.appendChild(el('span', 'spin-dot'))
    c.appendChild(el('span', null, '启动中'))
    return c
  }
  if (m.phase === 'failed') return el('span', 'mini-chip fail', '创建失败')
  if (teamMemberRunning(root, m)) {
    const b = el('span', 'badge running')
    b.appendChild(el('span', 'b-dot'))
    b.appendChild(el('span', null, '运行中'))
    return b
  }
  return el('span', 'badge done', '空闲')
}
function teamMemberSub(root, m) {
  const child = S.sessions.get(m.id)
  if (m.role === 'lead') return chatTitleOf(root)
  const label = (child && child.agentLabel) || (Array.isArray(root.agentCatalog) && (root.agentCatalog.find((x) => x.id === m.id) || {}).label)
  if (label) return label
  if (child && child.lastPreview) return previewText(child.lastPreview)
  if (m.phase === 'provisioning') return '正在创建成员会话'
  if (m.phase === 'failed') return m.error || '成员创建失败'
  return 'Teammate'
}
function teamMemberRow(root, m, idx) {
  const isLead = m.role === 'lead'
  const child = S.sessions.get(m.id)
  const blocked = m.phase === 'provisioning' || (m.phase === 'failed' && !child)
  const row = blocked ? el('div', 'member-row disabled') : el('button', 'member-row')
  if (!blocked) row.type = 'button'
  row.appendChild(avNode(m.name, 34, teamTone(idx)))
  const mid = el('span', 'mem-mid')
  const name = el('b')
  name.appendChild(document.createTextNode(m.name))
  name.appendChild(el('em', null, isLead ? 'Lead' : 'Teammate'))
  mid.appendChild(name)
  mid.appendChild(el('span', null, teamMemberSub(root, m)))
  row.appendChild(mid)
  const side = el('span', 'mem-side')
  if (isLead && S.current === root.id) side.appendChild(el('span', 'mini-chip', '当前会话'))
  else if (!isLead && S.current === m.id) side.appendChild(el('span', 'mini-chip', '这里'))
  else side.appendChild(memberStatusNode(root, m))
  if (!isLead && !blocked) side.appendChild(icon('chev', 14))
  row.appendChild(side)
  if (!blocked) {
    row.onclick = () => {
      vibrate(8)
      if (isLead) {
        closeTeamSheet()
        if (S.current !== root.id) location.hash = '#/s/' + root.id
        return
      }
      const mode = (child && subagentModeOf(child)) || (Array.isArray(root.agentCatalog) && (root.agentCatalog.find((x) => x.id === m.id) || {}).mode)
      openChildChat(m.id, root.id, mode, child && child.agentLabel)
    }
  }
  return row
}
function taskStatusNode(t) {
  const st = el('span', 'task-st')
  if (t.status === 'completed') {
    st.classList.add('done')
    st.appendChild(icon('check', 14))
  } else if (t.status === 'in_progress') {
    st.classList.add('run')
    st.appendChild(el('i'))
  } else if (t.ready) {
    st.classList.add('ready')
    st.appendChild(el('i'))
  } else {
    st.classList.add('blocked')
    st.appendChild(el('i'))
  }
  return st
}
function taskStateText(t) {
  if (t.status === 'completed') return { text: '完成', cls: 'ok' }
  if (t.status === 'in_progress') return { text: '进行中', cls: '' }
  return t.ready ? { text: '可领取', cls: 'muted' } : { text: '被阻塞', cls: 'muted' }
}
function teamTaskRow(t) {
  const row = el('div', 'task-row')
  row.dataset.status = t.status
  row.appendChild(taskStatusNode(t))
  const mid = el('span', 'task-mid')
  mid.appendChild(el('b', null, t.subject || t.id))
  const owner = t.ownerName || '未认领'
  const scope = Array.isArray(t.writeScopes) && t.writeScopes.length ? ' · ' + t.writeScopes[0] + (t.writeScopes.length > 1 ? ' +' + (t.writeScopes.length - 1) : '') : ''
  const meta = el('small')
  meta.appendChild(el('span', 'task-id', t.id))
  meta.appendChild(document.createTextNode(' · ' + owner + scope))
  mid.appendChild(meta)
  if (t.description) { const desc = el('div', 'task-desc'); desc.innerHTML = md(t.description); mid.appendChild(desc) }
  row.appendChild(mid)
  const s = taskStateText(t)
  row.appendChild(el('span', 'task-state' + (s.cls ? ' ' + s.cls : ''), s.text))
  if (t.description) {
    btnize(row, () => { row.classList.toggle('open'); row.setAttribute('aria-expanded', row.classList.contains('open') ? 'true' : 'false') })
    row.setAttribute('aria-expanded', 'false')
    row.setAttribute('aria-label', t.subject + '，点按' + (t.description ? '展开/收起任务描述' : '查看'))
  }
  return row
}
function renderTeamSheet() {
  const root = teamSheetRoot && S.sessions.get(teamSheetRoot)
  const body = $('#team-body')
  if (!body) return
  if (!root) return
  const team = teamOf(root)
  const st = teamStats(root)
  const keepScroll = body.scrollTop
  $('#team-title-count').textContent = st ? String(st.total) : ''
  $('#team-sheet-sub').textContent = chatTitleOf(root)
  body.textContent = ''
  if (!team || !st) {
    body.appendChild(el('div', 'kids-empty', '这个会话还没有团队。'))
    return
  }
  const teammates = team.members.filter((m) => m.role === 'teammate')
  // 关系图：Lead + 最多 3 名成员；更多成员在下方完整列表里
  if (teammates.length) {
    const map = el('div', 'roster-map')
    const lead = el('div', 'rm-lead')
    lead.appendChild(avNode('lead', 42, 'l'))
    const leadMid = el('div', 'rm-lead-mid')
    leadMid.appendChild(el('b', null, 'lead'))
    leadMid.appendChild(el('small', null, 'Lead · ' + (root.running ? '运行中' : '空闲')))
    lead.appendChild(leadMid)
    map.appendChild(lead)
    map.appendChild(el('div', 'rm-branch'))
    const grid = el('div', 'rm-members')
    const shown = teammates.slice(0, 3)
    shown.forEach((m, i) => {
      const cell = el('div', 'rm-m')
      cell.appendChild(avNode(m.name, 26, teamTone(i + 1)))
      cell.appendChild(el('span', null, m.name))
      const dot = el('i', 'st-dot ' + (m.phase === 'provisioning' ? 'prov' : m.phase === 'failed' ? 'fail' : teamMemberRunning(root, m) ? 'run' : 'idle'))
      cell.appendChild(dot)
      grid.appendChild(cell)
    })
    if (teammates.length > shown.length) {
      const more = el('div', 'rm-m rm-more')
      more.appendChild(el('span', 'av-more', '+' + (teammates.length - shown.length)))
      more.appendChild(el('span', null, '更多成员'))
      grid.appendChild(more)
    }
    map.appendChild(grid)
    body.appendChild(map)
  }
  // 成员
  const memberSec = el('div', 'team-sec', '成员')
  memberSec.appendChild(el('span', null, String(st.total)))
  body.appendChild(memberSec)
  body.appendChild(teamMemberRow(root, team.members[0], 0))
  teammates.forEach((m, i) => body.appendChild(teamMemberRow(root, m, i + 1)))
  // 任务板
  const sec = el('div', 'team-sec', '任务板')
  sec.appendChild(el('span', null, String(st.tasks.length)))
  body.appendChild(sec)
  const filters = el('div', 'task-filters')
  const filterDefs = [
    ['all', '全部', st.tasks.length],
    ['in_progress', '进行中', st.active],
    ['pending', '待领取', st.pending],
    ['completed', '完成', st.completed],
  ]
  for (const [key, label, count] of filterDefs) {
    const chip = el('button', 'chip' + (teamTaskFilter === key ? ' sel' : ''))
    chip.type = 'button'
    chip.appendChild(el('span', null, label + ' '))
    chip.appendChild(el('b', null, String(count)))
    chip.setAttribute('aria-pressed', teamTaskFilter === key ? 'true' : 'false')
    chip.onclick = () => { teamTaskFilter = key; renderTeamSheet() }
    filters.appendChild(chip)
  }
  body.appendChild(filters)
  const list = el('div', 'task-list')
  for (const t of st.tasks) {
    const row = teamTaskRow(t)
    if (teamTaskFilter !== 'all' && t.status !== teamTaskFilter) row.classList.add('filtered')
    list.appendChild(row)
  }
  if (!st.tasks.length) list.appendChild(el('div', 'kids-empty', st.running ? '任务板还是空的，等 Agent 建任务。' : '任务板是空的。'))
  body.appendChild(list)
  // 写入范围重叠只做提示，不阻止执行（与桌面同语义）
  const pairs = new Set()
  for (const t of st.tasks) for (const w of t.writeScopeWarnings || []) {
    const m = /overlap with (task-\d+)/.exec(String(w))
    if (m) pairs.add([t.id, m[1]].sort().join('|'))
  }
  if (pairs.size) {
    const warn = el('div', 'task-warning')
    warn.appendChild(el('span', null, '!'))
    const txt = el('div')
    const shown = [...pairs].slice(0, 3)
    for (const p of shown) {
      const [a, b] = p.split('|')
      txt.appendChild(el('div', null, a + ' 与 ' + b + ' 的写入范围重叠'))
    }
    if (pairs.size > shown.length) txt.appendChild(el('div', null, '还有 ' + (pairs.size - shown.length) + ' 组写入范围重叠'))
    txt.appendChild(el('div', 'tw-note', '只是提示，不会阻止执行。'))
    warn.appendChild(txt)
    body.appendChild(warn)
  }
  if (team.failure) {
    const warn = el('div', 'task-warning')
    warn.appendChild(el('span', null, '!'))
    warn.appendChild(el('div', null, '团队投影失败：' + team.failure))
    body.appendChild(warn)
  }
  body.appendChild(el('p', 'team-note', '任务由团队 Agent 创建和更新。手机端保持只读——状态流转用 compare-and-set，不适合做成触屏表单。'))
  body.scrollTop = keepScroll
}
function openKidsSheet(s) {
  if (!s) return
  kidsSheetSession = s.id
  renderKidsSheet()
  const kb = $('#kids-body'); if (kb) kb.scrollTop = 0
  ovSet('kids-ov', true)
  vibrate(8)
  // 相关会话列表要同时要父目录（同级）和当前会话的直接子目录；子会话自身没有可刷的投影
  const targets = [s]
  const p = familyParentOf(s)
  if (p && p.session) targets.push(p.session)
  for (const x of targets) if (x && !x.subagent) refreshSessionProjections(x)
}
function closeKidsSheet() {
  kidsSheetSession = null
  ovSet('kids-ov', false)
}
function familyRelationLabel(it) {
  if (it.kind === 'parent') return '上级'
  if (it.kind === 'sibling') return '同级'
  if (it.kind === 'child') return '下级'
  return '当前'
}
function familySheetRow(s, it, idx) {
  const ss = it.session
  const isCur = it.kind === 'current'
  const isParent = it.kind === 'parent'
  let name = ss ? chatTitleOf(ss) : ((it.entry && it.entry.label) || (isParent ? '上级会话' : '子会话'))
  if (isParent && (!ss || !ss.title || !String(ss.title).trim())) name = '上级会话'
  const st = ss ? familyStateOf(ss) : { kind: 'unknown', label: '未加载' }
  const mode = (ss && subagentModeOf(ss)) || (it.entry && it.entry.mode) || null
  const external = mode === 'external'
  const row = isCur || external ? el('div', 'kid-row' + (isCur ? ' current' : ' disabled')) : el('button', 'kid-row')
  if (!isCur && !external) row.type = 'button'
  if (isCur) { row.setAttribute('role', 'link'); row.setAttribute('aria-current', 'page') }
  if (external) { row.setAttribute('role', 'link'); row.setAttribute('aria-disabled', 'true') }
  row.setAttribute('aria-label', isCur ? '当前会话：' + name + '，' + st.label : external ? '外部任务：' + name + '，不能在手机端打开' : (isParent ? '打开上级会话：' : '打开相关会话：') + name + '，' + st.label)
  row.appendChild(avNode(name, 30, isParent ? 'l' : isCur ? 'r' : TEAM_TONES[1 + (idx % 3)]))
  const mid = el('span', 'kid-mid')
  mid.appendChild(el('b', null, name))
  const rel = familyRelationLabel(it)
  const modeLabel = mode ? subagentModeLabel(mode) : null
  mid.appendChild(el('small', null, rel + (modeLabel ? ' · ' + modeLabel : '') + (isCur ? ' · ' + st.label : '')))
  row.appendChild(mid)
  if (isCur) row.appendChild(el('span', 'mini-chip', '这里'))
  else {
    const chip = el('span', 'fam-state ' + st.kind)
    chip.appendChild(el('i', 'fam-dot'))
    chip.appendChild(el('span', null, st.label))
    row.appendChild(chip)
  }
  if (!isCur && !external) {
    row.onclick = () => {
      vibrate(8)
      if (isParent) {
        closeKidsSheet()
        if (it.parentId && it.parentId !== S.current) location.hash = '#/s/' + it.parentId
        return
      }
      openChildChat((ss && ss.id) || (it.entry && it.entry.id), it.parentId, mode, (it.entry && it.entry.label) || (ss && ss.agentLabel))
    }
  }
  return row
}
function renderKidsSheet() {
  const s = kidsSheetSession && S.sessions.get(kidsSheetSession)
  const body = $('#kids-body')
  if (!body || !s) return
  $('#kids-title').textContent = '相关会话'
  body.textContent = ''
  const tree = el('div', 'kids-tree')
  familyRowsOf(s).forEach((it, i) => tree.appendChild(familySheetRow(s, it, i)))
  body.appendChild(tree)
  body.appendChild(el('p', 'team-note', '子会话（sub-agent）是某个会话派生出的执行会话；Agent 团队则是 Lead + 队友共享任务板，两者不是一回事。这里按上级 / 同级 / 下级列出所有相关会话，点按切换；普通会话列表不铺开子会话，一次性子会话只能查看历史，不能继续输入。'))
}
function openChildChat(id, parentId, mode, label) {
  if (!id) return
  prepareChildSession(id, parentId, mode, label)
  closeKidsSheet()
  ovSet('team-ov', false)
  vibrate(8)
  if (S.current === id) return
  location.hash = '#/s/' + id
}
function goChatBack() {
  const s = S.current ? S.sessions.get(S.current) : null
  if (s && s.subagent && s.parentSessionId) location.hash = '#/s/' + s.parentSessionId
  else location.hash = '#/'
}
/* 任务清单底部抽屉 */
let taskSheetSession = null
function openTaskSheet(s) {
  if (!s || !s.todos || !s.todos.length) return
  taskSheetSession = s.id
  renderTaskSheet(s)
  ovSet('task-ov', true)
  vibrate(8)
}
function closeTaskSheet() {
  taskSheetSession = null
  ovSet('task-ov', false)
}
function renderTaskSheet(s) {
  const body = $('#task-body')
  if (!body) return
  const { list, total, done, allDone } = todoStats(s)
  const cnt = $('#task-count')
  if (cnt) cnt.textContent = allDone ? total + ' 项全部完成' : done + '/' + total
  // 进行中置顶，其余保持原顺序
  const order = list.map((t, i) => ({ t, i })).sort((a, b) => (a.t.status === 'in_progress' ? -1 : b.t.status === 'in_progress' ? 1 : a.i - b.i))
  body.textContent = ''
  for (const { t } of order) {
    const row = el('div', 'tk-row' + (t.status === 'in_progress' ? ' now' : t.status === 'completed' ? ' done' : ''))
    const ico = el('span', 'tk-ico')
    if (t.status === 'completed') ico.textContent = '✓'
    else if (t.status === 'in_progress') ico.appendChild(el('span', 'tk-pulse'))
    else ico.textContent = '○'
    row.appendChild(ico)
    row.appendChild(el('span', 'tk-txt', t.content))
    if (t.status === 'in_progress') row.appendChild(el('span', 'tk-tag', '进行中'))
    else if (t.status === 'completed') row.appendChild(el('span', 'tk-tag ok', '完成'))
    body.appendChild(row)
  }
}
/* 统计投影落地（上下文压力/构成/累计/运行统计），变更时刷新压力条 */
function applyStats(s, values) {
  let changed = false
  if (values.contextPressure && typeof values.contextPressure.contextWindow === 'number') { s.ctxPressure = values.contextPressure; changed = true }
  if (values.contextBreakdown && typeof values.contextBreakdown.messageTokens === 'number') { s.ctxBreakdown = values.contextBreakdown; changed = true }
  if (values.tokenUsage && typeof values.tokenUsage.outputTokens === 'number') { s.tokenUsage = values.tokenUsage; changed = true }
  if (values.sessionStats && typeof values.sessionStats.turns === 'number') { s.sessionStats = values.sessionStats; changed = true }
  if (Array.isArray(values.turnOutline)) {
    s.turnOutline = values.turnOutline   // 轮起点兜底要用（本轮起始 seq）；列表预览也用它
    noteOutlinePreview(s)
  }
  if (changed && S.current === s.id) {
    updateCtxBar(s)
    if (sheetSession === s.id) renderSheetSoon(s)
  }
}
/* ---- 列表新鲜度：预览脏标记（发过问题还没被回答文本覆盖）与未读（看过到哪） ----
 * 预览滞后根因：lastPreview 只在 foldEvent 里更新，而后台完成的会话不进 follow 流——
 * 列表上就一直停在你提问的文本，直到点进去折叠历史才换。 */
function prevDirtyGet() { try { return new Set(JSON.parse(localStorage.getItem('dshm-prev-dirty') || '[]')) } catch (e) { return new Set() } }
function prevDirtyMark(sid) { const st = prevDirtyGet(); if (st.has(sid)) return; st.add(sid); try { localStorage.setItem('dshm-prev-dirty', JSON.stringify([...st].slice(-60))) } catch (e) {} }
function prevDirtyClear(sid) { const st = prevDirtyGet(); if (!st.has(sid)) return; st.delete(sid); try { localStorage.setItem('dshm-prev-dirty', JSON.stringify([...st])) } catch (e) {} }
function seenGet() { try { return JSON.parse(localStorage.getItem('dshm-seen') || '{}') } catch (e) { return {} } }
function seenMark(sid, seq) { if (!sid || !seq) return; const m = seenGet(); if (m[sid] >= seq) return; m[sid] = seq; try { localStorage.setItem('dshm-seen', JSON.stringify(m)) } catch (e) {} }
/* 一次性迁移（v1.9.9）：未读标记上线时所有历史会话都被当成未读——首启把现有全部标为已读，
   之后新完成的才是未读。用独立标志保证只跑一次。 */
function seenBootstrap() {
  try { if (localStorage.getItem('dshm-seen-boot')) return } catch (e) { return }
  const m = seenGet()
  for (const s of S.sessions.values()) if (!s.subagent && s.asOfSeq) m[s.id] = s.asOfSeq
  try { localStorage.setItem('dshm-seen', JSON.stringify(m)); localStorage.setItem('dshm-seen-boot', '1') } catch (e) {}
}
function isUnread(s) { const m = seenGet(); return !s.running && s.id !== S.current && (s.asOfSeq || 0) > (m[s.id] || 0) }
function markSeenNow(s) {   // 以「当前已知最大 seq」记已读（打开/离开会话时用）
  if (!s || !s.id) return
  let mx = s.asOfSeq || 0
  for (const it of s.items || []) if (it.seq > mx) mx = it.seq
  seenMark(s.id, mx)
}
/* 补拉尾部：取最后一条有字的助手消息当列表预览 */
async function refreshPreview(s, asOf) {
  if (s._tailFetching) return
  s._tailFetching = true
  try {
    if (!asOf) {
      // status 事件不带 seq：先取一次最新 asOf（page 的 throughSeq 是必填，缺了会被网关拒）
      const list = await rpc('session/list', { _request: { limit: 40 } })
      const it = (list.items || []).find((x) => x.sessionId === s.id)
      asOf = (it && it.projections && it.projections.asOfSeq) || 0
      if (asOf) { s.asOfSeq = asOf; renderListSoon() }   // 未读判断依赖 asOfSeq，顺带刷新
    }
    if (!asOf) { s._tailFetching = false; return }
    const pg = await rpc('session/page', { request: { address: { kind: 'session', sessionId: s.id }, throughSeq: asOf, maxMessages: 16 } })
    const recs = (pg.records || []).map((r) => r.event || r).filter(Boolean)
    for (let i = recs.length - 1; i >= 0; i--) {
      const e = recs[i]
      if (e.type !== 'assistant/message') continue
      const text = ((e.data && (e.data.message ? e.data.message.content : e.data.content)) || []).filter((b) => b.type === 'text').map((b) => b.text || '').join('').trim()
      if (text) {
        if (S.current !== s.id) { s.lastPreview = text.slice(0, 80); s.livePreview = ''; renderListSoon() }
        prevDirtyClear(s.id)
        break
      }
    }
  } catch (e) { /* 下次轮询再试 */ }
  s._tailFetching = false
}
/* 运行中卡片的第二块：按本轮 turn 在尾部事件里找最新一条有字的 assistant/message，
   找不到就是「正在思考」；列表页可见时持续批量拉。
   宿主只在「用户发言」时发 api-session/activity，Agent 执行中的 assistant/工具事件
   不走这条通知——只靠活动事件的话，首页卡片会在整轮里停在旧文字/思考态。因此首屏和
   活动事件之后自己按 ~3s 轮询，长工具调用、等审批期间首页也能一直看到最新进展。 */
const RUNNING_PREVIEW_POLL_MS = 3000
let runningPreviewTimer = null
let runningPreviewBusy = false
function supportsRunningPreview() {
  if (S.current) return false
  if (document.visibilityState === 'hidden') return false
  const view = $('#view-list')
  return !!view && view.classList.contains('active')
}
function scheduleRunningPreviews(delay) {
  if (runningPreviewTimer) return
  if (!supportsRunningPreview()) return
  if (S.connState !== 'online') return   // 断线时由 loadBase 的 15s 恢复循环兜底，别用 3s 轮询打满
  runningPreviewTimer = setTimeout(async () => {
    runningPreviewTimer = null
    const running = await refreshRunningPreviews()
    // 还有跑着的会话就续下一拍；-1 表示上一拍还在路上，同样续拍（timer 本身去重）。
    if (running !== 0 && S.connState === 'online' && supportsRunningPreview()) scheduleRunningPreviews(RUNNING_PREVIEW_POLL_MS)
  }, delay || 2500)
}
/* 返回仍在运行的列表会话数（0＝没有/已离线；-1＝这一拍被在途请求让路）。
   调用方据此决定是否续轮询。 */
async function refreshRunningPreviews() {
  if (!supportsRunningPreview()) return 0
  if (S.connState !== 'online') return 0
  if (runningPreviewBusy) return -1
  runningPreviewBusy = true
  let running = 0
  try {
    const list = await rpc('session/list', { _request: { limit: 40 } })
    const jobs = []
    for (const item of list.items || []) {
      if (!item.running || item.origin === 'subagent') continue
      running++
      if (S.current === item.sessionId) continue
      const s = S.sessions.get(item.sessionId)
      if (!s) continue
      // 列表投影是 turn/prompt 的最新来源：先对齐，再按本轮取尾部文字
      applyListValues(s, item.projections && item.projections.values)
      const asOf = (item.projections && item.projections.asOfSeq) || 0
      if (!asOf || s.turn == null || !s.turnOpen) continue
      if (s._liveAsOf === asOf) continue
      jobs.push(fetchLivePreview(s, asOf))
    }
    if (jobs.length) await Promise.allSettled(jobs)
  } catch (e) { return -1 }   // 瞬时失败：下一拍再试；不把「还在跑」误判成结束
  finally { runningPreviewBusy = false }
  return running
}
async function fetchLivePreview(s, asOf) {
  if (!s || s._liveFetching || !asOf || !s.turnOpen) return
  if (s._liveAsOf === asOf) return
  if (!supportsRunningPreview()) return
  s._liveFetching = true
  try {
    const pg = await rpc('session/page', { request: { address: { kind: 'session', sessionId: s.id }, throughSeq: asOf, maxMessages: 32 } })
    const recs = (pg.records || []).map((r) => r.event || r).filter(Boolean)
    let text = ''
    for (let i = recs.length - 1; i >= 0; i--) {
      const e = recs[i]
      if (e.type !== 'assistant/message') continue
      const turn = e.data && e.data.turn
      if (s.turn != null && turn != null && turn !== s.turn) continue
      const raw = textOf((e.data && (e.data.message ? e.data.message.content : e.data.content)) || [])
      if (raw.trim()) { text = previewText(raw); break }
    }
    if (S.current === s.id || !s.running) return
    // 用户正按住卡片预览 / 开着卡片 ⋯ 菜单 / 内联改名：别在交互层下面重建列表。
    // 先不落 _liveAsOf，下一拍轮询会再取一次，等交互结束再更新卡片。
    if (Peek.active || cardMenuState.sid || inlineRename) return
    const changed = s.livePreview !== text
    s.livePreview = text
    s._liveAsOf = asOf
    if (changed) renderListSoon()   // 轮询每 3s 一次，文字没变就别重绘列表
  } catch (e) { /* 下一拍再试 */ }
  finally { s._liveFetching = false }   // 上面的交互守卫会提前 return，别把 in-flight 标记留在 true
}
const LIST_PAGE_SIZE = 50
const LIST_TIMEOUT_MS = 90000
const LIST_CACHE_KEY = 'dshm-list-cache-v1'
function readListCache() {
  try {
    const raw = localStorage.getItem(LIST_CACHE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    return v && Array.isArray(v.items) && v.items.length ? v : null
  } catch (e) { return null }
}
function saveListCache(items, nextCursor) {
  try { localStorage.setItem(LIST_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), items, nextCursor: nextCursor || null })) } catch (e) {}
}
function applyListItems(items, withPreviews) {
  for (const item of items || []) {
    const s = sess(item.sessionId)
    s.subagent = item.origin === 'subagent'
    if (item.parentSessionId) s.parentSessionId = item.parentSessionId  // 子代理 follow 需要父地址
    const wasRunning = s.running
    s.updatedAt = item.updatedAt || 0
    s.asOfSeq = (item.projections && item.projections.asOfSeq) || 0
    s.running = !!item.running
    s.blank = !!item.blank
    s.cwd = item.cwd || ''
    s.agentPreset = item.agentPreset || null
    s.agentAvailable = !!item.agentAvailable
    // 子会话也吃投影：标题/运行状态给团队 member 行用，subagent 投影给模式兜底；
    // 只是永远不进主列表（renderList 过滤 s.subagent）。
    applyListValues(s, item.projections && item.projections.values)
    if (s.subagent) continue
    if (!withPreviews) continue
    // 后台跑完了 / 上一条还是提问文本：补拉尾部把预览换成回答（会话正开着的不用，fold 会实时换）
    if (S.current !== item.sessionId && !s.running && s.asOfSeq > 0 && (wasRunning || prevDirtyGet().has(item.sessionId))) refreshPreview(s, s.asOfSeq)
    // 运行中：首屏先取一次本轮助手文字；之后由持续轮询/活动事件刷新
    if (S.current !== item.sessionId && s.running && s.asOfSeq > 0 && s.turn != null && s.turnOpen) fetchLivePreview(s, s.asOfSeq)
  }
  linkChildModes()
}
async function loadBase() {
  const cached = readListCache()
  if (cached) {
    applyListItems(cached.items, false)
    S.listCursor = cached.nextCursor || null
    S.listLoaded = true
    renderList()
  }
  try {
    // 手机只需要最近一页：完整列表在弱网下容易触发超时，先取第一页再按需加载更早。
    const list = await rpc('session/list', { _request: { limit: LIST_PAGE_SIZE } }, undefined, LIST_TIMEOUT_MS)
    applyListItems(list.items, true)
    S.listCursor = list.nextCursor || null
    // workspace/follow 已提供权威分组（含真实标题/顺序/归档）；仅在还没有时退回 cwd 推导
    if (!S.workspaces.length) deriveWorkspaces()
    seenBootstrap()   // 列表首次落地后：现有会话一次性全部记为已读（此后新完成的才标未读）
    S.listLoaded = true
    saveListCache(list.items, S.listCursor)
    setConn('online', 'list_ok')
    renderList()
    scheduleRunningPreviews(900)
    // 冷启动直接开子会话/团队会话/有子会话的父会话时，父目录与成员名可能比会话本身晚落地：
    // 补刷一次标题/谱系，让相关会话条的状态和名字跟上最新 list
    const cur = S.current && S.sessions.get(S.current)
    if (cur && (cur.subagent || hasTeamView(cur) || (Array.isArray(cur.agentCatalog) && cur.agentCatalog.length))) {
      const t = $('#chat-title'); if (t && S.current === cur.id) t.textContent = chatTitleOf(cur)
      refreshChatChrome(cur)
    }
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 160)
    if (cached) {
      const wsOpen = !!(S.es && S.es.mux && S.es.mux.readyState === 1)
      setConn(wsOpen ? 'online' : 'offline', wsOpen ? 'list_cached' : 'list_error', { msg })
      if (!wsOpen) toast('连接失败：' + msg, true)
    } else {
      setConn('offline', 'list_error', { msg })
      toast('连接失败：' + msg, true)
    }
  }
}
async function loadMoreSessions() {
  if (!S.listCursor || S.listLoadingMore) return
  S.listLoadingMore = true
  renderList()
  try {
    const list = await rpc('session/list', { _request: { limit: LIST_PAGE_SIZE, cursor: S.listCursor } }, undefined, LIST_TIMEOUT_MS)
    applyListItems(list.items, false)
    S.listCursor = list.nextCursor || null
    S.listLoaded = true
    renderList()
  } catch (e) {
    toast('加载更多失败：' + ((e && e.message) || e), true)
  } finally {
    S.listLoadingMore = false
    renderList()
  }
}
function appendLoadMore(wrap) {
  if (!S.listCursor) return
  const b = el('button', 'load-more', S.listLoadingMore ? '加载中…' : '加载更早的会话')
  b.type = 'button'
  b.style.cssText = 'display:block;margin:22px auto 30px;padding:10px 18px;border-radius:10px;border:1px solid rgba(128,128,128,.35);background:transparent;color:inherit;font-size:13px'
  b.onclick = () => loadMoreSessions()
  wrap.appendChild(b)
}
/* 历史加载：打开（或重开）follow 流，等首帧 snapshot 折叠完成 */
/* 打开子会话时补一次最新 list：parent 的 agentAvailable 可能是打开 parent 之前的旧快照，
 * 旧快照会把「上级其实还在线」误判成只读。只更新 availability，不重排列表。 */
async function refreshParentAvailability(s) {
  if (!s || !s.subagent || !s.parentSessionId) return
  try {
    const list = await rpc('session/list', { _request: { limit: LIST_PAGE_SIZE } })
    for (const item of list.items || []) {
      const x = S.sessions.get(item.sessionId)
      if (x) x.agentAvailable = !!item.agentAvailable
    }
  } catch (e) { /* 拿不到就沿用现有快照，不挡打开 */ }
}
async function loadHistory(s) {
  // 子代理会话且父地址/模式未知：先刷一次列表（父目录里带 mode），否则 follow 必报 agent-busy / mode mismatch
  if (s.subagent && (!s.parentSessionId || !s.subagentMode)) await loadBase().catch(() => {})
  if (s.subagent && !s.subagentMode && s.parentSessionId) {
    // 缓存投影里的父目录可能没带 subagentCatalog：点对点读一次父会话投影，别把 one-shot 误当 continuable
    const p = S.sessions.get(s.parentSessionId)
    if (p && !p.agentCatalog) await refreshSessionProjections(p).catch(() => {})
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { s._resolveLoad = null; s._rejectLoad = null; reject(new Error('加载超时')) }, 12000)
    s._resolveLoad = () => { clearTimeout(timer); seenMark(s.id, Math.max(s.asOfSeq || 0, ...(s.items || []).map((x) => x.seq || 0))); resolve() }   // 折叠完成＝这之前的都看过了
    s._rejectLoad = (err) => { clearTimeout(timer); s._resolveLoad = null; reject(err) }
    if (!Mux.setFollow(s.id, true)) {
      clearTimeout(timer); s._resolveLoad = null; s._rejectLoad = null
      reject(new Error('连接不可用，请稍后重试'))
    }
  })
}
/* 视口锚点：记住「当前视野里最上面那条内容」+ 它距视口顶的距离。
   翻页后把它对回原位——比记 scrollHeight 差值稳：① 用户可能在等页面的这几百毫秒里还在滑，
   锚点必须量在「改 DOM 的前一刻」；② 新页里的图片/代码块高度之后还会变，按元素对位不会漂。 */
function captureAnchor(sc) {
  if (!sc) return null
  for (const n of sc.querySelectorAll('[data-k]')) {
    const r = n.getBoundingClientRect()
    if (r.bottom > 0) return { key: n.dataset.k, top: r.top, gap: sc.scrollHeight - sc.scrollTop }
  }
  return null
}
function restoreAnchor(sc, a) {
  if (!sc || !a) return
  a.at = Date.now()
  sc._anchor = a
  const node = a.key ? sc.querySelector('[data-k="' + a.key + '"]') : null
  sc._selfScrollAt = Date.now()   // 这是重建后的对位，不算用户在滑
  if (node) { sc.scrollTop += node.getBoundingClientRect().top - a.top; settleAnchor(sc); return }   // 同步对位（同一帧内完成，用户看不到中间态）
  if (a.gap != null) { sc.scrollTop = sc.scrollHeight - a.gap; settleAnchor(sc) }                    // 兜底：锚点条目已被换掉
}
/* 还原后再校一次：个别时序下（流式内容增长期间）还原落位后布局还会再变，出现几十~百来像素的漂移。
   短窗内按锚点静默补回；用户一旦滚动，锚点期望值已被滚动监听刷新，天然不会跟用户抢。 */
function settleAnchor(sc) {
  if (!sc || !sc._anchor || !sc._anchor.key) return
  // 自己留一份期望：sc._anchor 会被后续渲染重新捕获（渲染锚定在漂移后的位置，期望值就被「洗白」了）
  const own = { key: sc._anchor.key, top: sc._anchor.top, at: sc._anchor.at }
  let userMoved = false
  let lastFix = 0
  const born = Date.now()
  // 真用户一定会触摸：touch 一来立刻让位；滚动事件兜底（桌面滚轮/别的程序化滚动），但豁免自己出生时的还原与自己的修正
  const onTouch = () => { userMoved = true }
  const onScroll = () => { if (Date.now() - lastFix > 80 && Date.now() - born > 80) userMoved = true }   // 只豁免还原/修正自身的事件（一两帧内），别的滚动一律让位
  sc.addEventListener('touchstart', onTouch, { passive: true, once: true })
  sc.addEventListener('scroll', onScroll, { passive: true })
  const stop = () => { sc.removeEventListener('scroll', onScroll); sc.removeEventListener('touchstart', onTouch) }
  const check = () => {
    if (userMoved || Date.now() - own.at > 1600) { stop(); return }
    const n = sc.querySelector('[data-k="' + own.key + '"]')
    if (!n) { stop(); return }
    const d = n.getBoundingClientRect().top - own.top
    if (Math.abs(d) > 1 && Math.abs(d) < 240) { lastFix = Date.now(); sc._selfScrollAt = lastFix; sc.scrollTop += d }
  }
  // 逐帧校验 1.5s：实测漂移会落在还原后几百毫秒（流式期间布局晚变），定时点会错过；
  // 逐帧则无论何时漂都在一帧内补回。每帧就一次 querySelector + 一次 rect，开销可忽略
  const loop = () => { check(); if (!userMoved && Date.now() - own.at < 1600) requestAnimationFrame(loop); else stop() }
  requestAnimationFrame(loop)
}
/* 翻页后新内容里的图片解码撑高会把正在读的位置顶走（不认识宽高的图先按占位高度排版）。
   2.5s 内按锚点把位移吃掉；用户自己滚动时会刷新锚点期望值，所以不会跟用户抢滚动。 */
function reanchorAfterLoad(sc) {
  const a = sc && sc._anchor
  if (!a || !a.key || Date.now() - (a.at || 0) > 2500) return
  const n = sc.querySelector('[data-k="' + a.key + '"]')
  if (!n) return
  const d = n.getBoundingClientRect().top - a.top
  // 上限 400：图片解码撑高一般 ≤ 一张图；几百像素的巨额偏差多半是锚点期望值过期（滚动事件还没刷新到），
  // 无上限照补会拿旧期望把视图拽回去（实测出现过 +529 的拽动）
  if (Math.abs(d) > 1 && Math.abs(d) <= 400) { sc._selfScrollAt = Date.now(); sc.scrollTop += d }
}
/* 增量前插：翻页只把新条目的节点插到顶上，不重建整条时间线。
   窗口大了（几千条）整体重建要几十上百毫秒，上滑时正好被看到——那才是「卡顿」的来源。 */
function recs0Fallback(v) { const r = (v.records || [])[0]; return r ? (r.event || r) : null }
function prependItems(s, older, oldFirst) {
  const sc = chatScrollEl()
  if (!sc || !older.length) return
  const frag = document.createDocumentFragment()
  let lastDay = ''
  let lastTime = 0
  for (const item of older) {
    if (item.time) {
      const day = new Date(item.time).toDateString()
      if (day !== lastDay) { lastDay = day; frag.appendChild(el('div', 'day-sep', dayLabel(item.time))) }
      lastTime = item.time
    }
    frag.appendChild(itemNode(s, item))
  }
  const hint = sc.querySelector('.auto-load-hint')
  const at = hint ? hint.nextSibling : sc.firstChild
  sc.insertBefore(frag, at)
  // 边界日期分隔：旧内容开头那条分隔若与刚插入的最后一天是同一天，就去掉（否则重复一条）
  if (at && at.classList && at.classList.contains('day-sep') && oldFirst && oldFirst.time && lastTime &&
      new Date(oldFirst.time).toDateString() === new Date(lastTime).toDateString()) at.remove()
  if (!s.hasMore) { const h = sc.querySelector('.auto-load-hint'); if (h) h.remove() }
}
/* 上滑预取：始终保持视野上方有 ~2 屏内容（你在第一屏时就备好到第三屏、第二屏时到第四屏…），
   别等贴到顶才开始拉。进预取带就连补，补到缓冲够为止（单次连补 ≤12 页防病态循环）。 */
let prefetchChain = 0
function maybeLoadEarlier(s) {
  const sc = chatScrollEl()
  if (!sc || !s || S.current !== s.id) return
  if (!s.hasMore || s._loadingEarlier) return
  if (sc.scrollTop > sc.clientHeight * 2) { prefetchChain = 0; return }   // 缓冲够了（上方还有 ≥2 屏）
  if (prefetchChain >= 12) return
  prefetchChain++
  loadEarlier(s).then(() => {
    if (!s.hasMore) { prefetchChain = 0; return }
    maybeLoadEarlier(s)   // 缓冲还没够就继续补（连补不占用新手势名额）
  }).catch(() => { prefetchChain = 0 })
}
async function loadEarlier(s, opts) {
  if (s._loadingEarlier) return
  if (s.oldestSeq === null || s.oldestSeq <= 0) return
  const maxMessages = (opts && opts.maxMessages) || 40
  const render = !(opts && opts.render === false)
  s._loadingEarlier = true
  try {
    const v = await rpc('session/page', { request: { address: followAddress(s.id), throughSeq: s.oldestSeq - 1, maxMessages } })
    const older = []
    const tmp = { items: older, callArgs: s.callArgs, live: null, _todoCalls: new Set(), _pendingCalls: [], _thinkBuf: '' }
    for (const rec of v.records || []) foldEvent(tmp, rec.event || rec, undefined, { historical: true })
    // 这一页末尾若停在「只有思考没有正文」的消息上，它属于下一页的第一条内容，补给那个条目
    const dangling = tmp._thinkBuf || ''
    let patchedHead = null
    if (dangling.trim()) {
      const head = s.items[0]
      if (head && (head.kind === 'tool' || head.kind === 'assistant')) { head.reasoning = dangling + (head.reasoning || ''); patchedHead = head }
      else older.push({ kind: 'think', reasoning: dangling })
    }
    // 量锚点必须在「即将改 DOM」的这一刻（拉页面期间用户可能还在滑）
    const sc = render ? chatScrollEl() : null
    const anchor = render ? captureAnchor(sc) : null
    const oldFirst = s.items[0] || null
    s.items = older.concat(s.items)
    s.hasMore = !!v.hasMore
    if (v.records && v.records.length) {
      const first = v.records[0].event || recs0Fallback(v)
      const seq = first && typeof first.seq === 'number' ? first.seq : null
      if (seq != null && seq < s.oldestSeq) s.oldestSeq = seq
      else s.hasMore = false   // 页码没前进就别再循环拉同一页
    } else s.hasMore = false
    if (render) {
      if (older.length) prependItems(s, older, oldFirst)
      // 被补了思考的那一条要就地换掉（增量前插不会重建它）
      if (patchedHead) {
        const k = itemKey(patchedHead)
        const stale = k ? sc.querySelector('[data-k="' + k + '"]') : null
        if (stale) stale.replaceWith(itemNode(s, patchedHead))
      }
      restoreAnchor(sc, anchor)
    }
    s._loadedAt = Date.now()
  } finally {
    s._loadingEarlier = false
  }
}

/* ================= 实时流（WebSocket 下行） ================= */
/* 登录过期（401）：独立 PWA 的 cookie 与 Safari 可能不共享/已过期，
   表现成"界面看着活着（WS 是旧连接）但发消息永远发不出去"。给出明确出路而不是让它看起来像网络问题。
   iOS 主屏 App 与 Safari 的 cookie 罐相互隔离（加图标时复制一次，之后互不相通），
   「去 Safari 打开链接再回来刷新」走不通；出路是在本应用内用启动 token 换一枚新 cookie。 */
function markAuthExpired() {
  if (S.authExpired) return
  S.authExpired = true
  renderAuthBanner()
}
/* 401 复核：服务端在 connection 热重载的瞬间会对所有 API 一律回 401（dsh-client-connection 在
   disposed 期间就是这么设计的，与"没登录"同一个状态码），而浏览器里的 cookie 其实还有效。
   直接锁存会把一次几秒的抖动变成永久的「登录已过期」。这里隔 1.5s 用 GET / 复核一次：它走的是
   同一套 cookie 校验，但不受重载窗口影响——cookie 真没了才会再 401。并发命中共用一次复核；
   网络错误不锁存（那是断线，交给常规重连）。 */
let authProbe = null
async function confirmAuthExpired() {
  if (S.authExpired) return
  if (!authProbe) {
    authProbe = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      try {
        const r = await fetch('/', { credentials: 'same-origin', cache: 'no-store' })
        if (r.status === 401) markAuthExpired()
      } catch (e) { /* 网络错误≠登录失效 */ }
    })().finally(() => { authProbe = null })
  }
  await authProbe
}
/* 任何一次鉴权成功的信号（RPC 2xx、WS 就绪）都说明 cookie 还活着：清掉横幅，让它能自愈。 */
function clearAuthExpired() {
  if (!S.authExpired) return
  S.authExpired = false
  renderAuthBanner()
}
function renderAuthBanner() {
  let el2 = document.getElementById('auth-banner')
  if (!S.authExpired) { if (el2) el2.remove(); return }
  if (!el2) {
    el2 = document.createElement('div')
    el2.id = 'auth-banner'
    el2.setAttribute('role', 'alert')
    document.body.appendChild(el2)
  }
  el2.textContent = ''
  el2.appendChild(document.createTextNode('登录已过期：点「重新登录」，粘贴 Mac 上 dsh web 启动打印的访问链接即可在本机恢复，无需重装本应用。'))
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = '重新登录'
  btn.onclick = openReloginDialog
  el2.appendChild(btn)
}
/* 应用内续登：粘贴带 ?token= 的启动链接（或裸 token），fetch 本 origin 的 /?token=…
   换取新 Set-Cookie（同源请求浏览器照常收下，绕开 iOS 主屏 App 与 Safari 的 cookie 罐隔离），
   成功后整页刷新回到登录态。对话框放屏幕上部：iOS 键盘从底部弹出也不遮挡。 */
function openReloginDialog() {
  const stale = document.getElementById('relogin-overlay')
  if (stale) stale.remove()
  const ov = el('div', 'relogin-overlay')
  ov.id = 'relogin-overlay'
  const card = el('div', 'relogin-card')
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-label', '重新登录')
  card.appendChild(el('div', 'rl-title', '重新登录'))
  card.appendChild(el('div', 'rl-note', '在 Mac 上复制 dsh web 启动时打印的访问链接（形如 http://127.0.0.1:3080/?token=…），粘贴到下面。链接只用于在本设备换取登录，不会发往别处。'))
  const input = el('input', 'rl-input')
  input.type = 'text'
  input.placeholder = '粘贴访问链接或 token'
  input.setAttribute('autocapitalize', 'off')
  input.setAttribute('autocomplete', 'off')
  input.setAttribute('autocorrect', 'off')
  input.spellcheck = false
  card.appendChild(input)
  const status = el('div', 'rl-status')
  status.setAttribute('role', 'status')
  card.appendChild(status)
  const row = el('div', 'rl-row')
  const cancel = el('button', 'rl-cancel', '取消')
  cancel.type = 'button'
  cancel.onclick = () => ov.remove()
  const ok = el('button', 'rl-ok', '登录')
  ok.type = 'button'
  const submit = async () => {
    const raw = (input.value || '').trim()
    const m = raw.match(/token=([A-Za-z0-9_-]{16,})/)
    const tok = m ? m[1] : (/^[A-Za-z0-9_-]{24,}$/.test(raw) ? raw : null)
    if (!tok) {
      status.textContent = '没认出 token：请粘贴完整链接（含 ?token=… 部分），或只粘贴 token 本身。'
      input.focus()
      return
    }
    ok.disabled = true
    cancel.disabled = true
    status.textContent = '正在登录…'
    try {
      const r = await fetch('/?token=' + encodeURIComponent(tok), { credentials: 'same-origin', redirect: 'follow', cache: 'no-store' })
      if (r.ok) { status.textContent = '登录成功，正在刷新…'; location.reload(); return }
      status.textContent = '登录失败（HTTP ' + r.status + '）：token 不对或已过期。Mac 上重启过 dsh web 会更换 token，请复制最新一条 dsh web: 链接重试。'
    } catch (e2) {
      status.textContent = '网络错误：' + ((e2 && e2.message) || e2)
    }
    ok.disabled = false
    cancel.disabled = false
  }
  ok.onclick = submit
  input.addEventListener('keydown', (e2) => { if (e2.key === 'Enter') submit() })
  row.appendChild(cancel)
  row.appendChild(ok)
  card.appendChild(row)
  ov.appendChild(card)
  ov.addEventListener('click', (e2) => { if (e2.target === ov) ov.remove() })
  document.body.appendChild(ov)
  input.focus()
}
/* 手动重连：列表页连接胶囊与会话页断线条共用；后台另有 15s 轮询兜底 */
function manualReconnect() {
  if (S.connState === 'online') return
  toast('正在重连…')
  Mux.reconnect()
  loadBase()
}
/* 会话页断线条：断线时显示在输入区上方，点按立即重连（原来只能等或退回列表） */
function renderOfflineStrip() {
  const strip = $('#offline-strip')
  if (!strip) return
  const off = S.connState !== 'online'
  strip.style.display = off ? '' : 'none'
  if (!off) return
  strip.textContent = ''
  strip.appendChild(el('span', 'st-ico', '⚠'))
  strip.appendChild(el('span', 'st-tx', '连接已断开 · 后台每 15 秒自动重试'))
  const btn = el('button', 'st-x', '立即重连')
  btn.type = 'button'
  btn.onclick = () => { vibrate(8); manualReconnect() }
  strip.appendChild(btn)
}
function setConn(state, reason, extra) {
  const prev = S.connState
  S.connState = state
  // WS 就绪 / 列表拉成功 = 鉴权已经通过：顺手撤销可能因瞬时 401 锁存的「登录已过期」。
  if (state === 'online') clearAuthExpired()
  // 只有状态真正变化才记一条，避免 15s 轮询/每次 loadBase 重复写日志。
  // reason 区分 WS 断开与列表 RPC 失败——两者都会显示「连接已断开」。
  if (prev !== state) Diag.record('conn', { state, why: reason || '', ...(extra || {}) })
  renderOfflineStrip()
  const pill = $('#conn-pill')
  if (pill) {
    pill.classList.toggle('off', state !== 'online')
    pill.querySelector('span:last-child').textContent = state === 'online' ? '已连接' : state === 'offline' ? '已断开 · 点按重连' : '连接中…'
  }
  if (S.current) refreshChatChrome(sess(S.current))
}
/* ================= 实时流（/api/remote.mux 单 WS 多路复用） ================= */
/* 三条逻辑流：
 *   session/control — 全局队列/jobs/投影广播（首帧 baseline）
 *   session/follow  — 当前会话的事件 + 流式回复（首帧 snapshot）
 *   $events         — api-session/* 通知 + 审批/提问 waterfall（首帧 ready 带 clientId） */
const Mux = {
  ws: null, retry: 0, timer: null, closed: false, everConnected: false,
  gen: 0,                // 每次物理连接 +1，用来把 close 与对应的 open 对上
  _lastConnectAt: 0,
  _lastErrorAt: 0,
  streams: new Map(),   // streamId → {kind, sessionId?}
  followId: null,       // 当前 follow 的 sessionId
  handlers: {},         // kind → (value, meta) => void
  connect() {
    if (this.closed) return
    const url = new URL('/api/remote.mux', location.origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(url)
    const gen = ++this.gen
    const startedAt = Date.now()
    this.ws = ws
    S.es.mux = ws
    // 断网重连可能每 5s 一次：connect 只在首连/超过 10s 时记，close 才是关键证据
    if (this.retry === 0 || startedAt - this._lastConnectAt > 10000) {
      this._lastConnectAt = startedAt
      Diag.record('ws_connect', { gen, attempt: this.retry })
    }
    ws.addEventListener('open', () => {
      Diag.record('ws_open', { gen, dur: Date.now() - startedAt })
      this.retry = 0
      // 重连后的审批/提问：清空旧条目（旧 clientId 上的投递已死），但宿主会把未决
      // waterfall 重放给新连接——所以先记账，留 2.5s 重放窗口，只对「没回来」的条目
      // 挂失效提示。这样两种宿主行为都正确：重放了→卡片原样回来、不打扰；
      // 没重放→输入区上方常驻交代「N 项失效，在桌面端处理」，而不是无声蒸发。
      const firstConnect = !this.everConnected
      const pendingBefore = new Map()
      for (const s of S.sessions.values()) {
        const ids = new Set()
        for (const a of s.approvals.values()) if (!a.outcome) ids.add(a.eventId)
        for (const qq of s.questions.values()) if (!qq.outcome) ids.add(qq.eventId)
        if (ids.size) pendingBefore.set(s.id, ids)
        s.approvals.clear(); s.questions.clear()
      }
      this.everConnected = true
      refreshBadges()
      if (!firstConnect && pendingBefore.size) {
        setTimeout(() => {
          let lost = 0
          for (const [sid, ids] of pendingBefore) {
            const s2 = S.sessions.get(sid)
            if (!s2) { lost += ids.size; continue }
            for (const id of ids) {
              const ap = s2.approvals.get(id), qq = s2.questions.get(id)
              const back = (ap && !ap.outcome) || (qq && !qq.outcome)
              if (!back) lost++
            }
          }
          if (lost > 0) { S.staleNotice = { n: lost, at: Date.now() }; renderStaleStrip() }
        }, 2500)
      }
      // 清掉的审批卡要从当前会话里真正消失（否则卡上「允许/拒绝」还点得到，与提示条自相矛盾）
      if (S.current) { const cur = sess(S.current); if (cur.loaded) renderChat(cur) }
      this.streams.clear()
      this.openAll()
    })
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return
      let m
      try { m = JSON.parse(ev.data) } catch (e) { return }
      if (!m || !m.streamId) return
      const meta = this.streams.get(m.streamId)
      if (!meta) return
      if (m.type === 'item') {
        const h = this.handlers[meta.kind]
        if (h) { try { h(m.value, meta) } catch (e) { console.error('mux handler', e) } }
      } else if (m.type === 'error') {
        this.streams.delete(m.streamId)
        const code = (m.error && m.error.code) || ''
        Diag.record('stream_error', { stream: meta.kind || '', code: String(code).slice(0, 40) })
        if (meta.kind === 'follow' && meta.sessionId) {
          // follow 流被宿主拒绝（如地址错误）：立刻结束「加载中」并给出可见的可重试错误态
          const msg = (m.error && m.error.message) || '会话流错误'
          const fs2 = sess(meta.sessionId)
          if (fs2._rejectLoad) fs2._rejectLoad(new Error(msg))
          if (S.current === meta.sessionId) toast('会话流错误：' + msg, true)
        }
      } else if (m.type === 'end') {
        this.streams.delete(m.streamId)
      }
    })
    ws.addEventListener('close', (ev) => {
      const closedAt = Date.now()
      Diag.record('ws_close', {
        gen,
        code: ev.code,
        reason: String(ev.reason || '').slice(0, 120),
        clean: ev.wasClean ? 1 : 0,
        dur: closedAt - startedAt,
        retry: this.retry,
        stale: this.ws === ws ? 0 : 1,
      })
      if (this.closed) return
      setConn('offline', 'ws_close')
      this.retry = Math.min(this.retry + 1, 5)
      this.timer = setTimeout(() => this.connect(), 1000 * this.retry)
    })
    // error 不提供细节，且通常紧跟着 close；只用来区分「close 前是否报过错」
    ws.addEventListener('error', () => {
      const now = Date.now()
      if (now - this._lastErrorAt < 10000) return
      this._lastErrorAt = now
      Diag.record('ws_error', { gen })
    })
  },
  open(kind, endpoint, args, extra) {
    if (!this.ws || this.ws.readyState !== 1) return null
    const streamId = uuid()
    this.streams.set(streamId, extra ? { kind, ...extra } : { kind })
    this.ws.send(JSON.stringify({ type: 'open', streamId, endpoint, payload: { args } }))
    return streamId
  },
  openAll() {
    this.open('control', 'session/control', {})
    this.open('events', '$events', {})
    this.open('workspace', 'workspace/follow', {})
    if (this.followId) this.open('follow', 'session/follow', { request: { address: followAddress(this.followId), assistantStream: true, omitRequestHeaders: true } }, { sessionId: this.followId })
  },
  /* 切换/重开 follow 流；force=true 时即使目标相同也重开（重取 snapshot） */
  setFollow(sessionId, force) {
    const cur = [...this.streams.entries()].find(([, m]) => m.kind === 'follow')
    if (!force && this.followId === sessionId && cur) return true
    for (const [sid, meta] of [...this.streams]) {
      if (meta.kind !== 'follow') continue
      try { this.ws && this.ws.readyState === 1 && this.ws.send(JSON.stringify({ type: 'cancel', streamId: sid })) } catch (e) {}
      this.streams.delete(sid)
    }
    this.followId = sessionId
    if (!sessionId) return true
    return !!this.open('follow', 'session/follow', { request: { address: followAddress(sessionId), assistantStream: true, omitRequestHeaders: true } }, { sessionId })
  },
  reconnect() {
    if (this.ws && this.ws.readyState <= 1) return
    clearTimeout(this.timer); this.retry = 0
    try { this.ws && this.ws.close() } catch (e) {}
    this.connect()
  },
}
/* follow 地址：子代理会话必须用父地址，否则宿主报 agent-busy（修「点进去什么都看不见」）。
 * mode 也必须是子会话的真实模式：一次性子会话用 continuable 地址会被宿主判 unauthorized。 */
function followAddress(id) {
  const s = S.sessions.get(id)
  if (s && s.subagent && s.parentSessionId) {
    return { kind: 'subagent', parentSessionId: s.parentSessionId, childSessionId: id, mode: subagentModeOf(s) || 'unknown' }
  }
  return { kind: 'session', sessionId: id }
}
/* 投影统一落地（title/permissions/modelSelection/imageLimits） */
function applyProjection(s, values) {
  if (!values || typeof values !== 'object') return
  if (typeof values.title === 'string' && values.title && s.title !== values.title) {
    if (s._titleAt && Date.now() - s._titleAt < 5000) return   // 刚改过名：挡在途旧投影帧（新值已本地在位）
    s.title = values.title
    renderListSoon()
    if (S.current === s.id) { const t = $('#chat-title'); if (t) t.textContent = chatTitleOf(s) }
    else refreshFamilyBandForCurrent()
  }
  if (values.permissions && (typeof values.permissions.currentValue === 'string' || Array.isArray(values.permissions.options))) {
    s.permissions = { ...(s.permissions || {}), ...values.permissions }
    if (sheetSession === s.id) refreshSheetViews(s)
  }
  if (values.modelSelection && values.modelSelection.next) {
    s.modelSel = values.modelSelection.next
    if (values.modelSelection.lastUsed) s.modelLastUsed = values.modelSelection.lastUsed
    if (sheetSession === s.id && s.models) refreshSheetViews(s)
  }
  if (values.imageLimits) s.imageLimits = values.imageLimits
  if ('todos' in values) setTodos(s, values.todos)
  if ('inbox' in values) applyInboxQueue(s, values.inbox)
  if ('agentTeam' in values) applyTeam(s, values.agentTeam)
  if ('subagentCatalog' in values) applyCatalog(s, values.subagentCatalog)
  if ('subagent' in values) applyChildIdentity(s, values.subagent)
  applyStats(s, values)
}
/* ---- workspace 流：归档集合 + 真实工作区分组（修「归档后列表不消失」） ---- */
Mux.handlers.workspace = (v) => {
  if (v.type === 'baseline') {
    const val = v.value || v
    S.archived = new Set(val.archivedSessionIds || [])
    if (Array.isArray(val.items) && val.items.length) {
      S.workspaces = val.items
    }
    renderListSoon()
  } else if (v.type === 'archived') {
    S.archived = new Set(v.archivedSessionIds || [])
    renderListSoon()
  } else if (v.type === 'upsert' && v.workspace) {
    const i = S.workspaces.findIndex((w) => w.workspaceId === v.workspace.workspaceId)
    if (i >= 0) S.workspaces[i] = v.workspace; else S.workspaces.push(v.workspace)
    renderListSoon()
  } else if (v.type === 'remove') {
    S.workspaces = S.workspaces.filter((w) => w.workspaceId !== v.workspaceId)
    renderListSoon()
  } else if (v.type === 'order' && Array.isArray(v.workspaceIds)) {
    S.workspaces.sort((a, b) => v.workspaceIds.indexOf(a.workspaceId) - v.workspaceIds.indexOf(b.workspaceId))
    renderListSoon()
  }
}
/* ---- control 流：全局队列与投影 ---- */
Mux.handlers.control = (v) => {
  if (v.type === 'baseline') {
    const b = v.value || v
    const queues = b.queues || {}
    for (const [sid, items] of Object.entries(queues)) {
      const s = sess(sid)
      s.queue = (items || []).filter((it) => it.placement !== 'context')
      if (S.current === sid) scheduleRender(s)
    }
    const proj = b.projections || {}
    for (const [sid, block] of Object.entries(proj)) {
      applyProjection(sess(sid), block && block.values ? block.values : block)
    }
  } else if (v.type === 'queue') {
    const s = sess(v.sessionId)
    s.queue = (v.items || []).filter((it) => it.placement !== 'context')
    if (S.current === s.id) scheduleRender(s)
  } else if (v.type === 'projection') {
    // 增量投影帧是「单键单值」{sessionId, key, value}（baseline 才是整块 values）
    applyProjectionFrame(v)
  }
}
function applyProjectionFrame(v) {
  const s = sess(v.sessionId)
  if (typeof v.key === 'string') applyProjection(s, { [v.key]: v.value })
  else applyProjection(s, v.values || (v.block && v.block.values))
}
/* ---- $events 流：通知 + 审批/提问 waterfall ---- */
Mux.handlers.events = (v) => {
  if (v.type === 'ready') {
    S.wfClient = v.clientId
    setConn('online', 'events_ready')
    loadBase()
    if (S.current) reloadCurrent()
    return
  }
  if (v.type === 'emit') {
    const a = v.args || []
    switch (v.event) {
      case 'api-session/added': {
        const sum = a[0] || {}
        if (sum.origin === 'subagent') return
        const s = sess(sum.sessionId)
        s.subagent = false
        s.blank = !!sum.blank; s.cwd = sum.cwd || ''; s.agentPreset = sum.agentPreset || null
        s.agentAvailable = !!sum.agentAvailable
        s.updatedAt = sum.updatedAt || Date.now()
        s.asOfSeq = (sum.projections && sum.projections.asOfSeq) || s.asOfSeq || 0   // 未读判断要用
        if (sum.projections && sum.projections.values) applyListValues(s, sum.projections.values)
        if (!S.workspaces.length) deriveWorkspaces()
        renderListSoon()
        break
      }
      case 'api-session/removed': {
        const id = a[0]
        const wasCurrent = S.current === id
        S.sessions.delete(id)
        if (kidsSheetSession === id) closeKidsSheet()
        if (!S.workspaces.length) deriveWorkspaces()
        renderList()
        if (wasCurrent) {
          // 正在看的会话被（其它端）删除：提示并退回列表，避免留下僵尸聊天页
          toast('该会话已被删除', true)
          location.hash = '#/'
        } else refreshFamilyBandForCurrent()
        break
      }
      case 'api-session/status': {
        const s = sess(a[0])
        const wasRunning = s.running
        s.running = !!a[1]
        if (s.running) s.agentAvailable = true   // running 必然持有活 Agent
        if (!wasRunning && s.running) {
          // 新一轮开始：先立住提问 + 思考态，尾部补拉随后到（旧轮回复不能顶上来）
          s.livePreview = ''
          s.turnOpen = false
          s._liveAsOf = 0
        }
        if (wasRunning && !s.running) {
          // 先拿本轮最后一条文字顶上，避免退回提问文本闪一下；正式收尾仍走 refreshPreview
          if (s.livePreview) s.lastPreview = s.livePreview
          s.livePreview = ''
          s.turnOpen = false
          s._liveAsOf = 0
        }
        if (S.current === s.id) refreshChatChrome(s)
        // 成员跑没跑起来要反映在 Lead 的团队条/团队面板上（子会话状态不会冒泡成父会话事件）
        const root = teamRootOf(s)
        if (S.current && root && S.current === root.id) { renderTeamBand(root); if (teamSheetRoot === root.id) renderTeamSheet() }
        else if (teamSheetRoot && root && teamSheetRoot === root.id) renderTeamSheet()
        // 子会话自己的 running 变化不冒泡到父会话，但父/同级的谱系条要立刻换状态
        refreshFamilyBandForCurrent()
        // 后台跑完了：列表预览还停在提问文本上——立即补拉尾部换成回答（asOfSeq 可能滞后，不带上限）
        if (wasRunning && !s.running && S.current !== s.id && !s.subagent) refreshPreview(s, 0)
        if (s.running && !s.subagent) scheduleRunningPreviews(900)
        renderListSoon()
        break
      }
      case 'goal/activation-changed': {
        // 其它端（桌面）改了目标：跟 control 投影流不同，goal 走这条事件
        const ev = a[0] || {}
        if (ev.sessionId) {
          const s2 = sess(ev.sessionId)
          if (ev.goal) { s2.goal = { goal: ev.goal } ; if (S.current === s2.id) renderGoalBanner(s2) }
        }
        break
      }
      case 'api-session/activity': {
        const s = sess(a[0]); s.updatedAt = a[1] || Date.now()
        if (s.running && !s.subagent) scheduleRunningPreviews(2500)
        renderListSoon()
        break
      }
    }
    return
  }
  if (v.type === 'waterfall') {
    if (v.event === 'approval/request') {
      const req = v.request || {}
      const s = sess(v.agentId)
      s.approvals.set(v.eventId, { eventId: v.eventId, approvalId: v.eventId, rpcId: v.eventId, toolName: req.toolName || '工具', callId: req.callId, reason: req.reason, outcome: null })
      vibrate([80, 60, 80])
      // 已经在该会话里：卡片就在眼前，toast 不带跳转（也不再压住卡片按钮）
      toast('⚠️ ' + (req.toolName || '工具') + ' 等待审批' + (S.current === s.id ? '' : ' — 点按查看'), S.current === s.id ? undefined : { sessionId: s.id })
      if (S.current === s.id) renderChat(s, true)
      refreshFamilyBandForCurrent()
      refreshBadges(); renderList()
    } else if (v.event === 'user-questions/request') {
      const req = v.request || {}
      const s = sess(v.agentId)
      s.questions.set(v.eventId, { rpcId: v.eventId, questions: req.questions || [], outcome: null })
      vibrate([80, 60, 80])
      toast('🤔 Agent 有一个问题' + (S.current === s.id ? '' : ' — 点按查看'), S.current === s.id ? undefined : { sessionId: s.id })
      if (S.current === s.id) renderChat(s, true)
      refreshFamilyBandForCurrent()
      refreshBadges(); renderList()
    }
    return
  }
  if (v.type === 'cancel') {
    // Host 端已了结该 waterfall（其它端已答复 / 已取消）：本地卡片转为已处理
    for (const s of S.sessions.values()) {
      const ap = s.approvals.get(v.eventId)
      if (ap && !ap.outcome) { ap.outcome = 'decided-elsewhere'; if (S.current === s.id) rerenderApproval(s, ap) }
      const q = s.questions.get(v.eventId)
      if (q && !q.outcome) { q.outcome = 'cancelled'; if (S.current === s.id) rerenderQuestion(s, q) }
    }
    refreshFamilyBandForCurrent()
    refreshBadges(); renderList()
  }
}
/* ---- follow 流：当前会话的事件 + 流式回复 ---- */
Mux.handlers.follow = (v, meta) => {
  const s = sess(meta.sessionId)
  if (v.type === 'snapshot') {
    // 与旧 loadHistory 相同的重建逻辑；重连/重开流时同样走这里
    // 首次快照＝打开会话，必须落到最新；已加载会话再取快照（断连重连/reloadCurrent）
    // 沿用 s.follow：用户在底部就继续钉底，上滑读历史就把重建锚点对回原位。
    const wasLoaded = s.loaded
    const pend = s.items.filter((i) => i.kind === 'user' && i.pending)
    s.items = []
    s.callArgs = new Map()
    s._todoCalls = new Set()
    s._pendingCalls = []
    s._thinkBuf = ''
    const records = v.records || []
    for (const rec of records) foldEvent(s, rec.event || rec, undefined, { historical: true })
    for (const p of pend) {
      if (!p.rpcId && !p.text && !(p.images && p.images.length) && !(p.files && p.files.length)) continue   // 无身份也无内容的老幽灵：不再续命
      if (p.rpcId && s.items.some((i) => i.rpcId === p.rpcId)) continue
      s.items.push(p)
    }
    s.hasMore = !!v.hasMore
    s.oldestSeq = records.length ? (records[0].event || records[0]).seq : null
    applyProjection(s, v.projections && v.projections.values)
    s.loaded = true
    if (S.current === s.id) renderChat(s, !wasLoaded)
    renderListSoon()
    if (s._resolveLoad) { const r = s._resolveLoad; s._resolveLoad = null; r() }
  } else if (v.type === 'projection') {
    // 会话流同样推「单键单值」投影帧：todos 就靠它实时更新顶部悬置条
    applyProjectionFrame(v)
  } else if (v.type === 'event') {
    s.updatedAt = Date.now()
    if (s.loaded) {
      foldEvent(s, v.event)
      // 流式增量（assistant/chunk）已由 foldEvent→renderLive 就地更新气泡，不能再触发整表重建：
      // 会话在思考/输出时每 ~80ms 清空并重建整条时间线会打断用户滚动、让旧消息反复播 msgin 动画
      if (S.current === s.id && !(v.event && v.event.type === 'assistant/chunk')) scheduleRender(s)
      renderListSoon()
    }
  } else if (v.type === 'assistant-stream') {
    if (!s.loaded) return
    const f = v.frame || {}
    if (f.type === 'start') {
      if (s.live) endLive(s, null, null)
      s.live = { turn: f.turn, step: f.step, texts: {}, reasoning: {} }
    } else if (f.type === 'chunk') {
      const c = f.chunk || {}
      if (c.type === 'text-delta' && typeof c.text === 'string') {
        if (!s.live) s.live = { turn: null, step: null, texts: {}, reasoning: {} }
        s.live.texts[c.index] = (s.live.texts[c.index] || '') + c.text
        renderLive(s)
      } else if ((c.type === 'reasoning-delta' || c.type === 'thinking-delta') && typeof c.text === 'string') {
        // 思考流：正文还没来时显示"思考中"，修"有的思考看不到"
        if (!s.live) s.live = { turn: null, step: null, texts: {}, reasoning: {} }
        if (!s.live.reasoning) s.live.reasoning = {}
        s.live.reasoning[c.index] = (s.live.reasoning[c.index] || '') + c.text
        renderLive(s)
      } else if (c.type === 'block-end' && s.live && c.index !== undefined) {
        delete s.live.texts[c.index]
        if (s.live.reasoning) delete s.live.reasoning[c.index]
      }
    }
    // 'end'：无需处理，随后的 assistant/message 事件会 settle 气泡
  }
}

/* ================= 视图 / 路由（chat 覆盖层 + push 转场） ================= */
function chatView() { return $('#view-chat') }
function enterChat() {
  const v = chatView()
  if (!v || v.classList.contains('active')) return
  v.style.transform = 'translateX(100%)'
  v.classList.add('active')
  void v.offsetWidth  // force reflow，让 transition 从 100% 播到 0
  v.style.transform = ''
}
function leaveChat() {
  closeQDrawer()
  const v = chatView()
  if (!v || !v.classList.contains('active')) return
  v.classList.add('closing')
  v.classList.remove('active')
  setTimeout(() => { v.classList.remove('closing'); v.style.transform = '' }, 300)
}
function showView(name) {
  // chat 是覆盖层：list/new 在底层互斥切换，chat 有自己的进出动画
  if (name === 'chat') {
    if (!$('#view-list').classList.contains('active') && !$('#view-new').classList.contains('active')) {
      $('#view-list').classList.add('active')
    }
    enterChat()
  } else {
    document.querySelectorAll('.view').forEach((v) => { if (v.id !== 'view-chat') v.classList.remove('active') })
    $('#view-' + name).classList.add('active')
    leaveChat()
  }
  updateTabs()
}
function updateTabs() {
  // 底栏已移除：这里只维护列表页附属控件的可见性
  const h = location.hash || '#/'
  syncListSeg()
  const fab = $('#fab-new')
  if (fab) fab.style.display = (h === '#/') ? '' : 'none'
}
/* 输入草稿：按会话持久化，切走/被杀后台不丢 */
const draftKey = (id) => 'dshm-draft:' + id
function restoreDraft(id) {
  const input = $('#chat-input')
  if (!input) return
  // 打开会话的尾部可能比用户点发送更晚：刚发过这条会话时不要把（可能由输入法回声写回的）
  // 草稿再恢复进输入框；换到别的会话仍正常恢复它自己的草稿。
  if (S._sentAt && S._sentAt.id === id && Date.now() - S._sentAt.at < 1200) {
    input.textContent = ''
    return
  }
  try { input.textContent = localStorage.getItem(draftKey(id)) || '' } catch (e) { input.textContent = '' }
}
function clearDraft(id) { try { localStorage.removeItem(draftKey(id)) } catch (e) {} }

async function openSession(id, force) {
  const s = sess(id)
  S.current = id
  S.todoMode = false
  // 冷启动/深链：先等 session/list 落地，子会话的 parentSessionId / mode 只能从这里知道；
  // 否则会把子会话当普通会话 follow，宿主回 agent-busy（看起来就像“打开子会话报错”）。
  if (!S.listLoaded) await loadBase().catch(() => {})

  $('#chat-title').textContent = chatTitleOf(s)
  showView('chat')
  // 进会话时先把顶部两条关系条切到目标会话，避免加载历史的空窗里还挂着上一个会话的团队/子会话
  renderTeamBand(s)
  renderFamilyBand(s)
  s._newBelow = false
  closeQDrawer()
  hideNewMsgPill()
  const sc = chatScrollEl()
  sc.textContent = ''
  if (!s.loaded || force) {
    sc.appendChild(skeletonNode())
    try { await loadHistory(s) } catch (e) {
      const em = String((e && e.message) || '')
      // 深链时元数据还没到：补一次 list 后按真实 subagent 地址重试，而不是把 agent-busy 直接甩给用户
      if (!s.subagent && !s._subagentRetry && /subagent|agent-busy|durable parent/i.test(em)) {
        s._subagentRetry = true
        await loadBase().catch(() => {})
        if (s.subagent) return openSession(id, true)
      }
      // 目录里的 mode 过期（缓存行没带 subagent 键）时，重新读一次父投影再试
      if (s.subagent && !s._modeRetry && /mode does not match/i.test(em)) {
        s._modeRetry = true
        const p = s.parentSessionId && S.sessions.get(s.parentSessionId)
        if (p) await refreshSessionProjections(p).catch(() => {})
        s.subagentMode = null
        return openSession(id, true)
      }
      sc.textContent = ''
      const d = el('div', 'empty-state', '加载失败：' + em)
      d.appendChild(document.createElement('br'))
      const retry = el('button', 'retry', '重试')
      retry.onclick = () => openSession(id, true)
      d.appendChild(retry)
      sc.appendChild(d)
      return
    }
  } else {
    // 已有内容：把 follow 流切到本会话（后台继续接收事件）
    Mux.setFollow(id)
    markSeenNow(s)   // 修复：已加载过的会话再次打开也要记已读——否则新事件带来的蓝点点进去也不消
  }
  if (s.subagent) await refreshParentAvailability(s)
  renderChat(s, true)
  refreshChatChrome(s)
  restoreDraft(id)
  syncComposerCount()
  syncSendButton(s)   // 草稿可能是刚恢复的：有字就恢复发送键
  loadFb(s)   // 消息评价表（👍/👎）：打开会话时拉一次，静默失败
}
function reloadCurrent() {
  // 重连后的强制刷新：保留在 chat 视图（不重复进入动画）
  if (!S.current) return
  const s = sess(S.current)
  loadHistory(s).then(() => renderChat(s)).catch(() => {})
}
/* 发送键的可用状态：连接断开 / 会话只读，以及「AI 正在回复且没有可发内容」时禁用。
   运行中一旦输入文字、附上图片或引用消息就恢复——排队 / 插话能力不变；
   用户反馈的是 AI 回复期间空输入框旁那颗钮仍和空闲时一样亮、看不出不能点。 */
function composerHasContent() {
  const input = $('#chat-input')
  const text = input ? input.textContent.trim() : ''
  const images = document.querySelectorAll('#attach-strip .attach-thumb').length
  const quotes = S.current ? quotesOf(S.current).length : 0
  return !!(text || images || quotes)
}
function syncSendButton(s) {
  const send = $('#send-btn')
  if (!send) return
  const cur = s || (S.current ? sess(S.current) : null)
  const emptyWhileRunning = !!(cur && cur.running) && !composerHasContent()
  send.disabled = S.connState !== 'online' || !!subagentReadonly(cur) || emptyWhileRunning
}
/* ---- 输入区展开：同一 composer 在近全屏抽屉与底部一行之间切换 ---- */
let composerExpandClosing = false
let composerExpandTimer = 0
let composerExpandToken = 0

function composerIsExpanded() {
  const wrap = $('#composer-wrap')
  return !!(wrap && wrap.classList.contains('expanded'))
}
function syncComposerCount() {
  const input = $('#chat-input')
  const count = $('#composer-count')
  if (!input || !count) return
  count.textContent = (input.textContent || '').replace(/\s/g, '').length + ' 字'
}
function openComposerExpand() {
  const wrap = $('#composer-wrap')
  const scrim = $('#composer-scrim')
  const btn = $('#expand-btn')
  const input = $('#chat-input')
  if (!wrap || !scrim || !btn) return
  if (composerExpandClosing) {
    clearTimeout(composerExpandTimer)
    composerExpandClosing = false
    composerExpandToken++
  } else if (composerIsExpanded()) return
  const s = S.current ? sess(S.current) : null
  if (!s || subagentReadonly(s)) return
  syncComposerCount()
  wrap.classList.add('expanded')
  scrim.classList.add('show')
  btn.setAttribute('aria-expanded', 'true')
  void wrap.offsetHeight
  requestAnimationFrame(() => {
    if (!composerIsExpanded() || composerExpandClosing) return
    wrap.classList.add('in')
    // 保留输入焦点：想继续写长草稿时，键盘不应因为点展开键而收起。
    setTimeout(() => {
      if (!composerIsExpanded() || composerExpandClosing) return
      try { input.focus({ preventScroll: true }) } catch (e) {}
    }, 80)
  })
  vibrate(6)
}
function closeComposerExpand(opts) {
  opts = opts || {}
  const wrap = $('#composer-wrap')
  const scrim = $('#composer-scrim')
  const btn = $('#expand-btn')
  const input = $('#chat-input')
  if (!wrap || composerExpandClosing || !composerIsExpanded()) return false
  composerExpandClosing = true
  const token = ++composerExpandToken
  clearTimeout(composerExpandTimer)
  scrim.classList.remove('show')
  wrap.classList.remove('in')
  const finish = () => {
    if (token !== composerExpandToken) return
    wrap.classList.remove('expanded')
    if (btn) btn.setAttribute('aria-expanded', 'false')
    composerExpandClosing = false
    if (opts.focus === 'input') {
      try { input.focus({ preventScroll: true }) } catch (e) {}
    } else if (opts.focus !== 'none' && btn) {
      try { btn.focus({ preventScroll: true }) } catch (e) {}
    }
  }
  if (opts.animate === false) finish()
  else composerExpandTimer = setTimeout(finish, 360)
  return true
}
function refreshChatChrome(s) {
  renderGoalBanner(s)   // 目标横幅：进会话与状态刷新时同步
  updateDelsStrip(s)    // 交付物条：进会话与 present 事件到达时同步
  const off = S.connState !== 'online'
  const input = $('#chat-input')
  if (input) {
    input.dataset.ph = off ? '连接已断开…' : s.running ? '追加指令（steer）…' : '发消息…'
    input.classList.toggle('off', off)
  }
  syncSendButton(s)
  // 运行状态上移标题栏：副标题「● 正在工作中」+ ⏹ 停止钮（仅运行时），输入框上不再有易误触的运行条
  const sub = $('#chat-sub')
  if (sub) {
    sub.classList.toggle('off', off)
    sub.classList.toggle('running', !off && !!s.running)
    if (off) sub.textContent = '连接已断开，重连中…'
    else if (s.running) {
      // 正在工作中 · 已运行时长 · 停止钮（停止与时间是一组概念，放一起）
      sub.textContent = ''
      sub.appendChild(el('span', 'run-dot'))
      sub.appendChild(el('span', null, '正在工作中'))
      sub.appendChild(el('span', 'run-dur', ''))
      const stop = el('button', 'sub-stop')
      stop.type = 'button'
      stop.setAttribute('aria-label', '停止当前任务')
      stop.appendChild(icon('stop', 10))
      stop.onclick = () => { vibrate(8); if (S.current) cancelSession(S.current) }
      sub.appendChild(stop)
      refreshRunDur(s)
      ensureRunDurTimer()
    } else if (s.subagent) {
      const parent = s.parentSessionId ? (S.sessions.get(s.parentSessionId) || sess(s.parentSessionId)) : null
      const mode = subagentModeOf(s)
      const kind = mode === 'one-shot' ? '一次性子会话' : mode === 'continuable' ? '可继续子会话' : mode === 'external' ? '外部子会话' : '成员子会话'
      sub.textContent = (parent ? chatTitleOf(parent) : '上级会话') + ' · ' + kind
    } else sub.textContent = s.cwd || ''
  }
  updateCtxBar(s)
  renderTaskBar(s)
  renderStaleStrip()
  renderOfflineStrip()
  renderQuoteStrip()
  renderQueueStrip(s)
  renderTeamBand(s)
  renderFamilyBand(s)
  renderReadonlyComposer(s)
  syncVoiceSurface(s)   // 语音模式表层的显隐跟随会话开关与只读态
  // 输入框 placeholder 明示发送模式（运行中按设置排队/插话；长按发送反向；朗读模式注明会念出来）
  const input2 = $('#chat-input')
  if (input2 && !off) {
    const idlePh = modeOf(s.id) === 'read' ? '发消息…（回答会念给你听）' : '发消息…'
    input2.dataset.ph = subagentReadonly(s) ? '只读会话' : s.running ? (busyEnter() === 'steer' ? '插话发送…（长按排队）' : '将排队发送…（长按插话）') : idlePh
  }
}
/* ---- 上下文压力条（标题栏底边 2px） ---- */
/* 运行中副标题的「已运行时长」：按秒走。轮起点不在窗口里（长任务会话）就补回来再算 */
let runDurTimer = null
function refreshRunDur(s) {
  const el = document.querySelector('#chat-sub .run-dur')
  if (!el) return
  if (!s._turnStartAt) {
    if (s._curTurn != null) backfillTurnStart(s, s._curTurn)
    el.textContent = ''
    return
  }
  el.textContent = ' · ' + fmtRunClock(Math.max(0, hostNow(s) - s._turnStartAt))
}
/* 标题栏走秒表：mm:ss / h:mm:ss——每一秒都在变（fmtTurnDur 的「8.5分」要 6 秒才跳一次，不是读秒的感觉） */
function fmtRunClock(ms) {
  const t = Math.floor(Math.max(0, ms) / 1000)
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0')
  return h > 0 ? h + ':' + mm + ':' + ss : m + ':' + ss
}
function ensureRunDurTimer() {
  if (runDurTimer) return
  runDurTimer = setInterval(() => {
    const s = S.current ? sess(S.current) : null
    if (!s || !s.running) { clearInterval(runDurTimer); runDurTimer = null; return }   // 真停了才收计时器
    if (!document.querySelector('#view-chat.active')) return   // 暂时不在对话页：跳过本轮即可，别自杀（复活要等下一次渲染，安静期会一直死着）
    refreshRunDur(s)
  }, 1000)
}
function updateCtxBar(s) {
  const fill = $('#ctx-fill')
  if (!fill) return
  const p = s.ctxPressure
  if (!p || !p.contextWindow) { fill.style.width = '0%'; return }
  const pct = Math.max(0, Math.min(100, Math.round(p.pressureTokens / p.contextWindow * 100)))
  fill.style.width = pct + '%'
  fill.style.background = pct >= 90 ? 'var(--red)' : pct >= 70 ? 'var(--orange)' : 'var(--green)'
}
/* ---- 统计格式化 ---- */
function fmtTok(n) {
  if (n == null) return '—'
  if (n >= 1e8) return (n / 1e8).toFixed(2).replace(/\.?0+$/, '') + '亿'
  if (n >= 1e4) return (n / 1e4).toFixed(n >= 1e6 ? 0 : 1).replace(/\.0$/, '') + '万'
  return String(n)
}
function fmtCtxTok(n) {
  if (n == null) return '—'
  if (n >= 1e6) return (n / 1e6).toFixed(n % 1e6 === 0 ? 0 : 1) + 'M'
  if (n >= 1e3) return Math.round(n / 1e3) + 'k'
  return String(n)
}
function fmtDur(ms) {
  if (ms == null) return '—'
  const s = ms / 1000
  if (s < 60) return (Math.round(s * 10) / 10) + ' 秒'   // 桌面 formatDuration 同款：不足 1 分钟给秒，不再显示成「0 分钟」
  const whole = Math.round(s)
  if (whole < 3600) return Math.floor(whole / 60) + ' 分 ' + (whole % 60) + ' 秒'
  return (whole / 3600).toFixed(1) + ' 小时'
}
/* pill 里的轮时长：长轮别写成「1560.3s」 */
function fmtTurnDur(ms) {
  const s = ms / 1000
  if (s < 60) return s.toFixed(1) + 's'
  if (s < 3600) return (s / 60).toFixed(1) + '分'
  return (s / 3600).toFixed(1) + '小时'
}
function turnSpeed(timing) {
  return timing && timing.hasDecode && timing.decodeMs > 0 ? timing.decodeTokens / (timing.decodeMs / 1000) : null
}
/* ---- 运行中的轮：实时统计 pill ---- */
/* 轮结束时正式 pill 由本轮最后一条助手消息的 meta 行承载，位置与实时 pill 相同，不会跳位 */
let liveTicker = null
/* 轮起点兜底：长任务会话里 turn/start 可能落在加载窗口之外——用 turnOutline 给出的本轮起始 seq
   取一小页事件把轮起点补回来（实时 pill 的时长、轮结束后的总时长都靠它） */
async function backfillTurnStart(s, turn, onDone) {
  if (turn == null || s._turnStartFetched === turn) return
  const list = Array.isArray(s.turnOutline) ? s.turnOutline : null
  const entry = list ? list.filter((t) => t && t.turn === turn).pop() : null
  if (!entry || entry.seq == null) return
  s._turnStartFetched = turn
  try {
    const v = await rpc('session/page', { request: { address: followAddress(s.id), throughSeq: entry.seq, maxMessages: 3 } })
    for (const rec of v.records || []) {
      const e = rec.event || rec
      if (!e || e.type !== 'turn/start' || !e.data || e.data.turn !== turn || typeof e.time !== 'number') continue
      if (s._turnStartAt == null) s._turnStartAt = e.time
      if (onDone) onDone(e.time)
      if (S.current === s.id) { syncLivePill(s); scheduleRender(s) }
      return
    }
  } catch (e) {}
}
function startLiveTicker() {
  if (liveTicker) return
  liveTicker = setInterval(() => {
    const s = S.current ? sess(S.current) : null
    if (!s || !s.running) { stopLiveTicker(); return }
    syncLivePill(s)
  }, 1000)
}
function stopLiveTicker() {
  if (!liveTicker) return
  clearInterval(liveTicker)
  liveTicker = null
}
/* 实时读数：时长按客户端时钟走（用 turn/start 时记下的时钟差换算回宿主时间轴），
   token/速度只在每步结算时前进——和宿主一样，步内没有 usage 可报，不臆造 */
function hostNow(s) {
  // 用最近一次事件把本地时钟对齐到宿主时间轴（误差≈网络往返，够实时 pill 走秒）
  if (s._lastEventSeenAt != null && s._lastEventAt != null) return Date.now() - (s._lastEventSeenAt - s._lastEventAt)
  return Date.now()
}
function liveTurnStats(s, turn) {
  const now = hostNow(s)
  const timing = s._turnTiming || null
  return {
    live: true,
    turn: turn != null ? turn : s._curTurn,
    durMs: s._turnStartAt ? Math.max(0, now - s._turnStartAt) : 0,
    agg: s._turnUsage || null,
    timing,
    speed: turnSpeed(timing),
  }
}
/* 边界兜底：turn/start 落在加载窗口之外时 _curTurn 为空，从已折叠的内容里推出当前轮号
   （此时拿不到轮起点，时长显示 —，token/速度仍按窗口内已结算的步计算） */
function inferTurn(s) {
  for (let i = s.items.length - 1; i >= 0; i--) {
    const it = s.items[i]
    if (it.kind === 'assistant' && it.turn != null) return it.turn
  }
  return null
}
function fillStatPill(pill, ts) {
  const dur = ts.durMs > 0 ? fmtTurnDur(ts.durMs) : '—'
  const tok = ts.agg && ts.agg.has ? fmtTok(ts.agg.total) : '—'
  const spd = ts.speed ? Math.round(ts.speed) + ' t/s' : ''
  pill.textContent = ''
  pill.appendChild(el('span', 'z', '⚡'))
  pill.appendChild(document.createTextNode(dur + (spd ? ' · ' + spd : '') + ' · ' + tok))
  pill.setAttribute('aria-label', '第 ' + ts.turn + ' 轮' + (ts.live ? '（进行中）' : '') + '统计：' + dur + (spd ? ' · ' + spd : '') + ' · ' + tok)
}
function syncLivePill(s) {
  const sc = chatScrollEl()
  if (!sc || !s) return
  const existing = sc.querySelector('.stat-pill.live')
  const turn = s._curTurn != null ? s._curTurn : (s.running ? inferTurn(s) : null)
  const on = s.running && turn != null && S.current === s.id
  if (!on) { if (existing) existing.remove(); return }
  if (s._turnStartAt == null) backfillTurnStart(s, turn)   // 起点不在窗口里就补一次（不阻塞渲染）
  startLiveTicker()   // 可能是轮中途打开本页（没收到 turn/start）：这里兜底把「秒针」开起来
  const ts = liveTurnStats(s, turn)
  if (existing) {
    if (existing.dataset.dur !== String(Math.round(ts.durMs / 1000))) { existing.dataset.dur = String(Math.round(ts.durMs / 1000)); fillStatPill(existing, ts) }
    return
  }
  // 挂载点：本轮最后一条助手消息的 meta 行；本轮还没有助手消息就挂到直播气泡上
  let meta = null
  for (let i = s.items.length - 1; i >= 0; i--) {
    const it = s.items[i]
    if (it.kind === 'assistant' && it.turn === turn && it.seq != null) { meta = sc.querySelector('.msg.bot[data-seq="' + it.seq + '"] .meta-row'); if (meta) break }
  }
  if (!meta) { const lb = $('#live-bubble'); meta = lb ? lb.querySelector('.meta-row') : null }
  if (!meta) return
  const pill = el('button', 'stat-pill live')
  pill.type = 'button'
  fillStatPill(pill, ts)
  pill.onclick = () => { vibrate(8); openTurnStatsSheet(s, null, liveTurnStats(s, turn)) }
  meta.appendChild(pill)
}

/* 断线期间失效的审批/提问：常驻交代条（可关）。输入区上方，与排队条同一视觉语言 */
function renderStaleStrip() {
  const strip = $('#stale-strip')
  if (!strip) return
  const n = S.staleNotice ? S.staleNotice.n : 0
  if (!n) { strip.style.display = 'none'; return }
  strip.style.display = ''
  strip.textContent = ''
  strip.appendChild(el('span', 'st-ico', '⚠'))
  const tx = el('span', 'st-tx', n + ' 项审批/提问在断线期间失效，本次无法在手机上作答')
  strip.appendChild(tx)
  const x = el('button', 'st-x', '知道了')
  x.type = 'button'
  x.setAttribute('aria-label', '关闭提示')
  x.onclick = () => { S.staleNotice = null; renderStaleStrip(); vibrate(8) }
  strip.appendChild(x)
}
/* ================= 目标（Goal）管理：横幅 + 操作面板 =================
 * 投影带全套状态（objective/phase/rounds）；控制走宿主 goals/* RPC（CAS ref={id,revision}）。 */
function goalPhaseInfo(g) {
  const ph = g && g.goal && g.goal.phase
  if (ph === 'active') return { cls: 'on', label: '进行中' }
  if (ph === 'paused') return { cls: 'paused', label: '已暂停' }
  if (ph === 'blocked') return { cls: 'blocked', label: '被卡住' }
  return null   // complete / 无目标：不显示
}
function renderGoalBanner(s) {
  const bar = $('#goal-bar')
  if (!bar) return
  const g = s.goal
  const info = g && goalPhaseInfo(g)
  if (!info) { bar.style.display = 'none'; return }
  bar.style.display = 'flex'   // 样式表里 .goal-bar 是 display:none（默认隐藏），这里必须显式 flex——写 '' 会被样式表压回隐藏
  bar.className = 'goal-bar ' + info.cls
  const rounds = g.roundsStarted != null ? ' · 第 ' + (g.roundsStarted + 1) + ' 轮' : ''
  bar.textContent = ''
  const ic = el('span', 'gb-ic', '🎯')
  const mid = el('span', 'gb-mid', '目标' + rounds + ' · ' + info.label)
  const obj = el('span', 'gb-obj', (g.goal.objective || '').slice(0, 40) + ((g.goal.objective || '').length > 40 ? '…' : ''))
  bar.append(ic, mid, obj)
  bar.onclick = () => { vibrate(8); openGoalPanel(s) }
}
async function goalRpc(s, method, extra) {
  const g = s.goal && s.goal.goal
  if (!g) { toast('没有可操作的目标', true); return null }
  try {
    const v = await rpc(method, { agentId: s.id, ref: { id: g.id, revision: g.revision }, ...(extra || {}) })
    // goal 变更不走 control 投影流（只有 goal/activation-changed 事件）：成功后主动回读一次，横幅立刻跟上
    try { const g2 = await rpc('goals/get', { agentId: s.id }); s.goal = (g2 && g2.id) ? { goal: g2, roundsStarted: s.goal ? s.goal.roundsStarted : undefined } : null } catch (e2) {}   // goals/get 返回目标本体；clear 后返回空 → 置 null（横幅消失）
    renderGoalBanner(s)
    return v
  } catch (e) {
    toast('操作失败：' + e.message, true)
    return null
  }
}
function openGoalPanel(s) {
  let ov = $('#goal-ov')
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = 'goal-ov'
    ov.innerHTML = '<div class="sheet goal-sheet"><div class="grabber"></div><div class="qd-head"><span class="qd-title">🎯 目标</span><span class="qd-cnt"></span><button class="think-close" id="goal-close" type="button" aria-label="关闭">✕</button></div><div class="sheet-scroll q-body" id="goal-body"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) closeGoalPanel() })
  }
  $('#goal-close').onclick = closeGoalPanel
  renderGoalPanel(s)
  ovSet('goal-ov', true)
}
function closeGoalPanel() { ovSet('goal-ov', false) }
function renderGoalPanel(s, editing) {
  const body = $('#goal-body')
  if (!body) return
  body.textContent = ''
  const g = s.goal
  if (!g || !g.goal) { body.appendChild(el('div', 'sheet-note', '这个会话当前没有目标。')); return }
  const info = goalPhaseInfo(g) || { cls: '', label: g.goal.phase === 'complete' ? '已完成' : '未知' }
  if (editing) {
    // —— 编辑模式：目标文本就地变输入框，按钮换成 取消/保存 ——
    body.appendChild(el('div', 'sheet-note', '修改目标文本：agent 从下一轮起按新目标继续。'))
    const box = el('textarea', 'goal-edit')
    box.value = g.goal.objective || ''
    box.setAttribute('aria-label', '目标内容')
    body.appendChild(box)
    const meta = el('div', 'goal-meta')
    meta.innerHTML = '<span>状态：<b>' + info.label + '</b></span><span>第 ' + ((g.roundsStarted || 0) + 1) + ' 轮</span>'
    body.appendChild(meta)
    const row = el('div', 'goal-btns')
    const cancel = el('button', 'goal-btn', '取消')
    cancel.type = 'button'
    cancel.onclick = () => { vibrate(6); renderGoalPanel(s) }
    const save = el('button', 'goal-btn primary', '保存目标')
    save.type = 'button'
    save.onclick = async () => {
      const t = box.value.trim()
      if (!t) { toast('目标不能为空', true); return }
      vibrate(8)
      save.disabled = true; cancel.disabled = true
      save.textContent = '保存中…'
      const v = await goalRpc(s, 'goals/edit', { request: { objective: t } })
      if (v) { closeGoalPanel(); toast('目标已更新 ✓') }
      else { save.disabled = false; cancel.disabled = false; save.textContent = '保存目标' }   // 失败：留在编辑态，内容不丢
    }
    row.append(cancel, save)
    body.appendChild(row)
    setTimeout(() => { box.focus(); box.setSelectionRange(box.value.length, box.value.length) }, 120)
    return
  }
  // —— 查看模式 ——
  body.appendChild(el('div', 'goal-obj', g.goal.objective || ''))
  const meta = el('div', 'goal-meta')
  meta.innerHTML = '<span>状态：<b>' + info.label + '</b></span><span>第 ' + ((g.roundsStarted || 0) + 1) + ' 轮' + (g.goal.maxGoalRounds ? ' / 上限 ' + g.goal.maxGoalRounds : '') + '</span>'
  body.appendChild(meta)
  if (g.goal.blockedReason) body.appendChild(el('div', 'goal-blocked', '⚠️ 卡住原因：' + g.goal.blockedReason.message))
  const phase = g.goal.phase
  const mkBtn = (label, fn, primary, danger) => {
    const b = el('button', 'goal-btn' + (primary ? ' primary' : '') + (danger ? ' danger' : ''), label)
    b.type = 'button'
    b.onclick = async () => {
      vibrate(8)
      b.disabled = true; b.textContent = '处理中…'
      const v = await fn()
      if (v) { closeGoalPanel(); toast('已更新 ✓') }
      else renderGoalPanel(s)
    }
    return b
  }
  const row = el('div', 'goal-btns')
  if (phase === 'active') row.appendChild(mkBtn('⏸ 暂停', () => goalRpc(s, 'goals/pause'), true))
  if (phase === 'paused' || phase === 'blocked') row.appendChild(mkBtn('▶ 继续', () => goalRpc(s, 'goals/resume'), true))
  if (phase !== 'complete') {
    row.appendChild(mkBtn('✏️ 编辑', () => { renderGoalPanel(s, true); return 'keep' }))
    row.appendChild(mkBtn('🗑 删除目标', () => goalRpc(s, 'goals/clear'), false, true))
  }
  body.appendChild(row)
  body.appendChild(el('div', 'sheet-note', '目标由 agent 在长任务时创建：暂停后它跑完本轮即停，删除后不再自动继续。'))
}

/* ================= 朗读（TTS）管线 =================
 * 交互定稿（2026-11-21 三态化）：顶栏胶囊＝「文字 | 朗读 | 语音」三选一。
 * 朗读模式＝键盘输入 + 每轮结束自动播报；手动 🔊 任何模式都可播；语音模式＝对讲全链路。
 * 播报内容不是原文：/api/pwa.tts-script 改写口语稿 → /api/pwa.tts 云端合成 → 无 key 降级
 * Web Speech（本模块 ttsPrepare/ttsChunks 供降级与兜底用）。
 * 浮播报条：单行 · 状态词（整理口语稿…/正在播报/已暂停/播报完成）·
 * 播放暂停合一 + 语速 + 停止；播完停驻「播报完成」，点 ▶ 重听（稿走缓存秒起播）。
 * 发新消息 / 停下 / 切会话自动停。 */
const TTS = { on: false, paused: false, chunks: [], idx: 0, rate: (() => { try { return parseFloat(localStorage.getItem('dshm-tts-rate')) || 1 } catch (e) { return 1 } })(), voice: null, key: null, tok: 0 }
function ttsPickVoice() {
  if (!window.speechSynthesis) return
  const vs = speechSynthesis.getVoices() || []
  TTS.voice = vs.find((v) => /zh[-_]CN/i.test(v.lang) && /Ting|婷|Yu\b|Xiaoxiao|晓/i)
    || vs.find((v) => /^zh/i.test(v.lang))
    || vs.find((v) => /^en/i.test(v.lang))
    || null
}
if (window.speechSynthesis) { ttsPickVoice(); speechSynthesis.addEventListener('voiceschanged', ttsPickVoice) }
/* 朗读前的文本预处理：代码块跳过、markdown 转口语、链接不逐字读 */
function ttsPrepare(t) {
  let x = String(t || '')
  x = x.replace(/```[\s\S]*?```/g, '（代码略过。）')
  x = x.replace(/`([^`]+)`/g, '$1')
  x = x.replace(/!\[[^\]]*\]\([^)]*\)/g, '（图片）')
  x = x.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  x = x.replace(/https?:\/\/\S+/g, '（链接）')
  x = x.replace(/^[#>\s\-*•·]{0,6}/gm, '')
  x = x.replace(/[*_~|`]/g, '')
  x = x.replace(/\n{2,}/g, '\n').replace(/[ \t]+/g, ' ').trim()
  return x
}
/* 口语稿完整性：宿主偶发在句中断流（v1.21.0「第一段就被截断」的根因）。
   客户端再兜一层——不完整的稿子宁可用原文，也绝不念一半就停。 */
function ttsScriptComplete(t) {
  const x = String(t || '').trim()
  return !!x && /[。！？…；!?;]\s*(?:["'”’」』】）)\]]\s*)*$/.test(x)
}
/* 按句切段（不用 lookbehind，老 Safari 兼容），每段 ~120-160 字 */
function ttsChunks(x) {
  const parts = x.replace(/([。！？；!?;\n])/g, '$1\u0001').split('\u0001').map((t) => t.trim()).filter(Boolean)
  const out = []
  let buf = ''
  for (const pt of parts) {
    buf += pt
    if (buf.length >= 120) { out.push(buf); buf = '' }
  }
  if (buf) out.push(buf)
  return out.slice(0, 80)
}
function ttsToggle(s, item) {
  const key = s.id + '#' + (item.seq != null ? item.seq : (item.text || '').slice(0, 20))
  // 手动 🔊 与自动朗读共用同一条自然管线（改写→云端→降级）；语音模式走对讲面板表面
  if (VOICE._barHold && VOICE.lastSpokenKey === key) {
    if (VOICE._barDone) { readReplay(); return }
    if (VOICE.state === 'speaking') { vTogglePause(); return }
  }
  if (voiceMode(s.id)) voiceSpeak(s, item)
  else readSpeak(s, item)
}
function ttsSpeak(s, item) {
  if (!window.speechSynthesis) { toast('此环境不支持语音朗读', true); return }
  ttsStop(true)
  const pre = ttsPrepare(item.text)
  if (!pre) { toast('这条没有可朗读的文本', true); return }
  TTS.chunks = ttsChunks(pre)
  if (!TTS.chunks.length) { toast('这条没有可朗读的文本', true); return }
  TTS.on = true; TTS.paused = false; TTS.idx = 0
  TTS.key = s.id + '#' + (item.seq != null ? item.seq : (item.text || '').slice(0, 20))
  ttsPlayIdx()
}
function ttsPlayIdx() {
  if (!TTS.on || TTS.idx >= TTS.chunks.length) { ttsStop(); return }
  // 代际令牌：换语速/停止都会 cancel 当前语句，而 iOS 的 cancel 会让旧语句异步补发 onend——
  // 没有守卫就会被当成「播完」推进段号，连跳到尾直接停播。令牌对不上的事件一律忽略。
  TTS.tok++
  const myTok = TTS.tok
  const u = new SpeechSynthesisUtterance(TTS.chunks[TTS.idx])
  u.lang = 'zh-CN'
  if (TTS.voice) u.voice = TTS.voice
  u.rate = TTS.rate
  u.onend = () => { if (myTok !== TTS.tok) return; TTS.idx++; ttsPlayIdx() }
  u.onerror = () => { if (myTok !== TTS.tok) return; TTS.idx++; ttsPlayIdx() }
  speechSynthesis.cancel()
  speechSynthesis.speak(u)
  ttsBar()
}
function ttsPauseResume() {
  if (!TTS.on) return
  if (TTS.paused) { speechSynthesis.resume(); TTS.paused = false }
  else { speechSynthesis.pause(); TTS.paused = true }
  ttsBar()
}
function ttsStop(silent) {
  TTS.tok++   // 让在途语句的 onend 全部失效
  TTS.on = false; TTS.paused = false; TTS.chunks = []; TTS.idx = 0; TTS.key = null
  if (window.speechSynthesis) speechSynthesis.cancel()
  ttsBar()
}
function fmtRate(r) { return (r % 1 ? String(r).replace(/0$/, '') : String(r)) + '×' }
function setRate(r) {
  if (![1, 1.25, 1.5, 2].includes(r)) return
  TTS.rate = r
  try { localStorage.setItem('dshm-tts-rate', String(r)) } catch (e) {}
  const rv = $('#v-rate-val'); if (rv) rv.textContent = fmtRate(r)   // 语音甲板与朗读浮条共用一档语速
  if (VOICE.state === 'speaking') {
    if (VOICE.engine === 'system') {
      // 系统语音：每句一个 utterance，下一句自动用新速率（不打断当前句）
    } else if (VOICE.segMode === 'el' && VOICE.el && VOICE.elActive) {
      try { VOICE.el.playbackRate = r } catch (e) {}   // 元素播放：立即改速、保调
    } else if (VOICE.curSeg) {
      // WebAudio 不支持变速（原实现要等下段才生效 = "点了没反应"）：点语速本身是手势，
      // 现在就解锁元素，从当前位置切到元素续播——即刻变速，音色和进度都不丢。
      const pos = VOICE.segMode === 'wa' ? vWaElapsed() : (VOICE.pausedOffset || 0)
      vArmAudio()
      if (VOICE.elReady) {
        vWaStop()   // 旧段以 'stopped' 收尾：vRunSeg 不会把它当失败
        VOICE.segMode = 'el'
        vElPlay(VOICE.curSeg, pos).then((ok) => {
          if (ok !== true) return
          if (VOICE.lastSpokenKey && VOICE.state === 'speaking') { VOICE.pi++; vSyncDeck(); vPlayNext(VOICE.lastSpokenKey) }
        })
      } else {
        vRunSeg(VOICE.lastSpokenKey, 0)   // 解不了锁：至少从段首用新速率重念
      }
    }
  }
  barRender()
}
function ttsCycleRate() {
  const rs = [1, 1.25, 1.5, 2]
  vibrate(6)
  setRate(rs[(rs.indexOf(TTS.rate) + 1) % rs.length] || 1)   // 只换档不打断：当前段照常播完，下一段起用新语速
}
/* ---- 浮播报条：单行 · 状态词 · 播放暂停合一 + 语速 + 停止；播完停驻可重听 ---- */
function barPrepShow() {
  VOICE._barHold = true; VOICE._barPrep = true; VOICE._barDone = false
  barRender()
}
function barPlayShow() {
  VOICE._barPrep = false
  barRender()
}
function barDone() {
  if (!VOICE._barHold) return
  VOICE._barDone = true; VOICE._barPrep = false
  barRender()
  vWakeRelease()
}
function barStop() {
  VOICE._barHold = false; VOICE._barPrep = false; VOICE._barDone = false
  voiceStopAll()
  toast('已停止朗读')
}
function readReplay() {
  const s = sess(S.current)
  if (!s || !VOICE.lastSpokenItem) return
  readSpeak(s, VOICE.lastSpokenItem)   // 稿走 scriptCache：秒起播
}
/* 浮播报条图标（与原型一致：声波动画 + 播放暂停合一 + 语速 + 停止） */
const BAR_SVG = {
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>',
}
function barRender() {
  const bar = $('#tts-bar')
  if (!bar) return
  if (!VOICE._barHold) { bar.classList.remove('show'); bar.textContent = ''; return }
  bar.classList.add('show')
  bar.textContent = ''
  const paused = VOICE.userPaused || (VOICE.engine === 'system' && TTS.paused)
  let label = paused ? '已暂停' : '正在播报'
  let ppIcon = paused ? BAR_SVG.play : BAR_SVG.pause
  let aria = paused ? '继续' : '暂停'
  let fn = () => { vibrate(6); vTogglePause() }
  if (VOICE._barPrep) { label = '整理口语稿…'; ppIcon = BAR_SVG.pause; aria = '整理口语稿中'; fn = null }
  else if (VOICE._barDone) { label = '播报完成'; ppIcon = BAR_SVG.play; aria = '重听'; fn = () => { vibrate(8); readReplay() } }
  bar.classList.toggle('done', !!VOICE._barDone)
  bar.classList.toggle('prep', !!VOICE._barPrep)
  // 声波：播放时跳动、暂停收短、整理稿时慢脉动、播完静止
  const wave = el('span', 'tts-wave')
  wave.dataset.mode = VOICE._barDone ? 'done' : VOICE._barPrep ? 'prep' : paused ? 'paused' : 'playing'
  for (let i = 0; i < 5; i++) wave.appendChild(el('i'))
  const pp = el('button', 'tts-pp')
  pp.type = 'button'
  pp.setAttribute('aria-label', aria)
  pp.innerHTML = ppIcon
  if (fn) pp.onclick = fn
  else pp.disabled = true
  const x = el('button', 'tts-x')
  x.type = 'button'
  x.setAttribute('aria-label', '停止朗读')
  x.innerHTML = BAR_SVG.stop
  x.onclick = () => { vibrate(6); barStop() }
  const rt = el('button', 'tts-rate', fmtRate(TTS.rate))
  rt.type = 'button'
  rt.setAttribute('aria-label', '语速')
  rt.onclick = ttsCycleRate
  bar.append(wave, el('div', 'tts-info', label), pp, rt, x)
}
/* 系统引擎播报条与自然管线共用同一个渲染器（ttsSpeak 系调用点保留原函数名） */
function ttsBar() { barRender() }
/* iOS：首次朗读必须在用户手势里发生——开自动朗读时用一条空播报热身 */
function ttsWarm() {
  if (!window.speechSynthesis) return
  try { const u = new SpeechSynthesisUtterance(' '); speechSynthesis.cancel(); speechSynthesis.speak(u) } catch (e) {}
}

/* ---- 排队/插话 chip 条（输入框上方固定，点按出操作单） ---- */
function renderQueueStrip(s) {
  const strip = $('#q-strip')
  if (!strip) return
  strip.textContent = ''
  const items = (s.queue || []).filter((q) => {
    if (s._steeredIds && s._steeredIds.has(q.id)) return false   // 已插话的条目：宿主旧帧再广播也不让 chip 复现（防二次插话幽灵）
    const rid = q.message && q.message.source && (q.message.source.requestId || q.message.source.rpcId)
    if (rid && s.items.some((x) => x.kind === 'user' && x.rpcId === rid)) return false  // rpcId 匹配的乐观气泡已显示
    // 修复：队列广播的 source 是空对象（无 requestId），按文本兜底去重——
    // 否则同一条消息既有乐观气泡又挂 chip，被领取后观感就是「chip 不消失」
    const text = textOf(q.message && q.message.content)
    if (!rid && text && s.items.some((x) => x.kind === 'user' && (x.pending || x.sent) && x.text === text)) return false
    return true
  })
  strip.classList.toggle('show', items.length > 0)
  let qi = 0
  for (const q of items) {
    qi++
    const content = (q.message && q.message.content) || []
    const text = textOf(content)
    const nImg = content.filter((b) => b && b.type === 'image').length
    // 无文本且有图片也要有代表（修复：纯图片的排队消息此前对话流和 chip 两头都不显示，
    // 直到本轮结束才「凭空出现」，用户会以为截图没发出去）
    const label = text.trim() ? text : (nImg ? '图片 × ' + nImg : '')
    if (!label) continue
    const chip = el('button', 'q-chip' + (q.placement === 'steering' ? ' steer' : ''))
    chip.type = 'button'
    const dot = el('span', 'q-dot')
    const tag = el('span', 'q-tag', q.placement === 'steering' ? '插话' : '排队 #' + qi)
    const tx = el('span', 'q-text', label)
    chip.append(dot, tag, tx)
    onTap(chip, () => {
      // 子会话的 inbox 没有暴露 edit/steer/remove 的宿主接口：只显示“还在排队”，不弹出会失败的操作单
      if (s.subagent) { toast('这条消息正在排队，子会话里不能修改；等它被领取即可', true); return }
      openQSheet(s, q)
    })  // 排队 chip 也在输入区：同樣走 touchend 派发
    strip.appendChild(chip)
  }
}
/* 读 contenteditable 的真实文本：编辑时浏览器用 <br>/<div> 表示换行，textContent 会把换行吞掉 */
function editableText(node) {
  if (!node) return ''
  let t = ''
  try { if (typeof node.innerText === 'string') t = node.innerText } catch (e) { t = '' }
  if (!t) t = node.textContent || ''
  return t.replace(/\u00a0/g, ' ').trim()
}
/* 排队操作单：编辑 / 立即插话 / 删除 */
function openQSheet(s, q) {
  vibrate(8)
  const ov = $('#q-ov'), sheet = $('#q-sheet'), box = $('#q-edit-box'), body = $('#q-body')
  const text = textOf(q.message && q.message.content)
  $('#q-a-steer').style.display = q.placement === 'steering' ? 'none' : 'flex'
  box.classList.remove('show')
  $('#q-save').classList.remove('show')
  sheet.classList.remove('editing')
  box.textContent = text
  if (body) body.scrollTop = 0
  const sid = s.id, itemId = q.id
  $('#q-a-edit').onclick = () => {
    vibrate(8)
    box.classList.add('show')
    $('#q-save').classList.add('show')
    sheet.classList.add('editing')  // 编辑长文本：单子放高，正文区自己滚，全文都能选到
    box.focus()
  }
  $('#q-save').onclick = async () => {
    const newText = editableText(box)
    if (!newText) { toast('内容不能为空', true); return }
    vibrate(8)
    try {
      await rpc('session/updateQueue', { request: { sessionId: sid, itemId, action: { kind: 'edit', content: [{ type: 'text', text: newText }] } } })
      toast('已更新排队内容 ✓')
      closeQSheet()
    } catch (e) { toast('更新失败：' + e.message, true) }
  }
  $('#q-a-steer').onclick = async () => {
    vibrate(8)
    try {
      await rpc('session/updateQueue', { request: { sessionId: sid, itemId, action: { kind: 'steer' } } })
      s._steeredIds = s._steeredIds || new Set()
      s._steeredIds.add(itemId)   // 宿主队列帧有延迟，可能把已插话的条目再广播回来（chip 复现→二次插话→幽灵回显）；本地永久屏蔽
      // 乐观上屏（桌面同款语义）：宿主要等 agent 消费才产生 user/message 事件，
      // 在此之前 chip 就该消失、消息就该出现在对话流里，等到持久事件再就地转正
      const qi = (s.queue || []).findIndex((x) => x.id === itemId)
      // 竞态兜底：inbox 投影（或 agent 直接领取）可能先于本 RPC 回包把条目移出 s.queue——
      // 此时绝不能拿空 content 上屏，否则留下一条没有 rpcId、永远转不了正的「插话中…」空气泡
      const qm = qi >= 0 ? s.queue[qi] : q
      if (qi >= 0) s.queue.splice(qi, 1)
      const content = (qm && qm.message && qm.message.content) || []
      const text = textOf(content)
      const images = imageBlocksOf(content)
      if (!text && !images.length) {   // 拿不到原文：只收队列条，不发空回显（等持久事件自己落流）
        toast('已转为插话 ⚡')
        closeQSheet()
        renderQueueStrip(s)
        return
      }
      // 防幽灵：同一文本若已落地（事件先到）或已有待转正回显（重复点插话），不再回显第二次
      const t24 = (text || '').slice(0, 24)
      if (t24 && s.items.some((x) => x.kind === 'user' && (x.text || '').slice(0, 24) === t24)) {
        toast('已转为插话 ⚡')
        closeQSheet()
        renderQueueStrip(s)
        return
      }
      const src = qm && qm.message && qm.message.source
      const rid = src && (src.requestId || src.rpcId) || null   // 与持久事件的 source.rpcId 同值：到了就地转正（现成去重逻辑）
      s.items.push({ kind: 'user', text, images: images.length ? images : null, time: Date.now(), pending: true, steering: true, steerEcho: true, rpcId: rid })
      toast('已转为插话 ⚡')
      closeQSheet()
      if (S.current === sid) { renderChat(s, true); renderQueueStrip(s) } else renderQueueStrip(s)
    } catch (e) { toast('转换失败：' + e.message, true) }
  }
  $('#q-a-del').onclick = async () => {
    vibrate(8)
    try {
      await rpc('session/updateQueue', { request: { sessionId: sid, itemId, action: { kind: 'remove' } } })
      toast('已删除排队 🗑')
      closeQSheet()
    } catch (e) { toast('删除失败：' + e.message, true) }
  }
  ovSet('q-ov', true); sheet.classList.add('open')
}
function closeQSheet() {
  blurInside($('#q-sheet'))
  ovSet('q-ov', false)
  $('#q-sheet').classList.remove('open')
}
/* 关单子时把键盘收走：焦点留在已关闭的编辑框上会让 iOS 键盘挂在屏幕上 */
function blurInside(root) {
  const a = document.activeElement
  if (root && a && a !== document.body && typeof a.blur === 'function' && root.contains(a)) a.blur()
}
/* 运行中发送模式：默认排队（与桌面一致），长按发送=本次反向 */
function busyEnter() {
  try { return localStorage.getItem('dshm-busy-enter') === 'steer' ? 'steer' : 'queue' } catch (e) { return 'queue' }
}
function setBusyEnter(v) {
  try { localStorage.setItem('dshm-busy-enter', v) } catch (e) {}
  if (S.current) refreshChatChrome(sess(S.current))
}
/* ===== 「这是怎么工作的」hi-fi 原型：故事页（真实数据）+ 自己的会话 + 导演视角回放 ===== */
const HOW = { view: 'story', slide: 0, ctx: null, anCache: new Map(), timer: null }
/* —— 数据分析：把会话事件日志折成「每轮圈数/文件/命令/时长」—— */
async function howAnalyze(sid) {
  if (HOW.anCache.has(sid)) return HOW.anCache.get(sid)
  const p = howAnalyzeStart(sid)
  HOW.anCache.set(sid, p)
  return p
}
function howAnalyzeStart(sid) {
  return (async () => {
    const list = await rpc('session/list', { _request: { limit: 60 } })
    const it = (list.items || []).find((x) => x.sessionId === sid && !x.archived && x.origin !== 'subagent')
    const asOf = (it && it.projections && it.projections.asOfSeq) || 0
    const vals = (it && it.projections && it.projections.values) || {}
    const pg = await rpc('session/page', { request: { address: { kind: 'session', sessionId: sid }, throughSeq: asOf, maxMessages: 900 } })
    const recs = (pg.records || []).map((r) => r.event || r).filter(Boolean)
    const textOf = (c) => (c || []).map((b) => b.text || '').join('')
    const users = recs.filter((e) => e.type === 'user/message' && e.data && e.data.source && e.data.source.kind === 'user')
    const turns = []
    let cur = null
    for (const e of recs) {
      if (e.type === 'turn/start') cur = { start: e.seq, t0: e.time, steps: 0, tools: 0, files: new Set(), bash: 0, thinkChars: 0, userText: '' }
      if (!cur) continue
      if (e.type === 'step/start') cur.steps++
      if (e.type === 'tool/call') {
        cur.tools++
        let args = {}; try { args = JSON.parse(e.data.arguments || '{}') } catch (err) {}
        const fp = String(args.file_path || args.path || '')
        if (e.data.name === 'bash') cur.bash++
        else if (fp) cur.files.add(fp.split('/').pop())
      }
      if (e.type === 'assistant/message') {
        const c = (e.data && (e.data.message ? e.data.message.content : e.data.content)) || []
        cur.thinkChars += c.filter((b) => b.type === 'reasoning' || b.type === 'thinking').map((b) => b.text || '').join('').length
      }
      if (e.type === 'turn/end') { cur.end = e.seq; cur.t1 = e.time; turns.push(cur); cur = null }
    }
    for (const t of turns) { const u = users.find((x) => x.seq >= t.start - 4 && x.seq < (t.end || 1e9)); if (u) t.userText = textOf(u.data.content).replace(/\n+/g, ' ').slice(0, 60) }
    const done = turns.filter((t) => t.end)
    done.sort((a, b) => b.steps - a.steps)
    const best = done[0] || null
    const cp = vals.contextPressure || {}
    const out = {
      sid, title: String(vals.title || '未命名会话'), asOf,
      best, totalTurns: done.length, totalSteps: done.reduce((a, t) => a + t.steps, 0),
      totalTools: done.reduce((a, t) => a + t.tools, 0),
      ctxPct: cp.contextWindow ? Math.round(cp.pressureTokens / cp.contextWindow * 100) : null,
      recs,
    }
    return out
  })().catch((e) => ({ sid, error: e.message }))
}
/* —— 转圈环组件 —— */
function howRing(size, fs) {
  const wrap = el('div', 'how-ring')
  wrap.style.width = wrap.style.height = size + 'px'
  const r = size * 0.19
  const C = 2 * Math.PI * r
  wrap.innerHTML = '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="' + r + '" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="' + (size / 26) + '"/><circle class="how-ring-arc" cx="50" cy="50" r="' + r + '" fill="none" stroke="var(--accent)" stroke-width="' + (size / 26) + '" stroke-linecap="round" stroke-dasharray="' + (C * 0.72) + ' ' + C + '"/></svg>'
  const st = [['想', '50%', '6%'], ['做', '94%', '50%'], ['看', '50%', '94%'], ['再想', '6%', '50%']]
  const sts = []
  for (const [nm, l, t] of st) {
    const d = el('div', 'how-stn')
    d.style.left = l; d.style.top = t
    d.style.fontSize = Math.round(size / 16) + 'px'
    d.style.width = d.style.height = Math.round(size / 4.6) + 'px'
    d.style.margin = Math.round(-size / 9.2) + 'px'
    d.textContent = nm
    wrap.appendChild(d); sts.push(d)
  }
  const ct = el('div', 'how-ring-ct')
  ct.style.fontSize = (fs || Math.round(size / 6)) + 'px'
  wrap.appendChild(ct)
  return { el: wrap, sts, ct, setPhase: (i) => sts.forEach((x, j) => x.classList.toggle('lit', j === i % 4)), setCount: (n, sub) => { ct.innerHTML = n + '<small>' + (sub || ' 圈') + '</small>' } }
}
/* —— 主入口 —— */
function openHowItWorks(s) {
  howClose()
  HOW.view = 'story'; HOW.slide = 0
  const ov = el('div')
  ov.id = 'how-ov'
  ov.innerHTML = '<div class="how-head"><button class="how-back" id="how-back" type="button" style="display:none">‹ 返回</button><span class="how-dots" id="how-dots"></span><button class="how-x" id="how-x" type="button">✕</button></div><div class="how-body" id="how-body"></div>'
  document.body.appendChild(ov)
  $('#how-x').onclick = () => howClose()
  $('#how-back').onclick = () => { if (HOW.view === 'replay' || HOW.view === 'dialogue') howShowBreakdown(HOW.ctx.an.sid); else if (HOW.view === 'breakdown' || HOW.view === 'picker') howStoryView(); }
  HOW.ctx = { s }
  howBuildStory(s)
  document.documentElement.style.overflow = 'hidden'
  // 异步补真实数字（当前会话最近一轮）
  howAnalyze(s.id).then((an) => {
    HOW.ctx.an = an
    howFillReal(an)
  })
}
function howClose() {
  if (HOW.timer) { clearInterval(HOW.timer); HOW.timer = null }
  const ov = $('#how-ov')
  if (ov) ov.remove()
  document.documentElement.style.overflow = ''
}
function howStoryView() {
  HOW.view = 'story'
  $('#how-back').style.display = 'none'
  howBuildStory(HOW.ctx.s, HOW.ctx.an)
}
function howDotsRender(n, i) {
  const d = $('#how-dots')
  if (!d) return
  d.textContent = ''
  for (let k = 0; k < n; k++) d.appendChild(el('i', k === i ? 'on' : ''))
}
/* —— 五屏故事 —— */
function howBuildStory(s, an) {
  const body = $('#how-body')
  if (!body) return
  body.textContent = ''
  const lastUser = [...(s.items || [])].reverse().find((x) => x.kind === 'user' && x.text)
  const ut = (lastUser && lastUser.text || '帮我看看这个项目…').replace(/\n+/g, ' ').slice(0, 40)
  const best = an && !an.error && an.best
  const steps = best ? best.steps : 7
  const files = best ? best.files.size : 5
  const bash = best ? best.bash : 2
  const thinkS = best ? Math.max(3, Math.round((best.t1 - best.t0) / 1000 * 0.2)) : 26
  const ctxPct = an && !an.error && an.ctxPct != null ? an.ctxPct : 42
  const track = el('div', 'how-track')
  const slide = (html) => { const sl = el('section', 'how-slide'); sl.innerHTML = html; return sl }
  track.appendChild(slide(
    '<div class="how-big">你看到的<br>只是一条回复</div>' +
    '<div class="how-bub u">' + howEsc(ut) + '</div>' +
    '<div class="how-vs">' +
    '<div class="how-vs-t">背后实际发生的</div>' +
    '<div class="fx r1"><span>🧠</span>先转了 <b data-how="steps">' + steps + '</b> 圈：想→做→看→再想</div>' +
    '<div class="fx r2"><span>📄</span>翻了 <b data-how="files">' + files + '</b> 个文件</div>' +
    '<div class="fx r3"><span>⌨️</span>跑了 <b data-how="bash">' + bash + '</b> 条命令</div>' +
    '<div class="fx r4 how-last"><span>💬</span>最后才写下你看到的这段话</div>' +
    '</div><div class="how-hint">数字来自你这条会话的真实日志 · 右滑继续 →</div>'))
  track.appendChild(slide(
    '<div class="how-big">电话那头的专家<br>很聪明，但看不见</div>' +
    '<div class="how-cloud fx c1">🧠<i>只会想 · 只会说</i></div>' +
    '<div class="how-wire fx c2"></div>' +
    '<div class="how-tel fx c2">☎️</div>' +
    '<div class="how-senses">' +
    '<div class="fx c3">👁<b>✕</b><span>看不见你的电脑</span></div>' +
    '<div class="fx c4">✋<b>✕</b><span>摸不到你的文件</span></div>' +
    '<div class="fx c5">🏃<b>✕</b><span>不能自己动手</span></div></div>' +
    '<div class="how-desc fx c6">它像电话里的专家：只能听你说、只能开口答。<br>其余一切，得有人替它做。</div>'))
  track.appendChild(slide(
    '<div class="how-big">Harness 替它动手</div>' +
    '<div class="how-chat">' +
    '<div class="fx c1 how-m l"><span class="who">专家</span>「帮我<b>翻一下</b>那个文件」</div>' +
    '<div class="fx c2 how-m r"><span class="who me">Harness</span>好，<b>正在翻看</b> · 念给它听</div>' +
    '<div class="fx c3 how-m l"><span class="who">专家</span>「<b>跑一下</b>看看结果」</div>' +
    '<div class="fx c4 how-m r"><span class="who me">Harness</span>好，<b>执行完毕</b> · 全部通过</div>' +
    '<div class="fx c5 how-m l"><span class="who">专家</span>「行了，我来总结」</div>' +
    '</div><div class="how-desc fx c6">你界面里的每张工具卡片，就是右边这些「好，正在…」</div>'))
  const ring4 = howRing(210, 34)
  const s4 = slide(
    '<div class="how-big">你的一条消息<br>实际转了 <span data-how="steps2">' + steps + '</span> 圈</div>')
  ring4.el.classList.add('fx', 'c2')
  ring4.setCount(steps)
  s4.appendChild(ring4.el)
  HOW.ring4 = ring4
  s4.appendChild(el('div', 'how-desc fx c3', '不是一问一答——是想→做→看→再想，\n直到它说「我可以汇报了」。'))
  track.appendChild(s4)
  track.appendChild(slide(
    '<div class="how-big">每说一句<br>案卷就厚一分</div>' +
    '<div class="how-stack fx c2"><i class="on"></i><i class="on"></i><i class="on"></i><i class="on"></i><i class="on"></i><i></i><i></i><i></i></div>' +
    '<div class="how-press fx c3"><div class="lbl"><span>这条会话的案卷厚度（上下文）</span><span data-how="ctx">' + ctxPct + '%</span></div><div class="pbar"><i style="width:' + ctxPct + '%"></i></div></div>' +
    '<div class="how-desc fx c4">太厚会自动做摘要再继续——<br>这也是长对话偶尔「忘事」的原因。</div>' +
    '<button class="how-cta fx c5" type="button">看看你自己最近的对话 →</button>'))
  body.appendChild(track)
  howDotsRender(5, 0)
  // 滑动 → 圆点/页码
  const dots = $('#how-dots')
  track.addEventListener('scroll', () => {
    const i = Math.round(track.scrollLeft / track.clientWidth)
    if (i !== HOW.slide) { HOW.slide = i; howDotsRender(5, i); vibrate(4) }
  }, { passive: true })
  // 第 4 屏：环转起来
  let ph = 0
  if (HOW.timer) clearInterval(HOW.timer)
  HOW.timer = setInterval(() => { if (HOW.ring4) { ph = (ph + 1) % 400; HOW.ring4.setPhase(Math.floor(ph / 60)) } }, 120)
  // 第 5 屏 CTA
  const cta = track.querySelector('.how-cta')
  if (cta) cta.onclick = () => { vibrate(8); howShowPicker() }
  if (an) howFillReal(an)
}
function howFillReal(an) {
  if (!an || an.error) return
  const b = an.best
  if (!b) return
  const set = (k, v) => { const n = document.querySelector('[data-how="' + k + '"]'); if (n) n.textContent = v }
  set('steps', b.steps); set('steps2', b.steps); set('files', b.files.size); set('bash', b.bash)
  if (an.ctxPct != null) set('ctx', an.ctxPct + '%')
  if (HOW.ring4) HOW.ring4.setCount(b.steps)
}
function howEsc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
/* —— 挑一条自己的会话 —— */
async function howShowPicker() {
  HOW.view = 'picker'
  $('#how-back').style.display = ''
  const body = $('#how-body')
  body.textContent = ''
  body.appendChild(el('div', 'how-big', '挑一条你自己的对话'))
  body.appendChild(el('div', 'how-desc', '下面是你最近的会话，点开看它的「幕后」'))
  const listEl = el('div', 'how-list')
  body.appendChild(listEl)
  try {
    const list = await rpc('session/list', { _request: { limit: 40 } })
    const items = (list.items || []).filter((x) => !x.archived && x.origin !== 'subagent' && (x.projections && x.projections.asOfSeq || 0) > 60).slice(0, 6)
    if (!items.length) { listEl.appendChild(el('div', 'how-desc', '没找到足够长的会话')); return }
    for (const it of items) {
      const vals = (it.projections && it.projections.values) || {}
      const row = btnize(el('div', 'how-srow'))
      row.appendChild(el('div', 'how-st', String(vals.title || '未命名会话').slice(0, 26)))
      row.appendChild(el('div', 'how-sd', (it.projections.asOfSeq || 0) + ' 条事件 · 读取中…'))
      row.onclick = async () => { vibrate(8); row.querySelector('.how-sd').textContent = '分析中…'; howShowBreakdown(it.sessionId) }
      listEl.appendChild(row)
    }
  } catch (e) { listEl.appendChild(el('div', 'how-desc', '读取失败：' + e.message)) }
}
/* —— 单会话拆解 —— */
async function howShowBreakdown(sid) {
  HOW.view = 'breakdown'
  $('#how-back').style.display = ''
  const body = $('#how-body')
  body.textContent = ''
  body.appendChild(el('div', 'how-big', '正在分析…'))
  const an = await howAnalyze(sid)
  HOW.ctx = HOW.ctx || {}
  HOW.ctx.an = an
  body.textContent = ''
  if (an.error || !an.best) { body.appendChild(el('div', 'how-desc', an.error || '这条会话还没有完成的轮')); return }
  const b = an.best
  const fmtDur = (ms) => { const s2 = Math.round(ms / 1000); if (s2 >= 3600) return (s2 / 3600).toFixed(1) + ' 小时'; if (s2 >= 60) return Math.round(s2 / 60) + ' 分钟'; return s2 + ' 秒' }
  body.appendChild(el('div', 'how-big', howEsc(an.title.slice(0, 16))))
  body.appendChild(el('div', 'how-bub u', howEsc(b.userText || '（一条消息）')))
  const vs = el('div', 'how-vs')
  vs.innerHTML =
    '<div class="fx r1"><span>🧠</span>转了 <b>' + b.steps + '</b> 圈（想→做→看→再想）</div>' +
    '<div class="fx r2"><span>📄</span>翻了 <b>' + b.files.size + '</b> 个文件' + (b.files.size ? '（' + [...b.files].slice(0, 3).join('、') + (b.files.size > 3 ? '…' : '') + '）' : '') + '</div>' +
    '<div class="fx r3"><span>⌨️</span>跑了 <b>' + b.bash + '</b> 条命令，共 <b>' + fmtDur(b.t1 - b.t0) + '</b></div>' +
    '<div class="fx r4 how-last"><span>💬</span>最后写下你看到的回复</div>'
  body.appendChild(vs)
  const ring = howRing(180, 30)
  ring.setCount(b.steps)
  body.appendChild(ring.el)
  const meta = el('div', 'how-desc', '全会话共 ' + an.totalTurns + ' 轮对话 · 累计 ' + an.totalSteps + ' 圈 · ' + an.totalTools + ' 次动手' + (an.ctxPct != null ? ' · 案卷 ' + an.ctxPct + '%' : ''))
  body.appendChild(meta)
  const btn = el('button', 'how-cta', '▶ 导演视角：回放这一轮')
  btn.type = 'button'
  btn.onclick = () => howReplay(an)
  body.appendChild(btn)
  const btn2 = el('button', 'how-cta ghost', '📞 电话记录：一轮轮看它俩说了什么')
  btn2.type = 'button'
  btn2.onclick = () => howDialogue(an)
  body.appendChild(btn2)
}
/* —— 电话记录：逐轮还原 Harness(input) ↔ 模型(output) —— */
function howToolResultText(e) {
  const c = (e.data && e.data.message && e.data.message.content) || []
  for (const blk of c) {
    if (blk && blk.type === 'tool-result' && Array.isArray(blk.content)) {
      return blk.content.map((x) => x.text || '').join('').trim()
    }
  }
  return null
}
function howPlainText(c) { return (c || []).map((b) => b.text || '').join('') }
function howDetails(summary, full, mono) {
  const d = el('details', 'how-det' + (mono ? ' mono' : ''))
  const sm = el('summary', null, summary)
  const pre = el('pre', null, full)
  d.append(sm, pre)
  return d
}
function howDialogue(an) {
  HOW.view = 'dialogue'
  $('#how-back').style.display = ''
  const body = $('#how-body')
  body.textContent = ''
  const b = an.best
  const recs = (an.recs || []).filter((e) => e.seq >= b.start - 6 && e.seq <= b.end)
  const inTurn = (e) => e.seq >= b.start   // 前移 6 个事件只为接住 turn 开始前的用户消息；step 计数只认轮内
  // 分轮：step/start 开一通新电话；两通之间落地的 tool/result / 用户补充 / 摘要 → 下一通要「念给它听」的新内容
  const rounds = []
  let cur = null, pendingNew = [], n = 0, firstUser = ''
  for (const e of recs) {
    if (e.type === 'step/start' && inTurn(e)) {
      n++
      cur = { n, news: pendingNew, thinks: 0, thinkTxt: '', calls: [], says: [] }
      pendingNew = []
      rounds.push(cur)
      continue
    }
    if (e.type === 'step/end') { cur = null; continue }
    if (!cur) {
      if (e.type === 'tool/result') {
        const t = howToolResultText(e)
        if (t != null) pendingNew.push({ ic: '📄', pv: '执行结果（' + t.length + ' 字）', full: t.slice(0, 1200) })
      } else if (e.type === 'user/message' && e.data && e.data.source && e.data.source.kind === 'user') {
        const t = howPlainText(e.data.content).replace(/\n+/g, ' ').trim()
        if (t) { pendingNew.push({ ic: '🙋', pv: '用户插话：「' + t.slice(0, 40) + (t.length > 40 ? '…' : '') + '」', full: t }); if (!firstUser) firstUser = t }
      } else if (e.type && e.type.indexOf('compaction/') === 0) {
        pendingNew.push({ ic: '📦', pv: '案卷太厚，做了一次摘要（压缩后重念）', full: '' })
      }
      continue
    }
    if (e.type === 'assistant/message') {
      const c = (e.data && (e.data.message ? e.data.message.content : e.data.content)) || []
      const rs = c.filter((x) => x.type === 'reasoning' || x.type === 'thinking').map((x) => x.text || '').join('')
      if (rs) { cur.thinks += rs.length; cur.thinkTxt = (cur.thinkTxt ? cur.thinkTxt + '\n' : '') + rs }
      const tx = c.filter((x) => x.type === 'text').map((x) => x.text || '').join('')
      if (tx.trim()) cur.says.push(tx)
    }
    if (e.type === 'tool/call') {
      let args = {}; try { args = JSON.parse(e.data.arguments || '{}') } catch (err) {}
      cur.calls.push({ name: e.data.name, args })
    }
  }
  if (!firstUser) firstUser = b.userText || '（新任务）'
  body.appendChild(el('div', 'how-big', '电话记录'))
  body.appendChild(el('div', 'how-desc', '🧠 专家（模型）：只有脑子、耳朵、嘴——会想、会听、会说，自己动不了手。\n🤖 助理（Harness）：有手有脚有眼睛——替它翻文件、跑命令，再把结果念给它听。\n\n每一通电话 = 一轮 input / output。点任何一条可展开真实内容。'))
  body.appendChild(el('div', 'how-dlgmeta', '这一轮共 ' + rounds.length + ' 通电话'))
  const list = el('div', 'how-dlg')
  for (const r of rounds) {
    const div = el('div', 'how-dlg-div', '☎️ 第 ' + r.n + ' 通')
    list.appendChild(div)
    // —— 助理的嘴：input（念给它听）——
    const lb = el('div', 'how-dlg-b l')
    lb.appendChild(el('div', 'who', '🤖 助理念给它听（input）'))
    if (r.n === 1) {
      lb.appendChild(el('div', 'ln', '规则手册 + 工具清单（它能请你做的一切）'))
      lb.appendChild(el('div', 'ln', '用户的新消息'))
      lb.appendChild(howDetails('🙋「' + firstUser.slice(0, 36) + (firstUser.length > 36 ? '…' : '') + '」', firstUser, false))
    } else {
      lb.appendChild(el('div', 'ln', '把到目前为止的案卷从头念一遍' + (r.news.length ? '，新增 ' + r.news.length + ' 页：' : '（本轮没有新内容）')))
    }
    for (const nw of r.news) {
      if (nw.full) lb.appendChild(howDetails(nw.ic + ' ' + nw.pv, nw.full, nw.ic === '📄'))
      else lb.appendChild(el('div', 'ln', nw.ic + ' ' + nw.pv))
    }
    list.appendChild(lb)
    // —— 专家的嘴：output ——
    const rb = el('div', 'how-dlg-b r')
    rb.appendChild(el('div', 'who', '🧠 专家回答（output）'))
    if (r.thinks) rb.appendChild(howDetails('💭 先沉吟了 ' + (r.thinks > 999 ? Math.round(r.thinks / 100) / 10 + ' 千' : r.thinks) + ' 字', (r.thinkTxt || '').slice(0, 2500) + (r.thinkTxt.length > 2500 ? '\n…（太长已截断）' : ''), false))
    for (const c2 of r.calls) {
      const cmd = c2.args.command || c2.args.file_path || c2.args.path || c2.args.pattern || ''
      const pv = howToolLabel(c2.name, c2.args)[1]
      rb.appendChild(howDetails('👄「' + pv + (cmd ? '：' + String(cmd).slice(0, 30) : '') + '」', c2.name + ' ' + JSON.stringify(c2.args, null, 1), true))
    }
    for (const tx of r.says) {
      rb.appendChild(howDetails('👄 汇报：「' + tx.replace(/\n+/g, ' ').slice(0, 36) + (tx.length > 36 ? '…' : '') + '」', tx.slice(0, 2500), false))
    }
    if (!r.thinks && !r.calls.length && !r.says.length) rb.appendChild(el('div', 'ln', '（这一通没说话就挂了）'))
    list.appendChild(rb)
  }
  body.appendChild(list)
}
/* —— 导演视角回放（真实事件加速重演）—— */
function howToolLabel(name, args) {
  const f = String(args.file_path || args.path || '').split('/').pop()
  const m = {
    bash: ['⌨️', '跑命令' + (args.command ? ' ' + String(args.command).slice(0, 18) : '')],
    read: ['📄', '翻看 ' + (f || '文件')],
    write: ['✏️', '写 ' + (f || '文件')],
    edit: ['✏️', '改 ' + (f || '文件')],
    grep: ['🔍', '搜代码'],
    glob: ['🗂', '找文件'],
    todo_write: ['📋', '更新任务清单'],
    web_search: ['🌐', '搜网页'],
    web_fetch: ['🌐', '读网页'],
  }
  return m[name] || ['🔧', name]
}
function howReplay(an) {
  HOW.view = 'replay'
  $('#how-back').style.display = ''
  const body = $('#how-body')
  body.textContent = ''
  const b = an.best
  const recs = (an.recs || []).filter((e) => e.seq >= b.start && e.seq <= b.end)
  const evs = []
  for (const e of recs) {
    if (e.type === 'step/start') { evs.push({ t: e.time, ph: 0, kind: 'step' }) }
    else if (e.type === 'assistant/chunk') {
      const c = (e.data && e.data.chunk) || {}
      if (c.type === 'reasoning-delta' || c.type === 'thinking-delta') { evs.push({ t: e.time, ph: 0, kind: 'think', n: (c.text || '').length }) }
      else if (c.type === 'text-delta') { evs.push({ t: e.time, ph: 2, kind: 'text' }) }
    }
    else if (e.type === 'tool/call') { let args = {}; try { args = JSON.parse(e.data.arguments || '{}') } catch (err) {} const [ic, lb] = howToolLabel(e.data.name, args); evs.push({ t: e.time, ph: 1, kind: 'tool', ic, lb }) }
    else if (e.type === 'assistant/message') {
      const c = (e.data && (e.data.message ? e.data.message.content : e.data.content)) || []
      const rl = c.filter((x) => x.type === 'reasoning' || x.type === 'thinking').map((x) => x.text || '').join('').length
      evs.push({ t: e.time, ph: 2, kind: 'say', rlen: rl })
    }
  }
  if (!evs.length) { body.appendChild(el('div', 'how-desc', '这一轮没有可回放的事件')); return }
  const t0 = evs[0].t, t1 = evs[evs.length - 1].t
  const span = Math.max(6000, Math.min(14000, (t1 - t0) * 0.004))   // 加速重演：整轮压到 6–14 秒
  body.appendChild(el('div', 'how-big', '导演视角 · 回放'))
  const head = el('div', 'how-drcnt', '×' + Math.max(1, Math.round((t1 - t0) / 1000 / (span / 1000))) + ' 速度')
  body.appendChild(head)
  const ring = howRing(168, 30)
  ring.el.classList.add('how-ring-sm')
  const feed = el('div', 'how-feed')
  const wrap = el('div', 'how-drwrap')
  wrap.append(ring.el, feed)
  body.appendChild(wrap)
  const stats = el('div', 'how-drstats')
  stats.innerHTML = '<span>第 <b id="how-n">0</b> 圈</span><span>动手 <b id="how-t">0</b> 次</span><span>思考 <b id="how-w">0</b> 字</span>'
  body.appendChild(stats)
  let i = 0, nC = 0, nT = 0, nW = 0
  const start = performance.now()
  const tick = () => {
    const now = t0 + (performance.now() - start) / span * (t1 - t0)
    while (i < evs.length && evs[i].t <= now) {
      const ev = evs[i++]
      ring.setPhase(ev.ph)
      if (ev.kind === 'step') { nC++; const n2 = $('#how-n'); if (n2) n2.textContent = nC; ring.setCount(nC) }
      if (ev.kind === 'tool') { nT++; const t2 = $('#how-t'); if (t2) t2.textContent = nT; const row = el('div', 'how-frow now', ev.ic + ' ' + ev.lb); feed.appendChild(row); feed.scrollTop = feed.scrollHeight }
      if (ev.kind === 'think') { nW += ev.n; const w2 = $('#how-w'); if (w2) w2.textContent = nW > 999 ? Math.round(nW / 100) / 10 + '千' : nW }
      if (ev.kind === 'say') {
        nW += ev.rlen || 0
        const w2 = $('#how-w'); if (w2) w2.textContent = nW > 999 ? Math.round(nW / 100) / 10 + '千' : nW
        const row = el('div', 'how-frow say', '💬 写下一段回复'); feed.appendChild(row); feed.scrollTop = feed.scrollHeight
      }
    }
    if (i < evs.length) HOW.raf = requestAnimationFrame(tick)
    else { ring.setPhase(4); const done2 = el('div', 'how-frow done2', '✓ 本轮结束，向你汇报'); feed.appendChild(done2); feed.scrollTop = feed.scrollHeight }
  }
  HOW.raf = requestAnimationFrame(tick)
}

/* #/proto —— Harness 可视化原型（评审用：无任何入口，不影响现有界面；评审通过后做成 ⋯ 里的正式功能） */
const PROTO_STYLE = "\n:root {\n  --bg:#0b0e14; --bg-elev:#12161f; --bg-card:#171c28; --bg-card-2:#1d2331;\n  --line:rgba(255,255,255,.08); --text:#e8ebf1; --text-2:#9aa3b2; --text-3:#7d8590;\n  --accent:#3b82f6; --accent-soft:rgba(59,130,246,.16); --accent-fill:#2563eb;\n  --green:#34c759; --orange:#ff9f0a; --red:#ff453a; --purple:#bf5af2; --info:#6aa6ff;\n  --font:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"PingFang SC\",\"Helvetica Neue\",sans-serif;\n  --mono:ui-monospace,\"SF Mono\",Menlo,monospace;\n}\n* { box-sizing:border-box; margin:0; padding:0; }\nbody { background:#07090d; font-family:var(--font); color:var(--text); padding:36px 40px 60px; }\n.board { max-width:1720px; margin:0 auto; }\nh1 { font-size:26px; margin-bottom:6px; }\n.sub { color:var(--text-3); font-size:14px; margin-bottom:34px; }\n.sec { margin-bottom:44px; }\n.sec-title { font-size:17px; font-weight:700; margin-bottom:4px; }\n.sec-sub { font-size:13px; color:var(--text-3); margin-bottom:20px; }\n.row { display:flex; gap:28px; flex-wrap:wrap; align-items:flex-start; }\n.cell { display:flex; flex-direction:column; gap:12px; }\n.cap { font-size:13px; color:var(--text-2); line-height:1.6; max-width:300px; }\n.cap b { color:var(--text); }\n.cap .tag { display:inline-block; font-size:11px; color:var(--accent); background:var(--accent-soft); border-radius:5px; padding:1px 7px; margin-bottom:4px; }\n/* 手机框 */\n.phone { width:300px; height:630px; background:var(--bg); border:1px solid var(--line); border-radius:34px; overflow:hidden; position:relative; flex:none; box-shadow:0 18px 50px rgba(0,0,0,.5); }\n.notch { position:absolute; top:8px; left:50%; transform:translateX(-50%); width:88px; height:22px; background:#000; border-radius:11px; z-index:9; }\n.statusbar { height:40px; display:flex; align-items:flex-end; justify-content:space-between; padding:0 22px 4px; font-size:11px; color:var(--text-2); }\n.screen { position:absolute; inset:40px 0 0; display:flex; flex-direction:column; }\n/* 页头（故事页共用） */\n.story-head { padding:10px 18px 6px; display:flex; align-items:center; gap:8px; }\n.story-head .n { width:22px; height:22px; border-radius:50%; background:var(--accent-soft); color:var(--accent); font-size:12px; font-weight:700; display:flex; align-items:center; justify-content:center; flex:none; }\n.story-head .t { font-size:15px; font-weight:700; }\n.story-body { flex:1; padding:8px 18px 16px; display:flex; flex-direction:column; }\n.story-big { font-size:21px; font-weight:700; line-height:1.45; margin:6px 0 8px; }\n.story-desc { font-size:13px; color:var(--text-2); line-height:1.7; }\n.dots { display:flex; gap:6px; justify-content:center; padding:10px 0 14px; }\n.dots i { width:6px; height:6px; border-radius:3px; background:var(--line); }\n.dots i.on { background:var(--accent); width:16px; }\n/* 通用气泡 */\n.bub-u { align-self:flex-end; max-width:82%; background:var(--accent-fill); color:#fff; border-radius:16px 16px 4px 16px; padding:9px 13px; font-size:13.5px; line-height:1.5; }\n.bub-b { align-self:flex-start; max-width:82%; background:var(--bg-card); border:1px solid var(--line); border-radius:16px 16px 16px 4px; padding:9px 13px; font-size:13.5px; line-height:1.5; color:var(--text); }\n.meta { font-size:10px; color:var(--text-3); margin:2px 10px 0 auto; }\n/* ============ 屏1：你看到的 vs 背后 ============ */\n.vs-wrap { position:relative; margin-top:14px; flex:1; display:flex; flex-direction:column; }\n.vs-behind { flex:1; border:1.5px dashed rgba(59,130,246,.5); border-radius:14px; background:rgba(59,130,246,.05); padding:12px 12px 10px; margin-top:34px; position:relative; }\n.vs-behind::before { content:\"背后实际发生的\"; position:absolute; top:-11px; left:12px; background:var(--bg); padding:0 8px; font-size:11px; color:var(--accent); }\n.vs-row { display:flex; gap:8px; align-items:center; background:var(--bg-card); border:1px solid var(--line); border-radius:10px; padding:7px 10px; margin-bottom:7px; font-size:12px; color:var(--text-2); }\n.vs-row .ic { width:22px; height:22px; border-radius:6px; display:flex; align-items:center; justify-content:center; font-size:12px; flex:none; }\n.vs-tail { text-align:center; color:var(--text-3); font-size:16px; line-height:1; margin:2px 0 6px; }\n/* ============ 屏2：电话里的盲专家 ============ */\n.phone-demo { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0; position:relative; }\n.cloud { width:120px; height:74px; border-radius:40px; background:var(--bg-card-2); border:1px solid var(--line); display:flex; align-items:center; justify-content:center; font-size:30px; position:relative; z-index:2; }\n.cloud::after { content:\"只会想 · 只会说\"; position:absolute; bottom:-20px; left:50%; transform:translateX(-50%); font-size:11px; color:var(--text-3); white-space:nowrap; }\n.wire { width:2px; height:52px; background:linear-gradient(var(--purple), transparent); margin:26px 0 8px; }\n.tel { font-size:46px; }\n.senses { display:flex; gap:14px; margin-top:26px; }\n.sense { text-align:center; font-size:11px; color:var(--text-3); }\n.sense .x { font-size:22px; position:relative; display:block; margin-bottom:4px; }\n.sense .x::after { content:\"✕\"; position:absolute; inset:0; display:flex; align-items:center; justify-content:center; color:var(--red); font-size:22px; font-weight:700; }\n/* ============ 屏3：手和眼 ============ */\n.hands { flex:1; display:flex; flex-direction:column; gap:10px; justify-content:center; }\n.hm { display:flex; gap:10px; }\n.hm .side { width:86px; flex:none; text-align:center; font-size:11px; color:var(--text-3); }\n.hm .side .em { font-size:26px; display:block; margin-bottom:3px; }\n.hm .bub-s { flex:1; background:var(--bg-card); border:1px solid var(--line); border-radius:12px; padding:8px 11px; font-size:12.5px; line-height:1.55; color:var(--text-2); }\n.hm .bub-s b { color:var(--text); }\n.hm .bub-s.do { border-color:rgba(52,199,89,.35); }\n.hm .bub-s.do b { color:var(--green); }\n/* ============ 屏4：循环 ============ */\n.ring-wrap { flex:1; display:flex; align-items:center; justify-content:center; position:relative; }\n.ring { width:212px; height:212px; position:relative; }\n.ring svg { width:100%; height:100%; transform:rotate(-90deg); }\n.stn { position:absolute; width:64px; height:64px; margin:-32px; border-radius:50%; background:var(--bg-card); border:1px solid var(--line); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:1px; font-size:12px; font-weight:600; color:var(--text-2); }\n.stn .em2 { font-size:17px; }\n.stn.lit { border-color:var(--accent); color:#fff; background:rgba(59,130,246,.18); box-shadow:0 0 24px rgba(59,130,246,.35); }\n.ring-ct { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:2px; }\n.ring-ct .k { font-size:11px; color:var(--text-3); }\n.ring-ct .v { font-size:26px; font-weight:800; font-variant-numeric:tabular-nums; }\n.ring-ct .v small { font-size:12px; font-weight:600; color:var(--text-3); }\n/* ============ 屏5：案卷 ============ */\n.papers { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:18px; }\n.stack { position:relative; width:150px; }\n.p { height:15px; background:var(--bg-card-2); border:1px solid var(--line); border-radius:3px; margin-top:-4px; }\n.p.on { background:rgba(191,90,242,.25); border-color:rgba(191,90,242,.4); }\n.pressure { width:86%; }\n.pressure .lbl { display:flex; justify-content:space-between; font-size:11px; color:var(--text-3); margin-bottom:5px; }\n.pbar { height:8px; border-radius:4px; background:var(--bg-card); overflow:hidden; }\n.pbar i { display:block; height:100%; width:68%; border-radius:4px; background:linear-gradient(90deg, var(--accent), var(--orange)); }\n/* ============ 导演视角 ============ */\n.chat-mini { flex:1; overflow:hidden; padding:4px 14px; display:flex; flex-direction:column; gap:9px; }\n.engine-ov { position:absolute; left:0; right:0; bottom:0; background:var(--bg-elev); border-top:1px solid var(--line); border-radius:20px 20px 0 0; padding:12px 16px 14px; box-shadow:0 -14px 40px rgba(0,0,0,.5); }\n.eng-head { display:flex; align-items:center; gap:8px; margin-bottom:8px; }\n.eng-head .dot { width:8px; height:8px; border-radius:50%; background:var(--accent); animation:pulse 1.2s infinite; }\n@keyframes pulse { 0%,100% { opacity:1; transform:scale(1);} 50% { opacity:.4; transform:scale(.7);} }\n.eng-head .tt { font-size:14px; font-weight:700; }\n.eng-head .cnt { margin-left:auto; font-size:12px; color:var(--info); font-variant-numeric:tabular-nums; }\n.eng-body { display:flex; gap:14px; align-items:center; }\n.eng-ring { width:118px; height:118px; position:relative; flex:none; }\n.eng-ring svg { width:100%; height:100%; transform:rotate(-90deg); }\n.eng-acts { flex:1; min-width:0; }\n.eng-act { display:flex; align-items:center; gap:8px; padding:5px 8px; border-radius:9px; font-size:12px; color:var(--text-2); }\n.eng-act.now { background:var(--accent-soft); color:var(--text); }\n.eng-act .st { margin-left:auto; font-size:10.5px; color:var(--text-3); }\n.eng-act.now .st { color:var(--info); }\n.st2 { position:absolute; width:46px; height:46px; margin:-23px; border-radius:50%; background:var(--bg-card); border:1px solid var(--line); display:flex; flex-direction:column; align-items:center; justify-content:center; font-size:10px; color:var(--text-2); }\n.st2 .em2 { font-size:14px; }\n.st2.lit { border-color:var(--accent); color:#fff; background:rgba(59,130,246,.2); }\n/* ============ 人话模式 ============ */\n.toggle-row { display:flex; align-items:center; gap:8px; padding:10px 18px 4px; font-size:13px; color:var(--text-2); }\n.tg { margin-left:auto; width:42px; height:25px; border-radius:13px; background:var(--green); position:relative; }\n.tg::after { content:\"\"; position:absolute; top:2.5px; right:2.5px; width:20px; height:20px; border-radius:10px; background:#fff; }\n.toolcard { background:var(--bg-card); border:1px solid var(--line); border-radius:13px; padding:9px 12px; font-size:12.5px; }\n.toolcard .tc-h { display:flex; align-items:center; gap:7px; color:var(--text); font-weight:600; }\n.toolcard .tc-h .ic { font-size:14px; }\n.toolcard .tc-h .raw { margin-left:auto; font-size:10px; color:var(--text-3); font-family:var(--mono); }\n.toolcard .tc-b { margin-top:5px; color:var(--text-2); font-size:12px; line-height:1.55; }\n.arrow-note { text-align:center; color:var(--text-3); font-size:13px; margin:2px 0; }\n"
const PROTO_HTML = "\n<div class=\"board\">\n  <h1>Harness 可视化 · 原型</h1>\n  <div class=\"sub\">隐喻主线：「电话里的盲专家」— 模型只会想和说，Harness 是它的手和眼。两层呈现：静态故事页（讲一次）+ 导演视角（运行中看）。不占主界面。</div>\n\n  <div class=\"sec\">\n    <div class=\"sec-title\">第一层 · 故事页「一次对话是怎么完成的」</div>\n    <div class=\"sec-sub\">入口：⋯ 菜单底部一行「这是怎么工作的？」· 五屏横滑 · 每屏一句话 + 一个极简图形 · 数字取自当前会话真实数据</div>\n    <div class=\"row\">\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">0</span><span class=\"t\">入口 · 现有界面不动</span></div>\n            <div class=\"story-body\" style=\"padding-top:2px\">\n              <div class=\"story-desc\" style=\"margin-bottom:8px\">⋯ 菜单完全保持原样，只在最底多一行：</div>\n              <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(59,130,246,.15)\">🧠</span>模型</div>\n              <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(52,199,89,.12)\">🛡</span>权限</div>\n              <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(255,159,10,.15)\">📤</span>运行中发送</div>\n              <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(154,163,178,.15)\">📊</span>统计</div>\n              <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(154,163,178,.15)\">📋</span>复制全部对话</div>\n              <div style=\"height:6px\"></div>\n              <div class=\"vs-row\" style=\"border-color:var(--accent); background:var(--accent-soft)\"><span class=\"ic\" style=\"background:rgba(59,130,246,.25)\">💡</span><b style=\"color:var(--text)\">这是怎么工作的？</b><span style=\"margin-left:auto; color:var(--accent)\">›</span></div>\n              <div class=\"story-desc\" style=\"margin-top:auto; line-height:1.7; padding-top:10px\">主界面、聊天流、输入区——<b style=\"color:var(--text)\">一个像素都不动</b>。<br>不看就当它不存在。</div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">零侵入</span><b>唯一改动：⋯ 底部一行。</b>也可以更小：做成设置里的一行，或首次使用第 3 天才出现一次的提示条。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">1</span><span class=\"t\">你看到的</span></div>\n            <div class=\"story-body\">\n              <div class=\"bub-u\">帮我看看这个项目的测试都覆盖了哪些模块</div>\n              <div class=\"meta\">14:02</div>\n              <div class=\"vs-wrap\">\n                <div class=\"vs-behind\">\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(191,90,242,.15)\">🧠</span>先想了 26 秒，拆解你要什么</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(59,130,246,.15)\">📄</span>翻了 5 个文件，看了目录结构</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(52,199,89,.12)\">⌨️</span>跑了 2 条命令，找出所有测试</div>\n                  <div class=\"vs-tail\">↓</div>\n                  <div class=\"vs-row\" style=\"border-color:rgba(59,130,246,.4)\"><span class=\"ic\" style=\"background:var(--accent-soft)\">💬</span>最后才写下你看到的那段话</div>\n                </div>\n              </div>\n            </div>\n            <div class=\"dots\"><i class=\"on\"></i><i></i><i></i><i></i><i></i></div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">破冰</span><b>同一个气泡，背后是一场协作。</b>用用户自己刚发的消息做例子，虚线框拉开「幕后」。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">2</span><span class=\"t\">电话那头的专家</span></div>\n            <div class=\"story-body\">\n              <div class=\"story-big\">模型很聪明，<br>但看不见也摸不着</div>\n              <div class=\"phone-demo\">\n                <div class=\"cloud\">🧠</div>\n                <div class=\"wire\"></div>\n                <div class=\"tel\">☎️</div>\n                <div class=\"senses\">\n                  <div class=\"sense\"><span class=\"x\">👁</span>看不见<br>你的电脑</div>\n                  <div class=\"sense\"><span class=\"x\">✋</span>摸不到<br>你的文件</div>\n                  <div class=\"sense\"><span class=\"x\">🏃</span>不能自己<br>动手做</div>\n                </div>\n              </div>\n              <div class=\"story-desc\" style=\"margin-top:10px\">它像电话里的专家：只能听你说，只能开口回答。其余一切，都需要有人替它做。</div>\n            </div>\n            <div class=\"dots\"><i></i><i class=\"on\"></i><i></i><i></i><i></i></div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">核心隐喻</span><b>「盲」是关键。</b>它让「为什么需要工具、为什么有中间人」变得不言自明。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">3</span><span class=\"t\">手和眼</span></div>\n            <div class=\"story-body\">\n              <div class=\"story-big\">Harness 替它动手</div>\n              <div class=\"hands\">\n                <div class=\"hm\"><div class=\"side\"><span class=\"em\">🧠</span>专家说</div><div class=\"bub-s\">「帮我<b>翻一下</b>测试目录里有哪些文件」</div></div>\n                <div class=\"hm\"><div class=\"side\"><span class=\"em\">🤖</span>Harness</div><div class=\"bub-s do\">好，<b>正在翻看</b> · tests/ 下有 14 个文件</div></div>\n                <div class=\"hm\"><div class=\"side\"><span class=\"em\">🧠</span>专家说</div><div class=\"bub-s\">「<b>跑一下</b>测试，把结果念给我」</div></div>\n                <div class=\"hm\"><div class=\"side\"><span class=\"em\">🤖</span>Harness</div><div class=\"bub-s do\">好，<b>执行完毕</b> · 全部通过，用了 8 秒</div></div>\n                <div class=\"hm\"><div class=\"side\"><span class=\"em\">🧠</span>专家说</div><div class=\"bub-s\">「行了，我懂了，我来总结」</div></div>\n              </div>\n            </div>\n            <div class=\"dots\"><i></i><i></i><i class=\"on\"></i><i></i><i></i></div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">分工</span><b>对话式呈现一来一回。</b>对应真实机制：模型输出工具调用 → Harness 执行 → 结果回传。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">4</span><span class=\"t\">转 圈</span></div>\n            <div class=\"story-body\">\n              <div class=\"story-big\">你的一条消息<br>实际转了 7 圈</div>\n              <div class=\"ring-wrap\">\n                <div class=\"ring\">\n                  <svg viewBox=\"0 0 100 100\">\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"rgba(255,255,255,.08)\" stroke-width=\"2.5\"/>\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"var(--accent)\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-dasharray=\"188 251\" style=\"filter:drop-shadow(0 0 4px rgba(59,130,246,.6))\"/>\n                    <path d=\"M 86 36 l 6 8 l -10 2 z\" fill=\"var(--accent)\"/>\n                  </svg>\n                  <div class=\"stn lit\" style=\"left:50%; top:10%\"><span class=\"em2\">🧠</span>想</div>\n                  <div class=\"stn\" style=\"left:90%; top:50%\"><span class=\"em2\">🔧</span>做</div>\n                  <div class=\"stn\" style=\"left:50%; top:90%\"><span class=\"em2\">👀</span>看</div>\n                  <div class=\"stn\" style=\"left:10%; top:50%\"><span class=\"em2\">🔁</span>再想</div>\n                  <div class=\"ring-ct\"><span class=\"k\">这条消息</span><span class=\"v\">7<small> 圈</small></span></div>\n                </div>\n              </div>\n              <div class=\"story-desc\" style=\"text-align:center\">不是一问一答——是想→做→看→再想，<br>直到专家说「我可以汇报了」。</div>\n            </div>\n            <div class=\"dots\"><i></i><i></i><i></i><i class=\"on\"></i><i></i></div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">反直觉点</span><b>圈数是真实数字。</b>从会话的 step 事件里取，冲击力全在「原来不是一问一答」。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">5</span><span class=\"t\">案卷越念越厚</span></div>\n            <div class=\"story-body\">\n              <div class=\"story-big\">每说一句，<br>案卷就厚一分</div>\n              <div class=\"papers\">\n                <div class=\"stack\">\n                  <div class=\"p on\"></div><div class=\"p on\"></div><div class=\"p on\"></div><div class=\"p on\"></div><div class=\"p on\"></div><div class=\"p on\"></div><div class=\"p\"></div><div class=\"p\"></div><div class=\"p\"></div>\n                </div>\n                <div class=\"pressure\">\n                  <div class=\"lbl\"><span>当前案卷厚度（上下文）</span><span>68%</span></div>\n                  <div class=\"pbar\"><i></i></div>\n                  <div class=\"lbl\" style=\"margin-top:7px; line-height:1.5\"><span style=\"color:var(--text-2)\">太厚时会自动做摘要再继续——<br>这也是长对话偶尔「忘事」的原因</span></div>\n                </div>\n              </div>\n            </div>\n            <div class=\"dots\"><i></i><i></i><i></i><i></i><i class=\"on\"></i></div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">收尾呼应</span><b>把「上下文压力」翻译成案卷厚度。</b>与统计面板里的真实数字互相印证。</div>\n      </div>\n\n    </div>\n  </div>\n\n  <div class=\"sec\">\n    <div class=\"sec-title\">真实对话演示 · 数字全部来自会话事件日志</div>\n    <div class=\"sec-sub\">同一位用户最近的真实会话——同一个「幕后」拆解，换成真数据（已隐藏工作区路径细节）</div>\n    <div class=\"row\">\n<div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">✓</span><span class=\"t\">总结今天使用DSH所做的</span></div>\n            <div class=\"story-body\">\n              <div class=\"bub-u\">总结一下我今天用DSH都干了些啥，不超过100个字。</div>\n              <div class=\"vs-wrap\" style=\"margin-top:10px\">\n                <div class=\"vs-behind\" style=\"margin-top:0\">\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(191,90,242,.15)\">🧠</span>转了 <b>8 圈</b>：想→做→看→再想</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(59,130,246,.15)\">📄</span>翻了 <b>0 个文件</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(52,199,89,.12)\">⌨️</span>跑了 <b>7 条命令</b>，用了 1 分钟</div>\n                  <div class=\"vs-tail\">↓</div>\n                  <div class=\"vs-row\" style=\"border-color:rgba(59,130,246,.4)\"><span class=\"ic\" style=\"background:var(--accent-soft)\">💬</span>最后写下你看到的那段话</div>\n                </div>\n              </div>\n              <div class=\"ring-wrap\" style=\"min-height:180px\">\n                <div class=\"ring\" style=\"width:168px; height:168px\">\n                  <svg viewBox=\"0 0 100 100\">\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"rgba(255,255,255,.08)\" stroke-width=\"2.5\"/>\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"var(--accent)\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-dasharray=\"188 251\" style=\"filter:drop-shadow(0 0 4px rgba(59,130,246,.6))\"/>\n                    <path d=\"M 86 36 l 6 8 l -10 2 z\" fill=\"var(--accent)\"/>\n                  </svg>\n                  <div class=\"stn lit\" style=\"left:50%; top:10%\"><span class=\"em2\">🧠</span>想</div>\n                  <div class=\"stn\" style=\"left:90%; top:50%\"><span class=\"em2\">🔧</span>做</div>\n                  <div class=\"stn\" style=\"left:50%; top:90%\"><span class=\"em2\">👀</span>看</div>\n                  <div class=\"stn\" style=\"left:10%; top:50%\"><span class=\"em2\">🔁</span>再想</div>\n                  <div class=\"ring-ct\"><span class=\"k\">这一条消息</span><span class=\"v\" style=\"font-size:22px\">8<small> 圈</small></span></div>\n                </div>\n              </div>\n              <div class=\"lbl\"><span>这条会话的案卷厚度</span><span>7%</span></div><div class=\"pbar\"><i style=\"width:7%\"></i></div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">简单请求</span><b>「不超过100个字」的总结，也转了 8 圈。</b>它翻了整天的记录、跑了 7 条命令才敢下笔——普通人以为的一问一答，背后是完整的工作流程。</div>\n      </div><div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">✓</span><span class=\"t\">门店补货逻辑HTML科普</span></div>\n            <div class=\"story-body\">\n              <div class=\"bub-u\">你用HTML做一个科普，给我们的这个门店补货的逻辑做个科普。我要给我们公司的…</div>\n              <div class=\"vs-wrap\" style=\"margin-top:10px\">\n                <div class=\"vs-behind\" style=\"margin-top:0\">\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(191,90,242,.15)\">🧠</span>转了 <b>145 圈</b>：想→做→看→再想</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(59,130,246,.15)\">📄</span>翻了 <b>6 个文件（补货方法论与预测消费契约.md、门店补货业务方案.md、补货规则决策表.md 等）</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(52,199,89,.12)\">⌨️</span>跑了 <b>65 条命令</b>，用了 35 分钟</div>\n                  <div class=\"vs-tail\">↓</div>\n                  <div class=\"vs-row\" style=\"border-color:rgba(59,130,246,.4)\"><span class=\"ic\" style=\"background:var(--accent-soft)\">💬</span>最后写下你看到的那段话</div>\n                </div>\n              </div>\n              <div class=\"ring-wrap\" style=\"min-height:180px\">\n                <div class=\"ring\" style=\"width:168px; height:168px\">\n                  <svg viewBox=\"0 0 100 100\">\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"rgba(255,255,255,.08)\" stroke-width=\"2.5\"/>\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"var(--accent)\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-dasharray=\"188 251\" style=\"filter:drop-shadow(0 0 4px rgba(59,130,246,.6))\"/>\n                    <path d=\"M 86 36 l 6 8 l -10 2 z\" fill=\"var(--accent)\"/>\n                  </svg>\n                  <div class=\"stn lit\" style=\"left:50%; top:10%\"><span class=\"em2\">🧠</span>想</div>\n                  <div class=\"stn\" style=\"left:90%; top:50%\"><span class=\"em2\">🔧</span>做</div>\n                  <div class=\"stn\" style=\"left:50%; top:90%\"><span class=\"em2\">👀</span>看</div>\n                  <div class=\"stn\" style=\"left:10%; top:50%\"><span class=\"em2\">🔁</span>再想</div>\n                  <div class=\"ring-ct\"><span class=\"k\">这一条消息</span><span class=\"v\" style=\"font-size:22px\">145<small> 圈</small></span></div>\n                </div>\n              </div>\n              <div class=\"lbl\"><span>这条会话的案卷厚度</span><span>19%</span></div><div class=\"pbar\"><i style=\"width:19%\"></i></div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">做东西</span><b>给文员做一页科普。</b>一句话 → 145 圈 · 35 分钟：读业务方案、理解决策表、写页面、自查。案卷厚度 19%。</div>\n      </div><div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">✓</span><span class=\"t\">方法调研</span></div>\n            <div class=\"story-body\">\n              <div class=\"bub-u\">你先做 P0 和P1吧，做完后你可以基于历史数据更新一下预测吗？我拿实际数据…</div>\n              <div class=\"vs-wrap\" style=\"margin-top:10px\">\n                <div class=\"vs-behind\" style=\"margin-top:0\">\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(191,90,242,.15)\">🧠</span>转了 <b>163 圈</b>：想→做→看→再想</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(59,130,246,.15)\">📄</span>翻了 <b>6 个文件（cli.py、backtest.py、grain.py 等）</div>\n                  <div class=\"vs-row\"><span class=\"ic\" style=\"background:rgba(52,199,89,.12)\">⌨️</span>跑了 <b>106 条命令</b>，用了 3.2 小时</div>\n                  <div class=\"vs-tail\">↓</div>\n                  <div class=\"vs-row\" style=\"border-color:rgba(59,130,246,.4)\"><span class=\"ic\" style=\"background:var(--accent-soft)\">💬</span>最后写下你看到的那段话</div>\n                </div>\n              </div>\n              <div class=\"ring-wrap\" style=\"min-height:180px\">\n                <div class=\"ring\" style=\"width:168px; height:168px\">\n                  <svg viewBox=\"0 0 100 100\">\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"rgba(255,255,255,.08)\" stroke-width=\"2.5\"/>\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"var(--accent)\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-dasharray=\"188 251\" style=\"filter:drop-shadow(0 0 4px rgba(59,130,246,.6))\"/>\n                    <path d=\"M 86 36 l 6 8 l -10 2 z\" fill=\"var(--accent)\"/>\n                  </svg>\n                  <div class=\"stn lit\" style=\"left:50%; top:10%\"><span class=\"em2\">🧠</span>想</div>\n                  <div class=\"stn\" style=\"left:90%; top:50%\"><span class=\"em2\">🔧</span>做</div>\n                  <div class=\"stn\" style=\"left:50%; top:90%\"><span class=\"em2\">👀</span>看</div>\n                  <div class=\"stn\" style=\"left:10%; top:50%\"><span class=\"em2\">🔁</span>再想</div>\n                  <div class=\"ring-ct\"><span class=\"k\">这一条消息</span><span class=\"v\" style=\"font-size:22px\">163<small> 圈</small></span></div>\n                </div>\n              </div>\n              <div class=\"lbl\"><span>这条会话的案卷厚度</span><span>45%</span></div><div class=\"pbar\"><i style=\"width:45%\"></i></div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">深度调研</span><b>长任务的极限形态。</b>163 圈 · 3.2 小时 · 106 条命令。专家级耐心的价值一眼可见——也解释了为什么有时要等。</div>\n      </div>\n    </div>\n  </div>\n  <div class=\"sec\">\n    <div class=\"sec-title\">第二层 · 导演视角（运行中才能看）</div>\n    <div class=\"sec-sub\">入口：运行时 ⋯ 里出现「看它现在在干嘛」· 数据全部来自现有事件流（step / tool / reasoning）· 顺带解决「它在干嘛、卡没卡」</div>\n    <div class=\"row\">\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"chat-mini\">\n              <div class=\"bub-u\">把刚才那版样式再调紧一点</div>\n              <div class=\"meta\">14:32</div>\n              <div class=\"bub-b\" style=\"color:var(--text-3)\">正在处理…</div>\n              <div class=\"toolcard\" style=\"opacity:.55\"><div class=\"tc-h\"><span class=\"ic\">⌨️</span>bash<span class=\"raw\">2.1s</span></div><div class=\"tc-b\">npm run build</div></div>\n              <div class=\"toolcard\" style=\"opacity:.55\"><div class=\"tc-h\"><span class=\"ic\">📄</span>read<span class=\"raw\">0.3s</span></div><div class=\"tc-b\">web/style.css</div></div>\n            </div>\n            <div class=\"engine-ov\">\n              <div class=\"eng-head\"><span class=\"dot\"></span><span class=\"tt\">引擎</span><span class=\"cnt\">第 5 圈 · 工具 12 次 · 思考 34s</span></div>\n              <div class=\"eng-body\">\n                <div class=\"eng-ring\">\n                  <svg viewBox=\"0 0 100 100\">\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"rgba(255,255,255,.08)\" stroke-width=\"3\"/>\n                    <circle cx=\"50\" cy=\"50\" r=\"40\" fill=\"none\" stroke=\"var(--accent)\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-dasharray=\"94 251\" style=\"filter:drop-shadow(0 0 5px rgba(59,130,246,.6))\"/>\n                    <path d=\"M 80 26 l 5 8 l -10 2 z\" fill=\"var(--accent)\"/>\n                  </svg>\n                  <div class=\"st2 lit\" style=\"left:50%; top:10%\"><span class=\"em2\">🧠</span>想</div>\n                  <div class=\"st2\" style=\"left:90%; top:50%\"><span class=\"em2\">🔧</span>做</div>\n                  <div class=\"st2\" style=\"left:50%; top:90%\"><span class=\"em2\">👀</span>看</div>\n                  <div class=\"st2\" style=\"left:10%; top:50%\"><span class=\"em2\">🔁</span>再想</div>\n                </div>\n                <div class=\"eng-acts\">\n                  <div class=\"eng-act now\">🧠 正在思考 <span class=\"st\">已 6s</span></div>\n                  <div class=\"eng-act\">📄 翻看了 style.css <span class=\"st\">0.3s</span></div>\n                  <div class=\"eng-act\">⌨️ 跑了构建命令 <span class=\"st\">2.1s</span></div>\n                  <div class=\"eng-act\">🔁 上一圈：改了间距 <span class=\"st\"></span></div>\n                </div>\n              </div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">实时</span><b>当前阶段亮起、环随进度填充。</b>说话式记录代替工具名，转圈图本身就是诚实的进度指示。</div>\n      </div>\n\n      <div class=\"cell\">\n        <div class=\"phone\"><div class=\"notch\"></div><div class=\"statusbar\"><span>9:41</span><span>􀙇 􀛨</span></div>\n          <div class=\"screen\">\n            <div class=\"story-head\"><span class=\"n\">+</span><span class=\"t\">对账 · 人话 ↔ 原版</span></div>\n            <div class=\"story-body\" style=\"padding-top:2px\">\n              <div class=\"story-desc\" style=\"margin-bottom:8px\">讲解页末尾：把你<b style=\"color:var(--text)\">这条真实会话</b>翻译一遍（只在讲解内部，不改真实聊天）</div>\n              <div class=\"toolcard\"><div class=\"tc-h\"><span class=\"ic\">📄</span>翻看了文件<span class=\"raw\">read · 0.3s</span></div><div class=\"tc-b\">web/app.js（4600 行）——扫了滚动和抽屉相关部分</div></div>\n              <div class=\"arrow-note\">↓ 同一张卡片，你平时看到的</div>\n              <div class=\"toolcard\"><div class=\"tc-h\"><span class=\"ic\">📄</span>read<span class=\"raw\">0.3s</span></div><div class=\"tc-b\" style=\"font-family:var(--mono); font-size:11px\">web/app.js</div></div>\n            </div>\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">渗透（可选）</span><b>只在讲解页内部对照。</b>真实聊天一个像素不动；将来若想要常驻人话版，再作为设置里的可选项讨论。</div>\n      </div>\n\n      <div class=\"cell\" style=\"max-width:560px\">\n        <div style=\"background:var(--bg-elev); border:1px solid var(--line); border-radius:16px; padding:20px 22px; font-size:13px; line-height:2; color:var(--text-2)\">\n          <div style=\"font-size:15px; font-weight:700; color:var(--text); margin-bottom:8px\">映射表 · 真实机制 → 屏幕语言</div>\n          <b style=\"color:var(--text)\">上下文</b> → 案卷（电话里念给专家听的）<br>\n          <b style=\"color:var(--text)\">思考流</b> → 专家沉吟「正在想」<br>\n          <b style=\"color:var(--text)\">工具调用</b> → 「帮我翻一下 / 跑一下」（人话模式）<br>\n          <b style=\"color:var(--text)\">结果回传</b> → 「念给他听」（下一圈开始）<br>\n          <b style=\"color:var(--text)\">多步循环</b> → 转圈计数「第 N 圈」<br>\n          <b style=\"color:var(--text)\">排队 / 插话</b> → 排队等他忙完 / 凑到电话边补一句<br>\n          <b style=\"color:var(--text)\">上下文压力 / 压缩</b> → 案卷厚度 · 自动做摘要<br>\n          <div style=\"margin-top:12px; padding-top:12px; border-top:1px solid var(--line)\">\n            <b style=\"color:var(--text)\">刻意不画：</b>token、JSON、system prompt 原文、模型路由、思考强度原理——每个概念只在它困扰用户的地方出现，不做教科书。\n          </div>\n        </div>\n        <div class=\"cap\"><span class=\"tag\">边界</span>原型的五屏叙事 + 导演视角 + 人话模式三层，均不占主界面：全部藏在 ⋯ 与设置里。</div>\n      </div>\n\n    </div>\n  </div>\n</div>\n"
let protoView = null
function showProto() {
  closeProto()
  protoView = el('div')
  protoView.id = 'proto-view'
  protoView.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#07090d;overflow-y:auto;-webkit-overflow-scrolling:touch'
  const st = document.createElement('style')
  st.textContent = PROTO_STYLE
  const wrap = el('div', 'proto-board')
  wrap.style.cssText = 'padding:36px 16px 60px;max-width:1720px;margin:0 auto'
  wrap.innerHTML = PROTO_HTML
  const back = el('button', null, '✕ 关闭原型')
  back.type = 'button'
  back.style.cssText = 'position:sticky;top:10px;margin:0 0 14px auto;display:block;z-index:2;background:var(--bg-card-2);color:var(--text);border:1px solid var(--line);border-radius:20px;padding:8px 16px;font-size:14px'
  back.onclick = () => { location.hash = '#/' }
  protoView.append(st, back, wrap)
  document.body.appendChild(protoView)
}
function closeProto() { if (protoView) { protoView.remove(); protoView = null } }

function route() {
  if (inlineRename) cancelCardRename(false)   // 离开列表前先收掉内联改名，别让编辑框跟着页面藏起来
  const h = location.hash || '#/'
  closeComposerExpand({ animate: false, focus: 'none' })
  closeNewEditorExpand({ animate: false, focus: 'none' })
  if (h !== '#/new' && newAttach.starting) cancelNewStart()
  ttsStop()   // 切走就别念了
  voiceStopAll()   // 语音模式同理：切走停播报/停录音
  // 离开会话：把「看到现在」记为已读（覆盖观看期间静默折叠进来的事件；正在运行的轮由 turn/end 实时记）
  if (S.current && S.sessions.has(S.current) && !h.startsWith('#/s/' + S.current)) markSeenNow(S.sessions.get(S.current))
  if (h === '#/proto') { S.current = null; showProto(); return }
  closeProto()
  if (h.startsWith('#/s/')) { openSession(decodeURIComponent(h.slice(4))); updateTabs(); return }
  if (h === '#/new') { S.current = null; showView('new'); renderNew(); return }
  S.current = null
  showView('list')
  renderList()
  // 从会话/新建页回到首页：立即补一拍，别等 3s 后的轮询（也不依赖下一条活动事件）
  if (S.listLoaded) scheduleRunningPreviews(400)
}

/* ================= 手势：右滑返回 / sheet 下拽关闭 ================= */
function initSwipeBack() {
  const v = chatView()
  let maybe = false, tracking = false, sx = 0, sy = 0, dx = 0
  v.addEventListener('touchstart', (e) => {
    if (!S.current || composerIsExpanded()) return
    if (e.touches[0].clientX <= 24) { maybe = true; tracking = false; sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0 }
  }, { passive: true })
  v.addEventListener('touchmove', (e) => {
    if (!maybe) return
    const mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy
    if (!tracking) {
      if (Math.abs(my) > Math.abs(mx) * 1.2) { maybe = false; return }  // 垂直滚动优先
      if (mx > 8) { tracking = true; v.classList.add('instant') } else return
    }
    dx = Math.max(0, mx)
    v.style.transform = 'translateX(' + dx + 'px)'
    if (e.cancelable) e.preventDefault()
  }, { passive: false })
  const finish = () => {
    if (!maybe) return
    maybe = false
    if (!tracking) return
    tracking = false
    v.classList.remove('instant')
    if (dx > 72) {
      // 顺势滑出，完成后真正离开
      v.style.transform = 'translateX(100%)'
      setTimeout(() => {
        v.classList.remove('active')
        v.style.transform = ''
        if (S.current) {
          const s = S.sessions.get(S.current)
          const parent = s && s.subagent && s.parentSessionId ? s.parentSessionId : null
          if (parent) location.hash = '#/s/' + parent
          else { S.current = null; location.hash = '#/'; renderList() }
        }
      }, 240)
    } else {
      v.style.transform = ''
    }
    dx = 0
  }
  v.addEventListener('touchend', finish)
  v.addEventListener('touchcancel', finish)
}
function initSheetDrag() {
  const sheet = $('#sheet-overlay .sheet')
  const content = $('#sheet-content')
  let dragging = false, startY = 0, dy = 0
  sheet.addEventListener('touchstart', (e) => {
    if (e.target.closest('.sheet-sub')) return  // 二级面板内：交给面板自己滚动
    const fromGrabber = !!e.target.closest('.grabber')
    if (fromGrabber || content.scrollTop <= 0) { dragging = true; startY = e.touches[0].clientY; dy = 0 }
  }, { passive: true })
  sheet.addEventListener('touchmove', (e) => {
    if (!dragging) return
    dy = Math.max(0, e.touches[0].clientY - startY)
    if (dy > 0) {
      sheet.classList.add('dragging')
      sheet.style.transform = 'translateY(' + dy + 'px)'
      if (e.cancelable) e.preventDefault()
    }
  }, { passive: false })
  const finish = () => {
    if (!dragging) return
    dragging = false
    sheet.classList.remove('dragging')
    const shouldClose = dy > 110
    sheet.style.transform = ''
    if (shouldClose) closeSheet()
    dy = 0
  }
  sheet.addEventListener('touchend', finish)
  sheet.addEventListener('touchcancel', finish)
}
/* 通用底部单：背景点按关闭 + 下拽关闭（团队面板 / 子会话谱系） */
function initSheetDismiss(ovId, bodyId, close) {
  const ov = document.getElementById(ovId)
  if (!ov) return
  const sheet = ov.querySelector('.sheet')
  const body = document.getElementById(bodyId)
  ov.addEventListener('click', (e) => { if (e.target === ov) close() })
  let dragging = false, startY = 0, dy = 0
  sheet.addEventListener('touchstart', (e) => {
    if (e.target.closest('.sheet-x')) return
    if (!body || body.scrollTop <= 0 || e.target.closest('.grabber') || e.target.closest('.team-sheet-head')) { dragging = true; startY = e.touches[0].clientY; dy = 0 }
  }, { passive: true })
  sheet.addEventListener('touchmove', (e) => {
    if (!dragging) return
    dy = Math.max(0, e.touches[0].clientY - startY)
    if (dy > 0 && (!body || body.scrollTop <= 0)) {
      sheet.classList.add('dragging')
      sheet.style.transform = 'translateY(' + dy + 'px)'
      if (e.cancelable) e.preventDefault()
    }
  }, { passive: false })
  const finish = () => {
    if (!dragging) return
    dragging = false
    sheet.classList.remove('dragging')
    const shouldClose = dy > 110
    sheet.style.transform = ''
    if (shouldClose) close()
    dy = 0
  }
  sheet.addEventListener('touchend', finish)
  sheet.addEventListener('touchcancel', finish)
}

/* ================= 新会话 ================= */
let newSel = null
let newPreset = null
/* ---- 新会话附件 + 全屏编辑 ----
   图片：沿用会话 composer 的压缩管线，随 session/prompt 作为 image block 发送；
   文件：走宿主 dsh-client-file-upload 的原始字节路由 /api/session/uploadFileBinary，
         拿到该会话的 receiptId 后再随 session/prompt 以 {type:'file', receiptId} 发送。
         上传必须在会话创建之后（receipt 按会话归属），所以先留在草稿里，点「开始会话」时先建会话再上传。 */
const newAttach = {
  images: [],        // fileToImage 结果 { mediaType, data, previewUrl, name, width, height }
  files: [],         // { id, file, name, bytes, state: pending|uploading|ready|error, receiptId, progress, error }
  starting: false,
  runId: 0,          // 取消 / 换目标后作废在途 startSession
  xhr: null,         // 当前上传 XHR（取消时 abort）
  sessionId: null,   // 上传失败后重试复用的已建会话
  sig: null,         // 该会话对应的目标签名（工作区/预设/模型）
}
/* 新会话输入区的近全屏编辑（与对话 composer 的展开同一套交互：顶栏收起 + 遮罩 + Esc）。 */
let newEditorClosing = false
let newEditorTimer = 0
let newEditorToken = 0
function newEditorIsExpanded() {
  const wrap = $('#new-composer-wrap')
  return !!(wrap && wrap.classList.contains('expanded'))
}
function syncNewEditorCount() {
  const input = $('#new-input')
  const count = $('#new-editor-count')
  if (!input || !count) return
  count.textContent = (input.textContent || '').replace(/\s/g, '').length + ' 字'
}
function openNewEditorExpand() {
  const wrap = $('#new-composer-wrap')
  const scrim = $('#new-composer-scrim')
  const btn = $('#new-expand-btn')
  const input = $('#new-input')
  if (!wrap || !scrim || !btn) return
  if (newEditorClosing) {
    clearTimeout(newEditorTimer)
    newEditorClosing = false
    newEditorToken++
  } else if (newEditorIsExpanded()) return
  syncNewEditorCount()
  wrap.classList.add('expanded')
  scrim.classList.add('show')
  btn.setAttribute('aria-expanded', 'true')
  void wrap.offsetHeight
  requestAnimationFrame(() => {
    if (!newEditorIsExpanded() || newEditorClosing) return
    wrap.classList.add('in')
    setTimeout(() => {
      if (!newEditorIsExpanded() || newEditorClosing) return
      try { if (input) input.focus({ preventScroll: true }) } catch (e) {}
    }, 80)
  })
  vibrate(6)
}
function closeNewEditorExpand(opts) {
  opts = opts || {}
  const wrap = $('#new-composer-wrap')
  const scrim = $('#new-composer-scrim')
  const btn = $('#new-expand-btn')
  const input = $('#new-input')
  if (!wrap || newEditorClosing || !newEditorIsExpanded()) return false
  newEditorClosing = true
  const token = ++newEditorToken
  clearTimeout(newEditorTimer)
  scrim.classList.remove('show')
  wrap.classList.remove('in')
  const finish = () => {
    if (token !== newEditorToken) return
    wrap.classList.remove('expanded')
    if (btn) btn.setAttribute('aria-expanded', 'false')
    newEditorClosing = false
    if (opts.focus === 'input') {
      try { if (input) input.focus({ preventScroll: true }) } catch (e) {}
    } else if (opts.focus !== 'none' && btn) {
      try { btn.focus({ preventScroll: true }) } catch (e) {}
    }
  }
  if (opts.animate === false) finish()
  else newEditorTimer = setTimeout(finish, 360)
  return true
}
/* 新会话目标的签名：工作区 / 预设 / 模型任一变化，之前为上传失败而建的会话就不再是同一目标。 */
function newDraftSignature() {
  const m = newModelSel ? [newModelSel.provider, newModelSel.model, newModelSel.reasoningEffort || ''] : ''
  return [newSel || '', newPreset || '', m].join('|')
}
function resetNewFileBinding() {
  newAttach.sessionId = null
  newAttach.sig = null
  for (const f of newAttach.files) {
    f.receiptId = null
    f.attachmentId = null
    f.serverName = null
    f.state = 'pending'
    f.progress = 0
    f.error = null
  }
}
function onNewDraftTargetChanged() {
  if (newAttach.starting) cancelNewStart()
  if (newAttach.sessionId || newAttach.files.some((f) => f.receiptId)) {
    resetNewFileBinding()
    renderNewAttachments()
  }
}
/* 取消进行中的开始（点取消离开新建页 / 换目标）：作废在途 startSession 并停掉上传。 */
function cancelNewStart() {
  newAttach.runId++
  const xhr = newAttach.xhr
  newAttach.xhr = null
  if (xhr) { try { xhr.abort() } catch (e) {} }
  if (!newAttach.starting) return
  newAttach.starting = false
  for (const f of newAttach.files) if (f.state === 'uploading') { f.state = 'pending'; f.progress = 0 }
  const btn = $('#start-btn')
  if (btn) { btn.disabled = false; btn.textContent = '开始会话' }
  renderNewAttachments()
}
function maxNewImages() {
  for (const s of S.sessions.values()) if (s.imageLimits && s.imageLimits.maxImagesPerMessage) return s.imageLimits.maxImagesPerMessage
  return 20
}
function newFileMeta(f) {
  if (f.state === 'uploading') return '上传中' + (f.progress > 0 ? ' · ' + Math.round(f.progress * 100) + '%' : '…')
  if (f.state === 'error') return '上传失败 · 再试会重传'
  return fmtBytes(f.bytes) || '文件'
}
function renderNewAttachments() {
  const strip = $('#new-attach-strip')
  if (!strip) return
  strip.textContent = ''
  const total = newAttach.images.length + newAttach.files.length
  strip.classList.toggle('show', total > 0)
  newAttach.images.forEach((im, i) => {
    const th = el('div', 'attach-thumb')
    const img = el('img'); img.src = im.previewUrl; img.alt = im.name || '图片'
    const rm = el('button', 'rm', '✕')
    rm.type = 'button'
    rm.setAttribute('aria-label', '移除图片' + (im.name ? '：' + im.name : ''))
    rm.disabled = !!newAttach.starting
    rm.onclick = () => { if (newAttach.starting) return; newAttach.images.splice(i, 1); renderNewAttachments() }
    th.append(img, rm)
    strip.appendChild(th)
  })
  newAttach.files.forEach((f, i) => {
    const card = el('div', 'attach-file' + (f.state === 'error' ? ' failed' : ''))
    const ext = extOf(f.name)
    card.appendChild(el('span', 'ext-chip mini ' + extChipClass(ext), extLabel(ext)))
    const mid = el('div', 'af-mid')
    mid.appendChild(el('div', 'af-name', f.name || '文件'))
    mid.appendChild(el('div', 'af-meta', newFileMeta(f)))
    card.appendChild(mid)
    const rm = el('button', 'rm', '✕')
    rm.type = 'button'
    rm.setAttribute('aria-label', '移除文件：' + (f.name || '文件'))
    rm.disabled = !!newAttach.starting
    rm.onclick = () => { if (newAttach.starting) return; newAttach.files.splice(i, 1); renderNewAttachments() }
    card.appendChild(rm)
    strip.appendChild(card)
  })
  const hint = $('#new-tools-hint')
  if (hint) hint.textContent = total ? ('已添加 ' + total + ' 项') : '可添加图片或文件'
  const ab = $('#new-attach-btn')
  if (ab) ab.disabled = !!newAttach.starting
}
async function addNewFiles(fileList) {
  const files = [...(fileList || [])]
  if (!files.length) return
  for (const f of files) {
    if (/^image\/(png|jpeg|webp|gif)$/.test(f.type)) {
      const maxN = maxNewImages()
      if (newAttach.images.length >= maxN) { toast('最多 ' + maxN + ' 张图片', true); break }
      try {
        newAttach.images.push(await fileToImage(f))
        renderNewAttachments()
      } catch (err) { toast(err.message, true) }
    } else {
      // 其它一律作为原始文件：上传给当前会话，模型侧按附件处理（HEIC / PDF / Office / 压缩包…）
      newAttach.files.push({
        id: uuid(), file: f, name: f.name || '未命名文件', bytes: typeof f.size === 'number' ? f.size : 0,
        state: 'pending', receiptId: null, attachmentId: null, serverName: null, progress: 0, error: null,
      })
      renderNewAttachments()
    }
  }
  renderNewAttachments()
}
/* 原始字节上传：POST /api/session/uploadFileBinary?sessionId=…&name=…（application/octet-stream）。
   宿主返回 { ok:true, value:{ receiptId, file:{ attachmentId, name, bytes } } }；失败走 { ok:false, error }。 */
function uploadNewFile(sessionId, entry) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    newAttach.xhr = xhr
    const q = new URLSearchParams({ sessionId })
    if (entry.name) q.set('name', entry.name)
    xhr.open('POST', '/api/session/uploadFileBinary?' + q.toString())
    xhr.withCredentials = true
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => {
      if (newAttach.xhr !== xhr) return
      entry.progress = e.lengthComputable && e.total > 0 ? Math.min(1, e.loaded / e.total) : 0
      if (entry.state === 'uploading') renderNewAttachments()
    }
    const detach = () => { if (newAttach.xhr === xhr) newAttach.xhr = null }
    xhr.onerror = () => { detach(); reject(new Error('网络错误')) }
    xhr.onabort = () => { detach(); const err = new Error('已取消'); err.name = 'AbortError'; reject(err) }
    xhr.onload = () => {
      detach()
      if (xhr.status === 404) { reject(new Error('当前宿主不支持上传文件，请升级 DSH')); return }
      if (xhr.status === 401) { confirmAuthExpired(); reject(new Error('登录已过期，请重新登录')); return }
      if (xhr.status !== 200) { reject(new Error('HTTP ' + xhr.status)); return }
      let body
      try { body = JSON.parse(xhr.responseText) } catch (e) { reject(new Error('上传响应无法解析')); return }
      if (!body || !body.ok) { reject(new Error((body && body.error && body.error.message) || '上传失败')); return }
      const value = body.value || {}
      if (!value.receiptId) { reject(new Error('上传响应缺少凭据')); return }
      resolve(value)
    }
    xhr.send(entry.file)
  })
}
/* Agent 临时 worktree 不进新会话首屏：它们是 agent 的工作目录，不是用户项目。
   仍然保留在「更改工作区」面板的临时区里，需要时可选。 */
function wsShortName(w) {
  if (!w) return '工作区'
  return w.title || String(w.path || '').split('/').filter(Boolean).pop() || '工作区'
}
function newWorkspaceChoices() {
  const all = S.workspaces || []
  const user = all.filter((w) => !TEMP_WS_RE.test(w.path || ''))
  const temp = all.filter((w) => TEMP_WS_RE.test(w.path || ''))
  return { user: user.length ? user : all, temp: user.length ? temp : [] }
}
function renderNewWsPicker() {
  const wrap = $('#new-ws-list')
  if (!wrap) return
  wrap.textContent = ''
  const { user, temp } = newWorkspaceChoices()
  const all = user.concat(temp)
  const w = all.find((x) => x.workspaceId === newSel) || all[0]
  if (!w) return
  newSel = w.workspaceId
  const row = btnize(el('div', 'pick-ws new-ws-current'))
  row.setAttribute('aria-label', '选择工作区，当前 ' + wsShortName(w))
  const wi = el('div', 'ws-ico'); wi.appendChild(icon('folder', 17))
  row.appendChild(wi)
  const mid = el('div'); mid.style.minWidth = '0'; mid.style.flex = '1'
  mid.appendChild(el('div', 'ws-name', wsShortName(w)))
  mid.appendChild(el('div', 'ws-path', w.path || ''))
  row.appendChild(mid)
  row.appendChild(el('span', 'ws-change', '更改'))
  row.appendChild(el('span', 'r-chev', '›'))
  row.onclick = () => { vibrate(8); openNewWsPicker() }
  wrap.appendChild(row)
}
function openNewWsPicker() {
  let ov = $('#ws-ov')
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = 'ws-ov'
    ov.setAttribute('aria-hidden', 'true')
    ov.innerHTML = '<div class="sheet q-sheet" role="dialog" aria-label="选择工作区"><div class="grabber"></div><div class="qd-head"><span class="qd-title">选择工作区</span><button class="think-close" id="ws-close" type="button" aria-label="关闭">✕</button></div><div class="qd-list" id="ws-pick-list"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) closeNewWsPicker() })
    $('#ws-close').onclick = closeNewWsPicker
  }
  renderNewWsList()
  ovSet('ws-ov', true)
}
function closeNewWsPicker() { ovSet('ws-ov', false) }
function renderNewWsList() {
  const body = $('#ws-pick-list')
  if (!body) return
  body.textContent = ''
  const { user, temp } = newWorkspaceChoices()
  const add = (w) => {
    const row = btnize(el('div', 'pick-ws' + (w.workspaceId === newSel ? ' sel' : '')))
    const wi = el('div', 'ws-ico'); wi.appendChild(icon('folder', 17))
    row.appendChild(wi)
    const mid = el('div'); mid.style.minWidth = '0'
    mid.appendChild(el('div', 'ws-name', wsShortName(w)))
    mid.appendChild(el('div', 'ws-path', w.path || ''))
    row.appendChild(mid)
    row.appendChild(el('span', 'check', '✓'))
    row.onclick = () => {
      newSel = w.workspaceId
      vibrate(8)
      onNewDraftTargetChanged()
      closeNewWsPicker()
      renderNewWsPicker()
    }
    body.appendChild(row)
  }
  for (const w of user) add(w)
  if (temp.length) {
    body.appendChild(el('div', 'ws-pick-sep', 'Agent 临时工作区'))
    for (const w of temp) add(w)
  }
}
async function renderNew() {
  const wrap = $('#new-ws-list')
  wrap.textContent = ''
  renderNewAttachments()
  syncNewEditorCount()
  if (!S.workspaces.length) await loadBase().catch(() => {})  // 工作区由 session/list 归并而来
  if (!S.workspaces.length) {
    wrap.appendChild(el('div', 'empty-state', '还没有工作区\n先在桌面端打开 DSH 并添加一个文件夹，或等列表同步完成'))
    const btn = $('#start-btn')
    if (btn) { btn.disabled = true; btn.textContent = '暂无可用工作区' }
    return
  }
  const choices = newWorkspaceChoices()
  if (!newSel || !choices.user.concat(choices.temp).find((w) => w.workspaceId === newSel)) newSel = choices.user[0].workspaceId
  renderNewWsPicker()
  const startBtn = $('#start-btn')
  if (startBtn && !newAttach.starting) { startBtn.disabled = false; startBtn.textContent = '开始会话' }
  // Agent 预设
  const prow = $('#preset-row')
  prow.textContent = ''
  if (!S.presets) {
    prow.appendChild(el('span', 'sheet-note', '加载预设…'))
    rpc('agentPresets/list', {})
      .then((v) => {
        S.presets = (v.presets || []).map((p) => ({ id: p.id, name: p.name || p.id, isDefault: !!p.isDefault }))
        if (location.hash === '#/new') renderNew()
      })
      .catch(() => { S.presets = { error: true }; if (location.hash === '#/new') renderNew() })
    return
  }
  if (S.presets && S.presets.error) { prow.appendChild(el('span', 'sheet-note', '预设加载失败，将使用默认预设')); return }
  if (!S.presets.length) { prow.appendChild(el('span', 'sheet-note', '使用默认预设')); return }
  if (!newPreset || !S.presets.find((p) => p.id === newPreset)) {
    const def = S.presets.find((p) => p.isDefault) || S.presets[0]
    newPreset = def.id
  }
  for (const p of S.presets) {
    const chip = btnize(el('span', 'chip' + (p.id === newPreset ? ' sel' : ''), p.name))
    chip.onclick = () => { newPreset = p.id; vibrate(8); onNewDraftTargetChanged(); prow.querySelectorAll('.chip').forEach((x) => x.classList.remove('sel')); chip.classList.add('sel') }
    prow.appendChild(chip)
  }
  renderNewModelRow()
}
/* 新会话的模型行：宿主语义＝新会话沿用「上次在任何会话里选过的模型」（selectModel 会写全局默认）。
   这里显示将要用的模型，也可以改（改了在创建后立刻 selectModel，同时也会更新全局默认）。 */
let newModelSel = null   // null = 跟随全局默认
function ensureModelCat() {
  if (S.modelCat) return Promise.resolve(S.modelCat)
  if (S.modelCatP) return S.modelCatP
  S.modelCatP = rpc('session/modelCatalog', {})
    .then((v) => { S.modelCat = v; S.modelCatP = null; return v })
    .catch((e) => { S.modelCatP = null; throw e })
  return S.modelCatP
}
function renderNewModelRow() {
  const h = $('#new-model-h'), row = $('#new-model-row')
  if (!h || !row) return
  h.textContent = '模型'
  row.textContent = ''
  const box = btnize(el('div', 'pick-ws'))
  const wi = el('div', 'ws-ico'); wi.appendChild(icon('chat', 17))
  box.appendChild(wi)
  const mid = el('div'); mid.style.minWidth = '0'; mid.style.flex = '1'
  ensureModelCat()
    .then((cat) => {
      const cur = newModelSel || cat.default || {}
      mid.appendChild(el('div', 'ws-name', modelNameOf({ models: cat }, cur) + (newModelSel ? '' : '（默认）')))
      mid.appendChild(el('div', 'ws-path', '新会话沿用上次选择的模型；这里改也会更新默认'))
      box.onclick = () => { vibrate(8); openNewModelSheet() }
    })
    .catch(() => {
      mid.appendChild(el('div', 'ws-name', '模型目录加载失败'))
      mid.appendChild(el('div', 'ws-path', '点按重试'))
      box.onclick = () => { vibrate(8); S.modelCat = null; renderNewModelRow() }
    })
  box.appendChild(mid)
  box.appendChild(el('span', 'r-chev', '›'))
  row.appendChild(box)
}
/* 新会话的模型选择浮层：与 ⋯ 面板同构（当前置顶＋强度就地改），只是 apply 记在本地 */
function openNewModelSheet() {
  let ov = $('#nm-ov')
  if (!ov) {
    ov = el('div', 'sheet-overlay')
    ov.id = 'nm-ov'
    ov.innerHTML = '<div class="sheet q-sheet"><div class="grabber"></div><div class="qd-head"><span class="qd-title">模型</span><span class="qd-cnt"></span><button class="think-close" id="nm-close" type="button" aria-label="关闭">✕</button></div><div class="qd-list" id="nm-list"></div></div>'
    document.querySelector('#app').appendChild(ov)
    ov.addEventListener('click', (e) => { if (e.target === ov) closeNewModelSheet() })
    $('#nm-close').onclick = closeNewModelSheet
  }
  const list = $('#nm-list')
  const render = (cat) => {
    const oldSc = list.querySelector('.mp-left') || list.querySelector('.mp-cols.one')
    if (oldSc) mpLeftScroll = oldSc.scrollTop   // 清空前读旧滚动
    list.classList.add('mp-fit')   // 外层不滚、两栏各自滚
    list.textContent = ''
    const cur = newModelSel || cat.default || {}
    const apply = (g, mod, effort) => {
      newModelSel = { provider: g.id, model: mod.id, ...(effort ? { reasoningEffort: effort } : {}) }
      onNewDraftTargetChanged()
      render(cat)
      renderNewModelRow()
    }
    renderModelPickerInto(list, cat, cur, apply, null)
    const note = el('div', 'sheet-note', '选择会保存为全局默认：之后的新会话（手机与桌面）都会沿用。')
    list.appendChild(note)
  }
  ensureModelCat().then(render).catch(() => {})
  ovSet('nm-ov', true)
}
function closeNewModelSheet() { ovSet('nm-ov', false); renderNewModelRow() }
/* 工作区有两种来源，创建会话时的定位参数必须跟着变：
   - workspace/follow 注册表项：workspaceId 是不透明 id（0f7d3c66-…），只能传 workspaceId
   - session/list 的 cwd 推导项：workspaceId 就是路径，只能传 cwd
   传错会被宿主拒绝：failed to create session … cwd must be an absolute path */
function createLocator(ws, fallback) {
  if (!ws || !ws.path) return { cwd: fallback }
  return ws.workspaceId === ws.path ? { cwd: ws.path } : { workspaceId: ws.workspaceId }
}
function prettyCreateError(e) {
  const m = String((e && e.message) || e || '')
  if (/absolute path/.test(m)) return '工作区路径无效，请重新选择工作区'
  if (/workspace\/not-found|not found/.test(m) && /workspace/i.test(m)) return '工作区已失效，请重新选择'
  return m.replace(/^failed to create session "[^"]*":\s*(Error:\s*)?/, '')
}
async function startSession() {
  if (newAttach.starting) return
  const input = $('#new-input')
  const btn = $('#start-btn')
  const text = (input ? input.textContent : '').trim()
  const images = newAttach.images.slice()
  const files = newAttach.files.slice()
  const runId = ++newAttach.runId
  newAttach.starting = true
  if (btn) btn.disabled = true
  const addBtn = $('#new-attach-btn')
  if (addBtn) addBtn.disabled = true
  renderNewAttachments()
  const setBtn = (label) => { if (btn && runId === newAttach.runId) btn.textContent = label }
  try {
    if (S.connState !== 'online') { toast('当前离线，等待重连…', true); throw new Error('offline') }
    const ws = S.workspaces.find((w) => w.workspaceId === newSel)
    const loc = createLocator(ws, newSel)
    const sig = newDraftSignature()
    let sessionId = newAttach.sessionId && newAttach.sig === sig ? newAttach.sessionId : null
    let created = false
    if (!sessionId) {
      setBtn('创建中…')
      let v
      try {
        v = await rpc('session/create', { request: { ...loc, ...(newPreset ? { agentPreset: newPreset } : {}) } })
      } catch (e) {
        if (runId !== newAttach.runId) return
        // 注册表项过期（工作区已删除/改名）→ 退回用路径创建，别让用户卡在报错上
        if (loc.workspaceId && ws && ws.path) {
          v = await rpc('session/create', { request: { cwd: ws.path, ...(newPreset ? { agentPreset: newPreset } : {}) } })
        } else throw e
      }
      if (runId !== newAttach.runId) return
      sessionId = v.sessionId
      created = true
      newAttach.sessionId = sessionId
      newAttach.sig = sig
      for (const f of newAttach.files) {
        f.receiptId = null; f.attachmentId = null; f.serverName = null
        f.state = 'pending'; f.progress = 0; f.error = null
      }
    }
    const s = sess(sessionId)
    s.blank = !text && !images.length && !files.length
    s.createdHere = true  // 本机创建：即使为空也保留在列表里
    if (created && newModelSel) {
      // 新会话选了模型：创建后立刻应用（首条消息就用它）；同时也会写全局默认（宿主语义）
      try { await rpc('session/selectModel', { request: { sessionId, provider: newModelSel.provider, model: newModelSel.model, ...(newModelSel.reasoningEffort ? { reasoningEffort: newModelSel.reasoningEffort } : {}) } }) } catch (e2) {}
      if (runId !== newAttach.runId) return
    }
    s.updatedAt = Date.now()
    if (ws && ws.path) s.cwd = ws.path
    // 文件上传必须隶属已建好的会话：上传失败的留在新建页（记住已建会话，重试不重复建、不重复传已成功的文件）
    for (let i = 0; i < files.length; i++) {
      const f = files[i]
      if (f.receiptId) continue
      if (runId !== newAttach.runId) return
      f.state = 'uploading'; f.progress = 0; f.error = null
      setBtn('上传文件 ' + (i + 1) + '/' + files.length + '…')
      renderNewAttachments()
      let value
      try {
        value = await uploadNewFile(sessionId, f)
      } catch (e) {
        if (runId !== newAttach.runId) return
        f.state = 'error'; f.progress = 0; f.error = e
        renderNewAttachments()
        toast('文件上传失败：' + ((e && e.message) || e), true)
        return
      }
      if (runId !== newAttach.runId) return
      f.receiptId = value.receiptId
      f.attachmentId = (value.file && value.file.attachmentId) || null
      f.serverName = (value.file && value.file.name) || f.name
      if (value.file && typeof value.file.bytes === 'number') f.bytes = value.file.bytes
      f.state = 'ready'; f.progress = 1
      renderNewAttachments()
    }
    const fileParts = files
      .filter((f) => f.receiptId)
      .map((f) => ({ receiptId: f.receiptId, name: f.serverName || f.name, bytes: f.bytes }))
    // 清空新会话草稿（图片/文件对象已拷进 images/fileParts），再跳到已建会话。
    // 用 replace 而不是 hash 赋值：替换掉 #/new 这条历史，系统/浏览器返回直接回首页而不是空白新建页。
    newAttach.starting = false
    newAttach.sessionId = null
    newAttach.sig = null
    newAttach.images = []
    newAttach.files = []
    if (btn) { btn.disabled = false; btn.textContent = '开始会话' }
    if (addBtn) addBtn.disabled = false
    if (input) input.textContent = ''
    renderNewAttachments()
    syncNewEditorCount()
    closeNewEditorExpand({ animate: false, focus: 'none' })
    location.replace('#/s/' + sessionId)
    if (text || images.length || fileParts.length) sendPrompt(sessionId, text, images, null, undefined, fileParts)
  } catch (e) {
    if (runId !== newAttach.runId) return
    if (!(e && e.message === 'offline')) toast('创建失败：' + prettyCreateError(e), true)
  } finally {
    if (runId === newAttach.runId) {
      newAttach.starting = false
      if (btn) { btn.disabled = false; btn.textContent = '开始会话' }
      const ab = $('#new-attach-btn')
      if (ab) ab.disabled = false
      renderNewAttachments()
    }
  }
}

/* ================= 发消息 / 停止 ================= */
/* reuseRpcId：失败重试时沿用首次的 requestId —— 宿主按 requestId 幂等去重，
 * 换新 id 等于放弃去重：首次其实已被受理、只是回包迟到时，重试会让同一条指令真的执行两遍 */
async function sendPrompt(id, text, images, forceMode, reuseRpcId, fileParts) {
  const s = sess(id)
  const ro = subagentReadonly(s)
  if (ro) { toast(ro.title + '：' + ro.body, true); return }
  const rpcId = reuseRpcId || uuid()
  const files = (fileParts || []).filter((f) => f && f.receiptId).map((f) => ({ name: f.name || '文件', bytes: f.bytes || 0 }))
  const item = { kind: 'user', text: text || '', images: images && images.length ? images : null, files: files.length ? files : null, fileParts: fileParts && fileParts.length ? fileParts : null, time: Date.now(), pending: true, failed: false, rpcId }
  s.items.push(item)
  s.updatedAt = Date.now()
  const attachPreview = (images && images.length) ? '[图片]' : (files.length ? '[文件]' : '')
  s.lastPreview = text || attachPreview
  s.lastPrompt = previewText(text) || attachPreview
  if (!s.running) s.livePreview = ''   // 空闲发新消息=新一轮；旧回复不能挂在新提问下面
  prevDirtyMark(id)   // 预览现在停在提问文本上；回答落地（follow 折叠或后台补拉）后清除
  s.follow = true  // 自己发消息：必然想看到最新
  ttsStop()   // 开口说话比听更重要：发消息即停朗读
  if (VOICE.surface === 'bar') voiceStopAll()   // 朗读模式/手动🔊 的浮条播报：发新消息即停（语音对讲表面不在此列，它自己管发送）
  if (S.current === id) renderChat(s, true)
  renderListSoon()
  const content = []
  if (text) content.push({ type: 'text', text })
  for (const im of images || []) content.push({ type: 'image', mediaType: im.mediaType, data: im.data, name: im.name })
  for (const f of fileParts || []) if (f && f.receiptId) content.push({ type: 'file', receiptId: f.receiptId })
  try {
    // 运行中：按「运行中发送」设置（默认排队，与桌面一致）；长按发送可本次反向（forceMode）。
    // 宿主判定不可 steer 时自动降级排队——running 状态过期不该让用户的消息卡住
    const mode = (!s.running) ? 'queue' : (forceMode || busyEnter())
    let finalMode = mode
    try {
      if (s.subagent) {
        // 成员子会话走父地址的 subagent 投递；continuable 模式才能继续输入
        if (!s.parentSessionId) throw new Error('缺少父会话地址，请返回上级会话再试')
        await rpc('subagents/prompt', { request: { requestId: rpcId, parentSessionId: s.parentSessionId, childSessionId: id, mode: 'continuable', delivery: mode, content, clientTimeZone: tz() } })
      } else {
        await rpc('session/prompt', { request: { requestId: rpcId, sessionId: id, mode, content, clientTimeZone: tz() } })
      }
    } catch (e) {
      if (mode === 'steer' && e.message && /steer/i.test(e.message)) {
        finalMode = 'queue'
        if (s.subagent) {
          await rpc('subagents/prompt', { request: { requestId: rpcId, parentSessionId: s.parentSessionId, childSessionId: id, mode: 'continuable', delivery: 'queue', content, clientTimeZone: tz() } })
        } else {
          await rpc('session/prompt', { request: { requestId: rpcId, sessionId: id, mode: 'queue', content, clientTimeZone: tz() } })
        }
      } else throw e
    }
    s.agentAvailable = true   // RPC 受理即该会话持有活 Agent（上级可用性也是成员输入的前提）
    if (s.subagent && s.parentSessionId) { const ps = S.sessions.get(s.parentSessionId); if (ps) ps.agentAvailable = true }
    // RPC 已受理 → 传输完成。分两种呈现：
    //  - 真正排队（本轮还在跑）：消息还没进对话流，撤下乐观气泡，交给输入框上方的排队 chip。
    //    重进会话后宿主快照本来就是这个形态（快照不含未消费的排队消息），此前实时路径与之
    //    不一致，表现即「排队的消息混在对话流里、chip 不出现，退出重进才正常」。
    //  - 其余（空闲新开一轮 / 插话）：气泡保留，等 user/message 事件到达后就地转正（rpcId 匹配）
    if (finalMode === 'queue' && s.running) {
      const i = s.items.indexOf(item)
      if (i >= 0) s.items.splice(i, 1)
      if (S.current === id) { renderChat(s); renderQueueStrip(s) }
    } else {
      item.pending = false
      item.sent = true
      if (S.current === id) scheduleRender(s)
    }
  } catch (e) {
    item.pending = false; item.failed = true
    if (S.current === id) renderChat(s)
    const isTimeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError')
    const em = String((e && e.message) || '')
    const subagentHint = s.subagent && /parent.*not live|parent-unavailable/i.test(em)
      ? '上级会话未在线：先在上级会话发一条消息，再回来继续。'
      : s.subagent && /delivery-unavailable/i.test(em) ? '上级会话暂时不能恢复这个子会话，稍后再试。' : null
    toast(isTimeout ? '网络超时，未送达 — 点气泡上的重试' : subagentHint || '发送失败：' + em, true)
  }
}
function retrySend(s, item) {
  const i = s.items.indexOf(item)
  if (i >= 0) s.items.splice(i, 1)
  sendPrompt(s.id, item.text, item.images, null, item.rpcId, item.fileParts)  // 沿用原 id：宿主幂等去重，避免双发
}
async function cancelSession(id) {
  const s = S.sessions.get(id)
  try {
    if (s && s.subagent) {
      // 子会话停止走父地址授权；一次性子会话没有可停的轮
      if (subagentReadonly(s)) { toast('只读会话没有可停止的任务', true); return }
      if (!s.parentSessionId) throw new Error('缺少父会话地址')
      await rpc('subagents/interruptByParent', { childSessionId: id, parentSessionId: s.parentSessionId, mode: 'continuable' })
    } else {
      await rpc('session/cancel', { request: { sessionId: id } })
    }
    toast('已发送停止 ■')
  } catch (e) { toast(e.message, true) }
}

/* ================= 会话设置面板（模型 / 权限） ================= */
let sheetSession = null
function loadModels(s) {
  rpc('session/modelCatalog', {})
    .then((v) => {
      s.models = v
      if (sheetSession === s.id) refreshSheetViews(s)
      if (S.current === s.id && s.items.some((x) => x.kind === 'sys' && x.modelSel)) scheduleRender(s)   // 目录到了：模型标记行从原始 id 换成正式名
    })
    .catch((e) => { s.models = { error: e.message }; if (sheetSession === s.id) refreshSheetViews(s) })
}
/* 目录里的显示名（含强度）；目录没到就退回原始 id */
function modelNameOf(s, sel) {
  let name = sel.model, ef = sel.reasoningEffort || ''
  if (s && s.models && Array.isArray(s.models.groups)) {
    outer: for (const g of s.models.groups) {
      if (g.id !== sel.provider) continue
      for (const m of g.models || []) {
        if (m.id !== sel.model) continue
        name = m.name
        const efs = m.reasoning && m.reasoning.efforts
        const ef2 = efs && efs.find((x) => x.id === sel.reasoningEffort)
        if (ef2) ef = ef2.name
        break outer
      }
    }
  }
  return name + (ef ? ' · ' + ef : '')
}
function openSheet(s) {
  sheetSession = s.id
  closeSubPanel()
  renderSheet(s)
  const sc = $('#sheet-content')
  if (sc) sc.scrollTop = 0   // 每次打开从顶部开始；投影刷新不抢用户滚动位置
  ovSet('sheet-overlay', true)
  if (!s.models) loadModels(s)
  if (!permOptionsOf(s)) loadPermCatalog()
}
/* 宿主的 permissions 投影只有 currentValue；可选值来自进程级目录 Remote（旧版宿主才在投影里带 options） */
function loadPermCatalog() {
  if (S.permCatalog || S._permCatalogLoading) return
  S._permCatalogLoading = true
  S._permCatalogError = null
  rpc('permissionPresets/catalog', {})
    .then((v) => {
      if (!v || !Array.isArray(v.options)) throw new Error('权限目录为空')
      S.permCatalog = v
    })
    .catch((e) => { S._permCatalogError = e.message || '加载失败' })
    .finally(() => {
      S._permCatalogLoading = false
      const s = sheetSession && S.sessions.get(sheetSession)
      if (s) refreshSheetViews(s)
    })
}
function permOptionsOf(s) {
  if (s && s.permissions && Array.isArray(s.permissions.options) && s.permissions.options.length) return s.permissions.options
  if (S.permCatalog && Array.isArray(S.permCatalog.options)) return S.permCatalog.options
  return null
}
function ovSet(id, open) {
  const ov = document.getElementById(id)
  if (!ov) return
  ov.classList.toggle('open', open)
  ov.setAttribute('aria-hidden', open ? 'false' : 'true')
  if (!open) stopVideos(ov)  // 关单时别让内联视频继续在后台出声/耗流量
  if (typeof ovPush === 'function') { open ? ovPush(id) : ovPop(id) }
}
function closeSheet() { sheetSession = null; closeSubPanel(); ovSet('sheet-overlay', false) }

/* ---- ⋯ 菜单二级推送面板（方案 A）：菜单永远一屏，选值类操作最多深一级 ---- */
let subPanelKind = null   // 'model' | 'perm' | 'send' | 'stats' | null
function openSubPanel(kind, title, build) {
  subPanelKind = kind
  $('#sub-title').textContent = title
  const body = $('#sub-body')
  body.classList.remove('mp-fit')   // mp-fit：模型选择器专用的「外层不滚、两栏各自滚」布局
  body.textContent = ''
  body.scrollTop = 0
  build(body)
  const sub = $('#sheet-sub')
  sub.classList.add('in')
  sub.setAttribute('aria-hidden', 'false')
}
function closeSubPanel() {
  qPanel = null
  subPanelKind = null
  const sub = $('#sheet-sub')
  if (sub) { sub.classList.remove('in'); sub.setAttribute('aria-hidden', 'true') }
}
/* 菜单 + 当前打开的二级面板一起刷新（投影/目录异步到位时用） */
function refreshSheetViews(s) {
  if (sheetSession !== s.id) return
  renderSheet(s)
  if (subPanelKind === 'model') renderModelPanel(s)
  else if (subPanelKind === 'perm') renderPermPanel(s)
  else if (subPanelKind === 'send') renderSendPanel(s)
  else if (subPanelKind === 'stats') renderStatsPanel(s)

}
/* 当前模型的展示名（含强度），如「glm-5.3 · Max」 */
function modelLabel(s) {
  const m = s.models
  if (!m) return '加载中…'
  if (m.error) return '加载失败'
  const cur = s.modelSel || m.default
  if (!cur) return ''
  let name = cur.model, effort = ''
  for (const g of m.groups || []) {
    if (g.id !== cur.provider) continue
    for (const mod of g.models || []) {
      if (mod.id !== cur.model) continue
      name = mod.name
      const efs = mod.reasoning && mod.reasoning.efforts
      const ef = efs && efs.find((x) => x.id === cur.reasoningEffort)
      if (ef) effort = ' · ' + ef.name
    }
  }
  return name + effort
}

async function applyModel(s, group, mod, effort) {
  try {
    const v = await rpc('session/selectModel', { request: { sessionId: s.id, provider: group.id, model: mod.id, ...(effort ? { reasoningEffort: effort } : {}) } })
    if (v && v.selected) s.modelSel = v.selected
    refreshSheetViews(s)
    vibrate(10)
    const label = mod.name + (effort ? ' · ' + effort : '')
    toast(s.running ? '已切换：' + label + '（下一轮生效）' : '已切换：' + label)
  } catch (e) { toast('切换失败：' + e.message, true) }
}
async function applyPermission(s, opt) {
  try {
    // 与桌面端一致：走 commands/execute 远程调用派发 /permission 斜杠命令
    const v = await rpc('commands/execute', { agentId: s.id, line: '/permission ' + opt.value, submittedAttachments: [] })
    vibrate(10)
    if (!v) { toast('命令不可用', true); return }
    if (v.result && v.result.kind !== 'success') { toast(v.result.text || '切换失败', true); return }
    // 修「提示成功但界面没动」：control 流不一定广播该投影，先乐观更新 ✓，
    // 再用 session/list（唯一事实源）对齐真实值
    s.permissions = { ...(s.permissions || {}), currentValue: opt.value }
    refreshSheetViews(s)
    toast('权限已切换：' + permLabel(opt.value))
    loadBaseSoon()
  } catch (e) { toast('切换失败：' + e.message, true) }
}
let baseSoonTimer = null
function loadBaseSoon() {
  if (baseSoonTimer) return
  baseSoonTimer = setTimeout(() => { baseSoonTimer = null; loadBase() }, 500)
}

/* ⋯ 菜单：顶部会话身份卡（Session ID / 路径点按即可复制）+ 分组设置。
   旧版每行一张卡、没有分组，直接拿会话名当菜单标题，整屏像一张调试清单；
   现在改为 iOS 式分组卡 + 行图标，身份信息与操作入口分层。 */
function renderSheet(s) {
  const c = $('#sheet-content')
  if (!c) return
  c.textContent = ''
  const activate = (node, fn) => {
    node.onclick = fn
    node.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn() } }
    return node
  }

  // ---- 会话身份卡：标题 + 两个可复制的技术字符串 ----
  const info = el('div', 'ms-info')
  info.appendChild(el('div', 'ms-info-title', chatTitleOf(s)))
  const infoRow = (label, value, emptyText) => {
    const txt = el('div', 'ms-info-txt')
    txt.appendChild(el('div', 'ms-info-label', label))
    txt.appendChild(el('div', 'ms-info-val' + (value ? '' : ' empty'), value || emptyText))
    const copyBtn = el('span', 'ms-info-copy')
    copyBtn.appendChild(icon('copy', 16))
    const row = activate(btnize(el('div', 'ms-info-row')), () => {
      if (!value) { toast(emptyText, true); return }
      copyText(value, (ok) => {
        if (!ok) { toast('复制失败，请重试', true); return }
        vibrate(8)
        row.classList.add('copied')
        copyBtn.textContent = ''
        copyBtn.appendChild(icon('check', 16))
        clearTimeout(row._copyTimer)
        row._copyTimer = setTimeout(() => {
          row.classList.remove('copied')
          copyBtn.textContent = ''
          copyBtn.appendChild(icon('copy', 16))
        }, 1400)
        toast(label === '路径' ? '已复制路径' : '已复制 ' + label)
      })
    })
    row.setAttribute('aria-label', '复制' + label)
    row.append(txt, copyBtn)
    return row
  }
  info.appendChild(infoRow('Session ID', s.id, '暂不可用'))
  info.appendChild(infoRow('路径', s.cwd, '尚未加载'))
  c.appendChild(info)

  // ---- 分组卡：行间细分隔线，不再每行一张卡 ----
  const group = (label) => {
    c.appendChild(el('div', 'ms-group-label', label))
    const box = el('div', 'ms-group')
    c.appendChild(box)
    return box
  }
  const menuRow = (box, opts) => {
    const r = activate(btnize(el('div', 'ms-row' + (opts.danger ? ' danger' : ''))), opts.onClick)
    const ic = el('span', 'ms-row-ic')
    ic.appendChild(icon(opts.icon, 17))
    const mid = el('div', 'ms-row-mid')
    mid.appendChild(el('div', 'ms-row-name', opts.name))
    if (opts.desc) mid.appendChild(el('div', 'ms-row-desc', opts.desc))
    r.append(ic, mid)
    if (opts.value) r.appendChild(el('span', 'ms-row-val', opts.value))
    if (!opts.noChev) {
      const ch = el('span', 'ms-row-chev')
      ch.appendChild(icon('chev', 14))
      r.appendChild(ch)
    }
    box.appendChild(r)
    return r
  }

  // ---- 对话：团队（有才出现）/ 模型 / 权限 / 运行中发送 / 自动朗读 ----
  const talk = group('对话')
  {
    const teamRoot = teamRootOf(s)
    const teamSt = teamRoot ? teamStats(teamRoot) : null
    if (teamSt && hasTeamView(teamRoot)) {
      menuRow(talk, { icon: 'team', name: '团队', value: teamSt.total + ' 名成员 · ' + teamSt.running + ' 运行中', onClick: () => { closeSheet(); openTeamSheet(s) } })
    }
  }
  // 子会话入口不再藏在 ⋯ 里：会话页顶部的相关会话条直接展示并可切换。
  // 团队成员的入口仍由团队条/团队面承载。
  if (!s.subagent) {
    menuRow(talk, { icon: 'brain', name: '模型', value: modelLabel(s), onClick: () => openModelPanel(s) })
    const perms = s.permissions
    const permName = () => {
      if (!perms) return '加载中…'
      return permLabel(perms.currentValue)
    }
    menuRow(talk, { icon: 'lock', name: '权限', value: permName(), onClick: () => openPermPanel(s) })
  }
  menuRow(talk, { icon: 'bolt', name: '运行中发送', value: busyEnter() === 'queue' ? '排队' : '插话', onClick: () => openSendPanel(s) })
  // 朗读三项：模式切换在顶栏胶囊（文字/朗读/语音），菜单里只留「听什么、听多快」的补充
  menuRow(talk, {
    icon: 'file', name: '查看朗读稿', desc: '屏幕原文 vs 实际播报的口语稿',
    value: VOICE.lastScriptItem ? '' : '还没播过',
    onClick: () => { closeSheet(); openScriptSheet(s) },
  })
  menuRow(talk, { icon: 'speaker', name: '语速', value: fmtRate(TTS.rate), onClick: () => openRatePanel(s) })

  // ---- 内容：任务清单（有才出现）/ 工作区文件 / 统计 / 复制全部对话 ----
  const data = group('内容')
  if (s.todos && s.todos.length) {
    const st = todoStats(s)
    menuRow(data, { icon: 'todo', name: '任务清单', value: st.allDone ? '全部完成' : st.done + '/' + st.total + ' 已完成', onClick: () => { closeSheet(); openTaskSheet(s) } })
  }
  menuRow(data, { icon: 'folder', name: '工作区文件', desc: '浏览目录 · 预览 / 分享', onClick: () => { closeSheet(); openWsSheet(s) } })
  const p = s.ctxPressure
  const statVal = p && p.contextWindow ? Math.round(p.pressureTokens / p.contextWindow * 100) + '% · ' + fmtCtxTok(p.pressureTokens) : '—'
  menuRow(data, { icon: 'chart', name: '统计', value: statVal, onClick: () => openStatsPanel(s) })
  menuRow(data, {
    icon: 'copy',
    name: '复制全部对话',
    desc: '导出为纯文本，粘贴到任何地方',
    noChev: true,   // 就地动作（不进入下一级），与导航行区分
    onClick: () => {
      copyText(sessionText(s), (ok) => {
        vibrate(10)
        if (ok) toast('已复制 ' + s.items.filter((i) => i.kind === 'user' || i.kind === 'assistant').length + ' 条消息')
        else toast('复制失败，请重试', true)
      })
    },
  })

  // ---- 管理：重命名 / 分叉 / 归档（成员子会话由上级管理，不在这里给会失败的操作） ----
  if (s.subagent) {
    c.appendChild(el('div', 'ms-group-label', '管理'))
    c.appendChild(el('div', 'sheet-note', '成员子会话的模型 / 权限 / 重命名 / 归档由上级会话管理。'))
  } else {
  const manage = group('管理')
  const t = s.title || ''
  menuRow(manage, { icon: 'pencil', name: '重命名', value: t.length > 14 ? t.slice(0, 14) + '…' : (t || '未命名'), onClick: () => openRenamePanel(s) })
  menuRow(manage, {
    icon: 'fork',
    name: '分叉',
    desc: '从最近完成的轮复制出新会话',
    noChev: true,
    onClick: async () => {
      vibrate(8)
      try {
        closeSheet()
        toast('正在分叉…')
        const v = await rpc('session/fork', { request: { sessionId: s.id } })
        toast('已分叉 ✓ 正在打开')
        location.hash = '#/s/' + v.sessionId
        flushForkTail(v.sessionId)
      } catch (e) { toast('分叉失败：' + e.message, true) }
    },
  })
  menuRow(manage, {
    icon: 'archive',
    name: '归档',
    desc: '从列表收起，可在桌面端恢复',
    danger: true,
    noChev: true,
    onClick: async () => {
      vibrate(8)
      try {
        const av = await rpc('workspace/archiveSession', { request: { sessionId: s.id } })
        if (av && Array.isArray(av.archivedSessionIds)) S.archived = new Set(av.archivedSessionIds)
        S.sessions.delete(s.id)
        closeSheet()
        location.hash = '#/'   // 当前会话没了：回主页
        renderList()
        toast('已归档（可在桌面端恢复）')
      } catch (e) { toast('归档失败：' + e.message, true) }
    },
  })
  }
  c.appendChild(el('div', 'ms-foot', 'DSH PWA · v1.23.0'))
}
/* 重命名：⋯ → 会话 → 重命名，就地编辑保存 */
function openRenamePanel(s) {
  openSubPanel('rename', '重命名', (body) => {
    body.classList.add('rn-body')
    const box = el('div', 'ren-box')
    box.contentEditable = 'plaintext-only'
    if (box.contentEditable !== 'plaintext-only') box.contentEditable = 'true'
    box.dataset.ph = '输入新标题'
    box.textContent = s.title || ''
    const save = async () => {
      const t = editableText(box).replace(/\n+/g, ' ').trim()
      if (!t) { toast('标题不能为空', true); return }
      vibrate(8)
      try {
        const v = await rpc('session/rename', { request: { sessionId: s.id, title: t } })
        if (v && v.title !== undefined) s.title = v.title   // 用宿主回的规整标题（随后 session/title 事件也会到）
        s._titleAt = Date.now()   // 同左滑改名：短窗内本地胜出，挡在途旧帧
        closeSubPanel(); closeSheet()
        renderListSoon()
        renderChat(s, true)   // 顶部标题/列表刷新
        toast('已重命名 ✓')
      } catch (e) { toast('重命名失败：' + e.message, true) }
    }
    const btn = el('button', 'ren-save', '保存')
    btn.type = 'button'
    btn.onclick = save
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save() } })
    body.appendChild(el('div', 'sheet-note', '标题用于会话列表与桌面端同步显示。'))
    body.appendChild(box)
    body.appendChild(btn)
    setTimeout(() => { box.focus(); document.getSelection().selectAllChildren(box) }, 180)   // 等面板滑入再聚焦全选
  })
}
/* ---- 模型面板：当前模型置顶（强度就在旁边，选完模型立刻能调强度）+ 分组清单 ---- */
function openModelPanel(s) {
  openSubPanel('model', '模型', () => renderModelPanel(s))
}
function renderModelPanel(s) {
  const body = $('#sub-body')
  if (!body) return
  const oldSc = body.querySelector('.mp-left') || body.querySelector('.mp-cols.one')   // 清空前同步读旧滚动（事件有竞态，直接读最稳）
  if (oldSc) mpLeftScroll = oldSc.scrollTop
  body.classList.add('mp-fit')   // 外层不再滚动：两栏各自滚（右栏内容短时触摸才不会把整块带着走）
  body.textContent = ''
  const m = s.models
  if (!m) { body.appendChild(el('div', 'sheet-note', '加载中…')); return }
  if (m.error) {
    const note = el('div', 'sheet-note', '加载失败：' + m.error)
    const retry = el('button', 'sheet-retry', '重试')
    retry.type = 'button'
    retry.onclick = () => { s.models = null; loadModels(s); body.appendChild(el('div', 'sheet-note', '加载中…')) }
    note.appendChild(retry)
    body.appendChild(note)
    return
  }
  const cur = s.modelSel || m.default
  const apply = (g, mod, effort) => applyModel(s, g, mod, effort)
  renderModelPickerInto(body, m, cur, apply, s)
}
/* 共享选择器（两栏式）：左＝模型清单，右＝选中模型的思考强度（选了模型才出现）。
   会话面板与新会话页共用；apply 由调用方决定（RPC 切换 / 本地记录）。 */
let mpLeftScroll = null   // 左列滚动位置：apply 后整面板重渲染，别把用户刚滚到的位置丢掉
function renderModelPickerInto(body, m, cur, apply, s) {
  // 运行中切换：明确「下一轮生效」，别让人以为当前这轮就换了
  if (s && s.running && s.modelLastUsed) {
    const lu = s.modelLastUsed
    if (lu.provider !== cur.provider || lu.model !== cur.model || lu.reasoningEffort !== cur.reasoningEffort) {
      body.appendChild(el('div', 'sheet-note', '本轮仍在用 ' + modelNameOf(s, lu) + '，下一条消息起才用新的选择'))
    }
  }
  // 选中模型有强度才分两栏；没有就整栏只放模型列表（右栏根本不出现）
  const curMod = (() => {
    for (const g of m.groups || []) for (const mod of g.models || []) if (g.id === cur.provider && mod.id === cur.model) return mod
    return null
  })()
  const hasEfs = !!(curMod && curMod.reasoning && curMod.reasoning.efforts && curMod.reasoning.efforts.length)
  const cols = el('div', hasEfs ? 'mp-cols' : 'mp-cols one')
  const left = el('div', 'mp-left')
  const right = hasEfs ? el('div', 'mp-right') : null
  // 左栏：模型（分组小标题 + 紧凑行）
  for (const g of m.groups || []) {
    left.appendChild(el('div', 'mp-grp', g.name))
    for (const mod of g.models || []) {
      const isCur = g.id === cur.provider && mod.id === cur.model
      const row = btnize(el('div', 'mp-mod' + (isCur ? ' sel' : '')))
      const nm = el('span', 'mp-name', mod.name)
      row.appendChild(nm)
      const hasEfs = !!(mod.reasoning && mod.reasoning.efforts && mod.reasoning.efforts.length)
      if (!hasEfs) row.appendChild(el('span', 'mp-tag', '无强度'))
      row.onclick = () => {
        if (isCur) return
        vibrate(8)
        apply(g, mod, (mod.reasoning && mod.reasoning.defaultEffort) || undefined)
      }
      left.appendChild(row)
    }
  }
  // 右栏：选中模型的说明 + 思考强度（只在有强度的模型上出现）
  if (right) renderMpRight(right, m, cur, apply)
  cols.append(left)
  if (right) cols.appendChild(right)
  body.appendChild(cols)
  for (const f of m.failures || []) body.appendChild(el('div', 'sheet-note', '⚠️ ' + f.name + '：' + f.message))
  // 滚动位置保留：两栏时滚的是左栏自身，单栏时滚的是外层容器（.mp-left 此时 overflow:visible）
  const scroller = hasEfs ? left : cols
  if (mpLeftScroll != null) scroller.scrollTop = mpLeftScroll
}
/* 右栏内容：说明 + 强度单选列表（说明直接展示，不再藏在触屏看不见的 title 里） */
function renderMpRight(right, m, cur, apply) {
  right.textContent = ''
  const curMod = (() => {
    for (const g of m.groups || []) for (const mod of g.models || []) if (g.id === cur.provider && mod.id === cur.model) return mod
    return null
  })()
  const curGrp = (() => {
    for (const g of m.groups || []) for (const mod of g.models || []) if (g.id === cur.provider && mod.id === cur.model) return g
    return null
  })()
  right.appendChild(el('div', 'mp-grp', '思考强度' + (curMod ? ' · ' + curMod.name : '')))
  if (curMod && curMod.description) right.appendChild(el('div', 'mp-desc', curMod.description))
  const efs = curMod && curMod.reasoning && curMod.reasoning.efforts
  if (efs && efs.length) {
    for (const ef of efs) {
      const row = btnize(el('div', 'mp-ef' + (ef.id === cur.reasoningEffort ? ' sel' : '')))
      row.appendChild(el('span', 'nm', ef.name))
      if (ef.description) row.appendChild(el('span', 'ds', ef.description))
      row.onclick = () => {
        if (ef.id === cur.reasoningEffort || !curGrp) return
        vibrate(8)
        apply(curGrp, curMod, ef.id)
      }
      right.appendChild(row)
    }
  }
}
/* ---- 问过的问题：先出当前窗口已知的，再逐页往前补（边补边追加，不让人干等） ---- */
function windowQuestions(s) {
  const seen = new Set()
  const out = []
  for (const it of s.items) {
    if (!it || it.kind !== 'user') continue
    const k = it.seq != null ? 's' + it.seq : 't' + it.time
    if (seen.has(k)) continue
    seen.add(k)
    out.push(it)
  }
  out.sort((a, b) => (a.time || 0) - (b.time || 0))
  return out
}
/* 累加器：窗口已知 + 已经翻到的更早页（时间正序，旧→新）。面板随时读它渲染。 */
function qAcc(s) {
  // 又有新消息进窗口 → 缓存作废重建（扫描进行中先不动，免得把累加器抽掉）
  if (s._qStale && !s._qScan) { s._qAcc = null; s._qAll = null; s._qTotal = undefined; s._qStale = false }
  if (!s._qAcc) s._qAcc = windowQuestions(s)
  return s._qAcc
}
/* 全量扫描：逐页往前翻，每页到达就追加进累加器并通知打开着的面板；完整跑完才缓存为全量 */
function scanQuestions(s) {
  if (s._qAll) return Promise.resolve({ list: s._qAll, complete: true })
  if (s._qScan) return s._qScan
  const acc = qAcc(s)
  const seen = new Set(acc.map((it) => (it.seq != null ? 's' + it.seq : 't' + it.time)))
  s._qScan = (async () => {
    let through = s.oldestSeq, hasMore = s.hasMore, guard = 0, complete = true
    while (hasMore && through != null && through > 0 && guard++ < 60) {
      if (S.current !== s.id) { complete = false; break }   // 用户已经走了，别再烧请求
      let v = null
      try { v = await rpc('session/page', { request: { address: followAddress(s.id), throughSeq: through - 1, maxMessages: 200 } }) }
      catch (e) { complete = false; break }
      const recs = v.records || []
      if (!recs.length) break
      const tmp = { items: [], callArgs: new Map(), live: null, _todoCalls: new Set(), _pendingCalls: [], _thinkBuf: '' }
      for (const rec of recs) foldEvent(tmp, rec.event || rec, undefined, { historical: true })
      const fresh = []
      for (const it of tmp.items) {
        if (!it || it.kind !== 'user') continue
        const k = it.seq != null ? 's' + it.seq : 't' + it.time
        if (seen.has(k)) continue
        seen.add(k)
        fresh.push(it)
      }
      if (fresh.length) {
        fresh.sort((a, b) => (a.time || 0) - (b.time || 0))
        s._qAcc = fresh.concat(s._qAcc)
        qPanelAppend(s, fresh)
      }
      const first = recs[0].event || recs[0]
      if (typeof first.seq === 'number') through = first.seq
      hasMore = !!v.hasMore
    }
    if (complete) s._qAll = s._qAcc
    s._qTotal = s._qAcc.length
    qPanelDone(s, complete)
    // 菜单里的计数就地更新；但面板开着时别重渲染（会把用户滚到的位置顶回顶部）
    if (sheetSession === s.id && subPanelKind !== 'questions') refreshSheetViews(s)
    return { list: s._qAcc, complete }
  })().finally(() => { s._qScan = null })
  return s._qScan
}
let qPanel = null   // 打开着的提问抽屉（增量追加 / 收尾改文案用）
function mkQRow(s, it, numEl, close) {
  const row = el('button', 'qrow')
  row.type = 'button'
  const rk = itemKey(it)
  if (rk) row.dataset.k = rk   // 与对话流里的条目同键：打开清单时按它定位「当前所在的问题」
  const no = el('span', 'qi', numEl)
  const txt = el('span', 'qt', it.text || '[图片]')
  // 日期 + 时间：跨天/跨年的问题也能一眼分辨
  const tm = el('span', 'qm', fmtTime(it.time))   // fmtTime 自带 今天/昨天/M月D日/[年份] 分层
  row.append(no, txt, tm)
  row.onclick = () => { vibrate(8); close(); jumpToItem(s, it) }
  return { row, no }
}
/* 把问题列表渲染进给定容器（⋯ 子面板 / 微信式浮窗抽屉共用）：
   立即出当前已知的，扫描在后台继续，扫到一页就追加一页 */
/* 用户当前所在的提问：对话时间线里视野上沿之上的最后一条用户消息
   （正在读它的回答；在底部/跟随时自然就是最新一条） */
function nearestQuestionKey() {
  const sc = chatScrollEl()
  if (!sc) return null
  const scTop = sc.getBoundingClientRect().top
  let best = null
  let first = null
  for (const n of sc.querySelectorAll('.msg.user')) {
    if (!first) first = n
    if (n.getBoundingClientRect().top - scTop <= 64) best = n
    else break
  }
  const hit = best || first   // 视野上方一条都没有（在窗口最顶端）→ 取下方第一条
  return hit ? (hit.dataset.k || null) : null
}
function buildQuestionList(s, listEl, footEl, close, focusKey) {
  listEl.textContent = ''
  if (footEl && footEl !== listEl) footEl.textContent = ''
  const acc = qAcc(s)
  const list = el('div', 'q-list')
  const nums = []
  for (const it of acc) {   // 和对话时间线一致：最旧在上、最新在下（打开停在最新）
    const { row, no } = mkQRow(s, it, '·', close)
    nums.push(no)
    list.appendChild(row)
  }
  if (acc.length) listEl.appendChild(list)
  const foot = el('div', 'q-foot')
  const spin = el('span', 'q-spin')
  const label = el('span', null, '')
  foot.append(spin, label)
  ;(footEl || listEl).appendChild(foot)
  qPanel = { sid: s.id, list, scroller: listEl, nums, spin, label, total: acc.length, done: !!s._qAll, complete: !!s._qAll, empty: !acc.length && !s.hasMore, close, pinned: true }
  if (s._qAll) qPanelNumber(acc)   // 命中缓存：序号直接给最终值
  qPanelRefreshFoot()
  if (!s._qAll && !qPanel.empty) scanQuestions(s)
  // 定位：给了 focusKey 就以「当前所在的问题」为中心（闪一下）；否则停在最新一条（列表底部）
  const focusRow = focusKey ? listEl.querySelector('.qrow[data-k="' + focusKey + '"]') : null
  qPanel.focusKey = focusRow ? focusKey : null
  qPanel.focused = false        // 还没居中过（首开行数少、列表不可滚时等追加/收尾再居中）
  qPanel.touched = false        // 用户在抽屉里滚过就让位
  if (focusRow) {
    focusRow.classList.remove('q-flash')
    void focusRow.offsetWidth
    focusRow.classList.add('q-flash')
    setTimeout(() => focusRow.classList.remove('q-flash'), 1800)
  }
  if (listEl.scrollHeight > listEl.clientHeight) {
    if (qPanel.focusKey) qCenterFocus(listEl)
    else { listEl._selfAt = Date.now(); listEl.scrollTop = listEl.scrollHeight }
  }
}
/* 把「当前所在的问题」那行居中；列表还不可滚时先记着（追加/收尾后再居中） */
function qCenterFocus(listEl) {
  if (!qPanel || !qPanel.focusKey || qPanel.touched) return   // 用户碰过就让位；没碰过每次追加后重新居中（首开列表短，居中会随列表长全而收敛）
  const row = listEl.querySelector('.qrow[data-k="' + qPanel.focusKey + '"]')
  if (!row) return
  listEl._selfAt = Date.now()   // 自己的程序化滚动，别被当成用户滚动
  listEl.scrollTop = Math.max(0, row.getBoundingClientRect().top - listEl.getBoundingClientRect().top + listEl.scrollTop - listEl.clientHeight / 2 + row.offsetHeight / 2)
  qPanel.focused = true
  qPanel.pinned = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 40   // 恰好是最新一条时保持吸底
}
function qPanelRefreshFoot() {
  if (!qPanel) return
  if (qPanel.empty) {
    qPanel.spin.style.display = 'none'
    qPanel.label.textContent = '这个对话里还没有你发过的消息'
    return
  }
  if (qPanel.done) {
    qPanel.spin.style.display = 'none'
    qPanel.label.textContent = qPanel.complete ? '共 ' + qPanel.total + ' 条 · 已全部加载' : '共 ' + qPanel.total + ' 条（还有更早的没取完）'
  } else {
    qPanel.spin.style.display = ''
    qPanel.label.textContent = qPanel.total ? '正在加载更早的提问…（已显示 ' + qPanel.total + ' 条）' : '正在加载全部提问…'
  }
}
function qPanelAppend(s, freshAsc) {
  // 目标必须是「还活着」的列表：重建/收起后旧容器已脱离 DOM，往它追加没人看得见
  if (!qPanel || qPanel.sid !== s.id || !qPanel.list.isConnected) return
  const list = qPanel.list
  const sc = qPanel.scroller   // 滚动容器（qPanel.list 只是它的内容子节点，不能 scrollTop）
  const gap = sc.scrollHeight - sc.scrollTop   // 保持视野：往上插内容不把位置顶走
  for (let i = 0; i < freshAsc.length; i++) {   // 更早的一页：作为一组插到最上面（列表仍是时间线顺序）
    const { row, no } = mkQRow(s, freshAsc[i], '·', qPanel.close)
    qPanel.nums.unshift(no)   // 序号元素同步前插，收尾填号才对得上
    list.prepend(row)
  }
  qPanel.total += freshAsc.length
  sc._selfAt = Date.now()   // 自己的程序化滚动：别被滚动监听当成用户碰过（那会废掉定位居中）
  if (qPanel.pinned) sc.scrollTop = sc.scrollHeight   // 还没开始往上翻读：一直吸在最新一条
  else sc.scrollTop = sc.scrollHeight - gap           // 已经在读了：视野不动
  if (sc.scrollHeight > sc.clientHeight) qCenterFocus(sc)   // 首开时行数不够没居中成：现在补（没被用户碰过就每次追加后重居中，随列表长全收敛）
  qPanelRefreshFoot()
}
/* 序号＝从最早数起第几条：全量到位后才填，避免边加载边跳号（列表是时间线顺序，第 i 行就是第 i+1 条） */
function qPanelNumber(acc) {
  if (!qPanel) return
  qPanel.nums.forEach((no, i) => { no.textContent = String(i + 1) })
}
function qPanelDone(s, complete) {
  if (!qPanel || qPanel.sid !== s.id) return
  qPanel.done = true
  qPanel.complete = !!complete
  qPanelNumber(qAcc(s))
  if (qPanel.focusKey) qCenterFocus(qPanel.scroller)          // 有定位目标：居中到当前问题
  else if (qPanel.pinned) { qPanel.scroller._selfAt = Date.now(); qPanel.scroller.scrollTop = qPanel.scroller.scrollHeight }   // 全量落地：吸回最新一条
  qPanelRefreshFoot()
}
/* ---- 微信式浮窗把手：藏在右边缘，点开就是完整的提问列表（全量，不只是当前屏） ---- */
function openQDrawer() {
  const s = S.current ? sess(S.current) : null
  if (!s) return
  vibrate(8)
  const d = $('#q-drawer'), scrim = $('#q-scrim'), h = $('#q-handle')
  d.classList.add('open'); d.setAttribute('aria-hidden', 'false')
  scrim.classList.add('open')
  h.setAttribute('aria-expanded', 'true'); h.classList.add('hidden')
  buildQuestionList(s, $('#qd-list'), $('#qd-foot'), closeQDrawer, nearestQuestionKey())   // 定位到对话里当前所在的问题（在底部时自然就是最新一条）
  const ql = $('#qd-list')
  if (ql && !ql._pinWired) {
    ql._pinWired = true
    // 让位只认真实输入（touch/滚轮）：scroll 事件区分不了程序化还是用户（重负载下事件派发能滞后上百毫秒）
    ql.addEventListener('touchstart', () => { if (qPanel) qPanel.touched = true }, { passive: true })
    ql.addEventListener('wheel', () => { if (qPanel) qPanel.touched = true }, { passive: true })
    ql.addEventListener('scroll', () => {
      if (qPanel && qPanel.list === ql.querySelector('.q-list')) qPanel.pinned = ql.scrollHeight - ql.scrollTop - ql.clientHeight < 40
    }, { passive: true })
  }
}
function closeQDrawer() {
  qPanel = null   // 抽屉的列表容器卸载了，别再往它追加
  const d = $('#q-drawer'), scrim = $('#q-scrim'), h = $('#q-handle')
  if (!d) return
  d.classList.remove('open'); d.setAttribute('aria-hidden', 'true')
  scrim.classList.remove('open')
  if (h) { h.setAttribute('aria-expanded', 'false'); h.classList.remove('hidden') }
}
/* 定位到某条消息：不在当前窗口就向前翻页找，然后居中 + 高亮闪一下 */
async function jumpToItem(s, ref) {
  // 引用可能来自「翻全历史」收集的临时对象：按 seq/time/文本 匹配，而不是对象同一性
  const match = (it) => it && it.kind === 'user' && (
    (ref.seq != null && it.seq === ref.seq) ||
    (ref.seq == null && ref.time != null && it.time === ref.time) ||
    (ref.seq == null && ref.time == null && (it.text || '').slice(0, 24) === (ref.text || '').slice(0, 24))
  )
  s.follow = false
  const sc = chatScrollEl()
  const locate = () => {
    const item = s.items.find(match)
    if (!item || !sc) return null
    const key = item.rpcId || item.time
    let node = key ? sc.querySelector('[data-q="' + key + '"]') : null
    if (!node) {
      // 兜底：按文本+类型找（rpcId/time 都可能有极端重复）
      const want = (item.text || '').slice(0, 24)
      for (const n of sc.querySelectorAll('.msg.user .bubble')) {
        if (want && n.textContent.slice(0, 24) === want) { node = n.closest('.msg'); break }
      }
    }
    return node
  }
  if (S.current !== s.id) return
  // 已在窗口里：直接定位，别整条重建——大会话下重建要几十上百毫秒，这就是「点完要等一会」的根因
  let node = locate()
  if (!node && s.items.some(match)) { renderChat(s); node = locate() }   // DOM 还没刷出来：补一次重建再找
  if (!node) {
    if (await seekToQuestion(s, ref).catch(() => false)) {
      renderChat(s)
      node = locate()
    }
  }
  if (!node) {
    // 不在窗口：往前翻页找，找到后一次性重建再定位（兜底路径）
    let guard = 0
    while (!s.items.some(match) && s.hasMore && guard++ < 300) {
      // 预取链上可能正有一页在飞：等它落地，不占翻页名额
      if (s._loadingEarlier) { guard--; await new Promise((r) => setTimeout(r, 100)); continue }
      await loadEarlier(s, { maxMessages: 200, render: false }).catch(() => {})   // 跳转只要数据：大页、不逐页渲染，找到再一次性渲染
    }
    if (S.current !== s.id) return
    renderChat(s)
    node = locate()
  }
  if (!node) return
  node.scrollIntoView({ block: 'center', behavior: 'auto' })   // 必须瞬时定位（smooth 动画会被 80ms 一轮的重建销毁目标节点而中断）
  flashJumped(s, node)
}
/* 跳转高亮：运行中的会话每 ~80ms 重建一次 DOM，闪一下立刻就被抹掉——
   记下 key 与截止时间，renderChat 重建后把高亮补挂回去，保证肉眼可见 */
function flashJumped(s, node) {
  const k = node.dataset.k || node.dataset.q || ''
  s._flashKey = k
  s._flashUntil = Date.now() + 1800
  node.classList.remove('q-flash')
  void node.offsetWidth
  node.classList.add('q-flash')
  setTimeout(() => { s._flashUntil = 0; document.querySelectorAll('.q-flash').forEach((n) => n.classList.remove('q-flash')) }, 1800)
}
function reapplyFlash(s, sc) {
  if (!s._flashKey || Date.now() > (s._flashUntil || 0)) return
  const n = sc.querySelector('[data-k="' + s._flashKey + '"]') || sc.querySelector('[data-q="' + s._flashKey + '"]')
  if (n) n.classList.add('q-flash')
}
/* ================= seek 跳转：一次往返直达目标提问所在的那一段 ================= */
/* 旧跳转从窗口最旧处串行向前翻页，远目标要十几个来回（外网 2-5 秒）。
   seek：目标提问 seq 已知（抽屉扫描缓存），它所在的一轮 = [目标 .. 下一条提问之前]，
   一次 session/page（throughSeq=下一条提问-1）就能整段取回，插进窗口正确的位置；
   两侧够不着的部分留 gap 占位行，滚动靠近时再按段补（fillGap）。API 只有向后翻页，这是能一次到位的唯一路径。 */
async function seekToQuestion(s, ref) {
  if (ref.seq == null) return false
  const acc = qAcc(s)
  const idx = acc.findIndex((it) => it.seq === ref.seq)
  if (idx < 0) return false
  const nextQ = acc[idx + 1]
  if (!nextQ || nextQ.seq == null) return false   // 最后一条提问必在窗口内（快路径已处理）
  // 插入位置与上界：目标在某个 gap 里就劈开那个 gap；在全局最旧之下就整体前插
  const gap = s.items.find((it) => it && it.kind === 'gap' && it.from <= ref.seq && ref.seq < it.to)
  const insertAt = gap ? s.items.indexOf(gap) : 0
  const upperLimit = gap ? gap.to - 1 : s.oldestSeq - 1   // 块顶不能越过上方已加载的内容
  let through = Math.min(nextQ.seq - 1, upperLimit)
  let block = []
  let firstSeq = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const v = await rpc('session/page', { request: { address: followAddress(s.id), throughSeq: through, maxMessages: 200 } })
    const recs = (v.records || []).map((r) => r.event || r)
    if (!recs.length) break
    const tmp = { items: [], callArgs: s.callArgs, live: null, _todoCalls: new Set(), _pendingCalls: [], _thinkBuf: '' }
    for (const e of recs) foldEvent(tmp, e, undefined, { historical: true })
    block = tmp.items.concat(block)
    firstSeq = recs[0].seq
    if (firstSeq <= ref.seq) break          // 已经盖到目标提问
    through = firstSeq - 1                  // 这轮回答比一页还长：再往前补一段（罕见）
  }
  if (firstSeq == null || firstSeq > ref.seq) return false
  // 组装：[下方残余 gap?] + 块 + [上方残余 gap?]，替换插入点（或拼在最前）
  const below = gap && firstSeq > gap.from ? [{ kind: 'gap', from: gap.from, to: firstSeq }] : []
  const above = through + 1 < (gap ? gap.to : s.oldestSeq) ? [{ kind: 'gap', from: through + 1, to: gap ? gap.to : s.oldestSeq }] : []
  const piece = below.concat(block, above)
  if (gap) s.items.splice(insertAt, 1, ...piece)
  else s.items = piece.concat(s.items)
  if (!gap) s.oldestSeq = firstSeq
  s.hasMore = true
  s.follow = false
  return true
}
/* 滚动靠近 gap 占位行时补一段：从 gap 上边界（新的一侧）向下取，永不重叠 */
async function fillGap(s, gap) {
  if (!gap || gap.kind !== 'gap' || gap._filling) return
  gap._filling = true
  try {
    const v = await rpc('session/page', { request: { address: followAddress(s.id), throughSeq: gap.to - 1, maxMessages: 200 } })
    const recs = (v.records || []).map((r) => r.event || r)
    const i = s.items.indexOf(gap)
    if (i < 0) return   // 窗口已重组（又一次跳转），这块 gap 不在了
    if (!recs.length) { s.items.splice(i, 1); return }
    const tmp = { items: [], callArgs: s.callArgs, live: null, _todoCalls: new Set(), _pendingCalls: [], _thinkBuf: '' }
    for (const e of recs) foldEvent(tmp, e, undefined, { historical: true })
    const cut = recs[0].seq
    // 残余 gap 是「填不到底的下方」[gap.from..cut)，排在补进来的内容之前（时间更早）
    const refill = cut > gap.from ? [{ kind: 'gap', from: gap.from, to: cut }] : []
    s.items.splice(i, 1, ...refill.concat(tmp.items))
    renderChat(s)
  } catch (e) {} finally { if (gap) gap._filling = false }
}
/* ================= 消息分叉（移植桌面端轮尾 branch） ================= */
/* 桌面语义：forkAt(seq) → 服务端找 ≥seq 的 turn/end，历史切到该轮结束；
   只允许已完成的轮次（否则 fork-unavailable）；子会话标题加 (n) 后缀并直接打开。 */
function turnComplete(s, item) {
  if (item.turn == null) return !s.running
  if (s._curTurn == null) return !s.running
  return item.turn < s._curTurn || !s.running
}
function increasedForkTitle(title) {
  const ascii = /^(.*?)\((\d+)\)$/.exec(title)
  if (ascii) return ascii[1] + '(' + (BigInt(ascii[2]) + 1n) + ')'
  const full = /^(.*?)（(\d+)）$/.exec(title)
  if (full) return full[1] + '（' + (BigInt(full[2]) + 1n) + '）'
  return title + ' (1)'
}
/* 宿主 fork 的 cut 是「边界轮 turn/end 之后一直推进到下一个 turn/start」——这会把边界轮之后
   splice 进 agent 收件箱的下一条提问一并切给子会话，哪怕那一轮早已完成。子会话平时休眠看不见，
   一旦用户发消息唤醒，agent 会先跑那条旧问题，用户的新消息只能排在后面（即用户报的 bug）。
   宿主侧没有清收件箱的接口（cancel 不唤醒、updateQueue 只管队列），所以这里主动冲：
   marker 入队唤醒 → 旧尾巴开跑 → 从队列摘掉 marker → 打断旧轮。子会话时间线会留下那条旧问题 + 「已中断」——
   它本来就真实存在于子会话的种子里，这样至少用户的新消息能立即被处理。 */
async function flushForkTail(childId) {
  try {
    // 1) 检测：种子（session/end-seed 之前）最后一个 turn/end 之后是否还有 inbox/spliced
    const l = await rpc('session/list', { _request: { limit: 60 } })
    const info = (l.items || []).find((x) => x.sessionId === childId)
    const asOf = info && info.projections && info.projections.asOfSeq
    if (!asOf) return false
    const v = await rpc('session/page', { request: { address: { kind: 'session', sessionId: childId }, throughSeq: asOf, maxMessages: 60 } })
    const recs = (v.records || []).map((r) => r.event || r)
    const seedEnd = recs.findIndex((e) => e.type === 'session/end-seed')
    if (seedEnd < 0) return false
    let lastTurnEnd = -1
    for (let i = 0; i < seedEnd; i++) if (recs[i].type === 'turn/end') lastTurnEnd = i
    const inherited = recs.slice(lastTurnEnd + 1, seedEnd + 1).some((e) => e.type === 'agent/inbox/spliced')
    if (!inherited) return false
    // 2) marker 入队唤醒（旧尾巴在它前面，marker 不会被先消费）
    // 注意：队列广播的 source 是空对象（无 requestId），只能按文本认领——所以文本必须够独特
    const markerText = '（分叉初始化 ' + Date.now().toString(36) + '，请忽略）'
    await rpc('session/prompt', { request: { requestId: 'fork-flush-' + Date.now(), sessionId: childId, mode: 'queue', content: [{ type: 'text', text: markerText }], clientTimeZone: tz() } })
    // 3) marker 进队后马上摘掉（它排在旧尾巴后面，摘除窗口足够）
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 250))
      const q = sess(childId).queue || []
      const it = q.find((x) => textOf(x.message && x.message.content) === markerText)
      if (it) { await rpc('session/updateQueue', { request: { sessionId: childId, itemId: it.id, action: { kind: 'remove' } } }).catch(() => {}); break }
    }
    // 4) 等旧尾巴开跑 → 打断 → 等收工（再跑起来就再打断一次，兜多条尾巴）
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 250)); if (sess(childId).running) break }
      if (!sess(childId).running) break
      await rpc('session/cancel', { request: { sessionId: childId } }).catch(() => {})
      for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 250)); if (!sess(childId).running) break }
    }
    return true
  } catch (e) { return false }
}
function showForkConfirm(anchorEl, s, item) {
  const old = document.querySelector('.fork-pop')
  if (old) old.remove()
  const pop = el('div', 'fork-pop')
  const y = el('button', 'fp-y', '⑂ 从这里分叉')
  y.type = 'button'
  const n = el('button', 'fp-n', '取消')
  n.type = 'button'
  pop.append(y, n)
  document.body.appendChild(pop)
  const r = anchorEl.getBoundingClientRect()
  pop.style.left = Math.max(10, Math.min(r.left - 40, window.innerWidth - pop.offsetWidth - 10)) + 'px'
  pop.style.top = Math.max(10, r.bottom + 6) + 'px'
  n.onclick = () => pop.remove()
  const dismiss = (e) => { if (!pop.contains(e.target) && e.target !== anchorEl) { pop.remove(); document.removeEventListener('click', dismiss, true) } }
  setTimeout(() => document.addEventListener('click', dismiss, true), 10)
  y.onclick = async () => {
    pop.remove()
    y.disabled = true
    try {
      // 1) 服务端切历史：≥atSeq 的 turn/end 为止（桌面同款 atSeq=该条消息事件 seq）
      const v = await rpc('session/fork', { request: { sessionId: s.id, atSeq: item.seq } })
      const childId = v.sessionId
      // 2) 标题加 (n) 后缀（移植桌面 increasedForkTitle；失败不阻断打开）
      try { await rpc('session/rename', { request: { sessionId: childId, title: increasedForkTitle(sessTitle(s)) } }) } catch (e2) {}
      vibrate(12)
      toast('已分叉：新会话「' + increasedForkTitle(sessTitle(s)) + '」')
      loadBase()
      location.hash = '#/s/' + childId   // 桌面行为：创建后直接打开
      flushForkTail(childId)   // 宿主的 cut 会把边界轮之后的收件箱尾巴也切给子会话，冲掉（见函数注释）
    } catch (e) {
      const msg = String((e && e.message) || e)
      toast(/fork-unavailable|not completed|no completed turn/i.test(msg) ? '这一轮还没完成，完成后再分叉' : '分叉失败：' + msg, true)
    }
  }
}
/* ---- 轮级统计明细面板（liveTs：运行中的轮，数字随每步结算前进） ---- */
function openTurnStatsSheet(s, item, liveTs) {
  const ts = liveTs || (item && item.turnStats)
  if (!ts) return
  const agg = ts.agg || {}
  const tm = ts.timing || {}
  const sec = (ms) => (ms == null || !(ms >= 0)) ? '—' : (ms / 1000).toFixed(1) + ' 秒'
  const durS = ts.durMs > 0 ? (ts.durMs / 1000).toFixed(1) + ' 秒' : '—'
  const cacheHit = agg.has && agg.total > agg.output ? Math.round(agg.cacheRead / (agg.total - agg.output) * 1000) / 10 + '%' : '—'
  const speed = ts.speed ? Math.round(ts.speed) + ' tok/s' : '—'   // 解码速度：Σ输出 ÷ Σ解码时长（桌面同款）
  $('#ts-title').textContent = '第 ' + ts.turn + ' 轮统计' + (ts.live ? ' · 进行中' : '')
  const body = $('#ts-body')
  body.textContent = ''
  const mk = (label, val) => { const d = el('div', 'ts-kv'); d.appendChild(el('div', 'k', label)); d.appendChild(el('div', 'v', val)); return d }
  const g1 = el('div', 'ts-grp', '消耗')
  const grid1 = el('div', 'kv-grid')
  if (agg.has) {
    grid1.append(mk('输入（新增）', fmtTok(agg.input)), mk('缓存命中', cacheHit), mk('缓存读取', fmtTok(agg.cacheRead)), mk('缓存写入', fmtTok(agg.cacheWrite)), mk('输出', fmtTok(agg.output)))
    if (agg.reasoning > 0) grid1.append(mk('其中思考', fmtTok(agg.reasoning)))
    if (agg.total > 0) grid1.append(mk('总上下文', fmtTok(agg.total)))
  } else grid1.append(mk('（无 usage 数据）', '—'))
  g1.appendChild(grid1)
  const g2 = el('div', 'ts-grp', '耗时')
  const grid2 = el('div', 'kv-grid')
  grid2.append(mk('总时长', durS), mk('TTFT（首 token）', sec(tm.ttftMs)), mk('解码时长', sec(tm.decodeMs)), mk('速度', speed))
  g2.appendChild(grid2)
  const g3 = el('div', 'ts-grp', '模型')
  const route = el('div', 'ts-route')
  route.appendChild(el('span', 'ri', 'AI'))
  route.appendChild(document.createTextNode((s.modelSel && s.modelSel.model) || s.agentPreset || '默认'))
  g3.appendChild(route)
  body.append(g1, g2, g3)
  if (ts.live) body.appendChild(el('div', 'sheet-note', '本轮还在跑：时长按秒走；token / 速度每完成一步结算一次（宿主只在步结束时给 usage）。'))
  ovSet('ts-ov', true)
}
/* ---- 权限面板 ---- */
function openPermPanel(s) {
  openSubPanel('perm', '权限', () => renderPermPanel(s))
}
function renderPermPanel(s) {
  const body = $('#sub-body')
  if (!body) return
  body.textContent = ''
  const perms = s.permissions
  if (!perms) { body.appendChild(el('div', 'sheet-note', '暂不可用（会话历史加载后显示）')); return }
  const options = permOptionsOf(s)
  if (!options) {
    loadPermCatalog()
    body.appendChild(el('div', 'sheet-note', S._permCatalogError ? '权限选项加载失败：' + S._permCatalogError : '加载中…'))
    return
  }
  if (!options.length) { body.appendChild(el('div', 'sheet-note', '暂无可选权限')); return }
  for (const opt of options) body.appendChild(permRow(s, opt, perms.currentValue))
}
/* ---- 运行中发送面板 ---- */
function openSendPanel(s) {
  openSubPanel('send', '运行中发送', () => renderSendPanel(s))
}
function renderSendPanel(s) {
  const body = $('#sub-body')
  if (!body) return
  body.textContent = ''
  const modeRow = el('div', 'mode-row')
  for (const m of ['queue', 'steer']) {
    const chip = btnize(el('span', 'chip' + (busyEnter() === m ? ' sel' : ''), m === 'queue' ? '排队（默认）' : '插话'))
    chip.onclick = () => { vibrate(8); setBusyEnter(m); refreshSheetViews(s) }
    modeRow.appendChild(chip)
  }
  body.appendChild(modeRow)
  body.appendChild(el('div', 'sheet-note', '运行中点发送按此设置投递；长按发送按钮可本次反向。排队后可点输入框上方的 chip 编辑、转插话或删除。'))
}
/* ---- 统计面板（原 renderStatsSection 的全部内容）---- */
function openStatsPanel(s) {
  openSubPanel('stats', '统计', () => renderStatsPanel(s))
}
function renderStatsPanel(s) {
  const body = $('#sub-body')
  if (!body) return
  body.textContent = ''
  renderStatsSection(s, body, true)
}

/* 统计区：上下文环 + 构成 + 累计 + 运行统计（noHeader=放在二级面板里时省掉小节头） */
function renderStatsSection(s, c, noHeader) {
  if (!noHeader) {
    const stSec = el('div', 'sheet-sec'); stSec.appendChild(icon('bolt', 14)); stSec.appendChild(el('span', null, '统计'))
    c.appendChild(stSec)
  }
  const p = s.ctxPressure
  if (!p || !p.contextWindow) { c.appendChild(el('div', 'sheet-note', '暂无统计（会话加载后显示）')); return }
  const pct = Math.max(0, Math.min(100, Math.round(p.pressureTokens / p.contextWindow * 100)))
  const color = pct >= 90 ? 'var(--red)' : pct >= 70 ? 'var(--orange)' : 'var(--green)'
  const circumference = 2 * Math.PI * 36
  const hero = el('div', 'ctx-hero')
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  ring.setAttribute('class', 'ring'); ring.setAttribute('viewBox', '0 0 84 84')
  ring.innerHTML =
    '<circle cx="42" cy="42" r="36" fill="none" stroke="var(--bg-card-2)" stroke-width="8"/>' +
    '<circle cx="42" cy="42" r="36" fill="none" stroke="' + color + '" stroke-width="8" stroke-linecap="round" stroke-dasharray="' + circumference.toFixed(1) + '" stroke-dashoffset="' + (circumference * (1 - pct / 100)).toFixed(1) + '" transform="rotate(-90 42 42)"/>' +
    '<text x="42" y="47" text-anchor="middle" font-size="16" font-weight="800" fill="var(--text)">' + pct + '%</text>'
  hero.appendChild(ring)
  const num = el('div', 'ctx-num')
  const big = el('div', 'big')
  big.innerHTML = esc(fmtCtxTok(p.pressureTokens)) + ' <small>/ ' + fmtCtxTok(p.contextWindow) + ' tokens</small>'
  num.appendChild(big)
  num.appendChild(el('div', 'cap', p.projectedTokens != null ? '下轮预估 ' + fmtCtxTok(p.projectedTokens) + ' · 剩余约 ' + fmtCtxTok(Math.max(0, p.contextWindow - p.pressureTokens)) : ''))
  const brk = s.ctxBreakdown
  if (brk && brk.messageTokens != null) {
    const track = el('div', 'brkd')
    for (const [v2, col] of [[brk.messageTokens, 'var(--accent)'], [brk.toolsTokens || 0, 'var(--purple)'], [brk.systemTokens || 0, 'var(--text-3)']]) {
      const i2 = el('i'); i2.style.flex = String(Math.max(1, v2)); i2.style.background = col; track.appendChild(i2)
    }
    num.appendChild(track)
    num.appendChild(el('div', 'cap', '消息 ' + fmtCtxTok(brk.messageTokens) + ' · 工具 ' + fmtCtxTok(brk.toolsTokens || 0) + ' · 系统 ' + fmtCtxTok(brk.systemTokens || 0)))
  }
  hero.appendChild(num)
  c.appendChild(hero)
  const kvGrid = (rows) => {
    const g = el('div', 'kv-grid')
    for (const [k, v2, unit] of rows) {
      const kv = el('div', 'kv')
      kv.appendChild(el('div', 'k', k))
      const vEl = el('div', 'v', v2)
      if (unit) vEl.appendChild(el('small', null, ' ' + unit))
      kv.appendChild(vEl)
      g.appendChild(kv)
    }
    return g
  }
  const tu = s.tokenUsage || {}
  c.appendChild(kvGrid([
    ['未缓存输入', fmtTok(tu.uncachedInputTokens)],
    ['输出', fmtTok(tu.outputTokens)],
    ['缓存命中', fmtTok(tu.cacheReadTokens)],
    ['模型', (s.modelSel && (s.modelSel.model + (s.modelSel.reasoningEffort ? ' · ' + s.modelSel.reasoningEffort : ''))) || '—'],
  ]))
  const ss = s.sessionStats || {}
  c.appendChild(kvGrid([
    ['对话轮数', ss.turns != null ? String(ss.turns) : '—'],
    ['模型调用', ss.steps != null ? String(ss.steps) : '—', ss.steps != null ? '步' : ''],
    ['LLM 时间', fmtDur(ss.llmMs)],
    ['工具时间', fmtDur(ss.toolMs)],
    ['平均 TTFT', ss.ttftSteps > 0 ? (ss.ttftMs / ss.ttftSteps / 1000).toFixed(1) + 's' : '—'],
    ['平均速度', ss.decodeMs > 0 ? Math.round(ss.decodeTokens / (ss.decodeMs / 1000)) + ' tok/s' : '—'],
  ]))
}
/* 投影统计变更时节流刷新面板 */
let sheetSoonTimer = null
function renderSheetSoon(s) {
  if (sheetSoonTimer) return
  sheetSoonTimer = setTimeout(() => { sheetSoonTimer = null; if (sheetSession === s.id) refreshSheetViews(s) }, 250)
}
/* 整段对话导出为纯文本 */
function sessionText(s) {
  const lines = []
  for (const it of s.items) {
    if (it.kind === 'user') lines.push('我：' + it.text)
    else if (it.kind === 'peer') lines.push('[队友 ' + it.senderName + '] ' + it.text)
    else if (it.kind === 'assistant') lines.push(it.text)
    else if (it.kind === 'tool') lines.push('[工具 ' + it.name + '] ' + toolSummary(it))
    else if (it.kind === 'sys') lines.push(it.text)
  }
  return lines.filter(Boolean).join('\n\n')
}

/* 模型行（紧凑单行）：15 个模型全铺开也不至于失控；描述不展示，强度在面板顶部统一处理 */
/* 宿主的权限 option.name 就是原始值（read-only 等），这里给出中文标签与说明 */
const PERM_LABEL = {
  'read-only': ['只读', '只能读文件与检索，不能改动任何东西'],
  'workspace-write': ['工作区写入', '可在工作区内读写文件、执行命令'],
  'danger-full-access': ['完全访问', '不做限制，含工作区外的读写与危险命令'],
  'auto': ['自动审查', '无沙箱运行；每次原生工具调用和 PTC 内层调用前由同一模型进行实验性审查'],
  'custom': ['自定义', '当前沙箱与审批设置没有匹配任何预设'],
}
const permLabel = (v) => (PERM_LABEL[v] ? PERM_LABEL[v][0] : v)
const permDesc = (opt) => (PERM_LABEL[opt.value] ? PERM_LABEL[opt.value][1] : (opt.description || ''))
function permRow(s, opt, currentValue) {
  const isCur = opt.value === currentValue
  const row = btnize(el('div', 'sheet-row' + (isCur ? ' sel' : '')))
  const mid = el('div'); mid.style.minWidth = '0'; mid.style.flex = '1'
  mid.appendChild(el('div', 'r-name', permLabel(opt.value)))
  const dsc = permDesc(opt)
  if (dsc) mid.appendChild(el('div', 'r-desc', dsc))
  row.appendChild(mid)
  if (isCur) row.appendChild(el('span', 'check', '✓'))
  row.onclick = () => { if (!isCur) applyPermission(s, opt) }
  return row
}

/* ================= Toast（可点击跳转） ================= */
let toastTimer = null
function toast(text, opts) {
  const o = typeof opts === 'boolean' ? { isErr: opts } : (opts || {})
  const t = $('#toast')
  t.textContent = text
  t.style.borderColor = o.isErr ? 'rgba(255,69,58,.5)' : o.sessionId ? 'rgba(59,130,246,.5)' : 'var(--line)'
  t.classList.toggle('clickable', !!o.sessionId)
  t.onclick = o.sessionId ? () => { location.hash = '#/s/' + o.sessionId; t.classList.remove('show') } : null
  t.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600)
}

/* ================= 下拉刷新 ================= */
function initPtr(sc) {
  const ind = $('#ptr')
  if (!sc || !ind) return
  /* 方向锁：touchstart 不武装。只有「列表在顶部 + 明显下拉（纵向优势 1.5 倍）+ 没有卡片正在左滑」
     才进入 PTR——左滑卡片时向下漂移不再误触发刷新（修「一边滑一边晃」）。 */
  let sx = 0, sy = 0, decided = false, pulling = false
  sc.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; decided = false; pulling = false }
  }, { passive: true })
  sc.addEventListener('touchmove', (e) => {
    if (Peek.active) { pulling = false; decided = false; ind.classList.remove('show'); return }
    const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy
    if (!decided) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
      decided = true
      pulling = sc.scrollTop <= 0 && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.5
    }
    if (!pulling) return
    if (dy > 12 && sc.scrollTop <= 0) {
      ind.classList.add('show')
      ind.textContent = dy > 72 ? '松开刷新' : '下拉刷新…'
    } else if (dy <= 4) ind.classList.remove('show')
  }, { passive: true })
  const finish = (e) => {
    if (Peek.active) { pulling = false; decided = false; ind.classList.remove('show'); return }
    if (!pulling) { decided = false; return }
    pulling = false; decided = false
    const dy = e.changedTouches[0].clientY - sy
    if (dy > 72 && sc.scrollTop <= 0) {
      ind.textContent = '刷新中…'
      loadBase().finally(() => ind.classList.remove('show'))
    } else ind.classList.remove('show')
  }
  sc.addEventListener('touchend', finish)
  sc.addEventListener('touchcancel', () => { pulling = false; decided = false; ind.classList.remove('show') })
}

/* ================= 深浅色主题 ================= */
function initTheme() {
  let saved = null
  try { saved = localStorage.getItem('dsh-pwa-theme') } catch (e) {}
  applyTheme(saved === 'light' || saved === 'dark' ? saved : (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'))
}
function applyTheme(t) {
  document.documentElement.classList.toggle('light', t === 'light')
  document.documentElement.style.colorScheme = t
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = t === 'light' ? '#f5f6f8' : '#0b0e14'
  const sb = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
  if (sb) sb.content = t === 'light' ? 'default' : 'black-translucent'
  const btn = $('#theme-toggle')
  if (btn) {
    btn.textContent = ''
    btn.appendChild(icon(t === 'light' ? 'moon' : 'sun', 20))
    btn.setAttribute('aria-label', t === 'light' ? '切换为深色' : '切换为浅色')
  }
}
function toggleTheme() {
  const next = document.documentElement.classList.contains('light') ? 'dark' : 'light'
  try { localStorage.setItem('dsh-pwa-theme', next) } catch (e) {}
  applyTheme(next)
}

/* ================= 骨架 ================= */
function buildShell() {
  $('#app').innerHTML = `
  <div class="view" id="view-list">
    <div class="navbar"><div class="bar">
      <div class="big-title">会话</div>
      <button class="nav-btn" id="theme-toggle" type="button" aria-label="切换深浅色主题"></button>
      <span class="conn-pill" id="conn-pill" role="button" tabindex="0" aria-label="连接状态，断线时点按重连"><span class="dot"></span><span>连接中…</span></span>
    </div></div>
    <div class="scroll" id="list-scroll">
      <div class="ptr" id="ptr"></div>
      <div class="search-row">
        <div class="search-shell">
          <input class="search" id="search" placeholder="搜索会话、消息" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="搜索会话和消息内容">
          <button class="search-x" id="search-x" type="button" aria-label="清除搜索内容" aria-hidden="true" tabindex="-1"><span class="ic-slot" data-ic="close"></span></button>
        </div>
        <button class="todo-chip" id="todo-chip" type="button" aria-label="只看待处理" style="display:none"></button>
      </div>
      <div class="list-seg" id="list-seg" aria-label="列表排序方式">
        <button class="seg-btn" data-mode="time" type="button" aria-pressed="true">最近活跃</button>
        <button class="seg-btn" data-mode="workspace" type="button" aria-pressed="false">按工作区</button>
        <button class="seg-btn" data-mode="rem" type="button" aria-pressed="false">自动化</button>
      </div>
      <div class="search-scope" id="search-scope" role="status" aria-live="polite" hidden></div>
      <div id="session-list"></div>
    </div>
    <button class="fab" id="fab-new" type="button" aria-label="新会话"><span class="ic-slot" data-ic="plus"></span></button>
  </div>
  <div class="view" id="view-chat">
    <div class="navbar"><div class="bar">
      <button class="nav-btn back" id="chat-back" aria-label="返回"><span class="ic-slot" data-ic="back"></span></button>
      <div class="title"><span id="chat-title"></span><div class="subtitle" id="chat-sub"></div></div>
      <button class="vm-btn" id="vm-btn" type="button" aria-label="交互模式（文字/朗读/语音）" aria-haspopup="dialog">
        <span class="vm-ic" id="vm-ico"></span><span id="vm-name">文字</span>
      </button>
      <button class="nav-btn" id="chat-more" aria-label="会话设置"><span class="ic-slot" data-ic="more"></span></button>
      <div class="ctx-bar" aria-hidden="true"><div class="ctx-fill" id="ctx-fill"></div></div>
    </div></div>
    <button class="team-band" id="team-band" type="button" aria-label="打开团队面板" style="display:none"></button>
    <nav class="fam-band" id="fam-band" aria-label="相关会话：上级、同级与子会话" style="display:none">
      <button class="fam-parent" id="fam-parent" type="button" style="display:none"></button>
      <button class="fam-main" id="fam-main" type="button"></button>
    </nav>
    <div class="task-bar" id="task-bar" role="button" tabindex="0" aria-label="任务清单" style="display:none">
      <span class="tb-ic" id="tb-ic"></span>
      <span class="tb-cur" id="tb-cur"></span>
      <span class="tb-cnt" id="tb-cnt"></span>
      <span class="tb-track"><i class="tb-fill" id="tb-fill"></i></span>
    </div>
    <button class="dels-strip" id="dels-strip" type="button" aria-label="查看本会话的交付物" style="display:none"></button>
    <div class="goal-bar" id="goal-bar" role="button" tabindex="0" aria-label="目标" style="display:none"></div>
    <div class="chat-scroll" id="chat-scroll"></div>
    <button class="qpill" id="qpill" type="button" aria-label="引用选中的文字"><span class="qp-ic" data-ic="quote"></span><span class="qp-tx">引用</span></button>
    <button class="qbar" id="qbar" type="button" aria-label="引用选中的文字">
      <span class="qb-ic" data-ic="quote"></span>
      <span class="qb-tx"><b>引用所选 · <i id="qbar-count">0</i> 字</b><small id="qbar-prev"></small></span>
      <span class="qb-x" id="qbar-x" role="button" aria-label="取消引用">✕</span>
    </button>
    <button class="q-handle" id="q-handle" type="button" aria-label="问过的问题" aria-expanded="false"><span class="qh-ic" data-ic="qlist"></span></button>
    <div class="q-scrim" id="q-scrim"></div>
    <div class="q-drawer" id="q-drawer" role="dialog" aria-label="问过的问题" aria-hidden="true">
      <div class="qd-head"><span class="qd-title">问过的问题</span><span class="qd-cnt" id="qd-cnt"></span><button class="think-close" id="qd-close" type="button" aria-label="关闭">✕</button></div>
      <div class="qd-list" id="qd-list"></div>
      <div class="qd-foot" id="qd-foot"></div>
    </div>
    <div class="composer-scrim" id="composer-scrim" aria-hidden="true"></div>
    <div class="composer-wrap" id="composer-wrap">
      <div class="composer-head" id="composer-head">
        <button class="composer-collapse" id="composer-collapse" type="button" aria-label="收起输入框" aria-controls="composer-wrap">
          <span class="ic-slot" data-ic="chevDown"></span><span>收起</span>
        </button>
        <span class="composer-head-title">编辑消息</span>
        <span class="composer-count" id="composer-count"></span>
      </div>
      <div class="tts-bar" id="tts-bar"></div>
      <div class="stale-strip" id="stale-strip" style="display:none"></div>
      <div class="stale-strip off" id="offline-strip" style="display:none"></div>
      <div class="q-strip" id="q-strip"></div>
      <div class="attach-strip" id="attach-strip"></div>
      <div class="quote-strip" id="quote-strip"></div>
      <div class="ro-composer" id="ro-composer" style="display:none"></div>
      <div class="composer">
        <button class="c-btn" id="attach-btn" aria-label="添加图片"><span class="ic-slot" data-ic="plus"></span></button>
        <input type="file" id="attach-input" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none">
        <div class="input-box" id="chat-input" contenteditable data-ph="发消息…" aria-label="消息输入框"></div>
        <button class="exp-btn" id="expand-btn" type="button" aria-label="展开输入框" aria-expanded="false" aria-controls="composer-wrap"><span class="ic-slot" data-ic="expand"></span></button>
        <button class="send" id="send-btn" aria-label="发送"><span class="ic-slot" data-ic="send"></span></button>
      </div>
    </div>
    <div class="voice-view" id="voice-view" data-state="idle" style="display:none" aria-label="语音模式">
      <div class="v-amb v-a-idle"></div><div class="v-amb v-a-rec"></div><div class="v-amb v-a-asr"></div><div class="v-amb v-a-work"></div><div class="v-amb v-a-speak"></div>
      <div class="v-cancel" id="v-cancel" aria-hidden="true"><span class="v-cz-tip">↑ 松开手指 · 取消发送</span></div>
      <div class="v-zone" id="v-zone">
        <div class="v-orb-wrap" aria-hidden="true">
          <div class="v-halo"></div>
          <div class="v-ripple r1"></div><div class="v-ripple r2"></div>
          <div class="v-bezel"></div>
          <div class="v-orb">
            <div class="v-tint"></div>
            <div class="v-core">
              <svg class="v-mic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/><path d="M8.5 21h7"/></svg>
              <div class="v-rec-time" id="v-rec-time">0:00</div>
              <div class="v-dots"><i></i><i></i><i></i></div>
              <div class="v-wave"><i></i><i></i><i></i><i></i><i></i></div>
            </div>
          </div>
        </div>
        <div class="v-word" id="v-word">就绪</div>
        <div class="v-hint" id="v-hint">按住说话 · 松手发送</div>
      </div>
      <div class="v-ver" aria-hidden="true">v1.19 · 状态色</div>
      <nav class="v-deck" aria-label="播报控制">
        <button class="v-cell" id="v-pp" type="button" disabled aria-label="暂停播报">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1.8"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.8"/></svg>
          <span class="v-cl">暂停</span>
        </button>
        <button class="v-cell" id="v-replay" type="button" disabled aria-label="重听">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
          <span class="v-cl">重听</span>
        </button>
        <button class="v-cell" id="v-rate" type="button" aria-label="切换语速">
          <span class="v-rv" id="v-rate-val">1×</span>
          <span class="v-cl">语速</span>
        </button>
      </nav>
    </div>
    <button class="new-msg-pill" id="new-msg-pill" type="button">↓ 新消息</button>
  </div>
  <div class="view" id="view-new">
    <div class="navbar"><div class="bar">
      <div class="title">新会话</div>
      <button class="nav-btn" id="new-cancel">取消</button>
    </div></div>
    <div class="scroll">
      <div class="ws-group" id="ws-group-h"></div>
      <div id="new-ws-list"></div>
      <div class="ws-group" id="preset-group-h"></div>
      <div class="preset-row" id="preset-row"></div>
      <div class="ws-group" id="new-model-h"></div>
      <div id="new-model-row"></div>
      <div class="ws-group" id="new-input-h"></div>
    </div>
    <!-- 新会话输入区不放进 .scroll：iOS 的 -webkit-overflow-scrolling:touch 会把滚动容器变成
         层叠/包含块，展开层若在其中会被提级到外面的遮罩压住（只剩毛玻璃），也拿不到整屏高度。
         放在视图直属的 dock 里后，展开层与遮罩同属 #view-new 的层叠上下文，z-index 比较才成立；
         标题留在上面可滚动区，矮屏/键盘弹起时输入卡与「开始会话」仍完整留在可视区。 -->
    <div class="new-dock" id="new-dock">
      <div class="new-composer-wrap" id="new-composer-wrap">
        <div class="composer-head" id="new-composer-head">
          <button class="composer-collapse" id="new-editor-collapse" type="button" aria-label="收起输入框" aria-controls="new-composer-wrap">
            <span class="ic-slot" data-ic="chevDown"></span><span>收起</span>
          </button>
          <span class="composer-head-title">新会话</span>
          <span class="composer-count" id="new-editor-count"></span>
        </div>
        <div class="attach-strip new-attach-strip" id="new-attach-strip"></div>
        <div class="new-input-card" id="new-input-card">
          <div class="new-input" id="new-input" contenteditable data-ph="帮我把 …" aria-label="首条消息"></div>
          <div class="new-input-tools">
            <button class="c-btn new-attach-btn" id="new-attach-btn" type="button" aria-label="添加图片或文件"><span class="ic-slot" data-ic="plus"></span></button>
            <input type="file" id="new-file-input" multiple style="display:none" aria-label="选择图片或文件">
            <span class="new-tools-hint" id="new-tools-hint">可添加图片或文件</span>
            <button class="new-exp-btn" id="new-expand-btn" type="button" aria-label="全屏编辑首条消息" aria-expanded="false" aria-controls="new-composer-wrap">
              <span class="ic-slot" data-ic="expand"></span><span>全屏</span>
            </button>
          </div>
        </div>
        <button class="start-btn" id="start-btn" type="button">开始会话</button>
      </div>
    </div>
    <div class="composer-scrim" id="new-composer-scrim" aria-hidden="true"></div>
  </div>
  <div class="sheet-overlay" id="sheet-overlay">
    <div class="sheet sess-sheet" role="dialog" aria-label="会话设置">
      <div class="grabber"></div>
      <div class="ms-head">
        <span class="ms-head-title">会话设置</span>
        <button class="ms-head-x" id="sheet-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="sheet-scroll" id="sheet-content"></div>
      <div class="sheet-sub" id="sheet-sub" aria-hidden="true">
        <div class="sub-head">
          <button class="sub-back" id="sub-back" type="button" aria-label="返回菜单">‹ 返回</button>
          <span class="sub-title" id="sub-title"></span>
        </div>
        <div class="sheet-scroll sub-body" id="sub-body"></div>
      </div>
    </div>
  </div>
  <div class="sheet-overlay" id="think-overlay" aria-hidden="true">
    <div class="sheet think-sheet" id="think-drawer" role="dialog" aria-label="思考过程">
      <div class="grabber"></div>
      <div class="think-head">
        <span class="think-title">思考过程</span>
        <span class="think-live" id="think-live"><span class="dot"></span>正在思考</span>
        <button class="think-close" id="think-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="think-body" id="think-body"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="mode-ov" aria-hidden="true">
    <div class="sheet mode-sheet" role="dialog" aria-label="交互模式">
      <div class="grabber"></div>
      <div class="ms-head">
        <span class="ms-head-title">交互模式</span>
        <button class="ms-head-x" id="mode-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="sheet-scroll" id="mode-list"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="script-ov" aria-hidden="true">
    <div class="sheet script-sheet" role="dialog" aria-label="朗读稿对照">
      <div class="grabber"></div>
      <div class="ms-head">
        <span class="ms-head-title">朗读稿对照</span>
        <button class="ms-head-x" id="script-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="sheet-scroll" id="script-body"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="task-ov" aria-hidden="true">
    <div class="sheet task-sheet" role="dialog" aria-label="任务清单">
      <div class="grabber"></div>
      <div class="task-head">
        <span class="task-title">任务清单</span>
        <span class="task-count" id="task-count"></span>
        <button class="think-close" id="task-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="task-body" id="task-body"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="ts-ov" aria-hidden="true">
    <div class="sheet q-sheet" role="dialog" aria-label="本轮统计">
      <div class="grabber"></div>
      <div class="task-head">
        <span class="task-title" id="ts-title">本轮统计</span>
        <button class="think-close" id="ts-close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="sheet-scroll" id="ts-body" style="padding:2px 16px 18px"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="quote-ov" aria-hidden="true">
    <div class="sheet q-sheet" role="dialog" aria-label="引用详情">
      <div class="grabber"></div>
      <div class="task-head">
        <span class="task-title" id="quote-title">引用</span>
        <button class="think-close" id="quote-close" type="button" aria-label="关闭">✕</button>
      </div>
      <pre class="quote-full" id="quote-full"></pre>
      <div class="note-in" id="quote-note" contenteditable data-ph="给这条引用加一句注解（可选）…"></div>
      <div class="qbtns"><button class="del" id="quote-del" type="button">删除引用</button><button class="ok" id="quote-save" type="button">保存注解</button></div>
    </div>
  </div>
  <div class="sheet-overlay" id="q-ov" aria-hidden="true">
    <div class="sheet q-sheet" id="q-sheet" role="dialog" aria-label="排队消息管理">
      <div class="grabber"></div>
      <div class="sheet-scroll q-body" id="q-body">
        <div class="act-row" id="q-a-edit" role="button" tabindex="0"><span class="ic" data-act-ic="pencil"></span>编辑内容<span class="sub">修改这段排队的文本</span></div>
        <div class="act-row" id="q-a-steer" role="button" tabindex="0"><span class="ic" data-act-ic="bolt"></span>立即插话<span class="sub">不等本轮结束，马上生效</span></div>
        <div class="act-row danger" id="q-a-del" role="button" tabindex="0"><span class="ic" data-act-ic="trash"></span>删除<span class="sub">取消这条排队</span></div>
        <div class="q-edit-box" id="q-edit-box" contenteditable aria-label="编辑排队内容"></div>
      </div>
      <button class="q-save" id="q-save" type="button">保存修改</button>
    </div>
  </div>
  <div class="sheet-overlay" id="sess-ov" aria-hidden="true">
    <div class="sheet q-sheet" id="sess-sheet" role="dialog" aria-label="会话操作">
      <div class="grabber"></div>
      <div class="sess-menu-title" id="sess-menu-title"></div>
      <div class="sheet-scroll q-body">
        <div class="act-row" id="sess-a-rename" role="button" tabindex="0"><span class="ic" data-act-ic="pencil"></span>重命名<span class="sub">改这个会话的标题</span></div>
        <div class="act-row" id="sess-a-fork" role="button" tabindex="0"><span class="ic" data-act-ic="fork"></span>分叉<span class="sub">复制到新会话继续</span></div>
        <div class="act-row" id="sess-a-stop"><span class="ic">⏹</span>停止<span class="sub">中断正在运行的任务</span></div>
        <div class="act-row" id="sess-a-archive"><span class="ic">📦</span>归档<span class="sub">从列表收起（桌面端可恢复）</span></div>
        <div class="q-edit-box" id="sess-rename-box" contenteditable aria-label="新标题"></div>
      </div>
      <button class="q-save" id="sess-rename-save" type="button">保存标题</button>
    </div>
  </div>
  <div class="sheet-overlay" id="team-ov" aria-hidden="true">
    <div class="sheet team-sheet" role="dialog" aria-modal="true" aria-label="团队面板">
      <div class="grabber"></div>
      <div class="team-sheet-head">
        <div>
          <div class="sheet-kicker">Agent Team</div>
          <div class="team-sheet-title">团队 <span id="team-title-count"></span></div>
          <div class="team-sheet-sub" id="team-sheet-sub"></div>
        </div>
        <button class="sheet-x" id="team-close" type="button" aria-label="关闭团队面板">✕</button>
      </div>
      <div class="sheet-scroll team-sheet-scroll" id="team-body"></div>
    </div>
  </div>
  <div class="sheet-overlay" id="kids-ov" aria-hidden="true">
    <div class="sheet kids-sheet" role="dialog" aria-modal="true" aria-label="相关会话">
      <div class="grabber"></div>
      <div class="team-sheet-head">
        <div>
          <div class="sheet-kicker">Related sessions</div>
          <div class="team-sheet-title" id="kids-title">相关会话</div>
          <div class="team-sheet-sub">上级 / 同级 / 子会话 · 点按切换</div>
        </div>
        <button class="sheet-x" id="kids-close" type="button" aria-label="关闭相关会话">✕</button>
      </div>
      <div class="sheet-scroll" id="kids-body"></div>
    </div>
  </div>
  <div class="card-menu-catcher" id="card-menu-catcher"></div>
  <div class="card-menu" id="card-menu" role="menu" aria-label="会话操作"></div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>`
  // 注入 SVG 图标
  document.querySelectorAll('[data-ic]').forEach((slot) => {
    const size = slot.closest('.nav-btn') ? 24 : slot.closest('.stop') ? 12 : 18
    slot.appendChild(icon(slot.dataset.ic, size))
  })
  document.querySelectorAll('[data-act-ic]').forEach((slot) => { slot.appendChild(icon(slot.dataset.actIc, 16)) })
  const gh = (id, ic, text) => { const g = $(id); g.appendChild(icon(ic, 14)); g.appendChild(el('span', null, text)) }
  gh('#ws-group-h', 'folder', '工作区')
  gh('#preset-group-h', 'robot', 'Agent 预设')
  gh('#new-input-h', 'chat', '说点什么开始（可留空）')
  const searchInput = $('#search'), searchClear = $('#search-x')
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      syncSearchX()
      scheduleGlobSearch()
      renderList()
    })
    searchInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !e.target.value) return
      e.preventDefault()
      e.stopPropagation()
      clearSearch()
    })
  }
  if (searchClear) searchClear.addEventListener('click', () => clearSearch())
  // 列表视图切换：最近活跃平铺 / 按工作区分组
  // 列表一滚就收起卡片 ⋯ 菜单：按钮位置会变，菜单不能悬在原地。
  const listScroll = $('#list-scroll')
  if (listScroll && !listScroll._menuClose) {
    listScroll._menuClose = true
    listScroll.addEventListener('scroll', () => closeCardMenu(false), { passive: true })
  }
  document.querySelectorAll('.seg-btn').forEach((b) => {
    b.onclick = () => {
      if (S.listMode === b.dataset.mode) return
      S.listMode = b.dataset.mode
      try { localStorage.setItem('dshm-list-mode', S.listMode) } catch (e) {}
      if (S.listMode === 'rem') loadReminders()   // 提醒中心：切进来即刷新（TTL 内直接用缓存）
      renderList()
    }
  })
  $('#chat-back').onclick = goChatBack
  $('#chat-more').onclick = () => { if (S.current) openSheet(sess(S.current)) }
  $('#q-handle').onclick = () => openQDrawer()
  $('#qd-close').onclick = () => closeQDrawer()
  $('#q-scrim').addEventListener('click', () => closeQDrawer())
  $('#sheet-overlay').addEventListener('click', (e) => { if (e.target.id === 'sheet-overlay') closeSheet() })
  $('#sheet-close').onclick = () => closeSheet()
  $('#new-cancel').onclick = () => { cancelNewStart(); location.hash = '#/' }
  $('#fab-new').onclick = () => { vibrate(8); S.todoMode = false; location.hash = '#/new'; updateTabs() }
  $('#todo-chip').onclick = () => { vibrate(8); S.todoMode = !S.todoMode; renderList(); refreshBadges(); updateTabs() }
  onTap($('#start-btn'), () => startSession())   // 键盘弹起时合成 click 可能被吞：touchend 即触发
  // 新会话：附件（图片压缩 / 原始文件留给创建后上传）+ 全屏编辑
  const newInputEl = $('#new-input')
  newInputEl.addEventListener('input', () => syncNewEditorCount())
  newInputEl.addEventListener('paste', (e) => {
    const cd = e.clipboardData || window.clipboardData
    const imgs = cd && cd.files ? [...cd.files].filter((f) => /^image\//.test(f.type)) : []
    e.preventDefault()
    if (imgs.length) { addNewFiles(imgs); return }
    const plain = cd ? cd.getData('text/plain') : ''
    document.execCommand('insertText', false, plain)
  })
  newInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); startSession() }
  })
  onTap($('#new-attach-btn'), () => { if (!newAttach.starting) $('#new-file-input').click() })
  $('#new-file-input').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    await addNewFiles(files)
  })
  onTap($('#new-expand-btn'), () => openNewEditorExpand())
  onTap($('#new-editor-collapse'), () => closeNewEditorExpand())
  onTap($('#new-composer-scrim'), () => { if (newEditorIsExpanded()) closeNewEditorExpand() })
  initPtr($('#list-scroll'))
  initSwipeBack()
  initSheetDrag()
  // 团队面板 / 子会话谱系：✕、背景点按、下拽都能关
  $('#team-close').onclick = closeTeamSheet
  $('#kids-close').onclick = closeKidsSheet
  initSheetDismiss('team-ov', 'team-body', closeTeamSheet)
  initSheetDismiss('kids-ov', 'kids-body', closeKidsSheet)
  // 思考抽屉：背景/✕ 关闭 + 下拽关闭（与 ⋯ 面板同手势语言）
  $('#think-overlay').addEventListener('click', (e) => { if (e.target.id === 'think-overlay') closeThink() })
  $('#think-close').onclick = closeThink
  ;(function () {
    const sheet = $('#think-overlay .sheet'), body = $('#think-body')
    let dragging = false, sy = 0, dy = 0
    sheet.addEventListener('touchstart', (e) => {
      if (e.target.closest('.think-close')) return
      if (body.scrollTop <= 0 || e.target.closest('.grabber')) { dragging = true; sy = e.touches[0].clientY; dy = 0 }
    }, { passive: true })
    sheet.addEventListener('touchmove', (e) => {
      if (!dragging) return
      dy = Math.max(0, e.touches[0].clientY - sy)
      if (dy > 0 && body.scrollTop <= 0) { sheet.classList.add('dragging'); sheet.style.transform = 'translateY(' + dy + 'px)'; if (e.cancelable) e.preventDefault() }
    }, { passive: false })
    const finish = () => {
      if (!dragging) return
      dragging = false
      sheet.classList.remove('dragging')
      const shouldClose = dy > 100
      sheet.style.transform = ''
      if (shouldClose) closeThink()
      dy = 0
    }
    sheet.addEventListener('touchend', finish)
    sheet.addEventListener('touchcancel', finish)
  })()
  // 任务清单抽屉：顶部常驻条点击打开；背景/✕ 关闭；同样支持下拽关闭
  $('#task-ov').addEventListener('click', (e) => { if (e.target.id === 'task-ov') closeTaskSheet() })
  $('#task-close').onclick = closeTaskSheet
  const taskBarTap = () => { const s = S.sessions.get(S.current); if (s && s.todos && s.todos.length) openTaskSheet(s) }
  $('#task-bar').onclick = taskBarTap
  $('#task-bar').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); taskBarTap() } }
  ;(function () {
    const sheet = $('#task-ov .sheet'), body = $('#task-body')
    let dragging = false, sy = 0, dy = 0
    sheet.addEventListener('touchstart', (e) => {
      if (e.target.closest('.think-close')) return
      if (body.scrollTop <= 0 || e.target.closest('.grabber')) { dragging = true; sy = e.touches[0].clientY; dy = 0 }
    }, { passive: true })
    sheet.addEventListener('touchmove', (e) => {
      if (!dragging) return
      dy = Math.max(0, e.touches[0].clientY - sy)
      if (dy > 0 && body.scrollTop <= 0) { sheet.classList.add('dragging'); sheet.style.transform = 'translateY(' + dy + 'px)'; if (e.cancelable) e.preventDefault() }
    }, { passive: false })
    const finish = () => {
      if (!dragging) return
      dragging = false
      sheet.classList.remove('dragging')
      const shouldClose = dy > 100
      sheet.style.transform = ''
      if (shouldClose) closeTaskSheet()
      dy = 0
    }
    sheet.addEventListener('touchend', finish)
    sheet.addEventListener('touchcancel', finish)
  })()
  // 轮级统计面板：关闭
  $('#ts-ov').addEventListener('click', (e) => { if (e.target.id === 'ts-ov') ovSet('ts-ov', false) })
  $('#ts-close').onclick = () => ovSet('ts-ov', false)
  // 引用注解面板：关闭/保存/删除
  $('#quote-ov').addEventListener('click', (e) => { if (e.target.id === 'quote-ov') { blurQuoteNote(); ovSet('quote-ov', false) } })
  $('#quote-close').onclick = () => { blurQuoteNote(); ovSet('quote-ov', false) }
  const quoteNoteEl = $('#quote-note')
  if (quoteNoteEl) {
    quoteNoteEl.addEventListener('input', syncQuoteNoteDraft)
    quoteNoteEl.addEventListener('compositionupdate', syncQuoteNoteDraft)
    quoteNoteEl.addEventListener('compositionend', syncQuoteNoteDraft)
  }
  const quoteSaveEl = $('#quote-save')
  if (quoteSaveEl) {
    // blur 之前先抓住输入法当前显示的内容（iOS 收起键盘/提交组字可能让 DOM 丢尾巴）
    for (const ev of ['pointerdown', 'touchstart', 'mousedown']) quoteSaveEl.addEventListener(ev, snapshotQuoteNote, { capture: true, passive: true })
  }
  $('#quote-save').onclick = () => {
    const arr = quotesOf(quoteEdit.sid)
    if (arr[quoteEdit.i]) arr[quoteEdit.i].note = currentQuoteNote()  // 读回注解：优先 DOM，blur 丢内容时回退到 blur 前快照
    blurQuoteNote()
    ovSet('quote-ov', false)
    renderQuoteStrip()
    vibrate(8)
  }
  $('#quote-del').onclick = () => {
    const arr = quotesOf(quoteEdit.sid)
    if (arr[quoteEdit.i]) arr.splice(quoteEdit.i, 1)
    // 删除后指向下一条（若有），保持面板可连续编辑
    if (arr.length) { openQuoteSheet(quoteEdit.sid, Math.min(quoteEdit.i, arr.length - 1)) }
    else { blurQuoteNote(); ovSet('quote-ov', false) }
    renderQuoteStrip()
  }
  // ⋯ 菜单二级面板：返回按钮
  const subBack = $('#sub-back')
  if (subBack) subBack.onclick = () => { vibrate(8); closeSubPanel() }
  // 深浅色主题：初始化 + 切换（localStorage 持久化，不跟随系统以免覆盖用户选择）
  initTheme()
  $('#theme-toggle').onclick = () => { toggleTheme(); vibrate(8) }
  // 连接状态：断线时可点按手动重连（不必等 15s 轮询）
  const connPill = $('#conn-pill')
  connPill.onclick = manualReconnect
  connPill.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); manualReconnect() } }
  // 「↓」pill：不在底部时始终显示（回到底部）；有新消息时升级为「↓ 新消息」
  onTap($('#new-msg-pill'), () => {   // 靠近输入区，同样走 touchend 派发
    const sc = chatScrollEl()
    if (sc) { sc._selfScrollAt = Date.now(); sc.scrollTop = sc.scrollHeight }
    if (S.current) sess(S.current)._newBelow = false
    updateJumpPill()
  })
  // 图片解码后高度撑开会改变滚动几何：若 2.5s 内刚做过钉底决策，补钉一次（load 不冒泡，必须 capture）
  chatScrollEl().addEventListener('load', (e) => {
    if (!(e.target instanceof HTMLImageElement)) return
    const sc = chatScrollEl()
    if (!sc) return
    if (S.current && sess(S.current).follow) { sc._selfScrollAt = Date.now(); sc.scrollTop = sc.scrollHeight; return }
    reanchorAfterLoad(sc)
  }, true)
  // 用户真实滚动输入（触摸 / 滚轮）：滚动权归用户。① 手势期间禁掉程序化 scrollTop 写入；
  // ② 一离开底部就立刻停跟——不等 scroll 事件，也不等 120px 迟滞带，否则思考流每来一段就把位置抢回底部
  const chatSc = $('#chat-scroll')
  chatSc.addEventListener('touchstart', (e) => {
    chatSc._touching = true
    chatSc._userScrollAt = Date.now()
    const t = e.touches && e.touches[0]
    chatSc._touchX = t ? t.clientX : 0
    chatSc._touchY = t ? t.clientY : 0
  }, { passive: true })
  chatSc.addEventListener('touchmove', (e) => {
    chatSc._userScrollAt = Date.now()
    const t = e.touches && e.touches[0]
    if (!t || !S.current) return
    const dy = t.clientY - (chatSc._touchY || 0)
    // 手指下滑 = 看更早的内容：立刻停跟（上滑回最新由 scroll 事件在真正到底时恢复跟随）
    if (dy > 2 && dy > Math.abs(t.clientX - (chatSc._touchX || 0))) sess(S.current).follow = false
  }, { passive: true })
  // 收手监听挂在 document 捕获阶段：子节点的 touchend 即使 stopPropagation 也能复位，不会把「手势中」卡死
  const endChatTouch = (e) => {
    if (e && e.touches && e.touches.length) return
    chatSc._touching = false
    chatSc._userScrollAt = Date.now()
  }
  document.addEventListener('touchend', endChatTouch, true)
  document.addEventListener('touchcancel', endChatTouch, true)
  chatSc.addEventListener('wheel', (e) => {
    chatSc._userScrollAt = Date.now()
    chatSc._wheelUntil = Date.now() + 150
    if (e.deltaY < 0 && S.current) sess(S.current).follow = false   // 滚轮向上 = 看更早的内容
  }, { passive: true })
  chatSc.addEventListener('scroll', () => {
    const sc = chatScrollEl()
    if (!sc) return
    if (S.current) {
      const s = sess(S.current)
      const gap = sc.scrollHeight - sc.scrollTop - sc.clientHeight
      const userDriven = sc._touching || Date.now() - (sc._userScrollAt || 0) < 350
      if (userDriven) {
        // 用户自己的滚动：离开底部任何距离都立刻停跟，只有真的回到底部才恢复；
        // 惯性滚动还没停时刷新窗口，别让后续流式写入插进来
        s.follow = gap <= 4
        if (!s.follow) sc._userScrollAt = Date.now()
      } else if (gap > 120) s.follow = false
      else if (gap <= 4) s.follow = true   // 程序化/排版滚动保留 120px 迟滞，不因内容长高误判
    }
    // 用户滚动会刷新锚点期望值：图片补位逻辑就不会把「用户自己滑的距离」当成排版位移补回去
    if (sc._anchor && sc._anchor.key) { const n = sc.querySelector('[data-k="' + sc._anchor.key + '"]'); if (n) sc._anchor.top = n.getBoundingClientRect().top }
    const userScrolled = Date.now() - (sc._selfScrollAt || 0) > 200
    updateJumpPill()
    // seek 留下的未加载段：占位行靠近视野就补一段（一次 200 条，无缝衔接）
    if (userScrolled && S.current) {
      const s2 = sess(S.current)
      const g = s2.items.find((it) => it && it.kind === 'gap')
      if (g && !g._filling) {
        const gn = sc.querySelector('.gap-row')
        if (gn) { const r = gn.getBoundingClientRect(); if (r.top < window.innerHeight + sc.clientHeight * 1.2) fillGap(s2, g) }
      }
    }
    // 上滑预取：离顶还有 ~2 屏就开始拉更早的内容（不必等滚到顶），用户手势期间可连续补几页
    if (userScrolled && S.current) { prefetchChain = 0; maybeLoadEarlier(sess(S.current)) }
  }, { passive: true })
  // 聊天区点击委派：代码块复制 / 链接拉起浏览器 / 图片放大
  $('#chat-scroll').addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]')
    if (a) {
      e.preventDefault()
      vibrate(6)
      // iOS 独立模式：window.open 拉起 Safari（noopener 第三参在部分 WebKit 会让 open 失效）
      let ok = true
      try { ok = !!window.open(a.href, '_blank') } catch (err) { ok = false }
      if (!ok) { copyText(a.href, () => {}); toast('链接已复制，粘贴到浏览器访问') }
      return
    }
    const cp = e.target.closest && e.target.closest('.code-copy')
    if (cp) {
      const pre = cp.parentElement && cp.parentElement.querySelector('pre')
      const t = pre ? pre.textContent : ''
      copyText(t, (ok) => { cp.textContent = ok ? '已复制 ✓' : '复制失败'; setTimeout(() => { cp.textContent = '复制' }, 1200) })
      return
    }
    const im = e.target.closest && e.target.closest('.msg-img')
    if (im && im.src) {
      const meta = im._gallery
      if (meta) openImageGallery(meta.s, meta.images, meta.index, im)
      else openImageGallery(null, [{ src: im.src, name: im.alt || '图片' }], 0, im)
      return
    }
  })
  // 图片附件
  let pendingImages = []
  const strip = $('#attach-strip')
  const renderStrip = () => {
    strip.textContent = ''
    strip.classList.toggle('show', pendingImages.length > 0)
    pendingImages.forEach((im, i) => {
      const th = el('div', 'attach-thumb')
      const img = el('img'); img.src = im.previewUrl; img.alt = im.name
      const rm = el('button', 'rm', '✕')
      rm.setAttribute('aria-label', '移除图片')
      rm.onclick = () => { pendingImages.splice(i, 1); renderStrip() }
      th.append(img, rm)
      strip.appendChild(th)
    })
    syncSendButton()
  }
  const addImageFiles = async (files) => {
    const limits = S.current ? sess(S.current).imageLimits : null
    const maxN = (limits && limits.maxImagesPerMessage) || 20
    for (const f of files) {
      if (pendingImages.length >= maxN) { toast('最多 ' + maxN + ' 张图片', true); break }
      try { pendingImages.push(await fileToImage(f)) } catch (err) { toast(err.message, true) }
    }
    renderStrip()
  }
  onTap($('#attach-btn'), () => $('#attach-input').click())  // 输入区按钮：键盘弹起时合成 click 会被位移吞掉，走 onTap
  $('#attach-input').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])]
    e.target.value = ''
    await addImageFiles(files)
  })
  const input = $('#chat-input')
  onTap($('#expand-btn'), () => openComposerExpand())
  onTap($('#composer-collapse'), () => closeComposerExpand())
  onTap($('#composer-scrim'), () => { if (composerIsExpanded()) closeComposerExpand() })
  // 发送后的“回声”抑制：iOS 中文输入法在 composition 提交时可能把刚发出的文字重新写回
  // contenteditable（textContent='' 下仍会被提交覆盖）。记住刚发出的原文，短窗内再出现
  // 同样的字符串就视为回声，再清一次；用户开始输入下一条（文本不同）则立即放行。
  let justSent = null
  const isSentEcho = (t) => {
    if (!justSent || S.current !== justSent.id || Date.now() > justSent.until || t !== justSent.text) return false
    input.innerHTML = ''
    if (input.textContent) input.textContent = ''
    if (S.current) clearDraft(S.current)
    syncComposerCount()
    return true
  }
  // 粘贴：优先剪贴板图片（截图直接粘贴），否则只粘贴纯文本避免富文本污染
  input.addEventListener('paste', (e) => {
    const cd = e.clipboardData || window.clipboardData
    const files = cd && cd.files ? [...cd.files].filter((f) => /^image\//.test(f.type)) : []
    e.preventDefault()
    if (files.length) { addImageFiles(files); return }
    const text = cd ? cd.getData('text/plain') : ''
    document.execCommand('insertText', false, text)
  })
  // 输入草稿：按会话持久化
  input.addEventListener('input', () => {
    syncComposerCount()
    syncSendButton()   // 运行中：一有内容发送键就恢复（排队 / 插话），清空又回到禁用态
    if (!S.current) return
    const t = input.textContent
    if (isSentEcho(t)) return
    if (justSent && Date.now() < justSent.until) justSent = null   // 用户已经开始写新内容：放开抑制
    try {
      if (t && t.trim()) localStorage.setItem(draftKey(S.current), t)
      else localStorage.removeItem(draftKey(S.current))
    } catch (e) {}
  })
  input.addEventListener('focus', () => {
    setTimeout(() => { const sc = chatScrollEl(); if (sc) sc.scrollTop = sc.scrollHeight }, 250)
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !/Mobi|Android/i.test(navigator.userAgent)) {
      e.preventDefault(); doSend()
    }
  })
  const doSend = async (forceMode) => {
    const rawInput = input.textContent.trim()
    let text = rawInput
    // 有引用：拼成「引用块 + 【注】 + 正文」的纯文本（协议只有 text，这就是模型实际收到的）
    if (S.current && quotesOf(S.current).length) {
      text = composeQuoted(quotesOf(S.current), text)
      quoteDrafts.delete(S.current)
      renderQuoteStrip()
    }
    if ((!text && !pendingImages.length) || !S.current) return
    if (S.connState !== 'online') { toast('当前离线，等待重连…', true); return }
    const images = pendingImages
    pendingImages = []
    renderStrip()
    // 先记下原文再清空：输入法可能在清空后把提交的文字写回来（iOS WebKit），
    // 下一帧/短延时里只要内容与原文相同就再清一次；不碰用户紧接着输入的新内容。
    justSent = rawInput ? { id: S.current, text: rawInput, until: Date.now() + 1500 } : null
    S._sentAt = { id: S.current, at: Date.now() }
    input.innerHTML = ''
    input.textContent = ''
    clearDraft(S.current)
    syncComposerCount()
    syncSendButton()   // 发出即清空：运行中按钮回到禁用态
    const wipeEcho = () => { if (isSentEcho(input.textContent)) return }
    requestAnimationFrame(wipeEcho)
    setTimeout(wipeEcho, 0)
    setTimeout(wipeEcho, 120)
    vibrate(8)
    sendPrompt(S.current, text, images, forceMode)  // 乐观上屏，失败在气泡上重试
    if (composerIsExpanded()) closeComposerExpand({ focus: 'input' })
  }
  // 发送：短按在 touchend 就执行（键盘收起引起的按钮位移会让合成 click 被丢弃＝第一次点白点），
  // 长按（420ms）= 本次反向（默认排队 → 长按插话；反之亦然）。鼠标/键盘仍走 click。
  const sendBtn = $('#send-btn')
  let sendLpTimer = null, sendLpFired = false, sendMoved = false, sendSx = 0, sendSy = 0, sendTouchAt = 0
  const cancelLp = () => clearTimeout(sendLpTimer)
  sendBtn.addEventListener('touchstart', (e) => {
    // disabled 只吞掉 click，iOS/Chromium 的 touch 事件照样会到达——这里显式挡掉
    if (sendBtn.disabled) return
    const t = e.touches[0]
    sendSx = t.clientX; sendSy = t.clientY
    sendMoved = false; sendLpFired = false
    cancelLp()
    sendLpTimer = setTimeout(() => {
      // 空输入：doSend 本就空跑，不再震动/提示，避免「说要发却没发」的误导（验证 F3）
      if (!composerHasContent()) { sendLpFired = false; return }
      // 反向只在运行中有意义：空闲时 queue/steer 无差别，按普通发送处理、无提示（验证 F2）
      const s = S.current ? sess(S.current) : null
      if (!s || !s.running) { sendLpFired = true; doSend(null); return }
      sendLpFired = true
      vibrate([30, 40, 30])
      const inv = busyEnter() === 'steer' ? 'queue' : 'steer'
      toast(inv === 'steer' ? '本次将插话发送 ⚡' : '本次将排队发送 ⏳')
      doSend(inv)
    }, 420)
  }, { passive: true })
  sendBtn.addEventListener('touchmove', (e) => {
    const t = e.touches[0]
    if (Math.abs(t.clientX - sendSx) > 10 || Math.abs(t.clientY - sendSy) > 10) { sendMoved = true; cancelLp() }
  }, { passive: true })
  sendBtn.addEventListener('touchcancel', () => { cancelLp(); sendMoved = true }, { passive: true })
  sendBtn.addEventListener('touchend', (e) => {
    cancelLp()
    const long = sendLpFired
    sendLpFired = false
    if (sendMoved || sendBtn.disabled) return
    sendTouchAt = Date.now()
    if (e.cancelable) e.preventDefault()  // 已在这里发送，吞掉合成 click 防止重复
    if (!long) doSend(null)
  }, { passive: false })
  sendBtn.addEventListener('click', () => { if (!sendBtn.disabled && Date.now() - sendTouchAt > 500) doSend(null) })
  // 排队操作单：背景关闭 + 下拽关闭
  $('#q-ov').addEventListener('click', (e) => { if (e.target.id === 'q-ov') closeQSheet() })
  // 会话长按操作单：初始化 + 背景关闭
  initSessionLongPress($('#list-scroll'))
  initPeekGestures($('#list-scroll'))
  // 选区片段引用：框选消息里的文字 → 浮动「引用」（复用 quoteNow 进 chips + 注解面板）
  initQuoteSelection()
  $('#sess-ov').addEventListener('click', (e) => { if (e.target.id === 'sess-ov') closeSessionMenu() })
}

/* ================= 启动 ================= */
buildShell()
/* 键盘适配：只在键盘很可能弹起时（visualViewport 明显小于布局视口）才把
   #app 钉到可视高度，让输入框贴住键盘上沿；其余情况保持 CSS 的 100% 高度。
   注意：不要在启动时无条件钉像素高度 —— iOS 独立 PWA 首屏的 vv 值不可靠，
   会把整个页面压短、底部留出大片黑边。 */
let keyboardLikelyOpen = false
let viewportFullH = 0       // 见过的最大可视高度：键盘把 innerHeight 一起改矮时仍能判断「弹起了」
let viewportPinned = null   // 当前钉住的 {top,height}：几何没变就不重复写样式
let viewportSyncGen = 0     // 焦点后补读的代次：换焦点/再次点按会作废旧定时器
let viewportSettleTimer = 0
const EDITABLE_FOCUS_SEL = '.input-box, .new-input, .q-edit-box, .auth-input, input, textarea, [contenteditable]'
/* 当前持有焦点的可编辑控件；焦点在两个输入框之间切换、或没有焦点时返回 null。 */
function activeEditable() {
  const el = document.activeElement
  if (!el || el === document.body || el === document.documentElement) return null
  if (!el.closest) return null
  return el.closest(EDITABLE_FOCUS_SEL) ? el : null
}
/* 焦点输入框的可视区校正：iOS 只保证「页面级」滚动，不会替 #app 这种固定布局里的
   内层滚动容器自动补位——新会话页的 #new-input 在 .scroll 里，键盘一压下来，
   输入框下缘（以及新输入的行）就落在键盘后面，只能手动上滑。这里只把被盖住的
   那一段滚出来；已经完整可见就什么都不做，不跟用户抢滚动。 */
function revealFocusedEditable() {
  const el = document.activeElement
  if (!el || el === document.body) return false
  if (!el.isContentEditable && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return false
  const vv = window.visualViewport
  const visibleTop = vv ? vv.offsetTop : 0
  const visibleBottom = visibleTop + (vv ? vv.height : window.innerHeight)
  const margin = 12
  let r = el.getBoundingClientRect()
  if (r.top >= visibleTop && r.bottom <= visibleBottom - margin) return true
  // 找最近的可滚动祖先：直接改它的 scrollTop，不会把外层列表/整页一起带走
  let sc = el.parentElement
  while (sc && sc !== document.body && sc !== document.documentElement) {
    const oy = getComputedStyle(sc).overflowY
    if ((oy === 'auto' || oy === 'scroll') && sc.scrollHeight > sc.clientHeight + 1) break
    sc = sc.parentElement
  }
  if (!sc || sc === document.body || sc === document.documentElement) return false
  // 滚动容器的下缘可能比可视区更高（抽屉/面板）：以两者更靠上的那条边为准
  const clipBottom = Math.min(visibleBottom, sc.getBoundingClientRect().bottom)
  r = el.getBoundingClientRect()
  const delta = r.bottom > clipBottom - margin ? r.bottom - (clipBottom - margin) : (r.top < visibleTop ? r.top - visibleTop - margin : 0)
  if (delta) sc.scrollTop += delta
  return true
}
if (window.visualViewport) {
  const app = $('#app')
  const applyVV = () => {
    const vv = window.visualViewport
    if (!app || !vv || !(vv.height > 0)) return
    if (vv.height > viewportFullH) viewportFullH = vv.height
    // 基线用「见过的最大可视高度」而不是当前 innerHeight：某些内核弹键盘时 innerHeight
    // 会一起变矮（Android 的 resizes-content），拿它做减数会把键盘态误判成「没弹起」，
    // 输入框就留在键盘后面。取最大值在两种内核上都是「键盘弹起」的正确判据。
    const fullH = Math.max(viewportFullH, window.innerHeight || 0)
    // iOS 开键盘时会先把 layout 视口上推（offsetTop）去够底部输入框。
    // 只钉 height=vv.height 不管 offsetTop：应用与可视区域错位，表现就是「整页被顶上去、上方全空白」。
    // 正确做法：应用精确覆盖可视视口（top=offsetTop、height=vv.height）——
    // 导航栏钉在屏幕顶，对话区压缩，输入框正好落在键盘上沿，即「只顶一部分」。
    const pinned = !!activeEditable() && keyboardLikelyOpen && vv.height < fullH - 120
    if (pinned) {
      const top = Math.round(vv.offsetTop), height = Math.round(vv.height)
      if (!viewportPinned || viewportPinned.top !== top || viewportPinned.height !== height) {
        app.style.top = top + 'px'
        app.style.height = height + 'px'
        viewportPinned = { top, height }
      }
      // 钉高之后再补位：键盘高度变了，原本「看得见」的输入框可能已落到键盘下面
      revealFocusedEditable()
    } else if (viewportPinned) {
      viewportPinned = null
      app.style.top = ''
      app.style.height = ''
    }
  }
  /* 键盘弹起是一段动画，visualViewport 的最后一帧 resize/scroll 在部分 iOS 版本上会迟到
     甚至丢（Safari 标签页里实测过整段没有事件）。拿到焦点后按几档延时重读一次当前几何，
     别只等那一个事件；iOS 把键盘收起但焦点没丢时再点同一个输入框也不会再发 focusin，
     所以重复点按、回前台、转屏都走同一条补读。 */
  const syncViewportAfterFocus = () => {
    const gen = ++viewportSyncGen
    for (const delay of [0, 80, 220, 480, 800]) {
      setTimeout(() => { if (gen === viewportSyncGen) applyVV() }, delay)
    }
  }
  window.visualViewport.addEventListener('resize', () => {
    if (activeEditable()) keyboardLikelyOpen = true
    applyVV()
    // 最后一帧事件之后可能还有一次布局落定（键盘收起/可视区平移）：补一帧，别停在中间态
    clearTimeout(viewportSettleTimer)
    viewportSettleTimer = setTimeout(applyVV, 250)
  })
  // iOS 键盘弹起/收起时还可能只平移可视视口（offsetTop 变化、没有 resize）：
  // 不跟这帧同步 top，应用会比可视区偏下一截，输入框重新被键盘盖住
  window.visualViewport.addEventListener('scroll', () => {
    if (activeEditable()) keyboardLikelyOpen = true
    applyVV()
  })
  // 桌面窗口缩放 / 安卓布局视口随键盘变化时也会走这里；最多把应用钉到当前可视区，几何不冲突。
  window.addEventListener('resize', () => { applyVV() })
  // 只在输入框聚焦（键盘弹起）时才钉高度：独立 PWA 首屏 vv 值不可靠
  document.addEventListener('focusin', (e) => {
    if (e.target.closest && e.target.closest(EDITABLE_FOCUS_SEL)) {
      keyboardLikelyOpen = true
      applyVV()
      revealFocusedEditable()
      syncViewportAfterFocus()
    }
  })
  // 焦点在两个输入框之间切换时 focusout 先于 focusin 到达：先让这一轮焦点变化落定，
  // 确认真的没有输入框持有焦点才复原外观，否则会闪一帧未钉住态（键盘看起来盖住输入框）
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (activeEditable()) { keyboardLikelyOpen = true; applyVV(); return }
      keyboardLikelyOpen = false
      applyVV()
    }, 0)
  })
  // 已经持有焦点时再点同一个输入框不会再发 focusin：补一档同步，覆盖
  // 「键盘收起但焦点没丢 → 再点输入框」这种只有点击、没有焦点事件的路径。
  document.addEventListener('pointerdown', (e) => {
    if (!e.target || !e.target.closest || !e.target.closest(EDITABLE_FOCUS_SEL)) return
    keyboardLikelyOpen = true
    syncViewportAfterFocus()
  }, { passive: true })
  // 回前台：iOS 可能把键盘留/收起而页面收不到完整的 vv 事件；补读一次当前几何
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    if (activeEditable()) keyboardLikelyOpen = true
    applyVV()
    syncViewportAfterFocus()
  })
  // bfcache 恢复 / 转屏同样可能跳过视口事件
  window.addEventListener('pageshow', () => { applyVV(); syncViewportAfterFocus() })
  window.addEventListener('orientationchange', () => { applyVV(); syncViewportAfterFocus() })
  // 输入过程中输入框会长高（新会话首条消息没有高度上限）：每输入一次补一次位，
  // 保证正在写的那一行不滑到键盘后面。已完整可见时 revealFocusedEditable 是空操作。
  document.addEventListener('input', (e) => {
    if (!keyboardLikelyOpen || !e.target || !e.target.closest || !e.target.closest(EDITABLE_FOCUS_SEL)) return
    revealFocusedEditable()
  })
}
/* ================= 语音模式（对讲机，2026-11-15） =================
 * 交互契约与 prototype/voice-mode 已确认版一致：按住任意处说话、松手发送、
 * 上滑取消、播报中按住＝打断插话、轻点＝暂停/继续；甲板常驻 暂停/重听/语速。
 * 输入：录音 → 宿主 /api/pwa.asr（DeepSeek）；输出：/api/pwa.tts-script 改写口语稿
 * → /api/pwa.tts 云端合成（锁屏可续播）→ <audio> 顺序播放；无 key 时输出回退
 * 系统 Web Speech（复用本文件 TTS 模块），输入侧给出明确提示。
 * 风格：token 全部来自本表 CSS 变量（PWA 同源）。 */
const VOICE = {
  state: 'idle', tok: 0, timer: null, holdT0: 0,
  cancelPending: false, cancelRect: null,
  wasSpeaking: false, pausedAtDown: false, prevWorking: null,
  recStream: null, recProc: null, recSource: null, recMute: null, pcm: [], micOK: null,
  wSrc: null, wStartAt: 0, wOffset: 0, wPlaying: false, wResolve: null, curBuf: null, pausedOffset: 0, userPaused: false,
  el: null, elReady: false, elActive: false, elResolve: null, curSeg: null, segMode: null,
  paras: [], pi: 0, engine: 'cloud', fetchingPara: -1,
  lastSpokenKey: null, lastSpokenItem: null,
  lastScript: null, lastScriptItem: null, lastScriptKey: null,   // 「查看朗读稿」：最近一次播报的原文/口语稿
  scriptCache: new Map(), pref: null,   // pref：全文应答的并行 TTS 预取（播放零缝隙）
  retryBlob: null, autoStopping: false,   // 识别失败保留音频 + 2 分钟上限
  asrAbort: null, sendTok: 0, sysPoll: null,   // 识别可取消 + 防双发 + 系统引擎完成轮询
  surface: 'voice', _barHold: false, _barPrep: false, _barDone: false,   // surface：'voice'=对讲面板 / 'bar'=浮播报条（朗读模式与手动🔊共用）
  speakTimer: null, speakGen: 0,   // turn/end 的「稍后播报」可取消排期（gen 挡住旧定时器）
}
/* ---- 交互模式：文字 | 朗读 | 语音（按会话存储，2026-11-21 三态化） ----
 * 旧两个开关收敛进一个模式位：全局「自动朗读回答」(dshm-tts-auto) 与按会话
 * 「语音模式」(dshm-voice-mode) → dshm-iamode（按会话）。读取时懒迁移：
 * 旧语音开关 → voice；旧自动朗读 → read；都没有 → text。
 * 朗读 = 只开播报（改写口语稿→云端合成→系统降级），输入仍是键盘；
 * 语音 = 按住说话的对讲全链路。 */
function modeMap() { try { return JSON.parse(localStorage.getItem('dshm-iamode') || '{}') } catch (e) { return {} } }
function modeOf(id) {
  const m = modeMap()
  if (id && m[id]) return m[id]
  // 旧键只读不写：显式选择（dshm-iamode 命中）永远优先；否则按旧语义回退
  if (id) {
    try {
      const legacy = JSON.parse(localStorage.getItem('dshm-voice-mode') || '{}')
      if (legacy[id]) return 'voice'
    } catch (e) {}
  }
  try { if (localStorage.getItem('dshm-tts-auto') === '1') return 'read' } catch (e) {}
  return 'text'
}
function modeSet(id, mode) {
  const m = modeMap()
  m[id] = mode
  try { localStorage.setItem('dshm-iamode', JSON.stringify(m)) } catch (e) {}
}
function voiceMode(id) { return modeOf(id) === 'voice' }
function voiceSetMode(id, on) { modeSet(id, on ? 'voice' : 'text') }
function micAvailable() {
  if (VOICE.micOK !== null) return VOICE.micOK
  VOICE.micOK = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)
  return VOICE.micOK
}
/* ---- 声音编排（earcon：升=开始，降=结束，双降=警示；iOS 无震动 API，音频即触觉） ---- */
let VAC = null
function vEnsureAudio() {
  try {
    if (!VAC) VAC = new (window.AudioContext || window.webkitAudioContext)()
    if (VAC.state === 'suspended') VAC.resume()
  } catch (e) {}
}
function vUnlock() {
  vEnsureAudio()
  if (!VAC || VAC._unlocked) return
  try {
    const src = VAC.createBufferSource()
    src.buffer = VAC.createBuffer(1, 1, 22050)
    src.connect(VAC.destination); src.start(0)
    if (VAC.state === 'running') VAC._unlocked = true
  } catch (e) {}
}
function vTone(freq, t0, dur, gain, type) {
  const o = VAC.createOscillator(), g = VAC.createGain()
  o.type = type || 'sine'; o.frequency.value = freq
  const t = VAC.currentTime + t0
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g); g.connect(VAC.destination)
  o.start(t); o.stop(t + dur + 0.02)
}
function vCue(fn) { try { vUnlock(); if (VAC) fn() } catch (e) {} }
const vPress = () => vCue(() => vTone(523, 0, .04, .16, 'triangle'))
const vWarn = () => vCue(() => { vTone(700, 0, .06, .12); vTone(540, .075, .07, .12) })
const vBack = () => vCue(() => vTone(660, 0, .05, .10))
const vRoger = () => { vCue(() => { vTone(740, 0, .08, .16); vTone(1108, .10, .12, .14) }) }
const vTick = () => vCue(() => vTone(660, 0, .05, .10))
const vDone = () => vCue(() => { vTone(880, 0, .09, .13); vTone(587, .11, .13, .12) })
const vDiscard = () => vCue(() => vTone(420, 0, .09, .14, 'triangle'))
const vPauseCue = () => vCue(() => vTone(560, 0, .05, .11))
const vResumeCue = () => vCue(() => vTone(740, 0, .05, .11))
/* iOS 音频解锁：朗读模式是「自动播报」——播报开始那一刻没有用户手势，只能靠此前
 * 任意一次点击/触摸把两个引擎备好（WebAudio context + <audio> 元素）。重启 PWA 后
 * 模式从 localStorage 恢复，选模式那一拍的手势早没了；不解锁就会静默卡在"正在播报"。 */
let vWarmed = false
function vArmAudio() {
  vUnlock(); vUnlockEl()
  if (!vWarmed) { vWarmed = true; try { ttsWarm() } catch (e) {} }
}
document.addEventListener('click', vArmAudio, { passive: true })
document.addEventListener('pointerdown', vArmAudio, { passive: true })
/* ---- 状态渲染 ---- */
const V_WORDS = { idle: '就绪', recording: '在听', asr: '识别中…', thinking: '发送中…', speaking: '正在播报' }
function vFlash(t, shake) {
  const w = $('#v-word')
  if (!w) return
  w.textContent = t
  w.classList.remove('v-swap', 'v-shake'); void w.offsetWidth
  w.classList.add(shake ? 'v-shake' : 'v-swap')
}
function vSetState(st) {
  VOICE.state = st
  const v = $('#voice-view')
  if (!v) return
  v.dataset.state = st
  if (st !== 'recording') VOICE.cancelPending = false
  v.classList.toggle('v-canceling', st === 'recording' && VOICE.cancelPending)
  v.classList.toggle('v-paused', st === 'speaking' && vIsPaused())
  let w = V_WORDS[st], h = ''
  if (st === 'idle') {
    if (!micAvailable()) h = '麦克风不可用：需 HTTPS 访问（tailscale serve）'
    else if (VOICE.retryBlob) h = '识别失败 · 轻点重试 · 或按住重说'
    else h = '按住说话 · 松手发送 · 上滑取消'
  }
  else if (st === 'recording') h = VOICE.cancelPending ? '松开手指 · 取消发送' : '松手发送 · 上滑取消 · 最长 2 分钟'
  else if (st === 'asr') h = '正在识别你说的话…'
  else if (st === 'thinking') h = '正在组织回答…'
  else if (st === 'speaking') h = vIsPaused() ? '轻点继续 · 按住插话' : '按住可打断插话 · 轻点暂停'
  const we = $('#v-word')
  if (we && we.textContent !== w) { we.textContent = w; we.classList.remove('v-swap'); void we.offsetWidth; we.classList.add('v-swap') }
  $('#v-hint').textContent = h
  vSyncDeck()
  barRender()   // 两表面同源：状态一变，浮播报条同步（朗读模式没有面板，只有它）
}
function vSyncDeck() {
  const speaking = VOICE.state === 'speaking'
  const pp = $('#v-pp')
  if (pp) { pp.disabled = !speaking; pp.setAttribute('aria-label', vIsPaused() ? '继续播报' : '暂停播报'); pp.classList.toggle('v-resume', vIsPaused()) }
  const rp = $('#v-replay')
  if (rp) rp.disabled = !(speaking || (VOICE.state === 'idle' && VOICE.paras.length))
}
function vIsPaused() { return VOICE.state === 'speaking' && !!VOICE.userPaused }
/* ---- 界面挂载/卸载（会话级开关） ---- */
function syncVoiceSurface(s) {
  const v = $('#voice-view')
  if (!v) return
  const ro = subagentReadonly(s)
  const m = modeOf(s.id)
  const voiceOn = m === 'voice' && !ro
  if (voiceOn && composerIsExpanded()) closeComposerExpand({ animate: false, focus: 'none' })
  v.style.display = voiceOn ? 'flex' : 'none'
  const comp = $('#view-chat .composer-wrap')
  if (comp) comp.style.visibility = voiceOn ? 'hidden' : ''
  // 顶栏模式胶囊：图标 + 当前模式名，点开三选面板（平时不铺开、不抢注意力）
  const btn = $('#vm-btn')
  if (btn) {
    btn.style.display = ro ? 'none' : ''
    syncModeBtn(m)
  }
  // 声明式只负责显隐；语音表面有活才兜底收尾，别碰朗读模式的浮条播报
  if (!voiceOn && VOICE.surface === 'voice' && VOICE.state !== 'idle') voiceStopAll()
  if (voiceOn) { vSetState(VOICE.state === 'idle' ? 'idle' : VOICE.state); voiceWakeLock() }
}
const MODE_META = {
  text: { name: '文字', icon: 'chat', desc: '只看文字回复，最安静' },
  read: { name: '朗读', icon: 'speaker', desc: '你打字，AI 把回答念给你听' },
  voice: { name: '语音', icon: 'mic', desc: '按住说话，对讲模式' },
}
function syncModeBtn(m) {
  const meta = MODE_META[m] || MODE_META.text
  const ico = $('#vm-ico')
  if (ico) { ico.textContent = ''; ico.appendChild(icon(meta.icon, 15)) }
  const nm = $('#vm-name')
  if (nm) nm.textContent = meta.name
}
function voiceStopAll() {
  VOICE.tok++
  VOICE.sendTok++
  voiceCancelScheduledSpeak()
  clearTimeout(VOICE.timer)
  try { if (VOICE.asrAbort) VOICE.asrAbort.abort() } catch (e) {}
  VOICE.asrAbort = null
  VOICE.paras = []; VOICE.pi = 0; VOICE.wasSpeaking = false; VOICE.prevWorking = null
  VOICE.cancelPending = false
  VOICE.pref = null; VOICE.retryBlob = null
  VOICE._barHold = false; VOICE._barPrep = false; VOICE._barDone = false
  vRecCleanup()   // 停采集、释放麦克风
  clearInterval(VOICE.sysPoll)
  vAudioStop()
  ttsStop(true)
  vSetState('idle')
  vWakeRelease()
}
/* 只收麦克风侧（录音/识别），不碰正在进行的播报：语音→朗读转场用 */
function vStopCapture() {
  VOICE.sendTok++
  clearTimeout(VOICE.timer)
  try { if (VOICE.asrAbort) VOICE.asrAbort.abort() } catch (e) {}
  VOICE.asrAbort = null
  VOICE.cancelPending = false
  VOICE.retryBlob = null
  vRecCleanup()
  if (VOICE.state === 'recording' || VOICE.state === 'asr') vSetState('idle')
}
function vAudioStop() {
  vWaStop()
  vElStop()
  VOICE.curBuf = null
  VOICE.curSeg = null
  VOICE.segMode = null
  VOICE.userPaused = false
  VOICE.pausedOffset = 0
}
let vWakeLock = null
async function voiceWakeLock() {
  try {
    const keep = voiceMode(S.current || '') || (VOICE.surface === 'bar' && VOICE.state === 'speaking')
    if ('wakeLock' in navigator && !vWakeLock && keep) vWakeLock = await navigator.wakeLock.request('screen')
  } catch (e) { vWakeLock = null }
}
function vWakeRelease() {
  if (!vWakeLock) return
  if (voiceMode(S.current || '')) return   // 语音模式仍常开屏幕
  try { vWakeLock.release() } catch (e) {}
  vWakeLock = null
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { voiceWakeLock(); vArmAudio() } })
/* ---- 按压手势：录音 / 上滑取消 / 轻点暂停 / 打断 ---- */
function vOnDown(e) {
  if (VOICE.state === 'recording') return
  e.preventDefault()
  const zone = $('#v-zone')
  try { zone.setPointerCapture(e.pointerId) } catch (err) {}
  VOICE.holdT0 = Date.now()
  VOICE.cancelPending = false
  VOICE.cancelRect = ($('#v-cancel') || {}).getBoundingClientRect ? $('#v-cancel').getBoundingClientRect() : null
  VOICE.prevWorking = (VOICE.state === 'asr' || VOICE.state === 'thinking') ? VOICE.state : null
  VOICE.wasSpeaking = (VOICE.state === 'speaking')
  VOICE.pausedAtDown = vIsPaused()
  vUnlock(); vUnlockEl()
  if (VOICE.wasSpeaking) {
    if (VOICE.engine === 'system') { try { speechSynthesis.pause() } catch (err) {} }       // 降级引擎：同样"按下即静音"
    else if (VOICE.segMode === 'el' && VOICE.el && VOICE.elActive) { try { VOICE.el.pause() } catch (err) {} }   // 元素播放：pause 保位置，轻点/自愈可续
    else if (VOICE.wPlaying) { VOICE.pausedOffset = vWaElapsed(); vWaStop() }   // 立即静音；缓冲保命，轻点可恢复
  } else {
    // asr/thinking 期间按住：掐掉上一条在途识别（它已被这次按打断言取代），直接录新话
    if (VOICE.prevWorking) {
      VOICE.sendTok++
      try { if (VOICE.asrAbort) VOICE.asrAbort.abort() } catch (err) {}
      VOICE.asrAbort = null
    }
    if (!micAvailable()) { toast('麦克风不可用：需要 HTTPS 访问（tailscale serve 后重进）', true); return }
    vRecStart()
  }
  vPress(); vibrate(8)
  vSetState('recording')
}
function vOnMove(e) {
  if (VOICE.state !== 'recording' || !VOICE.cancelRect) return
  const inC = e.clientY <= VOICE.cancelRect.bottom + 6
  if (inC !== VOICE.cancelPending) {
    VOICE.cancelPending = inC
    vibrate(12); inC ? vWarn() : vBack()
    vSetState('recording')
  }
}
async function vOnUp(e) {
  if (VOICE.state !== 'recording') return
  if (e.cancelable) e.preventDefault()
  const held = Date.now() - VOICE.holdT0
  if (VOICE.cancelPending) {           // 上滑取消：作废，什么都不发
    vRecDiscard()
    if (VOICE.prevWorking) clearTimeout(VOICE.timer)
    if (VOICE.wasSpeaking) {           // 反悔自愈：从中断处继续
      if (VOICE.pausedAtDown) { VOICE.userPaused = true }
      else if (VOICE.engine === 'system') { try { speechSynthesis.resume() } catch (err) {} }
      else if (VOICE.segMode === 'el' && VOICE.el && VOICE.elActive) { VOICE.userPaused = false; try { VOICE.el.play() } catch (err) {} }
      else { VOICE.userPaused = false; vRunSeg(VOICE.lastSpokenKey, VOICE.pausedOffset || 0) }
      vSetState('speaking'); vFlash(VOICE.pausedAtDown ? '已取消 · 维持暂停' : '已取消 · 继续播报'); vResumeCue()
    } else { vSetState('idle'); vFlash('已取消'); vDiscard() }   // 取消后必须回 idle：否则录音计时器/在听视觉会一直跑（真机反馈）
    VOICE.prevWorking = null; VOICE.wasSpeaking = false
    vibrate(6)
    return
  }
  if (held < 250) {                    // 轻点
    if (VOICE.wasSpeaking) { vTogglePause(); VOICE.prevWorking = null; return }
    if (VOICE.prevWorking) { const pw = VOICE.prevWorking; VOICE.prevWorking = null; vSetState(pw); return }
    if (VOICE.retryBlob) {             // 识别失败后轻点：重试刚才那段音频（不重录）
      const b = VOICE.retryBlob
      VOICE.retryBlob = null
      vRecDiscard()
      vTranscribeAndSend(b)
      return
    }
    vRecDiscard(); vSetState('idle'); vFlash('轻点了 · 按住说话', true)
    return
  }
  // 正常发话（也用于 2 分钟上限自动发送）
  VOICE.prevWorking = null
  if (VOICE.wasSpeaking) {             // 打断播报发话：此刻才真正终止
    VOICE.tok++
    vAudioStop(); ttsStop(true)
  }
  VOICE.wasSpeaking = false
  vSubmitRecording()
}
/* 停止录音并送出发言；识别失败时保留音频（VOICE.retryBlob），轻点可重试——绝不直接丢 */
async function vSubmitRecording() {
  if (VOICE.state !== 'recording') return
  const blob = vRecStop()
  if (!blob) { vSetState('idle'); vFlash('没录上 · 再试一次'); return }
  await vTranscribeAndSend(blob)
}
async function vTranscribeAndSend(blob) {
  const myTok = ++VOICE.sendTok
  vSetState('asr')
  let text = ''
  VOICE.asrAbort = new AbortController()
  const timeout = setTimeout(() => { try { VOICE.asrAbort.abort() } catch (err) {} }, 40000)
  try {
    const r = await fetch('/api/pwa.asr', { method: 'POST', body: blob, headers: { 'content-type': blob.type || 'audio/wav' }, signal: VOICE.asrAbort.signal })
    if (r.status === 401) { await confirmAuthExpired(); throw new Error(S.authExpired ? '登录已过期' : '鉴权暂不可用，请稍后重试') }
    const j = await r.json().catch(() => null)
    if (!r.ok) throw new Error((j && j.message) || ('ASR ' + r.status))
    text = String((j && j.text) || '').trim()
  } catch (err) {
    clearTimeout(timeout); VOICE.asrAbort = null
    if (myTok !== VOICE.sendTok) return
    VOICE.retryBlob = blob   // 音频先留住
    vSetState('idle'); vFlash('识别失败 · 轻点重试', true)
    toast('识别失败：' + err.message + '（音频已保留，轻点可重试）', true)
    return
  }
  clearTimeout(timeout); VOICE.asrAbort = null
  if (myTok !== VOICE.sendTok) return
  if (!text) { VOICE.retryBlob = blob; vSetState('idle'); vFlash('没听清 · 轻点重试或再说一次', true); return }
  VOICE.retryBlob = null
  if (VOICE.lastLevel && VOICE.lastLevel < 0.01) vFlash('声音偏小 · 已自动放大')
  vSetState('thinking')                 // 保持"思考中"直到 turn/end 触发播报或用户再按
  vibrate([18, 70, 18]); vRoger()
  const s = sess(S.current)
  const hint = '\n\n（语音模式：我正在听，请用口语短段落回复、先说结论、不要贴长代码或表格）'
  sendPrompt(S.current, text + hint, null, s && s.running ? 'steer' : undefined)
    .catch(() => { if (myTok === VOICE.sendTok && VOICE.state === 'thinking') vSetState('idle') })
}
/* ---- 录音（2026-11-15 v2：WebAudio 采 PCM、客户端编 WAV）
 * iOS MediaRecorder 的 m4a 分片封装不标准，宿主机 afconvert 打不开（真机实测报
 * Couldn't open input file）；改为 getUserMedia + ScriptProcessor 采 Float32，
 * 降采样到 16k、编 16-bit PCM WAV 直发——DeepSeek ASR 原生支持，宿主零转码。 */
const REC_RATE = 16000
const REC_MAX_S = 118   // 上限 2 分钟：DeepSeek ASR 单次最长 120s，留 2s 余量；到点自动发送
function vRecStart() {
  try { vEnsureAudio() } catch (e) {}   // 手势内同步解锁 AudioContext
  VOICE.pcm = []
  VOICE.recProc = VOICE.recSource = VOICE.recMute = null
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then((stream) => {
    VOICE.recStream = stream
    try {
      const src = VAC.createMediaStreamSource(stream)
      // 100Hz 高通：风声是低频隆隆，先切掉，避免它吃掉动态范围/顶爆麦克风
      const hp = VAC.createBiquadFilter()
      hp.type = 'highpass'; hp.frequency.value = 100; hp.Q.value = 0.7
      const proc = VAC.createScriptProcessor(2048, 1, 1)
      const mute = VAC.createGain(); mute.gain.value = 0
      src.connect(hp); hp.connect(proc); proc.connect(mute); mute.connect(VAC.destination)
      proc.onaudioprocess = (ev) => { VOICE.pcm.push(new Float32Array(ev.inputBuffer.getChannelData(0))) }
      VOICE.recSource = src; VOICE.recHp = hp; VOICE.recProc = proc; VOICE.recMute = mute
    } catch (e) {
      toast('录音启动失败：' + (e && e.message), true)
      vRecCleanup()
    }
  }, (e) => {
    toast('麦克风不可用：' + (e && e.name === 'NotAllowedError' ? '浏览器拒绝了麦克风权限' : (e && e.message)), true)
    if (VOICE.state === 'recording') vSetState('idle')
  })
}
function vRecStop() {   // 同步收尾：拼 PCM → 16k → WAV Blob（无有效音频返回 null）
  const chunks = VOICE.pcm || []
  const rate = (VAC && VAC.sampleRate) || 48000
  vRecCleanup()
  const total = chunks.reduce((n, a) => n + a.length, 0)
  if (total < rate * 0.2) return null
  const merged = new Float32Array(total)
  let off = 0
  for (const a of chunks) { merged.set(a, off); off += a.length }
  const ratio = rate / REC_RATE
  const outLen = Math.floor(merged.length / ratio)
  const mono = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const s0 = Math.floor(i * ratio), s1 = Math.min(merged.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = s0; j < s1; j++) sum += merged[j]
    mono[i] = sum / Math.max(1, s1 - s0)
  }
  // 电平归一：真机反馈风大/离得远时识别不准——统一到 ASR 友好的电平（不改变音色）
  const gain = vAutoGain(mono, REC_RATE)
  const pcm16 = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const v = Math.max(-0.98, Math.min(0.98, mono[i] * gain))
    pcm16[i] = v < 0 ? v * 0x8000 : v * 0x7fff
  }
  return vEncodeWav(pcm16, REC_RATE)
}
/* 录音电平归一：以 20ms 帧 RMS 的 90 分位（近似语音主体电平）为基准放大到 0.12，
 * 增益限制在 0.5~8 倍，最后做峰值限制。对干净语音几乎无感，对离得远/风大能明显
 * 提升识别率（不会改变音色，只调音量）。 */
function vAutoGain(mono, rate) {
  try {
    const N = Math.max(1, Math.round(rate * 0.02))
    const frames = Math.floor(mono.length / N)
    if (!frames) return 1
    const fr = new Float32Array(frames)
    for (let f = 0; f < frames; f++) {
      let x = 0
      for (let i = f * N; i < (f + 1) * N; i++) x += mono[i] * mono[i]
      fr[f] = Math.sqrt(x / N)
    }
    const sorted = Array.from(fr).sort((a, b) => a - b)
    const p90 = sorted[Math.max(0, Math.floor(sorted.length * 0.9))] || 0
    VOICE.lastLevel = p90
    if (!p90 || p90 < 1e-4) return 1
    return Math.max(0.5, Math.min(8, 0.12 / p90))
  } catch (e) { return 1 }
}
/* 展示层剥离语音模式提示词：提示只用于向 agent 传达"我在听"的上下文，
 * 不该出现在用户自己的气泡里（发送的原文仍含提示，协议/日志不受影响）。 */
function voiceStripHint(t) {
  return String(t || '')
    .replace(/\n*（语音模式：我正在听[^）]*）\s*$/, '')
    .replace(/^（语音模式：我正在听[^）]*）\s*$/, '')
}
function vEncodeWav(pcm16, rate) {
  const dataBytes = pcm16.length * 2
  const buf = new ArrayBuffer(44 + dataBytes)
  const dv = new DataView(buf)
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)) }
  wr(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); wr(8, 'WAVE')
  wr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
  wr(36, 'data'); dv.setUint32(40, dataBytes, true)
  new Int16Array(buf, 44).set(pcm16)
  return new Blob([buf], { type: 'audio/wav' })
}
function vRecDiscard() { VOICE.pcm = []; vRecCleanup() }
function vRecCleanup() {
  try { if (VOICE.recProc) { VOICE.recProc.onaudioprocess = null; VOICE.recProc.disconnect() } } catch (e) {}
  try { if (VOICE.recSource) VOICE.recSource.disconnect() } catch (e) {}
  try { if (VOICE.recMute) VOICE.recMute.disconnect() } catch (e) {}
  try { if (VOICE.recStream) VOICE.recStream.getTracks().forEach((t) => t.stop()) } catch (e) {}
  VOICE.recProc = null; VOICE.recSource = null; VOICE.recMute = null; VOICE.recStream = null; VOICE.pcm = []
}
/* ---- 播报：改写 → 分段 → 云端 TTS（audio 元件，锁屏可续）→ 降级 Web Speech ----
 * 单一状态机两个表面（VOICE.surface）：'voice' 驱动对讲面板；'bar' 驱动输入框上方
 * 浮播报条（朗读模式的自动播报 + 任何模式的手动 🔊）。管线本体只有一份。 */
async function voiceSpeak(s, item) { return speakPipeline(s, item, 'voice') }
async function readSpeak(s, item) { return speakPipeline(s, item, 'bar') }
/* turn/end 后延 500ms 再开播（等最后一条渲染落定）。排期可取消：
 * 新一轮开始 / 退出语音模式时作废；定时器醒来时若用户已在录音/识别也跳过，
 * 旧定时器永远不会抢掉用户刚开始的对话。 */
function voiceScheduleSpeak(s, item) {
  voiceCancelScheduledSpeak()
  const gen = VOICE.speakGen
  VOICE.speakTimer = setTimeout(() => {
    if (VOICE.speakGen !== gen || S.current !== s.id) return
    if (VOICE.state === 'recording' || VOICE.state === 'asr') return   // 用户已在录/刚松开：这条回复已经不新鲜
    voiceSpeak(s, item)
  }, 500)
}
function voiceCancelScheduledSpeak() {
  VOICE.speakGen++
  if (VOICE.speakTimer) { clearTimeout(VOICE.speakTimer); VOICE.speakTimer = null }
}
async function speakPipeline(s, item, surface) {
  if (VOICE.state === 'recording' || VOICE.state === 'asr') return   // 不打断用户正在进行的输入
  voiceCancelScheduledSpeak()
  const key = s.id + '#' + (item.seq != null ? item.seq : (item.text || '').slice(0, 24))
  VOICE.lastSpokenKey = key; VOICE.lastSpokenItem = item; VOICE.surface = surface
  // 新回复顶替旧播报：三种引擎都先停干净，避免旧回复在下面拿稿/预取期间继续出声
  vWaStop(); vElStop(); ttsStop(true); vRevokePref(); VOICE.segMode = null
  VOICE.userPaused = false; VOICE.curBuf = null; VOICE.curSeg = null; VOICE.pausedOffset = 0
  vSetState('speaking')   // 先占状态；拿稿期间显示"整理口语稿…"
  if (surface === 'voice') vFlash('整理口语稿…')
  else { barPrepShow(); vUnlockEl() }
  let script = VOICE.scriptCache.get(key)
  if (script === undefined) {
    script = null
    try {
      const r = await fetch('/api/pwa.tts-script', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: item.text }),
        signal: AbortSignal.timeout(45000),
      })
      if (r.ok) script = (await r.text()).trim()
      else if (r.status === 401) await confirmAuthExpired()
    } catch (e) { /* 改写失败 → 本地规则兜底 */ }
    if (script && !ttsScriptComplete(script)) script = null   // 句中断流：退回完整原文，别念一半
    if (!script) script = ttsPrepare(item.text)
    VOICE.scriptCache.set(key, script)
    if (VOICE.scriptCache.size > 60) VOICE.scriptCache.delete(VOICE.scriptCache.keys().next().value)
  }
  if (VOICE.lastSpokenKey !== key || VOICE.state !== 'speaking') return   // 期间被打断/切走
  VOICE.paras = script.split(/\n+/).map((t) => t.trim()).filter(Boolean)
    .flatMap((p) => (p.length > 260 ? p.replace(/([。！？；])/g, '$1\u0001').split('\u0001').map((x) => x.trim()).filter(Boolean) : [p]))
    .slice(0, 40)
  VOICE.pi = 0; VOICE.engine = 'cloud'
  VOICE.pref = VOICE.paras.map((p) => vFetchPara(p))   // 并行预取：段间零缝隙（真机反馈断断续续的根因是逐段串行请求）
  VCOOK('ok', item, script)   // 供「查看朗读稿」对照
  if (surface === 'bar') { barPlayShow(); voiceWakeLock() } else vTick()
  vPlayNext(key)
}
function vPlayNext(key) {
  if (VOICE.lastSpokenKey !== key || VOICE.state !== 'speaking') return
  if (VOICE.pi >= VOICE.paras.length) {   // 全部播完：交给用户
    vDone(); vibrate([12, 80, 12])
    VOICE.paras = []; VOICE.pi = 0
    if (VOICE.surface === 'bar') { VOICE.state = 'idle'; barDone() }   // 浮条停驻：播报完成 · ▶ 重听
    else vSetState('idle')
    return
  }
  Promise.resolve(VOICE.pref && VOICE.pref[VOICE.pi]).then((seg) => {
    if (!seg) { vFallbackSystem(key); return }
    if (VOICE.lastSpokenKey !== key || VOICE.state !== 'speaking') return
    VOICE.curSeg = seg
    VOICE.pausedOffset = 0
    vRunSeg(key, 0)
  })
}
function vSysWatch(key) {
  clearInterval(VOICE.sysPoll)
  let silent = 0
  const finish = () => {
    clearInterval(VOICE.sysPoll)
    if (VOICE.state !== 'speaking') return
    vDone(); vibrate([12, 80, 12]); VOICE.paras = []; VOICE.pi = 0
    if (VOICE.surface === 'bar') { VOICE.state = 'idle'; barDone() }
    else vSetState('idle')
  }
  VOICE.sysPoll = setInterval(() => {
    if (VOICE.engine !== 'system' || VOICE.lastSpokenKey !== key) { clearInterval(VOICE.sysPoll); return }
    if (!TTS.on) { finish(); return }   // ttsPlayIdx 播完会自己 ttsStop
    // 系统语音被浏览器静默丢弃（iOS 无手势唤醒时常见：speak() 既不回调也不出声）：
    // 连续 2.5 秒既不在说、也不在排队 → 直接收尾，绝不把浮条永久留在"正在播报"。
    const sp = window.speechSynthesis
    if (sp && !sp.speaking && !sp.pending) {
      silent++
      if (silent >= 10) {
        ttsStop(true); finish()
        if (VOICE.surface === 'bar') toast('自动播报被浏览器拦截 · 点 ▶ 重听', true)   // 点按是新手势，必能出声
      }
    } else silent = 0
  }, 250)
}
/* ---- 播放层：默认 Web Audio（已解锁、无手势限制）；加速时改用 <audio> 元素 ----
 * 原因（真机反馈）：AudioBufferSource.playbackRate 是重采样，1.5×/2× 会连音高一起
 * 拉高（声音变了）；HTMLMediaElement 的 preservesPitch 默认保调，只提速不变调。
 * <audio> 元素先用静音片段在手势里解锁；若被 iOS 拒绝（play() reject），
 * 再退回 Web Audio（此时才接受变调）。 */
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='
function vUnlockEl() {
  try {
    if (!VOICE.el) {
      const el = new Audio()
      el.preload = 'auto'
      el.setAttribute('playsinline', '')
      VOICE.el = el
    }
    if (!VOICE.elReady) {
      VOICE.el.src = SILENT_WAV
      const p = VOICE.el.play()
      if (p && p.then) p.then(() => { VOICE.elReady = true; try { VOICE.el.pause() } catch (e) {} }).catch(() => {})
    }
  } catch (e) {}
}
function vWaStop() {
  const r = VOICE.wResolve; VOICE.wResolve = null
  try { if (VOICE.wSrc) { VOICE.wSrc.onended = null; try { VOICE.wSrc.stop() } catch (e) {} VOICE.wSrc.disconnect() } } catch (e) {}
  VOICE.wSrc = null; VOICE.wPlaying = false
  if (r) r('stopped')   // 主动停下 ≠ 播放失败：暂停/停止/切段时不该触发系统语音兜底
}
function vWaPlay(buf, from) {
  vWaStop()
  if (!VAC || !buf) return Promise.resolve(false)
  const go = () => {
    const src = VAC.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = 1    // 音高保护：WebAudio 不做变速（变速交给 <audio> 元素）
    src.connect(VAC.destination)
    VOICE.wSrc = src
    VOICE.wStartAt = VAC.currentTime
    VOICE.wOffset = from || 0
    VOICE.wPlaying = true
    try { src.start(0, VOICE.wOffset) } catch (e) { VOICE.wPlaying = false; return Promise.resolve(false) }
    VOICE.segMode = 'wa'   // 起播即标记：暂停/续播要立刻知道当前是哪个引擎（原先等播完才标记 → 暂停变重播）
    return new Promise((resolve) => {
      VOICE.wResolve = resolve
      src.onended = () => {
        if (VOICE.wResolve === resolve) VOICE.wResolve = null
        if (VOICE.wSrc === src) { VOICE.wSrc = null; VOICE.wPlaying = false }
        resolve(true)
      }
    })
  }
  if (VAC.state === 'running') return go()
  /* context 被挂起（iOS 自动播报无手势 / 后台切回）：resume 是异步的，先给它 600ms；
     仍然挂起就返回 false——上层会降级系统语音，而不是对着静音 context 无限等 onended。 */
  try { VAC.resume().catch(() => {}) } catch (e) {}
  return new Promise((resolve) => {
    const t0 = Date.now()
    ;(function poll() {
      if (VAC.state === 'running') { resolve(go()); return }
      if (Date.now() - t0 > 600) { resolve(false); return }
      setTimeout(poll, 60)
    })()
  })
}
function vWaElapsed() {
  return (VOICE.wOffset || 0) + (VOICE.wPlaying && VAC ? (VAC.currentTime - VOICE.wStartAt) : 0)
}
function vElStop() {
  const r = VOICE.elResolve; VOICE.elResolve = null
  try { if (VOICE.el) { VOICE.el.onended = null; VOICE.el.pause() } } catch (e) {}
  VOICE.elActive = false
  if (r) r('stopped')   // 同上：主动暂停/停止不算失败
}
function vElPlay(seg, from) {
  const el = VOICE.el
  if (!el || !VOICE.elReady || !seg || !seg.url) return Promise.resolve(false)
  try {
    el.onended = null
    if (el.src !== seg.url) el.src = seg.url
    el.preservesPitch = true
    try { el.webkitPreservesPitch = true } catch (e) {}
    el.playbackRate = TTS.rate
    try { el.currentTime = from || 0 } catch (e) {}
    VOICE.elActive = true
    const p = el.play()
    VOICE.segMode = 'el'   // 同上：起播即标记
    return new Promise((resolve) => {
      const done = (ok) => {
        if (VOICE.elResolve === done) VOICE.elResolve = null
        VOICE.elActive = false
        el.onended = null
        resolve(ok)
      }
      VOICE.elResolve = done
      el.onended = () => done(true)
      if (p && p.catch) p.catch(() => done(false))
    })
  } catch (e) { return Promise.resolve(false) }
}
function vPlaySeg(seg, from) {
  const viaWa = () => vWaPlay(seg.buf, from).then((r2) => { if (r2 === true) VOICE.segMode = 'wa'; return r2 })
  // 元素优先（已解锁时）：不依赖 AudioContext 状态、锁屏可续、保调加速一并以播放速率实现
  if (VOICE.elReady && seg.url) {
    return vElPlay(seg, from).then((ok) => {
      if (ok === true) { VOICE.segMode = 'el'; return true }
      if (ok === 'stopped') return 'stopped'
      return viaWa()
    })
  }
  return viaWa()
}
function vRunSeg(key, from) {
  const seg = VOICE.curSeg
  if (!seg) return
  vPlaySeg(seg, from).then((ok) => {
    if (ok === 'stopped') return   // 暂停/停止/切段：由调用方接管，不算失败
    if (VOICE.lastSpokenKey !== key || VOICE.state !== 'speaking') return
    if (ok !== true) { vFallbackSystem(key); return }   // 两个引擎都真起不来 → 系统语音兜底，绝不把浮条留在"正在播报"
    VOICE.pi++
    vSyncDeck()
    vPlayNext(key)
  })
}
function vFetchPara(text) {   // 取音频并解码（并行预取用）；失败返回 null
  return fetch('/api/pwa.tts', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, voice: 'stella' }),
    signal: AbortSignal.timeout(30000),
  }).then(async (r) => {
    if (!r.ok) return null
    const blob = await r.blob()
    const ab = await blob.arrayBuffer()
    let buf = null
    try { buf = await VAC.decodeAudioData(ab.slice(0)) } catch (e) { buf = null }
    if (!buf) return null
    return { buf, url: URL.createObjectURL(blob) }
  }).catch(() => null)
}
function vRevokePref() {
  try {
    (VOICE.pref || []).forEach((p) => {
      if (p && p.then) p.then((seg) => { if (seg && seg.url) URL.revokeObjectURL(seg.url) }, () => {})
    })
  } catch (e) {}
  VOICE.pref = null
}
/* 云端合成不可用（无 key / 内容审核 / 解码失败）→ 系统语音引擎兜底剩余文本 */
function vFallbackSystem(key) {
  if (VOICE.lastSpokenKey !== key || VOICE.state !== 'speaking') return
  VOICE.engine = 'system'
  ttsSpeak(sess(S.current), { text: VOICE.paras.slice(VOICE.pi).join('\\n') })
  vSetState('speaking')
  vSysWatch(key)
}
/* 「查看朗读稿」的数据：最近一次播报的原文与口语稿（按会话，供 ⋯ 菜单对照） */
function VCOOK(status, item, script) {
  if (status !== 'ok') return
  VOICE.lastScript = script
  VOICE.lastScriptItem = item
  VOICE.lastScriptKey = VOICE.lastSpokenKey
}
function vTogglePause() {
  vArmAudio()   // 继续播放在手势里发生：顺手把两个引擎重新解锁，避免长暂停后 context 已挂起
  if (VOICE.engine === 'system') { ttsPauseResume(); vSetState('speaking'); return }
  if (VOICE.segMode === 'el' && VOICE.el && VOICE.elActive) {
    if (VOICE.el.paused) {
      VOICE.userPaused = false; vResumeCue()
      const pp = VOICE.el.play()
      if (pp && pp.catch) pp.catch(() => { if (!VOICE.userPaused) vRunSeg(VOICE.lastSpokenKey, VOICE.pausedOffset || 0) })
    } else { try { VOICE.el.pause() } catch (e) {} VOICE.userPaused = true; vPauseCue() }
    vSetState('speaking')
    return
  }
  if (VOICE.wPlaying) {
    VOICE.pausedOffset = vWaElapsed()
    VOICE.userPaused = true
    vWaStop()
    vPauseCue()
  } else if (VOICE.curSeg) {
    VOICE.userPaused = false
    vResumeCue()
    vRunSeg(VOICE.lastSpokenKey, VOICE.pausedOffset || 0)
  }
  vSetState('speaking')
}
function vReplay() {
  if (VOICE.state === 'speaking') {
    if (VOICE.engine === 'system') {
      ttsStop(true)
      ttsSpeak(sess(S.current), { text: VOICE.paras.slice(VOICE.pi).join('\\n') })
      return
    }
    if (VOICE.segMode === 'el' && VOICE.el && VOICE.elActive) {
      VOICE.userPaused = false
      try { VOICE.el.currentTime = 0; VOICE.el.play() } catch (e) {}
      return
    }
    if (VOICE.curSeg) {
      VOICE.userPaused = false
      vRunSeg(VOICE.lastSpokenKey, 0)
    }
    return
  }
  if (VOICE.state === 'idle' && VOICE.lastSpokenItem && VOICE.lastSpokenKey) {
    const s = sess(S.current)
    if (s) {
      if (VOICE.surface === 'bar') readSpeak(s, VOICE.lastSpokenItem)   // 播完状态：浮条重听
      else voiceSpeak(s, VOICE.lastSpokenItem)
    }
  }
}
/* ---- 三选面板（顶栏胶囊）与模式转场 ---- */
function openModeSheet() {
  const id = S.current
  if (!id) return
  const cur = modeOf(id)
  const body = $('#mode-list')
  if (!body) return
  body.textContent = ''
  for (const key of ['text', 'read', 'voice']) {
    const meta = MODE_META[key]
    const row = el('div', 'ms-row mode-row' + (key === cur ? ' on' : ''))
    row.setAttribute('role', 'button')
    row.tabIndex = 0
    row.setAttribute('aria-pressed', String(key === cur))
    const ic = el('span', 'ms-row-ic')
    ic.appendChild(icon(meta.icon, 17))
    const mid = el('div', 'ms-row-mid')
    mid.appendChild(el('div', 'ms-row-name', meta.name))
    mid.appendChild(el('div', 'ms-row-desc', meta.desc))
    const radio = el('span', 'mode-radio')
    row.append(ic, mid, radio)
    const pick = () => { ovSet('mode-ov', false); applyMode(id, key) }
    row.onclick = pick
    row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } }
    body.appendChild(row)
  }
  body.appendChild(el('div', 'sheet-note', '朗读＝回答念给你听（自动改写口语稿）；语音＝按住说话的对讲模式。原来的「自动朗读」开关已并入这里。'))
  ovSet('mode-ov', true)
}
function applyMode(id, m) {
  const from = modeOf(id)
  if (from === m) return
  modeSet(id, m)
  const s = S.sessions.get(id) || sess(id)
  if (m === 'text') {
    voiceStopAll()   // 双关：停采集也停播报
    toast('文字模式 · 回答不再自动朗读')
  } else if (m === 'read') {
    if (from === 'voice') {
      vStopCapture()   // 收麦；正在播的保留，表面移交浮播报条
      if (VOICE.state === 'speaking') { VOICE.surface = 'bar'; VOICE._barHold = true; barPlayShow() }
      toast('朗读模式 · 麦克风已收起，播报继续')
    } else {
      vArmAudio()   // 借这次点击把手势窗口里的两个引擎都备好（自动播报本身没有手势）
      toast('朗读模式 · 回答将自动朗读')
    }
  } else if (m === 'voice') {
    if (VOICE.state === 'speaking' && VOICE.surface === 'bar') VOICE.surface = 'voice'   // 播报随表面迁移，不打断
    VOICE._barHold = false; VOICE._barPrep = false; VOICE._barDone = false
    barRender(); vSetState(VOICE.state)
    vArmAudio(); vTick()
    toast(micAvailable() ? '语音模式：按住说话，松手发送' : '语音模式（麦克风需 HTTPS 访问）')
  }
  if (s) refreshChatChrome(s)
  vibrate(8); vTick()
}
/* ---- 查看朗读稿（⋯ 菜单）：屏幕原文 vs 实际播报的口语稿 ---- */
function openScriptSheet(s) {
  if (!VOICE.lastScriptItem || !VOICE.lastScript) { toast('还没有播报过：先点一条回答下的 🔊 试试', true); return }
  const body = $('#script-body')
  if (!body) return
  body.textContent = ''
  body.appendChild(el('div', 'sc-h', '■ 屏幕原文（照常渲染）'))
  const orig = el('div', 'sc-orig')
  orig.innerHTML = md(VOICE.lastScriptItem.text)
  body.appendChild(orig)
  body.appendChild(el('div', 'sc-h', '■ 实际播报（LLM 改写的口语稿）'))
  const scr = el('div', 'sc-script')
  String(VOICE.lastScript).split(/\n+/).map((t) => t.trim()).filter(Boolean)
    .forEach((p) => scr.appendChild(el('div', 'sc-line', p)))
  body.appendChild(scr)
  ovSet('script-ov', true)
}
/* ---- 语速（⋯ 菜单）：与浮条/语音甲板同一个全局档位 ---- */
function openRatePanel(s) {
  openSubPanel('rate', '语速', (body) => {
    const rates = [1, 1.25, 1.5, 2]
    const list = el('div', 'sub-list')
    for (const r of rates) {
      const row = btnize(el('div', 'ms-row' + (r === TTS.rate ? ' on' : '')))
      row.onclick = () => {
        vibrate(8)
        setRate(r)
        try { renderSheet(s) } catch (e) {}   // 菜单回显新档位
        closeSubPanel()
      }
      const ic = el('span', 'ms-row-ic')
      ic.appendChild(icon('speaker', 17))
      const mid = el('div', 'ms-row-mid')
      mid.appendChild(el('div', 'ms-row-name', fmtRate(r)))
      const chk = el('span', 'ms-row-val', r === TTS.rate ? '✓' : '')
      row.append(ic, mid, chk)
      list.appendChild(row)
    }
    body.appendChild(list)
    body.appendChild(el('div', 'sheet-note', '语速全局生效：浮播报条和语音模式共用一档，播报中切换从当前段起用新速度。'))
  })
}
/* ---- 绑定（DOM 在 shell 里静态存在） ---- */
function voiceBind() {
  const mb = $('#vm-btn')
  if (mb) mb.onclick = () => { vibrate(8); openModeSheet() }
  const mc = $('#mode-close'); if (mc) mc.onclick = () => ovSet('mode-ov', false)
  const mo = $('#mode-ov'); if (mo) mo.addEventListener('click', (e) => { if (e.target === mo) ovSet('mode-ov', false) })
  const sc2 = $('#script-close'); if (sc2) sc2.onclick = () => ovSet('script-ov', false)
  const so = $('#script-ov'); if (so) so.addEventListener('click', (e) => { if (e.target === so) ovSet('script-ov', false) })
  const zone = $('#v-zone')
  if (!zone) return
  zone.addEventListener('pointerdown', vOnDown)
  zone.addEventListener('pointermove', vOnMove)
  zone.addEventListener('pointerup', vOnUp)
  zone.addEventListener('pointercancel', vOnUp)
  zone.addEventListener('contextmenu', (e) => e.preventDefault())
  const pp = $('#v-pp'); if (pp) pp.onclick = () => { if (VOICE.state === 'speaking') vTogglePause() }
  const rp = $('#v-replay'); if (rp) rp.onclick = () => vReplay()
  const rt = $('#v-rate')
  const rv = $('#v-rate-val'); if (rv) rv.textContent = fmtRate(TTS.rate)   // 语速是全局的：进语音模式先对齐显示
  if (rt) rt.onclick = () => {
    ttsCycleRate()   // setRate 统一处理：落盘、甲板/浮条显示、播报中即时变速
    if (rv) rv.textContent = fmtRate(TTS.rate)
    vUnlockEl()
  }
  setInterval(() => {
    const t = $('#v-rec-time')
    if (t && VOICE.state === 'recording') {
      const sec = Math.max(0, Math.floor((Date.now() - VOICE.holdT0) / 1000))
      const mm = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
      t.textContent = mm + ' / 2:00'   // 上限可见：DeepSeek ASR 单次最长 120 秒
      if (sec >= REC_MAX_S && !VOICE.autoStopping) {   // 到 118 秒自动停并发出去，绝不丢
        VOICE.autoStopping = true
        vFlash('到 2 分钟上限 · 自动发送')
        vSubmitRecording().finally(() => { VOICE.autoStopping = false })
      }
    }
  }, 200)
}

window.addEventListener('hashchange', route)
voiceBind()   // 语音模式（对讲机）手势与甲板控制绑定
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  loadBase()
  // 手机浏览器会挂起后台 tab 的 WS：回前台时按需重连
  Mux.reconnect()
})
route()
loadBase()
Mux.connect()
/* 键盘可达：role=button 的元素统一 Enter/Space 触发 click（自带 onkeydown 的跳过，避免双发） */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return
  const t = e.target
  if (!t || !t.getAttribute || t.getAttribute('role') !== 'button') return
  if (t.tagName === 'BUTTON' || t.onkeydown) return
  e.preventDefault()
  t.click()
})
setInterval(() => { if (S.connState !== 'online') loadBase() }, 15000)
/* Esc 关闭最上层浮层（多个开着时关最后打开的那个） */
const OV_CLOSERS = { 'sheet-overlay': closeSheet, 'think-overlay': closeThink, 'task-ov': closeTaskSheet, 'q-ov': closeQSheet, 'sess-ov': closeSessionMenu, 'card-menu': () => closeCardMenu(true), 'quote-ov': () => ovSet('quote-ov', false), 'ts-ov': () => ovSet('ts-ov', false), 'ws-ov': closeNewWsPicker, 'team-ov': closeTeamSheet, 'kids-ov': closeKidsSheet, 'img-viewer': closeImageGallery, 'mode-ov': () => ovSet('mode-ov', false), 'script-ov': () => ovSet('script-ov', false) }
const ovStack = []
const ovPush = (id) => { const i = ovStack.indexOf(id); if (i >= 0) ovStack.splice(i, 1); ovStack.push(id) }
const ovPop = (id) => { const i = ovStack.indexOf(id); if (i >= 0) ovStack.splice(i, 1) }
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const top = ovStack[ovStack.length - 1]
  if (!top) return
  const fn = OV_CLOSERS[top]
  if (fn) { e.preventDefault(); fn() }
})
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  if (closeNewEditorExpand()) e.preventDefault()
  else if (closeComposerExpand()) e.preventDefault()
})
/* 调试/端到端验证钩子：真实验证需要触达闭包内部（如主动断开 WS 走真实重连路径）。
   页面脚本本就同源同权，不构成新的暴露面。 */
try { window.__dsh = { S, Mux, Diag, sess, renderChat, chatScrollEl, nearBottom, openTeamSheet, openKidsSheet, openChildChat, VOICE, voiceSpeak, readSpeak, modeOf, modeSet, applyMode, voiceSetMode, vTranscribeAndSend, vSubmitRecording, vFetchPara, quotesOf, addQuote, quoteNow, openQuoteSheet, refreshQuoteMarks } } catch (e) {}
})()
