import type {
  ChatDebugAgent,
  ChatDebugExecution,
  ChatDebugTracePage,
  ChatDebugTurn,
  ChatDebugTurnDetail,
  ChatDebugVerification,
} from '@velaros/ipc'

import type { ActTracePage, ActTraceQuery, ActTraceRecord, ActTurnTrace } from '@velaros-ai/velaros'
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
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

/** 每页读取一个完整回合，按游标读完会话。 */
const DebugTracePageQuery = { limit: 1, fullContent: true } as const
const DebugSummaryChars = 2_000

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
      const input = readableJson(summary.input, summary.inputTruncated)
      const output = readableJson(summary.output, summary.outputTruncated)
      return {
        module: summary.moduleId,
        operation: summary.operation,
        status: summary.status,
        effect: summary.effect,
        input,
        output,
        truncated: summary.inputTruncated || summary.outputTruncated,
      }
    })
}

function executionsOf(trace: ActTurnTrace): ChatDebugExecution[] {
  const executions: ChatDebugExecution[] = []
  const run = trace.observation.run
  // 观察先于这一回合的请求运行，结果进了这一帧：排在最前面
  if (run) {
    executions.push({
      executionId: run.executionId,
      kind: 'observe',
      status: run.status,
      failure: run.failure,
      durationMs: run.durationMs,
      source: run.source,
      sourceTruncated: run.sourceTruncated,
      calls: callsOf(trace, run.executionId),
    })
  }
  for (const execution of trace.executions) {
    executions.push({
      executionId: execution.executionId,
      kind: 'execute',
      status: execution.status,
      failure: execution.failure,
      durationMs: execution.durationMs,
      source: execution.source,
      sourceTruncated: execution.sourceTruncated,
      language: execution.language,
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
    task: agent.task,
    error: agent.error,
    answer: agent.answer,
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

/** 把 Platform 的完整回合追踪投影成调试面板的数据。 */
function debugTurn(trace: ActTurnTrace, fullContent: boolean): ChatDebugTurn {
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
    message: text(decoded?.message),
    done: isTrue(decoded?.done),
    executions: executionsOf(trace).map((execution) =>
      fullContent
        ? execution
        : {
            ...execution,
            source: execution.source.slice(0, DebugSummaryChars),
            sourceTruncated:
              execution.sourceTruncated || execution.source.length > DebugSummaryChars,
            calls: execution.calls.map((call) => ({
              ...call,
              input: call.input.slice(0, DebugSummaryChars),
              output: call.output.slice(0, DebugSummaryChars),
              truncated:
                call.truncated ||
                call.input.length > DebugSummaryChars ||
                call.output.length > DebugSummaryChars,
            })),
          }
    ),
    observe: registration
      ? { status: registration.status, failure: toNullable(registration.failure?.message) }
      : null,
    agents: agentsOf(trace),
    verifications: events.filter((event) => event.type === 'verification').map(verificationOf),
    states: events
      .filter((event) => event.type === 'state' && isString(event.status))
      .map((event) => event.status as string),
    gaps: [...trace.gaps],
    detail: fullContent
      ? debugTurnDetail(trace)
      : {
          fingerprint: toNullable(summary?.fingerprint),
          system: '',
          systemTruncated: true,
          messages: '',
          messagesTruncated: true,
          mediaOmitted: Boolean(summary?.mediaOmitted),
          response: '',
          responseTruncated: true,
          decision: '',
          decisionTruncated: true,
        },
  }
}

/**
 * 读一个会话（或它的一条支线）的模型回合：after 之后的逐页读完，
 * 保留全部回合。branch 省略时读根会话。
 */
export async function readDebugTrace(
  trace: (query: ActTraceQuery) => Promise<ActTracePage>,
  sessionId: string,
  input: { branch?: string; after?: number; detailSequence?: number } = {}
): Promise<ChatDebugTracePage> {
  const turns: ChatDebugTurn[] = []
  let branches: ActTracePage['branches'] = []
  const fullContent = isNumber(input.detailSequence)
  let after = fullContent ? input.detailSequence! - 1 : input.after
  for (;;) {
    const page = await trace({ sessionId: input.branch, after, ...DebugTracePageQuery })
    turns.push(
      ...page.turns
        .filter((turn) => !fullContent || turn.request.sequence === input.detailSequence)
        .map((turn) => debugTurn(turn, fullContent))
    )
    branches = page.branches
    if (fullContent || isNull(page.nextAfter)) break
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
    omitted: 0,
    fullContent,
  }
}

/** 只接受本次封存请求直接引用的清单；不按时间猜测最近一份。 */
function instructionManifestOf(trace: ActTurnTrace): string {
  const linked = trace.records.filter(
    (record) =>
      record.title === 'runtime:instruction-manifest' &&
      trace.request.sources.some(
        (source) => source.sessionId === record.ref.sessionId && source.id === record.ref.id
      )
  )
  if (linked.length !== 1) return ''
  const record = linked[0]!
  const value = recordJson(record)
  return value ? stringifyPretty(value) : ''
}

/** 一个回合的完整原文：封存请求、模型回复与协议判定。 */
function debugTurnDetail(trace: ActTurnTrace): ChatDebugTurnDetail {
  const summary = trace.requestSummary
  return {
    fingerprint: toNullable(summary?.fingerprint),
    instructionManifest: instructionManifestOf(trace),
    system: summary?.system ?? '',
    systemTruncated: Boolean(summary?.systemTruncated),
    messages: summary?.messages ?? '',
    messagesTruncated: Boolean(summary?.messagesTruncated),
    mediaOmitted: Boolean(summary?.mediaOmitted),
    response: trace.response?.body ?? '',
    responseTruncated: Boolean(trace.response?.truncated),
    decision: readableJson(trace.decision?.body ?? '', Boolean(trace.decision?.truncated)),
    decisionTruncated: Boolean(trace.decision?.truncated),
  }
}
