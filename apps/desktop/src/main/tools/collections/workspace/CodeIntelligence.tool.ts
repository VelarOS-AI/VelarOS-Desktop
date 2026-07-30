/**
 * CodeGraph 驱动的代码智能工具（provider-neutral 名称与契约）。
 */
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { codingAnalysisTools, defineWorkspaceVelaTool } from '@velaros-ai/workspace/agent'
import { z } from 'zod'

import { codeIntelligenceService } from '../../../codeIntelligence/Runtime'

import { executeLanguageServiceAction } from './CodeIntelligenceFallback'
import { codingLanguageNavigationTools } from './LanguageNavigation.tool'

/** provider 侧符号种类的闭集类型（真身在 Platform，这里按调用签名反查，不另抄一份类型）。 */
type CodeNodeKind = NonNullable<Parameters<typeof codeIntelligenceService.searchNodes>[0]['kind']>

/**
 * 闭集的运行时投影。`satisfies Record<CodeNodeKind, true>` 是**编译期咬合**：
 * Platform 那边加一个 kind 而这里没跟上，本文件直接编译不过——比"漏了也没人知道"强。
 * 之所以需要运行时一份：schema 对 `kind` 收的是自由字符串（宽容工具不能因为拼错就整条拒绝），
 * 所以必须在这一层判断它到底是不是合法种类。
 */
const CodeNodeKinds = {
  file: true,
  function: true,
  method: true,
  class: true,
  interface: true,
  type: true,
  enum: true,
  variable: true,
  property: true,
  route: true,
  module: true,
  other: true,
} satisfies Record<CodeNodeKind, true>

/**
 * 把模型给的自由字符串收敛成合法 kind；**认不出就当没传**（放宽到全类型搜索），
 * 而不是原样透传。透传的后果是 provider 用一个不存在的种类过滤，稳定返回空结果——
 * 模型只会看到"没搜到"，无从知道是自己把 kind 写错了。
 */
function toCodeNodeKind(value: LooseOptional<string>): CodeNodeKind | undefined {
  const normalized = value?.trim().toLowerCase()
  return normalized && Object.hasOwn(CodeNodeKinds, normalized)
    ? (normalized as CodeNodeKind)
    : undefined
}

const codeSearchSymbols = defineWorkspaceVelaTool<{ query: string; kind?: string; limit?: number }>(
  {
    name: 'code_search_symbols',
    role: 'inspect',
    category: 'workspace-inspect',
    summary: '在代码知识图中按名称搜索符号。',
    suitable: ['需要跨文件定位类、函数、方法等符号，并继续使用 CodeGraph nodeId/关系图时。'],
    forbidden: ['不能替代全文 grep；字面量搜索请用 ws_search。'] as [
      '不能替代全文 grep；字面量搜索请用 ws_search。',
    ],
    notes: [
      '需要项目已执行 CodeGraph 索引；只要语言服务即时符号搜索时改用 find_symbols。',
      'limit 上限 50，超出自动钳制。',
    ],
    usage: ['传 query；可选 kind、limit。'],
    examples: [{ query: 'UserService' }],
    permissions: ['fs:read'],
    schema: z.object({
      query: z.string().min(1),
      kind: z.string().optional(),
      limit: z
        .number()
        .transform((value) => Math.min(50, Math.max(1, Math.round(value))))
        .optional()
        .default(20),
    }),
    async execute(input, ctx) {
      const provider = codeIntelligenceService.resolveProvider(ctx.workspace.getRootPath())
      const limit = input.limit ?? 20
      const results = await provider.searchNodes({
        projectRoot: ctx.workspace.getRootPath(),
        query: input.query,
        kind: toCodeNodeKind(input.kind),
        limit,
      })
      return {
        results: results.slice(0, limit).map((r) => ({
          id: r.node.id,
          name: r.node.name,
          kind: r.node.kind,
          path: r.node.filePath,
          score: r.score,
          line: r.node.range.startLine,
        })),
        truncated: results.length > limit,
      }
    },
  }
)

const codeBuildContext = defineWorkspaceVelaTool<{ task: string; maxNodes?: number }>({
  name: 'code_build_context',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '为任务构建相关代码上下文（知识图）。',
  suitable: ['回答架构/流程类问题前一次性拉取相关代码。'],
  forbidden: ['索引未就绪时可能返回空上下文。'] as ['索引未就绪时可能返回空上下文。'],
  notes: ['优先用于架构/流程类问题。', 'maxNodes 上限 40，超出自动钳制。'],
  usage: ['传自然语言 task 描述。'],
  examples: [{ task: 'how does login flow work' }],
  permissions: ['fs:read'],
  schema: z.object({
    task: z.string().min(1),
    maxNodes: z
      .number()
      .transform((value) => Math.min(40, Math.max(1, Math.round(value))))
      .optional()
      .default(20),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const result = await provider.buildContext({
      projectRoot: root,
      task: input.task,
      maxNodes: input.maxNodes,
      maxChars: 30_000,
      includeCode: true,
      format: 'markdown',
    })
    return {
      snippets: result.snippets.map((s) => ({
        path: s.path,
        name: s.name,
        content: s.content.slice(0, 8000),
        truncated: s.truncated,
      })),
      truncated: result.truncated,
    }
  },
})

const codeExplore = defineWorkspaceVelaTool<{ nodeIds: string[] }>({
  name: 'code_explore',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '探索多个相关符号的源码与关系图。',
  suitable: ['需要一次查看多个关联符号时。'],
  forbidden: ['nodeIds 无效时返回空。'] as ['nodeIds 无效时返回空。'],
  notes: ['输出有字符上限。'],
  usage: ['传 nodeIds 数组。'],
  examples: [{ nodeIds: ['function:abc'] }],
  permissions: ['fs:read'],
  schema: z.object({
    nodeIds: z.array(z.string().min(1)).min(1).max(12),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const result = await provider.explore({
      projectRoot: root,
      nodeIds: input.nodeIds,
      maxFiles: 12,
    })
    return {
      relationshipMap: result.relationshipMap.slice(0, 30_000),
      truncated: result.truncated,
    }
  },
})

const codeTrace = defineWorkspaceVelaTool<{ fromSymbol: string; toSymbol: string }>({
  name: 'code_trace',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '追踪两个符号之间的调用/依赖路径。',
  suitable: ['回答“X 如何到达 Y”类问题。'],
  forbidden: ['符号未解析时可能无路径。'] as ['符号未解析时可能无路径。'],
  notes: ['适合“X 如何到达 Y”类问题。'],
  usage: ['传 fromSymbol、toSymbol。'],
  examples: [{ fromSymbol: 'handleRequest', toSymbol: 'saveUser' }],
  permissions: ['fs:read'],
  schema: z.object({
    fromSymbol: z.string().min(1),
    toSymbol: z.string().min(1),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const result = await provider.trace({
      projectRoot: root,
      fromSymbol: input.fromSymbol,
      toSymbol: input.toSymbol,
    })
    return {
      hops: result.hops.map((h) => h.content.slice(0, 4000)),
      truncated: result.truncated,
    }
  },
})

const codeReadNode = defineWorkspaceVelaTool<{ nodeId: string }>({
  name: 'code_read_node',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '读取知识图中单个符号的源码。',
  suitable: ['已知 node id 时需要源码正文。'],
  forbidden: ['nodeId 不存在时返回空。'] as ['nodeId 不存在时返回空。'],
  notes: ['源码输出有长度截断。'],
  usage: ['传 nodeId。'],
  examples: [{ nodeId: 'function:abc' }],
  permissions: ['fs:read'],
  schema: z.object({ nodeId: z.string().min(1) }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const code = await provider.getCodeForNode({ projectRoot: root, nodeId: input.nodeId })
    return { code: (code ?? '').slice(0, 20_000), truncated: (code?.length ?? 0) > 20_000 }
  },
})

const codeCallers = defineWorkspaceVelaTool<{ nodeId: string; depth?: number }>({
  name: 'code_callers',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查找调用指定符号的代码。',
  suitable: ['影响分析、重构前确认调用方。'],
  forbidden: ['动态分派可能不完整。'] as ['动态分派可能不完整。'],
  notes: ['结果列表有上限。', 'depth 范围 [1,5]，超出自动钳制。'],
  usage: ['传 nodeId。'],
  examples: [{ nodeId: 'function:abc' }],
  permissions: ['fs:read'],
  schema: z.object({
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const usages = await provider.getCallers({
      projectRoot: root,
      nodeId: input.nodeId,
      depth: input.depth,
    })
    return {
      callers: usages.slice(0, 30).map((u) => ({
        name: u.node.name,
        path: u.node.filePath,
        line: u.node.range.startLine,
      })),
    }
  },
})

const codeCallees = defineWorkspaceVelaTool<{ nodeId: string; depth?: number }>({
  name: 'code_callees',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查找指定符号调用的下游代码。',
  suitable: ['理解实现细节、追踪调用链。'],
  forbidden: ['间接调用可能未完全展开。'] as ['间接调用可能未完全展开。'],
  notes: ['结果列表有上限。', 'depth 范围 [1,5]，超出自动钳制。'],
  usage: ['传 nodeId。'],
  examples: [{ nodeId: 'function:abc' }],
  permissions: ['fs:read'],
  schema: z.object({
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const usages = await provider.getCallees({
      projectRoot: root,
      nodeId: input.nodeId,
      depth: input.depth,
    })
    return {
      callees: usages.slice(0, 30).map((u) => ({
        name: u.node.name,
        path: u.node.filePath,
        line: u.node.range.startLine,
      })),
    }
  },
})

const codeImpact = defineWorkspaceVelaTool<{ nodeId: string; depth?: number }>({
  name: 'code_impact',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '分析修改某符号的影响半径。',
  suitable: ['已知 CodeGraph nodeId 且需要图关系聚合计数时。'],
  forbidden: ['启发式边可能高估影响。'] as ['启发式边可能高估影响。'],
  notes: [
    '返回聚合计数，非完整图导出；按文件/符号名做语言服务影响分析时改用 analyze_symbol_impact。',
    'depth 范围 [1,5]，超出自动钳制。',
  ],
  usage: ['传 nodeId、可选 depth。'],
  examples: [{ nodeId: 'function:abc' }],
  permissions: ['fs:read'],
  schema: z.object({
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const graph = await provider.getImpactRadius({
      projectRoot: root,
      nodeId: input.nodeId,
      depth: input.depth,
    })
    return {
      nodeCount: graph.nodes.length,
      edgeCount: graph.edges.length,
      truncated: !!graph.truncated,
    }
  },
})

const codeTypeHierarchy = defineWorkspaceVelaTool<{ nodeId: string }>({
  name: 'code_type_hierarchy',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查看类/接口的类型层次（extends/implements 相关符号）。',
  suitable: ['重构继承链、确认接口实现关系时。'],
  forbidden: ['非类型符号可能返回空图。'] as ['非类型符号可能返回空图。'],
  notes: ['基于 CodeGraph 符号搜索与 explore 聚合。'],
  usage: ['传 nodeId。'],
  examples: [{ nodeId: 'class:abc' }],
  permissions: ['fs:read'],
  schema: z.object({ nodeId: z.string().min(1) }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const graph = await provider.getTypeHierarchy({ projectRoot: root, nodeId: input.nodeId })
    return {
      nodes: graph.nodes.slice(0, 24).map((n) => ({
        id: n.id,
        name: n.name,
        kind: n.kind,
        path: n.filePath,
        line: n.range.startLine,
      })),
      truncated: !!graph.truncated,
    }
  },
})

const codeFileDependencies = defineWorkspaceVelaTool<{ path: string }>({
  name: 'code_file_dependencies',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '列出某源文件的相对导入依赖（项目内路径）。',
  suitable: ['梳理模块边界、评估改动影响范围时。'],
  forbidden: ['外部 npm 包不会出现在依赖列表中。'] as ['外部 npm 包不会出现在依赖列表中。'],
  notes: ['解析相对 import 并对照已索引文件列表。'],
  usage: ['传项目相对 path。'],
  examples: [{ path: 'src/main/index.ts' }],
  permissions: ['fs:read'],
  schema: z.object({ path: z.string().min(1) }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const dependencies = await provider.getFileDependencies({ projectRoot: root, path: input.path })
    return { path: input.path, dependencies: dependencies.slice(0, 40) }
  },
})

const codeFindCycles = defineWorkspaceVelaTool<{ maxFiles?: number }>({
  name: 'code_find_cycles',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '在已索引文件的相对导入图中查找循环依赖。',
  suitable: ['架构审查、拆分模块前定位环。'],
  forbidden: ['仅覆盖采样文件子集，超大仓库可能不完整。'] as [
    '仅覆盖采样文件子集，超大仓库可能不完整。',
  ],
  notes: ['默认扫描最多 60 个已索引文件。', 'maxFiles 范围 [10,120]，超出自动钳制。'],
  usage: ['可选 maxFiles 提示采样规模（当前实现固定上限）。'],
  examples: [{}],
  permissions: ['fs:read'],
  schema: z.object({
    maxFiles: z
      .number()
      .transform((value) => Math.min(120, Math.max(10, Math.round(value))))
      .optional(),
  }),
  async execute(_input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const cycles = await provider.findCircularDependencies({ projectRoot: root })
    return { cycles: cycles.slice(0, 12), truncated: cycles.length > 12 }
  },
})

const codeFindDeadCode = defineWorkspaceVelaTool<{ limit?: number }>({
  name: 'code_find_dead_code',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '启发式查找无调用方的函数/方法（候选死代码）。',
  suitable: ['清理未使用实现前的候选列表。'],
  forbidden: ['动态调用、反射、导出 API 可能被误判。'] as ['动态调用、反射、导出 API 可能被误判。'],
  notes: ['以 callers 为空为条件，结果需人工确认。', 'limit 上限 80，超出自动钳制。'],
  usage: ['可选 limit（默认 30）。'],
  examples: [{ limit: 20 }],
  permissions: ['fs:read'],
  schema: z.object({
    limit: z
      .number()
      .transform((value) => Math.min(80, Math.max(1, Math.round(value))))
      .optional()
      .default(30),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const nodes = await provider.findDeadCode({ projectRoot: root, limit: input.limit })
    return {
      candidates: nodes.slice(0, input.limit ?? 30).map((n) => ({
        id: n.id,
        name: n.name,
        path: n.filePath,
        line: n.range.startLine,
        exported: n.isExported,
      })),
    }
  },
})

const codeRoutingManifest = defineWorkspaceVelaTool<{ framework?: string }>({
  name: 'code_routing_manifest',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '获取项目路由清单（route 类符号）。',
  suitable: ['理解 HTTP/API 路由与 handler 映射时。'],
  forbidden: ['非路由框架项目可能返回 null。'] as ['非路由框架项目可能返回 null。'],
  notes: ['依赖 CodeGraph 对 route 节点的索引。'],
  usage: ['可选 framework 过滤搜索词。'],
  examples: [{ framework: 'next' }],
  permissions: ['fs:read'],
  schema: z.object({
    framework: z.string().optional(),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const provider = codeIntelligenceService.resolveProvider(root)
    const manifest = await provider.getRoutingManifest({
      projectRoot: root,
      framework: input.framework,
    })
    if (!manifest) return { framework: null, entries: [] }
    return {
      framework: manifest.framework,
      entries: manifest.entries.slice(0, 40),
    }
  },
})

const codeBuildIndex = defineWorkspaceVelaTool<{ force?: boolean }>({
  name: 'code_build_index',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '为当前项目强制构建 CodeGraph 索引（绕过项目完整性检查）。',
  suitable: ['项目结构不完整但仍需要符号级图谱能力时主动建图。'],
  forbidden: ['不修改源码；仅构建/刷新索引数据库。'] as ['不修改源码；仅构建/刷新索引数据库。'],
  notes: ['会启动 CodeGraph 后端并写入 .codegraph 索引；首次构建可能较慢。'],
  usage: ['无需参数；可选 force=true 强制重建。'],
  examples: [{}],
  permissions: ['fs:read'],
  schema: z.object({
    force: z.boolean().optional().default(true),
  }),
  async execute(input, ctx) {
    const root = ctx.workspace.getRootPath()
    const result = await codeIntelligenceService.warmupProject({
      projectRoot: root,
      force: input.force ?? true,
    })
    const diag = result.diagnostics
    return {
      initialized: result.initialized,
      providerId: diag.providerId,
      fileCount: diag.stats?.fileCount ?? 0,
      nodeCount: diag.stats?.nodeCount ?? 0,
      edgeCount: diag.stats?.edgeCount ?? 0,
      watching: diag.watching,
      lastError: toNullable(diag.lastError),
    }
  },
})

const codeIndexStatus = defineWorkspaceVelaTool<Record<string, never>>({
  name: 'code_index_status',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查看当前项目的 CodeGraph 索引健康状态。',
  suitable: ['索引失败、符号缺失时诊断。'],
  forbidden: ['不能代替重新索引项目。'] as ['不能代替重新索引项目。'],
  notes: ['无参数。'],
  usage: ['无参数。'],
  examples: [{}],
  permissions: ['fs:read'],
  schema: z.object({}),
  async execute(_input, ctx) {
    const root = ctx.workspace.getRootPath()
    const status = await codeIntelligenceService.getStatus({ projectRoot: root })
    return {
      providerId: status.providerId,
      healthy: status.healthy,
      initialized: status.initialized,
      watching: status.watching,
      fileCount: status.stats?.fileCount ?? 0,
      nodeCount: status.stats?.nodeCount ?? 0,
      edgeCount: status.stats?.edgeCount ?? 0,
      frameworks: status.stats?.frameworks ?? [],
      backend: status.backend,
      journalMode: status.journalMode,
      lastError: status.lastError,
    }
  },
})

const languageFallbackCommonSchema = {
  language: z.string().optional(),
  cwd: z.string().optional(),
  limit: z
    .number()
    .transform((value) => Math.min(200, Math.max(1, Math.round(value))))
    .optional(),
  extensions: z.array(z.string().min(1)).max(20).optional(),
  maxDepth: z
    .number()
    .transform((value) => Math.min(16, Math.max(0, Math.round(value))))
    .optional(),
}

const codeGraphSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('search_symbols'),
    query: z.string().min(1),
    kind: z.string().optional(),
    limit: z
      .number()
      .transform((value) => Math.min(50, Math.max(1, Math.round(value))))
      .optional()
      .default(20),
  }),
  z.object({
    action: z.literal('build_context'),
    task: z.string().min(1),
    maxNodes: z
      .number()
      .transform((value) => Math.min(40, Math.max(1, Math.round(value))))
      .optional()
      .default(20),
  }),
  z.object({
    action: z.literal('explore'),
    nodeIds: z.array(z.string().min(1)).min(1).max(12),
  }),
  z.object({
    action: z.literal('trace'),
    fromSymbol: z.string().min(1),
    toSymbol: z.string().min(1),
  }),
  z.object({
    action: z.literal('read_node'),
    nodeId: z.string().min(1),
  }),
  z.object({
    action: z.literal('callers'),
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  z.object({
    action: z.literal('callees'),
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  z.object({
    action: z.literal('impact'),
    nodeId: z.string().min(1),
    depth: z
      .number()
      .transform((value) => Math.min(5, Math.max(1, Math.round(value))))
      .optional()
      .default(2),
  }),
  z.object({
    action: z.literal('type_hierarchy'),
    nodeId: z.string().min(1),
  }),
  z.object({
    action: z.literal('file_dependencies'),
    path: z.string().min(1),
  }),
  z.object({
    action: z.literal('find_cycles'),
    maxFiles: z
      .number()
      .transform((value) => Math.min(120, Math.max(10, Math.round(value))))
      .optional(),
  }),
  z.object({
    action: z.literal('find_dead_code'),
    limit: z
      .number()
      .transform((value) => Math.min(80, Math.max(1, Math.round(value))))
      .optional()
      .default(30),
  }),
  z.object({
    action: z.literal('routing_manifest'),
    framework: z.string().optional(),
  }),
  z.object({
    action: z.literal('build_index'),
    force: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('index_status'),
  }),
  z.object({
    action: z.literal('find_symbols'),
    ...languageFallbackCommonSchema,
    query: z.string().optional(),
    path: z.string().optional(),
    exportedOnly: z.boolean().optional(),
    kinds: z.array(z.string().min(1)).max(12).optional(),
    exact: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('list_exports'),
    ...languageFallbackCommonSchema,
    path: z.string().optional(),
    query: z.string().optional(),
    includeReExports: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('find_imports'),
    ...languageFallbackCommonSchema,
    path: z.string().optional(),
    specifier: z.string().optional(),
    kind: z.string().optional(),
    includeExternal: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('find_importers'),
    ...languageFallbackCommonSchema,
    targetPath: z.string().optional(),
    specifier: z.string().optional(),
    path: z.string().optional(),
    includeReExports: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('find_references'),
    ...languageFallbackCommonSchema,
    symbol: z.string().min(1),
    path: z.string().optional(),
    exactWord: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('language_diagnostics'),
    ...languageFallbackCommonSchema,
    path: z.string().min(1),
  }),
  z.object({
    action: z.literal('analyze_symbol_impact'),
    ...languageFallbackCommonSchema,
    symbol: z.string().min(1),
    path: z.string().optional(),
    declarationPath: z.string().optional(),
    kinds: z.array(z.string().min(1)).max(12).optional(),
  }),
  z.object({
    action: z.literal('find_unused_exports'),
    cwd: z.string().optional(),
    path: z.string().optional(),
    extensions: z.array(z.string().min(1)).max(20).optional(),
    excludeIndexFiles: z.boolean().optional(),
    excludePatterns: z.array(z.string()).max(50).optional(),
  }),
  z.object({
    action: z.literal('read_symbol'),
    cwd: z.string().optional(),
    path: z.string().min(1),
    symbol: z.string().min(1),
    context: z
      .number()
      .transform((value) => Math.min(20, Math.max(0, Math.round(value))))
      .optional(),
  }),
])

const codeGraph = defineWorkspaceVelaTool<z.input<typeof codeGraphSchema>>({
  name: 'code_graph',
  role: 'inspect',
  category: 'code-intelligence',
  summary:
    '统一访问 CodeGraph 索引、节点关系、影响面和架构图谱；也含免建图的语言服务即时查引用/查符号。',
  suitable: [
    '需要基于已索引代码图谱做跨文件符号关系、调用链、依赖、死代码或路由分析。',
    '需要语义级查找引用、符号影响面或按符号读源码（语言服务类 action，无需预建索引）。',
    '需要主动构建或检查 CodeGraph 索引状态。',
  ],
  forbidden: [
    '不要用于普通正文搜索；字面量和正则搜索使用 ws_search。',
    '单文件内的简单符号定位不必动用它，ws_symbols 或 ws_search 更省；跨文件语义查引用/影响面才走语言服务类 action。',
  ],
  notes: [
    'nodeId 形如 "kind:name"（如 function:handleRequest、class:UserService），来自 search_symbols / build_context 的返回结果——先查到 nodeId 再传给关系类 action，不要自己编。',
    'depth 是关系遍历层数（1-5，默认 2）：1 只看直接调用方/被调方，越大越深、结果越多越慢。',
    '图谱关系类 action（callers/callees/impact/trace/read_node/type_hierarchy 等）走 CodeGraph 索引，需先建图；按 path/symbol/query 直接查的语言服务类 action 不需预建图。',
    '数量类参数超出范围自动钳制：limit 上限 50（search_symbols）/80（find_dead_code）/200（语言服务类）；maxNodes 上限 40；depth 范围 [1,5]；maxFiles 范围 [10,120]；maxDepth 范围 [0,16]；context 范围 [0,20]。',
  ],
  usage: [
    '传 action，再传该 action 需要的字段：',
    'search_symbols: query(符号名)+可选 kind/limit；build_context: task(自然语言问题)；explore: nodeIds[]。',
    'callers/callees/impact: nodeId+可选 depth；trace: fromSymbol+toSymbol；read_node/type_hierarchy: nodeId。',
    'file_dependencies: path(项目相对路径)；find_cycles: 可选 maxFiles；find_dead_code: 可选 limit；routing_manifest: 可选 framework。',
    'build_index: 可选 force(默认 true 重建)；index_status: 无参数。',
    '语言服务类：按 symbol(+可选 path) 查引用/影响；read_symbol 传 path+symbol(+可选 context 行数)；诊断类传 path。',
  ],
  examples: [
    // 先按名字搜符号拿 nodeId
    { action: 'search_symbols', query: 'UserService', limit: 20 },
    // 按符号类型过滤（kind 如 function/class/method/interface）
    { action: 'search_symbols', query: 'handle', kind: 'function' },
    // 为架构/流程问题一次性拉相关代码
    { action: 'build_context', task: 'how does login flow work' },
    // 谁调用了这个符号（改动前确认影响面）
    { action: 'callers', nodeId: 'function:handleRequest', depth: 2 },
    // 这个符号调用了谁（理解实现）
    { action: 'callees', nodeId: 'function:handleRequest' },
    // 影响半径聚合计数
    { action: 'impact', nodeId: 'function:handleRequest', depth: 2 },
    // 两个符号间的调用路径
    { action: 'trace', fromSymbol: 'handleRequest', toSymbol: 'saveUser' },
    // 读单个符号源码
    { action: 'read_node', nodeId: 'class:UserService' },
    // 某文件的项目内导入依赖
    { action: 'file_dependencies', path: 'src/main/index.ts' },
    // 循环依赖 / 候选死代码
    { action: 'find_cycles' },
    { action: 'find_dead_code', limit: 20 },
    // 语言服务即时查引用（不需预建图）
    { action: 'find_references', symbol: 'UserService', path: 'src/user.ts' },
    // 读文件里某符号的源码 + 上下文行
    { action: 'read_symbol', path: 'src/user.ts', symbol: 'UserService', context: 3 },
    // 索引诊断
    { action: 'index_status' },
  ],
  permissions: ['fs:read'],
  hideWhenUnavailable: true,
  isAvailable: () => codeIntelligenceService.available,
  schema: codeGraphSchema,
  async execute(input, ctx) {
    const parsed = input as z.output<typeof codeGraphSchema>
    switch (parsed.action) {
      case 'search_symbols': {
        const { action: _action, ...args } = parsed
        return codeSearchSymbols.execute(args, ctx)
      }
      case 'build_context': {
        const { action: _action, ...args } = parsed
        return codeBuildContext.execute(args, ctx)
      }
      case 'explore': {
        const { action: _action, ...args } = parsed
        return codeExplore.execute(args, ctx)
      }
      case 'trace': {
        const { action: _action, ...args } = parsed
        return codeTrace.execute(args, ctx)
      }
      case 'read_node': {
        const { action: _action, ...args } = parsed
        return codeReadNode.execute(args, ctx)
      }
      case 'callers': {
        const { action: _action, ...args } = parsed
        return codeCallers.execute(args, ctx)
      }
      case 'callees': {
        const { action: _action, ...args } = parsed
        return codeCallees.execute(args, ctx)
      }
      case 'impact': {
        const { action: _action, ...args } = parsed
        return codeImpact.execute(args, ctx)
      }
      case 'type_hierarchy': {
        const { action: _action, ...args } = parsed
        return codeTypeHierarchy.execute(args, ctx)
      }
      case 'file_dependencies': {
        const { action: _action, ...args } = parsed
        return codeFileDependencies.execute(args, ctx)
      }
      case 'find_cycles': {
        const { action: _action, ...args } = parsed
        return codeFindCycles.execute(args, ctx)
      }
      case 'find_dead_code': {
        const { action: _action, ...args } = parsed
        return codeFindDeadCode.execute(args, ctx)
      }
      case 'routing_manifest': {
        const { action: _action, ...args } = parsed
        return codeRoutingManifest.execute(args, ctx)
      }
      case 'build_index': {
        const { action: _action, ...args } = parsed
        return codeBuildIndex.execute(args, ctx)
      }
      case 'index_status': {
        const { action: _action, ...args } = parsed
        return codeIndexStatus.execute(args, ctx)
      }
      case 'find_symbols': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingLanguageNavigationTools.find_symbols, args, ctx)
      }
      case 'list_exports': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingLanguageNavigationTools.list_exports, args, ctx)
      }
      case 'find_imports': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingLanguageNavigationTools.find_imports, args, ctx)
      }
      case 'find_importers': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingLanguageNavigationTools.find_importers, args, ctx)
      }
      case 'find_references': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(
          codingLanguageNavigationTools.find_references,
          args,
          ctx
        )
      }
      case 'language_diagnostics': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(
          codingLanguageNavigationTools.language_diagnostics,
          args,
          ctx
        )
      }
      case 'analyze_symbol_impact': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(
          codingLanguageNavigationTools.analyze_symbol_impact,
          args,
          ctx
        )
      }
      case 'find_unused_exports': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingAnalysisTools.find_unused_exports, args, ctx)
      }
      case 'read_symbol': {
        const { action: _action, ...args } = parsed
        return executeLanguageServiceAction(codingAnalysisTools.read_symbol, args, ctx)
      }
      default:
        parsed satisfies never
        throw new AppError('VALIDATION', 'Unsupported code_graph action.')
    }
  },
})

const codeIntelligenceTools = {
  code_graph: codeGraph,
}

export { codeIntelligenceTools }
