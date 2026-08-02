/**
 * `development:query-code` 的 Desktop action 实现。
 */
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  createDevelopmentToolApi,
  type DevelopmentCodeIndexApi,
  type DevelopmentIndexQuery,
} from '@velaros-ai/development/runtime'
import type { ProjectToolContext } from '@velaros-ai/project/agent'

import { codeIntelligenceService } from '../../../codeIntelligence/Runtime'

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

async function codeSearchSymbols(
  input: { query: string; kind?: string; limit?: number },
  ctx: ProjectToolContext
) {
  const provider = codeIntelligenceService.resolveProvider(ctx.project.getRootPath())
  const limit = input.limit ?? 20
  const results = await provider.searchNodes({
    projectRoot: ctx.project.getRootPath(),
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
}

async function codeBuildContext(
  input: { task: string; maxNodes?: number },
  ctx: ProjectToolContext
) {
  const root = ctx.project.getRootPath()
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
}

async function codeExplore(input: { nodeIds: string[] }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeTrace(input: { fromSymbol: string; toSymbol: string }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeReadNode(input: { nodeId: string }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
  const provider = codeIntelligenceService.resolveProvider(root)
  const code = await provider.getCodeForNode({ projectRoot: root, nodeId: input.nodeId })
  return { code: (code ?? '').slice(0, 20_000), truncated: (code?.length ?? 0) > 20_000 }
}

async function codeCallers(input: { nodeId: string; depth?: number }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeCallees(input: { nodeId: string; depth?: number }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeImpact(input: { nodeId: string; depth?: number }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeTypeHierarchy(input: { nodeId: string }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeFileDependencies(input: { path: string }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
  const provider = codeIntelligenceService.resolveProvider(root)
  const dependencies = await provider.getFileDependencies({ projectRoot: root, path: input.path })
  return { path: input.path, dependencies: dependencies.slice(0, 40) }
}

async function codeFindCycles(_input: { maxFiles?: number }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
  const provider = codeIntelligenceService.resolveProvider(root)
  const cycles = await provider.findCircularDependencies({ projectRoot: root })
  return { cycles: cycles.slice(0, 12), truncated: cycles.length > 12 }
}

async function codeFindDeadCode(input: { limit?: number }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeRoutingManifest(input: { framework?: string }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeBuildIndex(input: { force?: boolean }, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function codeIndexStatus(_input: Record<string, never>, ctx: ProjectToolContext) {
  const root = ctx.project.getRootPath()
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
}

async function executeDevelopmentIndexQuery(
  input: DevelopmentIndexQuery,
  ctx: ProjectToolContext
): Promise<unknown> {
  const parsed = input
  switch (parsed.action) {
    case 'search_symbols': {
      const { action: _action, ...args } = parsed
      return codeSearchSymbols(args, ctx)
    }
    case 'build_context': {
      const { action: _action, ...args } = parsed
      return codeBuildContext(args, ctx)
    }
    case 'explore': {
      const { action: _action, ...args } = parsed
      return codeExplore(args, ctx)
    }
    case 'trace': {
      const { action: _action, ...args } = parsed
      return codeTrace(args, ctx)
    }
    case 'read_node': {
      const { action: _action, ...args } = parsed
      return codeReadNode(args, ctx)
    }
    case 'callers': {
      const { action: _action, ...args } = parsed
      return codeCallers(args, ctx)
    }
    case 'callees': {
      const { action: _action, ...args } = parsed
      return codeCallees(args, ctx)
    }
    case 'impact': {
      const { action: _action, ...args } = parsed
      return codeImpact(args, ctx)
    }
    case 'type_hierarchy': {
      const { action: _action, ...args } = parsed
      return codeTypeHierarchy(args, ctx)
    }
    case 'file_dependencies': {
      const { action: _action, ...args } = parsed
      return codeFileDependencies(args, ctx)
    }
    case 'find_cycles': {
      const { action: _action, ...args } = parsed
      return codeFindCycles(args, ctx)
    }
    case 'find_dead_code': {
      const { action: _action, ...args } = parsed
      return codeFindDeadCode(args, ctx)
    }
    case 'routing_manifest': {
      const { action: _action, ...args } = parsed
      return codeRoutingManifest(args, ctx)
    }
    case 'build_index': {
      const { action: _action, ...args } = parsed
      return codeBuildIndex(args, ctx)
    }
    case 'index_status': {
      const { action: _action, ...args } = parsed
      return codeIndexStatus(args, ctx)
    }
    default:
      parsed satisfies never
      throw new AppError('VALIDATION', 'Unsupported development:query-code action.')
  }
}

const desktopDevelopmentCodeIndexApi: DevelopmentCodeIndexApi = {
  isAvailable: () => codeIntelligenceService.available,
  query: executeDevelopmentIndexQuery,
}

const desktopDevelopmentToolApi = createDevelopmentToolApi(desktopDevelopmentCodeIndexApi)

export { desktopDevelopmentToolApi }
