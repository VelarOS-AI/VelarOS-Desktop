import {
  resolveStoredChatSessionKind,
  resolveWorkspaceSpaceKind,
} from '../constants/typedFieldAsserts'
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import { AppError } from '../error'
import type { StoredChatSession } from '../types'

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

/** 从磁盘 JSON 恢复 session 级强类型字段：缺省用默认，存在但非法则抛 VALIDATION。 */
function resolveStoredChatSessionFields(stored: Partial<StoredChatSession>) {
  const legacyPureChatMode = resolveStoredPureChatMode(stored.pureChatMode)
  const space = resolveWorkspaceSpaceKind(
    stored.space,
    legacyPureChatMode ? WorkspaceSpaceKind.System : WorkspaceSpaceKind.Project,
    'StoredChatSession.space'
  )
  const pureChatMode = space === WorkspaceSpaceKind.System

  return {
    kind: resolveStoredChatSessionKind(stored.kind, 'chat', 'StoredChatSession.kind'),
    goalMode: pureChatMode ? false : resolveStoredGoalMode(stored.goalMode),
    space,
    pureChatMode,
  }
}

export { resolveStoredChatSessionFields }
