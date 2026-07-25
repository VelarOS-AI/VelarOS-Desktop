# Memory Package Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename `@velaros/memory-knowledge` to `@velaros-ai/memory` and refactor duplicated memory/knowledge infrastructure into shared package internals.

**Architecture:** Hard-cut the package name first so all subsequent work lands in `packages/memory`. Then reorganize tools/knowledge ingestion and extract shared indexing, query, vector, JSON, and text helpers behind memory/knowledge-specific adapters.

**Tech Stack:** TypeScript, Bun, node:test for package tests, bun:test for app tests, LanceDB, SQLite/better-sqlite3, zod.

---

## File Structure

- Rename directory: `packages/memory-knowledge` -> `packages/memory`.
- Modify root config: `package.json`, `tsconfig.json`, `tsconfig.node.json`, `electron.vite.config.ts`.
- Modify dev/quality scripts: `scripts/dev/devFast.mjs`, `scripts/package-scripts/registry.mjs`, `scripts/quality/test-catalog.mjs`, `scripts/quality/test-catalog.overrides.mjs`, `scripts/quality/test-meta-generate.mjs`.
- Modify CLI package: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/src/router.ts`.
- Modify arch guard: `packages/arch-guard-velaros/src/legacy/architecturePaths.mjs`, `packages/arch-guard-velaros/src/legacy/architecturePackageChecks.mjs`, `packages/arch-guard-velaros/src/legacy/architecturePolicies.mjs`, `packages/arch-guard-velaros/src/checks/code-style/_shared.ts`.
- Modify imports in `src/main/**` and `src/test/**` from `@velaros/memory-knowledge` to `@velaros-ai/memory`.
- Move package root tool files into `packages/memory/src/tools/**`.
- Move knowledge ingestion files from `packages/memory/src/knowledge/domain/Ingestion.ts` and `packages/memory/src/knowledge/storage/WorkspaceStore.ts` into `packages/memory/src/knowledge/ingestion/**`.
- Create shared helpers under `packages/memory/src/shared/**`.
- Update docs: `docs/engineering.md`, `docs/modules/domain-memory-knowledge.md`, `docs/modules/tools.md`, `docs/modules/storage.md`, `docs/modules/testing.md`, `docs/modules/readme.md`, `docs/architecture-map.md`, `docs/harness/*.md`, `docs/service-rules.md`, `src/main/README.md`.

### Task 1: Rename Package Import Surface

**Files:**

- Modify: `src/test/main/tools/ToolRegistryBoundary.test.ts`
- Rename: `packages/memory-knowledge` -> `packages/memory`
- Modify: `packages/memory/package.json`
- Modify: `package.json`
- Modify: `tsconfig.json`
- Modify: `tsconfig.node.json`
- Modify: `electron.vite.config.ts`
- Modify: `scripts/dev/devFast.mjs`
- Modify: `packages/cli/package.json`
- Modify: `packages/cli/tsconfig.json`
- Modify: `packages/cli/src/router.ts`

- [ ] **Step 1: Write failing rename boundary test**

Add assertions to `src/test/main/tools/ToolRegistryBoundary.test.ts`:

```ts
test('memory package uses the short package name without legacy alias', () => {
  const rootPackageJson = readFileSync(resolve(RootDir, 'package.json'), 'utf-8')
  const rootTsconfig = readFileSync(resolve(RootDir, 'tsconfig.json'), 'utf-8')
  const nodeTsconfig = readFileSync(resolve(RootDir, 'tsconfig.node.json'), 'utf-8')
  const memoryPackageJson = readFileSync(resolve(RootDir, 'packages/memory/package.json'), 'utf-8')

  for (const source of [rootPackageJson, rootTsconfig, nodeTsconfig, memoryPackageJson]) {
    assert.equal(source.includes('@velaros/memory-knowledge'), false)
    assert.equal(source.includes('packages/memory-knowledge'), false)
  }

  assert.match(rootPackageJson, /"@velaros\/memory": "workspace:\*"/)
  assert.match(rootTsconfig, /"@velaros\/memory": \["\.\/packages\/memory\/src\/index\.ts"\]/)
  assert.match(nodeTsconfig, /"@velaros\/memory":/)
  assert.match(memoryPackageJson, /"name": "@velaros\/memory"/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/tools/ToolRegistryBoundary.test.ts`

Expected: FAIL because `packages/memory/package.json` does not exist and old package references still exist.

- [ ] **Step 3: Rename directory and imports/config**

Run: `mv packages/memory-knowledge packages/memory`

Change package/config imports from `@velaros/memory-knowledge` to `@velaros-ai/memory`, package paths from `packages/memory-knowledge` to `packages/memory`, and CLI import from `@velaros/memory-knowledge/cli` to `@velaros-ai/memory/cli`.

In `packages/memory/package.json`, set:

```json
{
  "name": "@velaros-ai/memory",
  "description": "Memory, knowledge recall, and context tool collection for VelarOS-compatible runtimes."
}
```

Keep:

```json
"bin": {
  "velaros-memory": "./dist/cli.js"
}
```

- [ ] **Step 4: Run rename boundary test**

Run: `bun test src/test/main/tools/ToolRegistryBoundary.test.ts`

Expected: PASS for the package-name boundary.

### Task 2: Move Tool Files Under `src/tools`

**Files:**

- Create: `packages/memory/src/tools/memory/index.ts`
- Create: `packages/memory/src/tools/memory/schema.ts`
- Create: `packages/memory/src/tools/memory/scope.ts`
- Create: `packages/memory/src/tools/memory/merge.ts`
- Create: `packages/memory/src/tools/memory/format.ts`
- Create: `packages/memory/src/tools/knowledge/index.ts`
- Create: `packages/memory/src/tools/knowledge/schema.ts`
- Create: `packages/memory/src/tools/knowledge/workspace.ts`
- Modify: `packages/memory/src/index.ts`
- Delete: `packages/memory/src/Memory.tool.ts`
- Delete: `packages/memory/src/MemoryTools.ts`
- Delete: `packages/memory/src/Knowledge.tool.ts`
- Delete: `packages/memory/src/KnowledgeTools.ts`

- [ ] **Step 1: Write failing tool boundary test**

Extend `src/test/main/tools/ToolRegistryBoundary.test.ts` so external package tool definitions scan `packages/memory/src/tools` instead of the old root package files and assert old root files are absent:

```ts
test('memory package keeps tool implementations under src/tools', () => {
  const oldFiles = [
    'packages/memory/src/Memory.tool.ts',
    'packages/memory/src/MemoryTools.ts',
    'packages/memory/src/Knowledge.tool.ts',
    'packages/memory/src/KnowledgeTools.ts',
  ]

  for (const file of oldFiles) {
    assert.equal(
      existsSync(resolve(RootDir, file)),
      false,
      `${file} should be moved under src/tools`
    )
  }

  assert.equal(existsSync(resolve(RootDir, 'packages/memory/src/tools/memory/index.ts')), true)
  assert.equal(existsSync(resolve(RootDir, 'packages/memory/src/tools/knowledge/index.ts')), true)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/main/tools/ToolRegistryBoundary.test.ts`

Expected: FAIL because old root tool files still exist.

- [ ] **Step 3: Move and split tool modules**

Move memory schema/input types to `tools/memory/schema.ts`, memory scope helpers to `tools/memory/scope.ts`, merge orchestration to `tools/memory/merge.ts`, compact result helpers to `tools/memory/format.ts`, and tool definitions to `tools/memory/index.ts`.

Move knowledge schema/root resolution to `tools/knowledge/schema.ts` and `tools/knowledge/workspace.ts`, and tool definitions to `tools/knowledge/index.ts`.

Update `packages/memory/src/index.ts` imports:

```ts
import { knowledgeTools as rawKnowledgeTools } from './tools/knowledge'
import { memoryTools as rawMemoryTools } from './tools/memory'
```

- [ ] **Step 4: Run focused tool tests**

Run: `bun test src/test/tools/collections/MemoryTools.test.ts src/test/tools/collections/ToolInputBounds.test.ts src/test/main/tools/RichOutputTools.test.ts`

Expected: PASS.

### Task 3: Extract Shared Text/JSON/Indexing Helpers

**Files:**

- Create: `packages/memory/src/shared/text/Text.ts`
- Create: `packages/memory/src/shared/json/Json.ts`
- Create: `packages/memory/src/shared/indexing/Indexing.ts`
- Create: `packages/memory/src/shared/index.ts`
- Modify: `packages/memory/src/memory/curation/DeterministicCurator.ts`
- Modify: `packages/memory/src/memory/curation/MergePolicy.ts`
- Modify: `packages/memory/src/memory/curation/Pipeline.ts`
- Modify: `packages/memory/src/memory/domain/Mutation.ts`
- Modify: `packages/memory/src/knowledge/domain/Mutation.ts`
- Test: `src/test/domain/memory/MemoryCurationPipeline.test.ts`

- [ ] **Step 1: Add failing helper export/import test**

Add to `src/test/domain/memory/MemoryCurationPipeline.test.ts`:

```ts
import { buildIndexTextHash } from '@velaros-ai/memory'

test('shared indexing helper produces stable sha1 hashes', () => {
  assert.equal(buildIndexTextHash('same input'), buildIndexTextHash('same input'))
  assert.notEqual(buildIndexTextHash('same input'), buildIndexTextHash('different input'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/domain/memory/MemoryCurationPipeline.test.ts`

Expected: FAIL because `buildIndexTextHash` is not exported.

- [ ] **Step 3: Implement shared helpers**

Create `shared/text/Text.ts` with `truncateText`, `mergeUniqueStrings`, `normalizeMatchText`, `normalizeKeyText`, and `compressUniqueLines`.

Create `shared/json/Json.ts` with `normalizeJsonObject`.

Create `shared/indexing/Indexing.ts`:

```ts
import { createHash } from 'node:crypto'

import type { ChatProviderId } from '@velaros-ai/core/types'

export interface EmbeddingRuntimeIdentity {
  provider: ChatProviderId
  model: string
}

export function buildIndexTextHash(indexSource: string): string {
  return createHash('sha1').update(indexSource).digest('hex')
}

export function canReuseEmbeddingIndex(
  existing: { indexTextHash: string; embeddingProvider: string; embeddingModel: string },
  indexTextHash: string,
  runtime: EmbeddingRuntimeIdentity
): boolean {
  return (
    existing.indexTextHash === indexTextHash &&
    existing.embeddingProvider === runtime.provider &&
    existing.embeddingModel === runtime.model
  )
}
```

Export these from `shared/index.ts` and `src/index.ts`.

- [ ] **Step 4: Replace duplicated helpers**

Use shared helpers in curation and mutation modules. Keep behavior unchanged.

- [ ] **Step 5: Run focused tests**

Run: `bun test src/test/domain/memory/MemoryCurationPipeline.test.ts src/test/domain/memory/MemoryMutationService.test.ts src/test/domain/knowledge/KnowledgeQueryService.test.ts`

Expected: PASS.

### Task 4: Extract Shared Query Utilities

**Files:**

- Create: `packages/memory/src/shared/query/HybridQuery.ts`
- Modify: `packages/memory/src/memory/domain/Query.ts`
- Modify: `packages/memory/src/knowledge/domain/Query.ts`
- Test: `src/test/domain/memory/MemoryQueryService.test.ts`
- Test: `src/test/domain/knowledge/KnowledgeQueryService.test.ts`

- [ ] **Step 1: Add failing shared hybrid merge test**

Add a unit test to `src/test/domain/memory/MemoryQueryService.test.ts` importing `mergeHybridCandidates` from `@velaros-ai/memory` and proving text/vector scores merge into `HYBRID` when ids match.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/domain/memory/MemoryQueryService.test.ts`

Expected: FAIL because `mergeHybridCandidates` is not exported.

- [ ] **Step 3: Implement `mergeHybridCandidates`**

Create `shared/query/HybridQuery.ts` with:

```ts
import { MemoryConfig, MemoryMatchTypes } from '@velaros-ai/core/constants/storage'

export interface HybridCandidate {
  id: string
  score: number
  snippet: string
  matchType: string
}

export function mergeHybridCandidates(
  textScores: Map<string, HybridCandidate>,
  vectorScores: Map<string, HybridCandidate>
): Map<string, HybridCandidate> {
  const merged = new Map(textScores)
  for (const [id, vector] of vectorScores) {
    const text = merged.get(id)
    if (!text) {
      merged.set(id, vector)
      continue
    }
    merged.set(id, {
      id,
      score: vector.score * MemoryConfig.VECTOR_WEIGHT + text.score * MemoryConfig.TEXT_WEIGHT,
      snippet: text.snippet,
      matchType: MemoryMatchTypes.HYBRID,
    })
  }
  return merged
}
```

- [ ] **Step 4: Refactor memory and knowledge query classes**

Replace duplicated text/vector merge loops with `mergeHybridCandidates`, mapping `memoryId` and `documentId` to the shared `id` field at the boundary.

- [ ] **Step 5: Run query tests**

Run: `bun test src/test/domain/memory/MemoryQueryService.test.ts src/test/domain/knowledge/KnowledgeQueryService.test.ts`

Expected: PASS.

### Task 5: Extract Shared LanceDB Vector Table Core

**Files:**

- Create: `packages/memory/src/shared/vector/LanceVectorTable.ts`
- Modify: `packages/memory/src/memory/storage/Vectors.ts`
- Modify: `packages/memory/src/knowledge/storage/Vectors.ts`
- Test: `src/test/storage/memory/utils/MemoryVectorSchemaHelper.test.ts`

- [ ] **Step 1: Add failing vector config test**

Add a test proving memory and knowledge vector stores expose table metadata through a shared table stats helper. The test should import `buildVectorStoreStats` from `@velaros-ai/memory`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/storage/memory/utils/MemoryVectorSchemaHelper.test.ts`

Expected: FAIL because `buildVectorStoreStats` is not exported.

- [ ] **Step 3: Implement shared vector table core**

Create `LanceVectorTable.ts` with shared helpers for stats mapping, dimension extraction, scalar index creation, and vector index creation. Keep table names and predicates in memory/knowledge vector classes.

- [ ] **Step 4: Refactor vector stores**

Update `MemoryVectors` and `KnowledgeVectors` to call shared vector helpers while keeping public methods unchanged.

- [ ] **Step 5: Run vector/storage tests**

Run: `bun test src/test/storage/memory src/test/domain/memory/EmbeddingRuntimeSelection.test.ts`

Expected: PASS.

### Task 6: Move Knowledge Ingestion Directory

**Files:**

- Create: `packages/memory/src/knowledge/ingestion/Ingestion.ts`
- Create: `packages/memory/src/knowledge/ingestion/WorkspaceStore.ts`
- Create: `packages/memory/src/knowledge/ingestion/index.ts`
- Modify: `packages/memory/src/knowledge/domain/index.ts`
- Modify: `packages/memory/src/runtime/Runtime.ts` or `packages/memory/src/Runtime.ts`
- Delete: `packages/memory/src/knowledge/domain/Ingestion.ts`
- Delete: `packages/memory/src/knowledge/storage/WorkspaceStore.ts`
- Test: `src/test/domain/knowledge/KnowledgeWorkspaceStore.test.ts`

- [ ] **Step 1: Add failing ingestion boundary test**

Add a boundary assertion that old ingestion/storage files are absent and new ingestion files exist.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test src/test/domain/knowledge/KnowledgeWorkspaceStore.test.ts`

Expected: FAIL because old files still exist.

- [ ] **Step 3: Move ingestion files**

Move `KnowledgeIngestion` and `KnowledgeWorkspace` to `knowledge/ingestion/**`, update imports from domain/storage/runtime/tests, and export them from `knowledge/ingestion/index.ts`.

- [ ] **Step 4: Run knowledge tests**

Run: `bun test src/test/domain/knowledge`

Expected: PASS.

### Task 7: Runtime/Public Entry Cleanup

**Files:**

- Create: `packages/memory/src/runtime/Runtime.ts`
- Modify: `packages/memory/src/index.ts`
- Modify: `packages/memory/src/cli.ts`
- Modify: `packages/memory/README.md`
- Delete or reduce: `packages/memory/src/Runtime.ts`
- Test: `packages/memory/test/cli.test.mjs`

- [ ] **Step 1: Add failing package CLI/name test**

Update `packages/memory/test/cli.test.mjs` test names and assertions to refer to "memory package cli" and import the package from the renamed dist path.

- [ ] **Step 2: Run package test to verify failure before build updates**

Run: `bun run --cwd packages/memory test`

Expected: FAIL until package imports/build references are correct.

- [ ] **Step 3: Move runtime file and narrow exports**

Move `src/Runtime.ts` to `src/runtime/Runtime.ts`. Update `src/index.ts` to export stable symbols explicitly and remove broad `export *` where possible.

- [ ] **Step 4: Run package typecheck/test**

Run: `bun run --cwd packages/memory typecheck && bun run --cwd packages/memory test`

Expected: PASS.

### Task 8: Docs, Architecture Guards, and Final Verification

**Files:**

- Modify: docs and architecture guard files listed in the File Structure section.

- [ ] **Step 1: Update docs and arch guard references**

Replace live docs/config references from `packages/memory-knowledge` and `@velaros/memory-knowledge` to `packages/memory` and `@velaros-ai/memory`. Historical Superpowers specs/plans may keep old names.

- [ ] **Step 2: Search for forbidden live references**

Run: `rg -n "@velaros/memory-knowledge|packages/memory-knowledge" package.json tsconfig.json tsconfig.node.json electron.vite.config.ts scripts packages src docs --glob '!docs/superpowers/**' --glob '!**/dist/**'`

Expected: no output.

- [ ] **Step 3: Run focused verification**

Run:

```bash
bun run --cwd packages/memory typecheck
bun run --cwd packages/memory test
bun test src/test/domain/memory src/test/domain/knowledge src/test/storage/memory src/test/tools/collections/MemoryTools.test.ts src/test/tools/collections/ToolInputBounds.test.ts src/test/main/tools/ToolRegistryBoundary.test.ts
bun run scripts:run typecheck:node
bun run scripts:run check:architecture
```

Expected: all commands exit 0.

- [ ] **Step 4: Inspect changed files**

Run: `git status --short`

Expected: memory package, related config/docs/tests, and pre-existing unrelated dirty files are distinguishable. Do not stage or revert unrelated user changes.
