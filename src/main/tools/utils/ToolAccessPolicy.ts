import type { AgentRoleId, ToolCategoryId } from '@shared/types'
import { isBrowserRestrictedCategory, isWorkspaceCategory } from '../ToolCatalog'

type ToolCategoryUnavailableReason = 'browser-mode-isolation' | 'missing-workspace'
type RuntimeTargetToolCategoryUnavailableReason =
  | ToolCategoryUnavailableReason
  | 'self-iteration-target-lockdown'

interface ToolAccessRuntimeState {
  roleId: AgentRoleId
  browserModeActive: boolean
  hasWorkspaceRoot: boolean
}

interface ToolCategoryAccessDecision {
  allowed: boolean
  reason: RuntimeTargetToolCategoryUnavailableReason | null
}

const RuntimeTargetBlockedCategories = new Set<ToolCategoryId>([
  'system-control',
])

function isRuntimeTargetLockdownEnabled(): boolean {
  return (
    process.env.VELAROS_SELF_ITERATION_TARGET_LOCKDOWN === '1' ||
    process.env.VELAROS_RUNTIME_TARGET_LOCKDOWN === '1'
  )
}

function shouldIsolateBrowserMode(roleId: AgentRoleId): boolean {
  return roleId !== 'solo-agent'
}

function decideToolCategoryAccess(
  categoryId: ToolCategoryId,
  state: ToolAccessRuntimeState
): ToolCategoryAccessDecision {
  if (
    isRuntimeTargetLockdownEnabled() &&
    RuntimeTargetBlockedCategories.has(categoryId)
  ) {
    return {
      allowed: false,
      reason: 'self-iteration-target-lockdown',
    }
  }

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

function isToolCategoryAvailable(
  categoryId: ToolCategoryId,
  state: ToolAccessRuntimeState
): boolean {
  return decideToolCategoryAccess(categoryId, state).allowed
}

export { decideToolCategoryAccess, isToolCategoryAvailable, shouldIsolateBrowserMode }
export type {
  ToolAccessRuntimeState,
  ToolCategoryAccessDecision,
  RuntimeTargetToolCategoryUnavailableReason as ToolCategoryUnavailableReason,
}
