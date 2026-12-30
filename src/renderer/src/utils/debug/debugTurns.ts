import type { ChatDebugTraceCursor, ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import { isEmpty, isNull } from '@velaros-ai/velaros/core'

import { ExecutionEvaluation } from '@shared/conversation/ExecutionEvaluation'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'
import type { ChatTraceTone } from '@/utils/chat/chatTrace.utils'
import { formatWorkerTaskTitle } from '@/utils/chat/workerThreadDisplay.utils'
import { formatExactNumber } from '@/utils/numberFormat.utils'

export type DebugTraceBranch = ChatDebugTracePage['branches'][number] & { title?: string }

/** 支线目录跨页面保留：任务正文来自父回合，切到子会话后不能丢失名称。 */
export function mergeDebugTraceBranches(
  previous: readonly DebugTraceBranch[],
  page: ChatDebugTracePage
): DebugTraceBranch[] {
  const branches = new Map(previous.map((branch) => [branch.sessionId, branch]))
  for (const branch of page.branches)
    branches.set(branch.sessionId, { ...branches.get(branch.sessionId), ...branch })
  for (const agent of page.turns.flatMap((turn) => turn.agents)) {
    const branch = branches.get(agent.sessionId)
    const title = formatWorkerTaskTitle(agent.title ?? agent.task)
    if (branch && title) branches.set(agent.sessionId, { ...branch, title })
  }
  return [...branches.values()]
}

/** 选择器显示任务短标题；内部 ID 仅用于查找，不充当名称。 */
export function debugTraceBranchOptions(
  branches: readonly DebugTraceBranch[],
  selected: Nullable<string>,
  t: I18nContextValue['t']
): Array<{ value: string; label: string }> {
  const counts = { agent: 0, search: 0, context: 0 }
  const options = branches.map((branch) => {
    const number = ++counts[branch.kind]
    return {
      value: branch.sessionId,
      label:
        formatWorkerTaskTitle(branch.title ?? '') ||
        t(`debug.turns.branch.${branch.kind}`, { number }),
    }
  })
  if (selected && !options.some((option) => option.value === selected))
    options.push({
      value: selected,
      label: t('debug.turns.branch.agent', { number: counts.agent + 1 }),
    })
  return options
}

/**
 * 增量刷新从哪个请求序号之后读：最后一个回合要重读（它的执行、子任务可能还在推进），之后的是新回合；
 * 不到两个回合时整页重读。
 */
export function debugTraceRefreshCursor(
  page: Nullable<ChatDebugTracePage>
): Nullable<ChatDebugTraceCursor> {
  const turns = page?.turns ?? []
  const unsettled = turns.findIndex(
    (turn) =>
      isNull(turn.response) ||
      turn.executions.some(
        (execution) => execution.status === 'queued' || execution.status === 'running'
      ) ||
      turn.agents.some((agent) => agent.status === 'running' || agent.status === 'awaiting_input')
  )
  const index = unsettled >= 0 ? Math.min(unsettled, turns.length - 1) : turns.length - 1
  return index < 1 || !page?.contextId
    ? null
    : { contextId: page.contextId, sequence: turns[index - 1]!.sequence }
}

/** 增量页只与同一执行上下文、同一支线合并。 */
export function mergeDebugTracePage(
  previous: Nullable<ChatDebugTracePage>,
  next: ChatDebugTracePage,
  cursor: Nullable<ChatDebugTraceCursor>
): ChatDebugTracePage {
  if (
    isNull(cursor) ||
    !previous ||
    previous.sessionId !== next.sessionId ||
    previous.contextId !== next.contextId ||
    cursor.contextId !== next.contextId
  )
    return next
  const turns = [
    ...previous.turns.filter((turn) => turn.sequence <= cursor.sequence),
    ...next.turns,
  ]
  return {
    ...next,
    turns,
    omitted: previous.omitted + next.omitted,
  }
}

/**
 * 一个回合的色调：回复被拒、程序失败或取消是错误；还在跑（或还没回复）是进行中；
 * 收尾被拦下、有缺失的证据或效果未知是警告；收尾通过是成功；其余平常。
 */
export function debugTurnTone(turn: ChatDebugTurn): ChatTraceTone {
  const statuses = turn.executions.map((execution) => execution.status)
  if (turn.response === 'rejected' || statuses.includes('failed') || statuses.includes('cancelled'))
    return 'error'
  if (isNull(turn.response) || statuses.includes('queued') || statuses.includes('running'))
    return 'running'
  if (
    turn.completions.some((completion) => !completion.completed) ||
    statuses.includes('unknown') ||
    !isEmpty(turn.gaps)
  )
    return 'warning'
  if (turn.completions.some((completion) => completion.completed)) return 'success'
  return 'neutral'
}

// 运行按首次请求编号，回合与评测用同一顺序，切换分区时编号不变。
function groupDebugRuns(turns: readonly ChatDebugTurn[]) {
  const runs = new Map<string, { number: number; turns: ChatDebugTurn[] }>()
  for (const turn of turns) {
    const run = runs.get(turn.runId) ?? { number: runs.size + 1, turns: [] }
    run.turns.push(turn)
    runs.set(turn.runId, run)
  }
  return runs
}

interface DebugRun {
  key: string
  runId: string
  startedAt: Nullable<number>
  number: number
  page: ChatDebugTracePage
  branch?: string
  latestInContext: boolean
}

/** 序号和运行 ID 只在来源内比较。旧记录没有请求时间时沿用上下文创建顺序。 */
export function debugRunTimeline(root: string, pages: readonly ChatDebugTracePage[]) {
  const entries: DebugRun[] = []
  for (const page of pages) {
    const groups = groupDebugRuns(page.turns)
    const context = page.contexts.find((item) => item.id === page.contextId)
    for (const [runId, group] of groups) {
      const date = group.turns[0]?.requestedAt
      const time = date ? Date.parse(date) : Number.NaN
      entries.push({
        key: JSON.stringify([root, page.contextId, page.sessionId, runId]),
        runId,
        number: 0,
        startedAt: Number.isFinite(time) ? time : (context?.createdAt ?? null),
        branch: page.sessionId === root ? undefined : page.sessionId,
        latestInContext: page.sessionId === root && group.number === groups.size,
        page: { ...page, turns: group.turns },
      })
    }
  }
  entries.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
  return new Map(entries.map((entry, index) => [entry.key, { ...entry, number: index + 1 }]))
}

/** 累计实际用量，缓存比例的分母只包括同时报告缓存读取量的请求。 */
export function debugTraceTotals(turns: readonly ChatDebugTurn[]): {
  inputTokens: number
  cacheReadTokens: number
  cacheInputTokens: number
  outputTokens: number
  modelMs: number
} {
  const { inputTokens, cacheReadTokens, cacheInputTokens, outputTokens } = evaluateRequests(turns)
  return {
    inputTokens,
    cacheReadTokens,
    cacheInputTokens,
    outputTokens,
    modelMs: turns.reduce((total, turn) => total + (turn.timing.modelMs ?? 0), 0),
  }
}

export function evaluateRequests(turns: readonly ChatDebugTurn[]): ExecutionEvaluation {
  const evaluation = new ExecutionEvaluation()
  for (const { usage, dispatched } of turns) {
    if (dispatched === false) continue
    evaluation.model(
      usage?.inputTokens ?? null,
      usage?.outputTokens ?? null,
      usage?.cacheReadTokens ?? null,
      usage?.cacheWriteTokens ?? null
    )
  }
  return evaluation
}

/** 同时展示缓存读取量与已报告输入的命中率。 */
export function formatDebugCache(
  locale: string,
  cacheReadTokens: Nullable<number>,
  cacheInputTokens: number
): string {
  if (
    isNull(cacheReadTokens) ||
    cacheReadTokens < 0 ||
    cacheReadTokens > cacheInputTokens ||
    cacheInputTokens <= 0
  )
    return '—'
  const rate = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  return `${formatExactNumber(locale, cacheReadTokens)} · ${rate.format(cacheReadTokens / cacheInputTokens)}`
}

/** 合并历史追踪中重复的供应商前缀，保留不同的模型命名空间。 */
export function formatDebugModel(model: Nullable<string>): Nullable<string> {
  if (!model) return model
  const separator = model.indexOf('/')
  if (separator <= 0) return model
  const prefix = model.slice(0, separator + 1)
  let label = model
  while (label.startsWith(`${prefix}${prefix}`)) label = label.slice(prefix.length)
  return label
}

/** 调试面板里的耗时：不到一秒写毫秒，否则写一位小数的秒。 */
export function formatDebugDuration(ms: Nullable<number>): string {
  if (isNull(ms) || !Number.isFinite(ms)) return '—'
  const rounded = Math.max(0, Math.round(ms))
  return rounded < 1_000 ? `${rounded}ms` : `${(rounded / 1_000).toFixed(1)}s`
}
