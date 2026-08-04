import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

import type { CampaignAttemptIdentity } from './AttemptRecovery'

export type TaskWorkspaceIsolation = 'shared' | 'isolated'

export interface DesktopAgentLabSessionTarget {
  readonly folderId: string
  readonly memberSessionId: string
  /** Stable fixture identity inside the durable Agent Lab conversation. */
  readonly workspaceKey: string
  readonly attempt?: {
    readonly path: string
    readonly identity: CampaignAttemptIdentity
    readonly generation: number
  }
}

function safeSegment(value: string): string {
  return value.replaceAll(/[^a-zA-Z0-9._-]/g, '-').slice(0, 96)
}

export function taskWorkspaceIsolation(taskCase: RealTaskCase): TaskWorkspaceIsolation {
  const isolation = taskCase.workspace.parameters.isolation
  if (isolation === undefined || isolation === 'shared') return 'shared'
  if (isolation === 'isolated') return 'isolated'
  throw new Error(
    `Unsupported Agent Lab workspace isolation for ${taskCase.id}: ${String(isolation)}`
  )
}

/** One executor owns one durable Agent Lab conversation across commands, campaigns, and surfaces. */
export function createAgentLabConversationId(executorId: string): string {
  const segment = safeSegment(executorId.trim())
  if (!segment) throw new Error('Agent Lab executor id is required')
  return `lab-real-tasks-${segment}`
}

export function sessionTargetForTask(
  folderId: string,
  taskCase: RealTaskCase,
  attempt?: DesktopAgentLabSessionTarget['attempt']
): DesktopAgentLabSessionTarget {
  const isolation = taskWorkspaceIsolation(taskCase)
  const surfaceMemberId = `${folderId}-${safeSegment(taskCase.surface)}`
  const memberSessionId =
    isolation === 'isolated' ? `${surfaceMemberId}-${safeSegment(taskCase.id)}` : surfaceMemberId
  const workspaceKey =
    isolation === 'isolated' ? `${memberSessionId}-workspace` : `${folderId}-workspace`
  return {
    folderId,
    memberSessionId,
    workspaceKey,
    ...(attempt ? { attempt } : {}),
  }
}
