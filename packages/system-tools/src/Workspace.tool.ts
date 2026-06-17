import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import { defineSystemTool, type SystemToolContext } from './Types'

type WorkspaceRuntimeSandboxStatus = 'active' | 'enabled_not_active' | 'disabled'

function buildWorkspaceRuntimeEnvironment(ctx: SystemToolContext, activeRoot: Nullable<string>) {
  const sandbox = ctx.workspaceSandbox?.current ?? null
  const workspaceSandboxEnabled = ctx.workspaceSandboxEnabled === true
  const currentToolContextSandboxed = Boolean(sandbox)
  const sandboxStatus: WorkspaceRuntimeSandboxStatus = currentToolContextSandboxed
    ? 'active'
    : workspaceSandboxEnabled
      ? 'enabled_not_active'
      : 'disabled'

  return {
    workspaceSandboxEnabled,
    currentToolContextSandboxed,
    sandboxStatus,
    sandboxMode: ctx.workspaceSandbox?.mode ?? null,
    activeRoot,
    sourceRoot: sandbox?.sourceRoot ?? activeRoot,
    executionRoot: sandbox?.root ?? activeRoot,
    sandboxRoot: sandbox?.root ?? null,
    sandboxId: sandbox?.id ?? null,
  }
}

// 工作区 root 入口：只列出当前会话可见的项目 root。
const workspaceRoots = defineSystemTool<{
  action: 'list'
}>({
  name: 'workspace_roots',
  role: 'control',
  summary: '只读列出 roots 和 activeRoot。',
  suitable: ['确认项目 root。'],
  forbidden: ['不要改 root；改用 workspace_add_root/workspace_switch_root。'],
  protocol: ['改项目前确认 activeRoot。'],
  usage: ['只传 action=list；不传 path。'],
  examples: [{ action: "list" }],
  notes: ['返回 roots、activeRoot、source。'],
  schema: z.object({
    action: z.enum(['list']).describe(
      parameterDescription({
        description: '工作区 root 动作。',
        values: ['list：列出 roots；不需要 path。'],
        usage: ['始终传 list。'],
        notes: ['list 不修改 root。'],
      })
    ),
  }),
  permissions: ['workspace:root'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['workspace', 'system'],
    workspace: { mutation: 'none' },
    concurrency: 'safe',
    phaseHints: ['Discovery', 'Synthesis'],
    reason: 'read-only workspace root listing',
  },
  execute: async ({ action }, ctx) => {
    const activeRoot = ctx.system.getOverview().activeWorkspaceRoot
    return {
      action,
      roots: ctx.system.listWorkspaceRoots(),
      activeRoot,
      runtimeEnvironment: buildWorkspaceRuntimeEnvironment(ctx, activeRoot),
    }
  },
})

const workspaceAddRoot = defineSystemTool<{ path: string; reason?: string }>({
  name: 'workspace_add_root',
  role: 'control',
  summary: '加入并激活项目 root。',
  suitable: ['用户给出目录或缺 activeRoot。'],
  forbidden: ['不要加入无关目录。'],
  protocol: ['确认 path 后调用。'],
  usage: ['path 必填；reason 可选。'],
  examples: [{ path: "/repo/app" }],
  notes: ['成功后重读项目证据。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '项目根目录。',
      })
    ),
    reason: z.string().optional().describe(
      parameterDescription({
        description: '原因。',
      })
    ),
  }),
  permissions: ['workspace:root'],
  capabilities: {
    effectKind: 'write',
    readScopes: ['workspace', 'system'],
    writeScopes: ['workspace'],
    workspace: { mutation: 'none' },
    concurrency: 'unsafe',
    phaseHints: ['Discovery'],
    reason: 'add and activate a project workspace root',
  },
  execute: async ({ path, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareWorkspaceSwitch(
      path,
      reason?.trim() || `加入并切换到项目工作区：${path}`,
      { action: 'add' }
    )
    const roots = authorization.approved
      ? ctx.system.addWorkspaceRoot(authorization.rootPath)
      : ctx.system.listWorkspaceRoots()
    const activeRoot = ctx.system.getOverview().activeWorkspaceRoot
    const runtimeEnvironment = buildWorkspaceRuntimeEnvironment(ctx, activeRoot)

    return {
      action: 'add',
      approved: authorization.approved,
      activeRoot,
      runtimeEnvironment,
      roots,
      authorization,
      message: authorization.message,
    }
  },
})

const workspaceSwitchRoot = defineSystemTool<{ path: string; reason?: string }>({
  name: 'workspace_switch_root',
  role: 'control',
  summary: '切换 activeRoot。',
  suitable: ['目标项目已知，但 activeRoot 不是该项目。'],
  forbidden: ['不要无目标切换。'],
  protocol: ['确认 path；成功后重读证据。'],
  usage: ['path 必填；reason 可选。'],
  examples: [{ path: "/repo/api" }],
  notes: ['目标未登记时会校验并加入 roots。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标项目根目录。',
      })
    ),
    reason: z.string().optional().describe(
      parameterDescription({
        description: '原因。',
      })
    ),
  }),
  permissions: ['workspace:root'],
  capabilities: {
    effectKind: 'write',
    readScopes: ['workspace', 'system'],
    writeScopes: ['workspace'],
    workspace: { mutation: 'none' },
    concurrency: 'unsafe',
    phaseHints: ['Discovery'],
    reason: 'switch active project workspace root',
  },
  execute: async ({ path, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareWorkspaceSwitch(
      path,
      reason?.trim() || `切换到项目工作区：${path}`,
      { action: 'switch' }
    )
    const roots = authorization.approved
      ? ctx.system.setActiveWorkspaceRoot(authorization.rootPath)
      : ctx.system.listWorkspaceRoots()
    const activeRoot = ctx.system.getOverview().activeWorkspaceRoot
    const runtimeEnvironment = buildWorkspaceRuntimeEnvironment(ctx, activeRoot)

    return {
      action: 'switch',
      approved: authorization.approved,
      activeRoot,
      runtimeEnvironment,
      roots,
      authorization,
      message: authorization.message,
    }
  },
})

// 用系统默认方式打开路径，通常用于把生成的文档/目录交给用户查看。
const openPath = defineSystemTool<{ path: string }>({
  name: 'open_path',
  role: 'control',
  summary: '用系统默认方式打开一个文件或目录。可用于打开文档、目录、图片或其他本地资源。',
  suitable: [
      '需要把本地文件或目录交给系统默认应用打开给用户查看。',
      '生成文档、图片或导出产物后需要直接展示结果。',
  ],
  forbidden: [
      '不要用它读取文件内容；系统路径内容用 read，工作区内容用 ws_read。',
      '不要用它执行命令或打开需要额外安全确认的脚本。',
    ],
  usage: ['传 path 指向要打开的文件或目录。'],
  examples: [{ path: "/tmp/report.pdf" }],
  notes: ['实际打开方式由操作系统决定，例如 macOS open 或 Windows shell open。'],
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
})

// 在文件管理器中定位路径，比直接打开文件更适合让用户查看所在目录。
const revealPath = defineSystemTool<{ path: string }>({
  name: 'reveal_path',
  role: 'control',
  summary: '在系统文件管理器中定位一个文件或目录，便于用户直接查看或后续手动操作。',
  suitable: [
      '需要让用户在 Finder、Explorer 或文件管理器中看到某个产物所在位置。',
      '需要定位生成目录而不是直接打开文件内容。',
    ],
  forbidden: [
      '不要用它读取或修改文件。',
      '不要用它替代 open_path 打开用户需要查看的具体文件。',
    ],
  usage: ['传 path 指向要在文件管理器中定位的文件或目录。'],
  examples: [{ path: "/tmp/exported" }],
  notes: ['reveal 只请求系统展示目标位置，不改变文件内容。'],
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
})

// 启动本地应用，或把目标文件交给指定应用打开。
const openApplication = defineSystemTool<{ application: string; targetPath?: string; args?: string[] }>({
  name: 'open_application',
  role: 'control',
  summary: '启动一个本地应用；也可以附带目标文件路径，让系统用指定应用打开它。',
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
  examples: [{ application: "TextEdit", targetPath: "/tmp/note.txt" }],
  notes: ['应用名称和参数解释由系统 provider 和操作系统决定。'],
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
})

// 对外注册的工作区/系统打开类工具集合。
const systemWorkspaceTools = {
  workspace_roots: workspaceRoots,
  workspace_add_root: workspaceAddRoot,
  workspace_switch_root: workspaceSwitchRoot,
  open_path: openPath,
  reveal_path: revealPath,
  open_application: openApplication,
}
export { systemWorkspaceTools }
