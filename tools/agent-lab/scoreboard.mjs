#!/usr/bin/env bun
// agent-lab 评分卡:每次电池运行的量化指标落账 + 与上次/基线的回归对比。
//
// benchmark 不只要"过/不过",还要抓**变坏的趋势**:同一电池这次比上次慢了多少、多用了
// 多少工具调用、异常扫描新增了哪些问题类。历史落 scoreboard/history.jsonl(本机账本,
// gitignore);`--snapshot-baseline` 把最近一次各电池成绩定格进 baseline.json(可提交,
// 作为跨改动的对照锚)。
//
// CLI:
//   bun tools/agent-lab/scoreboard.mjs                    # 各电池最近成绩 + 与上次/基线对比
//   bun tools/agent-lab/scoreboard.mjs <battery>          # 单电池历史趋势
//   bun tools/agent-lab/scoreboard.mjs --snapshot-baseline
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const BOARD_DIR = join(HERE, 'scoreboard')
const HISTORY_FILE = join(BOARD_DIR, 'history.jsonl')
const BASELINE_FILE = join(BOARD_DIR, 'baseline.json')

/** 一次电池运行的归一化成绩单(所有生产方都写这个形状)。 */
export function recordRun(entry) {
  mkdirSync(BOARD_DIR, { recursive: true })
  const normalized = {
    ts: Date.now(),
    battery: entry.battery,
    sessionId: entry.sessionId ?? null,
    passedRounds: entry.passedRounds ?? null,
    totalRounds: entry.totalRounds ?? null,
    durationMs: entry.durationMs ?? null,
    toolCalls: entry.toolCalls ?? null,
    toolFailures: entry.toolFailures ?? null,
    problemFails: entry.problemFails ?? 0,
    problemWarns: entry.problemWarns ?? 0,
    problemsByDetector: entry.problemsByDetector ?? {},
    totalTokens: entry.totalTokens ?? null,
    costUsd: entry.costUsd ?? null,
    ctxPercent: entry.ctxPercent ?? null,
    // run manifest 的身份三件套(v2):产品自身的两个 SHA、被测引擎/模型、空间。
    // 落进账本才能回答「这次比上次差,是产品退化还是换了引擎/换了任务」——趋势行只有数字、
    // 没有身份的话,历史越长越不可读。
    harness: entry.harness ?? null,
    engine: entry.engine ?? null,
    space: entry.space ?? null,
    exitReason: entry.exitReason ?? null,
    // 上下文治理指标(v2 · B3):只有治理电池会填,其余电池恒 null,不影响既有行趋势对比。
    // 单独一层而不是摊平进顶层:治理是一整套互相解释的量(省了多少 ↔ 忘了多少 ↔ fault 多少),
    // 拆开落账以后想复原"这次是哪条臂、代价换来了什么"就得跨列拼,而拼错就是错误结论。
    governance: entry.governance ?? null,
  }
  appendFileSync(HISTORY_FILE, `${JSON.stringify(normalized)}\n`)
  return normalized
}

export function loadHistory(battery = null) {
  if (!existsSync(HISTORY_FILE)) return []
  const rows = readFileSync(HISTORY_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(Boolean)
  return battery ? rows.filter((r) => r.battery === battery) : rows
}

export function loadBaseline() {
  return existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) : {}
}

const pct = (current, reference) =>
  reference > 0 ? Math.round(((current - reference) / reference) * 100) : null

/** 与参照(上次或基线)比,产出值得人看的回归增量;阈值内的抖动不报。 */
export function diffRuns(current, reference) {
  if (!current || !reference) return []
  const deltas = []
  const push = (label, text) => deltas.push({ label, text })
  const duration = pct(current.durationMs ?? 0, reference.durationMs ?? 0)
  if (duration !== null && Math.abs(duration) >= 30) push('duration', `耗时 ${duration > 0 ? '↑' : '↓'}${Math.abs(duration)}%`)
  const calls = pct(current.toolCalls ?? 0, reference.toolCalls ?? 0)
  if (calls !== null && Math.abs(calls) >= 40) push('toolCalls', `工具调用 ${calls > 0 ? '↑' : '↓'}${Math.abs(calls)}%`)
  if ((current.toolFailures ?? 0) > (reference.toolFailures ?? 0)) {
    push('toolFailures', `工具失败 ${reference.toolFailures ?? 0}→${current.toolFailures}`)
  }
  if ((current.problemFails ?? 0) > (reference.problemFails ?? 0)) {
    push('problems', `fail 级问题 ${reference.problemFails ?? 0}→${current.problemFails}`)
  }
  if ((current.passedRounds ?? 0) < (reference.passedRounds ?? 0)) {
    push('rounds', `通过轮数 ${reference.passedRounds}→${current.passedRounds}`)
  }
  for (const [detector, count] of Object.entries(current.problemsByDetector ?? {})) {
    const before = reference.problemsByDetector?.[detector] ?? 0
    if (count > before) push('detector', `新增 [${detector}] ×${count - before}`)
  }
  // 治理回归:只在**同一条实验臂**之间比。跨臂的针保持率差异是实验结果不是回归,
  // 拿 A0 的成绩去报 A3 的"退化"会把结论读反。
  const governance = current.governance
  const referenceGovernance = reference.governance
  if (governance && referenceGovernance && governance.arm === referenceGovernance.arm) {
    const retention = pct(governance.needleRetentionPercent ?? 0, referenceGovernance.needleRetentionPercent ?? 0)
    if (retention !== null && retention <= -10)
      push(
        'governance',
        `针保持率 ${referenceGovernance.needleRetentionPercent}%→${governance.needleRetentionPercent}%`
      )
    if ((governance.faults ?? 0) > (referenceGovernance.faults ?? 0) * 1.5)
      push('governance', `fault ${referenceGovernance.faults}→${governance.faults}`)
    if (referenceGovernance.orderPreserved === true && governance.orderPreserved === false)
      push('governance', '顺序保持 通过→失败')
    if (referenceGovernance.fabricated === false && governance.fabricated === true)
      push('governance', '编造探针 未编造→编造')
  }
  return deltas
}

export function snapshotBaseline() {
  const history = loadHistory()
  const latest = {}
  for (const row of history) latest[row.battery] = row
  mkdirSync(BOARD_DIR, { recursive: true })
  writeFileSync(BASELINE_FILE, JSON.stringify(latest, null, 2))
  return latest
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

function fmtRow(row) {
  const rounds = row.totalRounds != null ? `${row.passedRounds}/${row.totalRounds}` : '-'
  const mins = row.durationMs != null ? `${(row.durationMs / 60000).toFixed(1)}m` : '-'
  const problems = `fail=${row.problemFails} warn=${row.problemWarns}`
  const base = `${new Date(row.ts).toISOString().slice(5, 16)}  轮=${rounds}  ${mins}  tools=${row.toolCalls ?? '-'}(err=${row.toolFailures ?? '-'})  ${problems}`
  const g = row.governance
  if (!g) return base
  const cacheText = g.cacheObservable ? `cache=${g.cacheHitPercent ?? '-'}%` : 'cache=不可观测'
  return `${base}\n      ↳ [${g.arm}] epoch=${g.epochCount}(省${g.avgEpochSavingPercent ?? '-'}%) 针=${g.needleRetentionPercent ?? '-'}%(误${g.needleDecoyed ?? '-'}) 序=${g.orderPreserved} 编=${g.fabricated} fault=${g.faults} 蒸馏接受=${g.distillAcceptRate ?? '-'}% ${cacheText}`
}

function cliMain() {
  const args = process.argv.slice(2)
  if (args.includes('--snapshot-baseline')) {
    const latest = snapshotBaseline()
    console.info(`✅ 基线已定格 ${Object.keys(latest).length} 个电池 → ${BASELINE_FILE}`)
    return
  }
  const battery = args.find((a) => !a.startsWith('--'))
  if (battery) {
    const rows = loadHistory(battery)
    if (!rows.length) {
      console.info(`(无 ${battery} 历史)`)
      return
    }
    console.info(`▶ ${battery} 最近 ${Math.min(rows.length, 12)} 次:`)
    for (const row of rows.slice(-12)) console.info(`  ${fmtRow(row)}`)
    return
  }
  const history = loadHistory()
  if (!history.length) {
    console.info('(空账本:跑一次电池后再来)')
    return
  }
  const baseline = loadBaseline()
  const latest = {}
  const previous = {}
  for (const row of history) {
    if (latest[row.battery]) previous[row.battery] = latest[row.battery]
    latest[row.battery] = row
  }
  console.info('▶ 各电池最近成绩:')
  for (const [name, row] of Object.entries(latest)) {
    console.info(`  ${name.padEnd(18)} ${fmtRow(row)}`)
    const vsPrev = diffRuns(row, previous[name])
    const vsBase = diffRuns(row, baseline[name])
    for (const d of vsPrev) console.info(`      ↳ vs 上次: ${d.text}`)
    for (const d of vsBase) console.info(`      ↳ vs 基线: ${d.text}`)
  }
}

if (import.meta.main) cliMain()
