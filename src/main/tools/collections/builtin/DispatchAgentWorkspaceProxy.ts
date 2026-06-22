import {
  buildSubAgentTaskResult,
  formatSubAgentToolResult,
  type WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatus,
} from '@velaros/agent-runtime'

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
  if (!input.target || input.target.kind === 'system' || !input.target.workspace_id)
    return 'current-workspace'
  const title = input.description?.trim() || input.prompt.trim().truncate(80) || 'dispatch'
  return `${input.target.workspace_id}:${title}`.truncate(240)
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
