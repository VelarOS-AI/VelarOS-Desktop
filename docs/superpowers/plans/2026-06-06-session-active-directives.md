# Session Active Directives Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add session-scoped active directives that the agent can create, list, archive, and inject into every later prompt turn.

**Architecture:** Reuse `ActiveContextStore` as the persistence substrate and add a narrow builtin tool layer for directive lifecycle operations. Feed directive artifacts into `RuntimePromptSnapshot` and render them through a high-priority user-source prompt segment.

**Tech Stack:** TypeScript, Bun test, existing VelarOS builtin tools, `ActiveContextStore`, `PromptStateBuilder`, `createRuntimePromptSegments`.

---

## File Structure

- Modify `packages/core/src/types/index.ts`: add directive metadata types if needed by tests and tool signatures.
- Modify `packages/agent-runtime/src/agent/PromptState.ts`: load session directive artifacts from `ctx.activeContext`.
- Modify `packages/agent-runtime/src/prompts/segments.ts`: add `sessionActiveDirectives` to the runtime snapshot and render `runtime.session-active-directives`.
- Create `src/main/tools/collections/builtin/ActiveDirectives.tool.ts`: define list/upsert/archive tools.
- Modify `src/main/tools/collections/builtin/Collection.ts`: register directive tools.
- Modify `packages/core/src/constants/toolMetadataCatalog.ts`: mark directive tools as essential/resident-enough control tools if needed by exposure.
- Test `src/test/tools/collections/BuiltinTools.test.ts`: builtin registration and tool behavior.
- Test `src/test/main/agent/prompts/PromptSegmentCatalog.test.ts`: prompt injection, priority, and budget behavior.

### Task 1: Prompt Segment Tests

**Files:**

- Modify: `src/test/main/agent/prompts/PromptSegmentCatalog.test.ts`

- [ ] **Step 1: Write failing prompt injection tests**

Add tests that create a snapshot with `sessionActiveDirectives` containing a prohibition and assert:

```ts
const registry = new PromptRegistry(
  createRuntimePromptSegments(
    createSnapshot({
      sessionActiveDirectives: [
        {
          id: 'directive-1',
          kind: 'requirement',
          scope: 'session',
          status: 'active',
          sessionId: 'session-1',
          title: '禁止开分支',
          content: '不要在本 session 开新分支。',
          metadata: { directive: true, directiveType: 'prohibition' },
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    })
  )
)
const segment = registry
  .compose()
  .dynamicParts.find((part) => part.id === 'runtime.session-active-directives')
assert.ok(segment)
assert.equal(segment.source, 'user')
assert.equal(segment.priority < 1000, true)
assert.match(segment.text, /Session 活跃约束/)
assert.match(segment.text, /禁止开分支/)
assert.match(segment.text, /不要在本 session 开新分支/)
```

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts -t "session active directives"`

Expected: FAIL because `sessionActiveDirectives` is missing from `RuntimePromptSnapshot`.

### Task 2: Tool Behavior Tests

**Files:**

- Modify: `src/test/tools/collections/BuiltinTools.test.ts`

- [ ] **Step 1: Write failing builtin tool tests**

Add tests that assert:

```ts
assert.ok(builtinTools.upsert_active_directive)
assert.ok(builtinTools.archive_active_directive)
assert.ok(builtinTools.list_active_directives)
```

Then execute `upsert_active_directive` with a fake `activeContext` and assert it calls `upsertActiveContextArtifact` with:

```ts
{
  kind: 'requirement',
  scope: 'session',
  status: 'active',
  title: '禁止自动重建索引',
  content: '不要自动批量重建索引。',
  metadata: { directive: true, directiveType: 'prohibition' },
}
```

- [ ] **Step 2: Run test to verify failure**

Run: `bun test src/test/tools/collections/BuiltinTools.test.ts -t "active directive"`

Expected: FAIL because the builtin tools are not registered.

### Task 3: Implement Active Directive Tools

**Files:**

- Create: `src/main/tools/collections/builtin/ActiveDirectives.tool.ts`
- Modify: `src/main/tools/collections/builtin/Collection.ts`

- [ ] **Step 1: Implement schemas and tool execution**

Create tools with these inputs:

```ts
const directiveTypeSchema = z.enum(['prohibition', 'preference', 'process', 'requirement', 'other'])
```

`upsert_active_directive` accepts `id`, `title`, `content`, `directiveType`, and `sourceMessageId`, then calls `ctx.activeContext.upsertActiveContextArtifact`.

`archive_active_directive` accepts `ids`, `title`, and `directiveType`, lists active requirement artifacts, filters only `metadata.directive === true`, and archives matching ids.

`list_active_directives` returns only active requirement artifacts with `metadata.directive === true`.

- [ ] **Step 2: Run tool tests**

Run: `bun test src/test/tools/collections/BuiltinTools.test.ts -t "active directive"`

Expected: PASS.

### Task 4: Implement Prompt Injection

**Files:**

- Modify: `packages/agent-runtime/src/agent/PromptState.ts`
- Modify: `packages/agent-runtime/src/prompts/segments.ts`

- [ ] **Step 1: Add snapshot field**

Add `sessionActiveDirectives: ActiveContextArtifact[]` to `RuntimePromptSnapshot`.

- [ ] **Step 2: Load session directives**

In `PromptStateBuilder.build`, call `toolContext.activeContext.listActiveContextArtifacts({ status: 'active', kinds: ['requirement'] })`, filter `metadata.directive === true`, and pass the result to the snapshot.

- [ ] **Step 3: Render high-priority segment**

Add `runtime.session-active-directives` with `source: 'user'`, `stability: 'dynamic'`, and priority lower than general runtime segments. Render only active directives.

- [ ] **Step 4: Run prompt tests**

Run: `bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts -t "session active directives"`

Expected: PASS.

### Task 5: Add Heuristic Tool Guidance

**Files:**

- Modify: `packages/agent-runtime/src/prompts/segments.ts`
- Test: `src/test/main/agent/prompts/PromptSegmentCatalog.test.ts`

- [ ] **Step 1: Extend runtime guidance**

Add concise guidance telling the model to use the directive tools for explicit session constraints and cancellation requests, and to avoid storing ambiguous complaints.

- [ ] **Step 2: Add assertion**

Assert the relevant prompt text mentions `upsert_active_directive`, `archive_active_directive`, and explicit `禁止/不要再/取消` handling.

- [ ] **Step 3: Run prompt tests**

Run: `bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts -t "active directive"`

Expected: PASS.

### Task 6: Verification

**Files:**

- All touched files.

- [ ] **Step 1: Run targeted tests**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts src/test/main/agent/prompts/PromptSegmentCatalog.test.ts
```

Expected: PASS.

- [ ] **Step 2: Run node typecheck**

Run:

```bash
bun run scripts:run typecheck:node
```

Expected: PASS or report unrelated pre-existing failures with exact evidence.
