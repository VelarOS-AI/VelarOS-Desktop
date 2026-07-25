import type {
  CodeContextRequest,
  CodeContextResult,
  CodeDeadCodeRequest,
  CodeDefinitionRequest,
  CodeExploreRequest,
  CodeExploreResult,
  CodeFileNodeRequest,
  CodeFileRequest,
  CodeFileSymbolRequest,
  CodeGraphViewRequest,
  CodeIndexDiagnostics,
  CodeIndexResult,
  CodeIndexStatus,
  CodeIntelligenceCapability,
  CodeLocation,
  CodeNode,
  CodeNodeDepthRequest,
  CodeNodeRequest,
  CodeNodeSearchRequest,
  CodeProjectInput,
  CodeProjectWarmupInput,
  CodeProjectWatchInput,
  CodeReferenceRequest,
  CodeRelevantContextRequest,
  CodeRoutingManifest,
  CodeRoutingManifestRequest,
  CodeSearchResult,
  CodeSubgraph,
  CodeSymbol,
  CodeSyncResult,
  CodeTraceRequest,
  CodeTraceResult,
  CodeUsage,
  CodeWatchResult,
} from '@velaros-ai/core/types/codeIntelligence'

export interface CodeIntelligenceProvider {
  readonly id: string
  readonly label: string
  readonly capabilities: CodeIntelligenceCapability[]
  readonly diagnostics: CodeIndexDiagnostics

  initializeProject(input: CodeProjectInput): Promise<CodeIndexResult>
  warmupProject(input: CodeProjectWarmupInput): Promise<CodeIndexResult>
  syncProject(input: CodeProjectInput): Promise<CodeSyncResult>
  watchProject(input: CodeProjectWatchInput): Promise<CodeWatchResult>
  unwatchProject(input: CodeProjectInput): Promise<void>
  closeProject(input: CodeProjectInput): Promise<void>
  getStatus(input: CodeProjectInput): Promise<CodeIndexStatus>

  searchNodes(input: CodeNodeSearchRequest): Promise<CodeSearchResult[]>
  getNodesInFile(input: CodeFileNodeRequest): Promise<CodeNode[]>
  getNode(input: CodeNodeRequest): Promise<Nullable<CodeNode>>
  listSymbols(input: CodeFileSymbolRequest): Promise<CodeSymbol[]>
  getDefinition(input: CodeDefinitionRequest): Promise<CodeLocation[]>
  findReferences(input: CodeReferenceRequest): Promise<CodeLocation[]>
  getCallers(input: CodeNodeDepthRequest): Promise<CodeUsage[]>
  getCallees(input: CodeNodeDepthRequest): Promise<CodeUsage[]>
  getImpactRadius(input: CodeNodeDepthRequest): Promise<CodeSubgraph>
  getTypeHierarchy(input: CodeNodeRequest): Promise<CodeSubgraph>
  findDeadCode(input: CodeDeadCodeRequest): Promise<CodeNode[]>
  getFileDependencies(input: CodeFileRequest): Promise<string[]>
  getDependencyGraph(input: CodeGraphViewRequest): Promise<CodeSubgraph>
  findCircularDependencies(input: CodeProjectInput): Promise<string[][]>
  buildContext(input: CodeContextRequest): Promise<CodeContextResult>
  findRelevantContext(input: CodeRelevantContextRequest): Promise<CodeSubgraph>
  getCodeForNode(input: CodeNodeRequest): Promise<Nullable<string>>
  explore(input: CodeExploreRequest): Promise<CodeExploreResult>
  trace(input: CodeTraceRequest): Promise<CodeTraceResult>
  getRoutingManifest(input: CodeRoutingManifestRequest): Promise<Nullable<CodeRoutingManifest>>
}
