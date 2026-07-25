# Memory Package Refactor Design

## Goal

Rename `@velaros/memory-knowledge` to `@velaros-ai/memory` and refactor the package so memory and knowledge keep clear domain boundaries while sharing the duplicated repository, indexing, query, and vector-store infrastructure.

## Scope

- Rename package directory `packages/memory-knowledge` to `packages/memory`.
- Rename npm package import surface from `@velaros/memory-knowledge` to `@velaros-ai/memory`.
- Keep CLI binary name `velaros-memory`; update the CLI package route to import `@velaros-ai/memory/cli`.
- Do not keep compatibility aliases for the old package name.
- Preserve runtime behavior, tool names, IPC behavior, database schema, vector table names, and renderer APIs.
- Keep desktop `src/main/memory/**` and `src/main/knowledge/**` as host adapters/facades only.

## Architecture

The package becomes the single memory subsystem package even though it still owns both long-term memory and workspace knowledge. "Memory" is the product-level capability name; "knowledge" remains an internal domain under that package.

The new package shape is:

```text
packages/memory/
  src/
    index.ts
    runtime/
    tools/
      memory/
      knowledge/
    memory/
      domain/
      storage/
      curation/
    knowledge/
      domain/
      ingestion/
      storage/
    shared/
      indexing/
      query/
      vector/
      json/
      text/
```

The public top-level entry exports only stable runtime, domain, context, tool, and curation APIs. Tests that exercise internals use explicit package-owned paths or root test path aliases rather than relying on broad top-level `export *`.

## Shared Infrastructure

`shared/indexing` owns hash generation, embedding runtime comparison, and reusable index result handling.

`shared/query` owns candidate map merging, text/vector hybrid scoring, and touch-throttle helpers. Memory and knowledge pass entity-specific lookup, visibility filtering, and boost functions.

`shared/vector` owns LanceDB lazy connection, open/create table lifecycle, dimension validation, scalar/vector index creation, stats building, and shared cleanup. Memory keeps its optimize scheduling and archived/kind filters; knowledge keeps workspace/document/path filters.

`shared/json` and `shared/text` own the small repeated helpers currently duplicated across curation modules.

## Domain Layout

Memory domain keeps:

- mutation/query/maintenance/domain facade
- curation and merge policy
- session lineage visibility
- memory tool write scope and merge behavior

Knowledge domain keeps:

- mutation/query/maintenance/domain facade
- workspace document ingestion in `knowledge/ingestion`
- code candidate selection and file snapshot synchronization
- knowledge tool workspace resolution

The ingestion move is structural: behavior stays the same, but scanning and candidate selection stop living under the generic `knowledge/domain` directory.

## Tool Layout

Current root files `Memory.tool.ts`, `MemoryTools.ts`, `Knowledge.tool.ts`, and `KnowledgeTools.ts` move under `src/tools/**`:

- `tools/memory/index.ts`: exported memory tool collection
- `tools/memory/schema.ts`: zod schemas and tool input types
- `tools/memory/scope.ts`: workspace/task/session scope helpers
- `tools/memory/merge.ts`: tool-level merge orchestration over shared curation merge policy
- `tools/memory/format.ts`: compact output shapes
- `tools/knowledge/index.ts`: exported knowledge tool collection
- `tools/knowledge/schema.ts`: knowledge source schemas
- `tools/knowledge/workspace.ts`: workspace root resolution

Tool names remain `save_memory`, `search_memories`, `get_memory`, `archive_memory`, `get_knowledge_diagnostics`, `sync_knowledge_workspace`, and `search_knowledge`.

## Rename Impact

Update all authoritative references:

- `package.json`
- `tsconfig.json`
- `tsconfig.node.json`
- `electron.vite.config.ts`
- `scripts/dev/devFast.mjs`
- `scripts/package-scripts/registry.mjs`
- `scripts/quality/test-catalog*.mjs`
- `packages/cli/package.json`
- `packages/cli/tsconfig.json`
- `packages/cli/src/router.ts`
- `packages/arch-guard-velaros/**`
- `src/main/**` imports
- `src/test/**` imports and path assertions
- docs under `docs/**`

Old package name references are allowed only in historical Superpowers plan/spec files whose purpose is to record the old rollout.

## Testing

Use TDD for new boundary checks before production changes:

- Add or update a package rename boundary test that fails while `@velaros/memory-knowledge` remains in live source/config.
- Add or update tests for shared query/vector/indexing behavior before refactoring consumers.
- Re-run focused memory/knowledge/tool tests after each slice.

Final verification:

- `bun run --cwd packages/memory typecheck`
- `bun run --cwd packages/memory test`
- `bun test src/test/domain/memory src/test/domain/knowledge src/test/storage/memory src/test/tools/collections/MemoryTools.test.ts src/test/tools/collections/ToolInputBounds.test.ts src/test/main/tools/ToolRegistryBoundary.test.ts`
- `bun run scripts:run typecheck:node`
- `bun run scripts:run check:architecture`

## Non-Goals

- No database migration.
- No vector table rename.
- No renderer UX changes.
- No tool name changes.
- No old package alias.
- No unrelated cleanup in the currently dirty worktree.
