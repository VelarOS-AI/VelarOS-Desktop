import { z } from 'zod'

import { isEmpty } from '@velaros/core'
import { getToolSpaceCategoriesByScope } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
import type { WorkbenchEditorCommand } from '@velaros/core/types'

import { isWorkbenchEditorControlAvailable } from '../../../agent/WorkbenchEditorControlPolicy'
import { workbenchEditorCommandBridge } from '../../../workspace/workbench/EditorCommandBridge'
import type { ToolContext } from '../../ToolContextTypes'
import { defineVelaTool } from '../../ToolTypes'

const workspaceSpaceSchema = z.enum([
  WorkspaceSpaceKind.Project,
  WorkspaceSpaceKind.System,
  WorkspaceSpaceKind.Browser,
])

const workbenchEditorNavigationCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('search'), query: z.string().min(1) }),
  z.object({
    action: z.literal('open'),
    path: z.string().min(1),
    line: z.number().int().positive().optional(),
    column: z.number().int().positive().optional(),
  }),
  z.object({ action: z.literal('reveal'), path: z.string().min(1) }),
  z.object({ action: z.literal('close'), path: z.string().min(1) }),
  z.object({ action: z.literal('refresh') }),
])

const workbenchEditorMutationCommandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('move'),
    fromPath: z.string().min(1),
    toPath: z.string().min(1),
  }),
  z.object({ action: z.literal('delete'), path: z.string().min(1) }),
  z.object({
    action: z.literal('write'),
    path: z.string().min(1),
    content: z.string(),
  }),
  z.object({
    action: z.literal('replace'),
    path: z.string().min(1),
    oldText: z.string().min(1),
    newText: z.string(),
    replaceAll: z.boolean().optional().default(false),
  }),
])

async function executeWorkbenchEditorCommand(
  command: WorkbenchEditorCommand,
  ctx: ToolContext
) {
  ctx.abortSignal.throwIfAborted()
  const projectRoot = ctx.workspace.getRootPath()
  const result = await workbenchEditorCommandBridge.execute({
    windowId: ctx.windowId,
    sessionId: ctx.sessionId,
    projectRoot,
    command,
  })
  const changedFiles =
    command.action === 'move'
      ? [command.fromPath, command.toPath]
      : command.action === 'delete'
        ? [command.path]
        : command.action === 'write' || command.action === 'replace'
          ? [command.path]
        : []
  return {
    action: command.action,
    synchronized: true,
    projectRoot,
    changed: !isEmpty(changedFiles),
    changedFiles,
    message: result.message,
    ...result.data,
  }
}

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
    '不要在 System 或 Browser 身份派发子 Agent；需要跨项目时先切回 Project。',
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
    'dispatch_agent 只在 Project 身份可见，可把任务发往其他已登记项目。',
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

    // 空间可组装（宪章 §2）：按目标空间的工具 scope 进入对应工具模式（该 scope 同时喂给
    // getToolSpaceCategoriesByScope），读 descriptor.toolScope 而非按枚举硬分派。逐字节等价。
    const targetToolScope = getSpaceDescriptor(space).toolScope

    if (targetToolScope === 'project') {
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

    if (targetToolScope === 'system') {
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

const workbenchEditor = defineVelaTool<z.infer<typeof workbenchEditorNavigationCommandSchema>>({
  name: 'workbench_editor',
  role: 'inspect',
  category: 'general',
  summary: '操控当前 Workbench 编辑器界面：搜索、打开定位、在文件树中显示、关闭或刷新。',
  suitable: [
    '用户希望在 Workbench 界面里看到 AI 找到或正在处理的文件。',
    '需要打开指定文件并定位到行列，或把路径显示到文件树中。',
  ],
  forbidden: [
    '只在用户通过 + 菜单开启“AI 操控编辑器”后使用。',
    '不要用它读取文件正文；正文理解继续使用工作区读取工具。',
  ],
  protocol: [
    '命令会发送给当前 Workbench 窗口，并等待界面完成回执后才返回。',
    'path 使用相对当前项目根目录的路径；行列从 1 开始。',
  ],
  usage: ['传 action 以及该动作需要的 query/path/line/column。'],
  examples: [
    { action: 'search', query: 'WorkbenchChatPanel' },
    { action: 'open', path: 'src/app.ts', line: 24, column: 3 },
    { action: 'reveal', path: 'src/features' },
    { action: 'refresh' },
  ],
  notes: ['搜索会在左侧项目面板显示结果；打开和定位会同步编辑器标签、文件树选中与光标。'],
  schema: workbenchEditorNavigationCommandSchema,
  permissions: ['fs:read'],
  isAvailable: isWorkbenchEditorControlAvailable,
  isConcurrencySafe: () => false,
  execute: executeWorkbenchEditorCommand,
})

const workbenchEditorFiles = defineVelaTool<z.infer<typeof workbenchEditorMutationCommandSchema>>({
  name: 'workbench_editor_files',
  role: 'edit',
  category: 'general',
  summary: '通过当前 Workbench 编辑器可视化写代码、精确替换、移动或安全删除项目文件，并同步界面。',
  suitable: [
    '用户希望 AI 移动、重命名或删除 Workbench 文件树中的项目条目。',
    '文件操作完成后必须让打开标签、选中路径和文件树保持一致。',
    '修改现有代码时，希望用户在编辑器中看到自动删除、输入和保存过程。',
  ],
  forbidden: [
    '只在用户通过 + 菜单开启“AI 操控编辑器”后使用。',
    '不要覆盖已存在的目标；不要删除项目根目录或非空目录。',
    '存在未保存编辑器内容时不要绕过 Workbench 的保护。',
  ],
  protocol: [
    'move 传完整 fromPath/toPath；delete 传 path。路径均相对当前项目根目录。',
    '现有文件整体改写用 write；局部修改优先用 replace(oldText/newText)，避免无必要的整文件回放。',
    '删除复用 Workbench 可撤销删除机制；界面执行失败或超时会让工具调用失败。',
  ],
  usage: ['写代码用 replace/write；移动用 move；删除用 delete。'],
  examples: [
    { action: 'move', fromPath: 'src/old.ts', toPath: 'src/core/new.ts' },
    { action: 'delete', path: 'src/unused.ts' },
    {
      action: 'replace',
      path: 'src/app.ts',
      oldText: 'const ready = false',
      newText: 'const ready = true',
    },
  ],
  notes: [
    'write/replace 会先锁定 Workbench 界面，再在真实编辑器标签中播放代码写入动画，最后走冲突检查保存。',
    '这组命令操控 Workbench 自己的文件操作控制器，不直接绕过界面写磁盘。',
  ],
  schema: workbenchEditorMutationCommandSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: isWorkbenchEditorControlAvailable,
  isConcurrencySafe: () => false,
  execute: executeWorkbenchEditorCommand,
})

const workbenchWorkspaceTools = {
  workbench_switch_workspace: workbenchSwitchWorkspace,
  workbench_editor: workbenchEditor,
  workbench_editor_files: workbenchEditorFiles,
}

export { workbenchWorkspaceTools }
