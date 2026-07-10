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
  forbidden: ['不要改 root；登记新项目 root 用 workspace_add_root。'],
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
  suitable: [
    '普通聊天中，用户给出新的项目目录，需要登记进当前会话备用；Workbench 绑定项目无需使用。',
  ],
  forbidden: ['不加无关目录；不激活/切换，别指望调用后就能用项目工具。'],
  protocol: [
    '确认 path 后调用；只登记 root。Workbench 用 workbench_switch_workspace 在已绑定项目、系统和浏览器身份间切换；其他 surface 才派项目子 agent。',
  ],
  usage: ['path 必填；reason 可选。'],
  examples: [{ path: "/repo/app" }],
  notes: [
    '只添加不激活：当前工作区不变。',
    '登记后立即对用户生效（出现在工作区切换器，可手动切入）。',
    'Workbench 可切回其已绑定项目；其他 surface 进入新项目须用户手动切换，或派项目子 agent 访问。',
  ],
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
    reason: 'register a project workspace root without activating it',
  },
  execute: async ({ path, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareWorkspaceSwitch(
      path,
      reason?.trim() || `加入项目 root（不激活、不切换）：${path}`
    )
    // 登记后立即落库；底层 addRoot 会广播 roots 变更，前端工作区切换器实时刷新。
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


// 对外注册的工作区/系统打开类工具集合。
// 系统不再支持 agent 切换工作区（无 workspace_switch_root）：跨工作区只走 dispatch_agent，
// 切换由用户在工作区切换器手动完成。
const systemWorkspaceTools = {
  workspace_roots: workspaceRoots,
  workspace_add_root: workspaceAddRoot,
}
export { systemWorkspaceTools }
