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
  return `${new Date(row.ts).toISOString().slice(5, 16)}  轮=${rounds}  ${mins}  tools=${row.toolCalls ?? '-'}(err=${row.toolFailures ?? '-'})  ${problems}`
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
