import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import { runWithDirectory } from './CodingToolHelpers'

/** 获取当前项目类型、脚本和包管理器等基础信息。 */
const getProjectInfo: VelaTool<{ cwd?: string }> = {
  description:
    '检查当前工作区的通用工程信息。' +
    '会返回根目录、检测到的项目类型与标记文件，并在适用时补充包管理器、包名和脚本。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 项目信息按 cwd 视角检测，可用于 monorepo 子项目。
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getProjectInfo())
  },
}


/** 项目检查类工具出口。 */
const codingProjectInspectTools = {
  get_project_info: getProjectInfo,
}

export { codingProjectInspectTools }
