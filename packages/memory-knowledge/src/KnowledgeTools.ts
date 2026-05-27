import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type { KnowledgeSourceKind } from '@velaros/core/types'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { KnowledgeReadCapability, KnowledgeWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** Knowledge 文档来源类型 schema，限制模型只能传后端支持的类型。 */
const knowledgeSourceKindSchema = z.enum(['markdown', 'text', 'json', 'config', 'code'])

/** 解析有效 workspaceRoot；入参为空时回退到当前激活工作区。 */
function resolveWorkspaceRoot(
  inputWorkspaceRoot: string | undefined,
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): string {
  const workspaceRoot =
    inputWorkspaceRoot?.trim() || ctx.system.getOverview().activeWorkspaceRoot || ''
  // knowledge 工具必须绑定明确工作区，否则会把不同项目的知识混在一起。
  if (workspaceRoot.isBlank) {
    throw new AppError('VALIDATION', '需要提供 workspaceRoot，或先激活当前工作区。')
  }

  return workspaceRoot
}

/** 查看 knowledge 索引健康状态。 */
const getKnowledgeDiagnostics: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'knowledge',
    description:
      '查看当前 knowledge 索引的诊断信息。' +
      '适合确认文档总量、索引状态、过期数量、快照追踪和向量索引状态。',
  }),
  schema: z.object({}),
  permissions: ['memory:read'],
  capabilities: KnowledgeReadCapability,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 诊断只读，直接透传 domain 层结果。
    const diagnostics = await ctx.knowledge.getDiagnostics()

    return {
      diagnostics,
    }
  },
}

const syncKnowledgeWorkspace: VelaTool<{
  workspaceRoot?: string
  force?: boolean
}> = {
  description: toolDescription({
    categoryId: 'knowledge',
    description:
      '同步当前工作区的 knowledge 文档索引。' +
      '会触发持久化增量扫描，并清理已删除或已不可见的旧知识记录；不会自动重建既有索引。',
  }),
  schema: z.object({
    workspaceRoot: z
      .string()
      .optional()
      .describe('可选的工作区根目录；省略时默认使用当前激活工作区'),
    force: z.boolean().optional().describe('是否跳过短时 TTL，强制重新同步'),
  }),
  permissions: ['memory:write'],
  capabilities: KnowledgeWriteCapability,
  isConcurrencySafe: () => false,
  execute: async ({ workspaceRoot, force }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 同步前先确定工作区根路径，再把 force 作为增量扫描选项传给服务层。
    const effectiveWorkspaceRoot = resolveWorkspaceRoot(workspaceRoot, ctx)
    const result = await ctx.knowledge.ensureWorkspaceSynced(effectiveWorkspaceRoot, { force })

    return {
      synced: true,
      workspaceRoot: effectiveWorkspaceRoot,
      result,
    }
  },
}

const searchKnowledge: VelaTool<{
  query: string
  workspaceRoot?: string
  sourceKinds?: KnowledgeSourceKind[]
  pathHints?: string[]
  symbolHints?: string[]
  documentIds?: string[]
  limit?: number
}> = {
  description: toolDescription({
    categoryId: 'knowledge',
    description:
      '按文本和语义相关性搜索当前工作区的 knowledge。' +
      '适合显式召回文档知识、代码知识，以及解释为什么命中了某些知识片段。',
  }),
  schema: z.object({
    query: z.string().trim().min(1).describe('需要检索的知识查询语句'),
    workspaceRoot: z
      .string()
      .optional()
      .describe('可选的工作区根目录；省略时默认使用当前激活工作区'),
    sourceKinds: z
      .array(knowledgeSourceKindSchema)
      .max(5)
      .optional()
      .describe('可选的知识来源类型过滤'),
    pathHints: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的路径提示，用于提升相关文件的召回排序'),
    symbolHints: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的符号提示，用于提升相关代码知识的召回排序'),
    documentIds: z
      .array(z.string().min(1))
      .max(100)
      .optional()
      .describe('可选的知识文档 id 过滤范围'),
    limit: z.number().int().positive().max(20).optional().describe('返回结果的最大数量'),
  }),
  permissions: ['memory:read'],
  capabilities: KnowledgeReadCapability,
  isConcurrencySafe: () => true,
  execute: async (
    { query, workspaceRoot, sourceKinds, pathHints, symbolHints, documentIds, limit },
    ctx
  ) => {
    ctx.abortSignal.throwIfAborted()
    // 搜索同样绑定工作区，避免跨项目召回污染回答。
    const effectiveWorkspaceRoot = resolveWorkspaceRoot(workspaceRoot, ctx)
    const results = await ctx.knowledge.searchKnowledge(query, {
      workspaceRoot: effectiveWorkspaceRoot,
      sourceKinds,
      pathHints,
      symbolHints,
      documentIds,
      limit,
    })

    return {
      query,
      workspaceRoot: effectiveWorkspaceRoot,
      count: results.length,
      results,
    }
  },
}

/** knowledge 类别公开工具集合。 */
export const knowledgeTools = {
  get_knowledge_diagnostics: getKnowledgeDiagnostics,
  sync_knowledge_workspace: syncKnowledgeWorkspace,
  search_knowledge: searchKnowledge,
}
