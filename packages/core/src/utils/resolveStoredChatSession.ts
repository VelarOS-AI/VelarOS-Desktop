import { normalizePromptFeatures } from '../constants/promptFeatures'
import {
  resolveStoredChatSessionKind,
  resolveWorkspaceSpaceKind,
} from '../constants/typedFieldAsserts'
import { WorkspaceSpaceKind } from '../constants/workspaceSpaces'
import { AppError } from '../error'
import { isArray, isBoolean, isPresent, isString } from '../typeGuards.js'
import type { ChatPromptFeatureId, StoredChatSession } from '../types'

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

// 宽松恢复：feature 清单会随版本演进，磁盘里出现未知 id（升级/降级跨版本）时静默剔除
// 而不是抛错锁死会话加载；非数组一律当作未设置。
function resolveStoredPromptFeatures(value: unknown): ChatPromptFeatureId[] {
  if (!isArray(value)) return []

  return normalizePromptFeatures(value.filter(isString) as ChatPromptFeatureId[])
}

/** 从磁盘 JSON 恢复 session 级强类型字段：缺省用默认，存在但非法则抛 VALIDATION。 */
function resolveStoredChatSessionFields(stored: Partial<StoredChatSession>) {
  const storedPureChatMode = resolveStoredPureChatMode(stored.pureChatMode)
  const rawSpace = (stored as { space?: unknown }).space
  // 短暂开发版本曾把官网对话错误建成第四种资源空间；恢复时迁移为系统工作区。
  const space =
    rawSpace === 'web-conversation'
      ? WorkspaceSpaceKind.System
      : resolveWorkspaceSpaceKind(
          rawSpace,
          // 仅当缺 space 字段时，才用历史 pureChatMode 反推默认 space（兼容旧盘）。
          storedPureChatMode ? WorkspaceSpaceKind.System : WorkspaceSpaceKind.Project,
          'StoredChatSession.space'
        )
  // pureChatMode 与 space 解耦：直接用存储值，不再由 space===System 覆盖。
  const pureChatMode = storedPureChatMode

  return {
    kind: resolveStoredChatSessionKind(stored.kind, 'chat', 'StoredChatSession.kind'),
    goalMode: pureChatMode ? false : resolveStoredGoalMode(stored.goalMode),
    promptFeatures: pureChatMode ? [] : resolveStoredPromptFeatures(stored.promptFeatures),
    space,
    pureChatMode,
  }
}

export { resolveStoredChatSessionFields }
