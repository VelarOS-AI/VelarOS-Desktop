import {
  isBrowserRestrictedCategory,
  isWorkspaceCategory,
} from '@velaros/core/constants/toolCategories'
import type { AgentRoleId, ToolCategoryId } from '@velaros/core/types'

/** 类别不可用的业务原因，供 UI/日志解释为什么工具被隐藏。 */
type ToolCategoryUnavailableReason = 'browser-mode-isolation' | 'missing-workspace'

/** 进行类别可用性判断所需的最小运行时状态。 */
interface ToolAccessRuntimeState {
  /** 当前 Agent 角色；保留在输入中用于日志/未来细分，但 browser 隔离默认不按角色放宽。 */
  roleId: AgentRoleId
  /** 当前是否处于 browser site 模式。 */
  browserModeActive: boolean
  /** 当前 session 是否已有工作区 root。 */
  hasWorkspaceRoot: boolean
}

/** 类别访问决策结果。 */
interface ToolCategoryAccessDecision {
  allowed: boolean
  reason: Nullable<ToolCategoryUnavailableReason>
}

/** 进入 browser 模式时隔离本地系统和普通工作区工具，避免网页任务误触本机能力。 */
function shouldIsolateBrowserMode(_roleId: AgentRoleId): boolean {
  return true
}

/**
 * 判断工具类别当前是否可用。
 *
 * 顺序很重要：先做 browser 隔离，再处理工作区 root 缺失。
 */
function decideToolCategoryAccess(
  categoryId: ToolCategoryId,
  state: ToolAccessRuntimeState
): ToolCategoryAccessDecision {
  const isWorkspaceRuntimeCategory = categoryId === 'workspace' || isWorkspaceCategory(categoryId)
  const isBrowserRestrictedRuntimeCategory =
    categoryId === 'workspace' || isBrowserRestrictedCategory(categoryId)

  // Browser site 模式只允许网页相关能力，降低网页任务误触本地工作区的风险。
  if (
    state.browserModeActive &&
    shouldIsolateBrowserMode(state.roleId) &&
    isBrowserRestrictedRuntimeCategory
  ) {
    return {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  }

  // 没有工作区 root 时，工作区读写/执行类工具没有安全边界，直接隐藏。
  if (!state.hasWorkspaceRoot && isWorkspaceRuntimeCategory) {
    return {
      allowed: false,
      reason: 'missing-workspace',
    }
  }

  return {
    allowed: true,
    reason: null,
  }
}

/** 只关心布尔结果的便捷封装。 */
function isToolCategoryAvailable(
  categoryId: ToolCategoryId,
  state: ToolAccessRuntimeState
): boolean {
  return decideToolCategoryAccess(categoryId, state).allowed
}

export { decideToolCategoryAccess, isToolCategoryAvailable, shouldIsolateBrowserMode }
export type { ToolAccessRuntimeState, ToolCategoryAccessDecision, ToolCategoryUnavailableReason }
