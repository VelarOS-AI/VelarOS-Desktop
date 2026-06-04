# Tool Batch Management Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a resident `tool_batch` ToolOS control tool that can discover, read, plan, import, replace, and remove tool pages in one structured call.

**Architecture:** Keep existing ToolOS primitives as the source of truth. `tool_batch` lives beside `tool_map` / `tool_find` / `tool_read` / `tool_replace`, reuses page cards from `buildToolDiscoveryCards`, and delegates all mutations to the same replacement planner used by `tool_replace`.

**Tech Stack:** TypeScript, Bun test, Zod schemas, existing VelarOS `defineVelaTool`, ToolOS page-card helpers, core resident-tool metadata.

---

## File Structure

- Modify `src/test/tools/collections/BuiltinTools.test.ts`
  - Adds red tests for `tool_batch` registration, discovery grouping, dry-run planning, import, replace, remove, plugin blocking, and workspace-root recommendations.
- Modify `src/test/tools/ToolCollections.test.ts`
  - Adds resident metadata and render fallback assertions for `tool_batch`.
- Modify `src/test/main/agent/RunProfile.test.ts`
  - Updates exact resident ToolOS kernel arrays that currently list six tools.
- Modify `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
  - Updates local `ToolSpaceTools` fixture to include `tool_batch`.
- Modify `packages/core/src/constants/residentTools.ts`
  - Adds `tool_batch` to `ToolSpaceKernelToolNames`.
- Modify `packages/core/src/constants/toolMetadataCatalog.ts`
  - Adds resident exposure metadata for `tool_batch`.
- Modify `src/main/tools/collections/builtin/Categories.ts`
  - Adds the `toolBatchMethodSchema`, target resolution helpers, dry-run replacement planner, and `runToolBatch`.
  - Refactors `replaceToolSpacePages` through a shared replacement planner so `tool_batch(action:"plan" | dryRun:true)` can compute impact without mutating `codingSession`.
- Modify `src/main/tools/collections/builtin/Categories.tool.ts`
  - Registers `tool_batch` as a resident control tool.
- Modify `packages/agent-runtime/src/prompts/catalog.ts`
  - Mentions `tool_batch` as the preferred batch import/discovery path.
- Modify `packages/agent-runtime/src/prompts/segments.ts`
  - Updates runtime ToolOS guidance to prefer `tool_batch` for category or multi-tool imports.
- Modify `src/main/agent/skills/BuiltinRole.ts`
  - Updates built-in role guidance for the new ToolOS batch manager.
- Modify `src/main/agent/SubAgentDispatcher.ts`
  - Updates sub-agent ToolOS guidance so child agents use `tool_batch` before multi-round tool discovery.
- Modify `src/renderer/src/i18n/messages/en-US.ts`
  - Adds tool label and description for `tool_batch`.
- Modify `src/renderer/src/i18n/messages/zh-CN.ts`
  - Adds Chinese tool label and description for `tool_batch`.

---

### Task 1: Resident Registration And Metadata

**Files:**
- Modify: `src/test/tools/collections/BuiltinTools.test.ts`
- Modify: `src/test/tools/ToolCollections.test.ts`
- Modify: `src/test/main/agent/RunProfile.test.ts`
- Modify: `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
- Modify: `packages/core/src/constants/residentTools.ts`
- Modify: `packages/core/src/constants/toolMetadataCatalog.ts`
- Modify: `src/main/tools/collections/builtin/Categories.tool.ts`

- [x] **Step 1: Write the failing registration test**

Add this test after `test('tool space protocol replaces retired discovery tools', ...)` in `src/test/tools/collections/BuiltinTools.test.ts`:

```ts
test('tool_batch is registered as the ToolOS batch manager', () => {
  assert.ok(builtinTools.tool_batch)

  const discoverParse = builtinTools.tool_batch.schema.safeParse({
    action: 'discover',
    queries: ['workspace read', 'run commands'],
    categoryIds: ['workspace'],
    reason: 'Need a batch directory before importing tools',
  })
  const importParse = builtinTools.tool_batch.schema.safeParse({
    action: 'import',
    categoryIds: ['workspace'],
    reason: 'Need all workspace tools for a coding task',
  })

  assert.equal(discoverParse.success, true)
  assert.equal(importParse.success, true)
  assert.match(builtinTools.tool_batch.description, /批量|batch/i)
  assert.match(builtinTools.tool_batch.description, /tool_replace/)
  assert.match(builtinTools.tool_batch.description, /next turn|下一轮/i)
})
```

- [x] **Step 2: Write the failing metadata tests**

In `src/test/tools/ToolCollections.test.ts`, update the existing resident/render assertions:

```ts
test('resident tool constants are backed by profile exposure metadata', () => {
  for (const toolName of ToolSpaceKernelToolNames) {
    assert.equal(
      DefaultToolExposureByName[toolName]?.alwaysResident,
      true,
      `${toolName} should be resident in every profile`
    )
  }

  assert.ok(
    ToolSpaceKernelToolNames.includes('tool_batch' as (typeof ToolSpaceKernelToolNames)[number]),
    'tool_batch should be a ToolOS kernel tool'
  )

  for (const [profile, toolNames] of Object.entries(ResidentBootstrapToolNamesByProfile)) {
    for (const toolName of toolNames) {
      assert.equal(
        DefaultToolExposureByName[toolName]?.profiles?.[
          profile as keyof typeof ResidentBootstrapToolNamesByProfile
        ]?.alwaysResident,
        true,
        `${toolName} should be resident in ${profile}`
      )
    }
  }
})
```

Update `test('tool space methods use semantic render kinds with generic wrench fallback', ...)`:

```ts
test('tool space methods use semantic render kinds with generic wrench fallback', () => {
  assert.equal(inferToolRenderKind('tool_batch'), 'tool-catalog')
  assert.equal(inferToolRenderKind('tool_map'), 'tool-map')
  assert.equal(inferToolRenderKind('tool_find'), 'tool-find')
  assert.equal(inferToolRenderKind('tool_page'), 'tool-page')
  assert.equal(inferToolRenderKind('tool_read'), 'tool-read')
  assert.equal(inferToolRenderKind('tool_replace'), 'tool-replace')
  assert.equal(inferToolRenderKind('tool_reflect'), 'tool-reflect')
  assert.equal(inferToolRenderKind('unknown_future_tool'), 'generic')
})
```

- [x] **Step 3: Update exact resident fixtures to expect `tool_batch`**

In `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`, change the local fixture:

```ts
const ToolSpaceTools = [
  'tool_reflect',
  'tool_batch',
  'tool_map',
  'tool_find',
  'tool_page',
  'tool_read',
  'tool_replace',
]
```

In `src/test/main/agent/RunProfile.test.ts`, update exact arrays that currently contain:

```ts
['tool_reflect', 'tool_map', 'tool_find', 'tool_page', 'tool_read', 'tool_replace']
```

to:

```ts
['tool_reflect', 'tool_batch', 'tool_map', 'tool_find', 'tool_page', 'tool_read', 'tool_replace']
```

- [x] **Step 4: Run registration tests and verify they fail**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch'
bun test src/test/tools/ToolCollections.test.ts -t 'resident tool constants|tool space methods'
```

Expected: fail because `builtinTools.tool_batch` is undefined and `ToolSpaceKernelToolNames` does not include `tool_batch`.

- [x] **Step 5: Add resident constants and metadata**

In `packages/core/src/constants/residentTools.ts`, update `ToolSpaceKernelToolNames`:

```ts
const ToolSpaceKernelToolNames = [
  'tool_reflect',
  'tool_batch',
  'tool_map',
  'tool_find',
  'tool_page',
  'tool_read',
  'tool_replace',
] as const
```

In `packages/core/src/constants/toolMetadataCatalog.ts`, replace the current ToolOS metadata entries with explicit names:

```ts
  metadataEntry('tool_reflect', toolSpaceMethodMetadata(1, 'tool-reflect')),
  metadataEntry('tool_batch', toolSpaceMethodMetadata(2, 'tool-catalog')),
  metadataEntry('tool_map', toolSpaceMethodMetadata(3, 'tool-map')),
  metadataEntry('tool_find', toolSpaceMethodMetadata(4, 'tool-find')),
  metadataEntry('tool_page', toolSpaceMethodMetadata(5, 'tool-page')),
  metadataEntry('tool_read', toolSpaceMethodMetadata(6, 'tool-read')),
  metadataEntry('tool_replace', toolSpaceMethodMetadata(7, 'tool-replace')),
```

- [x] **Step 6: Add a temporary schema export and tool registration**

In `src/main/tools/collections/builtin/Categories.ts`, add this schema near the other ToolOS method schemas:

```ts
const toolBatchSchema = z.object({
  action: z
    .enum(['plan', 'discover', 'read', 'import', 'replace', 'remove'])
    .describe(parameterDescription({ description: '批量工具管理动作。' })),
  queries: z
    .array(z.string().trim().min(1).max(240).refine(isChineseOrEnglishToolSearchQuery, {
      message: 'tool_batch queries 只允许使用中文或英文搜索词；数字和工具名常用符号可以作为辅助内容。',
    }))
    .max(6)
    .default([])
    .describe(parameterDescription({ description: '批量搜索的任务意图、工具名或能力名。' })),
  categoryIds: z
    .array(toolDiscoveryCategorySchema)
    .max(8)
    .default([])
    .describe(parameterDescription({ description: '要批量发现、导入或移除的工具分类。' })),
  pageIds: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '要批量读取、导入或移除的工具页 id。' })),
  pageIn: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '显式换入的工具页 id。' })),
  pageOut: z
    .array(z.string().trim().min(1).max(180))
    .max(20)
    .default([])
    .describe(parameterDescription({ description: '显式换出的工具页 id。' })),
  kinds: z
    .array(toolDiscoveryKindSchema)
    .max(3)
    .default(['tool', 'capability', 'plugin'])
    .describe(parameterDescription({ description: '批量匹配的页类型。' })),
  availability: z
    .enum([...ToolDiscoveryAvailabilityValues, 'all'])
    .default('all')
    .describe(parameterDescription({ description: '批量匹配的页状态过滤。' })),
  detail: z
    .enum(['brief', 'schema_preview', 'full'])
    .default('brief')
    .describe(parameterDescription({ description: 'read 动作的详情级别。' })),
  maxMatchesPerQuery: z
    .number()
    .int()
    .min(1)
    .max(12)
    .default(4)
    .describe(parameterDescription({ description: '每个 query 最多导入或返回多少个候选页。' })),
  maxToolsPerCategory: z
    .number()
    .int()
    .min(1)
    .max(40)
    .default(12)
    .describe(parameterDescription({ description: '每个分类最多返回多少个工具页。' })),
  dryRun: z
    .boolean()
    .default(false)
    .describe(parameterDescription({ description: '为 true 时只计划，不改变会话工具状态。' })),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(240)
    .describe(parameterDescription({ description: '为什么需要这次批量工具管理。' })),
})

export const toolBatchMethodSchema = toolBatchSchema.superRefine((value, issueCtx) => {
  const targetCount =
    value.queries.length +
    value.categoryIds.length +
    value.pageIds.length +
    value.pageIn.length +
    value.pageOut.length
  if (targetCount > 0) {
    return
  }
  issueCtx.addIssue({
    code: 'custom',
    message: 'tool_batch 至少需要 queries、categoryIds、pageIds、pageIn 或 pageOut 一个目标。',
    path: ['queries'],
  })
})

export async function runToolBatch(
  ctx: ToolContext,
  input: z.output<typeof toolBatchMethodSchema>
) {
  ctx.abortSignal.throwIfAborted()
  return {
    action: input.action,
    dryRun: input.dryRun || input.action === 'plan',
    matchedPages: [],
    groupedByCategory: [],
    resolvedPageIn: [],
    resolvedPageOut: [],
    blockedBy: [],
    nextTurnHint: 'tool_batch 已注册；批量解析会在后续任务实现。',
    message: 'ContextOS 批量工具管理已处理。',
  }
}
```

In `src/main/tools/collections/builtin/Categories.tool.ts`, import the schema and runner:

```ts
  runToolBatch,
  toolBatchMethodSchema,
```

Add the tool definition before `toolSpaceMap`:

```ts
const toolBatch = defineVelaTool<z.input<typeof toolBatchMethodSchema>>({
  name: 'tool_batch',
  role: 'control',
  category: 'general',
  summary: '批量管理 ContextOS 工具页：批量发现、读取、导入、替换和移除工具能力。',
  suitable: [
    '需要一次性按分类导入一组工具。',
    '需要按多个任务意图批量发现工具。',
    '需要先 dry-run 查看工具换入/移除影响。',
  ],
  forbidden: ['不要用它执行目标工具；批量导入后仍在下一轮调用真实工具。'],
  protocol: [
    'action="discover" 批量查看候选页。',
    'action="plan" 或 dryRun=true 只计划，不改变会话状态。',
    'action="import"/"replace"/"remove" 复用 tool_replace 的 next-turn 工具驻留规则。',
  ],
  usage: ['传 action、queries/categoryIds/pageIds/pageIn/pageOut 和 reason。'],
  examples: [
    { action: 'import', categoryIds: ['workspace'], reason: '需要完整工作区能力' },
    { action: 'plan', queries: ['workspace read', 'run commands'], reason: '先查看需要导入哪些工具' },
  ],
  notes: [
    '批量导入不绕过权限、插件、workspace root 或审批；requiresUserActionDetails 会返回阻塞项。',
    '连续使用工具时优先 tool_batch；只查一个工具时可继续用 tool_find/tool_read。',
  ],
  schema: toolBatchMethodSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => runToolBatch(ctx, toolBatchMethodSchema.parse(input)),
})
```

Add it to `categoriesTools`:

```ts
const categoriesTools = {
  tool_batch: toolBatch,
  tool_map: toolSpaceMap,
  tool_find: toolSpaceFind,
  tool_page: toolSpacePage,
  tool_read: toolSpaceRead,
  tool_replace: toolSpaceReplace,
}
```

- [x] **Step 7: Run registration tests and verify they pass**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch'
bun test src/test/tools/ToolCollections.test.ts -t 'resident tool constants|tool space methods'
```

Expected: pass.

- [x] **Step 8: Commit Task 1**

```bash
git add \
  packages/core/src/constants/residentTools.ts \
  packages/core/src/constants/toolMetadataCatalog.ts \
  src/main/tools/collections/builtin/Categories.ts \
  src/main/tools/collections/builtin/Categories.tool.ts \
  src/test/tools/collections/BuiltinTools.test.ts \
  src/test/tools/ToolCollections.test.ts \
  src/test/main/agent/RunProfile.test.ts \
  src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
git commit -m "feat: register tool batch manager"
```

---

### Task 2: Batch Discovery And Read

**Files:**
- Modify: `src/test/tools/collections/BuiltinTools.test.ts`
- Modify: `src/main/tools/collections/builtin/Categories.ts`

- [x] **Step 1: Write failing tests for `discover` and `read`**

Add these tests near the existing `tool_find` and `tool_read` tests in `src/test/tools/collections/BuiltinTools.test.ts`:

```ts
test('tool_batch discover resolves multiple queries and groups pages by category', async () => {
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'discover',
      queries: ['workspace read', 'commands'],
      categoryIds: ['workspace'],
      maxMatchesPerQuery: 4,
      reason: 'Batch discover coding tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          ['general', 'workspace-inspect'].includes(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch', 'tool_map'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            { name: 'tool_batch', description: 'Batch manage ToolOS pages.', permissions: [] },
            { name: 'run_command', description: 'Run local commands.', permissions: ['process:exec'] },
          ],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: true,
          tools: [
            {
              name: 'velaros_workspace_read',
              description: 'Read workspace project files.',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    action: string
    queryResults: Array<{ query: string; pages: Array<{ name: string }> }>
    groupedByCategory: Array<{ categoryId: string; pages: Array<{ name: string }> }>
    resolvedPageIn: string[]
  }

  assert.equal(result.action, 'discover')
  assert.deepEqual(
    result.queryResults.map((entry) => entry.query),
    ['workspace read', 'commands']
  )
  assert.ok(result.queryResults[0]?.pages.some((page) => page.name === 'velaros_workspace_read'))
  assert.ok(result.queryResults[1]?.pages.some((page) => page.name === 'run_command'))
  assert.ok(
    result.groupedByCategory.some((entry) => entry.categoryId === 'workspace-inspect')
  )
  assert.ok(result.resolvedPageIn.includes('capability:workspace'))
})

test('tool_batch read returns schema previews for multiple tool pages', async () => {
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'read',
      pageIds: ['tool:call_tool_with_timeout', 'tool:missing_tool'],
      detail: 'schema_preview',
      reason: 'Need schemas for batch reflection planning',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch', 'call_tool_with_timeout'],
      describeToolInputSchema: (toolName: string) =>
        toolName === 'call_tool_with_timeout'
          ? {
              profileId: 'guided',
              description: 'Bounded nested call.',
              schema: {
                type: 'object',
                properties: {
                  timeoutMs: { type: 'number', description: 'Timeout in milliseconds.' },
                },
              },
            }
          : null,
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [
            {
              name: 'call_tool_with_timeout',
              description: 'Bounded nested call.',
              permissions: [],
            },
          ],
        },
      ],
    } as any
  )) as {
    action: string
    readResult: { pages: Array<{ id: string; inputSchema?: unknown }>; missingIds: string[] }
  }

  assert.equal(result.action, 'read')
  assert.equal(result.readResult.pages[0]?.id, 'tool:call_tool_with_timeout')
  assert.deepEqual(result.readResult.missingIds, ['tool:missing_tool'])
  assert.ok(result.readResult.pages[0]?.inputSchema)
})
```

- [x] **Step 2: Run tests and verify they fail**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch discover|tool_batch read'
```

Expected: fail because `runToolBatch` returns empty arrays and no `queryResults` or `readResult`.

- [x] **Step 3: Add batch summary and grouping helpers**

In `src/main/tools/collections/builtin/Categories.ts`, add these helpers after `summarizeToolSpacePageRef`:

```ts
type ToolBatchPageSummary = ReturnType<typeof summarizeToolSpacePageRef>

interface ToolBatchCategorySummary {
  categoryId: ToolCategoryId
  label: string
  summary: Nullable<string>
  pages: ToolBatchPageSummary[]
  statusSummary: ReturnType<typeof buildToolSpaceStatusSummary>
}

function summarizeToolBatchPage(card: ToolDiscoveryCard): ToolBatchPageSummary {
  return summarizeToolSpacePageRef(card)
}

function groupToolBatchPages(cards: readonly ToolDiscoveryCard[]): ToolBatchCategorySummary[] {
  const grouped = new Map<ToolCategoryId, ToolDiscoveryCard[]>()
  for (const card of cards) {
    const pages = grouped.get(card.categoryId) ?? []
    pages.push(card)
    grouped.set(card.categoryId, pages)
  }

  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([categoryId, pages]) => ({
      categoryId,
      label: ToolCategoryDefinitions[categoryId]?.label ?? categoryId,
      summary: ToolCategoryDefinitions[categoryId]?.description ?? null,
      pages: pages.map(summarizeToolBatchPage),
      statusSummary: buildToolSpaceStatusSummary(pages),
    }))
}

function uniqueToolSpaceIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
}

function pageIdsForCategories(categoryIds: readonly ToolCategoryId[]): string[] {
  return [...new Set(categoryIds.map((categoryId) => `capability:${categoryId}`))]
}
```

- [x] **Step 4: Add target resolution for non-mutating actions**

Add this helper below the grouping helpers:

```ts
interface ToolBatchResolvedTargets {
  matchedCards: ToolDiscoveryCard[]
  pageIn: string[]
  pageOut: string[]
  missingPageIds: string[]
  queryResults: Array<{
    query: string
    pages: Array<ToolBatchPageSummary & { score: number; matchSignals: ToolMatchSignal[] }>
  }>
}

function resolveToolBatchTargets(
  ctx: ToolContext,
  input: z.output<typeof toolBatchMethodSchema>
): ToolBatchResolvedTargets {
  const allCards = buildToolDiscoveryCards(ctx)
  const cardsById = new Map(allCards.map((card) => [card.id, card]))
  const explicitPageIds = uniqueToolSpaceIds([...input.pageIds, ...input.pageIn, ...input.pageOut])
  const missingPageIds = explicitPageIds.filter((id) => !cardsById.has(id))
  const matchedCardMap = new Map<string, ToolDiscoveryCard>()
  const queryResults: ToolBatchResolvedTargets['queryResults'] = []

  for (const id of explicitPageIds) {
    const card = cardsById.get(id)
    if (card) {
      matchedCardMap.set(card.id, card)
    }
  }

  for (const categoryId of input.categoryIds) {
    const capabilityId = `capability:${categoryId}`
    const card = cardsById.get(capabilityId)
    if (card) {
      matchedCardMap.set(card.id, card)
    }
  }

  for (const query of input.queries) {
    const searchResult = searchToolDiscoveryCards(
      ctx,
      toolSpaceFindSchema.parse({
        op: 'find',
        query,
        kind: input.kinds.length === 1 ? input.kinds[0] : 'all',
        availability: input.availability,
        categoryIds: input.categoryIds,
        limit: input.maxMatchesPerQuery,
      })
    )
    const pages = searchResult.pages.map((page) => ({
      ...page,
      score: page.score,
      matchSignals: page.matchSignals,
    }))
    queryResults.push({ query, pages })
    for (const page of searchResult.pages) {
      const card = cardsById.get(page.id)
      if (card) {
        matchedCardMap.set(card.id, card)
      }
    }
  }

  const pageIn = uniqueToolSpaceIds([
    ...pageIdsForCategories(input.categoryIds),
    ...input.pageIds,
    ...input.pageIn,
  ])
  const pageOut = uniqueToolSpaceIds([
    ...input.pageOut,
    ...(input.action === 'remove' ? [...input.pageIds, ...pageIdsForCategories(input.categoryIds)] : []),
  ])

  return {
    matchedCards: [...matchedCardMap.values()],
    pageIn,
    pageOut,
    missingPageIds,
    queryResults,
  }
}
```

- [x] **Step 5: Implement `discover` and `read` in `runToolBatch`**

Replace the temporary `runToolBatch` body with:

```ts
export async function runToolBatch(
  ctx: ToolContext,
  input: z.output<typeof toolBatchMethodSchema>
) {
  ctx.abortSignal.throwIfAborted()

  const resolved = resolveToolBatchTargets(ctx, input)
  const matchedPages = resolved.matchedCards.map(summarizeToolBatchPage)
  const groupedByCategory = groupToolBatchPages(resolved.matchedCards)
  const dryRun = input.dryRun || input.action === 'plan'

  if (input.action === 'read') {
    const ids = uniqueToolSpaceIds([...input.pageIds, ...resolved.matchedCards.map((card) => card.id)])
    const readResult = describeToolDiscoveryCards(
      ctx,
      toolSpaceReadSchema.parse({
        op: 'read',
        ids,
        detail: input.detail,
      })
    )
    return {
      action: input.action,
      dryRun: true,
      matchedPages,
      groupedByCategory,
      queryResults: resolved.queryResults,
      readResult,
      resolvedPageIn: [],
      resolvedPageOut: [],
      blockedBy: [],
      nextTurnHint: 'read 只读取工具页和 schema，不改变工具驻留状态。',
      message: 'ContextOS 批量读取工具页已完成。',
    }
  }

  if (input.action === 'discover') {
    return {
      action: input.action,
      dryRun: true,
      matchedPages,
      groupedByCategory,
      queryResults: resolved.queryResults,
      resolvedPageIn: resolved.pageIn,
      resolvedPageOut: [],
      blockedBy: [],
      nextTurnHint: 'discover 只返回候选工具页；需要导入时用 action="import" 或 action="plan" 先看影响。',
      message: 'ContextOS 批量发现工具页已完成。',
    }
  }

  return {
    action: input.action,
    dryRun,
    matchedPages,
    groupedByCategory,
    queryResults: resolved.queryResults,
    resolvedPageIn: resolved.pageIn,
    resolvedPageOut: resolved.pageOut,
    blockedBy: [],
    nextTurnHint: dryRun
      ? '批量计划未改变工具状态。'
      : '批量工具替换会在后续任务中接入 tool_replace。',
    message: 'ContextOS 批量工具管理已处理。',
  }
}
```

- [x] **Step 6: Run focused tests**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch discover|tool_batch read'
```

Expected: pass.

- [x] **Step 7: Commit Task 2**

```bash
git add src/main/tools/collections/builtin/Categories.ts src/test/tools/collections/BuiltinTools.test.ts
git commit -m "feat: add tool batch discovery"
```

---

### Task 3: Dry-Run Replacement Planner

**Files:**
- Modify: `src/test/tools/collections/BuiltinTools.test.ts`
- Modify: `src/main/tools/collections/builtin/Categories.ts`

- [x] **Step 1: Write the failing dry-run test**

Add this test near the `tool_replace page-in directly enableable tools...` test:

```ts
test('tool_batch plan returns replacement impact without mutating tool state', async () => {
  const enabledCategories: ToolCategoryId[] = []
  const loadedToolNames: string[] = []
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'plan',
      categoryIds: ['system-control'],
      pageIds: ['tool:reveal_path'],
      reason: 'Need to inspect batch impact first',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', ...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: (categories: ToolCategoryId[]) => {
          enabledCategories.push(...categories)
          return enabledCategories
        },
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) =>
          category === 'general' || enabledCategories.includes(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: false,
          tools: [
            {
              name: 'reveal_path',
              description: 'Reveal a path in the OS file manager.',
              permissions: ['system:open'],
            },
          ],
        },
      ],
    } as any
  )) as {
    dryRun: boolean
    resolvedPageIn: string[]
    replaceResult: {
      enabledCapabilities: ToolCategoryId[]
      preparedTools: string[]
      activeThisTurn: boolean
    }
  }

  assert.equal(result.dryRun, true)
  assert.deepEqual(result.resolvedPageIn.sort(), ['capability:system-control', 'tool:reveal_path'].sort())
  assert.deepEqual(result.replaceResult.enabledCapabilities, ['system-control'])
  assert.deepEqual(result.replaceResult.preparedTools, ['reveal_path'])
  assert.equal(result.replaceResult.activeThisTurn, false)
  assert.deepEqual(enabledCategories, [])
  assert.deepEqual(loadedToolNames, [])
})
```

- [x] **Step 2: Run the dry-run test and verify it fails**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch plan returns replacement impact'
```

Expected: fail because `runToolBatch` has no `replaceResult`.

- [x] **Step 3: Refactor replacement into a dry-run capable helper**

In `src/main/tools/collections/builtin/Categories.ts`, replace the start of `replaceToolSpacePages` with a new internal helper:

```ts
async function planToolSpaceReplacement(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>,
  options: { apply: boolean }
) {
  ctx.abortSignal.throwIfAborted()

  const cards = buildToolDiscoveryCards(ctx)
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  const pageIn = [...new Set(input.pageIn)]
  const pageOut = [...new Set(input.pageOut)]
  const missingPages = [...pageIn, ...pageOut].filter((id) => !cardsById.has(id))
```

Keep the existing body unchanged until the mutation calls, then guard mutations:

```ts
  if (!categoriesToEnable.isEmpty) {
    if (ctx.requestToolCategoryAccess) {
      if (options.apply) {
        const result = await ctx.requestToolCategoryAccess(categoriesToEnable, input.reason)
        enabledCapabilities.push(...result.enabledCategories)
        if (!result.approved) {
          requiresApproval.push(...pageIn.filter((id) => id.startsWith('capability:')))
        }
      } else {
        enabledCapabilities.push(...categoriesToEnable)
      }
    } else {
      if (options.apply) {
        ctx.codingSession.enableToolCategories(categoriesToEnable, input.reason)
      }
      enabledCapabilities.push(...categoriesToEnable)
    }
  }
```

Guard tool-name imports:

```ts
  if (!preparedTools.isEmpty && options.apply) {
    ctx.codingSession.enableToolNames(preparedTools, input.reason)
  }
```

Guard removals:

```ts
  if (!disabledCapabilities.isEmpty && options.apply) {
    ctx.codingSession.disableToolCategories([...new Set(disabledCapabilities)], input.reason)
  }
  if (!pageOutTools.isEmpty && options.apply) {
    ctx.codingSession.disableToolNames?.([...new Set(pageOutTools)], input.reason)
  }
```

Set `message` based on dry-run:

```ts
    message: options.apply
      ? 'ContextOS 工具页替换已处理。'
      : 'ContextOS 工具页替换计划已生成；dry-run 未改变会话工具状态。',
```

Then rewrite `replaceToolSpacePages`:

```ts
export async function replaceToolSpacePages(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>
) {
  return planToolSpaceReplacement(ctx, input, { apply: true })
}
```

Add a non-exported preview helper:

```ts
async function previewToolSpacePagesReplacement(
  ctx: ToolContext,
  input: z.output<typeof toolSpaceReplaceSchema>
) {
  return planToolSpaceReplacement(ctx, input, { apply: false })
}
```

- [x] **Step 4: Wire `plan` and dry-run mutating actions**

In `runToolBatch`, before the final return, add:

```ts
  const shouldPlanReplacement =
    input.action === 'plan' ||
    input.action === 'import' ||
    input.action === 'replace' ||
    input.action === 'remove'

  if (shouldPlanReplacement) {
    const replaceInput = toolSpaceReplaceSchema.parse({
      op: 'replace',
      pageIn: input.action === 'remove' ? [] : resolved.pageIn,
      pageOut: input.action === 'import' ? [] : resolved.pageOut,
      reason: input.reason,
    })
    const replaceResult =
      dryRun || input.action === 'plan'
        ? await previewToolSpacePagesReplacement(ctx, replaceInput)
        : await replaceToolSpacePages(ctx, replaceInput)

    return {
      action: input.action,
      dryRun,
      matchedPages,
      groupedByCategory,
      queryResults: resolved.queryResults,
      resolvedPageIn: replaceInput.pageIn,
      resolvedPageOut: replaceInput.pageOut,
      replaceResult,
      blockedBy: replaceResult.blockedBy,
      nextTurnHint: replaceResult.nextTurnHint,
      message:
        dryRun || input.action === 'plan'
          ? 'ContextOS 批量工具计划已生成；未改变会话工具状态。'
          : 'ContextOS 批量工具替换已处理。',
    }
  }
```

- [x] **Step 5: Run dry-run and existing replace tests**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch plan returns replacement impact|tool_replace page-in directly enableable tools'
```

Expected: pass. The existing `tool_replace` behavior must remain unchanged.

- [x] **Step 6: Commit Task 3**

```bash
git add src/main/tools/collections/builtin/Categories.ts src/test/tools/collections/BuiltinTools.test.ts
git commit -m "feat: add tool batch dry run"
```

---

### Task 4: Import, Replace, Remove, Plugin Blocking, Workspace Root Recommendations

**Files:**
- Modify: `src/test/tools/collections/BuiltinTools.test.ts`
- Modify: `src/main/tools/collections/builtin/Categories.ts`

- [x] **Step 1: Write import test for workspace bundle expansion**

Add this test near the dry-run test:

```ts
test('tool_batch import expands workspace bundle to child capabilities', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'import',
      categoryIds: ['workspace'],
      reason: 'Need the complete workspace tool bundle',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        enableToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        { category: { id: 'workspace', label: '工作区（全部）' }, enabled: false, tools: [] },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [{ name: 'velaros_workspace_read', description: 'Read files.', permissions: ['fs:read'] }],
        },
        {
          category: { id: 'workspace-edit', label: '工作区修改' },
          enabled: false,
          tools: [{ name: 'velaros_workspace_prepare_edit', description: 'Prepare edits.', permissions: ['fs:write'] }],
        },
        {
          category: { id: 'workspace-execute', label: '验证与执行' },
          enabled: false,
          tools: [{ name: 'velaros_workspace_run_command', description: 'Run workspace command.', permissions: ['process:exec'] }],
        },
      ],
    } as any
  )) as {
    resolvedPageIn: string[]
    replaceResult: { enabledCapabilities: ToolCategoryId[] }
  }

  assert.deepEqual(result.resolvedPageIn, ['capability:workspace'])
  assert.deepEqual(result.replaceResult.enabledCapabilities, [
    'workspace-inspect',
    'workspace-edit',
    'workspace-execute',
  ])
  assert.equal(enabledCategories.has('workspace-inspect'), true)
  assert.equal(enabledCategories.has('workspace-edit'), true)
  assert.equal(enabledCategories.has('workspace-execute'), true)
})
```

- [x] **Step 2: Write replace and remove tests**

Add:

```ts
test('tool_batch replace supports simultaneous page-in and page-out', async () => {
  const loadedToolNames: string[] = ['old_tool']
  const enabledCategories = new Set<ToolCategoryId>(['general', 'system-control'])
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'replace',
      pageIn: ['tool:reveal_path'],
      pageOut: ['tool:old_tool'],
      reason: 'Swap system tools for the next turn',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => loadedToolNames,
        enableToolCategories: () => [...enabledCategories],
        enableToolNames: (toolNames: string[]) => {
          loadedToolNames.push(...toolNames)
          return loadedToolNames
        },
        disableToolNames: (toolNames: string[]) => {
          for (const toolName of toolNames) {
            const index = loadedToolNames.indexOf(toolName)
            if (index >= 0) {
              loadedToolNames.splice(index, 1)
            }
          }
          return loadedToolNames
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'system-control', label: '系统控制' },
          enabled: true,
          tools: [
            { name: 'reveal_path', description: 'Reveal a path.', permissions: ['system:open'] },
            { name: 'old_tool', description: 'Old system helper.', permissions: ['system:open'] },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: { preparedTools: string[]; pageOutTools: string[] }
  }

  assert.deepEqual(result.replaceResult.preparedTools, ['reveal_path'])
  assert.deepEqual(result.replaceResult.pageOutTools, ['old_tool'])
  assert.equal(loadedToolNames.includes('reveal_path'), true)
  assert.equal(loadedToolNames.includes('old_tool'), false)
})

test('tool_batch remove disables non-protected categories and skips protected defaults', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general', 'system-control'])
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'remove',
      categoryIds: ['general', 'system-control'],
      reason: 'Unload optional system tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        disableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.delete(category))
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [{ name: 'tool_batch', description: 'Batch manager.', permissions: [] }],
        },
        {
          category: {
            id: 'system-control',
            label: '系统控制',
            description: '系统控制。',
            defaultEnabled: false,
            requiresExplicitEnable: true,
          },
          enabled: true,
          tools: [{ name: 'reveal_path', description: 'Reveal a path.', permissions: ['system:open'] }],
        },
      ],
    } as any
  )) as {
    replaceResult: {
      disabledCapabilities: ToolCategoryId[]
      skippedPages: string[]
    }
  }

  assert.deepEqual(result.replaceResult.disabledCapabilities, ['system-control'])
  assert.ok(result.replaceResult.skippedPages.includes('capability:general'))
  assert.equal(enabledCategories.has('general'), true)
  assert.equal(enabledCategories.has('system-control'), false)
})
```

- [x] **Step 3: Write plugin and missing workspace root tests**

Add:

```ts
test('tool_batch import reports plugin user action without enabling plugin-backed categories', async () => {
  const enabledCategories = new Set<ToolCategoryId>(['general'])
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'import',
      categoryIds: ['browser'],
      reason: 'Need browser tools',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => [...enabledCategories],
        getBudgetOverrideToolNames: () => [],
        enableToolCategories: (categories: ToolCategoryId[]) => {
          categories.forEach((category) => enabledCategories.add(category))
          return [...enabledCategories]
        },
        hasToolCategoryAccess: (category: ToolCategoryId) => enabledCategories.has(category),
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch'],
      listToolCategories: () => [
        {
          category: { id: 'browser', label: '浏览器' },
          enabled: false,
          tools: [{ name: 'browser_click', description: 'Click browser page.', permissions: ['input:control'] }],
        },
      ],
    } as any
  )) as {
    replaceResult: { requiresUserAction: string[]; enabledCapabilities: ToolCategoryId[] }
  }

  assert.ok(result.replaceResult.requiresUserAction.includes('capability:browser'))
  assert.deepEqual(result.replaceResult.enabledCapabilities, [])
  assert.equal(enabledCategories.has('browser'), false)
})

test('tool_batch import preserves workspace root recommendation for blocked workspace tools', async () => {
  const result = (await builtinTools.tool_batch.execute(
    {
      action: 'import',
      pageIds: ['tool:velaros_workspace_read'],
      reason: 'Need to read workspace files',
    },
    {
      abortSignal: new AbortController().signal,
      codingSession: {
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general'],
        getBudgetOverrideToolNames: () => [],
        hasToolCategoryAccess: (category: ToolCategoryId) => category === 'general',
        ...stubCodingReminderSessionApis,
      },
      role: { id: 'solo-agent' },
      hasWorkspaceRoot: () => false,
      isBrowserModeActive: () => false,
      getCurrentVisibleToolNames: () => ['tool_batch', 'workspace_roots'],
      listToolCategories: () => [
        {
          category: { id: 'general', label: '通用能力' },
          enabled: true,
          tools: [{ name: 'workspace_roots', description: 'Manage workspace roots.', permissions: [] }],
        },
        {
          category: { id: 'workspace-inspect', label: '工作区检索' },
          enabled: false,
          tools: [
            {
              name: 'velaros_workspace_read',
              description: 'Read workspace project files.',
              permissions: ['fs:read'],
            },
          ],
        },
      ],
    } as any
  )) as {
    replaceResult: { recommendedTools: string[]; blockedBy: string[]; nextTurnHint: string }
  }

  assert.deepEqual(result.replaceResult.recommendedTools, ['workspace_roots'])
  assert.ok(result.replaceResult.blockedBy.includes('workspace.missing_root'))
  assert.match(result.replaceResult.nextTurnHint, /workspace_roots/)
})
```

- [x] **Step 4: Run new mutating-action tests and verify they fail if behavior is incomplete**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch import|tool_batch replace|tool_batch remove'
```

Expected before implementation completion: failures in workspace capability resolution, plugin handling, or removal resolution if the previous helper only handled explicit page ids.

- [x] **Step 5: Adjust `resolveToolBatchTargets` for action-specific page-in/page-out**

In `resolveToolBatchTargets`, replace the `pageIn` / `pageOut` construction with:

```ts
  const explicitPageIn = uniqueToolSpaceIds([...input.pageIds, ...input.pageIn])
  const explicitPageOut = uniqueToolSpaceIds([...input.pageOut])
  const categoryCapabilityIds = pageIdsForCategories(input.categoryIds)
  const matchedImportPageIds = input.action === 'import'
    ? [...matchedCardMap.values()]
        .filter((card) => card.kind === 'tool' || card.kind === 'capability')
        .map((card) => card.id)
    : []

  const pageIn = uniqueToolSpaceIds(
    input.action === 'remove'
      ? []
      : [...categoryCapabilityIds, ...explicitPageIn, ...matchedImportPageIds]
  )
  const pageOut = uniqueToolSpaceIds(
    input.action === 'remove'
      ? [...categoryCapabilityIds, ...input.pageIds, ...input.pageOut]
      : explicitPageOut
  )
```

Keep `workspace` unexpanded at the page-id level as `capability:workspace`; `replaceToolSpacePages` already expands it into child categories.

- [x] **Step 6: Run all focused built-in ToolOS tests**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts -t 'tool_batch|tool_replace|tool_find|tool_read|tool_map'
```

Expected: pass.

- [x] **Step 7: Commit Task 4**

```bash
git add src/main/tools/collections/builtin/Categories.ts src/test/tools/collections/BuiltinTools.test.ts
git commit -m "feat: implement tool batch mutations"
```

---

### Task 5: Prompt Guidance, Localization, And Final Verification

**Files:**
- Modify: `packages/agent-runtime/src/prompts/catalog.ts`
- Modify: `packages/agent-runtime/src/prompts/segments.ts`
- Modify: `src/main/agent/skills/BuiltinRole.ts`
- Modify: `src/main/agent/SubAgentDispatcher.ts`
- Modify: `src/renderer/src/i18n/messages/en-US.ts`
- Modify: `src/renderer/src/i18n/messages/zh-CN.ts`
- Modify: `src/test/main/agent/prompts/PromptSegmentCatalog.test.ts`
- Modify: `src/test/main/agent/ContextBuilder.test.ts`
- Modify: `src/test/main/agent/SoloModeAgentProfile.test.ts`
- Modify: `src/test/tools/ToolCollections.test.ts`

- [x] **Step 1: Write prompt and localization tests**

In `src/test/main/agent/prompts/PromptSegmentCatalog.test.ts`, add or update assertions where capability hints currently assert `tool_map`:

```ts
assert.match(capabilityHints.text, /tool_batch/)
assert.match(capabilityMap.text, /tool_batch/)
```

In `src/test/main/agent/ContextBuilder.test.ts`, extend the prompt count assertions:

```ts
assert.ok(countOccurrences(context.systemPrompt, 'tool_batch') >= 1)
```

In `src/test/main/agent/SoloModeAgentProfile.test.ts`, extend built-in role assertions:

```ts
assert.match(resolution.skillMarkdown, /tool_batch/)
```

In `src/test/tools/ToolCollections.test.ts`, extend renderer metadata expectations:

```ts
assert.equal(inferToolRenderKind('tool_batch'), 'tool-catalog')
```

- [x] **Step 2: Run prompt tests and verify they fail**

Run:

```bash
bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts -t 'tool'
bun test src/test/main/agent/ContextBuilder.test.ts -t 'tool'
bun test src/test/main/agent/SoloModeAgentProfile.test.ts -t 'tool'
```

Expected: fail because prompt text does not mention `tool_batch`.

- [x] **Step 3: Update runtime prompt guidance**

In `packages/agent-runtime/src/prompts/catalog.ts`, update the ToolOS guidance string to this shape:

```ts
'工具空间按操作系统方式使用：系统会按 run profile 预驻留一组外层启动盘（tool_batch/tool_map/tool_find/tool_page/tool_read/tool_replace/tool_reflect，以及 workspace root、用户动作、模式切换、命令等基础入口）；需要一类工具或多个相关工具时先用 tool_batch 批量发现/计划/导入；其它窄工具可用 tool_find/tool_read 查页表状态和参数 schema 后再装载或申请。'
```

In `packages/agent-runtime/src/prompts/segments.ts`, update the numbered ToolOS rule to:

```ts
'1) ContextOS 工具空间按操作系统方式使用：系统按 run profile 预驻留外层启动盘；需要一类能力或多个相关工具时优先 tool_batch(action:"discover"|"plan"|"import")，只查一个窄工具时再用 tool_map/tool_find/tool_page 查索引、状态和 read 指针。复杂说明与参数 schema 用 tool_read 读取。查隐藏、loadable 或不确定工具时默认 availability:"all"；只有确认要找本轮已驻留可直接调用的工具时才用 availability:"visible"。'
```

In `src/main/agent/skills/BuiltinRole.ts`, update the ToolOS boundary line to mention:

```ts
tool_batch 是批量发现/计划/导入/移除工具的外层管理入口
```

In `src/main/agent/SubAgentDispatcher.ts`, update the sub-agent guidance string to mention:

```ts
缺一类工具或多个相关工具时先用 tool_batch；只缺单个窄工具时再用 tool_map/tool_find/tool_page 查状态和 read 指针
```

- [x] **Step 4: Add renderer localization**

In `src/renderer/src/i18n/messages/en-US.ts`, add beside the other ToolOS labels:

```ts
      tool_batch: 'Batch tools',
```

Add the description beside other ToolOS descriptions:

```ts
      tool_batch:
        'Batch discover, read, import, replace, or remove ContextOS tool pages while preserving ToolOS approval and next-turn rules.',
```

In `src/renderer/src/i18n/messages/zh-CN.ts`, add:

```ts
      tool_batch: '批量工具管理',
```

Add:

```ts
      tool_batch: '批量发现、读取、导入、替换或移除 ContextOS 工具页，并保留 ToolOS 授权和下一轮生效规则。',
```

- [x] **Step 5: Run focused prompt/localization tests**

Run:

```bash
bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts -t 'tool'
bun test src/test/main/agent/ContextBuilder.test.ts -t 'tool'
bun test src/test/main/agent/SoloModeAgentProfile.test.ts -t 'tool'
bun test src/test/tools/ToolCollections.test.ts -t 'tool space methods|resident tool constants'
```

Expected: pass.

- [x] **Step 6: Run full focused verification for this feature**

Run:

```bash
bun test src/test/tools/collections/BuiltinTools.test.ts
bun test src/test/tools/ToolCollections.test.ts
bun test src/test/main/agent/RunProfile.test.ts
bun test src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts
bun test src/test/main/agent/prompts/PromptSegmentCatalog.test.ts
bun test src/test/main/agent/ContextBuilder.test.ts
bun test src/test/main/agent/SoloModeAgentProfile.test.ts
bun run scripts:run typecheck:node
```

Expected: all pass.

- [x] **Step 7: Commit Task 5**

```bash
git add \
  packages/agent-runtime/src/prompts/catalog.ts \
  packages/agent-runtime/src/prompts/segments.ts \
  src/main/agent/skills/BuiltinRole.ts \
  src/main/agent/SubAgentDispatcher.ts \
  src/renderer/src/i18n/messages/en-US.ts \
  src/renderer/src/i18n/messages/zh-CN.ts \
  src/test/main/agent/prompts/PromptSegmentCatalog.test.ts \
  src/test/main/agent/ContextBuilder.test.ts \
  src/test/main/agent/SoloModeAgentProfile.test.ts \
  src/test/tools/ToolCollections.test.ts
git commit -m "docs: guide agents to tool batch"
```

---

## Self-Review Checklist

- Spec coverage:
  - Resident `tool_batch`: Task 1.
  - Batch discover/read: Task 2.
  - Dry-run planning: Task 3.
  - Import/replace/remove with existing ToolOS rules: Task 4.
  - Prompt guidance and localization: Task 5.
  - No retired compatibility tool names reintroduced as tools: Task 1 registration tests keep old names absent.
- Type consistency:
  - `toolBatchMethodSchema` is exported from `Categories.ts` and imported by `Categories.tool.ts`.
  - `runToolBatch(ctx, input)` uses `z.output<typeof toolBatchMethodSchema>`.
  - `replaceResult` is returned only for `plan`, `import`, `replace`, and `remove`.
  - `readResult` is returned only for `read`.
  - `queryResults` is returned for every action to make derived matches inspectable.
- Verification:
  - Focused Bun tests run after each task.
  - `bun run scripts:run typecheck:node` runs after final prompt/localization changes.

## Completion Evidence

Completed on `main`.

- Resident `tool_batch` is registered as the ToolOS batch manager.
- Batch discover/read/plan/import/replace/remove behavior is implemented with the existing ToolOS replacement rules.
- Prompt guidance and renderer localization prefer `tool_batch` for category or multi-tool workflows.
- Focused regression and `typecheck:node` / `typecheck:web` passed after merge.
