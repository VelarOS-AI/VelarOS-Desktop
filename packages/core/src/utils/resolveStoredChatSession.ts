import {
  DefaultSessionAutoMemoryEnabled,
  DefaultSessionPermissionApprovalMode,
  DefaultSessionWebSearchEnabled,
} from '../constants/config'
import { DefaultRunProfileSelectionId } from '../constants/runProfiles'
import {
  resolveRunProfileSelectionId,
  resolveSessionPermissionApprovalMode,
  resolveStoredChatSessionKind,
} from '../constants/typedFieldAsserts'
import { AppError } from '../error'
import type { StoredChatSession } from '../types'

function resolveStoredAutoMemoryEnabled(value: unknown): boolean {
  if (!isPresent(value)) return DefaultSessionAutoMemoryEnabled

  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `无效的 StoredChatSession.autoMemoryEnabled：${String(value)}`)
  }

  return value
}

function resolveStoredGoalMode(value: unknown): boolean {
  if (!isPresent(value)) return false

  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `无效的 StoredChatSession.goalMode：${String(value)}`)
  }

  return value
}

function resolveStoredPureChatMode(value: unknown): boolean {
  if (!isPresent(value)) return false

  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `无效的 StoredChatSession.pureChatMode：${String(value)}`)
  }

  return value
}

function resolveStoredWorkspaceSandboxEnabled(value: unknown): boolean {
  if (!isPresent(value)) return false

  if (!isBoolean(value)) {
    throw new AppError(
      'VALIDATION',
      `无效的 StoredChatSession.workspaceSandboxEnabled：${String(value)}`
    )
  }

  return value
}

function resolveStoredWebSearchEnabled(value: unknown): boolean {
  if (!isPresent(value)) return DefaultSessionWebSearchEnabled

  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `无效的 StoredChatSession.webSearchEnabled：${String(value)}`)
  }

  return value
}

/** 从磁盘 JSON 恢复 session 级强类型字段：缺省用默认，存在但非法则抛 VALIDATION。 */
function resolveStoredChatSessionFields(stored: Partial<StoredChatSession>) {
  return {
    kind: resolveStoredChatSessionKind(stored.kind, 'chat', 'StoredChatSession.kind'),
    autoMemoryEnabled: resolveStoredAutoMemoryEnabled(stored.autoMemoryEnabled),
    goalMode: resolveStoredGoalMode(stored.goalMode),
    pureChatMode: resolveStoredPureChatMode(stored.pureChatMode),
    workspaceSandboxEnabled: resolveStoredWorkspaceSandboxEnabled(stored.workspaceSandboxEnabled),
    webSearchEnabled: resolveStoredWebSearchEnabled(stored.webSearchEnabled),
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
