import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import { runWithDirectory } from './CodingToolHelpers'

const getProjectInfo: VelaTool<{ cwd?: string }> = {
  description:
    '检查当前工作区的通用工程信息。' +
    '会返回根目录、检测到的项目类型与标记文件，并在适用时补充包管理器、包名和脚本。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getProjectInfo())
  },
}

const analyzeChangeImpact: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  maxDepth?: number
}> = {
  description:
    '通过 importer 关系和相关测试文件分析改动文件的可能影响范围。' +
    '在确定验证范围或进行高风险重构前先使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z
      .array(z.string().min(1))
      .max(100)
      .optional()
      .describe('可选的改动文件路径，相对于工作区根目录'),
    maxDepth: z
      .number()
      .int()
      .positive()
      .max(6)
      .optional()
      .describe('沿 importer 关系向上追踪的最大深度'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, changedPaths, maxDepth }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const analysis = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.analyzeImpact({
        changedPaths: effectiveChangedPaths,
        maxDepth,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(
      analysis.importers,
      20,
      (entry) => ({
        targetPath: entry.targetPath,
        importerPath: entry.importerPath,
        depth: entry.depth,
      })
    )
    return {
      ...analysis,
      importers: results,
      importersTruncated: truncated,
    }
  },
}

const suggestVerification: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  goal?: 'quick' | 'standard' | 'thorough'
}> = {
  description:
    '基于项目脚本和改动路径建议一套合适的验证命令。' +
    '如果未提供 changedPaths，这个工具会优先使用当前编码会话里的改动，再回退到 Git 变更文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z
      .array(z.string().min(1))
      .max(100)
      .optional()
      .describe('可选的改动文件路径，相对于工作区根目录'),
    goal: z
      .enum(['quick', 'standard', 'thorough'])
      .optional()
      .describe('验证计划的强度：快速、标准或彻底'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, changedPaths, goal }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const plan = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.suggestVerification({
        changedPaths: effectiveChangedPaths,
        goal,
      })
    )
    const { results: suggestions, truncated } = codingToolHelper.limitResults(plan.suggestions, 6)
    return {
      ...plan,
      suggestions,
      suggestionsTruncated: truncated,
    }
  },
}

const codingProjectInspectTools = {
  get_project_info: getProjectInfo,
  analyze_change_impact: analyzeChangeImpact,
  suggest_verification: suggestVerification,
}

export { codingProjectInspectTools }
