import {
  BrowserRestrictedToolCategories,
  isWorkspaceCategory,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolCategories'
import type { ToolCategoryId } from '@velaros/core/types'

import type { ToolCodingSessionApi } from '../../tools/ToolTypes'

const BrowserToolCategoryId: ToolCategoryId = 'browser'

interface ToolCategoryModeSyncResult {
  enabledCategories: ToolCategoryId[]
  disabledCategories: ToolCategoryId[]
}

const EmptyToolCategoryModeSyncResult: ToolCategoryModeSyncResult = {
  enabledCategories: [],
  disabledCategories: [],
}

function canMutateToolCategories(
  codingSession: Partial<ToolCodingSessionApi>
): codingSession is Pick<ToolCodingSessionApi, 'disableToolCategories' | 'enableToolCategories'> &
  Partial<ToolCodingSessionApi> {
  return (
    typeof codingSession.disableToolCategories === 'function' &&
    typeof codingSession.enableToolCategories === 'function'
  )
}

function restoreProjectWorkspaceToolMode(
  codingSession: Partial<ToolCodingSessionApi>,
  reason: string,
  categoriesToEnable: readonly ToolCategoryId[] = WorkspaceBundleMemberIds
): ToolCategoryModeSyncResult {
  if (
    codingSession.enterProjectWorkspaceToolMode &&
    categoriesToEnable === WorkspaceBundleMemberIds
  ) return codingSession.enterProjectWorkspaceToolMode(reason)
  if (!canMutateToolCategories(codingSession)) return EmptyToolCategoryModeSyncResult

  const disabledCategories = codingSession.disableToolCategories([BrowserToolCategoryId], reason)
  const enabledCategories = codingSession.enableToolCategories(
    [...new Set(categoriesToEnable)],
    reason
  )

  return {
    enabledCategories,
    disabledCategories,
  }
}

function enterBrowserToolMode(
  codingSession: Partial<ToolCodingSessionApi>,
  reason: string
): ToolCategoryModeSyncResult {
  if (codingSession.enterBrowserToolMode) return codingSession.enterBrowserToolMode(reason)
  if (!canMutateToolCategories(codingSession)) return EmptyToolCategoryModeSyncResult

  const enabledBefore = new Set(codingSession.getEnabledToolCategories?.() ?? [])
  const categoriesToDisable = BrowserRestrictedToolCategories.filter((categoryId) =>
    enabledBefore.has(categoryId)
  )
  const enabledCategories = codingSession.enableToolCategories([BrowserToolCategoryId], reason)
  const disabledCategories = codingSession.disableToolCategories(categoriesToDisable, reason)

  return {
    enabledCategories,
    disabledCategories,
  }
}

function leaveBrowserToolMode(
  codingSession: Partial<ToolCodingSessionApi>,
  input: {
    hasProjectWorkspace: boolean
    reason: string
    suspendedCategories?: readonly ToolCategoryId[]
  }
): ToolCategoryModeSyncResult {
  if (codingSession.leaveBrowserToolMode && !input.suspendedCategories) return codingSession.leaveBrowserToolMode(input.hasProjectWorkspace, input.reason)
  if (!canMutateToolCategories(codingSession)) return EmptyToolCategoryModeSyncResult

  const categoriesToEnable = input.hasProjectWorkspace
    ? [...WorkspaceBundleMemberIds, ...(input.suspendedCategories ?? [])]
    : (input.suspendedCategories ?? []).filter((categoryId) => !isWorkspaceCategory(categoryId))

  return restoreProjectWorkspaceToolMode(
    codingSession,
    input.reason,
    categoriesToEnable
  )
}

export {
  BrowserToolCategoryId,
  enterBrowserToolMode,
  leaveBrowserToolMode,
  restoreProjectWorkspaceToolMode,
}
export type { ToolCategoryModeSyncResult }
