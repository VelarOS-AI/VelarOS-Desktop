import { z } from 'zod'

import { logRuntime } from '@velaros/core/logger'
import { isArray, isObject, isPlainObject, isPresent, isString } from '@velaros/core/typeGuards'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { runWithDirectory } from './Helpers'
import type { VelaTool } from './Types'
import { asStringRecord, buildJsTsProjectProfile, detectNotablePackages, detectScriptGroups, fileExists, log, packageRunCommand, readJsonFile } from './ProjectInspect'
import type { JsonObject } from './ProjectInspect'

/** 获取当前项目类型、脚本和包管理器等基础信息。 */
const getProjectInfo: VelaTool<{ cwd?: string }> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '检查当前工作区的通用工程信息。',
    suitable: ['需要了解项目类型、标记文件、包管理器、脚本或 JS/TS 配置画像。'],
    forbidden: ['不要用它读取具体源码内容。'],
    usage: ['可传 cwd 检查 monorepo 子项目。'],
    examples: ['检查项目：get_project_info({ cwd: "packages/app" })。'],
    notes: ['返回根目录、项目类型和常用脚本摘要。'],
  }),
  schema: z.object({
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 项目信息按 cwd 视角检测，可用于 monorepo 子项目。
    return runWithDirectory(ctx, cwd, async () => {
      const info = await ctx.workspace.getProjectInfo()
      return {
        ...info,
        rootPath: ctx.workspace.getRootPath(),
        jsTs: await buildJsTsProjectProfile(ctx, info.packageManager),
      }
    })
  },
}

/** 项目检查类工具出口。 */
const codingProjectInspectTools = {
  get_project_info: getProjectInfo,
}
export { codingProjectInspectTools }
