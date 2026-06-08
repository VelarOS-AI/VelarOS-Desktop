import {
  DefaultSessionPermissionApprovalMode,
} from '../constants/config'
import { DefaultRunProfileSelectionId } from '../constants/runProfiles'
import {
  assertChatPromptFeatureIds,
  resolveBrowserControlMode,
  resolveCodingOrchestratorMode,
  resolveRunProfileSelectionId,
  resolveSessionPermissionApprovalMode,
} from '../constants/typedFieldAsserts'
import type { ChatSendRequest } from '../types'

interface ResolvedChatSendRequestOptions {
  permissionApprovalMode: NonNullable<ChatSendRequest['permissionApprovalMode']>
  browserControlMode: NonNullable<ChatSendRequest['browserControlMode']>
  runProfile: NonNullable<ChatSendRequest['runProfile']>
  requestedOrchestratorMode: NonNullable<ChatSendRequest['orchestratorMode']>
  promptFeatures: NonNullable<ChatSendRequest['promptFeatures']>
  workspaceSandboxEnabled: boolean
  webSearchEnabled: boolean
  goalMode: boolean
  pureChatMode: boolean
}

/** 解析 chat:send 可选强类型字段：缺省走默认，存在但非法则抛 VALIDATION。 */
function resolveChatSendRequestOptions(request: ChatSendRequest): ResolvedChatSendRequestOptions {
  return {
    permissionApprovalMode: resolveSessionPermissionApprovalMode(
      request.permissionApprovalMode,
      DefaultSessionPermissionApprovalMode,
      'ChatSendRequest.permissionApprovalMode'
    ),
    browserControlMode: resolveBrowserControlMode(
      request.browserControlMode,
      'code-first',
      'ChatSendRequest.browserControlMode'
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
    workspaceSandboxEnabled: isTrue(request.workspaceSandboxEnabled),
    webSearchEnabled: request.webSearchEnabled !== false,
    goalMode: isTrue(request.goalMode),
    pureChatMode: isTrue(request.pureChatMode),
  }
}

export { resolveChatSendRequestOptions }
export type { ResolvedChatSendRequestOptions }
