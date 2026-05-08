import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import { runWithDirectory } from './CodingToolHelpers'

/** 获取当前项目类型、脚本和包管理器等基础信息。 */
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
    // 项目信息按 cwd 视角检测，可用于 monorepo 子项目。
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getProjectInfo())
  },
}

/** 根据改动路径分析潜在影响范围。 */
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
    // 未显式传 changedPaths 时，优先从 coding session/Git 里推断当前改动。
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const analysis = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.analyzeImpact({
        changedPaths: effectiveChangedPaths,
        maxDepth,
      })
    )
    // importers 可能很长，返回摘要和截断标记。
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

/** 根据项目和改动生成验证命令建议。 */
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
    // resolveChangedPaths 让模型无需手工维护改动路径列表。
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const plan = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.suggestVerification({
        changedPaths: effectiveChangedPaths,
        goal,
      })
    )
    // 建议命令只展示前几条，高成本完整计划仍保留在 plan 的其他字段中。
    const { results: suggestions, truncated } = codingToolHelper.limitResults(plan.suggestions, 6)
    return {
      ...plan,
      suggestions,
      suggestionsTruncated: truncated,
    }
  },
}

/** 项目检查类工具出口。 */
const codingProjectInspectTools = {
  get_project_info: getProjectInfo,
  analyze_change_impact: analyzeChangeImpact,
  suggest_verification: suggestVerification,
}

export { codingProjectInspectTools }
