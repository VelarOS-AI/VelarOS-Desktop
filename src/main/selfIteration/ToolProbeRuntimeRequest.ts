import type { ModelMessage } from 'ai'

import type {
  SelfIterationRuntimeOrchestratorPhase,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SessionPermissionApprovalMode,
} from '@shared/types'

function normalizeProbeArgs(value: LooseOptional<Record<string, any>>): Record<string, any> {
  return isPlainObject(value) ? value : {}
}

function normalizeOrchestratorPhase(
  value: LooseOptional<SelfIterationRuntimeOrchestratorPhase>
): SelfIterationRuntimeOrchestratorPhase {
  return value === 'Replay' || value === 'Mutate' || value === 'Verify' || value === 'Synthesis'
    ? value
    : 'Discovery'
}

function shouldUseOrchestrator(
  profile: LooseOptional<SelfIterationSupervisorProbeToolRequest['executionProfile']>
): boolean {
  return profile?.agentMode === 'team' || profile?.orchestratorMode === 'on'
}

function normalizeRuntimeMessages(
  request: SelfIterationSupervisorRuntimeContextRequest
): ModelMessage[] {
  const messages = request.messages
  if (hasArrayItems(messages)) {
    return messages
      .map((message): Nullable<ModelMessage> => {
        if (!isPlainObject(message)) {
          return null
        }
        const role = message.role
        if (role !== 'system' && role !== 'user' && role !== 'assistant' && role !== 'tool') {
          return null
        }
        return {
          role,
          content: message.content as ModelMessage['content'],
        } as ModelMessage
      })
      .filter((message): message is ModelMessage => !!message)
  }

  return [
    {
      role: 'user',
      content: request.message?.trim() || '请基于当前任务上下文分析并执行下一步。',
    },
  ]
}

function resolvePermissionApprovalMode(
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
): SessionPermissionApprovalMode {
  return request.permissionProfile?.approvalMode === 'full-access' ? 'full-access' : 'low-risk'
}

export {
  normalizeOrchestratorPhase,
  normalizeProbeArgs,
  normalizeRuntimeMessages,
  resolvePermissionApprovalMode,
  shouldUseOrchestrator,
}
