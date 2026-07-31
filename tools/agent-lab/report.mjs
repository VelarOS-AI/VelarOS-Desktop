#!/usr/bin/env bun
// agent-lab 单页报告渲染器:把一次(或多次)跑分归档渲染成**自包含 HTML**。
//
// 为什么要这层(v2 判决第三条):跑完的结论此前只能靠人读 JSON 或翻 stdout。打转、上下文爬坡、
// 工具失败集中在哪个工具——这些都是**形状**问题,文字流看不出来,图看得出来。
//
// 本文件只管**呈现**(转义 / SVG / HTML / 自包含断言 / CLI);「这次跑分发生了什么」由
// `reportModel.mjs` 的纯函数回答(视图模型 + 判词表 + 数据缺口目录)。
//
// 两条铁律:
//   · **自包含 = 零外部请求**。不许 CDN / 外链字体 / 远程图片 / fetch;样式与数据全内联,
//     图表是本文件手写的 SVG(不引第三方图表库)。这条不是口号,是机械断言:
//     `findExternalResourceViolations()` 扫产物,`selfcheck.mjs` 每次都跑它(还带负向自检)。
//   · **文本只有一个出口**。`htmlText` / `plainText` 是所有可见文本的唯一转义口,URL 的 scheme
//     在这里被断开——正因如此自包含扫描才敢做成零豁免。转义与扫描器**必须同居一份**:
//     拆开了「每段文本都走过转义」就不再是本地可核的事实。
//
// 用法:
//   bun tools/agent-lab/report.mjs                        # 最近一次 run
//   bun tools/agent-lab/report.mjs --latest 5             # 最近 5 次(并排对比集)
//   bun tools/agent-lab/report.mjs <runDir> [<runDir>…]   # 指定 run
//   bun tools/agent-lab/report.mjs --battery journey-project --latest 3
//   附加:-o <out.html> 输出路径 · --json 只出视图模型(判词可机读) · --all 全部归档
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { readRunReport } from './manifest.mjs'
import { buildRunModel, DataGapCatalog, isFiniteNumber, judgeRun, percentText } from './reportModel.mjs'
import { loadHistory } from './scoreboard.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const RunRoots = Object.freeze([join(HERE, 'batteries', 'runs'), join(HERE, 'runs')])

// ─── 文本转义(自包含断言的配套) ──────────────────────────────────────────────

const ZeroWidthBreak = '​'

/**
 * URL 的 scheme 里插一个零宽断点。
 *
 * **为什么要这么做**:页面里的 URL 是**内容**(模型答复里引的链接、错误样本里的地址),不是请求;
 * 但自包含断言刻意做成**零豁免**的机械扫描——一旦为「这条 http 是数据不是链接」开例外口子,
 * 就得判断,判断就会漏。断开 scheme 让扫描保持零豁免,视觉与复制结果都不变。
 */
const breakUrlScheme = (value, marker) => value.replace(/(https?):\/\//gi, `$1:${marker}//`)

const escapeCore = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** HTML 流内容(可以放 `<wbr>`,不进复制结果)。 */
const htmlText = (value) => breakUrlScheme(escapeCore(value), '<wbr>')
/** 属性值与 SVG 文本节点(不能放标签,改用零宽空格)。 */
const plainText = (value) => breakUrlScheme(escapeCore(value), ZeroWidthBreak)

// ─── 格式化 ──────────────────────────────────────────────────────────────────

const Dash = '—'

function formatDuration(ms) {
  if (!isFiniteNumber(ms)) return Dash
  if (ms < 1000) return `${Math.round(ms)}ms`
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes}m${String(total % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`
}

function formatClock(epochMs) {
  if (!isFiniteNumber(epochMs)) return Dash
  const date = new Date(epochMs)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

const formatNumber = (value) => (isFiniteNumber(value) ? String(value) : Dash)
const formatPercent = (value) => (isFiniteNumber(value) ? percentText(value) : Dash)
const shortSha = (sha) => (typeof sha === 'string' ? sha.slice(0, 9) : Dash)

/** 工具名 → 固定色号(FNV-1a,同一个工具在所有图里同色,重复调用因此是一眼可见的同色块)。 */
function toneOf(name) {
  let hash = 2166136261
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 10
}

// ─── SVG 图表(手写,不引任何图表库) ──────────────────────────────────────────

const SvgWidth = 1000

/**
 * 时间轴:逐轮泳道,横轴真实墙钟。轮条内部按**调用顺序**等宽切成工具块并按工具名上色——
 * 打转于是变成一条一眼可见的重复色带,这正是这张图存在的理由。
 *
 * 诚实边界(缺什么写在图注里,不靠估算填):归档没有逐轮绝对时间戳,轮条按 duration 首尾相接推算;
 * 也没有轮内分段,所以泳道里只有「顺序」这一层,块宽**不代表时长**。
 */
function timelineSvg(model, runKey) {
  const { placed, unplaced, spanMs } = model.timeline
  if (placed.length === 0) return null
  const laneHeight = 22
  const laneGap = 8
  const left = 168
  const right = 24
  const top = 34
  const plotWidth = SvgWidth - left - right
  const height = top + placed.length * (laneHeight + laneGap) + 26
  const scale = (ms) => left + (spanMs > 0 ? (ms / spanMs) * plotWidth : 0)
  const startedAt = model.manifest?.startedAt ?? null
  const parts = []

  parts.push(`<line class="lab-axis" x1="${left}" y1="${top - 10}" x2="${left + plotWidth}" y2="${top - 10}" />`)
  const ticks = 6
  for (let i = 0; i <= ticks; i += 1) {
    const ms = (spanMs / ticks) * i
    const x = scale(ms)
    const label = startedAt === null ? `+${formatDuration(ms)}` : formatClock(startedAt + ms)
    parts.push(`<line class="lab-grid" x1="${x.toFixed(1)}" y1="${top - 10}" x2="${x.toFixed(1)}" y2="${height - 26}" />`)
    parts.push(
      `<text class="lab-tick" x="${x.toFixed(1)}" y="${top - 16}" text-anchor="${i === 0 ? 'start' : i === ticks ? 'end' : 'middle'}">${plainText(label)}</text>`
    )
  }

  for (const [row, slot] of placed.entries()) {
    const round = model.rounds[slot.index]
    const y = top + row * (laneHeight + laneGap)
    const x = scale(slot.from)
    const width = Math.max(2, scale(slot.to) - x)
    parts.push(
      `<text class="lab-lane-label" x="${left - 10}" y="${y + laneHeight - 7}" text-anchor="end">${plainText(round.id)}</text>`
    )
    parts.push(
      `<rect class="lab-lane lab-outcome-${round.outcome}" id="${runKey}-${round.index}-lane" x="${x.toFixed(1)}" y="${y}" width="${width.toFixed(1)}" height="${laneHeight}" rx="3" />`
    )
    // 累积口径的归档不画轮内工具块:每一轮都会画出同一条「全会话彩带」,那是伪造出来的打转。
    const tools = model.toolSeries.shape === 'cumulative' ? [] : (round.toolNames ?? [])
    if (tools.length > 0 && width > 6) {
      const slice = width / tools.length
      for (const [i, tool] of tools.entries()) {
        parts.push(
          `<rect class="lab-tool-block lab-tone-${toneOf(tool)}" x="${(x + i * slice).toFixed(2)}" y="${y + 3}" width="${Math.max(0.6, slice - 0.4).toFixed(2)}" height="${laneHeight - 6}"><title>${plainText(`${round.id} · 第 ${i + 1} 次调用 · ${tool}`)}</title></rect>`
        )
      }
    }
    if (round.timedOut) {
      parts.push(`<rect class="lab-lane-timeout" x="${x.toFixed(1)}" y="${y}" width="${width.toFixed(1)}" height="${laneHeight}" rx="3" />`)
    }
    parts.push(
      `<text class="lab-lane-meta" x="${(x + width + 6).toFixed(1)}" y="${y + laneHeight - 7}">${plainText(formatDuration(round.durationMs))}</text>`
    )
  }

  const notes = [
    startedAt === null ? '横轴 = 相对起点(该归档没有 manifest.startedAt)' : '横轴 = 真实墙钟',
    '轮条长度 = 真实 durationMs,按首尾相接推算位置(归档无逐轮绝对时间戳,轮间空档被吃掉)',
    model.toolSeries.shape === 'cumulative'
      ? '轮内工具块已隐去:这份归档的 firedTools 是累积口径,画出来每轮都是同一条彩带(见判词 tool-count-inflated)'
      : '轮内色块 = 工具调用顺序,等宽;块宽不代表时长(归档无 per-call 耗时)',
    unplaced.length > 0 ? `${unplaced.length} 轮无 durationMs,未画在轴上` : null,
  ].filter(Boolean)
  parts.push(`<text class="lab-note" x="${left}" y="${height - 8}">${plainText(notes.join(' · '))}</text>`)
  return svgWrap(parts.join(''), height)
}

/** 上下文曲线:ctxPercent 随轮次变化,压缩事件标成竖线。 */
function contextSvg(model, runKey) {
  const points = model.rounds
    .map((round) => ({ index: round.index, id: round.id, value: round.ctxPercent }))
    .filter((point) => isFiniteNumber(point.value))
  if (points.length === 0) return null
  const left = 54
  const right = 24
  const top = 20
  const height = 260
  const bottom = height - 46
  const plotWidth = SvgWidth - left - right
  const maxValue = Math.max(100, Math.ceil(Math.max(...points.map((p) => p.value)) / 10) * 10)
  const xOf = (i) => left + (points.length === 1 ? plotWidth / 2 : (i / (points.length - 1)) * plotWidth)
  const yOf = (value) => bottom - (value / maxValue) * (bottom - top)
  const parts = []

  for (let step = 0; step <= 5; step += 1) {
    const value = (maxValue / 5) * step
    const y = yOf(value)
    parts.push(`<line class="lab-grid" x1="${left}" y1="${y.toFixed(1)}" x2="${left + plotWidth}" y2="${y.toFixed(1)}" />`)
    parts.push(`<text class="lab-tick" x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${value}%</text>`)
  }
  if (maxValue >= 70) {
    parts.push(`<line class="lab-threshold" x1="${left}" y1="${yOf(70).toFixed(1)}" x2="${left + plotWidth}" y2="${yOf(70).toFixed(1)}" />`)
    parts.push(`<text class="lab-note" x="${left + plotWidth}" y="${(yOf(70) - 6).toFixed(1)}" text-anchor="end">治理水位 70%</text>`)
  }

  for (const mark of model.compactionMarks) {
    const position = points.findIndex((point) => point.index === mark)
    if (position < 0) continue
    const x = xOf(position)
    const round = model.rounds[mark]
    const label = round.epoch
      ? `压缩 ${formatPercent(round.epoch.beforePercent)}→${formatPercent(round.epoch.afterPercent)}`
      : '压缩'
    parts.push(`<line class="lab-compaction" x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" />`)
    parts.push(`<text class="lab-compaction-label" x="${(x + 4).toFixed(1)}" y="${top + 12}">${plainText(label)}</text>`)
  }

  const path = points.map((point, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(point.value).toFixed(1)}`).join(' ')
  parts.push(`<path class="lab-line" d="${path}" />`)
  for (const [i, point] of points.entries()) {
    parts.push(
      `<circle class="lab-dot" id="${runKey}-${point.index}-ctx" cx="${xOf(i).toFixed(1)}" cy="${yOf(point.value).toFixed(1)}" r="3.2"><title>${plainText(`${point.id} · ${percentText(point.value)}`)}</title></circle>`
    )
    if (points.length <= 16 || i % 2 === 0) {
      parts.push(
        `<text class="lab-tick" x="${xOf(i).toFixed(1)}" y="${bottom + 14}" text-anchor="middle">${plainText(point.id.slice(0, 14))}</text>`
      )
    }
  }
  const missingCtx = model.rounds.length - points.length
  parts.push(
    `<text class="lab-note" x="${left}" y="${height - 8}">${plainText(
      `纵轴 = lastContextUsageEstimate.percent · 横轴 = 轮次序号(不是时间)${missingCtx > 0 ? ` · ${missingCtx} 轮无占用读数` : ''} · 压缩前后 token 归档里没有,竖线上只能标百分比`
    )}</text>`
  )
  return svgWrap(parts.join(''), height)
}

/** 工具直方图:调用次数 + 失败次数叠加。**不出耗时分布**——归档没有 per-call 时长。 */
function toolHistogramSvg(model) {
  const rows = model.histogram.rows.slice(0, 24)
  if (rows.length === 0) return null
  const left = 190
  const right = 60
  const top = 12
  const rowHeight = 20
  const height = top + rows.length * rowHeight + 28
  const plotWidth = SvgWidth - left - right
  const maxCount = Math.max(...rows.map((row) => Math.max(row.count, row.failures)), 1)
  const parts = []
  for (const [i, row] of rows.entries()) {
    const y = top + i * rowHeight
    const width = (row.count / maxCount) * plotWidth
    parts.push(`<text class="lab-lane-label" x="${left - 10}" y="${y + 13}" text-anchor="end">${plainText(row.tool)}</text>`)
    parts.push(
      `<rect class="lab-bar lab-tone-${toneOf(row.tool)}" x="${left}" y="${y + 3}" width="${Math.max(1, width).toFixed(1)}" height="${rowHeight - 8}" rx="2" />`
    )
    if (row.failures > 0) {
      const failWidth = (row.failures / maxCount) * plotWidth
      parts.push(
        `<rect class="lab-bar-fail" x="${left}" y="${y + 3}" width="${Math.max(1, failWidth).toFixed(1)}" height="${rowHeight - 8}" rx="2" />`
      )
    }
    parts.push(
      `<text class="lab-lane-meta" x="${left + Math.max(1, width) + 8}" y="${y + 13}">${plainText(`${row.count}${row.failures > 0 ? ` · 失败 ${row.failures}` : ''}`)}</text>`
    )
  }
  parts.push(
    `<text class="lab-note" x="${left}" y="${height - 8}">${plainText(
      `横轴 = 调用次数,红色叠加 = 可归因的失败次数 · 单次耗时分布缺席:归档没有 per-call 时长${
        model.histogram.cumulative
          ? ' · 口径:取工具名最多的那一轮(累积序列,含重复计数),只可横向比工具之间的相对多少,不可读绝对次数'
          : ''
      }`
    )}</text>`
  )
  return svgWrap(parts.join(''), height)
}

// 刻意不写 `xmlns`:HTML 解析器会把内联 `<svg>` 自动放进 SVG 命名空间,那条 URI 只有独立 .svg
// 与 XHTML 才需要。留着它等于在自包含扫描面上开一个「这条 http 是命名空间不是请求」的例外口子,
// 而例外口子一开就得判断,判断就会漏。
const svgWrap = (body, height) =>
  `<svg class="lab-chart" viewBox="0 0 ${SvgWidth} ${height}" width="100%" role="img">${body}</svg>`

// ─── HTML ────────────────────────────────────────────────────────────────────

const Styles = `
:root{color-scheme:light dark;
--bg:#f6f7f9;--panel:#ffffff;--ink:#1b1f24;--muted:#5b6570;--line:#e2e6ea;--soft:#f0f2f5;
--ok:#0f7b4f;--warn:#a86400;--crit:#b3261e;--info:#3a6ea5;--accent:#2f5fd0;
--tone-0:#2563eb;--tone-1:#059669;--tone-2:#c2740a;--tone-3:#c0392b;--tone-4:#7c3aed;
--tone-5:#0e8ba8;--tone-6:#c02a72;--tone-7:#5c8a12;--tone-8:#d2601a;--tone-9:#4f46e5;}
@media (prefers-color-scheme:dark){:root{
--bg:#14171b;--panel:#1c2027;--ink:#e6eaef;--muted:#9aa5b1;--line:#2c323b;--soft:#232830;
--ok:#4ade80;--warn:#fbbf24;--crit:#f87171;--info:#7dd3fc;--accent:#7aa2f7;
--tone-0:#60a5fa;--tone-1:#34d399;--tone-2:#fbbf24;--tone-3:#f87171;--tone-4:#a78bfa;
--tone-5:#22d3ee;--tone-6:#f472b6;--tone-7:#a3e635;--tone-8:#fb923c;--tone-9:#818cf8;}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Segoe UI,Roboto,sans-serif}
.lab-page{max-width:1180px;margin:0 auto;padding:24px 20px 64px}
h1{font-size:20px;margin:0 0 4px}
h2{font-size:15px;margin:0 0 12px;letter-spacing:.02em}
h3{font-size:13px;margin:18px 0 8px;color:var(--muted);font-weight:600}
.lab-sub{color:var(--muted);font-size:12px;margin:0 0 20px}
.lab-card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:0 0 16px}
.lab-strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:10px}
.lab-metric{background:var(--soft);border-radius:8px;padding:10px 12px}
.lab-metric b{display:block;font-size:19px;font-weight:650;line-height:1.3;font-variant-numeric:tabular-nums}
.lab-metric span{display:block;color:var(--muted);font-size:11px}
.lab-metric.is-crit b{color:var(--crit)} .lab-metric.is-warn b{color:var(--warn)} .lab-metric.is-ok b{color:var(--ok)}
.lab-verdict{border-left:3px solid var(--line);padding:8px 0 8px 12px;margin:0 0 10px}
.lab-verdict b{display:block;font-weight:600}
.lab-verdict p{margin:2px 0 0;color:var(--muted);font-size:12.5px}
.lab-verdict.is-critical{border-color:var(--crit)} .lab-verdict.is-critical b{color:var(--crit)}
.lab-verdict.is-warn{border-color:var(--warn)} .lab-verdict.is-warn b{color:var(--warn)}
.lab-verdict.is-info{border-color:var(--info)} .lab-verdict.is-ok{border-color:var(--ok)}
.lab-verdict.is-ok b{color:var(--ok)}
.lab-rule{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10.5px;color:var(--muted);background:var(--soft);border-radius:4px;padding:1px 5px;margin-left:6px}
.lab-missing{background:var(--soft);border:1px dashed var(--line);border-radius:8px;padding:12px 14px;color:var(--muted);font-size:12.5px}
.lab-missing b{color:var(--ink);display:block;margin-bottom:2px}
.lab-scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:12.5px}
th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
th{color:var(--muted);font-weight:600;white-space:nowrap}
td.lab-num{font-variant-numeric:tabular-nums;white-space:nowrap}
tr.is-fail td{background:color-mix(in srgb,var(--crit) 8%,transparent)}
tr.is-unknown td{background:color-mix(in srgb,var(--info) 8%,transparent)}
tr.is-target td{outline:2px solid var(--accent);outline-offset:-2px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;background:var(--soft);border-radius:4px;padding:1px 4px}
details{margin-top:6px} summary{cursor:pointer;color:var(--muted);font-size:12px}
.lab-chart{display:block;min-width:720px}
.lab-axis{stroke:var(--line);stroke-width:1}
.lab-grid{stroke:var(--line);stroke-width:1;opacity:.55}
.lab-tick{fill:var(--muted);font-size:10px}
.lab-note{fill:var(--muted);font-size:10px}
.lab-lane-label{fill:var(--ink);font-size:11px}
.lab-lane-meta{fill:var(--muted);font-size:10px}
.lab-lane{fill:var(--soft);stroke:var(--line)}
.lab-lane.lab-outcome-fail{stroke:var(--crit);stroke-width:1.6}
.lab-lane.lab-outcome-unknown{stroke:var(--info);stroke-width:1.4}
.lab-lane.is-target{stroke:var(--accent);stroke-width:2.4}
.lab-lane-timeout{fill:none;stroke:var(--crit);stroke-width:1.6;stroke-dasharray:4 3}
.lab-tool-block{opacity:.92}
.lab-bar-fail{fill:var(--crit);opacity:.85}
.lab-line{fill:none;stroke:var(--accent);stroke-width:2}
.lab-dot{fill:var(--accent)}
.lab-dot.is-target{stroke:var(--ink);stroke-width:2}
.lab-threshold{stroke:var(--warn);stroke-width:1;stroke-dasharray:5 4}
.lab-compaction{stroke:var(--warn);stroke-width:1.4;stroke-dasharray:3 3}
.lab-compaction-label{fill:var(--warn);font-size:10px}
.lab-tone-0{fill:var(--tone-0)}.lab-tone-1{fill:var(--tone-1)}.lab-tone-2{fill:var(--tone-2)}
.lab-tone-3{fill:var(--tone-3)}.lab-tone-4{fill:var(--tone-4)}.lab-tone-5{fill:var(--tone-5)}
.lab-tone-6{fill:var(--tone-6)}.lab-tone-7{fill:var(--tone-7)}.lab-tone-8{fill:var(--tone-8)}
.lab-tone-9{fill:var(--tone-9)}
.lab-jump{color:var(--accent);text-decoration:none;border-bottom:1px dotted var(--accent);font-size:11.5px;margin:0 8px}
.lab-nav{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}
.lab-nav a{font-size:12px;color:var(--accent);text-decoration:none;background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:3px 11px}
.lab-pill{display:inline-block;font-size:11px;border-radius:999px;padding:1px 8px;background:var(--soft);color:var(--muted);margin-right:6px}
.lab-pill.is-crit{background:color-mix(in srgb,var(--crit) 18%,transparent);color:var(--crit)}
.lab-pill.is-ok{background:color-mix(in srgb,var(--ok) 18%,transparent);color:var(--ok)}
`

/**
 * 页面里唯一的脚本:跨块跳转高亮(判词/探测器条目 → 时间轴泳道 + 轮次表格行)。
 * 刻意只有这一件事——图表全部是服务端预渲染的 SVG,关掉脚本页面照样完整可读。
 */
const InlineScript = `
document.addEventListener('click', function (event) {
  var link = event.target.closest('[data-jump]');
  if (!link) return;
  var ids = link.getAttribute('data-jump').split(' ');
  var previous = document.querySelectorAll('.is-target');
  for (var i = 0; i < previous.length; i += 1) previous[i].classList.remove('is-target');
  var first = null;
  for (var k = 0; k < ids.length; k += 1) {
    var lane = document.getElementById(ids[k] + '-lane');
    var row = document.getElementById(ids[k] + '-row');
    var dot = document.getElementById(ids[k] + '-ctx');
    if (lane) lane.classList.add('is-target');
    if (row) row.classList.add('is-target');
    if (dot) dot.classList.add('is-target');
    if (!first) first = lane || row;
  }
  if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center' });
});
`

const missingBlock = (title, reason, gapId) => {
  const gap = gapId ? DataGapCatalog[gapId] : null
  return `<div class="lab-missing"><b>该 run 没有这项数据:${htmlText(title)}</b>${htmlText(reason)}${
    gap ? `<br>补它要动的地方:${htmlText(gap.fix)}` : ''
  }</div>`
}

/** 顶部结论条的一格。`data-value="null"` 是**诚实钉子**:缺数据时显示 `—`,不显示 0。 */
function metricCell(id, label, value, { text = null, tone = null } = {}) {
  const display = text ?? (isFiniteNumber(value) ? String(value) : Dash)
  return `<div class="lab-metric${tone ? ` is-${tone}` : ''}"><b data-metric="${id}" data-value="${
    value === null || value === undefined ? 'null' : plainText(value)
  }">${htmlText(display)}</b><span>${htmlText(label)}</span></div>`
}

function renderHeadline(model) {
  const s = model.summary
  const cells = [
    metricCell('rounds', '通过轮次', s.totalRounds > 0 ? s.passedRounds : null, {
      text: s.totalRounds > 0 ? `${s.passedRounds}/${s.totalRounds}` : Dash,
      tone: s.failedRounds > 0 ? 'crit' : 'ok',
    }),
    metricCell('wallClock', '墙钟(逐轮累加)', s.wallClockMs, { text: formatDuration(s.wallClockMs) }),
    metricCell('toolCalls', `工具调用(${s.toolCountSource ?? '无数据'})`, s.toolCalls),
    metricCell('toolFailures', '工具失败', s.toolFailures, {
      tone: isFiniteNumber(s.toolFailures) && s.toolFailures > 0 ? 'crit' : null,
    }),
    metricCell('detectorHits', '探测器命中', s.detectorHits, {
      tone: isFiniteNumber(s.detectorHits) && s.detectorHits > 0 ? 'warn' : null,
    }),
    metricCell('ctxPeak', '峰值上下文占用', s.peakCtxPercent, {
      text: formatPercent(s.peakCtxPercent),
      tone: isFiniteNumber(s.peakCtxPercent) && s.peakCtxPercent >= 70 ? 'warn' : null,
    }),
    metricCell('abortedBy', s.watchdogObserved ? '看门狗掐断' : '看门狗掐断(该 run 没被盯过)', s.abortedBy ?? (s.watchdogObserved ? 'none' : null), {
      text: s.abortedBy ?? (s.watchdogObserved ? '未掐断' : Dash),
      tone: s.abortedBy ? 'crit' : s.watchdogObserved ? 'ok' : null,
    }),
    metricCell('timedOut', '超时轮次', s.timedOutRounds, {
      tone: s.timedOutRounds > 0 ? 'crit' : null,
    }),
  ]
  return `<div class="lab-strip">${cells.join('')}</div>`
}

function renderVerdicts(model, runKey) {
  const verdicts = judgeRun(model)
  if (verdicts.length === 0) return '<div class="lab-missing">判词表没有命中任何一条(通常意味着这份归档太薄,连轮次都没有)。</div>'
  const order = { critical: 0, warn: 1, ok: 2, info: 3 }
  return [...verdicts]
    .sort((a, b) => order[a.level] - order[b.level])
    .map((verdict) => {
      const jump =
        verdict.anchors.length > 0
          ? `<a class="lab-jump" href="#${runKey}-rounds" data-jump="${verdict.anchors.map((i) => `${runKey}-${i}`).join(' ')}">定位到 ${verdict.anchors.length} 轮 →</a>`
          : ''
      return `<div class="lab-verdict is-${verdict.level}"><b>${htmlText(verdict.title)}<span class="lab-rule">${htmlText(verdict.id)}</span></b><p>${htmlText(verdict.detail)}${jump}</p></div>`
    })
    .join('')
}

function renderIdentity(model) {
  if (!model.manifest) return missingBlock('run 身份', model.facets.identity.reason, 'wall-clock-anchor')
  const m = model.manifest
  const rows = [
    ['电池 / 套件', `${m.battery ?? Dash} / ${m.suiteId ?? Dash}`],
    ['会话 id', m.sessionId ?? Dash],
    ['空间', m.space ?? '(未探到:控制面命令走内测门,非官方账号会 FEATURE_GATED 回落 null)'],
    [
      '引擎',
      m.engine
        ? `${m.engine.kind ?? Dash} · ${m.engine.provider ?? Dash} / ${m.engine.model ?? Dash} · 档=${m.engine.reasoningOrThinking ?? Dash} · 窗口=${formatNumber(m.engine.contextWindow)}`
        : '(未探到)',
    ],
    [
      'Desktop SHA',
      `${shortSha(m.harness?.desktopGitSha)}${m.harness?.desktopBranch ? ` @${m.harness.desktopBranch}` : ''}${m.harness?.desktopDirty ? ' · 脏工作树' : ''}`,
    ],
    [
      'Platform SHA',
      `${shortSha(m.harness?.platformGitSha)}${m.harness?.platformBranch ? ` @${m.harness.platformBranch}` : ''}${m.harness?.platformDirty ? ' · 脏工作树' : ''}`,
    ],
    ['被测项目', m.workspace?.rootPath ? `${m.workspace.rootPath} @${shortSha(m.workspace.gitSha)}` : Dash],
    ['起止', `${formatClock(m.startedAt)} → ${formatClock(m.finishedAt)} · 退出=${m.exitReason ?? Dash}`],
    ['配置快照', m.config ? JSON.stringify(m.config) : '(未探到)'],
    [
      '看门狗',
      m.watchdog
        ? `采样 ${m.watchdog.samples ?? 0} 次 · 命中 ${JSON.stringify(m.watchdog.hits ?? {})} · 掐断 ${m.watchdog.aborts?.length ?? 0} 次`
        : '(本次未启用或无采样)',
    ],
  ]
  return `<div class="lab-scroll"><table><tbody>${rows
    .map(([key, value]) => `<tr><th>${htmlText(key)}</th><td>${htmlText(value)}</td></tr>`)
    .join('')}</tbody></table></div>`
}

function renderDetectorPanel(model, runKey) {
  if (!model.detectors.available) return missingBlock('探测器命中', model.facets.detectors.reason, 'detector-hits')
  const blocks = model.detectors.sources.map((source) => {
    const items = source.entries
      .map((entry) => {
        const severity = entry.severity ? `<span class="lab-pill${entry.severity === 'fail' ? ' is-crit' : ''}">${htmlText(entry.severity)}</span>` : ''
        return `<tr><td><code>${htmlText(entry.detector)}</code></td><td>${severity}${htmlText(entry.summary)}</td></tr>`
      })
      .join('')
    return `<h3>${htmlText(source.label)}</h3><div class="lab-scroll"><table><tbody>${items}</tbody></table></div>`
  })
  const abortRows = model.detectors.aborts
    .map(
      (abort) =>
        `<tr><td><code>${htmlText(abort.detector)}</code></td><td>${htmlText(abort.enforced ? '已掐断' : '只记账')}</td><td>${htmlText(abort.reason)}</td><td class="lab-num">${htmlText(formatClock(abort.at))}</td></tr>`
    )
    .join('')
  const aborts = abortRows
    ? `<h3>掐断账本</h3><div class="lab-scroll"><table><thead><tr><th>探测器</th><th>处置</th><th>理由</th><th>时刻</th></tr></thead><tbody>${abortRows}</tbody></table></div>`
    : ''
  const jump =
    model.rounds.some((r) => (r.toolFailures ?? 0) > 0)
      ? `<p><a class="lab-jump" href="#${runKey}-rounds" data-jump="${model.rounds
          .filter((r) => (r.toolFailures ?? 0) > 0)
          .map((r) => `${runKey}-${r.index}`)
          .join(' ')}">定位到出现工具失败的轮次 →</a></p>`
      : ''
  return blocks.join('') + aborts + jump
}

function renderRoundsTable(model, runKey) {
  if (model.rounds.length === 0) return '<div class="lab-missing">这份归档没有轮次记录。</div>'
  const rows = model.rounds
    .map((round) => {
      const cls = round.outcome === 'fail' ? ' class="is-fail"' : round.outcome === 'unknown' ? ' class="is-unknown"' : ''
      const answer = round.answerHead
        ? `<details><summary>答复片段</summary>${htmlText(round.answerHead)}</details>`
        : ''
      const failures = round.failureSamples.length
        ? `<details><summary>失败样本 ${round.failureSamples.length} 条</summary>${round.failureSamples
            .map((f) => `<div><code>${htmlText(f.tool ?? '?')}</code> ${htmlText(f.sample.slice(0, 240))}</div>`)
            .join('')}</details>`
        : ''
      return `<tr id="${runKey}-${round.index}-row"${cls}>
<td><code>${htmlText(round.id)}</code></td>
<td class="lab-num">${htmlText(round.outcome === 'pass' ? '通过' : round.outcome === 'fail' ? '未通过' : '待复核')}${round.timedOut ? ' · 超时' : ''}</td>
<td class="lab-num">${htmlText(formatDuration(round.durationMs))}</td>
<td class="lab-num">${htmlText(formatNumber(round.toolCalls))}${isFiniteNumber(round.toolFailures) && round.toolFailures > 0 ? ` (失败 ${round.toolFailures})` : ''}</td>
<td class="lab-num">${htmlText(formatPercent(round.ctxPercent))}</td>
<td>${htmlText(round.detail ?? '')}${failures}${answer}</td>
</tr>`
    })
    .join('')
  return `<div class="lab-scroll"><table id="${runKey}-rounds"><thead><tr><th>轮次</th><th>判定</th><th>墙钟</th><th>工具</th><th>占用</th><th>细节</th></tr></thead><tbody>${rows}</tbody></table></div>`
}

function renderGaps(model) {
  if (model.gaps.length === 0) return ''
  const items = model.gaps
    .map((id) => {
      const gap = DataGapCatalog[id]
      if (!gap) return ''
      return `<tr><td>${htmlText(gap.label)}</td><td>${htmlText(gap.why)}</td><td>${htmlText(gap.fix)}</td></tr>`
    })
    .join('')
  return `<div class="lab-card"><h2>这份归档撑不起哪几块(缺什么 · 为什么 · 该在哪补)</h2><div class="lab-scroll"><table><thead><tr><th>缺的东西</th><th>为什么缺</th><th>补它要动的地方</th></tr></thead><tbody>${items}</tbody></table></div></div>`
}

function renderRun(model, runIndex) {
  const runKey = `r${runIndex}`
  const timeline = timelineSvg(model, runKey)
  const context = contextSvg(model, runKey)
  const histogram = toolHistogramSvg(model)
  return `<section class="lab-run" id="${runKey}">
<div class="lab-card">
<h1>${htmlText(model.name)}</h1>
<p class="lab-sub">${htmlText(`归档形状 ${model.shape} · 会话 ${model.sessionId ?? '未知'} · ${model.dir}`)}</p>
${renderHeadline(model)}
</div>
<div class="lab-card"><h2>判词(规则化,可复现)</h2>${renderVerdicts(model, runKey)}</div>
<div class="lab-card"><h2>时间轴 · 逐轮泳道</h2>${
    timeline ? `<div class="lab-scroll">${timeline}</div>` : missingBlock('时间轴', model.facets.timeline.reason, 'per-round-timestamp')
  }</div>
<div class="lab-card"><h2>上下文占用曲线</h2>${
    context ? `<div class="lab-scroll">${context}</div>` : missingBlock('上下文占用', model.facets.context.reason, 'compaction-tokens')
  }</div>
<div class="lab-card"><h2>工具直方图</h2>${
    histogram ? `<div class="lab-scroll">${histogram}</div>` : missingBlock('工具调用分布', model.facets.tools.reason, 'tool-call-duration')
  }</div>
<div class="lab-card"><h2>探测器面</h2>${renderDetectorPanel(model, runKey)}</div>
<div class="lab-card"><h2>run 身份(跟谁比)</h2>${renderIdentity(model)}</div>
<div class="lab-card"><h2>逐轮记录</h2>${renderRoundsTable(model, runKey)}</div>
${renderGaps(model)}
</section>`
}

function renderCompareTable(models) {
  const rows = models
    .map((model, index) => {
      const s = model.summary
      const critical = judgeRun(model).filter((v) => v.level === 'critical').length
      return `<tr>
<td><a class="lab-jump" href="#r${index}">${htmlText(model.name)}</a></td>
<td>${htmlText(model.manifest?.battery ?? Dash)}</td>
<td>${htmlText(model.manifest?.space ?? Dash)}</td>
<td>${htmlText(model.manifest?.engine?.model ?? Dash)}</td>
<td class="lab-num">${htmlText(shortSha(model.manifest?.harness?.desktopGitSha))}</td>
<td class="lab-num">${htmlText(s.totalRounds > 0 ? `${s.passedRounds}/${s.totalRounds}` : Dash)}</td>
<td class="lab-num">${htmlText(formatDuration(s.wallClockMs))}</td>
<td class="lab-num">${htmlText(formatNumber(s.toolCalls))} / ${htmlText(formatNumber(s.toolFailures))}</td>
<td class="lab-num">${htmlText(formatPercent(s.peakCtxPercent))}</td>
<td class="lab-num">${htmlText(s.abortedBy ?? Dash)}</td>
<td class="lab-num">${critical}</td>
</tr>`
    })
    .join('')
  return `<div class="lab-card"><h2>对比集(${models.length} 次 run)</h2>
<p class="lab-sub">不同执行体的 token 计费与工具面不同,直接比总量没有意义;这里只并排「硬指标 + 身份」,归一化对比指标属于 --matrix 那步。</p>
<div class="lab-scroll"><table><thead><tr><th>run</th><th>电池</th><th>空间</th><th>模型</th><th>Desktop SHA</th><th>轮次</th><th>墙钟</th><th>工具/失败</th><th>峰值占用</th><th>掐断</th><th>critical 判词</th></tr></thead><tbody>${rows}</tbody></table></div></div>`
}

/** 视图模型集合 → 自包含 HTML(纯函数:时间由调用方注入)。 */
export function renderReportHtml(models, { generatedAt = 0, title = 'agent-lab 跑分报告' } = {}) {
  const nav =
    models.length > 1
      ? `<nav class="lab-nav">${models.map((model, index) => `<a href="#r${index}">${htmlText(model.name)}</a>`).join('')}</nav>`
      : ''
  const compare = models.length > 1 ? renderCompareTable(models) : ''
  const body = models.map((model, index) => renderRun(model, index)).join('')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${htmlText(title)}</title>
<style>${Styles}</style>
</head><body><div class="lab-page">
<h1>${htmlText(title)}</h1>
<p class="lab-sub">${htmlText(
    `生成于 ${generatedAt ? new Date(generatedAt).toLocaleString('zh-CN') : '(未注入时间)'} · 自包含单页,零外部请求 · 判词由 report.mjs 的 VerdictRules 规则表产出`
  )}</p>
${nav}${compare}${body}
</div><script>${InlineScript}</script></body></html>
`
}

// ─── 自包含断言(机械,零豁免) ────────────────────────────────────────────────

/**
 * 扫描分三面,**每一面各自零豁免**——不给「这条 http 是数据不是链接」这种判断留口子:
 *   · 全文:`http(s)://` 一个都不许有(所以文本渲染在 scheme 里插零宽断点,见 breakUrlScheme)。
 *   · 标签面(剥掉文本节点):`src=` / 非锚点 `href` / `<link>` / `<iframe>` 等取外部资源的形态。
 *     文本节点必须剥掉,否则模型答复里一段 HTML 教学代码就会把整份报告判红。
 *   · 脚本与样式面:`@import` / `url(...)` / `fetch(` / `XMLHttpRequest` 等发请求的形态。
 */
const WholeDocumentPatterns = Object.freeze([{ id: 'absolute-url', re: /https?:\/\//gi, hint: '外链 URL' }])

const MarkupPatterns = Object.freeze([
  { id: 'src-attribute', re: /\bsrc\s*=/gi, hint: 'src 属性(会取外部资源)' },
  { id: 'srcset-attribute', re: /\bsrcset\s*=/gi, hint: 'srcset 属性' },
  { id: 'external-href', re: /\bhref\s*=\s*"(?!#)/gi, hint: '非锚点 href' },
  { id: 'link-element', re: /<link\b/gi, hint: '<link>(外链样式/预取)' },
  { id: 'embed-element', re: /<(?:iframe|object|embed|audio|video|track|source|use)\b/gi, hint: '会取外部资源的元素' },
  { id: 'protocol-relative', re: /\b(?:src|href|action|poster|formaction|data)\s*=\s*["']\/\//gi, hint: '协议相对 URL' },
  { id: 'subresource-integrity', re: /\bintegrity\s*=|\bcrossorigin\b/gi, hint: '子资源完整性属性(意味着有外链)' },
])

const ScriptStylePatterns = Object.freeze([
  { id: 'css-import', re: /@import\b/gi, hint: '@import' },
  { id: 'css-url', re: /url\(\s*(?!['"]?#)/gi, hint: 'CSS url()(除 url(#id) 外都可能是外链)' },
  { id: 'runtime-fetch', re: /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon/gi, hint: '运行期发请求' },
  { id: 'dynamic-import', re: /\bimport\s*\(/gi, hint: '动态 import' },
  { id: 'image-loader', re: /new\s+Image\s*\(/gi, hint: 'new Image()' },
  { id: 'font-face', re: /@font-face\b/gi, hint: '@font-face(外链字体)' },
])

function scanPatterns(source, patterns, face, violations) {
  for (const pattern of patterns) {
    const re = new RegExp(pattern.re.source, pattern.re.flags)
    let match = re.exec(source)
    while (match) {
      violations.push({
        face,
        rule: pattern.id,
        hint: pattern.hint,
        sample: source.slice(Math.max(0, match.index - 40), match.index + 60).replace(/\s+/g, ' '),
      })
      match = re.exec(source)
    }
  }
}

/** 扫一份 HTML 的外链形态,返回违规清单(空数组 = 自包含)。 */
export function findExternalResourceViolations(html) {
  const violations = []
  scanPatterns(html, WholeDocumentPatterns, 'document', violations)

  const scriptStyle = []
  const withoutScriptStyle = html.replace(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_all, _tag, body) => {
    scriptStyle.push(body)
    return '<script></script>'
  })
  scanPatterns(scriptStyle.join('\n'), ScriptStylePatterns, 'script-style', violations)

  // 剥文本节点:`>…<` 之间的内容是内容不是标记。属性值里的 `>` 已在转义期被吃掉,所以这步安全。
  const markupOnly = withoutScriptStyle.replace(/>[^<]*/g, '>')
  scanPatterns(markupOnly, MarkupPatterns, 'markup', violations)
  return violations
}

/** 断言版:有违规就抛,附前三条证据。写盘前跑,自检里也跑。 */
export function assertSelfContainedHtml(html) {
  const violations = findExternalResourceViolations(html)
  if (violations.length === 0) return
  const sample = violations.slice(0, 3).map((v) => `[${v.face}/${v.rule}] ${v.hint} — …${v.sample}…`)
  throw new Error(`报告不是自包含的:命中 ${violations.length} 处外链形态\n${sample.join('\n')}`)
}

// ─── run 发现与 CLI(IO 全在这一段) ──────────────────────────────────────────

/**
 * 磁盘上所有带归档的 run 目录 → `{ dirs, skipped }`(dirs 按 mtime 倒序)。
 *
 * **跳过要可见**:`runs/` 下有一半目录是已退役的逐案例探针层留下的(只有 `summary.json` /
 * `result.json` / `report.md` / 逐案例子目录,不是 run 归档)。`readRunReport` 不认它们是对的——
 * 那些形状是每次实验各写各的,给它们造读法等于发明第四种归档格式;但**默默少渲染一半**
 * 又正是这一整批要防的事,所以 CLI 会把跳过数打出来。
 */
export function discoverRunDirs() {
  const found = []
  let skipped = 0
  for (const root of RunRoots) {
    if (!existsSync(root)) continue
    for (const name of readdirSync(root)) {
      const dir = join(root, name)
      let stat
      try {
        stat = statSync(dir)
      } catch {
        continue
      }
      if (!stat.isDirectory()) continue
      if (!existsSync(join(dir, 'report.json')) && !existsSync(join(dir, 'progress.json'))) {
        skipped += 1
        continue
      }
      found.push({ dir, mtime: stat.mtimeMs })
    }
  }
  return { dirs: found.sort((a, b) => b.mtime - a.mtime).map((entry) => entry.dir), skipped }
}

/** 目录列表 → 视图模型列表(读盘在这里发生,建模仍是纯函数)。 */
export function loadRunModels(dirs) {
  const historyRows = loadHistory()
  const models = []
  for (const dir of dirs) {
    const report = readRunReport(dir)
    if (!report) continue
    models.push(buildRunModel({ dir, report, historyRows }))
  }
  return models
}

function parseArgs(argv) {
  const options = { dirs: [], latest: 0, all: false, battery: null, out: null, json: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--latest') {
      options.latest = Number(argv[i + 1] ?? 1) || 1
      i += 1
    } else if (arg === '--battery') {
      options.battery = argv[i + 1] ?? null
      i += 1
    } else if (arg === '-o' || arg === '--out') {
      options.out = argv[i + 1] ?? null
      i += 1
    } else if (arg === '--all') {
      options.all = true
    } else if (arg === '--json') {
      options.json = true
    } else if (!arg.startsWith('--')) {
      options.dirs.push(resolve(arg))
    }
  }
  return options
}

function selectDirs(options) {
  if (options.dirs.length > 0) return { dirs: options.dirs, skipped: 0 }
  const found = discoverRunDirs()
  const dirs = options.battery ? found.dirs.filter((dir) => basename(dir).startsWith(options.battery)) : found.dirs
  if (options.all) return { dirs, skipped: found.skipped }
  return { dirs: dirs.slice(0, Math.max(1, options.latest || 1)), skipped: 0 }
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  const { dirs, skipped } = selectDirs(options)
  if (skipped > 0) {
    console.info(`  (跳过 ${skipped} 个没有 report.json/progress.json 的目录:已退役的逐案例探针层产物,不是 run 归档)`)
  }
  if (dirs.length === 0) {
    console.error('没有找到任何带归档的 run 目录(tools/agent-lab/runs 与 batteries/runs 都是空的?)')
    process.exit(1)
  }
  const models = loadRunModels(dirs)
  if (models.length === 0) {
    console.error(`这些目录里没有可读的 report.json / progress.json:\n${dirs.join('\n')}`)
    process.exit(1)
  }
  if (options.json) {
    console.info(JSON.stringify({ runs: models.map((model) => ({ ...model, verdicts: judgeRun(model) })) }, null, 2))
    return
  }
  const html = renderReportHtml(models, { generatedAt: Date.now() })
  assertSelfContainedHtml(html)
  const out = options.out
    ? resolve(options.out)
    : join(HERE, 'runs', `report-${models.length === 1 ? models[0].name : `compare-${models.length}`}.html`)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, html)
  console.info(`✅ 报告已生成(自包含,零外部请求):${out}`)
  for (const model of models) {
    const critical = judgeRun(model).filter((v) => v.level === 'critical')
    console.info(`  · ${model.name}(${model.shape}) — critical 判词 ${critical.length} 条${critical.length ? `:${critical.map((v) => v.id).join(', ')}` : ''}`)
  }
}

if (import.meta.main) main()
