import { truncate } from '@velaros/core'

import { buildSubAgentTaskResult, formatSubAgentToolResult } from '../../sub-agent'
import { type WorkspaceEnvelopeResult, WorkspaceEnvelopeStatus } from '../../workspace-crew'

import type { DispatchAgentInput } from './DispatchAgent'

function mapWorkspaceEnvelopeStatus(
  status: WorkspaceEnvelopeResult['status']
): ReturnType<typeof buildSubAgentTaskResult>['status'] {
  switch (status) {
    case WorkspaceEnvelopeStatus.Completed:
      return 'completed'
    case WorkspaceEnvelopeStatus.Accepted:
    case WorkspaceEnvelopeStatus.Running:
      return 'running'
    case WorkspaceEnvelopeStatus.Cancelled:
      return 'aborted'
    case WorkspaceEnvelopeStatus.Failed:
    case WorkspaceEnvelopeStatus.Timeout:
    case WorkspaceEnvelopeStatus.Rejected:
      return 'failed'
  }
}

export function createWorkspaceProxyIdempotencyKey(input: DispatchAgentInput): string {
  if (!input.target?.workspace_id) return 'current-workspace'
  const title = input.description?.trim() || truncate(input.prompt.trim(), 80) || 'dispatch'
  return truncate(`${input.target.workspace_id}:${title}`, 240)
}

export function formatWorkspaceProxyResult(
  targetInstanceId: string,
  result: WorkspaceEnvelopeResult
): string {
  return formatSubAgentToolResult(
    buildSubAgentTaskResult({
      threadId: `workspace:${targetInstanceId}:${result.envelopeId}`,
      text: result.summary,
      status: mapWorkspaceEnvelopeStatus(result.status),
    })
  )
}
