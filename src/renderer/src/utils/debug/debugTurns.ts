import type { ChatDebugTraceCursor, ChatDebugTracePage, ChatDebugTurn } from '@velaros/ipc'

import { isEmpty, isNull } from '@velaros-ai/velaros/core'

import type { I18nContextValue } from '@/i18n/core/i18n.shared'
import type { ChatTraceTone } from '@/utils/chat/chatTrace.utils'
import { formatWorkerTaskTitle } from '@/utils/chat/workerThreadDisplay.utils'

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
    const title = formatWorkerTaskTitle(agent.task)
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
  const options = branches.map((branch, index) => ({
    value: branch.sessionId,
    label:
      formatWorkerTaskTitle(branch.title ?? '') ||
      t(`debug.turns.branch.${branch.kind}`, { number: index + 1 }),
  }))
  if (selected && !options.some((option) => option.value === selected))
    options.push({
      value: selected,
      label: t('debug.turns.branch.agent', { number: options.length + 1 }),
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

/** 几个回合的合计：供应方报告的输入、缓存命中、输出与模型耗时；没报用量的回合不计。 */
export function debugTraceTotals(turns: readonly ChatDebugTurn[]): {
  inputTokens: number
  cacheReadTokens: number
  outputTokens: number
  modelMs: number
} {
  return turns.reduce(
    (total, turn) => ({
      inputTokens: total.inputTokens + (turn.usage?.inputTokens ?? 0),
      cacheReadTokens: total.cacheReadTokens + (turn.usage?.cacheReadTokens ?? 0),
      outputTokens: total.outputTokens + (turn.usage?.outputTokens ?? 0),
      modelMs: total.modelMs + (turn.timing.modelMs ?? 0),
    }),
    { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, modelMs: 0 }
  )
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
