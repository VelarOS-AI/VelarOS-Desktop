#!/usr/bin/env bun
// agent-lab 全量异常扫描器(benchmark 的"未知问题"层,单源)。
//
// 电池的地面真值只能断言「我们想到的问题」;历史上真正漏到用户手里的 bug(卡死的流式块、
// 孤儿工具调用、协议泄漏成纯文本、截断静默放行、占位文案落盘、后台会话丢答案)全都不在
// 脚本化断言里。本扫描器把这些 bug 类沉淀为**探测器目录**:对落盘会话态与内核轮次做
// 不变量扫描,让没被预料到的问题也能在我们自己跑分时浮出来,而不是等用户踩到。
//
// 三种输入面(探测器纯函数,同一份产物→同一份结论):
//   磁盘面  inspectSessionDisk(sessionDir)      离线,不需要 app —— manifest + 消息分片
//   内核面  inspectDebugTurns(debugData)        get_debug full 的 providerTurns
//   注册表  inspectStorageRegistry(storageRoot) folders.json ↔ 会话目录一致性
//
// CLI:
//   bun tools/agent-lab/inspect.mjs --session <id>       # 在线(app 跑着):内核+磁盘
//   bun tools/agent-lab/inspect.mjs --all-sessions       # 离线横扫 .data 全部会话(含真实使用过的)
//   bun tools/agent-lab/inspect.mjs --run <runDir>       # 对电池归档补扫(读 report.json 的 sessionId)
//   附加: --json 机器可读 · --gate 有 fail 级问题时退出码 1 · --storage <chat目录>
//
// 严重级:fail=用户可感知的真问题(门判据) · warn=可疑需人看 · info=观察项。
// 新 bug 类修复后,把它的"落盘指纹"加成探测器——这里是 bug 类的免疫记忆。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// ─── 基础 ────────────────────────────────────────────────────────────────────

const REPO_ROOT = resolve(new URL('../..', import.meta.url).pathname)
export const DefaultStorageRoot = join(REPO_ROOT, '.data', 'storage', 'chat')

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

// ─── 磁盘面探测器 ─────────────────────────────────────────────────────────────

const TerminalFinishReasons = new Set(['stop', 'end_turn', 'end-turn', 'tool_calls', 'tool-calls', 'aborted', 'abort'])
// 交互型工具:等用户应答,被放弃时无结果是合法生命周期(≠孤儿)。
const InteractiveToolNames = new Set(['ask_user'])
// 渲染层连接占位文案落盘=真答案被吞(bug 类:占位文本被误当模型输出);片段须与 i18n 同步。
const PlaceholderLeakPattern = /连接中断。请检查网络|请检查网络或稍后再试/
const AssistantProtocolLeakPattern = /<\/artifact>/

function scanMessageBlocks(messages, problems) {
  let toolBlocks = 0
  for (const msg of messages) {
    for (const block of msg.blocks ?? []) {
      const type = block.type ?? block.kind
      if (type === 'html-artifact' && block.isStreaming) {
        // bug 类:中止/崩溃不封口 → 块永久卡"生成中"(2026-07-18 修过一轮,防复发)。
        problems.push(problem('stuck-streaming-block', 'fail', 'html-artifact 块以 isStreaming:true 落盘(流终止未封口)', { messageId: msg.id, artifactId: block.artifactId }))
      }
      if (type === 'tool-call') {
        toolBlocks += 1
        if (block.isRunning) {
          problems.push(problem('stuck-running-tool', 'fail', `工具块以 isRunning:true 落盘(执行态卡死): ${block.toolName}`, { messageId: msg.id, tool: block.toolName }))
        } else if (block.result === undefined && block.serializedResult === undefined) {
          // bug 类:流中止留孤儿 tool-call → 历史校验拦发送、会话锁死。
          // 交互型工具(提问/确认)被用户放弃时天然无结果,降为观察项。
          const interactive = InteractiveToolNames.has(block.toolName)
          problems.push(
            problem('orphan-tool-call', interactive ? 'info' : 'warn', `工具块无结果落盘(${interactive ? '交互被放弃' : '孤儿'}): ${block.toolName}`, { messageId: msg.id, tool: block.toolName })
          )
        }
      }
      if (msg.role === 'assistant' && type === 'text' && typeof block.text === 'string') {
        if (PlaceholderLeakPattern.test(block.text)) {
          problems.push(problem('placeholder-leak', 'fail', '连接占位文案被当作回答落盘', { messageId: msg.id, sample: block.text.slice(0, 80) }))
        }
        // bug 类:promptFeatures 丢失 → artifact 协议原文当纯文本落盘。教学场景会引用标签,
        // 判据收紧为「整段闭合协议且没有伴生 artifact 块」,只报 warn 由人复核。
        if (
          AssistantProtocolLeakPattern.test(block.text) &&
          block.text.length > 800 &&
          !(msg.blocks ?? []).some((b) => (b.type ?? b.kind) === 'html-artifact')
        ) {
          problems.push(problem('protocol-leak', 'warn', 'assistant 文本疑似整段 artifact 协议原文(解析开关未生效?)', { messageId: msg.id, sample: block.text.slice(0, 120) }))
        }
      }
    }
  }
  // 最后一条 assistant 空答(工具没在跑却什么都没说)。
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant')
  if (lastAssistant) {
    const blocks = lastAssistant.blocks ?? []
    const hasSubstance = blocks.some((b) => {
      const type = b.type ?? b.kind
      if (type === 'text') return typeof b.text === 'string' && b.text.trim().length > 0
      return type === 'html-artifact' || type === 'tool-call'
    })
    if (!hasSubstance) problems.push(problem('empty-final-answer', 'warn', '最后一条 assistant 消息无任何实质内容', { messageId: lastAssistant.id }))
  }
  return { toolBlocks }
}

function scanRuntime(session, problems) {
  const runtime = session?.runtime ?? {}
  const compaction = runtime.contextCompaction ?? {}
  if (compaction.status === 'compacting') {
    problems.push(problem('compaction-stuck', 'warn', 'contextCompaction 以 compacting 态落盘(压缩中断?)', { startedAt: compaction.startedAt }))
  }
  if (compaction.status === 'failed' && compaction.error && !/no-reduction|没有可压缩|之前没有可压缩/.test(compaction.error)) {
    problems.push(problem('compaction-failed', 'warn', `上下文压缩失败: ${compaction.error}`, {}))
  }
  if (
    (runtime.status === 'awaiting-confirmation' && !runtime.awaitingConfirmationExecutionId) ||
    (runtime.status === 'awaiting-input' && !runtime.awaitingInputExecutionId)
  ) {
    problems.push(problem('awaiting-dangling', 'warn', `runtime.status=${runtime.status} 但等待字段为空(悬空等待态)`, {}))
  }

  const estimate = runtime.lastContextUsageEstimate
  if (estimate) {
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
        problems.push(problem('finish-truncation', 'fail', 'finishReason=length(输出被截断)', { turn: entry.turn, model: entry.model }))
      } else if (/content.?filter/i.test(reason)) {
        problems.push(problem('finish-truncation', 'warn', `finishReason=${reason}`, { turn: entry.turn }))
      } else if (!TerminalFinishReasons.has(reason)) {
        problems.push(problem('finish-unknown', 'info', `未知 finishReason=${reason}`, { turn: entry.turn }))
      }
    }
  }
  return { finishHistogram, lastError: runtime.lastError ?? null }
}

/** 磁盘面:对单个会话目录做全量不变量扫描(离线,不需要 app)。 */
export function inspectSessionDisk(sessionDir) {
  const problems = []
  // 只有 workspace/browser 分区、从没有聊天存档的成员目录是预期形态,不算问题;
  // archive 里只有 payloads 没有 manifest 的(如桌宠临时会话)同样按无存档处理。
  const manifestPath = join(sessionDir, 'archive', 'manifest.json')
  if (!existsSync(manifestPath)) return { problems, metrics: {}, noArchive: true }

  const manifest = readJson(manifestPath)
  if (!manifest?.session) return { problems: [problem('manifest-unreadable', 'warn', 'manifest.json 存在但不可读或无 session', { sessionDir })], metrics: {} }
  const session = manifest.session
  const messages = readSessionMessages(sessionDir)
  const { toolBlocks } = scanMessageBlocks(messages, problems)
  const { finishHistogram } = scanRuntime(session, problems)

  const telemetry = session.runtime?.usageTelemetry ?? []
  const metrics = {
    messages: messages.length,
    toolBlocks,
    ctxPercent: session.runtime?.lastContextUsageEstimate?.percent ?? null,
    totalTokens: telemetry.reduce((sum, t) => sum + (t.totalTokens ?? 0), 0),
    costUsd: Number(telemetry.reduce((sum, t) => sum + (t.costUsd ?? 0), 0).toFixed(4)),
    finishHistogram,
  }
  return { problems, metrics, sessionId: manifest.sessionId ?? session.id }
}

/** 注册表面:folders.json ↔ 会话目录一致性(孤儿目录/悬空注册项)。 */
export function inspectStorageRegistry(storageRoot = DefaultStorageRoot) {
  const problems = []
  const registry = readJson(join(storageRoot, 'folders.json'))
  const sessionsDir = join(storageRoot, 'sessions')
  const dirs = existsSync(sessionsDir) ? readdirSync(sessionsDir).filter((d) => !d.startsWith('.')) : []
  const dirSet = new Set(dirs)
  const registered = new Set()
  for (const folder of registry?.folders ?? []) {
    if (folder?.id) registered.add(folder.id)
    for (const sid of folder?.memberSessionIds ?? []) {
      registered.add(sid)
      if (!dirSet.has(sid)) {
        problems.push(problem('dangling-registry-member', 'warn', `注册成员无会话目录: ${sid}`, { folderId: folder.id }))
      }
    }
  }
  // 孤儿目录只对"像会话 id"的目录报(placeholder/探针单例是预期形态)。
  for (const dir of dirs) {
    if (dir.startsWith('placeholder-session-') || dir === 'bridge-probe') continue
    if (!registered.has(dir)) problems.push(problem('orphan-session-dir', 'info', `会话目录不在注册表: ${dir}`, {}))
  }
  return { problems, metrics: { folders: registry?.folders?.length ?? 0, sessionDirs: dirs.length } }
}

// ─── 内核面探测器(get_debug full 的 providerTurns) ──────────────────────────

const ToolFailurePattern = /"isError"\s*:\s*true|tool_execution_failed|VALIDATION|schema_validation_failed|PERMISSION_DENIED/

/**
 * 内核面:对 get_debug(full) 的轮次做失败/空转/密度扫描。
 *
 * 真机校准的两个坑(2026-07-19 chaos 首跑抓到):
 * ① 轮投影是**累积**的(后轮含前轮全部历史)——不按 toolCallId 去重会把同一次失败
 *   计三遍;所有计数一律全局去重,按"首见轮"归属。
 * ② 工具参数字段是 `input`(AI SDK 口径)不是 `args`——读错字段全部坍缩成 '{}',
 *   不同调用被误判成同参重试;参数未知('{}')时不做同参判定。
 */
export function inspectDebugTurns(debugData) {
  const problems = []
  const turns = debugData?.turns ?? []
  const seenCalls = new Set()
  const seenResults = new Set()
  const callsByKey = new Map()
  const readsByPage = new Map()
  const newCallsPerTurn = new Map()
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
            problems.push(problem('tool-failure', 'fail', `工具调用失败: ${part.toolName}`, { turn: turnIndex, sample: sample.slice(0, 200) }))
          }
        }
      }
    }
  }
  for (const [key, count] of callsByKey) {
    if (count >= 4) {
      // bug 类:同参重试空转(低推理档把重复调用当进展)。
      problems.push(problem('tool-retry-loop', 'warn', `同一工具同参数重复 ${count} 次: ${key.slice(0, 90)}`, {}))
    }
  }
  for (const [pageKey, count] of readsByPage) {
    if (count >= 3) {
      problems.push(problem('toolmap-read-loop', 'warn', `tool_map 同页深读 ${count} 次(读循环空转)`, { page: pageKey.slice(0, 60) }))
    }
  }
  for (const [turnIndex, count] of newCallsPerTurn) {
    if (count > 40) problems.push(problem('turn-tool-density', 'warn', `单轮新增工具调用 ${count} 次(疑似失控)`, { turn: turnIndex }))
  }
  return { problems, metrics: { turns: turns.length, toolCalls, toolFailures } }
}

// ─── 汇总入口 ────────────────────────────────────────────────────────────────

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
 * 对一个会话做全面体检:磁盘面必扫;app 在线时补内核面(get_debug full)。
 * 电池收尾与 run.mjs 用这一个入口,保证门判据单源。
 */
export async function inspectSession(sessionId, { storageRoot = DefaultStorageRoot, live = true } = {}) {
  const problems = []
  const metrics = {}
  const sessionDir = join(storageRoot, 'sessions', sessionId)
  if (existsSync(sessionDir)) {
    const disk = inspectSessionDisk(sessionDir)
    problems.push(...disk.problems)
    Object.assign(metrics, disk.metrics)
  } else {
    problems.push(problem('session-dir-missing', 'warn', `会话目录不存在: ${sessionId}(答案没落盘?)`, {}))
  }
  if (live) {
    const { command } = await import('./client.mjs')
    const res = await command({ kind: 'get_debug', sessionId, limit: 200, full: true }).catch(() => null)
    if (res?.data) {
      const kernel = inspectDebugTurns(res.data)
      problems.push(...kernel.problems)
      Object.assign(metrics, kernel.metrics)
    } else {
      problems.push(problem('debug-unavailable', 'info', 'get_debug 不可用(app 未运行或会话无轮次),仅磁盘面结论', {}))
    }
  }
  return { sessionId, problems, metrics, summary: summarizeProblems(problems) }
}

export function printInspection(result, { maxLines = 20 } = {}) {
  const { bySeverity } = result.summary
  const badge = bySeverity.fail > 0 ? '❌' : bySeverity.warn > 0 ? '⚠️' : '✅'
  console.info(`${badge} inspect ${result.sessionId ?? ''} — fail=${bySeverity.fail} warn=${bySeverity.warn} info=${bySeverity.info}`)
  for (const p of result.problems.slice(0, maxLines)) {
    const mark = p.severity === 'fail' ? '✖' : p.severity === 'warn' ? '⚠' : '·'
    console.info(`  ${mark} [${p.detector}] ${p.summary}`)
  }
  if (result.problems.length > maxLines) console.info(`  …(+${result.problems.length - maxLines} 项,--json 看全量)`)
}

// ─── CLI ─────────────────────────────────────────────────────────────────────

async function cliMain() {
  const args = process.argv.slice(2)
  const flag = (name) => {
    const i = args.indexOf(name)
    return i >= 0 ? (args[i + 1]?.startsWith('--') ? true : (args[i + 1] ?? true)) : null
  }
  const storageRoot = typeof flag('--storage') === 'string' ? flag('--storage') : DefaultStorageRoot
  const asJson = args.includes('--json')
  const gate = args.includes('--gate')
  const results = []

  if (args.includes('--all-sessions')) {
    const sessionsDir = join(storageRoot, 'sessions')
    const dirs = existsSync(sessionsDir)
      ? readdirSync(sessionsDir).filter((d) => !d.startsWith('.') && !d.startsWith('placeholder-session-') && d !== 'bridge-probe')
      : []
    console.info(`▶ 离线横扫 ${dirs.length} 个会话(${sessionsDir})`)
    for (const dir of dirs) {
      const result = await inspectSession(dir, { storageRoot, live: false })
      if (result.problems.length) results.push(result)
    }
    const registry = inspectStorageRegistry(storageRoot)
    if (registry.problems.length) {
      results.push({ sessionId: '(registry)', problems: registry.problems, metrics: registry.metrics, summary: summarizeProblems(registry.problems) })
    }
    if (asJson) {
      console.info(JSON.stringify(results, null, 2))
    } else {
      if (!results.length) console.info('✅ 全部会话干净,无异常')
      for (const r of results) printInspection(r, { maxLines: 8 })
    }
  } else if (typeof flag('--session') === 'string') {
    const result = await inspectSession(flag('--session'), { storageRoot, live: !args.includes('--offline') })
    results.push(result)
    if (asJson) console.info(JSON.stringify(result, null, 2))
    else printInspection(result, { maxLines: 40 })
  } else if (typeof flag('--run') === 'string') {
    const report = readJson(join(flag('--run'), 'report.json')) ?? readJson(join(flag('--run'), 'progress.json'))
    const sessionId = report?.sessionId
    if (!sessionId) {
      console.error(`--run 目录里找不到 sessionId(report.json/progress.json)`)
      process.exit(1)
    }
    const result = await inspectSession(sessionId, { storageRoot, live: !args.includes('--offline') })
    results.push(result)
    if (asJson) console.info(JSON.stringify(result, null, 2))
    else printInspection(result, { maxLines: 40 })
  } else {
    console.info('用法: inspect.mjs --session <id> | --all-sessions | --run <dir>  [--offline] [--json] [--gate] [--storage <chat目录>]')
    return
  }

  if (gate && results.some((r) => r.summary.bySeverity.fail > 0)) process.exit(1)
}

if (import.meta.main) {
  cliMain().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
