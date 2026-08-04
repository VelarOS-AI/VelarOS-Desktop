# Tool And Memory Architecture Leap Design

## Goal

Refactor the backend internals for tool management and memory management toward a more authoritative architecture:

- Tool management moves from a registry-centered model to Tool Contract plus Capability Registry.
- Memory management moves core curation, merge, normalization, and write-governance logic from desktop main into `packages/memory-knowledge`.
- Existing external behavior stays stable during the migration: no tool renames, no IPC changes, no renderer scope, no storage schema changes.

## Current Problems

### Tool Management

The tool system already has several good pieces, but the source of truth is split:

- `src/main/tools/ToolRegistry.ts` owns provider lifecycle, active/overridden tool entries, visible AI SDK tool construction, schema-size estimation, and prompt cache marking.
- `src/main/tools/ToolSurfaceCatalog.ts` owns surface selection and JSON schema conversion.
- `packages/agent-runtime/src/tools/registry.ts` owns visibility filtering and category grouping.
- `packages/agent-runtime/src/tools/tool-space-resolver.ts` rebuilds page-table state from descriptors and runtime context.
- `src/main/tools/ToolContextTypes.ts` has grown into a large context capability bag.

The result is that adding or changing a tool requires knowing where category, prompt feature, runtime availability, permission, surface, budget, discovery, and renderer semantics live.

### Memory Management

`src/main/memory/Curation.ts` currently mixes several responsibilities:

- input normalization,
- secret redaction,
- model-based memory curation,
- deterministic fallback splitting and compression,
- metadata template construction,
- related-memory search,
- auto-merge scoring,
- merged upsert input construction,
- write orchestration.

Some merge and scoring helpers also exist in `packages/memory-knowledge/src/MemoryTools.ts`, so service and tool paths risk drifting.

## Non-Goals

- Do not change tool names, tool input semantics, memory IPC, renderer APIs, or database/vector schemas in the first migration.
- Do not migrate every tool package to Tool Contract in one implementation slice.
- Do not move Electron-specific config, path, window, or IPC concerns into `packages/memory-knowledge`.
- Do not rewrite the agent loop or ContextOS request compiler as part of this refactor.
- Do not touch renderer settings pages except for tests that may need type-compatible mocks.

## Recommended Architecture

Use a staged architecture leap. The direction is substantial, but each phase preserves behavior and keeps a narrow verification surface.

## Tool Management Architecture

### 1. Tool Contract Becomes The Authoring Source

The existing `@velaros-ai/agent/tool-contract` package becomes the preferred authoring shape for built-in tools. A contract describes:

- `name`
- `category`
- `role`
- `schema`
- `surfaces`
- `permissions`
- `capabilities`
- structured description and examples
- runtime hooks such as availability, concurrency, effect, and execute

`VelaTool` remains the runtime compatibility shape during migration. Contract-authored tools adapt into `VelaTool`; raw `VelaTool` definitions continue to work while categories migrate.

### 2. Capability Registry Becomes The Backend Policy Directory

Introduce a backend Capability Registry that answers capability questions without executing tools.

Suggested files:

- `packages/agent-runtime/src/tools/capability-registry.ts`
- `packages/agent-runtime/src/tools/capability-types.ts`
- `src/main/tools/CapabilityRegistryAdapter.ts`

The registry owns derived directory state:

- registered tools and their categories,
- category and virtual bundle capability pages,
- prompt-feature backed plugin pages,
- permission and risk metadata,
- current availability state,
- resident/loadable status,
- reasons for hidden or unavailable pages.

The registry should expose queries such as:

- `listCapabilities(ctx, scope)`
- `listTools(ctx, scope)`
- `describePage(ctx, pageId)`
- `resolveToolVisibility(ctx, toolName)`
- `resolveResidentSet(ctx, budget)`

### 3. ToolRegistry Becomes A Runtime Repository

`src/main/tools/ToolRegistry.ts` should shrink toward provider lifecycle and active runtime lookup:

- register provider,
- unregister provider,
- explicit override and restore,
- active runtime tool by name,
- provider descriptors,
- invalidation hooks for derived registries.

It should stop being the long-term owner of:

- category visibility filtering,
- capability page construction,
- resident-set selection,
- schema budget decisions,
- Tool Space discovery state.

In the transition, `ToolRegistry` may delegate these responsibilities to the new Capability Registry while keeping existing public methods so call sites remain stable.

### 4. ToolSurfaceCatalog Becomes A Contract Surface Adapter

`ToolSurfaceCatalog` should continue to handle:

- active surface selection,
- JSON schema conversion,
- schema-size estimation,
- manifest-first fallback.

It should be generalized so both raw `VelaTool` and contract-authored tools use the same path. Later, compact schema-bundle support can be layered in without changing registry lifecycle code.

### 5. Tool Space Reads Capability Registry

`packages/agent-runtime/src/tools/tool-space-resolver.ts` should stop recomputing the tool page table from scattered descriptors. It should become a presenter over Capability Registry output:

- page cards come from capability registry records,
- availability reasons come from the same policy evaluation used by model visibility,
- schema detail still calls the authoritative surface adapter,
- `tool_space replace` continues to mutate session residency state.

This aligns with the existing ContextOS Tool Space protocol while removing duplicate policy reasoning.

### 6. Tool Context Boundaries

`src/main/tools/ToolContextTypes.ts` should be split by capability families, keeping the existing `ToolContext` aggregate type as a compatibility export:

- workspace capability API,
- memory and knowledge capability API,
- browser capability API,
- system capability API,
- governance and role API,
- active/conversation/runtime API.

This does not change tool execution. It makes capability ownership clearer and prepares the registry to reason over capabilities without importing the full context bag everywhere.

## Memory Management Architecture

### 1. Move Curation Pipeline Into `packages/memory-knowledge`

Create a package-level pipeline:

- `packages/memory-knowledge/src/memory/curation/Pipeline.ts`
- `packages/memory-knowledge/src/memory/curation/Types.ts`

The pipeline owns the complete write-governance flow:

1. normalize raw `MemoryUpsertInput`,
2. curate with model when enabled,
3. fall back to deterministic sanitize/split/compress,
4. normalize curated drafts,
5. apply memory template metadata,
6. search for merge candidates,
7. choose merge decision,
8. build final `MemoryUpsertInput`,
9. call `MemoryDomain.upsertMemory`.

### 2. Split Model And Deterministic Curators

Suggested files:

- `packages/memory-knowledge/src/memory/curation/ModelCurator.ts`
- `packages/memory-knowledge/src/memory/curation/DeterministicCurator.ts`
- `packages/memory-knowledge/src/memory/curation/Prompt.ts`
- `packages/memory-knowledge/src/memory/curation/Parsing.ts`

`ModelCurator` receives a small model adapter instead of importing desktop config or model runtime. `DeterministicCurator` owns redaction, compression, chunking, fallback summary, and long-memory splitting.

### 3. Centralize Merge Policy

Move duplicate merge helpers into package code:

- `packages/memory-knowledge/src/memory/curation/MergePolicy.ts`

It should own:

- query construction,
- scope extraction,
- token/overlap scoring,
- title exact matching,
- content containment matching,
- tag overlap,
- auto-merge threshold,
- merged summary/content/tags/metadata construction.

Both memory tools and main service curation use this shared policy.

### 4. Keep Main As Adapter

`src/main/memory/Curation.ts` should become a small adapter that injects desktop-specific dependencies:

- `MemoryDomain`,
- config-derived model adapter,
- timeout/retry settings,
- logger.

It should not own curation parsing, splitting, scoring, or merge construction.

`src/main/memory/Service.ts` keeps its facade role:

- warmup and close,
- IPC-facing CRUD,
- chat QA memory extraction,
- candidate approval,
- diagnostics and maintenance.

The first migration should make `createMemoryFromChatQa` reuse the package curation pipeline. Moving QA draft extraction itself can be a later phase because it is more coupled to desktop model configuration and auto-memory heuristics.

### 5. Preserve Memory Tool Semantics

Memory tools keep their public inputs and outputs. Their save path should use the same package merge policy as service curation, so manual IPC saves and model tool saves no longer maintain separate merge algorithms.

## Migration Phases

### Phase 1: Capability Registry Skeleton

- Add capability registry types and a registry built from current `ToolRegistry` entries.
- Keep `ToolRegistry` public methods stable.
- Add tests proving registry output matches existing `listAvailable`, `listCategories`, and Tool Space availability for representative categories.

### Phase 2: Tool Registry Delegation

- Move visibility and category grouping decisions behind Capability Registry.
- Make Tool Space resolver consume capability pages instead of rebuilding page facts directly.
- Keep `toAiTools`, `estimateToolsSerializedChars`, and `describeToolInputSchema` as stable methods delegating to the new internals.

### Phase 3: Tool Contract Migration Start

- Convert a low-risk category, such as builtin/general, to contract-authored tools.
- Keep raw `VelaTool` compatibility for unmigrated categories.
- Add contract tests for examples, structured descriptions, surface selection, and schema-size estimates.

### Phase 4: Memory Curation Package Extraction

- Add package curation modules.
- Port deterministic normalize/sanitize/split/compress tests to package-level unit tests.
- Replace main `MemoryCurationService` internals with the package pipeline adapter.
- Keep existing `src/test/services/memory/MemoryCurationService.test.ts` passing.

### Phase 5: Shared Memory Merge Policy

- Move duplicate merge logic from `src/main/memory/Curation.ts` and `packages/memory-knowledge/src/MemoryTools.ts` into `MergePolicy`.
- Update memory tool save behavior and curation pipeline to share it.
- Add tests for explicit merge id, title upsert fallback, cross-workspace merge guard, and auto-merge scoring.

### Phase 6: Follow-Up Migration

- Continue migrating tool categories to Tool Contract in controlled slices.
- Consider moving chat QA draft extraction into package code after the curation pipeline is stable.
- Tighten architecture guards so new backend tools use contracts and memory merge logic has a single source.

## Testing Strategy

Tool tests:

- `src/test/tools/ToolRegistry.test.ts`
- `src/test/tools/ToolCollections.test.ts`
- `src/test/main/tools/ToolRegistryBoundary.test.ts`
- Tool Space and sub-agent scope tests in `src/test/services/agent/**`
- New capability registry unit tests in `packages/agent-runtime`

Memory tests:

- Existing service tests in `src/test/services/memory/**`
- Existing domain tests in `src/test/domain/memory/**`
- Existing tool tests in `src/test/tools/collections/MemoryTools.test.ts`
- New package tests for curation parsing, deterministic fallback, splitting, redaction, and merge policy

Architecture checks:

- `bun run scripts:run typecheck:node`
- relevant package typechecks
- `bun run scripts:run check:architecture`
- focused test runs for tools and memory

## Risks And Mitigations

Risk: Capability Registry duplicates existing visibility logic during transition.

Mitigation: Start as a read-only mirror with parity tests before delegating production paths.

Risk: Tool Space behavior drifts because page availability reasons change.

Mitigation: Preserve public page states and add fixture tests for visible, loadable, approval, plugin, unavailable, and reflect-eligible pages.

Risk: Memory curation behavior changes during extraction.

Mitigation: Port tests first, keep constants unchanged, and verify current service tests before deleting old helper code.

Risk: Moving model curation into package creates desktop dependency leakage.

Mitigation: Package curators receive model adapters and timeout options as interfaces; desktop constructs those adapters in main.

Risk: The migration collides with existing dirty worktree changes.

Mitigation: Implement in narrow phases with explicit file ownership. Avoid broad rewrites and keep public entry points stable until tests prove parity.

## Acceptance Criteria

- Tool behavior visible to model and renderer remains stable for migrated phases.
- `ToolRegistry` is no longer the owner of capability policy decisions after delegation.
- Tool Space reads capability page data from the Capability Registry.
- Memory curation business logic lives in `packages/memory-knowledge`, with main reduced to dependency injection and facade behavior.
- Memory service and memory tool save paths share merge policy.
- Existing focused tests pass, and new package-level tests cover extracted deterministic and merge behavior.
- Documentation in `docs/modules/tools.md`, `docs/modules/domain-memory-knowledge.md`, and `docs/architecture-map.md` is updated when implementation lands.
