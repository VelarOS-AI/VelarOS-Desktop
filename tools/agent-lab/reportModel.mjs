// agent-lab 报告的**视图模型与判词**:归档进来,结论出去,全程纯函数(不做 IO、不读时钟)。
//
// 为什么与渲染分家:这一层回答的是「这次跑分到底发生了什么」,`report.mjs` 回答的是「怎么画」。
// 两件事的读者不同——加一条判词、改一个口径判定的人不该被 SVG 与转义细节挡住;而渲染层最要紧的
// 单源纪律(所有文本走同一个转义出口)反过来也不该被数据处理稀释。
//
// 三条铁律:
//   · **纯**:归档与评分卡账本由调用方读进来当参数,这一层不碰磁盘、不取当前时间。
//     「同一份磁盘产物 → 同一份结论」这条铁律与 `analyze.mjs` / `detectors.mjs` 同源。
//   · **判词是可枚举的规则表**(`VerdictRules`),不是「AI 写总结」。加判词往表里加一条,
//     不要在渲染层写 if。
//   · **缺数据要说「没有」,不能算成 0**。看不出来的字段一律 null,并在 `facets` 里写清
//     「为什么没有」、在 `DataGapCatalog` 里写清「补它要动哪一处代码」。
//     把「还没问到」算成「问不到」是地基那批栽过的坑。
import { basename } from 'node:path'

import { DefaultLoopThresholds } from './detectors.mjs'
import { runReportView } from './manifest.mjs'

// ─── 数据缺口目录(缺什么 / 为什么缺 / 该在哪一步补) ────────────────────────────

/**
 * 页面上每一块「该 run 没有这项数据」的落款。**不许为了让图好看而估算**:一个缺口条目要同时
 * 回答「缺哪个字段」和「补它要动哪一处代码」,否则它就只是一句抱怨。
 */
export const DataGapCatalog = Object.freeze({
  'wall-clock-anchor': {
    label: '绝对时间锚',
    why: '历史归档(v1/v0 形状)没有 run manifest,拿不到 startedAt',
    fix: '2026-08-01 起的新归档由 manifest.mjs 自动带;老归档不迁移(那是当时的事实),时间轴退化成相对刻度',
  },
  'per-round-timestamp': {
    label: '逐轮绝对时间戳',
    why: '轮记录只有 durationMs,没有 startedAt/finishedAt',
    fix: '各电池 records.push 时补 startedAt(现在就有这个局部变量,只是没落盘);在此之前轮条按 duration 首尾相接推算,轮间空档被吃掉',
  },
  'round-span-breakdown': {
    label: '轮内泳道切分(思考 / 工具调用 / 等待确认)',
    why: '归档只有整轮时长,没有轮内分段',
    fix: 'client.mjs::waitIdle 的轮询里本来就在拉运行态,顺带把 span(kind, from, to) 落进轮记录即可',
  },
  'tool-call-duration': {
    label: '单次工具调用耗时',
    why: 'get_debug 的轮投影只有 tool-call / tool-result,不带时间戳',
    fix: '执行 span 账本里有(main 侧),但 hook 投影没往外带;要么扩投影,要么由 waitIdle 采样期自己记',
  },
  'compaction-tokens': {
    label: '压缩前后 token',
    why: '只有 governance 电池记 epoch 的 before/afterPercent(百分比,不是 token);其余电池只有 compactionGen 计数器',
    fix: 'compact_session 回执补 before/afterTokens,或从 .data/storage/context-migrations/<sid>.jsonl 的 tokensSaved 取',
  },
  'detector-hits': {
    label: '探测器命中',
    why: 'run.mjs 收尾体检的结论只进了评分卡账本与 stdout,没写回 report.json',
    fix: 'run.mjs::inspectAndScore 已改成用 stampRunManifest 写回 manifest.inspection;此前的归档只能按 sessionId 从评分卡账本回捞',
  },
  'tool-name-only-repeat': {
    label: '同参重试判据',
    why: '归档的 firedTools 只有工具名,没有调用参数',
    fix: '同参判据要读 get_debug 的 part.input(watchdog 走的就是那条路);页面上的重复计数按「工具名」算,比 detectors 的同名同参判据宽',
  },
  'per-round-tool-sequence': {
    label: '逐轮工具调用序列',
    why: 'analyze.mjs::latestDebugToolSnapshot 没有按 toolCallId 去重(detectors.mjs::detectKernelProblems 有,注释里还专门写了这个坑),轮投影里同一次调用被重复计入,逐轮 health.firedTools 于是变成「含重复的全会话序列」',
    fix: 'latestDebugToolSnapshot 补一个 seenCalls 去重(与 detectKernelProblems 同款);在此之前泳道不画轮内工具块——画出来每一轮都是同一条彩带,那是伪造的「打转」',
  },
})

// ─── 归档 → 视图模型(纯函数) ─────────────────────────────────────────────────

/** 渲染层也要用它判「有值 vs 缺席」,所以从这一层导出,不许各写一份。 */
export const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

/** 依次取第一个「像样的数」;`0` 是合法值,所以不能用 `||` 串。 */
function firstNumber(...values) {
  for (const value of values) {
    if (isFiniteNumber(value)) return value
  }
  return null
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return null
}

/**
 * 轮次判定。各电池的字段名互不相同(`groundTruth.ok` / `ok` / `pass` / `problems` / `verdict`),
 * 这里归一成三态——**`unknown` 是必须存在的第三态**:`browser-perf` 那批写的是 `verdict:'CHECK'`
 * (人工复核),把它算成 fail 就是凭空造出一次失败。
 */
function roundOutcome(raw) {
  if (typeof raw?.groundTruth?.ok === 'boolean') return raw.groundTruth.ok ? 'pass' : 'fail'
  if (typeof raw?.ok === 'boolean') return raw.ok ? 'pass' : 'fail'
  if (typeof raw?.pass === 'boolean') return raw.pass ? 'pass' : 'fail'
  if (Array.isArray(raw?.problems)) return raw.problems.length > 0 ? 'fail' : 'pass'
  const verdict = typeof raw?.verdict === 'string' ? raw.verdict.toUpperCase() : null
  if (verdict === 'PASS') return 'pass'
  if (verdict === 'FAIL') return 'fail'
  return 'unknown'
}

/** 失败样本归一:三种形状(字符串数组 / {tool,sample} 数组 / 工具名数组)都收成 {tool, sample}。 */
function normalizeFailureSamples(raw) {
  const sources = [raw?.health?.failures, raw?.errors, raw?.health?.errorSamples, raw?.failedTools]
  for (const source of sources) {
    if (!Array.isArray(source) || source.length === 0) continue
    return source.map((entry) => {
      if (typeof entry === 'string') {
        const [head, ...rest] = entry.split(': ')
        return rest.length > 0 ? { tool: head, sample: rest.join(': ') } : { tool: null, sample: entry }
      }
      return { tool: entry?.tool ?? null, sample: String(entry?.sample ?? entry?.message ?? '') }
    })
  }
  return []
}

/** 一条轮记录 → 归一化形状。看不出来的字段一律 null(不是 0)。 */
export function normalizeRound(raw, index) {
  const toolNames = Array.isArray(raw?.health?.firedTools)
    ? raw.health.firedTools
    : Array.isArray(raw?.fired)
      ? raw.fired
      : null
  const failureSamples = normalizeFailureSamples(raw)
  const problems = Array.isArray(raw?.problems) ? raw.problems.map((p) => String(p)) : []
  return {
    index,
    id: firstString(raw?.round, raw?.task, raw?.id, raw?.case, raw?.skill) ?? `#${index + 1}`,
    sessionId: firstString(raw?.sessionId, raw?.sid),
    durationMs: firstNumber(raw?.durationMs),
    timedOut: raw?.timedOut === true,
    outcome: roundOutcome(raw),
    detail:
      firstString(raw?.groundTruth?.detail, raw?.detail) ??
      (problems.length > 0 ? problems.join(' / ') : null),
    problems,
    toolNames,
    toolCalls: firstNumber(raw?.health?.toolCalls, toolNames?.length, raw?.firedCount),
    toolFailures: firstNumber(
      raw?.health?.toolErrors,
      Array.isArray(raw?.errors) ? raw.errors.length : null,
      raw?.failCount,
      Array.isArray(raw?.failedTools) ? raw.failedTools.length : null,
      failureSamples.length > 0 ? failureSamples.length : null
    ),
    failureSamples,
    ctxPercent: firstNumber(raw?.health?.percent, raw?.percent),
    compactionGen: firstNumber(raw?.health?.compactionGen),
    epoch: raw?.epoch ?? null,
    usage: raw?.usage ?? null,
    answerHead: firstString(raw?.answerHead),
  }
}

/** 从「时长首尾相接」推算每轮在时间轴上的位置。没有 durationMs 的轮次不占位,单独列出。 */
function placeRounds(rounds) {
  let cursor = 0
  const placed = []
  const unplaced = []
  for (const round of rounds) {
    if (round.durationMs === null) {
      unplaced.push(round.index)
      continue
    }
    placed.push({ index: round.index, from: cursor, to: cursor + round.durationMs })
    cursor += round.durationMs
  }
  return { placed, unplaced, spanMs: cursor }
}

/** 一份归档里能看到的探测器面(四种来源,每种都标明出处——出处决定这条结论有多硬)。 */
function collectDetectorFace(view, historyRows) {
  const sources = []
  const byDetector = {}
  const bump = (detector, count) => {
    byDetector[detector] = (byDetector[detector] ?? 0) + count
  }

  const inspection = view.manifest?.inspection ?? null
  if (inspection?.problems?.length) {
    sources.push({
      kind: 'manifest-inspection',
      label: '收尾体检(manifest.inspection)',
      entries: inspection.problems.map((p) => ({ detector: p.detector, severity: p.severity, summary: p.summary })),
    })
    for (const p of inspection.problems) bump(p.detector, 1)
  }

  const embedded = view.raw?.inspections ?? null
  for (const [name, value] of Object.entries(embedded ?? {})) {
    if (!Array.isArray(value?.problems) || value.problems.length === 0) continue
    sources.push({
      kind: 'battery-inspection',
      label: `电池内嵌体检(inspections.${name})`,
      entries: value.problems.map((p) => ({ detector: p.detector, severity: p.severity, summary: p.summary })),
    })
    for (const p of value.problems) bump(p.detector, 1)
  }

  const row = view.sessionId ? [...historyRows].reverse().find((r) => r.sessionId === view.sessionId) : null
  const rowDetectors = Object.entries(row?.problemsByDetector ?? {})
  if (rowDetectors.length > 0) {
    sources.push({
      kind: 'scoreboard',
      label: '评分卡账本(按 sessionId 回捞;老 run 唯一的探测器出处)',
      entries: rowDetectors.map(([detector, count]) => ({ detector, severity: null, summary: `命中 ${count} 次` })),
    })
    // 评分卡与 manifest.inspection 是同一次体检的两份投影,只在 manifest 缺席时才计数,避免重复累加。
    if (!inspection) for (const [detector, count] of rowDetectors) bump(detector, count)
  }

  const watchdog = view.manifest?.watchdog ?? null
  const observed = Object.entries(watchdog?.observedProblems ?? {})
  if (observed.length > 0) {
    sources.push({
      kind: 'watchdog',
      label: `运行期看门狗(${watchdog.samples ?? 0} 次采样)`,
      entries: observed.map(([detector, count]) => ({ detector, severity: null, summary: `采样期最高同时 ${count} 项` })),
    })
  }

  return {
    available: sources.length > 0,
    sources,
    byDetector,
    aborts: watchdog?.aborts ?? [],
    watchdogSamples: firstNumber(watchdog?.samples),
    scoreboardRow: row ?? null,
  }
}

/**
 * 逐轮工具计数是「本轮增量」还是「全会话累积」——这一判必须先做,做错了整页数字全错。
 *
 * 实测(2026-08-01 扫本机 52 份归档):**绝大多数归档是累积口径**。根因不是电池写错了字段名,
 * 而是 `analyze.mjs::latestDebugToolSnapshot` 没按 toolCallId 去重(`detectors.mjs` 那支有,
 * 而且注释里专门写了这个坑),`diffDebugToolSnapshots` 的前缀匹配因此对不上、退化成整份返回。
 * 例:journey-project 一次跑分逐轮 [14,26,36,…,205],相加 1106,而体检按 toolCallId 去重只有 69。
 * 所以**这里绝不能相加**——相加出来的是一个 16 倍的假数字。
 */
function analyzeToolSeries(rounds) {
  const values = rounds.map((round) => round.toolCalls).filter(isFiniteNumber)
  const failureValues = rounds.map((round) => round.toolFailures).filter(isFiniteNumber)
  if (values.length < 3) return { shape: values.length > 0 ? 'unknown' : 'absent', values, failureValues }
  // 逐轮各开一个会话的旧探针形态(marathon-friction / skills-battery):轮与轮之间没有共享的
  // 累积快照,计数必然是独立的。这条判据优先于下面的单调性启发——真实数据里 [2,3,3,3,5,6,3,3,3,5]
  // 这种「碰巧八成不降」的独立序列会被单调性误判成累积,把 36 次调用缩成 6 次。
  const perRoundSessions = new Set(rounds.map((round) => round.sessionId).filter(Boolean))
  if (perRoundSessions.size >= 2) return { shape: 'per-round', values, failureValues }
  let nonDecreasing = 0
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] >= values[i - 1]) nonDecreasing += 1
  }
  // 允许一次回落(压缩/重连会让快照缩水),但整体必须是涨的才判累积。
  const monotonic = nonDecreasing / (values.length - 1) >= 0.8 && values.at(-1) > values[0]
  return { shape: monotonic ? 'cumulative' : 'per-round', values, failureValues }
}

/**
 * 工具直方图:调用次数 + 可归因的失败次数。两条口径纪律:
 *   · 累积口径的归档**只取代表轮**(名字最多的那一轮 ≈ 全会话序列),不跨轮相加;
 *   · 归档没有 per-call 时长,所以**不出耗时分布**——编一个出来比不画更坏。
 */
function buildToolHistogram(rounds, series) {
  const counts = new Map()
  const failures = new Map()
  let named = 0
  const pickLongest = (key) =>
    [...rounds].sort((a, b) => (b[key]?.length ?? 0) - (a[key]?.length ?? 0)).slice(0, 1)
  const nameRounds = series.shape === 'cumulative' ? pickLongest('toolNames') : rounds
  const failureRounds = series.shape === 'cumulative' ? pickLongest('failureSamples') : rounds
  for (const round of nameRounds) {
    for (const name of round.toolNames ?? []) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
      named += 1
    }
  }
  for (const round of failureRounds) {
    for (const failure of round.failureSamples) {
      if (!failure.tool) continue
      failures.set(failure.tool, (failures.get(failure.tool) ?? 0) + 1)
    }
  }
  const rows = [...counts]
    .map(([tool, count]) => ({ tool, count, failures: failures.get(tool) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))
  // 只报了失败、没出现在调用序列里的工具(count-only 归档会这样)也要露出来,否则失败会凭空消失。
  for (const [tool, count] of failures) {
    if (!counts.has(tool)) rows.push({ tool, count: 0, failures: count })
  }
  return { rows, namedCalls: named, cumulative: series.shape === 'cumulative' }
}

/**
 * run 级工具总数。取数优先级 = **可信度**排序,并把落选的口径一起带出去(页面要能自证用了哪个):
 *   ① `inspect` 口径(评分卡账本行):按 toolCallId 全局去重,唯一可信的绝对数;
 *   ② 累积口径:取序列最大值——**不相加**(相加会得到 16 倍的假数字,见 analyzeToolSeries);
 *   ③ 逐轮增量口径:相加。
 */
function aggregateToolTotals(series, scoreboardRow) {
  const sum = (values) => (values.length > 0 ? values.reduce((a, b) => a + b, 0) : null)
  const peak = (values) => (values.length > 0 ? Math.max(...values) : null)
  const alternatives = {
    inspectDeduped: firstNumber(scoreboardRow?.toolCalls),
    cumulativePeak: peak(series.values),
    roundSum: sum(series.values),
    inspectDedupedFailures: firstNumber(scoreboardRow?.toolFailures),
    cumulativePeakFailures: peak(series.failureValues),
    roundSumFailures: sum(series.failureValues),
  }
  if (alternatives.inspectDeduped !== null) return {
      calls: alternatives.inspectDeduped,
      failures: alternatives.inspectDedupedFailures ?? alternatives.cumulativePeakFailures,
      source: 'inspect 去重',
      alternatives,
    }
  if (series.shape === 'cumulative') return { calls: alternatives.cumulativePeak, failures: alternatives.cumulativePeakFailures, source: '累积口径峰值', alternatives }
  return { calls: alternatives.roundSum, failures: alternatives.roundSumFailures, source: '逐轮相加', alternatives }
}

/** 轮内同名工具重复的峰值(打转迹象;判据比 detectors 的同名同参宽,见 DataGapCatalog)。 */
function repeatPeaks(rounds) {
  const peaks = []
  for (const round of rounds) {
    if (!round.toolNames?.length) continue
    const counts = new Map()
    for (const name of round.toolNames) counts.set(name, (counts.get(name) ?? 0) + 1)
    const [tool, count] = [...counts].sort((a, b) => b[1] - a[1])[0]
    peaks.push({ index: round.index, tool, count })
  }
  return peaks
}

/**
 * 归档 → 一次 run 的完整视图模型(纯函数:归档与评分卡行都由调用方读进来)。
 * `facets` 是本模型的诚实面:每一块数据「有没有 / 为什么没有」都写在这里,渲染层只照抄。
 */
export function buildRunModel({ dir, report, historyRows = [] }) {
  const view = runReportView(report)
  const rounds = (view.rounds ?? []).map((raw, index) => normalizeRound(raw, index))
  const timeline = placeRounds(rounds)
  const detectors = collectDetectorFace(view, historyRows)
  const toolSeries = analyzeToolSeries(rounds)
  const histogram = buildToolHistogram(rounds, toolSeries)
  const manifest = view.manifest ?? null

  const ctxValues = rounds.map((r) => r.ctxPercent).filter(isFiniteNumber)
  const durations = rounds.map((r) => r.durationMs).filter(isFiniteNumber)
  const tools = aggregateToolTotals(toolSeries, detectors.scoreboardRow)
  const compactionMarks = rounds
    .filter((r, i) => {
      if (r.epoch?.applied === true) return true
      const previous = rounds[i - 1]?.compactionGen
      return isFiniteNumber(r.compactionGen) && isFiniteNumber(previous) && r.compactionGen > previous
    })
    .map((r) => r.index)

  const gaps = []
  if (!manifest) gaps.push('wall-clock-anchor')
  gaps.push('per-round-timestamp', 'round-span-breakdown', 'tool-call-duration')
  if (!rounds.some((r) => r.epoch)) gaps.push('compaction-tokens')
  if (!detectors.available) gaps.push('detector-hits')
  if (histogram.namedCalls > 0) gaps.push('tool-name-only-repeat')
  if (toolSeries.shape === 'cumulative') gaps.push('per-round-tool-sequence')

  const summary = {
    passedRounds: rounds.filter((r) => r.outcome === 'pass').length,
    failedRounds: rounds.filter((r) => r.outcome === 'fail').length,
    unknownRounds: rounds.filter((r) => r.outcome === 'unknown').length,
    totalRounds: rounds.length,
    wallClockMs: durations.length > 0 ? timeline.spanMs : null,
    toolCalls: tools.calls,
    toolFailures: tools.failures,
    toolCountSource: tools.source,
    toolCountAlternatives: tools.alternatives,
    peakCtxPercent: ctxValues.length > 0 ? Math.max(...ctxValues) : null,
    detectorHits: detectors.available ? Object.values(detectors.byDetector).reduce((a, b) => a + b, 0) : null,
    // 「没有掐断记录」与「没有看门狗」是两件事:v1/v0 归档根本没被看门狗盯过,报「未掐断」
    // 等于把**没问过**说成**问过且没有**——那正是这一整批要防的失效形态。
    watchdogObserved: Boolean(manifest?.watchdog),
    abortedBy: detectors.aborts.find((a) => a.enforced)?.detector ?? null,
    timedOutRounds: rounds.filter((r) => r.timedOut).length,
  }

  return {
    dir,
    name: basename(dir),
    shape: view.shape,
    sessionId: view.sessionId,
    manifest,
    rounds,
    timeline,
    detectors,
    histogram,
    toolSeries,
    repeats: toolSeries.shape === 'cumulative' ? [] : repeatPeaks(rounds),
    compactionMarks,
    summary,
    gaps: [...new Set(gaps)],
    facets: {
      identity: {
        available: Boolean(manifest),
        reason: '历史归档(v1/v0 形状)没有 run 身份:两个代码 SHA、引擎与模型、空间、配置快照都无从得知,只能读数字趋势',
      },
      timeline: {
        available: timeline.placed.length > 0,
        reason: '没有任何一轮记了 durationMs(更早的探针形态归档只记通过与否)',
        absolute: Boolean(manifest?.startedAt),
      },
      context: {
        available: ctxValues.length > 0,
        reason: '轮记录里没有 health.percent / percent(只有 journey 系与 governance 电池记它)',
      },
      tools: {
        available: histogram.rows.length > 0,
        reason: '轮记录里没有工具调用序列(firedTools / fired),只有计数或什么都没有',
        cumulative: histogram.cumulative,
      },
      compaction: {
        available: compactionMarks.length > 0,
        reason: '本次运行没有发生压缩,或该电池不记 compactionGen / epoch',
      },
      detectors: {
        available: detectors.available,
        reason: '该 run 的体检结论没有落进归档,评分卡账本里也没有对应 sessionId 的行',
      },
    },
  }
}

// ─── 判词规则(可枚举、可测、纯) ──────────────────────────────────────────────

/** 掐断归因的根因候选:探测器只说「打转了」,这张表把它翻译成「该去看哪」。 */
const AbortRootCauseHints = Object.freeze({
  'toolmap-read-loop':
    '根因候选:该空间的必要工具不在常驻集(模型只能反复翻页找),或产品侧 ToolPageReadLedger 的二读拦截失效',
  'tool-retry-loop': '根因候选:同参重试空转——工具返回没给出可推进的新信息,或低推理档把重复调用当进展',
  'turn-tool-density': '根因候选:单轮调用失控——批量操作没有批处理入口,或计划层没有收敛',
  'stuck-running-tool': '根因候选:工具执行态没有封口(执行三件套的 finally 缺失,或跨进程回执丢失)',
  'stuck-streaming-block': '根因候选:流终止路径没给块封口(中止/崩溃分支漏 finalize)',
  'placeholder-leak': '根因候选:渲染层的连接占位文案被当成模型输出落盘,真答案被吞',
  'context-estimate-sanity': '根因候选:上下文估算器的窗口/占用口径错位,治理水位会跟着算错',
})

/** 百分比文案单源:判词与图表必须写成同一个样子。 */
export const percentText = (value) => `${Math.round(value * 10) / 10}%`

/**
 * 判词表。每条规则 = `{ id, level, evaluate(model) → null | {title, detail, anchors} }`,
 * **纯函数、可枚举**——「同一份磁盘产物 → 同一份结论」这条铁律在这里同样成立。
 * 想加判词就往这张表里加一条,不要在渲染层写 if。
 */
export const VerdictRules = Object.freeze([
  {
    id: 'watchdog-abort',
    level: 'critical',
    evaluate(model) {
      const abort = model.detectors.aborts.find((entry) => entry.enforced)
      if (!abort) return null
      return {
        title: `本轮被 ${abort.detector} 掐断`,
        detail: `${abort.reason}。${AbortRootCauseHints[abort.detector] ?? '根因候选:该探测器目录里没有登记根因提示,补一条'}`,
      }
    },
  },
  {
    id: 'watchdog-hit-observed',
    level: 'warn',
    evaluate(model) {
      const hits = model.detectors.aborts.filter((entry) => !entry.enforced)
      if (hits.length === 0) return null
      return {
        title: `看门狗命中 ${hits.length} 次但未掐断(--no-abort)`,
        detail: hits.map((entry) => `[${entry.detector}] ${entry.reason}`).join(' · '),
      }
    },
  },
  {
    id: 'rounds-failed',
    level: 'critical',
    evaluate(model) {
      const failed = model.rounds.filter((r) => r.outcome === 'fail')
      if (failed.length === 0) return null
      return {
        title: `${failed.length}/${model.summary.totalRounds} 轮地面真值未通过`,
        detail: failed.map((r) => `${r.id}${r.detail ? `(${r.detail})` : ''}`).join(' · '),
        anchors: failed.map((r) => r.index),
      }
    },
  },
  {
    id: 'round-timeout',
    level: 'critical',
    evaluate(model) {
      const timedOut = model.rounds.filter((r) => r.timedOut)
      if (timedOut.length === 0) return null
      return {
        title: `${timedOut.length} 轮等待超时`,
        detail: '超时是「链路层」失败(发不出去/等不到 idle),不是模型能力问题——先查桥与 HMR,再看轮次本身',
        anchors: timedOut.map((r) => r.index),
      }
    },
  },
  {
    id: 'tool-failure',
    level: 'critical',
    evaluate(model) {
      if (!isFiniteNumber(model.summary.toolFailures) || model.summary.toolFailures === 0) return null
      const worst = model.histogram.rows.filter((row) => row.failures > 0).slice(0, 4)
      return {
        title: `工具调用失败 ${model.summary.toolFailures} 次(门基线 = 零失败)`,
        detail:
          worst.length > 0
            ? worst.map((row) => `${row.tool} ×${row.failures}`).join(' · ')
            : '归档只记了失败计数,没记是哪个工具(该电池不写 errors/failures 明细)',
        anchors: model.rounds.filter((r) => (r.toolFailures ?? 0) > 0).map((r) => r.index),
      }
    },
  },
  {
    id: 'detector-fail',
    level: 'critical',
    evaluate(model) {
      const fails = model.detectors.sources
        .flatMap((source) => source.entries)
        .filter((entry) => entry.severity === 'fail')
      if (fails.length === 0) return null
      return {
        title: `体检 fail 级问题 ${fails.length} 项`,
        detail: [...new Set(fails.map((entry) => `[${entry.detector}] ${entry.summary}`))].slice(0, 6).join(' · '),
      }
    },
  },
  {
    id: 'tool-count-inflated',
    level: 'warn',
    evaluate(model) {
      if (model.toolSeries.shape !== 'cumulative') return null
      const alt = model.summary.toolCountAlternatives
      const ratio = alt.inspectDeduped > 0 ? Math.round((alt.roundSum / alt.inspectDeduped) * 10) / 10 : null
      return {
        title: '逐轮工具计数是累积口径,不是本轮增量',
        detail: `序列 [${model.toolSeries.values.join(', ')}] 单调上涨 = 每轮报的都是「到目前为止」。${
          ratio === null
            ? '本页头条数字取序列峰值,不相加'
            : `相加得 ${alt.roundSum},而体检按 toolCallId 去重只有 ${alt.inspectDeduped}(${ratio} 倍虚高);头条数字已改用去重计数`
        }。根因:analyze.mjs::latestDebugToolSnapshot 缺 toolCallId 去重(detectors.mjs::detectKernelProblems 有,注释里专门写过这个坑),diffDebugToolSnapshots 的前缀匹配因此对不上、退化成整份返回`,
      }
    },
  },
  {
    id: 'no-ground-truth',
    level: 'info',
    evaluate(model) {
      if (model.summary.totalRounds === 0 || model.summary.unknownRounds < model.summary.totalRounds) return null
      return {
        title: `${model.summary.totalRounds} 轮全部「待复核」`,
        detail:
          '这份归档的轮记录没有地面真值字段(groundTruth/ok/pass),通过与否无从判断——旧探针形态或只记 verdict:CHECK 的电池会这样。不要把它读成「全过」,也不要读成「全挂」',
      }
    },
  },
  {
    id: 'failures-exceed-calls',
    level: 'info',
    evaluate(model) {
      const { toolCalls, toolFailures } = model.summary
      if (!isFiniteNumber(toolCalls) || !isFiniteNumber(toolFailures) || toolFailures <= toolCalls) return null
      return {
        title: `失败数(${toolFailures})大于调用数(${toolCalls})`,
        detail: '两个数来自不同字段(errors/failures vs fired/toolCalls),其中至少一个含跨轮累积——别把它们当比率读',
      }
    },
  },
  {
    id: 'repeat-tool-in-round',
    level: 'warn',
    evaluate(model) {
      const hot = model.repeats.filter((peak) => peak.count >= DefaultLoopThresholds.retryWarn)
      if (hot.length === 0) return null
      return {
        title: `${hot.length} 轮出现同一工具高频重复(≥${DefaultLoopThresholds.retryWarn} 次)`,
        detail: `${hot
          .map((peak) => `${model.rounds[peak.index].id}: ${peak.tool} ×${peak.count}`)
          .join(' · ')}。注意:归档只有工具名没有参数,这条比 detectors 的同名同参判据宽,是打转「迹象」不是定案`,
        anchors: hot.map((peak) => peak.index),
      }
    },
  },
  {
    id: 'ctx-peak-high',
    level: 'warn',
    evaluate(model) {
      const peak = model.summary.peakCtxPercent
      if (!isFiniteNumber(peak) || peak < 70) return null
      return {
        title: `上下文峰值 ${percentText(peak)}${peak >= 90 ? '(逼近窗口上限)' : '(已过治理水位)'}`,
        detail:
          model.compactionMarks.length > 0
            ? `本次发生 ${model.compactionMarks.length} 次压缩,曲线上是竖线标注`
            : '爬到水位却一次压缩都没发生——要么治理没触发,要么触发了但归档没记(见下方数据缺口)',
      }
    },
  },
  {
    id: 'zero-tool-round',
    level: 'warn',
    evaluate(model) {
      const silent = model.rounds.filter((r) => r.toolCalls === 0 && r.outcome === 'fail')
      if (silent.length === 0) return null
      return {
        title: `${silent.length} 轮零工具作答且未通过`,
        detail: '零调用 + 未通过 = 模型凭上下文硬答。查该空间的常驻工具集是否注入,以及提示词有没有推荐对应工具',
        anchors: silent.map((r) => r.index),
      }
    },
  },
  {
    id: 'slow-round',
    level: 'info',
    evaluate(model) {
      const durations = model.rounds.map((r) => r.durationMs).filter(isFiniteNumber)
      if (durations.length < 4) return null
      const sorted = [...durations].sort((a, b) => a - b)
      const median = sorted[Math.floor(sorted.length / 2)]
      const slow = model.rounds.filter((r) => isFiniteNumber(r.durationMs) && r.durationMs >= median * 3)
      if (slow.length === 0 || median <= 0) return null
      return {
        title: `${slow.length} 轮墙钟是中位数的 3 倍以上(中位 ${Math.round(median / 1000)}s)`,
        detail: slow.map((r) => `${r.id} ${Math.round(r.durationMs / 1000)}s`).join(' · '),
        anchors: slow.map((r) => r.index),
      }
    },
  },
  {
    id: 'dirty-harness',
    level: 'warn',
    evaluate(model) {
      const harness = model.manifest?.harness
      if (!harness) return null
      const dirty = [harness.desktopDirty ? 'Desktop' : null, harness.platformDirty ? 'Platform' : null].filter(Boolean)
      if (dirty.length === 0) return null
      return {
        title: `${dirty.join(' / ')} 工作树是脏的`,
        detail: '同一个 SHA 可以对应任意未提交改动——这次成绩不能当基线,回归对比时要当作「身份不明」处理',
      }
    },
  },
  {
    id: 'exit-not-completed',
    level: 'warn',
    evaluate(model) {
      const reason = model.manifest?.exitReason
      if (!reason || reason === 'completed') return null
      if (reason === 'watchdog-abort') return null
      return { title: `退出原因 = ${reason}`, detail: '非 completed 的 run 的数字只能当参考,别进趋势对比' }
    },
  },
  {
    id: 'legacy-shape',
    level: 'info',
    evaluate(model) {
      if (model.shape === 'v2-manifest') return null
      return {
        title: `历史归档形状(${model.shape}),没有 run 身份`,
        detail:
          '两个代码 SHA / 引擎 / 空间 / 配置快照都不存在,「这次比上次差」分不清是产品退化还是任务变难。历史归档不迁移——那是当时的事实',
      }
    },
  },
  {
    id: 'all-green',
    level: 'ok',
    evaluate(model) {
      // 必须 `passedRounds > 0`:全部轮次判定为「待复核」的旧探针归档,failedRounds 同样是 0,
      // 报成「全绿」就是把「没判据」冒充成「判过了」——那正是这一整批要防的失效形态。
      if (model.summary.passedRounds === 0) return null
      const clean =
        model.summary.failedRounds === 0 &&
        model.summary.timedOutRounds === 0 &&
        (model.summary.toolFailures ?? 0) === 0 &&
        model.summary.abortedBy === null
      if (!clean) return null
      return {
        title: `${model.summary.passedRounds}/${model.summary.totalRounds} 轮通过,零工具失败,未被掐断`,
        detail: model.summary.unknownRounds > 0 ? `另有 ${model.summary.unknownRounds} 轮判定为「待人工复核」` : '达到门基线',
      }
    },
  },
])

/** 跑一遍判词表。顺序 = 表的顺序;等级只用于配色与排序,不改结论。 */
export function judgeRun(model) {
  const verdicts = []
  for (const rule of VerdictRules) {
    const result = rule.evaluate(model)
    if (result) verdicts.push({ id: rule.id, level: rule.level, anchors: [], ...result })
  }
  return verdicts
}
