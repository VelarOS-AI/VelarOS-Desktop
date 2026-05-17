import type { AgentRoleId, ToolCategoryId } from '@velaros/core/types'

import { isBrowserRestrictedCategory, isWorkspaceCategory } from './catalog'

/** 类别不可用的业务原因，供 UI/日志解释为什么工具被隐藏。 */
type ToolCategoryUnavailableReason = 'browser-mode-isolation' | 'missing-workspace'
type RuntimeTargetToolCategoryUnavailableReason =
  | ToolCategoryUnavailableReason
  | 'self-iteration-target-lockdown'

/** 进行类别可用性判断所需的最小运行时状态。 */
interface ToolAccessRuntimeState {
  /** 当前 Agent 角色；Browser 隔离规则对 solo-agent 更宽松。 */
  roleId: AgentRoleId
  /** 当前是否处于 browser site 模式。 */
  browserModeActive: boolean
  /** 当前 session 是否已有工作区 root。 */
  hasWorkspaceRoot: boolean
}

/** 类别访问决策结果。 */
interface ToolCategoryAccessDecision {
  allowed: boolean
  reason: Nullable<RuntimeTargetToolCategoryUnavailableReason>
}

/** 自迭代 target 进程里强制禁用的高风险类别。 */
const RuntimeTargetBlockedCategories = new Set<ToolCategoryId>(['system-control'])

/** 运行时 target 锁定由环境变量控制，便于外部启动器启用隔离。 */
function isRuntimeTargetLockdownEnabled(): boolean {
  return (
    process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN === '1' ||
    process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN === '1'
  )
}

/** Team/专职角色进入 browser 模式时隔离本地系统；solo-agent 保留完整手动控制。 */
function shouldIsolateBrowserMode(roleId: AgentRoleId): boolean {
  return roleId !== 'solo-agent'
}

/**
 * 判断工具类别当前是否可用。
 *
 * 顺序很重要：target 锁定优先级最高，其次是 browser 隔离，最后才是工作区 root 缺失。
 */
function decideToolCategoryAccess(
  categoryId: ToolCategoryId,
  state: ToolAccessRuntimeState
): ToolCategoryAccessDecision {
  // 自迭代目标进程不能再执行系统控制，避免测试对象反向修改宿主环境。
  if (isRuntimeTargetLockdownEnabled() && RuntimeTargetBlockedCategories.has(categoryId)) {
    return {
      allowed: false,
      reason: 'self-iteration-target-lockdown',
    }
  }

  // Browser site 模式只允许网页相关能力，降低网页任务误触本地工作区的风险。
  if (
    state.browserModeActive &&
    shouldIsolateBrowserMode(state.roleId) &&
    isBrowserRestrictedCategory(categoryId)
  ) {
    return {
      allowed: false,
      reason: 'browser-mode-isolation',
    }
  }

  // 没有工作区 root 时，工作区读写/执行类工具没有安全边界，直接隐藏。
  if (!state.hasWorkspaceRoot && isWorkspaceCategory(categoryId)) {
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
export type {
  RuntimeTargetToolCategoryUnavailableReason,
  ToolAccessRuntimeState,
  ToolCategoryAccessDecision,
  RuntimeTargetToolCategoryUnavailableReason as ToolCategoryUnavailableReason,
}
