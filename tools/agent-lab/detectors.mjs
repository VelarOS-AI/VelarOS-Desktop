// agent-lab 探测器内核:全部是**纯函数**,同一份输入 → 同一份结论(不做 IO、不读时钟)。
//
// 为什么单独一层:探测器原来只长在 `inspect.mjs` 的「跑完扫归档」路径上,于是能识别打转却
// 没有掐断权——真机 e2e 里模型连搜 8 次 tool_map 绕了 59 秒,没有任何东西掐断它。本层把探测器
// 从「一次性扫归档」抽成**两种喂法共用的同一批纯函数**:
//   ① 归档面(离线):`inspect.mjs` 原样喂完整会话目录/内核轮次——**输出逐字不变**,这是回归底线。
//   ② 增量面(运行期):`watchdog.mjs` 每 N 秒喂「到目前为止的转录 + 运行态快照」,命中即掐断。
//
// 三条铁律:
//   · **纯**:探测器不发请求、不读 Date.now();掐断决策与采样节奏是调用方(watchdog)的事。
//   · **相位门**:不是所有探测器都能增量判定——「块以 isRunning 落盘」在跑的过程里是正常态,
//     只有内核空闲后仍成立才是卡死。每个探测器声明自己在哪些相位有效(见 DetectorCatalog),
//     缺这道门就会把正常运行报成故障、把电池全掐死。
//   · **单一形状**:归档块(`type`/`toolName`/`isRunning`/`result`)与 hook 转录块
//     (`kind:'tool'`/`tool`/`args`/`running`)字段名不同,先归一化成同一形状再喂探测器,
//     否则同一个 bug 类在两条喂法下判据不一致。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// ─── 相位 ────────────────────────────────────────────────────────────────────

/**
 * 观察相位:
 *   archive  完整归档(离线,会话已终结)——全部探测器有效
 *   idle     运行期采样且内核空闲——「已经死了」的指纹可判(卡死块/孤儿工具/空答复)
 *   running  运行期采样且内核在跑——只有「无论何时都不该出现」的指纹可判(占位文案/协议泄漏/估算异常)
 */
export const ObservationPhases = Object.freeze(['archive', 'idle', 'running'])

const AllPhases = Object.freeze(['archive', 'idle', 'running'])
const SettledPhases = Object.freeze(['archive', 'idle'])
const ArchiveOnly = Object.freeze(['archive'])

/**
 * 探测器目录:哪些能增量判定、命中后该不该掐断,这里是单一权威源。
 *
 * `abortClass`:
 *   'fail'  产品缺陷型——出现即无论如何都不会好转,掐断省时间
 *   'loop'  打转型——超**掐断阈值**(高于告警阈值,见 DefaultLoopThresholds)才掐
 *   null    只记账不掐断
 *
 * 为什么 `tool-failure` 是 null(与 v2 设计文档表格的偏离,刻意):韧性电池**故意**造工具失败
 * 与权限拒绝(chaos 的工具中中止、`waitIdle({rejectConfirmations:true})` 的权限门轮),
 * 一见 tool-failure 就掐断等于把这些轮次做成不可跑。工具失败仍是收尾门判据(fail 级),
 * 只是不夺取运行期的掐断权;真要掐用 `--abort-on=tool-failure` 显式开。
 */
export const DetectorCatalog = Object.freeze({
  'stuck-streaming-block': { face: 'transcript', phases: SettledPhases, abortClass: 'fail' },
  'stuck-running-tool': { face: 'transcript', phases: SettledPhases, abortClass: 'fail' },
  'orphan-tool-call': { face: 'transcript', phases: SettledPhases, abortClass: null },
  'placeholder-leak': { face: 'transcript', phases: AllPhases, abortClass: 'fail' },
  'protocol-leak': { face: 'transcript', phases: AllPhases, abortClass: null },
  'empty-final-answer': { face: 'transcript', phases: SettledPhases, abortClass: null },
  // 运行态字段(status/awaiting*ExecutionId)只有落盘会话态里有:get_runtime_status 投影的是
  // running/hasPendingConfirmation/hasPendingInput,没有悬空等待态可判 → 归档面独占。
  'awaiting-dangling': { face: 'runtime', phases: ArchiveOnly, abortClass: null },
  'context-estimate-sanity': { face: 'runtime', phases: AllPhases, abortClass: 'fail' },
  'finish-truncation': { face: 'runtime', phases: AllPhases, abortClass: null },
  'finish-unknown': { face: 'runtime', phases: AllPhases, abortClass: null },
  'tool-failure': { face: 'kernel', phases: AllPhases, abortClass: null },
  'tool-retry-loop': { face: 'kernel', phases: AllPhases, abortClass: 'loop' },
  'toolmap-read-loop': { face: 'kernel', phases: AllPhases, abortClass: 'loop' },
  'turn-tool-density': { face: 'kernel', phases: AllPhases, abortClass: 'loop' },
  // 磁盘/注册表产物,运行期无对应观测面。
  'manifest-unreadable': { face: 'disk', phases: ArchiveOnly, abortClass: null },
  'dangling-registry-member': { face: 'registry', phases: ArchiveOnly, abortClass: null },
  'orphan-session-dir': { face: 'registry', phases: ArchiveOnly, abortClass: null },
  'session-dir-missing': { face: 'disk', phases: ArchiveOnly, abortClass: null },
  'debug-unavailable': { face: 'kernel', phases: ArchiveOnly, abortClass: null },
})

/** 该探测器在该相位是否可判(未登记的探测器默认全相位有效,防新增探测器被静默吞掉)。 */
export function detectorEnabled(detector, phase) {
  const entry = DetectorCatalog[detector]
  if (!entry) return true
  return entry.phases.includes(phase)
}

/**
 * 打转类阈值:**告警**沿用历史值(改动它会让归档结论变化,破坏「同一份产物→同一份结论」),
 * **掐断**另设更高的一档。
 *
 * 依据(2026-08-01 统计本机磁盘上的历史归档,口径见 docs/agent-lab-harness-v2.md §一):
 *   · 40 份含 tool-call 的 debug 归档(`runs/<run>/<case>/debug-full.json` 等),402 次调用 / 109 轮。
 *   · 同工具同参重复:最高 **2 次**(仅 1 例:`ws_list_files{path:'junk',limit:10}`),3 次及以上零例。
 *     → 掐断取 6(观察上限的 3 倍、告警阈值的 1.5 倍):第 6 次同参同工具不可能是进展。
 *   · tool_map 同页深读:该语料 **零例**(归档早于 tool_map 常态化)。产品侧
 *     ToolPageReadLedger 首读放行、二读起就拦,所以真机上出现 ≥4 次意味着产品门也在失效
 *     → 掐断取 4(仍远低于真机 e2e 观测到的 8 次/59 秒那次打转)。
 *   · 单轮新增调用:p50=1 p90=2 p95=3 max=**4**;电池归档里「每轮(用户回合)」增量最高 62
 *     (journey-project J8-goal-mode)。一个用户回合含多个内核轮,所以单轮上限必然低于 62
 *     → 掐断取 80,是现有语料里任何合法爆发的上方;这条依据最弱,故取最保守的一档。
 * 语料偏小(且多为 2026-07 的短任务),所以掐断阈值一律取「观察上限之上再留一档」而不是贴着
 * 分位数切——误掐一次合法长轮的代价比多烧几十秒高。
 */
export const DefaultLoopThresholds = Object.freeze({
  retryWarn: 4,
  retryAbort: 6,
  toolmapReadWarn: 3,
  toolmapReadAbort: 4,
  turnDensityWarn: 40,
  turnDensityAbort: 80,
})

// ─── 基础 ────────────────────────────────────────────────────────────────────

const problem = (detector, severity, summary, evidence = {}) => ({
  detector,
  severity,
  summary,
  evidence,
})

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** 读一个会话目录的全部落盘消息(合并分片,按时间排序,id 去重)。 */
export function readSessionMessages(sessionDir) {
  const messagesRoot = join(sessionDir, 'archive', 'messages')
  if (!existsSync(messagesRoot)) return []
  const seen = new Set()
  const messages = []
  for (const bucket of readdirSync(messagesRoot)) {
    const bucketDir = join(messagesRoot, bucket)
    let files = []
    try {
      files = readdirSync(bucketDir).filter((f) => f.endsWith('.json'))
    } catch {
      continue
    }
    for (const file of files) {
      const shard = readJson(join(bucketDir, file))
      for (const msg of shard?.messages ?? []) {
        if (!msg?.id || seen.has(msg.id)) continue
        seen.add(msg.id)
        messages.push(msg)
      }
    }
  }
  return messages.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))
}

// ─── 形状归一化(两种喂法 → 同一形状) ────────────────────────────────────────

/**
 * 归一化块形状。两个来源字段名不同:
 *   落盘归档   `{type:'tool-call', toolName, args, isRunning, result|serializedResult}`
 *   hook 转录  `{kind:'tool', tool, args, running, result}`(见 hookProjections.compactHookTranscriptBlock)
 * 不归一化就会出现「同一个 bug 在离线扫得到、在运行期扫不到」这种最坏的漏检形态。
 */
function normalizeBlock(block, messageId, role) {
  const rawKind = block?.type ?? block?.kind
  const kind = rawKind === 'tool' ? 'tool-call' : rawKind
  const toolName = block?.toolName ?? block?.tool
  const hasResult = block?.result !== undefined || block?.serializedResult !== undefined
  return {
    kind,
    role,
    messageId,
    text: typeof block?.text === 'string' ? block.text : null,
    toolName,
    // 用真值判定而非 `=== true`:与归一化之前的历史判据逐字等价(那里写的是 `if (block.isRunning)`)。
    isRunning: !!(block?.isRunning ?? block?.running),
    hasResult,
    isStreaming: !!block?.isStreaming,
    artifactId: block?.artifactId,
    raw: block,
  }
}

function normalizeMessages(messages, { blocksOf = (m) => m?.blocks ?? [] } = {}) {
  return (messages ?? []).map((message, index) => ({
    id: message?.id ?? `msg-${index}`,
    role: message?.role,
    timestamp: message?.timestamp ?? null,
    blocks: blocksOf(message).map((block) =>
      normalizeBlock(block, message?.id ?? `msg-${index}`, message?.role)
    ),
  }))
}

/** 归档面:会话目录里的落盘消息 → 归一化消息。 */
export function normalizeArchiveMessages(messages) {
  return normalizeMessages(messages)
}

/** 运行期:hook `get_transcript` 的 data → 归一化消息(块用 kind/tool/running 口径)。 */
export function normalizeTranscriptMessages(transcript) {
  return normalizeMessages(transcript?.messages ?? [])
}

// ─── 转录面探测器 ─────────────────────────────────────────────────────────────

const TerminalFinishReasons = new Set(['stop', 'end_turn', 'end-turn', 'tool_calls', 'tool-calls', 'aborted', 'abort'])
// 交互型工具:等用户应答,被放弃时无结果是合法生命周期(≠孤儿)。
const InteractiveToolNames = new Set(['ask_user'])
// 渲染层连接占位文案落盘=真答案被吞(bug 类:占位文本被误当模型输出);片段须与 i18n 同步。
const PlaceholderLeakPattern = /连接中断。请检查网络|请检查网络或稍后再试/
const AssistantProtocolLeakPattern = /<\/artifact>/

/**
 * 转录面(归一化消息):卡死块 / 孤儿工具 / 占位文案 / 协议泄漏 / 空最终答复。
 *
 * `phase` 决定哪些探测器参与:`running` 相位下「块还在流/工具还在跑」是**正常态**,
 * 只留「无论何时都不该出现」的两条(占位文案、协议泄漏原文)。
 */
export function detectTranscriptProblems(messages, { phase = 'archive' } = {}) {
  const problems = []
  const on = (detector) => detectorEnabled(detector, phase)
  let toolBlocks = 0
  for (const msg of messages) {
    for (const block of msg.blocks) {
      if (block.kind === 'html-artifact' && block.isStreaming && on('stuck-streaming-block')) {
        // bug 类:中止/崩溃不封口 → 块永久卡"生成中"(2026-07-18 修过一轮,防复发)。
        problems.push(problem('stuck-streaming-block', 'fail', 'html-artifact 块以 isStreaming:true 落盘(流终止未封口)', { messageId: msg.id, artifactId: block.artifactId }))
      }
      if (block.kind === 'tool-call') {
        toolBlocks += 1
        if (block.isRunning) {
          if (on('stuck-running-tool')) {
            problems.push(problem('stuck-running-tool', 'fail', `工具块以 isRunning:true 落盘(执行态卡死): ${block.toolName}`, { messageId: msg.id, tool: block.toolName }))
          }
        } else if (!block.hasResult && on('orphan-tool-call')) {
          // bug 类:流中止留孤儿 tool-call → 历史校验拦发送、会话锁死。
          // 交互型工具(提问/确认)被用户放弃时天然无结果,降为观察项。
          const interactive = InteractiveToolNames.has(block.toolName)
          problems.push(
            problem('orphan-tool-call', interactive ? 'info' : 'warn', `工具块无结果落盘(${interactive ? '交互被放弃' : '孤儿'}): ${block.toolName}`, { messageId: msg.id, tool: block.toolName })
          )
        }
      }
      if (msg.role === 'assistant' && block.kind === 'text' && typeof block.text === 'string') {
        if (PlaceholderLeakPattern.test(block.text) && on('placeholder-leak')) {
          problems.push(problem('placeholder-leak', 'fail', '连接占位文案被当作回答落盘', { messageId: msg.id, sample: block.text.slice(0, 80) }))
        }
        // bug 类:promptFeatures 丢失 → artifact 协议原文当纯文本落盘。教学场景会引用标签,
        // 判据收紧为「整段闭合协议且没有伴生 artifact 块」,只报 warn 由人复核。
        if (
          AssistantProtocolLeakPattern.test(block.text) &&
          block.text.length > 800 &&
          !msg.blocks.some((b) => b.kind === 'html-artifact') &&
          on('protocol-leak')
        ) {
          problems.push(problem('protocol-leak', 'warn', 'assistant 文本疑似整段 artifact 协议原文(解析开关未生效?)', { messageId: msg.id, sample: block.text.slice(0, 120) }))
        }
      }
    }
  }
  // 最后一条 assistant 空答(工具没在跑却什么都没说)。
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
  if (lastAssistant && on('empty-final-answer')) {
    const hasSubstance = lastAssistant.blocks.some((b) => {
      if (b.kind === 'text') return typeof b.text === 'string' && b.text.trim().length > 0
      return b.kind === 'html-artifact' || b.kind === 'tool-call'
    })
    if (!hasSubstance) problems.push(problem('empty-final-answer', 'warn', '最后一条 assistant 消息无任何实质内容', { messageId: lastAssistant.id }))
  }
  return { problems, metrics: { toolBlocks } }
}

// ─── 运行态面探测器 ───────────────────────────────────────────────────────────

/**
 * 运行态面:悬空等待态 / 上下文估算体检 / finishReason 直方图。
 *
 * `runtimeLike` 归档面就是 `session.runtime`;运行期用 `get_debug.context` 拼
 * `{lastContextUsageEstimate, usageTelemetry}`(那两项是 hook 投影里的同名字段)。
 */
export function detectRuntimeProblems(runtimeLike, { phase = 'archive' } = {}) {
  const problems = []
  const on = (detector) => detectorEnabled(detector, phase)
  const runtime = runtimeLike ?? {}
  if (
    on('awaiting-dangling') &&
    ((runtime.status === 'awaiting-confirmation' && !runtime.awaitingConfirmationExecutionId) ||
      (runtime.status === 'awaiting-input' && !runtime.awaitingInputExecutionId))
  ) {
    problems.push(problem('awaiting-dangling', 'warn', `runtime.status=${runtime.status} 但等待字段为空(悬空等待态)`, {}))
  }

  const estimate = runtime.lastContextUsageEstimate
  if (estimate && on('context-estimate-sanity')) {
    if (!(estimate.usableContextWindow > 0)) problems.push(problem('context-estimate-sanity', 'fail', 'usableContextWindow<=0', { estimate }))
    if (estimate.percent < 0 || estimate.percent > 150) problems.push(problem('context-estimate-sanity', 'warn', `上下文占用百分比异常: ${estimate.percent}%`, {}))
    const modelWindow = estimate.modelContextWindow ?? estimate.contextWindow
    if (estimate.estimatedTokens > modelWindow * 1.2) {
      problems.push(problem('context-estimate-sanity', 'warn', `估算 tokens(${estimate.estimatedTokens}) 超模型窗口(${modelWindow})`, {}))
    }
  }

  const finishHistogram = {}
  for (const entry of runtime.usageTelemetry ?? []) {
    for (const reason of entry.finishReasons ?? []) {
      finishHistogram[reason] = (finishHistogram[reason] ?? 0) + 1
      if (reason === 'length') {
        // bug 类:length 截断静默放行 → 用户看到"回复没写完就没了"。
        if (on('finish-truncation')) problems.push(problem('finish-truncation', 'fail', 'finishReason=length(输出被截断)', { turn: entry.turn, model: entry.model }))
      } else if (/content.?filter/i.test(reason)) {
        if (on('finish-truncation')) problems.push(problem('finish-truncation', 'warn', `finishReason=${reason}`, { turn: entry.turn }))
      } else if (!TerminalFinishReasons.has(reason)) {
        if (on('finish-unknown')) problems.push(problem('finish-unknown', 'info', `未知 finishReason=${reason}`, { turn: entry.turn }))
      }
    }
  }
  return { problems, metrics: { finishHistogram }, lastError: runtime.lastError ?? null }
}

// ─── 内核面探测器(get_debug full 的 providerTurns) ──────────────────────────

const ToolFailurePattern = /"isError"\s*:\s*true|tool_execution_failed|VALIDATION|schema_validation_failed|PERMISSION_DENIED/

/**
 * 内核面:对 get_debug(full) 的轮次做失败/空转/密度扫描。轮投影是**累积**的,所以同一份
 * 函数既能扫完整归档、也能扫「到目前为止」的快照——增量喂法的主力就是这一支。
 *
 * 真机校准的两个坑(2026-07-19 chaos 首跑抓到):
 * ① 轮投影是累积的(后轮含前轮全部历史)——不按 toolCallId 去重会把同一次失败计三遍;
 *   所有计数一律全局去重,按"首见轮"归属。
 * ② 工具参数字段是 `input`(AI SDK 口径)不是 `args`——读错字段全部坍缩成 '{}',
 *   不同调用被误判成同参重试;参数未知('{}')时不做同参判定。
 *
 * 返回的 `signals` 是掐断决策用的**结构化计数**(不进 problems,以免归档结论字节变化):
 * watchdog 拿 signals 与掐断阈值比,problems 只按告警阈值产出,两者阈值分档见 DefaultLoopThresholds。
 */
export function detectKernelProblems(debugData, { thresholds = DefaultLoopThresholds, phase = 'archive' } = {}) {
  const problems = []
  const on = (detector) => detectorEnabled(detector, phase)
  const turns = debugData?.turns ?? []
  const seenCalls = new Set()
  const seenResults = new Set()
  const callsByKey = new Map()
  const readsByPage = new Map()
  const newCallsPerTurn = new Map()
  const failures = []
  let toolCalls = 0
  let toolFailures = 0
  let anonymousResultCursor = 0

  for (const [turnIndex, turn] of turns.entries()) {
    for (const message of turn.messages ?? []) {
      if (!Array.isArray(message?.content)) continue
      for (const part of message.content) {
        if (part?.type === 'tool-call') {
          const callId = part.toolCallId ?? `anon-call-${turnIndex}-${toolCalls}`
          if (seenCalls.has(callId)) continue
          seenCalls.add(callId)
          toolCalls += 1
          newCallsPerTurn.set(turnIndex, (newCallsPerTurn.get(turnIndex) ?? 0) + 1)
          const argsJson = JSON.stringify(part.input ?? part.args ?? {})
          if (argsJson !== '{}') {
            const key = `${part.toolName}:${argsJson}`
            callsByKey.set(key, (callsByKey.get(key) ?? 0) + 1)
          }
          const input = part.input ?? part.args
          if (part.toolName === 'tool_map' && input?.op === 'read') {
            const pageKey = JSON.stringify(input?.ids ?? input?.id ?? '')
            readsByPage.set(pageKey, (readsByPage.get(pageKey) ?? 0) + 1)
          }
        }
        if (part?.type === 'tool-result') {
          const resultId = part.toolCallId ?? `anon-result-${(anonymousResultCursor += 1)}`
          if (seenResults.has(resultId)) continue
          seenResults.add(resultId)
          const sample = JSON.stringify(part.output ?? '').slice(0, 400)
          if (ToolFailurePattern.test(sample)) {
            toolFailures += 1
            failures.push({ tool: part.toolName, turn: turnIndex, sample: sample.slice(0, 200) })
            if (on('tool-failure')) {
              problems.push(problem('tool-failure', 'fail', `工具调用失败: ${part.toolName}`, { turn: turnIndex, sample: sample.slice(0, 200) }))
            }
          }
        }
      }
    }
  }
  for (const [key, count] of callsByKey) {
    if (count >= thresholds.retryWarn && on('tool-retry-loop')) {
      // bug 类:同参重试空转(低推理档把重复调用当进展)。
      problems.push(problem('tool-retry-loop', 'warn', `同一工具同参数重复 ${count} 次: ${key.slice(0, 90)}`, {}))
    }
  }
  for (const [pageKey, count] of readsByPage) {
    if (count >= thresholds.toolmapReadWarn && on('toolmap-read-loop')) {
      problems.push(problem('toolmap-read-loop', 'warn', `tool_map 同页深读 ${count} 次(读循环空转)`, { page: pageKey.slice(0, 60) }))
    }
  }
  for (const [turnIndex, count] of newCallsPerTurn) {
    if (count > thresholds.turnDensityWarn && on('turn-tool-density')) {
      problems.push(problem('turn-tool-density', 'warn', `单轮新增工具调用 ${count} 次(疑似失控)`, { turn: turnIndex }))
    }
  }
  return {
    problems,
    metrics: { turns: turns.length, toolCalls, toolFailures },
    signals: {
      repeats: [...callsByKey].map(([key, count]) => ({ key, count })),
      toolmapReads: [...readsByPage].map(([page, count]) => ({ page, count })),
      turnDensity: [...newCallsPerTurn].map(([turn, count]) => ({ turn, count })),
      failures,
    },
  }
}

// ─── 汇总与掐断判据(仍是纯函数) ──────────────────────────────────────────────

export function summarizeProblems(problems) {
  const bySeverity = { fail: 0, warn: 0, info: 0 }
  const byDetector = {}
  for (const p of problems) {
    bySeverity[p.severity] = (bySeverity[p.severity] ?? 0) + 1
    byDetector[p.detector] = (byDetector[p.detector] ?? 0) + 1
  }
  return { bySeverity, byDetector }
}

/**
 * 掐断候选:纯判据,不做动作也不计时。调用方(watchdog)负责「连续命中 N 次才真掐」。
 *
 * `extraAbortDetectors` 是显式开关(`--abort-on=tool-failure`)开出来的加码项:
 * 默认目录里 abortClass=null 的探测器不掐断,但用户可以点名把某一类升成掐断触发器。
 */
export function abortCandidates(
  { problems = [], signals = null } = {},
  { thresholds = DefaultLoopThresholds, extraAbortDetectors = [] } = {}
) {
  const extra = new Set(extraAbortDetectors)
  const candidates = []
  for (const p of problems) {
    const entry = DetectorCatalog[p.detector]
    const isFailClass = entry?.abortClass === 'fail' && p.severity === 'fail'
    if (isFailClass || extra.has(p.detector)) {
      candidates.push({ detector: p.detector, key: `${p.detector}|${p.summary}`, reason: p.summary, severity: p.severity })
    }
  }
  if (signals) {
    for (const { key, count } of signals.repeats ?? []) {
      if (count >= thresholds.retryAbort) {
        candidates.push({ detector: 'tool-retry-loop', key: `tool-retry-loop|${key}`, reason: `同一工具同参数重复 ${count} 次(掐断阈值 ${thresholds.retryAbort}): ${key.slice(0, 90)}`, severity: 'fail' })
      }
    }
    for (const { page, count } of signals.toolmapReads ?? []) {
      if (count >= thresholds.toolmapReadAbort) {
        candidates.push({ detector: 'toolmap-read-loop', key: `toolmap-read-loop|${page}`, reason: `tool_map 同页深读 ${count} 次(掐断阈值 ${thresholds.toolmapReadAbort})`, severity: 'fail' })
      }
    }
    for (const { turn, count } of signals.turnDensity ?? []) {
      if (count >= thresholds.turnDensityAbort) {
        candidates.push({ detector: 'turn-tool-density', key: `turn-tool-density|${turn}`, reason: `单轮新增工具调用 ${count} 次(掐断阈值 ${thresholds.turnDensityAbort})`, severity: 'fail' })
      }
    }
  }
  return candidates
}

/**
 * 运行期观察 → 问题清单(增量喂法的唯一入口)。
 *
 * `observation`:
 *   `phase`      'idle' | 'running'(由调用方从 get_runtime_status.running 判定)
 *   `transcript` get_transcript 的 data(可缺)
 *   `debug`      get_debug(full) 的 data(可缺;缺了就没有内核面结论)
 */
export function inspectLiveObservation({ phase = 'running', transcript = null, debug = null, thresholds = DefaultLoopThresholds } = {}) {
  const problems = []
  const metrics = {}
  let signals = null
  if (transcript) {
    const view = detectTranscriptProblems(normalizeTranscriptMessages(transcript), { phase })
    problems.push(...view.problems)
    Object.assign(metrics, view.metrics)
  }
  if (debug) {
    const runtimeLike = {
      lastContextUsageEstimate: debug.context?.lastContextUsageEstimate,
      usageTelemetry: debug.context?.usageTelemetry,
    }
    const runtimeView = detectRuntimeProblems(runtimeLike, { phase })
    problems.push(...runtimeView.problems)
    Object.assign(metrics, runtimeView.metrics)
    const kernel = detectKernelProblems(debug, { thresholds, phase })
    problems.push(...kernel.problems)
    Object.assign(metrics, kernel.metrics)
    signals = kernel.signals
  }
  return { phase, problems, metrics, signals, summary: summarizeProblems(problems) }
}
