import { z } from 'zod'

import { getToolSpaceCategoriesByScope } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'

import { defineVelaTool } from '../../ToolTypes'

const workspaceSpaceSchema = z.enum([
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Browser,
])

const workbenchSwitchWorkspace = defineVelaTool<{
  space: z.infer<typeof workspaceSpaceSchema>
  url?: string
}>({
  name: 'workbench_switch_workspace',
  role: 'control',
  category: 'general',
  summary: '切换 Workbench Agent 当前唯一的项目、系统或浏览器工作区身份。',
  suitable: [
    '完成代码修改后，需要进入浏览器打开本地页面调试。',
    '项目任务中需要临时使用系统环境、应用或系统文件能力。',
    '完成跨空间步骤后，需要切回项目继续读写和验证代码。',
  ],
  forbidden: [
    '不要把多个空间的工具混在同一身份里；切换后只使用新空间工具。',
    '不要用它派发子 Agent；Workbench 不提供子 Agent 派发。',
  ],
  protocol: [
    '每次 Workbench 执行默认从 project 开始；space=system/project 不需要额外参数。',
    'space=browser 时优先复用当前受控页面；尚无页面时必须传 url。',
    '切换在本次执行内立即生效，下一轮模型只会看到新身份对应的互斥工具集合。',
  ],
  usage: ['传 space；首次进入 browser 时同时传 url。'],
  examples: [
    { space: WorkspaceSpaceKind.Browser, url: 'http://localhost:3000' },
    { space: WorkspaceSpaceKind.System },
    { space: WorkspaceSpaceKind.Project },
  ],
  notes: [
    '浏览器页面会连接到 Workbench 编辑区的正式受控浏览器标签。',
    '切换不会改写 Workbench 项目会话的持久绑定。',
  ],
  schema: z.object({
    space: workspaceSpaceSchema.describe('目标工作区身份。'),
    url: z.string().min(1).optional().describe('首次进入 browser 时要打开的 URL。'),
  }),
  permissions: [],
  isAvailable: (ctx) => ctx.agentSurfaceId === 'workbench-ai',
  isConcurrencySafe: () => false,
  execute: async ({ space, url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const reason = `Workbench 主 Agent 切换到 ${space} 工作区身份`

    if (space === WorkspaceSpaceKind.Project) {
      ctx.codingSession.enterProjectWorkspaceToolMode?.(reason)
      ctx.codingSession.enableToolCategories(
        getToolSpaceCategoriesByScope('project'),
        `${reason}，开放项目空间完整能力`
      )
      return {
        activeSpace: space,
        enabledCategories: ctx.codingSession.getEnabledToolCategories(),
        message: '已切回项目工作区身份；后续只暴露项目空间工具。',
      }
    }

    if (space === WorkspaceSpaceKind.System) {
      ctx.codingSession.enterSystemWorkspaceToolMode?.(reason)
      ctx.codingSession.enableToolCategories(
        getToolSpaceCategoriesByScope('system'),
        `${reason}，开放系统空间完整能力`
      )
      return {
        activeSpace: space,
        enabledCategories: ctx.codingSession.getEnabledToolCategories(),
        message: '已切换到系统工作区身份；后续只暴露系统空间工具。',
      }
    }

    const currentContext = ctx.browser.getContext()
    const targetUrl = url?.trim() || currentContext?.url
    if (!targetUrl) {
      throw new AppError(
        'VALIDATION',
        '首次切换到浏览器工作区时必须提供 url；已有受控页面时可以省略。'
      )
    }

    // 与 enter_browser_site 保持同一生命周期：先提交 context，tool-result effects
    // 通知 renderer 刷新并挂载 BrowserWorkspaceStage；不能在 UI webContents 尚未 attach
    // 时同步 showPage，否则会形成等待页面挂载的循环。
    const browserContext = await ctx.browser.enterSite(targetUrl)

    return {
      activeSpace: space,
      browserContext,
      enabledCategories: ctx.codingSession.getEnabledToolCategories(),
      message: '已切换到浏览器工作区身份；受控页面将在 Workbench 编辑区连接。',
    }
  },
})

const workbenchWorkspaceTools = {
  workbench_switch_workspace: workbenchSwitchWorkspace,
}

export { workbenchWorkspaceTools }
