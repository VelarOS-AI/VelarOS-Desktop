import { toNullable } from '@velaros-ai/core'
import type { ToolCategoryId } from '@velaros-ai/core/types'

/** 工具的展示或运行类别不同于能力集合默认类别时，由 Desktop 在组装层覆盖。 */
const ToolCategoryOverrides = new Map<string, ToolCategoryId>([
  ['get_git_commits', 'workspace-inspect'],
])

/** Desktop 工具设置页合并三个工作区子类别时使用的虚拟类别文案。 */
const DesktopWorkspaceToolCategoryPresentation = {
  id: 'workspace',
  label: 'Workspace',
  description: '工作区能力集合。',
} as const satisfies {
  id: ToolCategoryId
  label: string
  description: string
}

export function getToolCategoryOverride(toolName: string): Nullable<ToolCategoryId> {
  return toNullable(ToolCategoryOverrides.get(toolName.trim().toLowerCase()))
}

export { DesktopWorkspaceToolCategoryPresentation }
