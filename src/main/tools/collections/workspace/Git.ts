import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { isGitToolAvailable, runWithDirectory } from './Helpers'
import type { VelaTool } from './Types'

// readChangedFiles / listChangedFiles 工具实现已删除（审查报告 m12 死代码清理）：
// 它们既没在 codingGitTools 注册表里登记，也没有被任何上层 re-export，确认为零引用。
// 现存的模型链路通过 git_status / git_diff / 读文件能力组合表达同样能力；如需恢复，
// 请同步在 codingGitTools 中登记并在 i18n / 类别配置里加上对应入口。

/** 获取 Git 工作树状态。 */
const gitStatus: VelaTool<{ cwd?: string }> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '返回当前工作区的 Git 状态：当前分支、追踪信息、是否 clean。\n' +
      '用它当：需要确认当前分支名称或工作区是否干净，而不需要查看具体 diff 内容时。\n' +
      '不用它当：需要查看具体改了什么 → git_diff；需要 git log/show → velaros_workspace_run_command。',
  }),
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['process:exec'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['workspace'],
    filesystem: { read: 'workspace', write: 'none' },
    workspace: {
      requiresActiveProject: true,
      requiresWorkspaceSwitchForExternalCwd: true,
      mutation: 'none',
      arbitraryRead: true,
    },
    process: { execution: 'short' },
    concurrency: 'safe',
    phaseHints: ['Discovery', 'Replay'],
    reason: 'git status inspection',
  },
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitStatus())
  },
}

/** 读取工作树或暂存区 diff。 */
const gitDiff: VelaTool<{
  cwd?: string
  staged?: boolean
  path?: string
  maxChars?: number
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '显示整个工作区或指定路径的 Git diff。如果设置 staged=true，则检查暂存区而不是工作树。',
  }),
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    staged: z.boolean().optional().describe('是否读取暂存区 diff，而不是工作树 diff'),
    path: z.string().optional().describe('可选的文件或目录路径，相对于工作区根目录'),
    maxChars: z
      .number()
      .int()
      .positive()
      .max(200000)
      .optional()
      .describe('可选的 diff 最大返回字符数'),
  }),
  permissions: ['process:exec'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['workspace'],
    filesystem: { read: 'workspace', write: 'none' },
    workspace: {
      requiresActiveProject: true,
      requiresWorkspaceSwitchForExternalCwd: true,
      mutation: 'none',
      arbitraryRead: true,
    },
    process: { execution: 'short' },
    concurrency: 'safe',
    phaseHints: ['Discovery', 'Replay'],
    reason: 'git diff inspection',
  },
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd, staged, path, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // maxChars 由 workspace 层裁剪，并在结果里提示是否截断。
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitDiff({ staged, path, maxChars }))
  },
}

/**
 * Git 检查类工具出口。
 *
 * 这两个工具的 permissions 包含 process:exec（底层通过 git 子进程实现），
 * 因此被归到 workspace-inspect 类别后仍需要 process:exec 授权。
 */
const codingGitTools = {
  git_status: gitStatus,
  git_diff: gitDiff,
}

export { codingGitTools }
