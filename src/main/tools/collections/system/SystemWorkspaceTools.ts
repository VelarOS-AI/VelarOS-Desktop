import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

const manageWorkspaceRoots: VelaTool<{
  action: 'list' | 'add' | 'remove' | 'switch'
  path?: string
}> = {
  description:
    '管理当前会话的工作区根目录。' +
    '用一个工具完成列出、新增、移除和切换工作区；当用户点名具体项目时，应先用它把目标目录加入并切过去。' +
    'add/switch 到非 session 工作区会请求用户授权；授权在本会话内持续有效。' +
    '如果只是要放临时文件或导出测试产物，应优先切回 session 工区。',
  schema: z
    .object({
      action: z
        .enum(['list', 'add', 'remove', 'switch'])
        .describe('要执行的动作：list、add、remove 或 switch'),
      path: z
        .string()
        .optional()
        .describe('add、remove、switch 时需要的目录路径；支持绝对路径，或相对于当前工作区的路径'),
    })
    .superRefine((value, refinementContext) => {
      if (value.action !== 'list' && !value.path?.trim()) {
        refinementContext.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: `${value.action} 动作必须提供 path`,
        })
      }
    }),
  permissions: ['workspace:root'],
  execute: async ({ action, path }, ctx) => {
    const trimmedPath = path?.trim()
    const authorization =
      action === 'add' || action === 'switch'
        ? await ctx.workspace.prepareWorkspaceSwitch(
            trimmedPath!,
            action === 'add'
              ? '模型需要添加并切换到该工作区以继续当前任务。'
              : '模型需要切换到该工作区以继续当前任务。'
          )
        : null

    if (authorization && !authorization.approved) {
      return {
        action,
        path: trimmedPath ?? null,
        approved: false,
        switched: false,
        rejectionMessage: authorization.rejectionMessage,
        message: authorization.message,
        roots: ctx.system.listWorkspaceRoots(),
        activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
      }
    }

    const roots = (() => {
      switch (action) {
        case 'list':
          return ctx.system.listWorkspaceRoots()
        case 'add':
          return ctx.system.listWorkspaceRoots()
        case 'remove':
          return ctx.system.removeWorkspaceRoot(trimmedPath!)
        case 'switch':
          return ctx.system.listWorkspaceRoots()
      }
    })()

    return {
      action,
      path: trimmedPath ?? null,
      approved: authorization?.approved ?? true,
      switched: authorization?.switched ?? false,
      authorizationMessage: authorization?.message ?? null,
      roots,
      activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
    }
  },
}

const openPath: VelaTool<{ path: string }> = {
  description: '用系统默认方式打开一个文件或目录。可用于打开文档、目录、图片或其他本地资源。',
  schema: z.object({
    path: z.string().min(1).describe('要打开的文件或目录路径'),
  }),
  permissions: ['system:open'],
  execute: async ({ path }, ctx) => {
    return ctx.system.openPath(path)
  },
}

const revealPath: VelaTool<{ path: string }> = {
  description: '在系统文件管理器中定位一个文件或目录，便于用户直接查看或后续手动操作。',
  schema: z.object({
    path: z.string().min(1).describe('要定位的文件或目录路径'),
  }),
  permissions: ['system:open'],
  execute: async ({ path }, ctx) => {
    return ctx.system.revealPath(path)
  },
}

const openApplication: VelaTool<{ application: string; targetPath?: string; args?: string[] }> = {
  description: '启动一个本地应用；也可以附带目标文件路径，让系统用指定应用打开它。',
  schema: z.object({
    application: z
      .string()
      .min(1)
      .describe('应用名称，例如 "TextEdit"、"Microsoft Word"、"Visual Studio Code"'),
    targetPath: z.string().optional().describe('可选的目标文件路径'),
    args: z.array(z.string()).optional().describe('传给应用的参数列表'),
  }),
  permissions: ['system:app'],
  execute: async ({ application, targetPath, args }, ctx) => {
    return ctx.system.openApplication(application, { targetPath, args })
  },
}

const systemWorkspaceTools = {
  manage_workspace_roots: manageWorkspaceRoots,
  open_path: openPath,
  reveal_path: revealPath,
  open_application: openApplication,
}

export { systemWorkspaceTools }
