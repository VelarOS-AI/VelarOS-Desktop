import type {
  ChatDebugAgent,
  ChatDebugCompletion,
  ChatDebugExecution,
  ChatDebugTracePage,
  ChatDebugTurn,
  ChatDebugTurnDetail,
} from '@velaros/ipc'

import type {
  VelarosSession,
  ActTracePage,
  ActTraceQuery,
  ActTraceRecord,
  ActTurnTrace,
} from '@velaros-ai/velaros'
import {
  isArray,
  isBoolean,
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

import { evaluationFacts } from './ConversationEvaluation'

/** 列表按平台允许的最大页长共享快照，展开时只读取目标回合全文。 */
const SummaryQuery = { limit: 32, activityLimit: 1, fullContent: false } as const
const DetailQuery = { limit: 1, activityLimit: 1, fullContent: true } as const
type RequestBody = (requestId: string) => string | undefined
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

/** 一个回合的运行事件：用量、收尾检查与状态先后都记在 act:event 记录里。 */
function turnEvents(trace: ActTurnTrace): JsonObject[] {
  return trace.records
    .filter((record) => record.title === 'act:event')
    .map(recordJson)
    .filter(isNotNull)
}

/** 调用的入参与返回是 JSON 原文：完整的按两格缩进排开好读，截断了的原样给。 */
function readableJson(text: string, truncated: boolean): string {
  if (truncated || !text) return text
  try {
    return stringifyPretty(JSON.parse(text))
  } catch (error) {
    log.debug('调用原文不是 JSON，原样显示', { error: AppError.getMessage(error) })
    return text
  }
}

/** 执行与观察运行各自的调用，按 executionId 分组。 */
function callsOf(
  calls: ActTurnTrace['invocations'],
  executionId: string,
  methodsOnly: boolean
): ChatDebugExecution['calls'] {
  return calls
    .filter((invocation) => invocation.executionId === executionId)
    .map(({ summary }) => {
      const input = methodsOnly ? '' : readableJson(summary.input, summary.inputTruncated)
      const output = methodsOnly ? '' : readableJson(summary.output, summary.outputTruncated)
      return {
        module: summary.moduleId,
        operation: summary.operation,
        status: summary.status,
        effect: summary.effect,
        input,
        output,
        truncated: methodsOnly || summary.inputTruncated || summary.outputTruncated,
      }
    })
}

function executionsOf(
  facts: ReturnType<typeof evaluationFacts>,
  methodsOnly: boolean
): ChatDebugExecution[] {
  const executions: ChatDebugExecution[] = []
  const { observation: run, collection, scripts, calls } = facts
  // 观察先于这一回合的请求运行，结果进了这一帧：排在最前面
  if (run) {
    executions.push({
      executionId: run.executionId,
      kind: 'observe',
      collection,
      status: run.status,
      failure: run.failure,
      durationMs: run.durationMs,
      source: run.source,
      sourceTruncated: run.sourceTruncated,
      calls: callsOf(calls, run.executionId, methodsOnly),
    })
  }
  for (const { execution, language } of scripts) {
    executions.push({
      executionId: execution.executionId,
      kind: 'execute',
      language:
        execution.language === 'bash' ||
        execution.language === 'sh' ||
        execution.language === 'shell'
          ? 'shell'
          : language,
      processOutput: methodsOnly ? undefined : execution.processOutput,
      processOutputTruncated: execution.processOutputTruncated,
      status: execution.status,
      failure: execution.failure,
      durationMs: execution.durationMs,
      source: execution.source,
      sourceTruncated: execution.sourceTruncated,
      calls: callsOf(calls, execution.executionId, methodsOnly),
    })
  }
  return executions
}

function agentsOf(trace: ActTurnTrace): ChatDebugAgent[] {
  return trace.agents.map((agent) => ({
    id: agent.id,
    sessionId: agent.sessionId,
    profile: agent.profile,
    title: agent.title,
    status: agent.status,
    task: agent.task,
    error: agent.error,
    answer: agent.answer,
    durationMs: agent.durationMs,
  }))
}

function completionOf(event: JsonObject): ChatDebugCompletion {
  return {
    completed: isTrue(event.completed),
    reason: nullableText(event.reason),
    recovery: nullableText(event.recovery),
  }
}

/** 把 Platform 的完整回合追踪投影成调试面板的数据。 */
function debugTurn(
  trace: ActTurnTrace,
  fullContent: boolean,
  requestBody?: RequestBody,
  methodsOnly = false
): ChatDebugTurn {
  const decision = recordJson(trace.decision)
  const decoded = isPlainObject(decision?.decoded) ? decision.decoded : null
  const finish = isPlainObject(decision?.finish) ? decision.finish : null
  const failure = isPlainObject(decision?.error) ? decision.error : null
  const events = turnEvents(trace)
  const facts = evaluationFacts(trace)
  const { usage } = facts
  const summary = trace.requestSummary
  const registration = trace.observation.registration
  return {
    turnId: trace.turnId,
    runId: trace.runId,
    requestedAt: trace.request.createdAt,
    turn: trace.turn + 1,
    repair: trace.repair,
    sequence: trace.request.sequence,
    model: toNullable(summary?.model),
    admission: {
      inputTokens: toNullable(summary?.inputTokens),
      precision: toNullable(summary?.precision),
      outputTokens: toNullable(summary?.outputTokens),
    },
    dispatched: trace.dispatched,
    usage:
      isNumber(usage.inputTokens) && isNumber(usage.outputTokens)
        ? {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cacheReadTokens: usage.cacheReadTokens,
            cacheWriteTokens: usage.cacheWriteTokens,
          }
        : null,
    timing: trace.timing,
    response: nullableText(decision?.status) ?? trace.modelAccounting.outcome,
    finish: nullableText(finish?.reason) ?? trace.modelAccounting.finishReason,
    error:
      nullableText(failure?.message) ??
      (finish?.reason === 'length' ? 'Model output truncated at the token limit.' : null),
    message: methodsOnly ? '' : text(decoded?.message),
    done: isTrue(decoded?.done),
    executions: executionsOf(facts, methodsOnly).map((execution) =>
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
    completions: events.filter((event) => event.type === 'completion').map(completionOf),
    states: events
      .filter((event) => event.type === 'state' && isString(event.status))
      .map((event) => event.status as string),
    gaps: trace.modelAccounting.status === 'inflight' ? [] : [...trace.gaps],
    detail: fullContent
      ? debugTurnDetail(trace, requestBody)
      : {
          request: summary,
          instructionManifest: '',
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
  input: {
    branch?: string
    after?: number
    detailSequence?: number
    requestBody?: RequestBody
    recentBefore?: number
    methodsOnly?: boolean
    requestSequences?: (branch?: string) => Promise<readonly number[]>
  } = {}
): Promise<Omit<ChatDebugTracePage, 'contextId' | 'contexts'>> {
  const turns: ChatDebugTurn[] = []
  let branches: ActTracePage['branches'] = []
  const fullContent = isNumber(input.detailSequence)
  let after = fullContent ? input.detailSequence! - 1 : input.after
  let omitted = 0
  let count: number | undefined
  if (!fullContent && isNumber(input.recentBefore) && input.requestSequences) {
    const sequences = await input.requestSequences(input.branch)
    const before = input.recentBefore
    const end = before ? sequences.filter((sequence) => sequence < before).length : sequences.length
    omitted = Math.max(0, end - (before ? SummaryQuery.limit : 8))
    after = sequences[omitted - 1] ?? 0
    count = end - omitted
  }
  for (;;) {
    const page = await trace({
      sessionId: input.branch,
      after,
      ...(fullContent
        ? DetailQuery
        : {
            ...SummaryQuery,
            limit: isNumber(count) ? Math.max(1, count - turns.length) : SummaryQuery.limit,
          }),
    })
    turns.push(
      ...page.turns
        .filter(
          (turn) => count !== 0 && (!fullContent || turn.request.sequence === input.detailSequence)
        )
        .map((turn) => debugTurn(turn, fullContent, input.requestBody, input.methodsOnly))
    )
    branches = page.branches
    if (fullContent || isNull(page.nextAfter) || (isNumber(count) && turns.length >= count)) break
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
    fullContent,
  }
}

/** 只接受本次请求直接引用的清单；不按时间猜测最近一份。 */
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
  if (!value) return ''
  // 仅当来源块逐字覆盖请求正文时省去重复的全文。清单有差异时保留双方供排查。
  const { text: fullText, ...sources } = value
  const { blocks } = sources
  if (isString(fullText) && isArray(blocks) && !isEmpty(blocks)) {
    const enabled: string[] = []
    for (const block of blocks) {
      if (!isPlainObject(block) || !isBoolean(block.enabled) || !isString(block.text))
        return stringifyPretty(value)
      if (block.enabled) enabled.push(block.text)
    }
    if (enabled.join('') === fullText) return stringifyPretty(sources)
  }
  return stringifyPretty(value)
}

/** 只按本次派发身份取请求原文，不能用会话中的其他轮次或现有提示重建。 */
function debugTurnDetail(trace: ActTurnTrace, requestBody?: RequestBody): ChatDebugTurnDetail {
  const budget = recordJson(trace.request)?.budgetRequest
  const rawRequest =
    isPlainObject(budget) && isString(budget.requestId)
      ? requestBody?.(budget.requestId)
      : undefined
  return {
    request: trace.requestSummary,
    rawRequest,
    instructionManifest: instructionManifestOf(trace),
    response: trace.response?.body ?? '',
    responseTruncated: Boolean(trace.response?.truncated),
    decision: readableJson(trace.decision?.body ?? '', Boolean(trace.decision?.truncated)),
    decisionTruncated: Boolean(trace.decision?.truncated),
  }
}

/** 任务账本按派发身份去重。后台维护与工作轮的编号和统计口径不同。 */
export async function readAuxiliaryEvaluation(
  session: Partial<Pick<VelarosSession, 'taskLedger'>>
): Promise<ChatDebugTracePage['auxiliary']> {
  try {
    const ledger = await session.taskLedger?.()
    if (!ledger) return null
    return {
      skippedPreflight:
        'skippedPreflight' in ledger && isString(ledger.skippedPreflight)
          ? ledger.skippedPreflight
          : null,
      requests: ledger.requests
        .filter(({ role }) =>
          ['history', 'recovery', 'brief', 'routing', 'memory', 'auxiliary'].includes(role)
        )
        .map((row) => ({
          purpose: 'purpose' in row && isString(row.purpose) ? row.purpose : row.role,
          model: row.model,
          durationMs: row.durationMs,
          inputTokens: row.usage.inputTokens,
          outputTokens: row.usage.outputTokens,
          cacheReadTokens: row.usage.cacheReadTokens,
          adopted: row.adopted,
          truncated: 'finishReason' in row && row.finishReason === 'length',
          failed:
            ('outcome' in row && row.outcome === 'rejected') ||
            ('finishReason' in row &&
              row.finishReason === null &&
              row.usage.coverage !== 'inflight') ||
            row.routing === 'failed' ||
            row.history?.outcome === 'rejected',
          memoryResult: row.memoryResult,
          skillResult: row.skillResult,
          suggestions: 'suggestions' in row && isNumber(row.suggestions) ? row.suggestions : null,
        })),
    }
  } catch (error) {
    log.debug('无法读取当前任务的辅助请求记录', { error: AppError.getMessage(error) })
    return null
  }
}
