import { asRecord } from '@velaros/core/utils/unknownJsonRecord'

import type {
  SelfIterationEventRecord,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
} from '@shared/types'

const log = Log.tag('SelfIterationRunStoreRecords')

/** self_iteration_runs 表行。 */
interface SelfIterationRunRow {
  id: string
  session_id: string
  workspace_root: string
  objective: string
  status: SelfIterationRunRecord['status']
  phase: SelfIterationRunRecord['phase']
  current_step: string
  continuation_brief: string
  created_at: number
  updated_at: number
  completed_at: Nullable<number>
}

/** self_iteration_events 表行。 */
interface SelfIterationEventRow {
  id: string
  run_id: string
  kind: SelfIterationEventRecord['kind']
  title: string
  summary: Nullable<string>
  payload_json: string
  created_at: number
}

function mapSelfIterationRunRow(row: SelfIterationRunRow): SelfIterationRunRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    workspaceRoot: row.workspace_root,
    objective: row.objective,
    status: row.status,
    phase: row.phase,
    currentStep: row.current_step,
    continuationBrief: row.continuation_brief,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  }
}

function mapSelfIterationEventRow(row: SelfIterationEventRow): SelfIterationEventRecord {
  return {
    id: row.id,
    runId: row.run_id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    payload: parseSelfIterationEventPayload(row.payload_json),
    createdAt: row.created_at,
  }
}

function parseSelfIterationEventPayload(value: string): Record<string, any> {
  try {
    const parsed = JSON.parse(value)
    return asRecord(parsed) ?? {}
  } catch (error) {
    log.debug('解析自迭代事件载荷失败', { error })
    return {}
  }
}

function buildSelfIterationResumeBrief(
  run: SelfIterationRunRecord,
  events: SelfIterationEventRecord[]
): string {
  if (run.continuationBrief.trim()) {
    // 显式 continuationBrief 优先于自动事件摘要。
    return run.continuationBrief.trim()
  }

  // 事件按数据库倒序取出，这里反转成时间正序后取最近几条。
  const recentEvents = [...events]
    .reverse()
    .slice(-8)
    .map((event) => `- ${event.kind}: ${event.title}${event.summary ? ` - ${event.summary}` : ''}`)
    .join('\n')

  return [
    `Self-iteration run: ${run.id}`,
    `Workspace: ${run.workspaceRoot}`,
    `Objective: ${run.objective}`,
    `Status: ${run.status}`,
    `Phase: ${run.phase}`,
    `Current step: ${run.currentStep || '-'}`,
    recentEvents ? `Recent events:\n${recentEvents}` : 'Recent events: none',
    'Continue from this ledger, inspect the current diff before editing, and run relevant verification before concluding.',
  ].join('\n')
}

function isSelfIterationTerminalStatus(status: SelfIterationRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'aborted'
}

function normalizeSelfIterationRunStoreLimit(
  limit: number | undefined,
  fallback: number,
  max: number
): number {
  return Math.max(1, Math.min(limit ?? fallback, max))
}

export {
  buildSelfIterationResumeBrief,
  isSelfIterationTerminalStatus,
  mapSelfIterationEventRow,
  mapSelfIterationRunRow,
  normalizeSelfIterationRunStoreLimit,
}
export type { SelfIterationEventRow, SelfIterationRunRow }
