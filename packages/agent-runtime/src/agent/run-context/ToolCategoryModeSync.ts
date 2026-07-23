import { isFunction } from '@velaros/core'
import {
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
  getToolCategoriesDisabledBySpaceSwitch,
  WorkspaceBundleMemberIds,
} from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ToolCategoryId } from '@velaros/core/types'

import type { ToolCodingSessionApi } from '../../tool-library'

const BrowserToolCategoryId: ToolCategoryId = getDefaultToolCategoriesForSpace(
  WorkspaceSpaceKind.Browser,
  { includeShared: false }
)[0]!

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
    isFunction(codingSession.disableToolCategories) &&
    isFunction(codingSession.enableToolCategories)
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

  const disabledCategories = codingSession.disableToolCategories(
    getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.Project),
    reason
  )
  const enabledCategories = codingSession.enableToolCategories(
    [
      ...new Set(
        filterToolCategoriesForSpace(categoriesToEnable, {
          activeSpace: WorkspaceSpaceKind.Project,
          hasProjectWorkspace: true,
        })
      ),
    ],
    reason
  )

  return {
    enabledCategories,
    disabledCategories,
  }
}

function enterSystemWorkspaceToolMode(
  codingSession: Partial<ToolCodingSessionApi>,
  reason: string
): ToolCategoryModeSyncResult {
  if (codingSession.enterSystemWorkspaceToolMode) return codingSession.enterSystemWorkspaceToolMode(reason)
  if (!canMutateToolCategories(codingSession)) return EmptyToolCategoryModeSyncResult

  const disabledCategories = codingSession.disableToolCategories(
    getToolCategoriesDisabledBySpaceSwitch(WorkspaceSpaceKind.System),
    reason
  )
  const enabledCategories = codingSession.enableToolCategories(
    getDefaultToolCategoriesForSpace(WorkspaceSpaceKind.System, { includeShared: false }),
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
  const categoriesToDisable = getToolCategoriesDisabledBySpaceSwitch(
    WorkspaceSpaceKind.Browser
  ).filter((categoryId) => enabledBefore.has(categoryId))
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

  const activeSpace = input.hasProjectWorkspace
    ? WorkspaceSpaceKind.Project
    : WorkspaceSpaceKind.System
  const categoriesToEnable = [
    ...getDefaultToolCategoriesForSpace(activeSpace, { includeShared: false }),
    ...filterToolCategoriesForSpace(input.suspendedCategories ?? [], {
      activeSpace,
      hasProjectWorkspace: input.hasProjectWorkspace,
    }),
  ]

  if (!input.hasProjectWorkspace) {
    const disabledCategories = codingSession.disableToolCategories(
      getToolCategoriesDisabledBySpaceSwitch(activeSpace),
      input.reason
    )
    const enabledCategories = codingSession.enableToolCategories(
      [...new Set(categoriesToEnable)],
      input.reason
    )
    return {
      enabledCategories,
      disabledCategories,
    }
  }

  return restoreProjectWorkspaceToolMode(
    codingSession,
    input.reason,
    categoriesToEnable
  )
}

export {
  BrowserToolCategoryId,
  enterBrowserToolMode,
  enterSystemWorkspaceToolMode,
  leaveBrowserToolMode,
  restoreProjectWorkspaceToolMode,
}
export type { ToolCategoryModeSyncResult }
