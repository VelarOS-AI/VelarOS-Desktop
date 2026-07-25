import { resolve } from 'node:path'

import { isEmpty,last, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type CodeContextRequest,
  type CodeContextResult,
  type CodeDeadCodeRequest,
  type CodeDefinitionRequest,
  type CodeEdge,
  type CodeExploreRequest,
  type CodeExploreResult,
  type CodeFileNodeRequest,
  type CodeFileRequest,
  type CodeFileSymbolRequest,
  CodeGraphProviderCapabilities,
  type CodeGraphViewRequest,
  type CodeIndexDiagnostics,
  type CodeIndexResult,
  type CodeIndexStatus,
  type CodeIntelligenceConfig,
  type CodeLocation,
  type CodeNode,
  type CodeNodeDepthRequest,
  type CodeNodeRequest,
  type CodeNodeSearchRequest,
  type CodeProjectInput,
  type CodeProjectWarmupInput,
  type CodeProjectWatchInput,
  type CodeReferenceRequest,
  type CodeRelevantContextRequest,
  type CodeRoutingManifest,
  type CodeRoutingManifestRequest,
  type CodeSearchResult,
  type CodeSubgraph,
  type CodeSymbol,
  type CodeSyncResult,
  type CodeTraceRequest,
  type CodeTraceResult,
  type CodeUsage,
  type CodeWatchResult,
  DefaultCodeIntelligenceConfig,
} from '@velaros-ai/core/types'

import { codeIntelligenceError } from '../errors'
import type { CodeIntelligenceProvider } from '../Provider'

import type { CodeGraphLaunchSpec } from './CodeGraphBinaryResolver'
import { codeGraphBinaryResolver } from './CodeGraphBinaryResolver'
import { type CodeGraphCli } from './CodeGraphCli'
import { codeGraphMcpSessionRegistry } from './CodeGraphMcpSession'
import { AsyncSemaphore } from './concurrency'
import {
  extractImportSpecifiers,
  inferFrameworkLabels,
  normalizePortablePath,
  parseCodeGraphNode,
  parseCodeGraphSymbols,
  resolveImportToProjectPath,
} from './normalize'
import { readProjectSourceUtf8 } from './ProjectSourceReader'
import { extractDeclaredSymbolNames, extractIdentifierAtPosition } from './symbolExtraction'

/** 文件依赖图全图默认/上限节点数，以及局部 BFS 默认/上限跳数。 */
const DEFAULT_GRAPH_MAX_NODES = 300
const GRAPH_MAX_NODES_CAP = 600
const DEFAULT_GRAPH_LOCAL_DEPTH = 2
const GRAPH_LOCAL_DEPTH_CAP = 5
/** 构建邻接表时扫描的最大文件数，避免超大仓库读取过多文件。 */
const GRAPH_MAX_SCANNED_FILES = 600
const GRAPH_DEPENDENCY_READ_CONCURRENCY = 16

interface FileAdjacency {
  files: string[]
  totalFileCount: number
  forward: Map<string, string[]>
  reverse: Map<string, string[]>
}

interface FileAdjacencyCacheEntry {
  scannedFileLimit: number
  promise: Promise<FileAdjacency>
}

interface GraphPathSelection {
  paths: string[]
  included: Set<string>
  truncated: boolean
}

const GRAPH_LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  rb: 'ruby',
  php: 'php',
  cs: 'csharp',
  cpp: 'cpp',
  c: 'c',
  css: 'css',
  json: 'json',
}

function languageFromPath(path: string): string {
  const ext = last(path.split('.'))?.toLowerCase() ?? ''
  return GRAPH_LANGUAGE_BY_EXTENSION[ext] ?? 'other'
}

class CodeGraphProvider implements CodeIntelligenceProvider {
  readonly id = 'codegraph'
  readonly label = 'CodeGraph'
  readonly capabilities = CodeGraphProviderCapabilities

  private launch: Nullable<CodeGraphLaunchSpec> = null
  private lastDiagnostics: CodeIndexDiagnostics = this.buildUnavailableDiagnostics()
  private readonly nodeByIdCache = new Map<string, Map<string, CodeNode>>()
  private readonly nodesInFileCache = new Map<string, Map<string, CodeNode[]>>()
  private readonly fileAdjacencyCache = new Map<string, FileAdjacencyCacheEntry>()

  constructor(
    private readonly cli: CodeGraphCli,
    private readonly config: CodeIntelligenceConfig = DefaultCodeIntelligenceConfig
  ) {}

  public get diagnostics(): CodeIndexDiagnostics {
    return this.lastDiagnostics
  }

  private ensureLaunch(): CodeGraphLaunchSpec {
    if (this.launch) return this.launch
    const resolved = codeGraphBinaryResolver.resolve()
    if (!resolved) {
      throw codeIntelligenceError(
        'provider-unavailable',
        '本地 CodeGraph 平台包未安装。请在本仓库执行 bun install 并确保 @colbymchenry/codegraph-<platform>-<arch> 已解析。'
      )
    }
    this.launch = resolved
    this.lastDiagnostics = {
      providerId: 'codegraph',
      providerLabel: this.label,
      version: resolved.version,
      initialized: false,
      indexing: false,
      watching: false,
      pendingFiles: [],
      binaryPath: resolved.command,
    }
    return resolved
  }

  public async initializeProject(input: CodeProjectInput): Promise<CodeIndexResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    await this.cli.init(root, launch)
    return this.warmupProject({ projectRoot: root, force: true })
  }

  public async warmupProject(input: CodeProjectWarmupInput): Promise<CodeIndexResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    await this.cli.index(root, launch, true)
    if (input.force) {
      await codeGraphMcpSessionRegistry.closeProject(root)
      this.clearProjectCaches(root)
    }
    if (this.config.autoWatch) {
      await codeGraphMcpSessionRegistry.getOrCreate(root, launch)
    }
    const status = await this.refreshStatus(root)
    return {
      initialized: status.initialized,
      indexed: status.healthy,
      synced: true,
      stats: toNullable(status.stats),
      diagnostics: status,
    }
  }

  public async syncProject(input: CodeProjectInput): Promise<CodeSyncResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    await this.cli.sync(root, launch)
    this.clearProjectCaches(root)
    const status = await this.refreshStatus(root)
    return {
      changed: true,
      stats: toNullable(status.stats),
      diagnostics: status,
    }
  }

  public async watchProject(input: CodeProjectWatchInput): Promise<CodeWatchResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    if (input.enabled) {
      await codeGraphMcpSessionRegistry.getOrCreate(root, launch)
    } else {
      await codeGraphMcpSessionRegistry.closeProject(root)
    }
    return { watching: codeGraphMcpSessionRegistry.isWatching(root) }
  }

  public async unwatchProject(input: CodeProjectInput): Promise<void> {
    await codeGraphMcpSessionRegistry.closeProject(resolve(input.projectRoot))
  }

  public async closeProject(input: CodeProjectInput): Promise<void> {
    const root = resolve(input.projectRoot)
    await codeGraphMcpSessionRegistry.closeProject(root)
    this.clearProjectCaches(root)
  }

  public async getStatus(input: CodeProjectInput): Promise<CodeIndexStatus> {
    return this.refreshStatus(resolve(input.projectRoot))
  }

  public async searchNodes(input: CodeNodeSearchRequest): Promise<CodeSearchResult[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    return this.cli.query(root, launch, input.query, {
      kind: input.kind,
      limit: input.limit ?? 20,
    })
  }

  public async getNodesInFile(input: CodeFileNodeRequest): Promise<CodeNode[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const path = normalizePortablePath(root, input.path)
    const fileCache = this.nodesInFileCache.get(root)
    const cached = fileCache?.get(path)
    if (cached) return cached

    const nodes = await this.loadNodesInFile(root, launch, path)
    let cacheForRoot = this.nodesInFileCache.get(root)
    if (!cacheForRoot) {
      cacheForRoot = new Map()
      this.nodesInFileCache.set(root, cacheForRoot)
    }
    cacheForRoot.set(path, nodes)
    for (const node of nodes) {
      this.rememberNode(root, node)
    }
    return nodes
  }

  public async getNode(input: CodeNodeRequest): Promise<Nullable<CodeNode>> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const resolved = await this.resolveNodeById(root, launch, input.nodeId)
    if (resolved) return resolved

    const symbol = input.nodeId.includes(':')
      ? input.nodeId.split(':').slice(2).join(':')
      : input.nodeId
    if (!symbol.trim()) return null

    const result = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_node', {
      symbol,
      includeCode: false,
    })
    const fromSearch = await this.cli.query(root, launch, symbol, { limit: 5 })
    const hit = fromSearch.find((entry) => entry.node.id === input.nodeId) ?? fromSearch[0]
    if (hit) return hit.node

    if (result.text.trim())
      return parseCodeGraphNode(root, {
        id: input.nodeId,
        kind: 'other',
        name: symbol,
        qualifiedName: symbol,
        filePath: '',
        startLine: 1,
        endLine: 1,
        startColumn: 1,
        endColumn: 1,
      })

    return null
  }

  public async listSymbols(input: CodeFileSymbolRequest): Promise<CodeSymbol[]> {
    const nodes = await this.getNodesInFile({
      projectRoot: input.projectRoot,
      path: input.path,
    })
    return parseCodeGraphSymbols(resolve(input.projectRoot), nodes)
  }

  public async getDefinition(input: CodeDefinitionRequest): Promise<CodeLocation[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const symbol = await this.resolveDefinitionSymbol(root, input)
    const results = symbol ? await this.cli.query(root, launch, symbol, { limit: 8 }) : []
    return results.map((r) => this.toCodeLocation(r.node))
  }

  public async findReferences(input: CodeReferenceRequest): Promise<CodeLocation[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const symbol = await this.resolveDefinitionSymbol(root, input)
    if (!symbol) return []

    const callers = await this.cli.callers(root, launch, symbol)
    const seen = new Set<string>()
    const locations: CodeLocation[] = []
    for (const usage of callers) {
      if (seen.has(usage.node.id)) continue
      seen.add(usage.node.id)
      locations.push(this.toCodeLocation(usage.node))
    }
    return locations
  }

  public async getCallers(input: CodeNodeDepthRequest): Promise<CodeUsage[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const node = await this.getNode(input)
    if (!node) return []
    return this.cli.callers(root, launch, node.name)
  }

  public async getCallees(input: CodeNodeDepthRequest): Promise<CodeUsage[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const node = await this.getNode(input)
    if (!node) return []
    return this.cli.callees(root, launch, node.name)
  }

  public async getImpactRadius(input: CodeNodeDepthRequest): Promise<CodeSubgraph> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const node = await this.getNode(input)
    if (!node) return { nodes: [], edges: [] }
    const affected = await this.cli.impact(root, launch, node.name, input.depth ?? 2)
    return {
      nodes: [node, ...affected.filter((entry) => entry.id !== node.id)],
      edges: [],
      truncated: affected.length >= 80,
    }
  }

  public async getTypeHierarchy(input: CodeNodeRequest): Promise<CodeSubgraph> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const node = await this.getNode(input)
    if (!node) return { nodes: [], edges: [] }

    const related = await this.cli.query(root, launch, node.name, {
      kind: node.kind === 'interface' ? 'interface' : 'class',
      limit: 24,
    })
    const explore = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_explore', {
      query: `${node.name} extends implements`,
      maxFiles: 8,
    })

    const nodes = [
      node,
      ...related.map((entry) => entry.node).filter((entry) => entry.id !== node.id),
    ]
    return {
      nodes: nodes.slice(0, 32),
      edges: [],
      truncated: explore.text.length > 20_000 || nodes.length >= 32,
    }
  }

  public async findDeadCode(input: CodeDeadCodeRequest): Promise<CodeNode[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const limit = input.limit ?? 30
    const tracked = await this.cli.files(root, launch)
    const dead: CodeNode[] = []
    const seen = new Set<string>()

    for (const file of tracked) {
      if (dead.length >= limit) {
        break
      }

      const nodes = await this.getNodesInFile({ projectRoot: root, path: file.path })
      for (const node of nodes) {
        if (dead.length >= limit) {
          break
        }
        if (node.kind !== 'function' && node.kind !== 'method') {
          continue
        }
        if (seen.has(node.id)) {
          continue
        }
        seen.add(node.id)

        const callers = await this.cli.callers(root, launch, node.name)
        if (!isEmpty(callers)) {
          continue
        }

        dead.push(node)
      }
    }

    return dead.slice(0, limit)
  }

  public async getFileDependencies(input: CodeFileRequest): Promise<string[]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const path = normalizePortablePath(root, input.path)
    const tracked = await this.cli.files(root, launch)
    const indexedPaths = new Set(tracked.map((file) => file.path))
    return this.collectFileDependencies(root, path, indexedPaths)
  }

  private async collectFileDependencies(
    projectRoot: string,
    path: string,
    indexedPaths: Set<string>
  ): Promise<string[]> {
    const content = await readProjectSourceUtf8(projectRoot, path)
    if (!content) return []

    const dependencies = new Set<string>()
    for (const specifier of extractImportSpecifiers(content)) {
      const resolved = resolveImportToProjectPath(projectRoot, path, specifier, indexedPaths)
      if (resolved && resolved !== path) {
        dependencies.add(resolved)
      }
    }

    return [...dependencies].sort((left, right) => left.localeCompare(right, 'en')).slice(0, 80)
  }

  public async getDependencyGraph(input: CodeGraphViewRequest): Promise<CodeSubgraph> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const maxNodes = Math.max(
      1,
      Math.min(input.maxNodes ?? DEFAULT_GRAPH_MAX_NODES, GRAPH_MAX_NODES_CAP)
    )
    const adjacencyScanLimit = input.mode === 'full' ? maxNodes : GRAPH_MAX_SCANNED_FILES
    const adjacency = await this.getFileAdjacency(root, launch, adjacencyScanLimit)

    const selected =
      input.mode === 'local'
        ? this.selectLocalGraphPaths(root, input, adjacency, maxNodes)
        : this.selectFullGraphPaths(adjacency, maxNodes)

    const nodes = selected.paths.map((path) => this.buildFileNode(path))
    const edges: CodeEdge[] = []
    for (const from of selected.paths) {
      for (const to of adjacency.forward.get(from) ?? []) {
        if (selected.included.has(to)) {
          edges.push({
            id: `imports:${from}->${to}`,
            kind: 'imports',
            fromNodeId: `file:${from}`,
            toNodeId: `file:${to}`,
          })
        }
      }
    }

    return { nodes, edges, truncated: selected.truncated }
  }

  /**
   * 构建文件级依赖邻接表（forward = 该文件 import 的文件，reverse = import 该文件的文件）。
   * 仅扫描索引内的文件，依赖解析复用 collectFileDependencies（纯文件读取，无子进程）。
   */
  private async buildFileAdjacency(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    scannedFileLimit: number
  ): Promise<FileAdjacency> {
    const tracked = await this.cli.files(projectRoot, launch)
    const files = tracked.map((file) => file.path).slice(0, scannedFileLimit)
    const indexedPaths = new Set(files)
    const forward = new Map<string, string[]>()
    const reverse = new Map<string, string[]>()
    const dependencyReader = new AsyncSemaphore(GRAPH_DEPENDENCY_READ_CONCURRENCY)

    const dependencyEntries = await Promise.all(
      files.map((path) =>
        dependencyReader.run(
          async () =>
            [path, await this.collectFileDependencies(projectRoot, path, indexedPaths)] as const
        )
      )
    )

    for (const [path, deps] of dependencyEntries) {
      forward.set(path, deps)
      for (const dep of deps) {
        const importers = reverse.get(dep) ?? []
        importers.push(path)
        reverse.set(dep, importers)
      }
    }

    return { files, totalFileCount: tracked.length, forward, reverse }
  }

  private async getFileAdjacency(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    scannedFileLimit: number
  ): Promise<FileAdjacency> {
    const normalizedLimit = Math.max(1, Math.min(scannedFileLimit, GRAPH_MAX_SCANNED_FILES))
    const cached = this.fileAdjacencyCache.get(projectRoot)
    if (cached && cached.scannedFileLimit >= normalizedLimit) return cached.promise

    const entry: FileAdjacencyCacheEntry = {
      scannedFileLimit: normalizedLimit,
      promise: Promise.resolve({
        files: [],
        totalFileCount: 0,
        forward: new Map(),
        reverse: new Map(),
      }),
    }
    const promise = this.buildFileAdjacency(projectRoot, launch, normalizedLimit).catch((error) => {
      if (this.fileAdjacencyCache.get(projectRoot) === entry) {
        this.fileAdjacencyCache.delete(projectRoot)
      }
      throw error
    })
    entry.promise = promise
    this.fileAdjacencyCache.set(projectRoot, entry)
    return promise
  }

  private selectFullGraphPaths(adjacency: FileAdjacency, maxNodes: number): GraphPathSelection {
    const paths = adjacency.files.slice(0, maxNodes)
    return {
      paths,
      included: new Set(paths),
      truncated: adjacency.totalFileCount > paths.length,
    }
  }

  private selectLocalGraphPaths(
    projectRoot: string,
    input: CodeGraphViewRequest,
    adjacency: FileAdjacency,
    maxNodes: number
  ): GraphPathSelection {
    const center = input.centerPath ? normalizePortablePath(projectRoot, input.centerPath) : ''
    if (!center || !adjacency.forward.has(center))
      return {
        paths: [],
        included: new Set(),
        truncated: adjacency.totalFileCount > adjacency.files.length,
      }

    const depth = Math.max(
      1,
      Math.min(input.depth ?? DEFAULT_GRAPH_LOCAL_DEPTH, GRAPH_LOCAL_DEPTH_CAP)
    )
    const included = new Set<string>([center])
    let frontier = [center]
    let reachedNodeLimit = false

    for (let hop = 0; hop < depth && !isEmpty(frontier); hop++) {
      const next: string[] = []
      for (const path of frontier) {
        const neighbors = [
          ...(adjacency.forward.get(path) ?? []),
          ...(adjacency.reverse.get(path) ?? []),
        ]
        for (const neighbor of neighbors) {
          if (included.has(neighbor)) {
            continue
          }
          if (included.size >= maxNodes) {
            reachedNodeLimit = true
            break
          }
          included.add(neighbor)
          next.push(neighbor)
        }
        if (reachedNodeLimit) {
          break
        }
      }
      frontier = next
    }

    return {
      paths: [...included],
      included,
      truncated: adjacency.totalFileCount > adjacency.files.length || reachedNodeLimit,
    }
  }

  private buildFileNode(path: string): CodeNode {
    const name = last(path.split('/')) ?? path
    return {
      id: `file:${path}`,
      kind: 'file',
      name,
      qualifiedName: path,
      filePath: path,
      language: languageFromPath(path),
      range: { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0 },
      isExported: false,
    }
  }

  public async findCircularDependencies(input: CodeProjectInput): Promise<string[][]> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const tracked = await this.cli.files(root, launch).then((files) => files.slice(0, 60))
    const indexedPaths = new Set(tracked.map((file) => file.path))
    const graph = new Map<string, string[]>()

    for (const file of tracked) {
      const deps = await this.collectFileDependencies(root, file.path, indexedPaths)
      graph.set(file.path, deps)
    }

    const cycles: string[][] = []
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const stack: string[] = []

    const visit = (node: string) => {
      if (visiting.has(node)) {
        const start = stack.indexOf(node)
        if (start >= 0) {
          cycles.push([...stack.slice(start), node])
        }
        return
      }
      if (visited.has(node)) return

      visiting.add(node)
      stack.push(node)
      for (const next of graph.get(node) ?? []) {
        visit(next)
      }
      stack.pop()
      visiting.delete(node)
      visited.add(node)
    }

    for (const file of graph.keys()) {
      visit(file)
      if (cycles.length >= 12) {
        break
      }
    }

    return cycles
      .map((cycle) => cycle.filter((path, index, paths) => path && paths.indexOf(path) === index))
      .filter((cycle) => cycle.length >= 2)
      .slice(0, 12)
  }

  public async buildContext(input: CodeContextRequest): Promise<CodeContextResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const result = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_context', {
      task: input.task,
      maxNodes: input.maxNodes ?? 20,
      includeCode: input.includeCode ?? true,
    })
    const maxChars = input.maxChars ?? this.config.maxContextChars
    const text = result.text.slice(0, maxChars)
    return {
      task: input.task,
      format: input.format ?? 'markdown',
      snippets: [
        {
          nodeId: 'context',
          path: '',
          name: 'context',
          kind: 'other',
          content: text,
          truncated: result.text.length > maxChars,
        },
      ],
      truncated: result.text.length > maxChars,
      pendingFiles: [],
    }
  }

  public async findRelevantContext(input: CodeRelevantContextRequest): Promise<CodeSubgraph> {
    const results = await this.searchNodes({
      projectRoot: input.projectRoot,
      query: input.query,
      limit: input.maxNodes ?? 12,
    })
    return {
      nodes: results.map((r) => r.node),
      edges: [],
    }
  }

  public async getCodeForNode(input: CodeNodeRequest): Promise<Nullable<string>> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const node = await this.getNode(input)
    const result = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_node', {
      symbol: node?.name ?? input.nodeId,
      includeCode: true,
    })
    return result.text.trim() ? result.text : null
  }

  public async explore(input: CodeExploreRequest): Promise<CodeExploreResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const symbols: string[] = []
    for (const nodeId of input.nodeIds) {
      const node = await this.resolveNodeById(root, launch, nodeId)
      symbols.push(node?.name ?? nodeId)
    }
    const result = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_explore', {
      query: symbols.join(' '),
      maxFiles: input.maxFiles ?? this.config.maxExploreFiles,
    })
    const maxChars = input.maxChars ?? this.config.maxContextChars
    const text = result.text.slice(0, maxChars)
    return {
      files: [],
      relationshipMap: text,
      truncated: result.text.length > maxChars,
      pendingFiles: [],
    }
  }

  public async trace(input: CodeTraceRequest): Promise<CodeTraceResult> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const result = await codeGraphMcpSessionRegistry.callTool(root, launch, 'codegraph_trace', {
      from: input.fromSymbol,
      to: input.toSymbol,
    })
    const maxChars = this.config.maxContextChars
    const text = result.text.slice(0, maxChars)
    return {
      path: null,
      hops: [
        {
          nodeId: 'trace',
          path: '',
          name: 'trace',
          kind: 'other',
          content: text,
          truncated: result.text.length > maxChars,
        },
      ],
      truncated: result.text.length > maxChars,
      pendingFiles: [],
    }
  }

  public async getRoutingManifest(
    input: CodeRoutingManifestRequest
  ): Promise<Nullable<CodeRoutingManifest>> {
    const launch = this.ensureLaunch()
    const root = resolve(input.projectRoot)
    const routes = await this.cli.query(root, launch, input.framework ?? 'route', {
      kind: 'route',
      limit: 40,
    })
    if (isEmpty(routes)) return null

    const tracked = await this.cli.files(root, launch)
    const frameworks = inferFrameworkLabels([
      ...tracked.map((file) => file.path),
      ...routes.map((route) => route.node.filePath),
    ])
    const framework = input.framework ?? frameworks[0] ?? 'unknown'

    return {
      framework,
      entries: routes.map((route) => ({
        pattern: route.node.qualifiedName || route.node.name,
        handler: route.node.name,
        framework,
      })),
    }
  }

  private async resolveNodeById(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    nodeId: string
  ): Promise<Nullable<CodeNode>> {
    const cached = this.nodeByIdCache.get(projectRoot)?.get(nodeId)
    if (cached) return cached

    const tracked = await this.cli.files(projectRoot, launch)
    for (const file of tracked) {
      const nodes = await this.getNodesInFile({ projectRoot, path: file.path })
      for (const node of nodes) {
        if (node.id === nodeId) return node
      }
    }
    return null
  }

  private async loadNodesInFile(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    path: string
  ): Promise<CodeNode[]> {
    const content = await readProjectSourceUtf8(projectRoot, path)
    const names = extractDeclaredSymbolNames(content ?? '')
    if (isEmpty(names)) return []

    const nodes: CodeNode[] = []
    const seen = new Set<string>()
    for (const name of names.slice(0, 40)) {
      const hits = await this.cli.query(projectRoot, launch, name, { limit: 12 })
      for (const hit of hits) {
        if (hit.node.filePath !== path || hit.node.kind === 'file') {
          continue
        }
        if (seen.has(hit.node.id)) {
          continue
        }
        seen.add(hit.node.id)
        nodes.push(hit.node)
      }
    }

    return nodes.sort(
      (left, right) =>
        left.range.startLine - right.range.startLine || left.name.localeCompare(right.name, 'en')
    )
  }

  private async resolveDefinitionSymbol(
    projectRoot: string,
    input: CodeDefinitionRequest
  ): Promise<string> {
    const explicit = input.symbol?.trim() ?? ''
    if (explicit) return explicit

    const path = normalizePortablePath(projectRoot, input.path)
    const content = await readProjectSourceUtf8(projectRoot, path)
    if (!content) return ''

    return extractIdentifierAtPosition(content, input.line, input.column)
  }

  private toCodeLocation(node: CodeNode): CodeLocation {
    return {
      path: node.filePath,
      line: node.range.startLine,
      column: node.range.startColumn,
      endLine: node.range.endLine,
      endColumn: node.range.endColumn,
      nodeId: node.id,
    }
  }

  private rememberNode(projectRoot: string, node: CodeNode): void {
    let index = this.nodeByIdCache.get(projectRoot)
    if (!index) {
      index = new Map()
      this.nodeByIdCache.set(projectRoot, index)
    }
    index.set(node.id, node)
  }

  private clearProjectCaches(projectRoot: string): void {
    this.nodeByIdCache.delete(projectRoot)
    this.nodesInFileCache.delete(projectRoot)
    this.fileAdjacencyCache.delete(projectRoot)
  }

  private async refreshStatus(projectRoot: string): Promise<CodeIndexStatus> {
    try {
      const launch = this.ensureLaunch()
      const parsed = await this.cli.status(projectRoot, launch)
      const frameworks = await this.detectFrameworks(projectRoot, launch, parsed.stats)
      const stats = parsed.stats ? { ...parsed.stats, frameworks } : parsed.stats

      this.lastDiagnostics = {
        providerId: 'codegraph',
        providerLabel: this.label,
        version: launch.version,
        initialized: parsed.initialized,
        indexing: false,
        watching: codeGraphMcpSessionRegistry.isWatching(projectRoot),
        backend: parsed.backend,
        journalMode: parsed.journalMode,
        pendingFiles: parsed.pendingFiles,
        stats,
        binaryPath: launch.command,
      }
      return {
        ...this.lastDiagnostics,
        projectRoot,
        healthy: parsed.initialized && (parsed.stats?.nodeCount ?? 0) > 0,
      }
    } catch (error) {
      const message = AppError.getMessage(error)
      this.lastDiagnostics = {
        ...this.buildUnavailableDiagnostics(),
        lastError: message,
        version: this.launch?.version,
        binaryPath: toNullable(this.launch?.command),
      }
      return {
        ...this.lastDiagnostics,
        projectRoot,
        healthy: false,
      }
    }
  }

  private async detectFrameworks(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    stats: CodeIndexStatus['stats']
  ): Promise<string[]> {
    const fromStats = stats?.frameworks ?? []
    if (!isEmpty(fromStats)) return fromStats

    const tracked = await this.cli.files(projectRoot, launch).catch(() => [])
    const fromPaths = inferFrameworkLabels(tracked.map((file) => file.path))
    if (!isEmpty(fromPaths)) return fromPaths

    const routeCount = stats?.nodesByKind?.route ?? 0
    if (routeCount > 0) return ['routing']

    return []
  }

  private buildUnavailableDiagnostics(): CodeIndexDiagnostics {
    return {
      providerId: 'codegraph',
      providerLabel: this.label,
      initialized: false,
      indexing: false,
      watching: false,
      pendingFiles: [],
      lastError:
        '本地 CodeGraph 平台包未安装。请在本仓库执行 bun install 并确保 @colbymchenry/codegraph-<platform>-<arch> 已解析。',
    }
  }
}

export { CodeGraphProvider }
