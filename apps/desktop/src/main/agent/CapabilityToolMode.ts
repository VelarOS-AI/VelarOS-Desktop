import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import {
  resolveWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'
import {
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
} from '@shared/capabilities/DesktopToolSpacePolicy'

interface CapabilityToolModeSession {
  getActiveCapabilityScope: () => string
  getEnabledToolCategories: () => ToolCategoryId[]
  enableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
  disableToolCategories: (categories: ToolCategoryId[], reason?: string) => ToolCategoryId[]
}

interface SynchronizeCapabilityToolModeInput {
  hasProjectWorkspace: boolean
  reason: string
}

interface CapabilityToolModeSyncResult {
  scope: WorkspaceSpaceKind
  enabledCategories: ToolCategoryId[]
  disabledCategories: ToolCategoryId[]
}

/**
 * Aligns tool-category residency with Kernel's opaque active capability scope.
 *
 * Kernel owns only the generic scope identifier and category tracker. Desktop
 * interprets that identifier through its product policy and injects the
 * resulting category changes. Browser and Workspace semantics therefore stay
 * outside Agent Runtime.
 */
export function synchronizeActiveCapabilityToolMode(
  codingSession: CapabilityToolModeSession,
  input: SynchronizeCapabilityToolModeInput
): CapabilityToolModeSyncResult {
  const scope = resolveWorkspaceSpaceKind(codingSession.getActiveCapabilityScope())
  const enabledBefore = codingSession.getEnabledToolCategories()
  const allowedEnabledCategories = new Set(
    filterToolCategoriesForSpace(enabledBefore, {
      activeSpace: scope,
      hasProjectWorkspace: input.hasProjectWorkspace,
    })
  )
  const categoriesToDisable = enabledBefore.filter(
    (categoryId) => !allowedEnabledCategories.has(categoryId)
  )
  const categoriesToEnable = filterToolCategoriesForSpace(
    getDefaultToolCategoriesForSpace(scope, {
      includeShared: false,
    }),
    {
      activeSpace: scope,
      hasProjectWorkspace: input.hasProjectWorkspace,
    }
  )

  return {
    scope,
    enabledCategories: codingSession.enableToolCategories(categoriesToEnable, input.reason),
    disabledCategories: codingSession.disableToolCategories(categoriesToDisable, input.reason),
  }
}

export type { CapabilityToolModeSession, CapabilityToolModeSyncResult }
