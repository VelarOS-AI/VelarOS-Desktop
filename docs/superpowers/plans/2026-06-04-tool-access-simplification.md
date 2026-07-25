# Tool Access Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify ToolOS access by adding stable taxonomy groups, routing batch/map filters through those groups, introducing a shared access-decision helper, and removing the redundant Office session approval prompt while keeping plugin/user-action and high-risk gates.

**Architecture:** Keep `ToolCategoryId` as the capability layer and add `ToolCategoryGroupId` as a discovery/import layer. Add a small access-decision module in `packages/agent-runtime/src/tools` so ToolOS resolver code can report typed gates without changing external page states. Keep implementation behavior-preserving until the explicit Office approval simplification task.

**Tech Stack:** TypeScript, Bun test runner, existing ToolOS helpers in `src/main/tools/collections/builtin/Categories.ts`, `@velaros-ai/core` constants, `@velaros-ai/agent-runtime`.

---

### Task 1: Add Category Group Taxonomy

**Files:**
- Modify: `packages/core/src/types/tool.ts`
- Modify: `packages/core/src/constants/toolCategories.ts`
- Modify: `packages/agent-runtime/src/tools/index.ts`
- Test: `src/test/tools/ToolCollections.test.ts`

- [x] **Step 1: Write failing taxonomy tests**

Add assertions to `src/test/tools/ToolCollections.test.ts`:

```ts
import {
  DefaultOpenToolCategories,
  expandToolCategoryGroups,
  ToolCategoryGroupDefinitions,
} from '@velaros-ai/core/constants/toolCategories'

test('tool category groups expand to stable capability categories', () => {
  assert.deepEqual(expandToolCategoryGroups(['workspace-code']), ['workspace'])
  assert.deepEqual(expandToolCategoryGroups(['workspace-read']), [
    'workspace-inspect',
    'code-intelligence',
  ])
  assert.deepEqual(expandToolCategoryGroups(['tool-os-core', 'web-research']), [
    'general',
    'web',
  ])
  assert.equal(ToolCategoryGroupDefinitions['workspace-code'].permissionBoundary, false)
})

test('default-open tool categories are explicit low-risk capability defaults', () => {
  assert.deepEqual(DefaultOpenToolCategories, ['general', 'workspace-inspect', 'web'])
})
```

- [x] **Step 2: Run taxonomy tests and verify RED**

Run:

```bash
bun test src/test/tools/ToolCollections.test.ts
```

Expected: FAIL because `ToolCategoryGroupDefinitions`, `expandToolCategoryGroups`, and `DefaultOpenToolCategories` do not exist yet.

- [x] **Step 3: Implement taxonomy constants**

Add `ToolCategoryGroupId` to `packages/core/src/types/tool.ts`, add group definitions and helpers to `packages/core/src/constants/toolCategories.ts`, and export them from `packages/agent-runtime/src/tools/index.ts`.

- [x] **Step 4: Run taxonomy tests and verify GREEN**

Run:

```bash
bun test src/test/tools/ToolCollections.test.ts
```

Expected: PASS.

### Task 2: Accept Category Groups In ToolOS Batch And Map Filters

**Files:**
- Modify: `src/main/tools/collections/builtin/Categories.ts`
- Modify: `src/main/tools/collections/builtin/Categories.tool.ts`
- Test: `src/test/tools/collections/BuiltinTools.test.ts`

- [x] **Step 1: Write failing ToolOS group tests**

Add tests to `src/test/tools/collections/BuiltinTools.test.ts`:

```ts
test('tool_batch imports category groups through existing capability pages', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'import',
      categoryGroupIds: ['workspace-code'],
      reason: 'Need grouped workspace coding tools',
    },
    createWorkspaceBatchContext(enabledCategories)
  )) as { resolvedPageIn: string[]; replaceResult: { enabledCapabilities: ToolCategoryId[] } }

  assert.deepEqual(result.resolvedPageIn, ['capability:workspace'])
  assert.deepEqual(result.replaceResult.enabledCapabilities, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
})

test('tool_map exposes category group filters without changing category ids', async () => {
  const result = (await builtinTools.tool_map.execute(
    {
      kind: 'all',
      availability: 'all',
      categoryGroupIds: ['workspace-read'],
      maxToolsPerCategory: 10,
    } as any,
    createWorkspaceMapContext()
  )) as { filters: { categoryGroupIds: string[]; expandedCategoryIds: string[] }; categories: Array<{ categoryId: string }> }

  assert.deepEqual(result.filters.categoryGroupIds, ['workspace-read'])
  assert.deepEqual(result.filters.expandedCategoryIds, ['workspace-inspect', 'code-intelligence'])
  assert.ok(result.categories.some((category) => category.categoryId === 'workspace-inspect'))
})
```

- [x] **Step 2: Run ToolOS group tests and verify RED**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts
```

Expected: FAIL because schemas reject `categoryGroupIds`.

- [x] **Step 3: Implement schema and filter expansion**

Add `categoryGroupIds` to `tool_find`, `tool_page`, `tool_map`, and `tool_batch` schemas. Resolve filters by expanding groups to category ids and then applying the existing workspace bundle expansion. Include `categoryGroupIds` and `expandedCategoryIds` in result filters.

- [x] **Step 4: Run ToolOS group tests and verify GREEN**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts
```

Expected: PASS.

### Task 3: Add Shared Access Decision Helper

**Files:**
- Create: `packages/agent-runtime/src/tools/access-decision.ts`
- Modify: `packages/agent-runtime/src/tools/index.ts`
- Modify: `packages/agent-runtime/src/tools/tool-space-resolver.ts`
- Test: `src/test/tools/collections/BuiltinTools.test.ts`

- [x] **Step 1: Write failing decision-shape test**

Add one assertion to an existing ToolOS page test:

```ts
assert.equal(result.pages[0]?.access?.gates?.security, 'granted')
assert.equal(result.pages[0]?.access?.gates?.capability, 'loadable')
```

- [x] **Step 2: Run ToolOS test and verify RED**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts
```

Expected: FAIL because page summaries do not expose `access.gates`.

- [x] **Step 3: Implement access-decision helper**

Create `access-decision.ts` with typed gates and map the current resolver inputs into behavior-preserving final states. Attach the compact `access` object to `ToolSpacePage`.

- [x] **Step 4: Run ToolOS tests and verify GREEN**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts
```

Expected: PASS.

### Task 4: Remove Redundant Office Session Approval

**Files:**
- Modify: `packages/agent-runtime/src/tools/ExecutionPolicy.ts`
- Test: `src/test/main/agent/ToolExecutionPolicy.test.ts`

- [x] **Step 1: Update Office approval tests to RED**

Replace the two Office session approval tests with:

```ts
test('ToolExecutionPolicy executes office tools without redundant session category approval', async () => {
  const registry = new ToolRegistry()
  let executed = false
  registry.register('create_word_document', createTool(async () => {
    executed = true
    return { path: 'out/a.docx' }
  }), 'office')
  const policy = new ToolExecutionPolicy(registry)
  const messages: string[] = []
  const context = createContext({
    execution: {
      awaitConfirmationDecision: async (message: string) => {
        messages.push(message)
        return { approved: false, message: 'not now' }
      },
    } as any,
  })

  const decision = policy.prepareExecution({
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: {},
    baseContext: context,
    abortSignal: new AbortController().signal,
  })

  assert.equal(decision.allowed, true)
  if (!decision.allowed) throw new Error('expected office tool to prepare')
  assert.deepEqual(await policy.executePrepared(decision.prepared, {}, 'create_word_document'), {
    path: 'out/a.docx',
  })
  assert.equal(executed, true)
  assert.deepEqual(messages, [])
})
```

- [x] **Step 2: Run execution policy test and verify RED**

Run:

```bash
bun test src/test/main/agent/ToolExecutionPolicy.test.ts
```

Expected: FAIL because Office still triggers session approval.

- [x] **Step 3: Remove Office category from session approval list**

Change `sessionApprovalToolCategories` to an empty set so high-risk confirmation is controlled by tool execution options, not a coarse Office category prompt.

- [x] **Step 4: Run execution policy test and verify GREEN**

Run:

```bash
bun test src/test/main/agent/ToolExecutionPolicy.test.ts
```

Expected: PASS.

### Task 5: Verify Focused ToolOS And Type Coverage

**Files:**
- Verify only.

- [x] **Step 1: Run focused tests**

Run:

```bash
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/BuiltinTools.test.ts src/test/main/agent/ToolExecutionPolicy.test.ts
```

Expected: PASS.

- [x] **Step 2: Run typecheck if available through package scripts**

Run:

```bash
bun run scripts:run typecheck
```

Expected: PASS, or report pre-existing unrelated failures with exact output.

- [x] **Step 3: Commit implementation**

Run:

```bash
git add packages/core/src/types/tool.ts packages/core/src/constants/toolCategories.ts packages/agent-runtime/src/tools src/main/tools/collections/builtin src/test/tools src/test/main/agent/ToolExecutionPolicy.test.ts docs/superpowers/plans/2026-06-04-tool-access-simplification.md
git commit -m "feat: simplify tool access taxonomy"
```
