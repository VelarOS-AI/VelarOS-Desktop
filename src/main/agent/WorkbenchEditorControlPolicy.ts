import type { ToolContext } from '../tools/ToolContextTypes'

type WorkbenchEditorControlContext = Pick<ToolContext, 'agentSurfaceId' | 'codingSession'>

/** Workbench 编辑器命令的硬可见性门：surface 与用户开关缺一不可。 */
export function isWorkbenchEditorControlAvailable(
  ctx: WorkbenchEditorControlContext
): boolean {
  return (
    ctx.agentSurfaceId === 'workbench-ai' &&
    ctx.codingSession.hasPromptFeatureAccess('workbench-editor')
  )
}
