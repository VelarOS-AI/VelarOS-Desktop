import type { ToolCategoryId } from '../types'

/** 工作区虚拟类别展开后的具体工具类别；main 和工具包共享同一份事实来源。 */
const WorkspaceBundleMemberIds: ToolCategoryId[] = [
  'workspace-inspect',
  'workspace-edit',
  'workspace-execute',
]

export { WorkspaceBundleMemberIds }
