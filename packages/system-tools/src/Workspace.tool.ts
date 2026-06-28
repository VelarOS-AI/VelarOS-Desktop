import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import { defineSystemTool } from './Types'
import { buildWorkspaceRuntimeEnvironment } from './WorkspaceRuntimeEnvironment'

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
  notes: ['返回 roots、activeRoot、runtimeEnvironment（含 sandbox 状态）。'],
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
  summary: '只把项目 root 加入会话（不激活、不切换工作区）。',
  suitable: ['用户给出项目目录，先登记备用；进入该项目需另用 workspace_switch_root。'],
  forbidden: ['不加无关目录；不激活/切换，别指望调用后就能用项目工具。'],
  protocol: ['确认 path 后调用；只登记 root，进入项目再调 workspace_switch_root。'],
  usage: ['path 必填；reason 可选。'],
  examples: [{ path: "/repo/app" }],
  notes: ['只添加不激活：当前工作区不变；显式切换进该项目前项目工具不暴露。'],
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
    reason: 'register a project workspace root without activating it',
  },
  execute: async ({ path, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareWorkspaceSwitch(
      path,
      reason?.trim() || `加入项目 root（不激活、不切换）：${path}`,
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

const workspaceSwitchRoot = defineSystemTool<{ path: string; reason?: string; task?: string }>({
  name: 'workspace_switch_root',
  role: 'control',
  summary: '申请把前台切到目标项目工作区（需用户确认）。',
  suitable: ['工作主体要整体转到某项目工作区时申请切换。'],
  forbidden: ['不直接切，只产出申请卡由用户确认。'],
  protocol: [
    '确认 path 后调用 → 返回申请卡；用户确认后才切到该工作区。',
    'task 要自洽：目标是从头开始的新会话、看不到当前历史，把要做的事和上下文都写进去。',
  ],
  usage: [
    'path 必填；reason 可选短句（显示在申请卡上）。',
    'task 强烈建议填：确认后作为开场消息在目标工作区启动循环；留空只切换不续跑。',
  ],
  examples: [
    {
      path: "/repo/api",
      task: '给登录接口加速率限制：改 src/middleware/auth.ts 加 IP 限流。',
    },
  ],
  notes: ['只发起申请：不改后端激活根；确认后该工作区起全新循环。'],
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标项目根目录。',
      })
    ),
    reason: z.string().optional().describe(
      parameterDescription({
        description: '原因（短句，显示在申请卡上）。',
      })
    ),
    task: z.string().optional().describe(
      parameterDescription({
        description:
          '接力任务：写给目标工作区的完整指令（含上下文摘要）。目标是从头开始、看不到当前历史；确认后作为开场消息启动循环。留空只切换不续跑。',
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
  execute: async ({ path, reason, task }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareWorkspaceSwitch(
      path,
      reason?.trim() || `切换到项目工作区：${path}`,
      { action: 'switch', task: task?.trim() || undefined, interactive: true }
    )
    // agent 不直接切：approved=true 仅当目标已是当前激活工作区（no-op）。其余返回切换申请卡，
    // 顶层带上 workspaceSwitchSuggestion 让前端渲染确认卡；不调用 setActiveWorkspaceRoot。
    const roots = ctx.system.listWorkspaceRoots()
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
      ...(authorization.workspaceSwitchSuggestion
        ? { workspaceSwitchSuggestion: authorization.workspaceSwitchSuggestion }
        : {}),
    }
  },
})


// 对外注册的工作区/系统打开类工具集合。
const systemWorkspaceTools = {
  workspace_roots: workspaceRoots,
  workspace_add_root: workspaceAddRoot,
  workspace_switch_root: workspaceSwitchRoot,
}
export { systemWorkspaceTools }
