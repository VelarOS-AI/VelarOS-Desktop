# CodeGraph Code Intelligence Design

## Context

VelarOS currently has several overlapping code indexing paths:

- Desktop project warmup scans text files through
  `apps/desktop/src/main/workspace/project/SearchIndex.ts`; the independent Workbench owns its
  corresponding product-side index in `../VelarOS-Workbench`.
- Project AI index orchestration in `ProjectMemoryLifecycle` writes project memory and triggers knowledge sync.
- Knowledge code ingestion uses `KnowledgeWorkspace` plus `CodeHelper` for path hints, import hints, and regex-based symbols.
- Knowledge chunking uses the same regex symbols to split code into embedding chunks.
- The workspace kernel exposes `listSymbols`, `search`, and `resolveTarget` through local adapters.
- Workbench editor navigation uses TypeScript language service for interactive definition, completion, diagnostics, and rename.

This spreads code intelligence across bespoke implementations. It is costly to maintain, shallow across languages, and cannot expose richer graph features such as callers, callees, impact, route manifests, or dependency cycles.

CodeGraph provides a local SQLite-backed code graph, tree-sitter extraction, framework-aware resolution, file watching, context building, and MCP/CLI tools. VelarOS should integrate it through the project-local npm dependency, not through a global install or installer script. The npm main package declares platform optional dependencies, and the platform package includes an importable `lib/dist/index.js` and `lib/dist/index.d.ts` API. VelarOS can therefore use the locally installed platform bundle as a library while treating CLI/MCP behavior as reference material only.

## Goals

1. Make CodeGraph the default code intelligence backend for project warmup and code graph features.
2. Introduce a VelarOS-owned abstraction so business code never depends directly on CodeGraph types, CLI output, or MCP tool names.
3. Map the full current CodeGraph capability surface into VelarOS, not only the methods needed by the existing warmup flow.
4. Remove or retire bespoke regex-based code symbol and relation indexing where CodeGraph can provide stronger results.
5. Keep text search, document knowledge, memory persistence, and editor language-service features where they are still the better fit.
6. Preserve existing UI and agent contracts during migration, with additive richer tools and diagnostics.

## Non-Goals

- Do not replace TypeScript language service completion, rename, or diagnostics with CodeGraph.
- Do not make renderer code or tool definitions call CodeGraph directly.
- Do not remove ripgrep-backed plain text search from the workspace kernel.
- Do not force every project to index before it can be opened; indexing remains an explicit warmup/background capability.
- Do not expose a raw arbitrary CodeGraph escape hatch to model-facing tools in normal operation.

## Recommended Approach

Create a broad `CodeIntelligenceProvider` domain interface and implement it with `CodeGraphCodeIntelligenceProvider`.

The provider should cover the current CodeGraph library API and MCP concepts:

- lifecycle and freshness
- graph statistics and nodes
- symbol search and symbol source
- callers, callees, usages, call graph, type hierarchy, impact radius, and trace/path finding
- file dependencies, dependents, circular dependencies, and dead code
- context building and relevant-context search
- routing manifest and top route file
- diagnostics, backend metadata, and pending file staleness

Workbench, knowledge, workspace kernel, and agent tools consume only VelarOS types. CodeGraph remains swappable by replacing the provider implementation and capability registry wiring.

## Architecture

### Package Boundary

Add a host-agnostic code intelligence domain under `@velaros-ai/core` or a new workspace package if the implementation would otherwise pull desktop dependencies into core.

Recommended split:

- `packages/core/src/code-intelligence/types.ts`: provider-neutral types.
- `packages/core/src/code-intelligence/capabilities.ts`: capability identifiers and feature flags.
- `src/main/codeIntelligence/Provider.ts`: main-process provider contract and project registry.
- `src/main/codeIntelligence/codegraph/CodeGraphProvider.ts`: CodeGraph implementation.
- `src/main/codeIntelligence/codegraph/CodeGraphModuleResolver.ts`: optional platform-package resolution.
- `src/main/codeIntelligence/Service.ts`: application facade for Workbench, Knowledge, Workspace, and tools.

If implementation details need Node/Electron APIs, keep them in `src/main/codeIntelligence/**`. Shared result types can still live in `@velaros-ai/core/types`.

### Provider Contract

The public contract is grouped by capability. Consumers can request a capability and receive a typed error when the active backend does not support it.

```ts
interface CodeIntelligenceProvider {
  readonly id: string
  readonly label: string
  readonly capabilities: CodeIntelligenceCapability[]

  initializeProject(input: CodeProjectInput): Promise<CodeIndexResult>
  warmupProject(input: CodeProjectWarmupInput): Promise<CodeIndexResult>
  syncProject(input: CodeProjectInput): Promise<CodeSyncResult>
  watchProject(input: CodeProjectWatchInput): Promise<CodeWatchResult>
  unwatchProject(input: CodeProjectInput): Promise<void>
  closeProject(input: CodeProjectInput): Promise<void>
  getStatus(input: CodeProjectInput): Promise<CodeIndexStatus>
  getDiagnostics(input: CodeProjectInput): Promise<CodeIndexDiagnostics>

  getStats(input: CodeProjectInput): Promise<CodeGraphStats>
  getNode(input: CodeNodeRequest): Promise<Nullable<CodeNode>>
  getNodesInFile(input: CodeFileNodeRequest): Promise<CodeNode[]>
  getNodesByKind(input: CodeNodeKindRequest): Promise<CodeNode[]>
  searchNodes(input: CodeNodeSearchRequest): Promise<CodeSearchResult[]>
  getIncomingEdges(input: CodeNodeRequest): Promise<CodeEdge[]>
  getOutgoingEdges(input: CodeNodeRequest): Promise<CodeEdge[]>
  traverse(input: CodeTraverseRequest): Promise<CodeSubgraph>
  findPath(input: CodePathRequest): Promise<Nullable<CodePath>>

  listSymbols(input: CodeFileSymbolRequest): Promise<CodeSymbol[]>
  getDefinition(input: CodeDefinitionRequest): Promise<CodeLocation[]>
  findReferences(input: CodeReferenceRequest): Promise<CodeReference[]>
  findUsages(input: CodeNodeRequest): Promise<CodeUsage[]>
  getCallers(input: CodeNodeDepthRequest): Promise<CodeUsage[]>
  getCallees(input: CodeNodeDepthRequest): Promise<CodeUsage[]>
  getCallGraph(input: CodeNodeDepthRequest): Promise<CodeSubgraph>
  getTypeHierarchy(input: CodeNodeRequest): Promise<CodeSubgraph>
  getImpactRadius(input: CodeNodeDepthRequest): Promise<CodeSubgraph>
  findDeadCode(input: CodeDeadCodeRequest): Promise<CodeNode[]>
  getNodeMetrics(input: CodeNodeRequest): Promise<CodeNodeMetrics>

  getTrackedFiles(input: CodeProjectInput): Promise<CodeFileRecord[]>
  getFile(input: CodeFileRequest): Promise<Nullable<CodeFileRecord>>
  getFileDependencies(input: CodeFileRequest): Promise<string[]>
  getFileDependents(input: CodeFileRequest): Promise<string[]>
  findCircularDependencies(input: CodeProjectInput): Promise<string[][]>

  buildContext(input: CodeContextRequest): Promise<CodeContextResult>
  findRelevantContext(input: CodeRelevantContextRequest): Promise<CodeSubgraph>
  getCodeForNode(input: CodeNodeRequest): Promise<Nullable<string>>
  explore(input: CodeExploreRequest): Promise<CodeExploreResult>
  trace(input: CodeTraceRequest): Promise<CodeTraceResult>

  getRoutingManifest(input: CodeRoutingManifestRequest): Promise<Nullable<CodeRoutingManifest>>
  getTopRouteFile(input: CodeProjectInput): Promise<Nullable<CodeTopRouteFile>>
}
```

`getDefinition` and `findReferences` are provider-level conveniences. The CodeGraph implementation resolves them by symbol search, node context, incoming/outgoing edges, and usages rather than by TypeScript language-service position semantics.

### CodeGraph Backend

Use the project-local npm package as the integration path:

1. Add `@colbymchenry/codegraph` to the VelarOS workspace dependencies and pin it through the lockfile.
2. Let the normal package install resolve the matching `@colbymchenry/codegraph-<platform>-<arch>` optional dependency.
3. Resolve CodeGraph only from this repository's local `node_modules`; do not depend on a globally installed `codegraph` binary.
4. Dynamically import the local platform package's `lib/dist/index.js`.
5. Keep one opened CodeGraph instance per canonical project root.
6. Use `CodeGraph.isInitialized`, `init`, `open`, `indexAll`, `sync`, `watch`, and `close` for lifecycle.

CLI commands remain useful for manual diagnostics during development, but they are not the product integration path:

- `codegraph init -i`
- `codegraph index`
- `codegraph sync`
- `codegraph status`
- `codegraph context`
- `codegraph callers`
- `codegraph callees`
- `codegraph impact`

The MCP tool descriptions are useful for model-facing tool semantics, especially `codegraph_context`, `codegraph_explore`, `codegraph_trace`, and `codegraph_node`, but VelarOS tools should call the local npm-backed provider directly rather than spawning an MCP server internally.

### Capability Mapping

Map CodeGraph library methods to provider methods:

| CodeGraph API                                                                                                                     | VelarOS capability         |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `init`, `open`, `indexAll`, `indexFiles`, `sync`, `watch`, `unwatch`, `getPendingFiles`, `getChangedFiles`                        | lifecycle and freshness    |
| `getStats`, `getBackend`, `getJournalMode`, `isIndexing`                                                                          | diagnostics and status     |
| `getNode`, `getNodesInFile`, `getNodesByKind`, `searchNodes`, `getIncomingEdges`, `getOutgoingEdges`                              | graph and symbol discovery |
| `getContext`, `traverse`, `findPath`, `getAncestors`, `getChildren`                                                               | graph navigation           |
| `getCallGraph`, `getCallers`, `getCallees`, `findUsages`, `getImpactRadius`, `getTypeHierarchy`, `findDeadCode`, `getNodeMetrics` | code reasoning             |
| `getFile`, `getFiles`, `getFileDependencies`, `getFileDependents`, `findCircularDependencies`                                     | file graph                 |
| `getCode`, `findRelevantContext`, `buildContext`                                                                                  | context assembly           |
| `getRoutingManifest`, `getTopRouteFile`, `getDetectedFrameworks`                                                                  | framework-aware routing    |

Map MCP-level concepts to first-class VelarOS tools:

| MCP concept         | VelarOS tool intent                                                   |
| ------------------- | --------------------------------------------------------------------- |
| `codegraph_search`  | find symbols by name without source                                   |
| `codegraph_context` | build task context                                                    |
| `codegraph_explore` | retrieve source for several related symbols/files in one bounded call |
| `codegraph_trace`   | find a shortest flow path between two symbols                         |
| `codegraph_node`    | inspect one symbol with optional source and nearby graph trail        |
| `codegraph_callers` | inspect callers                                                       |
| `codegraph_callees` | inspect callees                                                       |
| `codegraph_impact`  | analyze edit impact                                                   |
| `codegraph_status`  | inspect index health and freshness                                    |

## Integration Points

### Workbench AI Index

`WorkbenchService.startProjectAiIndex()` should call `CodeIntelligenceService.warmupProject()` as the code-indexing step.

The existing `WorkbenchIndexProjectResult` can remain for UI and project memory inputs, but its implementation should stop pretending to be the code intelligence layer. It becomes a lightweight project profile scan for package files, scripts, source roots, and language summary.

Status mapping:

- `scanning-project`: project profile scan and CodeGraph init/open.
- `syncing-knowledge`: CodeGraph index/sync and knowledge document sync.
- `writing-memory`: project memory upsert.
- `ready`: CodeGraph status is healthy and project memory is present when auto-memory is enabled.
- `failed`: CodeGraph or knowledge sync produced a hard failure.

Add fields to status diagnostics rather than breaking the current renderer contract:

- provider id
- indexed file count
- node count
- edge count
- detected frameworks
- backend
- journal mode
- watch active
- pending file count

### Knowledge Code Ingestion

Retire `KnowledgeWorkspace.listCodeCandidates()` as a filesystem scanner. Replace it with a provider-backed selector:

1. Convert `pathHints`, `symbolHints`, and `documentIds` into `searchNodes`, `getNodesInFile`, and `findRelevantContext` requests.
2. Expand candidate nodes through callers, callees, usages, and file dependencies when useful.
3. Use `getCodeForNode` and file reads to prepare `KnowledgeUpsertInput` records.
4. Keep repository snapshots and vector indexing in the existing knowledge storage layer.

普通 markdown/text/json/config 文档扫描继续由 Knowledge 负责。CodeGraph owns code structure; Knowledge owns semantic persistence and embedding.

### Knowledge Chunking

Replace regex symbol chunking in `KnowledgeChunks` with provider-provided ranges.

For code documents with known node ids, chunk by CodeGraph node ranges. For code documents without node metadata, call `getNodesInFile` and chunk by function/class/method ranges. If CodeGraph is unavailable, use a small fallback line-window splitter rather than restoring the old regex analyzer as a parallel maintained implementation.

Each chunk should carry:

- file path
- node id when present
- symbol name
- symbol kind
- start and end line
- containing parent when available
- detected language

### Workspace Kernel

Keep `Workspace.search()` with ripgrep as the primary plain text search.

Route structure-aware operations through the provider:

- `listSymbols(path)` uses `listSymbols`.
- `resolveTarget` for symbol targets uses provider nodes and ranges before local adapters.
- code adapter symbol parsing becomes fallback only.
- `buildEvidencePack` can include provider graph context for symbol targets.

This preserves fast text search while upgrading symbol resolution and target evidence.

### Agent Tools

Upgrade existing workspace inspect tools and add graph tools backed by `CodeIntelligenceService`:

- `code_search_symbols`
- `code_build_context`
- `code_explore`
- `code_trace`
- `code_read_node`
- `code_callers`
- `code_callees`
- `code_impact`
- `code_type_hierarchy`
- `code_file_dependencies`
- `code_find_cycles`
- `code_find_dead_code`
- `code_routing_manifest`
- `code_index_status`

These tools should use VelarOS names and contracts. Their descriptions can borrow the intent discipline from CodeGraph MCP, but should not expose backend names except in diagnostics.

### Workbench Editor

Keep TypeScript language service for:

- completion
- rename
- diagnostics

Use CodeGraph as a fallback for definition when TypeScript language service returns no locations or the file language is not TypeScript/JavaScript. Workbench can later add read-only UI panels for callers, callees, impact, and dependency graph, but the first implementation should expose those through tools and diagnostics.

### Diagnostics UI

Expose provider diagnostics in the existing Project AI Index details dialog or a debug panel:

- provider
- version when available
- initialized
- indexing
- watching
- pending files
- file/node/edge counts
- detected frameworks
- backend and journal mode
- last error

This makes failures actionable without making users read logs.

## Data And Type Normalization

VelarOS types should normalize:

- paths to portable project-relative paths;
- line and column positions to one-based values;
- node ids as opaque provider ids;
- edge kinds to a stable union with an `unknown` fallback;
- node kinds to a stable union with an `other` fallback;
- code snippets as bounded text with explicit truncation metadata;
- stale-file warnings as structured `pendingFiles`, not prose banners.

Provider methods should return `AppError` codes for:

- provider unavailable
- project not initialized
- index in progress
- lock unavailable
- unsupported capability
- stale index
- invalid path
- backend failure

## Configuration

Add code intelligence configuration under system or workspace settings:

```ts
codeIntelligence: {
  provider: 'codegraph',
  autoWatch: true,
  warmupOnProjectAdd: true,
  fallbackToLocalAdapters: true,
  maxContextChars: 30_000,
  maxExploreFiles: 12,
}
```

`provider` should be a registry key, not a hard-coded branch. If CodeGraph is not installed or the platform bundle is unavailable, status should degrade to `failed` with a clear install/runtime diagnostic rather than silently falling back and reporting a successful CodeGraph index.

## Migration Plan

### Phase 1: Provider Foundation

- Add shared code intelligence types and capability ids.
- Add `CodeIntelligenceService` and provider registry.
- Add `@colbymchenry/codegraph` as a local npm dependency and commit the lockfile update.
- Add `CodeGraphCodeIntelligenceProvider` with project-local platform package resolution.
- Add unit tests for provider normalization using a small fixture repo.
- Add diagnostics for missing optional platform bundle.

### Phase 2: Workbench Warmup

- Wire `ProjectMemoryLifecycle` to call the provider during AI index warmup.
- Keep the existing project profile scan for memory metadata.
- Extend project AI index status with provider diagnostics.
- Add tests for success, lock failure, provider unavailable, and unchanged sync.

### Phase 3: Knowledge Code Replacement

- Replace code candidate scanning with provider-backed candidate selection.
- Remove regex import/path ranking from the active path.
- Replace code chunk symbol detection with provider ranges.
- Add regression tests for path hints, symbol hints, stale files, and fallback chunking.

### Phase 4: Workspace Kernel Upgrade

- Route `listSymbols` and symbol `resolveTarget` through `CodeIntelligenceService`.
- Keep adapter and ripgrep fallback paths.
- Update `read_symbol`, `find_unused_exports`, and language navigation helpers to use graph capabilities when available.
- Add contract tests showing provider-backed and fallback behavior.

### Phase 5: Graph Tools

- Add model-facing graph tools for context, explore, trace, callers, callees, impact, dependencies, cycles, dead code, routing, and status.
- Keep tool descriptions provider-neutral.
- Add schema and execution tests for every tool.

### Phase 6: Editor Fallback And UI Diagnostics

- Add CodeGraph fallback for go-to-definition.
- Surface index diagnostics in Workbench.
- Keep editor mutation workflows on language service and workspace kernel.

## Testing Strategy

Use a small fixture repository with TypeScript, Python, route handlers, imports, and an intentional dependency cycle.

Required coverage:

- provider lifecycle: initialize, warmup, sync, watch, close;
- capability mapping: search nodes, get node, callers, callees, impact, context, dependencies, cycles, routing;
- path normalization and path containment;
- stale pending file diagnostics;
- knowledge candidate selection from path hints and symbol hints;
- chunk metadata and ranges;
- workspace kernel fallback when provider is disabled;
- tool schemas and bounded output;
- Workbench AI index status transitions.

Run focused tests first, then typecheck. Full `bun run check` is the final verification gate for implementation.

## Risk Management

### Local NPM Package Shape

The top-level npm package is a launcher. The platform optional package carries the importable API. The provider must resolve that platform package explicitly from the VelarOS local dependency tree and report a clear diagnostic when it is missing. This avoids relying on global PATH state, `npx`, install scripts, renderer imports, or ad hoc downloads at runtime.

### Bundle Size

The platform package is large because it bundles its runtime and grammars. Electron packaging should include the locally installed optional dependency intentionally, and development installs should avoid repeated downloads through lockfile pinning.

### Index Freshness

CodeGraph can watch files, but VelarOS also has workspace watchers and external-touch cooldowns. The provider should own CodeGraph watch state and surface pending files; higher layers decide whether to use fresh graph answers or fall back to direct file reads.

### Model Context Bloat

Graph tools can return large context. Every tool must have explicit max nodes, files, chars, and truncation metadata. `explore` and `buildContext` should default to bounded outputs matching VelarOS context budgets.

### Swappability

All feature code depends on `CodeIntelligenceProvider`, `CodeIntelligenceService`, and shared VelarOS types. CodeGraph-specific node metadata can be preserved in an `backendMetadata` object for diagnostics, but execution logic must not branch on CodeGraph internals outside the provider implementation.

## Success Criteria

- Adding a repository builds or syncs a CodeGraph-backed index during AI warmup.
- Existing Project AI Index UI still works and shows richer diagnostics.
- Knowledge code candidates and code chunks no longer depend on regex symbol extraction.
- Workspace symbol operations use CodeGraph when available and preserve fallback behavior.
- New graph tools expose CodeGraph's current capabilities through provider-neutral VelarOS contracts.
- The active code path has a single code intelligence abstraction, making future provider replacement a registry change plus one implementation.
