import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  requiredResultLimit,
} from '../../utils/ToolInputBoundHelper'
import { isGitToolAvailable, runWithDirectory } from './CodingToolHelpers'

/** 读取 Git 变更文件内容，适合修改后快速自查。 */
const readChangedFiles: VelaTool<{
  cwd?: string
  limit: number
  startLine?: number
  endLine?: number
  maxChars?: number
  includeUntracked?: boolean
}> = {
  description:
    '一次读取当前工作区里 Git 变更的文件。' +
    '在修改后或审查一个已经变脏的工作树时使用它；必须显式传入 limit，以及 endLine 或 maxChars 来限制每个文件的返回长度。',
  schema: z
    .object({
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      limit: requiredResultLimit(50, '最多读取多少个变更文件'),
      startLine: optionalReadStartLine('可选的起始行号，会应用到每个文件'),
      endLine: optionalReadEndLine('可选的结束行号，会应用到每个文件；不传时必须改为传 maxChars'),
      maxChars: optionalReadMaxChars(200000, '可选的最大返回字符数，会应用到每个文件'),
      includeUntracked: z.boolean().optional().describe('结果中是否包含未跟踪文件'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read', 'process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd, limit, startLine, endLine, maxChars, includeUntracked }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 先读取 Git 状态，再按 includeUntracked 和 limit 选出要读的路径。
    const statusEntries = await runWithDirectory(ctx, cwd, () => ctx.workspace.listChangedFiles())
    const filteredEntries = statusEntries
      .filter(
        (entry) => includeUntracked || !(entry.indexStatus === '?' && entry.workTreeStatus === '?')
      )
      .slice(0, limit)

    const paths = filteredEntries.map((entry) => entry.path)
    // 没有变更路径时直接返回空数组，避免 readFiles 空调用。
    const files = paths.length
      ? await runWithDirectory(ctx, cwd, () =>
          ctx.workspace.readFiles(paths, startLine, endLine, maxChars)
        )
      : []
    // 单个变更文件可能很大，splitResults 保留摘要并限制输出体积。
    const { results, truncated } = codingToolHelper.splitResults(files, 5, (file) => ({
      path: file.path,
      startLine: file.startLine,
      endLine: file.endLine,
      totalLines: file.totalLines,
    }))

    return {
      count: files.length,
      truncated,
      files: results,
      entries: filteredEntries,
    }
  },
}

/** 获取 Git 工作树状态。 */
const gitStatus: VelaTool<{ cwd?: string }> = {
  description:
    '返回当前工作区的 Git 状态：当前分支、追踪信息、是否 clean。\n' +
    '用它当：需要确认当前分支名称或工作区是否干净，而不需要查看具体 diff 内容时。\n' +
    '不用它当：需要查看具体改了什么 → git_diff；需要 git log/show → run_command。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitStatus())
  },
}

/** 列出 Git 变更文件。 */
const listChangedFiles: VelaTool<{ cwd?: string }> = {
  description: '列出当前工作区中已跟踪和未跟踪的 Git 变更文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const entries = await runWithDirectory(ctx, cwd, () => ctx.workspace.listChangedFiles())
    // 只暴露路径和状态字符，足够模型决定下一步读取或 diff。
    const { results, truncated } = codingToolHelper.splitResults(entries, 20, (entry) => ({
      path: entry.path,
      indexStatus: entry.indexStatus,
      workTreeStatus: entry.workTreeStatus,
    }))
    return {
      count: entries.length,
      truncated,
      entries: results,
    }
  },
}

/** 读取工作树或暂存区 diff。 */
const gitDiff: VelaTool<{
  cwd?: string
  staged?: boolean
  path?: string
  maxChars?: number
}> = {
  description:
    '显示整个工作区或指定路径的 Git diff。' + '如果设置 staged=true，则检查暂存区而不是工作树。',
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
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd, staged, path, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // maxChars 由 workspace 层裁剪，并在结果里提示是否截断。
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitDiff({ staged, path, maxChars }))
  },
}

/** Git 检查类工具出口。只保留 git_diff——唯一无需 execute 权限即可查看变更内容的只读工具。 */
const codingGitTools = {
  git_status: gitStatus,
  git_diff: gitDiff,
}

export { codingGitTools }
