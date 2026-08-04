import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

/** Desktop 工具设置页合并三个工作区子类别时使用的虚拟类别文案。 */
const DesktopProjectToolCategoryPresentation = {
  id: 'project',
  label: 'Project',
  description: '项目能力集合。',
} as const satisfies {
  id: ToolCategoryId
  label: string
  description: string
}

export { DesktopProjectToolCategoryPresentation }
