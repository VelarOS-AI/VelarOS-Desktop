/** 与供应方无关的代码智能领域类型（`VelarOS` 自有）。 */

export type CodeIntelligenceCapability =
  | 'lifecycle'
  | 'status'
  | 'search'
  | 'symbols'
  | 'definition'
  | 'references'
  | 'callers'
  | 'callees'
  | 'impact'
  | 'trace'
  | 'explore'
  | 'context'
  | 'file-graph'
  | 'dead-code'
  | 'routing'

export type CodeIntelligenceProviderId = 'codegraph' | 'none'

export type CodeNodeKind =
  | 'file'
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'variable'
  | 'property'
  | 'route'
  | 'module'
  | 'other'

export type CodeEdgeKind =
  | 'calls'
  | 'imports'
  | 'extends'
  | 'implements'
  | 'references'
  | 'contains'
  | 'unknown'

export type CodeIntelligenceErrorCode =
  | 'provider-unavailable'
  | 'project-not-initialized'
  | 'index-in-progress'
  | 'lock-unavailable'
  | 'unsupported-capability'
  | 'stale-index'
  | 'invalid-path'
  | 'backend-failure'

export interface CodePosition {
  line: number
  column: number
}

export interface CodeRange {
  startLine: number
  startColumn: number
  endLine: number
  endColumn: number
}

export interface CodeNode {
  id: string
  kind: CodeNodeKind
  name: string
  qualifiedName: string
  filePath: string
  language: string
  range: CodeRange
  signature?: LooseOptional<string>
  isExported: boolean
  backendMetadata?: Record<string, unknown>
}

export interface CodeEdge {
  id: string
  kind: CodeEdgeKind
  fromNodeId: string
  toNodeId: string
  backendMetadata?: Record<string, unknown>
}

export interface CodeSymbol {
  name: string
  kind: CodeNodeKind
  path: string
  line: number
  column: number
  endLine: number
  endColumn: number
  exported: boolean
  nodeId?: LooseOptional<string>
  signature?: LooseOptional<string>
}

export interface CodeSearchResult {
  node: CodeNode
  score: number
}

export interface CodeUsage {
  node: CodeNode
  edgeKind: CodeEdgeKind
  depth: number
}

export interface CodeSubgraph {
  nodes: CodeNode[]
  edges: CodeEdge[]
  truncated?: boolean
}

export interface CodeLocation {
  path: string
  line: number
  column: number
  endLine: number
  endColumn: number
  nodeId?: LooseOptional<string>
}

export interface CodeReference extends CodeLocation {
  kind: string
}

export interface CodePath {
  nodes: CodeNode[]
  edges: CodeEdge[]
}

export interface CodeContextSnippet {
  nodeId: string
  path: string
  name: string
  kind: CodeNodeKind
  content: string
  truncated: boolean
}

export interface CodeContextResult {
  task: string
  format: 'markdown' | 'text'
  snippets: CodeContextSnippet[]
  subgraph?: CodeSubgraph
  truncated: boolean
  pendingFiles: CodePendingFile[]
}

export interface CodeExploreResult {
  files: Array<{ path: string; snippets: CodeContextSnippet[] }>
  relationshipMap: string
  truncated: boolean
  pendingFiles: CodePendingFile[]
}

export interface CodeTraceResult {
  path: Nullable<CodePath>
  hops: CodeContextSnippet[]
  truncated: boolean
  pendingFiles: CodePendingFile[]
}

export interface CodePendingFile {
  path: string
  ageMs?: LooseOptional<number>
}

export interface CodeFileRecord {
  path: string
  language: string
  nodeCount: number
  size: number
}

export interface CodeRoutingManifestEntry {
  pattern: string
  handler: string
  framework?: LooseOptional<string>
}

export interface CodeRoutingManifest {
  framework: string
  entries: CodeRoutingManifestEntry[]
}

export interface CodeIndexStats {
  fileCount: number
  nodeCount: number
  edgeCount: number
  nodesByKind: Record<string, number>
  languages: string[]
  frameworks: string[]
}

export interface CodeIndexDiagnostics {
  providerId: CodeIntelligenceProviderId
  providerLabel: string
  version?: LooseOptional<string>
  initialized: boolean
  indexing: boolean
  watching: boolean
  backend?: LooseOptional<string>
  journalMode?: LooseOptional<string>
  pendingFiles: CodePendingFile[]
  stats?: LooseOptional<CodeIndexStats>
  lastError?: LooseOptional<string>
  binaryPath?: LooseOptional<string>
}

export interface CodeIndexStatus extends CodeIndexDiagnostics {
  projectRoot: string
  healthy: boolean
}

export interface CodeProjectInput {
  projectRoot: string
}

export interface CodeProjectWarmupInput extends CodeProjectInput {
  force?: boolean
  quiet?: boolean
}

export interface CodeProjectWatchInput extends CodeProjectInput {
  enabled: boolean
}

export interface CodeIndexResult {
  initialized: boolean
  indexed: boolean
  synced: boolean
  stats?: LooseOptional<CodeIndexStats>
  diagnostics: CodeIndexDiagnostics
}

export interface CodeSyncResult {
  changed: boolean
  stats?: LooseOptional<CodeIndexStats>
  diagnostics: CodeIndexDiagnostics
}

export interface CodeWatchResult {
  watching: boolean
}

export interface CodeNodeRequest extends CodeProjectInput {
  nodeId: string
}

export interface CodeFileNodeRequest extends CodeProjectInput {
  path: string
}

export interface CodeNodeKindRequest extends CodeProjectInput {
  kind: CodeNodeKind
  limit?: number
}

export interface CodeNodeSearchRequest extends CodeProjectInput {
  query: string
  kind?: CodeNodeKind
  limit?: number
}

export interface CodeNodeDepthRequest extends CodeNodeRequest {
  depth?: number
}

export interface CodeFileSymbolRequest extends CodeProjectInput {
  path: string
}

export interface CodeDefinitionRequest extends CodeProjectInput {
  path: string
  line: number
  column: number
  symbol?: string
}

export interface CodeReferenceRequest extends CodeDefinitionRequest {
  limit?: number
}

export interface CodeDeadCodeRequest extends CodeProjectInput {
  limit?: number
}

export interface CodeContextRequest extends CodeProjectInput {
  task: string
  maxNodes?: number
  maxChars?: number
  includeCode?: boolean
  format?: 'markdown' | 'text'
}

export interface CodeRelevantContextRequest extends CodeProjectInput {
  query: string
  maxNodes?: number
}

export interface CodeExploreRequest extends CodeProjectInput {
  nodeIds: string[]
  maxFiles?: number
  maxChars?: number
}

export interface CodeTraceRequest extends CodeProjectInput {
  fromSymbol: string
  toSymbol: string
  maxDepth?: number
}

export interface CodeTraverseRequest extends CodeNodeRequest {
  direction: 'incoming' | 'outgoing'
  depth?: number
}

export interface CodePathRequest extends CodeProjectInput {
  fromNodeId: string
  toNodeId: string
}

export interface CodeFileRequest extends CodeProjectInput {
  path: string
}

export type CodeGraphViewMode = 'full' | 'local'

export interface CodeGraphViewRequest extends CodeProjectInput {
  /** full：全项目文件依赖图（限量）；local：以中心文件为起点按 depth 跳 BFS。 */
  mode: CodeGraphViewMode
  /** local 模式的中心文件（项目相对路径或绝对路径）。 */
  centerPath?: string
  /** local 模式的 BFS 跳数。 */
  depth?: number
  /** 节点上限，超出即截断。 */
  maxNodes?: number
}

export interface CodeRoutingManifestRequest extends CodeProjectInput {
  framework?: string
}

export interface CodeIntelligenceConfig {
  provider: CodeIntelligenceProviderId
  autoWatch: boolean
  warmupOnProjectAdd: boolean
  fallbackToLocalAdapters: boolean
  maxContextChars: number
  maxExploreFiles: number
  /**
   * 自动构建 CodeGraph 的最小「有效代码行数」门槛。
   *
   * 仅当项目扫描的有效代码行数（非空行）达到该值，或扫描已被截断（说明项目很大）时，
   * 才在 AI 索引预热阶段自动启动 CodeGraph 建图；低于该门槛的小项目跳过建图，
   * 用 grep/read 已足够廉价。仅控制 CodeGraph，不影响项目记忆/知识同步与前端弹窗。
   */
  minLinesForIndex: number
}

export const CodeIntelligenceCapabilityIds = {
  LIFECYCLE: 'lifecycle',
  STATUS: 'status',
  SEARCH: 'search',
  SYMBOLS: 'symbols',
  DEFINITION: 'definition',
  REFERENCES: 'references',
  CALLERS: 'callers',
  CALLEES: 'callees',
  IMPACT: 'impact',
  TRACE: 'trace',
  EXPLORE: 'explore',
  CONTEXT: 'context',
  FILE_GRAPH: 'file-graph',
  DEAD_CODE: 'dead-code',
  ROUTING: 'routing',
} as const satisfies Record<string, CodeIntelligenceCapability>

export const CodeGraphProviderCapabilities: CodeIntelligenceCapability[] = [
  CodeIntelligenceCapabilityIds.LIFECYCLE,
  CodeIntelligenceCapabilityIds.STATUS,
  CodeIntelligenceCapabilityIds.SEARCH,
  CodeIntelligenceCapabilityIds.SYMBOLS,
  CodeIntelligenceCapabilityIds.DEFINITION,
  CodeIntelligenceCapabilityIds.REFERENCES,
  CodeIntelligenceCapabilityIds.CALLERS,
  CodeIntelligenceCapabilityIds.CALLEES,
  CodeIntelligenceCapabilityIds.IMPACT,
  CodeIntelligenceCapabilityIds.TRACE,
  CodeIntelligenceCapabilityIds.EXPLORE,
  CodeIntelligenceCapabilityIds.CONTEXT,
  CodeIntelligenceCapabilityIds.FILE_GRAPH,
  CodeIntelligenceCapabilityIds.DEAD_CODE,
  CodeIntelligenceCapabilityIds.ROUTING,
]

export const DefaultCodeIntelligenceConfig: CodeIntelligenceConfig = {
  provider: 'codegraph',
  autoWatch: true,
  warmupOnProjectAdd: true,
  fallbackToLocalAdapters: true,
  maxContextChars: 30_000,
  maxExploreFiles: 12,
  minLinesForIndex: 20_000,
}

/** 供无法导入 `main` 的包使用的收窄 API 表面。 */
export interface CodeIntelligenceHostApi {
  readonly available: boolean
  /**
   * 代码智能是否已对该项目启用。
   *
   * 边界约定：仅 Workbench 的「项目 AI 索引」会激活项目（warmupProject）。
   * 聊天页不会激活，因此其经由共享内核的符号/定义查询不应走代码智能，
   * 而是回退本地 adapter，且不会触发后端服务启动。
   */
  isProjectEnabled(projectRoot: string): boolean
  listSymbols(input: CodeFileSymbolRequest): Promise<CodeSymbol[]>
  getDefinition(input: CodeDefinitionRequest): Promise<CodeLocation[]>
  searchNodes(input: CodeNodeSearchRequest): Promise<CodeSearchResult[]>
  getNodesInFile(input: CodeFileNodeRequest): Promise<CodeNode[]>
  findRelevantContext(input: CodeRelevantContextRequest): Promise<CodeSubgraph>
  getCodeForNode(input: CodeNodeRequest): Promise<Nullable<string>>
  getStatus(input: CodeProjectInput): Promise<CodeIndexStatus>
  warmupProject(input: CodeProjectWarmupInput): Promise<CodeIndexResult>
}
