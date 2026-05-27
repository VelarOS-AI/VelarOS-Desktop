import { z } from 'zod'

import { WorkspaceBundleMemberIds } from '@velaros/core/constants/toolCategories'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import type { VelaTool } from './Types'

// 工作区根目录管理工具：负责 list/add/remove/switch 四种动作。
const manageWorkspaceRoots: VelaTool<{
  action: 'list' | 'add' | 'remove' | 'switch'
  path?: string
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '管理当前会话的工作区根目录。',
    suitable: [
      '需要查看当前 session root、用户项目 root 和 active root 状态。',
      '需要加入、移除或切换项目工作区，以便后续 workspace 工具绑定正确项目。',
    ],
    forbidden: [
      '不要为了读取或写入 session 工区临时文件而切换 active 项目 root；session 工区可直接用系统文件工具访问。',
      '不要把浏览器工作区当作普通项目 root 加入；浏览器工作区由浏览器工具单独管理。',
    ],
    protocol: [
      '修改项目文件前先确认目标项目 root；不是当前 active root 时先 add 或 switch。',
      'add 和 switch 可能改变后续 workspace 工具的执行根，调用后读取返回的 activeRoot 确认。',
    ],
    usage: [
      'action=list 不传 path，只查看 root 列表。',
      'action=add、remove、switch 必须传 path；path 支持绝对路径或相对于当前工作区的路径。',
    ],
    examples: [
      '列出 roots：manage_workspace_roots({ action: "list" })。',
      '切换到已授权项目：manage_workspace_roots({ action: "switch", path: "/Users/mac/project" })。',
    ],
    notes: [
      'workspace 工具始终绑定当前 active 项目 root。',
      'session root 会出现在 root 列表中但不可移除；用户项目 root 才可 remove。',
      '进入项目工作区后会自动启用 workspace inspect/edit/execute 类工具。',
    ],
  }),
  schema: z
    .object({
      action: z
        .enum(['list', 'add', 'remove', 'switch'])
        .describe(
          parameterDescription({
            description: '要执行的工作区 root 管理动作。',
            values: [
              'list：列出 roots；不需要 path。',
              'add：加入项目 root 并切换过去；必须提供 path。',
              'remove：移除用户项目 root；必须提供 path。',
              'switch：切换到已授权 root；必须提供 path。',
            ],
            usage: ['根据动作选择是否传 path；除 list 外都必须提供 path。'],
            notes: ['add 和 switch 会影响后续 workspace 工具绑定的 active root。'],
          })
        ),
      path: z
        .string()
        .optional()
        .describe(
          parameterDescription({
            description: 'add、remove、switch 动作的目标目录路径。',
            usage: [
              'action=list 时不要传 path。',
              'action=add/remove/switch 时传绝对路径，或传相对于当前 active root 的路径。',
            ],
            notes: [
              '路径会先解析成工作区 root；add 到新项目可能触发一次性用户授权。',
            ],
          })
        ),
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
        path: toNullable(trimmedPath),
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
      path: toNullable(trimmedPath),
      approved: authorization?.approved ?? true,
      switched: !!authorization?.switched,
      deferred: !!authorization?.deferred,
      autoApproved: !!authorization?.autoApproved,
      authorizationMessage: toNullable(authorization?.message),
      workspaceSwitchSuggestion: toNullable(authorization?.workspaceSwitchSuggestion),
      workspaceAutoApprovalNotice: toNullable(authorization?.workspaceAutoApprovalNotice),
      autoEnabledWorkspaceCategories,
      roots,
      activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
    }
  },
}

// 用系统默认方式打开路径，通常用于把生成的文档/目录交给用户查看。
const openPath: VelaTool<{ path: string }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '用系统默认方式打开一个文件或目录。可用于打开文档、目录、图片或其他本地资源。',
    suitable: [
      '需要把本地文件或目录交给系统默认应用打开给用户查看。',
      '生成文档、图片或导出产物后需要直接展示结果。',
    ],
    forbidden: [
      '不要用它读取文件内容；读取内容用 read_any_file 或 workspace inspect。',
      '不要用它执行命令或打开需要额外安全确认的脚本。',
    ],
    usage: ['传 path 指向要打开的文件或目录。'],
    examples: ['打开导出的 PDF：open_path({ path: "/tmp/report.pdf" })。'],
    notes: ['实际打开方式由操作系统决定，例如 macOS open 或 Windows shell open。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要用系统默认方式打开的文件或目录路径。',
        usage: ['传绝对路径最可靠；相对路径由系统 provider 按当前环境解析。'],
        notes: ['路径必须存在且当前用户有权限访问。'],
      })
    ),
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
    ctx.system.openPath(path),
}

// 在文件管理器中定位路径，比直接打开文件更适合让用户查看所在目录。
const revealPath: VelaTool<{ path: string }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '在系统文件管理器中定位一个文件或目录，便于用户直接查看或后续手动操作。',
    suitable: [
      '需要让用户在 Finder、Explorer 或文件管理器中看到某个产物所在位置。',
      '需要定位生成目录而不是直接打开文件内容。',
    ],
    forbidden: [
      '不要用它读取或修改文件。',
      '不要用它替代 open_path 打开用户需要查看的具体文件。',
    ],
    usage: ['传 path 指向要在文件管理器中定位的文件或目录。'],
    examples: ['定位导出目录：reveal_path({ path: "/tmp/exported" })。'],
    notes: ['reveal 只请求系统展示目标位置，不改变文件内容。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要在系统文件管理器中定位的文件或目录路径。',
        usage: ['传目标文件或目录路径；文件路径通常会选中该文件。'],
        notes: ['路径不存在时由 system provider 返回错误。'],
      })
    ),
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
    ctx.system.revealPath(path),
}

// 启动本地应用，或把目标文件交给指定应用打开。
const openApplication: VelaTool<{ application: string; targetPath?: string; args?: string[] }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '启动一个本地应用；也可以附带目标文件路径，让系统用指定应用打开它。',
    suitable: [
      '需要启动用户本机应用，或用指定应用打开一个目标文件。',
      '需要把生成产物交给特定应用查看，例如 TextEdit、Word 或 VS Code。',
    ],
    forbidden: [
      '不要用它运行 shell 命令；命令执行用 run_command。',
      '不要在未明确需要 GUI 应用时启动应用干扰用户桌面。',
    ],
    usage: [
      '传 application 指定应用名称；需要打开文件时同时传 targetPath。',
      '只有应用需要启动参数时才传 args。',
    ],
    examples: ['用 TextEdit 打开文本：open_application({ application: "TextEdit", targetPath: "/tmp/note.txt" })。'],
    notes: ['应用名称和参数解释由系统 provider 和操作系统决定。'],
  }),
  schema: z.object({
    application: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '要启动的本地应用名称。',
          usage: ['传操作系统可识别的应用名，例如 TextEdit、Microsoft Word 或 Visual Studio Code。'],
          notes: ['应用不存在或不可启动时由 system provider 返回错误。'],
        })
      ),
    targetPath: z.string().optional().describe(
      parameterDescription({
        description: '可选的目标文件路径，让指定应用打开该文件。',
        usage: ['需要打开具体文件时传绝对路径；只启动应用时省略。'],
        notes: ['目标路径作为应用启动参数传递，不会被本工具读取。'],
      })
    ),
    args: z.array(z.string()).optional().describe(
      parameterDescription({
        description: '可选的应用启动参数列表。',
        usage: ['只有明确知道应用需要额外参数时传入。'],
        notes: ['参数会原样交给 system provider；不要把 shell 命令写入 args。'],
      })
    ),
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
    ctx.system.openApplication(application, { targetPath, args }),
}

// 对外注册的工作区/系统打开类工具集合。
const systemWorkspaceTools = {
  manage_workspace_roots: manageWorkspaceRoots,
  open_path: openPath,
  reveal_path: revealPath,
  open_application: openApplication,
}
export { systemWorkspaceTools }
