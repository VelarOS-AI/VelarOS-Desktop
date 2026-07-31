// agent-lab 运行期看门狗:把事后探测器变成**运行期熔断**。
//
// 动机(v2 判决第一条):探测能力早就有,掐断权没有。真机 e2e 里模型在 game 空间连搜 8 次
// `tool_map` 绕了 59 秒,没有任何东西掐断它——一次打转同时烧掉墙钟、额度和机器温度三样,
// 而它恰恰是最容易机械识别的失败形态。本模块每 N 秒对运行中的会话喂一次探测器(纯函数在
// `detectors.mjs`),命中掐断阈值就 `abort_session`。
//
// 分工铁律:**判据在探测器(纯),节奏与动作在这里(脏)**。探测器不读时钟、不发请求;
// 「连续命中几次才真掐」「多久采一次」「要不要真掐」全在本模块,这样同一批判据既能离线复算,
// 也能在线掐断,不会出现两套结论。
//
// 接线点是 `client.mjs` 的 `waitIdle`——全部 16 块电池的 24 处等待都走它,一处接线全场生效,
// 电池零改动。诊断打转过程本身时用 `--no-abort`(继续采样记账,不掐断)。
import {
  abortCandidates,
  DefaultLoopThresholds,
  DetectorCatalog,
  inspectLiveObservation,
} from './detectors.mjs'

const DefaultIntervalMs = 30_000
/** 打转类是**累积计数**得出的事实(不会因一次快照抖动而假阳),一次命中即可判;瞬时态类要连续两次。 */
const LoopConfirmSamples = 1
const FailConfirmSamples = 2

function argFlag(argv, name) {
  const withEq = argv.find((arg) => arg.startsWith(`${name}=`))
  if (withEq) return withEq.slice(name.length + 1)
  const index = argv.indexOf(name)
  if (index < 0) return null
  const next = argv[index + 1]
  return next && !next.startsWith('--') ? next : true
}

const truthy = (value) => value !== undefined && value !== null && value !== '' && value !== '0' && value !== 'false' && value !== 'off'

/**
 * 看门狗配置:命令行优先于环境变量。环境变量的存在是为了让 `run.mjs` 把开关透给 spawn 出去的
 * 电池子进程(电池也能直跑,所以两条路都要认)。
 */
export function resolveWatchdogConfig(argv = process.argv.slice(2), env = process.env) {
  const noAbort = argv.includes('--no-abort') || truthy(env.VELAR_LAB_NO_ABORT)
  const disabled = argv.includes('--no-watchdog') || env.VELAR_LAB_WATCHDOG === 'off'
  const intervalRaw = argFlag(argv, '--watchdog-interval-ms') ?? env.VELAR_LAB_WATCHDOG_INTERVAL_MS
  const interval = Number(intervalRaw)
  const abortOnRaw = argFlag(argv, '--abort-on') ?? env.VELAR_LAB_ABORT_ON ?? ''
  return {
    enabled: !disabled,
    abortEnabled: !disabled && !noAbort,
    intervalMs: Number.isFinite(interval) && interval > 0 ? interval : DefaultIntervalMs,
    extraAbortDetectors: String(abortOnRaw === true ? '' : abortOnRaw)
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    thresholds: DefaultLoopThresholds,
  }
}

/** 环境变量形态的配置(run.mjs 传给电池子进程用)。 */
export function watchdogEnvFromArgv(argv = process.argv.slice(2)) {
  const config = resolveWatchdogConfig(argv, {})
  const env = {}
  if (!config.enabled) env.VELAR_LAB_WATCHDOG = 'off'
  if (config.enabled && !config.abortEnabled) env.VELAR_LAB_NO_ABORT = '1'
  if (config.intervalMs !== DefaultIntervalMs) env.VELAR_LAB_WATCHDOG_INTERVAL_MS = String(config.intervalMs)
  if (config.extraAbortDetectors.length) env.VELAR_LAB_ABORT_ON = config.extraAbortDetectors.join(',')
  return env
}

// ─── 进程内账本 ───────────────────────────────────────────────────────────────

/**
 * 一个电池进程 = 一次跑分,账本做成模块级单例:这样 `manifest.mjs` 收尾写报告时能直接取到
 * 掐断记录,不用让 16 块电池各自把账本对象穿到写盘处(那才是真的会漏)。
 */
const ledger = {
  samples: 0,
  aborts: [],
  hits: {},
  observedProblems: {},
  config: null,
}

export function watchdogLedger() {
  if (!ledger.samples && !ledger.aborts.length) return null
  return {
    samples: ledger.samples,
    aborts: ledger.aborts,
    hits: ledger.hits,
    observedProblems: ledger.observedProblems,
    config: ledger.config,
  }
}

/** 测试/自检用:清空进程内账本。 */
export function resetWatchdogLedger() {
  ledger.samples = 0
  ledger.aborts = []
  ledger.hits = {}
  ledger.observedProblems = {}
  ledger.config = null
}

// ─── 采样器 ───────────────────────────────────────────────────────────────────

const confirmSamplesFor = (detector) =>
  DetectorCatalog[detector]?.abortClass === 'loop' ? LoopConfirmSamples : FailConfirmSamples

/**
 * 建一个会话看门狗。`sample()` 做一次「拉运行态快照 → 喂探测器 → 判掐断」;掐断由调用方
 * 按自己的节奏调用(`waitIdle` 在它本来的轮询里顺带调),所以这里不自己起定时器。
 */
export function createSessionWatchdog(sessionId, { config = resolveWatchdogConfig(), command } = {}) {
  ledger.config = {
    intervalMs: config.intervalMs,
    abortEnabled: config.abortEnabled,
    extraAbortDetectors: config.extraAbortDetectors,
    thresholds: config.thresholds,
  }
  const streak = new Map()
  // 采样时钟是**每个会话各一份**:chaos 电池同时盯主会话与后台会话,共用一个时钟会让其中一个
  // 会话的采样把另一个的间隔清零,变成实际只盯了一半。
  let lastSampleAt = null
  let baseline = null
  let resolvedCommand = null

  // 看门狗是旁观者:hook 抖动时跳过这一次采样即可,不该用默认的 12 次 × 2.5s 长重试
  // 把一次采样拖成半分钟(那半分钟本来就是它要省的东西)。注入进来的 command 也一样裹上,
  // 免得「谁传进来的」决定了重试策略。
  const SampleRetry = { retries: 2, backoffMs: 1_000 }
  const ensureCommand = async () => {
    if (!resolvedCommand) {
      const base = command ?? (await import('./client.mjs')).command
      resolvedCommand = (payload) => base(payload, SampleRetry)
    }
    return resolvedCommand
  }

  /**
   * 采一次样。`runningHint` 是调用方刚拉到的 `get_runtime_status.running`——`waitIdle` 本来
   * 每轮都在拉,复用它比自己再发一次请求省一半调用(也省掉两次读之间的状态漂移)。
   */
  async function sample({ runningHint } = {}) {
    if (!config.enabled) return null
    const send = await ensureCommand()
    let running = runningHint
    if (running === undefined) {
      const statusRes = await send({ kind: 'get_runtime_status', sessionId }).catch(() => null)
      running = !!statusRes?.data?.running
    }
    // 只在「在跑」的时候采样:打转烧的就是运行中的墙钟,空闲期的落盘态指纹由收尾体检负责,
    // 那时掐断已经省不下任何东西。
    if (!running) return null

    const [debugRes, transcriptRes] = await Promise.all([
      send({ kind: 'get_debug', sessionId, limit: 200, full: true }).catch(() => null),
      send({ kind: 'get_transcript', sessionId, limit: 6 }).catch(() => null),
    ])
    ledger.samples += 1
    lastSampleAt = Date.now()
    const observation = inspectLiveObservation({
      phase: 'running',
      debug: debugRes?.data ?? null,
      transcript: transcriptRes?.data ?? null,
      thresholds: config.thresholds,
    })
    for (const [detector, count] of Object.entries(observation.summary.byDetector)) {
      ledger.observedProblems[detector] = Math.max(ledger.observedProblems[detector] ?? 0, count)
    }

    // 第一次采样只立**基线**,不判掐断。
    //
    // 这是本模块最容易写错的地方:`get_debug` 的轮投影是**整会话累积**的,而电池是「同一会话
    // 连续 13 轮」的旅程——直接拿累积计数比阈值,一个每轮都合法调一次 `ws_list_files{path:'.'}`
    // 的旅程会在第 6 轮被误判成「同参重复 6 次」而掐断。所以打转一律按**本次等待窗口内的增量**
    // 判(窗口≈一轮:每次 waitIdle 建一个新看门狗)。这也让磁盘上那批「每案一份」的历史归档
    // 统计(见 detectors.mjs 阈值依据)与在线判据处在同一口径上。
    if (!baseline) {
      baseline = {
        repeats: new Map((observation.signals?.repeats ?? []).map((r) => [r.key, r.count])),
        toolmapReads: new Map((observation.signals?.toolmapReads ?? []).map((r) => [r.page, r.count])),
        turnDensity: new Map((observation.signals?.turnDensity ?? []).map((r) => [r.turn, r.count])),
        problemKeys: new Set(observation.problems.map((p) => `${p.detector}|${p.summary}`)),
      }
      return { observation, aborted: false, baseline: true }
    }

    const delta = observation.signals
      ? {
          repeats: observation.signals.repeats.map(({ key, count }) => ({ key, count: count - (baseline.repeats.get(key) ?? 0) })),
          toolmapReads: observation.signals.toolmapReads.map(({ page, count }) => ({ page, count: count - (baseline.toolmapReads.get(page) ?? 0) })),
          turnDensity: observation.signals.turnDensity.map(({ turn, count }) => ({ turn, count: count - (baseline.turnDensity.get(turn) ?? 0) })),
        }
      : null
    const freshProblems = observation.problems.filter((p) => !baseline.problemKeys.has(`${p.detector}|${p.summary}`))
    const candidates = abortCandidates({ problems: freshProblems, signals: delta }, {
      thresholds: config.thresholds,
      extraAbortDetectors: config.extraAbortDetectors,
    })
    const seen = new Set()
    let decided = null
    for (const candidate of candidates) {
      seen.add(candidate.key)
      const hits = (streak.get(candidate.key) ?? 0) + 1
      streak.set(candidate.key, hits)
      ledger.hits[candidate.detector] = (ledger.hits[candidate.detector] ?? 0) + 1
      if (!decided && hits >= confirmSamplesFor(candidate.detector)) decided = { ...candidate, hits }
    }
    // 没再复现的候选清零:瞬时态类要求「连续」命中,不能把跨越几分钟的两次偶发凑成一次掐断。
    for (const key of [...streak.keys()]) if (!seen.has(key)) streak.delete(key)

    if (!decided) return { observation, aborted: false }

    const record = {
      at: Date.now(),
      sessionId,
      detector: decided.detector,
      reason: decided.reason,
      sampleIndex: ledger.samples,
      enforced: config.abortEnabled,
    }
    if (!config.abortEnabled) {
      console.info(`  [watchdog] 命中 ${decided.detector}(--no-abort,只记账):${decided.reason}`)
      ledger.aborts.push(record)
      return { observation, aborted: false, candidate: decided }
    }
    const aborted = await send({
      kind: 'abort_session',
      sessionId,
      reason: `agent-lab watchdog: ${decided.detector} — ${decided.reason}`,
    }).catch(() => null)
    record.abortAccepted = !!aborted?.ok
    ledger.aborts.push(record)
    console.info(`  [watchdog] ⛔ 掐断本轮 — ${decided.detector}:${decided.reason}`)
    return { observation, aborted: true, candidate: decided }
  }

  return {
    config,
    sample,
    /** 距上次采样是否已到间隔(调用方在自己的轮询里判,省一层定时器)。 */
    dueAt: (now = Date.now()) => lastSampleAt === null || now - lastSampleAt >= config.intervalMs,
  }
}
