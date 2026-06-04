import {
  DefaultSessionPermissionApprovalMode,
} from '../constants/config'
import { DefaultRunProfileSelectionId } from '../constants/runProfiles'
import { DefaultToolSurfaceProfileId } from '../constants/toolSurfaceProfiles'
import {
  assertChatPromptFeatureIds,
  resolveAgentExperienceMode,
  resolveBrowserControlMode,
  resolveCodingOrchestratorMode,
  resolveRunProfileSelectionId,
  resolveSessionPermissionApprovalMode,
  resolveThinkingDepth,
  resolveToolSurfaceProfileId,
} from '../constants/typedFieldAsserts'
import type { ChatSendRequest } from '../types'
import type { SystemConfig } from '../types/system'

interface ResolvedChatSendRequestOptions {
  thinkingDepth: SystemConfig['thinkingDepth']
  permissionApprovalMode: NonNullable<ChatSendRequest['permissionApprovalMode']>
  agentExperienceMode: SystemConfig['agentExperienceMode']
  browserControlMode: NonNullable<ChatSendRequest['browserControlMode']>
  toolSurfaceProfile: NonNullable<ChatSendRequest['toolSurfaceProfile']>
  runProfile: NonNullable<ChatSendRequest['runProfile']>
  requestedOrchestratorMode: NonNullable<ChatSendRequest['orchestratorMode']>
  promptFeatures: NonNullable<ChatSendRequest['promptFeatures']>
}

/** 解析 chat:send 可选强类型字段：缺省走默认，存在但非法则抛 VALIDATION。 */
function resolveChatSendRequestOptions(
  request: ChatSendRequest,
  systemConfig: Pick<SystemConfig, 'thinkingDepth' | 'agentExperienceMode'>
): ResolvedChatSendRequestOptions {
  return {
    thinkingDepth: resolveThinkingDepth(
      request.thinkingDepth,
      systemConfig.thinkingDepth,
      'ChatSendRequest.thinkingDepth'
    ),
    permissionApprovalMode: resolveSessionPermissionApprovalMode(
      request.permissionApprovalMode,
      DefaultSessionPermissionApprovalMode,
      'ChatSendRequest.permissionApprovalMode'
    ),
    agentExperienceMode: resolveAgentExperienceMode(
      request.agentExperienceMode,
      systemConfig.agentExperienceMode,
      'ChatSendRequest.agentExperienceMode'
    ),
    browserControlMode: resolveBrowserControlMode(
      request.browserControlMode,
      'code-first',
      'ChatSendRequest.browserControlMode'
    ),
    toolSurfaceProfile: resolveToolSurfaceProfileId(
      request.toolSurfaceProfile,
      DefaultToolSurfaceProfileId,
      'ChatSendRequest.toolSurfaceProfile'
    ),
    runProfile: resolveRunProfileSelectionId(
      request.runProfile,
      DefaultRunProfileSelectionId,
      'ChatSendRequest.runProfile'
    ),
    requestedOrchestratorMode: resolveCodingOrchestratorMode(
      request.orchestratorMode,
      'off',
      'ChatSendRequest.orchestratorMode'
    ),
    promptFeatures: assertChatPromptFeatureIds(
      request.promptFeatures,
      'ChatSendRequest.promptFeatures'
    ),
  }
}

export { resolveChatSendRequestOptions }
export type { ResolvedChatSendRequestOptions }
