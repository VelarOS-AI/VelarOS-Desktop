import { z } from 'zod'

import { WorkspaceBundleMemberIds } from '@velaros/core/constants/toolCategories'

import type { VelaTool } from './Types'

// 工作区根目录管理工具：负责 list/add/remove/switch 四种动作。
const manageWorkspaceRoots: VelaTool<{
  action: 'list' | 'add' | 'remove' | 'switch'
  path?: string
}> = {
  description:
    '管理当前会话的工作区根目录。用一个工具完成列出、新增、移除和切换工作区；' +
    '修改项目文件前必须先切换到对应工作区，切换后 UI 工作区栏会同步更新。' +
    'add 到新项目工作区需一次性用户授权，批准后立即加入并切换；switch 只在目标工作区已获授权时直接切换。' +
    '进入项目工作区后会自动开放工作区检索、修改和执行工具，不需要再单独申请 workspace 能力。' +
    '浏览器工作区无需申请授权；如果只是要放临时文件或导出测试产物，应优先切回 session 工区。',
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
        // 除 list 外，其余动作都必须知道要操作哪个目录。
        refinementContext.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: `${value.action} 动作必须提供 path`,
        })
      }
  }),
  permissions: ['workspace:root'],
  capabilities: {
    effectKind: 'plan',
    readScopes: ['workspace', 'system'],
    workspace: { mutation: 'none' },
    concurrency: 'unsafe',
    phaseHints: ['Discovery', 'Synthesis'],
    reason: 'workspace root management and switching',
  },
  execute: async ({ action, path }, ctx) => {
    const trimmedPath = path?.trim()
    // add/switch 可能改变后续所有工具的工作目录，必须先走工作区切换授权。
    const authorization =
      action === 'add' || action === 'switch'
        ? await ctx.workspace.prepareWorkspaceSwitch(
            trimmedPath!,
            action === 'add'
              ? '模型需要添加并切换到该工作区以继续当前任务。'
              : '模型需要切换到该工作区以继续当前任务。',
            { action }
          )
        : null

    if (authorization && !authorization.approved) {
      // 用户拒绝时不改变 roots，只把当前状态和拒绝信息返回给调用方。
      return {
        action,
        path: (isPresent(trimmedPath) ? trimmedPath : null),
        approved: false,
        switched: false,
        rejectionMessage: authorization.rejectionMessage,
        message: authorization.message,
        roots: ctx.system.listWorkspaceRoots(),
        activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
      }
    }

    const autoEnabledWorkspaceCategories =
      authorization?.approved && ctx.hasWorkspaceRoot?.()
        ? (ctx.codingSession?.enableToolCategories?.(
            [...WorkspaceBundleMemberIds],
            '已进入项目工作区，自动启用工作区工具'
          ) ?? [])
        : []

    // 实际 roots 变更统一在这里分发；add/switch 的写入由 prepareWorkspaceSwitch 完成。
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

    // 返回 activeRoot，方便调用方确认后续命令会在哪个项目里执行。
    return {
      action,
      path: (isPresent(trimmedPath) ? trimmedPath : null),
      approved: authorization?.approved ?? true,
      switched: authorization?.switched ?? false,
      deferred: authorization?.deferred ?? false,
      autoApproved: authorization?.autoApproved ?? false,
      authorizationMessage: (isPresent(authorization?.message) ? authorization?.message : null),
      workspaceSwitchSuggestion: (isPresent(authorization?.workspaceSwitchSuggestion) ? authorization?.workspaceSwitchSuggestion : null),
      workspaceAutoApprovalNotice: (isPresent(authorization?.workspaceAutoApprovalNotice) ? authorization?.workspaceAutoApprovalNotice : null),
      autoEnabledWorkspaceCategories,
      roots,
      activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
    }
  },
}

// 用系统默认方式打开路径，通常用于把生成的文档/目录交给用户查看。
const openPath: VelaTool<{ path: string }> = {
  description: '用系统默认方式打开一个文件或目录。可用于打开文档、目录、图片或其他本地资源。',
  schema: z.object({
    path: z.string().min(1).describe('要打开的文件或目录路径'),
  }),
  permissions: ['system:open'],
  capabilities: {
    effectKind: 'browser',
    readScopes: ['system'],
    browserAccess: 'control',
    concurrency: 'unsafe',
    phaseHints: ['Synthesis'],
    reason: 'open local path with system shell',
  },
  execute: async ({ path }, ctx) =>
    // 具体平台差异由 system provider 处理，例如 macOS open、Windows shell open。
     ctx.system.openPath(path)
  ,
}

// 在文件管理器中定位路径，比直接打开文件更适合让用户查看所在目录。
const revealPath: VelaTool<{ path: string }> = {
  description: '在系统文件管理器中定位一个文件或目录，便于用户直接查看或后续手动操作。',
  schema: z.object({
    path: z.string().min(1).describe('要定位的文件或目录路径'),
  }),
  permissions: ['system:open'],
  capabilities: {
    effectKind: 'browser',
    readScopes: ['system'],
    browserAccess: 'observe',
    concurrency: 'unsafe',
    phaseHints: ['Synthesis'],
    reason: 'reveal local path in file manager',
  },
  execute: async ({ path }, ctx) =>
    // reveal 不修改文件，只请求系统文件管理器展示目标位置。
     ctx.system.revealPath(path)
  ,
}

// 启动本地应用，或把目标文件交给指定应用打开。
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
  capabilities: {
    effectKind: 'execute',
    readScopes: ['system'],
    process: { execution: 'input-dependent' },
    concurrency: 'unsafe',
    phaseHints: ['Verify', 'Synthesis'],
    reason: 'launch local application',
  },
  execute: async ({ application, targetPath, args }, ctx) =>
    // targetPath/args 只作为启动参数传下去，具体命令拼接由 provider 负责。
     ctx.system.openApplication(application, { targetPath, args })
  ,
}

// 对外注册的工作区/系统打开类工具集合。
const systemWorkspaceTools = {
  manage_workspace_roots: manageWorkspaceRoots,
  open_path: openPath,
  reveal_path: revealPath,
  open_application: openApplication,
}

export { systemWorkspaceTools }
