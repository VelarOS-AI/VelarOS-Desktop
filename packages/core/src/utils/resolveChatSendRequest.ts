import { DefaultRunProfileSelectionId } from '../constants/runProfiles'
import {
  assertChatPromptFeatureIds,
  resolveCodingOrchestratorMode,
  resolveRunProfileSelectionId,
  resolveWorkspaceSpaceKind,
} from '../constants/typedFieldAsserts'
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import type { ChatSendRequest, RunProfileSelectionId } from '../types'

interface ResolvedChatSendRequestOptions {
  browserControlMode: NonNullable<ChatSendRequest['browserControlMode']>
  runProfile: RunProfileSelectionId
  requestedOrchestratorMode: NonNullable<ChatSendRequest['orchestratorMode']>
  promptFeatures: NonNullable<ChatSendRequest['promptFeatures']>
  space: NonNullable<ChatSendRequest['space']>
  autoMemoryEnabled: boolean
  workspaceSandboxEnabled: boolean
  goalMode: boolean
  pureChatMode: boolean
}

interface LegacyChatSendRequestFields {
  pureChatMode?: unknown
}

function resolveRequestSpace(request: ChatSendRequest): NonNullable<ChatSendRequest['space']> {
  const legacyFields = request as ChatSendRequest & LegacyChatSendRequestFields
  const fallback = isTrue(legacyFields.pureChatMode)
    ? WorkspaceSpaceKind.System
    : WorkspaceSpaceKind.Project

  return resolveWorkspaceSpaceKind(request.space, fallback, 'ChatSendRequest.space')
}

/** 解析 chat:send 可选强类型字段：缺省走默认，存在但非法则抛 VALIDATION。 */
function resolveChatSendRequestOptions(request: ChatSendRequest): ResolvedChatSendRequestOptions {
  const space = resolveRequestSpace(request)
  const pureChatMode = space === WorkspaceSpaceKind.System

  return {
    browserControlMode: 'code-first',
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
    promptFeatures: pureChatMode
      ? []
      : assertChatPromptFeatureIds(request.promptFeatures, 'ChatSendRequest.promptFeatures'),
    space,
    autoMemoryEnabled: true,
    workspaceSandboxEnabled: true,
    goalMode: pureChatMode ? false : isTrue(request.goalMode),
    pureChatMode,
  }
}

export { resolveChatSendRequestOptions }
export type { ResolvedChatSendRequestOptions }
