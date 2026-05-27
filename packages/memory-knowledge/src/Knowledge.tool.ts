import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type { KnowledgeSourceKind } from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { KnowledgeReadCapability, KnowledgeWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'
import { knowledgeSourceKindSchema, resolveWorkspaceRoot } from './KnowledgeTools'

/** 查看 knowledge 索引健康状态。 */
const getKnowledgeDiagnostics: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'knowledge',
    description: '查看 knowledge 索引诊断信息。',
    suitable: ['需要确认文档总量、索引状态、过期数量、快照追踪或向量索引状态。'],
    forbidden: ['不要用它同步或搜索知识。'],
    usage: ['无需参数。'],
    examples: ['查看诊断：get_knowledge_diagnostics({})。'],
    notes: ['只返回索引健康信息。'],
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
    description: '同步工作区 knowledge 文档索引。',
    suitable: ['需要让当前工作区文档、配置或代码知识进入可检索索引。'],
    forbidden: ['不要把它当作全文搜索工具。'],
    protocol: ['先确认 workspaceRoot；同步完成后再 search_knowledge 检索。'],
    usage: ['可传 workspaceRoot；需要跳过短时 TTL 时传 force=true。'],
    examples: ['强制同步：sync_knowledge_workspace({ workspaceRoot: "/repo", force: true })。'],
    notes: ['会增量扫描并清理已删除或不可见的旧知识记录。'],
  }),
  schema: z.object({
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选的工作区根目录。',
          notes: ['省略时默认使用当前激活工作区。'],
        })
      ),
    force: z.boolean().optional().describe(
      parameterDescription({
        description: '是否跳过短时 TTL 并强制重新同步。',
      })
    ),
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
    description: '按文本和语义相关性搜索工作区 knowledge。',
    suitable: ['需要显式召回文档知识、代码知识，或解释命中的知识片段。'],
    forbidden: ['不要用它代替直接读取已知文件。'],
    usage: ['传 query；可用 sourceKinds、pathHints、symbolHints 或 documentIds 缩小范围。'],
    examples: ['搜索认证知识：search_knowledge({ query: "auth token refresh", limit: 5 })。'],
    notes: ['搜索绑定一个明确工作区。'],
  }),
  schema: z.object({
    query: z.string().trim().min(1).describe(
      parameterDescription({
        description: '需要检索的知识查询语句。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选的工作区根目录。',
          notes: ['省略时默认使用当前激活工作区。'],
        })
      ),
    sourceKinds: z
      .array(knowledgeSourceKindSchema)
      .max(5)
      .optional()
      .describe(
        parameterDescription({
          description: '可选的知识来源类型过滤。',
          values: [
            'markdown：Markdown 文档。',
            'text：纯文本资料。',
            'json：JSON 数据。',
            'config：配置文件。',
            'code：代码知识。',
          ],
        })
      ),
    pathHints: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe(
        parameterDescription({
          description: '可选的路径提示。',
          usage: ['用于提升相关文件的召回排序。'],
        })
      ),
    symbolHints: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe(
        parameterDescription({
          description: '可选的符号提示。',
          usage: ['用于提升相关代码知识的召回排序。'],
        })
      ),
    documentIds: z
      .array(z.string().min(1))
      .max(100)
      .optional()
      .describe(
        parameterDescription({
          description: '可选的知识文档 id 过滤范围。',
        })
      ),
    limit: z.number().int().positive().max(20).optional().describe(
      parameterDescription({
        description: '返回结果的最大数量。',
      })
    ),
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
const knowledgeTools = {
  get_knowledge_diagnostics: getKnowledgeDiagnostics,
  sync_knowledge_workspace: syncKnowledgeWorkspace,
  search_knowledge: searchKnowledge,
}
export { knowledgeTools }
