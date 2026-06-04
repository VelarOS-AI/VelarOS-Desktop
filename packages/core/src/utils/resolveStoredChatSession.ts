import { AppError } from '../error'
import {
  DefaultSessionAutoMemoryEnabled,
  DefaultSessionPermissionApprovalMode,
  DefaultSystemConfig,
} from '../constants/config'
import { DefaultRunProfileSelectionId } from '../constants/runProfiles'
import { DefaultToolSurfaceProfileId } from '../constants/toolSurfaceProfiles'
import type { StoredChatSession } from '../types'
import {
  resolveAgentExperienceMode,
  resolveRunProfileSelectionId,
  resolveSessionPermissionApprovalMode,
  resolveStoredChatSessionKind,
  resolveThinkingDepth,
  resolveToolSurfaceProfileId,
} from '../constants/typedFieldAsserts'

function resolveStoredAutoMemoryEnabled(value: unknown): boolean {
  if (value === undefined || value === null) {
    return DefaultSessionAutoMemoryEnabled
  }

  if (typeof value !== 'boolean') {
    throw new AppError('VALIDATION', `无效的 StoredChatSession.autoMemoryEnabled：${String(value)}`)
  }

  return value
}

/** 从磁盘 JSON 恢复 session 级强类型字段：缺省用默认，存在但非法则抛 VALIDATION。 */
function resolveStoredChatSessionFields(stored: Partial<StoredChatSession>) {
  return {
    kind: resolveStoredChatSessionKind(stored.kind, 'chat', 'StoredChatSession.kind'),
    agentExperienceMode: resolveAgentExperienceMode(
      stored.agentExperienceMode,
      DefaultSystemConfig.agentExperienceMode,
      'StoredChatSession.agentExperienceMode'
    ),
    thinkingDepth: resolveThinkingDepth(
      stored.thinkingDepth,
      DefaultSystemConfig.thinkingDepth,
      'StoredChatSession.thinkingDepth'
    ),
    autoMemoryEnabled: resolveStoredAutoMemoryEnabled(stored.autoMemoryEnabled),
    toolSurfaceProfile: resolveToolSurfaceProfileId(
      stored.toolSurfaceProfile,
      DefaultToolSurfaceProfileId,
      'StoredChatSession.toolSurfaceProfile'
    ),
    runProfile: resolveRunProfileSelectionId(
      stored.runProfile,
      DefaultRunProfileSelectionId,
      'StoredChatSession.runProfile'
    ),
    permissionApprovalMode: resolveSessionPermissionApprovalMode(
      stored.permissionApprovalMode,
      DefaultSessionPermissionApprovalMode,
      'StoredChatSession.permissionApprovalMode'
    ),
  }
}

export { resolveStoredChatSessionFields }
