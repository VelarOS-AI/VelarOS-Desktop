# Tool Batch Management Design

## Goal

Make ContextOS / ToolOS easier for AI agents by adding one outer batch-management entrypoint that can discover, read, import, replace, and remove tool pages in a single call while preserving the existing permission, approval, plugin, workspace-root, and next-turn residency rules.

## Current State

The current ToolOS surface is powerful but too page-table oriented for routine agent work:

- `tool_map`, `tool_find`, `tool_page`, `tool_read`, and `tool_replace` are separate resident control tools.
- `tool_replace` already supports multiple `pageIn` / `pageOut` values and `capability:*` category imports.
- Models still need several rounds to find the right category, read enough pages, decide which pages to import, then call `tool_replace`.
- `general` is overloaded with ToolOS control, user action, planning, run-profile, context retrieval, and reflection tools.
- Workspace categories are product-useful as `workspace-inspect`, `workspace-edit`, and `workspace-execute`, but agents need a simpler bundle import path for "all workspace tools".

The durable requirement is not to bring back retired compatibility tools such as `enable_tool_categories` or `disable_tool_categories`. The new surface must stay aligned with the current ToolOS page model.

## Non-Goals

- Do not rename or remove existing `tool_map`, `tool_find`, `tool_page`, `tool_read`, `tool_replace`, or `tool_reflect`.
- Do not bypass `ToolExecutionPolicy`, category approval, prompt feature gates, plugin user actions, workspace-root checks, or schema residency budgets.
- Do not perform a broad renderer settings-page redesign in this slice.
- Do not split every `general` tool into new categories in the first implementation.
- Do not make newly imported tools callable in the same turn. Batch imports still become active on the next turn unless the target is already visible.

## Recommended Approach

Add a resident control tool named `tool_batch`.

`tool_batch` is a high-level ToolOS syscall over the existing page table. It should call the same backend helpers that power the current tools:

- `buildToolDiscoveryCards(ctx)` for authoritative page state.
- `searchToolDiscoveryCards(ctx, input)` logic for query matching, either extracted or reused through a shared resolver.
- `describeToolDiscoveryCards(ctx, input)` logic for page reads, either extracted or reused through a shared resolver.
- `replaceToolSpacePages(ctx, input)` for all mutating imports, replacements, and removals.

This keeps all availability reasons, activation guidance, schema previews, and approval behavior consistent with existing ToolOS.

## Tool Contract

### Name And Residency

- Tool name: `tool_batch`
- Role: `control`
- Category: `general`
- Exposure: resident in the same profiles as the other ToolOS kernel tools.
- Render kind: add a semantic batch-management render kind only if the renderer needs it; otherwise use the existing `tool-catalog` / `system-tools` fallback.

### Input Shape

```ts
interface ToolBatchInput {
  action: 'plan' | 'discover' | 'read' | 'import' | 'replace' | 'remove'
  queries?: string[]
  categoryIds?: ToolCategoryId[]
  pageIds?: string[]
  pageIn?: string[]
  pageOut?: string[]
  kinds?: Array<'tool' | 'capability' | 'plugin'>
  availability?: ToolDiscoveryAvailability | 'all'
  detail?: 'brief' | 'schema_preview' | 'full'
  maxMatchesPerQuery?: number
  maxToolsPerCategory?: number
  dryRun?: boolean
  reason: string
}
```

Validation rules:

- `reason` is required for every action because batch operations affect later agent behavior.
- `queries`, `categoryIds`, `pageIds`, `pageIn`, and `pageOut` each have conservative limits.
- `queries` should reuse the current Chinese-or-English validation from `tool_find`.
- `action='read'` requires `pageIds`, or requires enough query/category input to derive page ids.
- `action='import'` accepts `categoryIds`, `pageIds`, or `queries`.
- `action='replace'` accepts both `pageIn` and `pageOut`.
- `action='remove'` accepts `categoryIds`, `pageIds`, or `pageOut`.
- `dryRun=true` is allowed for mutating actions and must return the same plan without touching `codingSession`.

## Action Semantics

### `discover`

Batch discovery returns a grouped directory view:

- query results for each query;
- category summaries for each requested category;
- suggested `pageIn` targets;
- blocked targets with reason codes;
- next action guidance.

This replaces repeated `tool_find` / `tool_map` calls when the model already knows the broad task area.

### `read`

Batch read returns page metadata for many pages at once:

- brief page cards by default;
- `schema_preview` when preparing `tool_reflect`;
- full details only when explicitly requested.

The implementation should cap total pages and truncate large textual fields the same way existing ToolOS read paths do.

### `plan`

Plan is non-mutating. It resolves the requested targets and returns what an import, replace, or remove would do:

- `resolvedPageIn`
- `resolvedPageOut`
- `enabledCapabilities`
- `disabledCapabilities`
- `preparedTools`
- `requiresApproval`
- `requiresUserAction`
- `skippedPages`
- `blockedBy`
- `nextTurnHint`

This gives the model a cheap way to inspect impact before changing the resident set.

### `import`

Import resolves requested categories, pages, and queries into page-in targets:

- category ids become `capability:<categoryId>`.
- `workspace` expands to `workspace-inspect`, `workspace-edit`, and `workspace-execute` through the existing workspace bundle helper.
- query matches should prefer loadable or visible tool pages and include capability pages when the query names a category.
- plugin pages return user-action details and are never silently enabled.

Import calls the same replace path as `tool_replace`, so its effect is next-turn residency.

### `replace`

Replace is the explicit batch version of `tool_replace`:

- `pageIn` imports pages or capabilities.
- `pageOut` removes explicit tool residency or disables non-protected capabilities.
- the result format should mirror `replaceToolSpacePages` so existing renderer and agent summaries can reuse it.

### `remove`

Remove resolves categories and pages into page-out targets:

- tool pages become `pageOut`.
- capability pages disable non-protected categories.
- protected default categories are skipped with reason details.
- removing `workspace` removes the editable/executable/inspect child capabilities only when they are not protected by the surface.

## Target Resolution

Target resolution should be a small internal helper, not logic spread across tool cases:

```ts
interface ToolBatchResolvedTargets {
  matchedPages: ToolDiscoveryCard[]
  pageIn: string[]
  pageOut: string[]
  categoryIds: ToolCategoryId[]
  skippedPages: string[]
  blockedBy: string[]
}
```

Resolution order:

1. Start from explicit `pageIds`, `pageIn`, and `pageOut`.
2. Add capability pages for explicit `categoryIds`.
3. Add top query matches, respecting `kinds`, `availability`, `maxMatchesPerQuery`, and `maxToolsPerCategory`.
4. Deduplicate by page id.
5. Keep unavailable and user-action targets in the plan output, but only mutate through `replaceToolSpacePages`.

## Category Organization In This Slice

Do the minimum category cleanup needed for batch management:

- Keep the existing `ToolCategoryId` union stable.
- Treat `workspace` as the AI-facing bundle import for all workspace subcategories.
- Make batch results show `code-intelligence` as its own category when those tools are registered under that category.
- Keep `general` as the physical category for resident control tools in this slice.
- Add result grouping fields that distinguish `tool-os-control`, `planning`, `user-action`, and `runtime-control` as display-only groups if needed, without changing `ToolCategoryId`.

A later category migration can split `general` into real categories after the batch surface proves useful.

## Result Shape

Every action should return a compact, structured result:

```ts
interface ToolBatchResult {
  action: ToolBatchInput['action']
  dryRun: boolean
  matchedPages: ToolDiscoveryCardSummary[]
  groupedByCategory: ToolBatchCategorySummary[]
  resolvedPageIn: string[]
  resolvedPageOut: string[]
  replaceResult?: Awaited<ReturnType<typeof replaceToolSpacePages>>
  blockedBy: string[]
  nextTurnHint: string
  message: string
}
```

Summaries should include `id`, `kind`, `name`, `categoryId`, `availability`, `nextAction`, `risk`, `reflectEligible`, `activation.pageIn`, and compact reason refs.

## Error Handling

- Invalid empty operations should fail schema validation.
- Missing page ids should be returned as skipped pages, matching current `tool_replace` behavior.
- User-action and approval requirements should be returned as structured details, not thrown.
- Runtime unavailable pages should stay discoverable and explain why they cannot be imported.
- `AbortSignal` must be checked before expensive resolution and before mutation.

## Testing

Add focused tests before implementation:

1. `tool_batch` is registered and resident-control metadata exists.
2. `discover` resolves multiple queries and groups results by category.
3. `plan` returns derived `resolvedPageIn` without mutating `codingSession`.
4. `import` with `categoryIds:['workspace']` expands to workspace child capabilities and delegates to the existing replace path.
5. `replace` supports simultaneous page-in and page-out.
6. `remove` disables non-protected categories and skips protected defaults.
7. plugin-backed categories return `requiresUserAction` and are not enabled silently.
8. missing workspace root returns the existing workspace-root recommendation.

Run the focused built-in tool collection tests first, then the broader tool collection tests if category metadata changed.

## Migration Notes

Existing prompts should be updated to tell agents:

- use `tool_batch` first when they need a category of tools or multiple related tools;
- use `tool_find` / `tool_read` for narrow one-off exploration;
- use `tool_replace` only when they already know exact page ids;
- use `tool_reflect` for one-shot hidden calls after reading schema preview.

This keeps advanced primitives available while giving agents a single high-level path for common batch management.

## Success Criteria

- An agent can import all workspace tools by category in one ToolOS call.
- An agent can search several tool intents and page in the needed loadable tools in one call.
- Batch dry-run shows planned imports/removals without changing session state.
- Existing ToolOS tests keep passing.
- No retired compatibility entrypoint is reintroduced.
