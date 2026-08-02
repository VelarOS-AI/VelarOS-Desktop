import { isCanonicalToolId } from '@velaros-ai/core/tool-contract'

import type { ConfigMigration } from './MigrationTypes'

/**
 * 004 —— 工具 identity clean break 不猜旧名映射；发现旧式禁用项时冻结工具面，等待用户复核。
 * 原数组完整保留，既不丢用户意图，也不把未知旧名误当成当前工具后静默放宽权限。
 */
export const ToolPermissionReviewMigration: ConfigMigration = {
  version: 4,
  name: 'tool_permission_review',
  migrate: (store) => {
    const disabledToolNames = store.system?.disabledToolNames ?? []
    const hasLegacyToolNames = disabledToolNames.some(
      (toolName) => typeof toolName === 'string' && !isCanonicalToolId(toolName.trim())
    )
    if (!hasLegacyToolNames) return store

    return {
      ...store,
      system: {
        ...store.system,
        toolPermissionReviewRequired: true,
      },
    }
  },
}
