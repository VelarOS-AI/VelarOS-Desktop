import type {
  ChatDebugAgent,
  ChatDebugExecution,
  ChatDebugTracePage,
  ChatDebugTurn,
  ChatDebugTurnDetail,
  ChatDebugVerification,
} from '@velaros/ipc'

import {
  isEmpty,
  isNotNull,
  isNull,
  isNumber,
  isPlainObject,
  isString,
  isTrue,
  Log,
  stringifyPretty,
  toNullable,
  truncate,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ActTracePage, ActTraceQuery, ActTraceRecord, ActTurnTrace } from '@velaros-ai/velaros'

import { userFacingError } from '../../../shared/errors/UserFacingError'

/** 调试面板一次最多带回多少个回合（最近的那些）；更早的只报个数。 */
const DebugTraceTurnLimit = 200

/**
 * 读追踪时每页的回合数与正文预算。预算取 Platform 允许的上限：一个回合的正文先给请求的系统指令与消息，
 * 事件记录排在后面，预算紧了用量与收尾检查的事件就被截掉。
 */
const DebugTracePageQuery = { limit: 8, maxChars: 8_000_000 } as const

/** 摘要里每段正文（源码、入参、返回、回答）最多带多少字符；原文另按回合取。 */
const SummaryChars = 4_000

/** 原文每段最多带多少字符。 */
const DetailChars = 400_000

type JsonObject = Record<string, unknown>

const log = Log.tag('ConversationDebugTrace')

/** 记录正文按 JSON 读；截断了或不是 JSON 对象时交回 null，这一项按缺失处理。 */
function recordJson(record: Nullable<ActTraceRecord>): Nullable<JsonObject> {
  if (!record?.body || record.truncated) return null
  try {
    const value: unknown = JSON.parse(record.body)
    return isPlainObject(value) ? value : null
  } catch (error) {
    log.debug('追踪记录的正文不是 JSON，这一项按缺失处理', {
      title: record.title,
      sequence: record.sequence,
      error: AppError.getMessage(error),
    })
    return null
  }
}

function text(value: unknown): string {
  return isString(value) ? value : ''
}

function nullableText(value: unknown): Nullable<string> {
  return isString(value) && !isEmpty(value) ? value : null
}

function count(value: unknown): number {
  return isNumber(value) ? value : 0
}

/** 截到摘要长度；截过时带上省略号，调用方另记 truncated。 */
function clip(value: string, max = SummaryChars): { text: string; truncated: boolean } {
  return value.length > max
    ? { text: truncate(value, max), truncated: true }
    : { text: value, truncated: false }
}

/** 一个回合的运行事件：用量、收尾检查与状态先后都记在 act:event 记录里。 */
function turnEvents(trace: ActTurnTrace): JsonObject[] {
  return trace.records
    .filter((record) => record.title === 'act:event')
    .map(recordJson)
    .filter(isNotNull)
}

/** 调用的入参与返回是 JSON 原文：完整的按两格缩进排开好读，截断了的原样给。 */
function readableJson(text: string, truncated: boolean): string {
  if (truncated) return text
  try {
    return stringifyPretty(JSON.parse(text))
  } catch (error) {
    log.debug('调用原文不是 JSON，原样显示', { error: AppError.getMessage(error) })
    return text
  }
}

/** 执行与观察运行各自的调用，按 executionId 分组。 */
function callsOf(trace: ActTurnTrace, executionId: string): ChatDebugExecution['calls'] {
  return trace.invocations
    .filter((invocation) => invocation.executionId === executionId)
    .map(({ summary }) => {
      const input = clip(readableJson(summary.input, summary.inputTruncated))
      const output = clip(readableJson(summary.output, summary.outputTruncated))
      return {
        module: summary.moduleId,
        operation: summary.operation,
        status: summary.status,
        effect: summary.effect,
        input: input.text,
        output: output.text,
        truncated:
          input.truncated || output.truncated || summary.inputTruncated || summary.outputTruncated,
      }
    })
}

function executionsOf(trace: ActTurnTrace): ChatDebugExecution[] {
  const executions: ChatDebugExecution[] = []
  const run = trace.observation.run
  // 观察先于这一回合的请求运行，结果进了这一帧：排在最前面
  if (run) {
    const source = clip(run.source)
    executions.push({
      executionId: run.executionId,
      kind: 'observe',
      status: run.status,
      failure: run.failure,
      durationMs: run.durationMs,
      source: source.text,
      sourceTruncated: source.truncated || run.sourceTruncated,
      calls: callsOf(trace, run.executionId),
    })
  }
  for (const execution of trace.executions) {
    const source = clip(execution.source)
    executions.push({
      executionId: execution.executionId,
      kind: 'execute',
      status: execution.status,
      failure: execution.failure,
      durationMs: execution.durationMs,
      source: source.text,
      sourceTruncated: source.truncated || execution.sourceTruncated,
      calls: callsOf(trace, execution.executionId),
    })
  }
  return executions
}

function agentsOf(trace: ActTurnTrace): ChatDebugAgent[] {
  return trace.agents.map((agent) => ({
    id: agent.id,
    sessionId: agent.sessionId,
    profile: agent.profile,
    status: agent.status,
    task: clip(agent.task).text,
    error: agent.error,
    answer: clip(agent.answer).text,
    durationMs: agent.durationMs,
  }))
}

function verificationOf(event: JsonObject): ChatDebugVerification {
  return {
    completed: isTrue(event.completed),
    verified: isTrue(event.verified),
    reason: nullableText(event.reason),
    recovery: nullableText(event.recovery),
  }
}

/** 把 Platform 的一个回合追踪压成调试面板的一行摘要：请求与回复的原文不带，另按 sequence 取。 */
function debugTurn(trace: ActTurnTrace): ChatDebugTurn {
  const decision = recordJson(trace.decision)
  const decoded = isPlainObject(decision?.decoded) ? decision.decoded : null
  const finish = isPlainObject(decision?.finish) ? decision.finish : null
  const failure = isPlainObject(decision?.error) ? decision.error : null
  const events = turnEvents(trace)
  // 供应方报告的用量在 usage 事件里（带缓存读写）；老记录只在回复判定里有输入输出
  const usage =
    events.findLast((event) => event.type === 'usage') ??
    (isPlainObject(decision?.usage) ? decision.usage : null)
  const summary = trace.requestSummary
  const registration = trace.observation.registration
  return {
    turnId: trace.turnId,
    runId: trace.runId,
    turn: trace.turn + 1,
    repair: trace.repair,
    sequence: trace.request.sequence,
    model: toNullable(summary?.model),
    admission: {
      inputTokens: toNullable(summary?.inputTokens),
      precision: toNullable(summary?.precision),
      outputTokens: toNullable(summary?.outputTokens),
    },
    usage: usage
      ? {
          inputTokens: count(usage.inputTokens),
          outputTokens: count(usage.outputTokens),
          cacheReadTokens: count(usage.cacheReadTokens),
          cacheWriteTokens: count(usage.cacheWriteTokens),
        }
      : null,
    timing: trace.timing,
    response: nullableText(decision?.status),
    finish: nullableText(finish?.reason),
    error: nullableText(failure?.message),
    message: clip(text(decoded?.message)).text,
    done: isTrue(decoded?.done),
    executions: executionsOf(trace),
    observe: registration
      ? { status: registration.status, failure: toNullable(registration.failure?.message) }
      : null,
    agents: agentsOf(trace),
    verifications: events.filter((event) => event.type === 'verification').map(verificationOf),
    states: events
      .filter((event) => event.type === 'state' && isString(event.status))
      .map((event) => event.status as string),
    gaps: [...trace.gaps],
  }
}

/**
 * 读一个会话（或它的一条支线）的模型回合：after 之后的逐页读完，每页读到就压成摘要、原文随即丢掉，
 * 只留最近 DebugTraceTurnLimit 个回合，更早的报个数。branch 省略时读根会话。
 */
export async function readDebugTrace(
  trace: (query: ActTraceQuery) => Promise<ActTracePage>,
  sessionId: string,
  input: { branch?: string; after?: number } = {}
): Promise<ChatDebugTracePage> {
  const turns: ChatDebugTurn[] = []
  let omitted = 0
  let branches: ActTracePage['branches'] = []
  let after = input.after
  for (;;) {
    const page = await trace({ sessionId: input.branch, after, ...DebugTracePageQuery })
    turns.push(...page.turns.map(debugTurn))
    if (turns.length > DebugTraceTurnLimit)
      omitted += turns.splice(0, turns.length - DebugTraceTurnLimit).length
    branches = page.branches
    if (isNull(page.nextAfter)) break
    after = page.nextAfter
  }
  return {
    sessionId: input.branch ?? sessionId,
    branches: branches.map((branch) => ({
      sessionId: branch.sessionId,
      kind: branch.kind,
      status: branch.status,
    })),
    turns,
    omitted,
  }
}

/** 取一个回合的原文：按请求记录的序号只读这一个回合；序号对不上时报找不到。 */
export async function readDebugTurnDetail(
  trace: (query: ActTraceQuery) => Promise<ActTracePage>,
  input: { branch?: string; sequence: number }
): Promise<ChatDebugTurnDetail> {
  const page = await trace({
    sessionId: input.branch,
    after: input.sequence - 1,
    limit: 1,
    maxChars: DebugTracePageQuery.maxChars,
  })
  const turn = page.turns[0]
  if (turn?.request.sequence !== input.sequence)
    throw userFacingError('NOT_FOUND', `回合记录已经不在了：序号 ${input.sequence}`, {
      key: 'errors.conversation.debugTurnGone',
    })
  return debugTurnDetail(turn)
}

/** 一个回合的原文：封存请求的系统指令与消息、模型回复原文与协议判定，各自截到上限。 */
function debugTurnDetail(trace: ActTurnTrace): ChatDebugTurnDetail {
  const summary = trace.requestSummary
  const system = clip(summary?.system ?? '', DetailChars)
  const messages = clip(summary?.messages ?? '', DetailChars)
  const response = clip(trace.response?.body ?? '', DetailChars)
  const decision = clip(
    readableJson(trace.decision?.body ?? '', Boolean(trace.decision?.truncated)),
    DetailChars
  )
  return {
    fingerprint: toNullable(summary?.fingerprint),
    system: system.text,
    systemTruncated: system.truncated || Boolean(summary?.systemTruncated),
    messages: messages.text,
    messagesTruncated: messages.truncated || Boolean(summary?.messagesTruncated),
    mediaOmitted: Boolean(summary?.mediaOmitted),
    response: response.text,
    responseTruncated: response.truncated || Boolean(trace.response?.truncated),
    decision: decision.text,
    decisionTruncated: decision.truncated || Boolean(trace.decision?.truncated),
  }
}
