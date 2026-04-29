import { z } from 'zod'
import { AppError } from '@shared/error'
import type { KnowledgeIndexStatus, KnowledgeSourceKind } from '@shared/types'
import type { VelaTool } from '../ToolTypes'

const knowledgeSourceKindSchema = z.enum(['markdown', 'text', 'json', 'config', 'code'])
const knowledgeIndexStatusSchema = z.enum(['pending', 'ready', 'partial', 'failed'])

function resolveWorkspaceRoot(
  inputWorkspaceRoot: string | undefined,
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1],
): string {
  const workspaceRoot = inputWorkspaceRoot?.trim() || ctx.system.getOverview().activeWorkspaceRoot || ''
  if (workspaceRoot.isBlank) {
    throw new AppError('VALIDATION', '需要提供 workspaceRoot，或先激活当前工作区。')
  }

  return workspaceRoot
}

const getKnowledgeDiagnostics: VelaTool<Record<string, never>> = {
  description:
    '查看当前 knowledge 索引的诊断信息。' +
    '适合确认文档总量、索引状态、过期数量、快照追踪和向量索引状态。',
  schema: z.object({}),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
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
  description:
    '同步当前工作区的 knowledge 文档索引。' +
    '会触发持久化增量扫描，并清理已删除或已不可见的旧知识记录。',
  schema: z.object({
    workspaceRoot: z
      .string()
      .optional()
      .describe('可选的工作区根目录；省略时默认使用当前激活工作区'),
    force: z.boolean().optional().describe('是否跳过短时 TTL，强制重新同步'),
  }),
  permissions: ['memory:write'],
  isConcurrencySafe: () => false,
  execute: async ({ workspaceRoot, force }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveWorkspaceRoot = resolveWorkspaceRoot(workspaceRoot, ctx)
    const result = await ctx.knowledge.ensureWorkspaceSynced(effectiveWorkspaceRoot, { force })

    return {
      synced: true,
      workspaceRoot: effectiveWorkspaceRoot,
      result,
    }
  },
}

const reindexKnowledge: VelaTool<{
  workspaceRoot?: string
  ids?: string[]
  statuses?: KnowledgeIndexStatus[]
  sourceKinds?: KnowledgeSourceKind[]
  limit?: number
  includeOutdated?: boolean
}> = {
  description:
    '手动重建 knowledge 索引。' +
    '适合处理 sync后仍有 pending/partial/failed 的文档，或在 provider/model 变化后触发批量重建；' +
    '正常情况优先用 sync_knowledge_workspace 做轻量增量扫描，只有 sync 后仍有问题文档时再用此工具。',
  schema: z.object({
    workspaceRoot: z
      .string()
      .optional()
      .describe('可选的工作区根目录；省略时默认使用当前激活工作区'),
    ids: z.array(z.string().min(1)).max(100).optional().describe('可选的知识文档 id 列表'),
    statuses: z
      .array(knowledgeIndexStatusSchema)
      .max(4)
      .optional()
      .describe('可选的索引状态过滤'),
    sourceKinds: z
      .array(knowledgeSourceKindSchema)
      .max(5)
      .optional()
      .describe('可选的知识来源类型过滤'),
    limit: z.number().int().positive().max(100).optional().describe('最多重建多少条记录'),
    includeOutdated: z
      .boolean()
      .optional()
      .describe('是否包含 provider/model/runtime 过期的 ready 记录'),
  }),
  permissions: ['memory:write'],
  isConcurrencySafe: () => false,
  execute: async ({ workspaceRoot, ids, statuses, sourceKinds, limit, includeOutdated }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveWorkspaceRoot = resolveWorkspaceRoot(workspaceRoot, ctx)
    const result = await ctx.knowledge.reindexKnowledge({
      workspaceRoot: effectiveWorkspaceRoot,
      ids,
      statuses,
      sourceKinds,
      limit,
      includeOutdated,
    })

    return {
      reindexed: true,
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
  description:
    '按文本和语义相关性搜索当前工作区的 knowledge。' +
    '适合显式召回文档知识、代码知识，以及解释为什么命中了某些知识片段。',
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
  isConcurrencySafe: () => true,
  execute: async ({ query, workspaceRoot, sourceKinds, pathHints, symbolHints, documentIds, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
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

export const knowledgeTools = {
  get_knowledge_diagnostics: getKnowledgeDiagnostics,
  sync_knowledge_workspace: syncKnowledgeWorkspace,
  reindex_knowledge: reindexKnowledge,
  search_knowledge: searchKnowledge,
}
