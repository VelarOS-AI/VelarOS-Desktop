# Tool Discovery Protocol Design

## Context

VelarOS already has several model-facing tools for discovering or loading other tools:

- `view_tool_map` lists enabled or requestable tool names.
- `list_available_tools` lists currently visible tools.
- `load_tool_schemas` requests schema injection for later turns.
- `list_inactive_plugins` inspects plugin-backed capabilities.
- `enable_tool_categories` and `disable_tool_categories` mutate session-level capability state.

These tools solve related pieces of the same workflow, but their boundaries are uneven. The model has to know whether a missing capability is a hidden schema, disabled category, inactive plugin, or budget-limited tool before it knows which helper to call. That creates redundant descriptions, larger prompt surface, and brittle model behavior.

The new design replaces those helpers with one coherent Tool Discovery Protocol. The model gets a small permanent tool surface for finding capabilities, reading details, and preparing exact schemas. Concrete business tools still execute as normal AI SDK tools after preparation.

## Goals

1. Replace the existing discovery and capability-loading helpers with one consistent protocol.
2. Reduce permanent model-facing tool surface and schema memory cost.
3. Let the model search hidden tools by intent without seeing every full schema up front.
4. Keep concrete tool execution typed through AI SDK schemas whenever possible.
5. Make tool availability understandable through one state model, independent of categories, plugins, and budget overrides.
6. Remove the old protocol outright. There are no compatibility aliases, migration shims, or dual paths.

## Non-Goals

- Do not introduce generic hidden execution for write, command, browser, office, or plugin tools in the first implementation.
- Do not keep the old tool names available to the model.
- Do not support old tool result shapes.
- Do not preserve prompt instructions that mention the retired tools.
- Do not solve marketplace/plugin installation UX beyond representing required user action.

## Protocol Summary

The permanent discovery surface contains exactly three protocol tools:

1. `tool_search`
2. `tool_describe`
3. `tool_prepare`

Existing helpers are removed:

- `view_tool_map`
- `list_available_tools`
- `load_tool_schemas`
- `list_inactive_plugins`
- `enable_tool_categories`
- `disable_tool_categories`

The replacement is intentionally not backwards compatible. Tests, prompts, UI labels, localization keys, and telemetry references must move to the new names in the same implementation slice.

## Availability Model

Every searchable tool or capability is represented with a unified state:

```ts
type ToolAvailability =
  | 'visible'
  | 'loadable'
  | 'requires_approval'
  | 'requires_user_action'
  | 'unavailable'
```

State meanings:

- `visible`: the concrete AI SDK schema is exposed in the current model turn and can be called directly.
- `loadable`: the capability is allowed, but the concrete schema is hidden by budget or profile selection and can be prepared for the next turn.
- `requires_approval`: the session needs a model-initiated approval request before the capability can load.
- `requires_user_action`: the capability depends on a plugin, connector, or user-controlled activation that the model cannot perform directly.
- `unavailable`: the current role, surface, environment, workspace state, or system settings block the capability.

The model should not need to know whether the state came from a category, plugin prompt feature, disabled system tool, workspace absence, browser-mode isolation, or run profile budget. It follows `state` and `nextAction`.

## Tool Cards

Discovery operates on small searchable cards rather than full schemas.

```ts
interface ToolDiscoveryCard {
  id: string
  kind: 'tool' | 'capability' | 'plugin'
  name: string
  categoryId: string
  providerId?: string
  providerKind?: string
  summary: string
  suitable: string[]
  forbidden: string[]
  aliases: string[]
  permissions: string[]
  risk: 'none' | 'read' | 'write' | 'execute' | 'external' | 'destructive'
  availability: ToolAvailability
  schemaState: 'visible' | 'hidden' | 'not_applicable'
  nextAction:
    | 'call_tool'
    | 'describe'
    | 'prepare_schema'
    | 'request_approval'
    | 'request_user_action'
    | 'none'
}
```

Cards are derived from registered `VelaTool` contracts and provider/category metadata. The card index is rebuilt when providers register or unregister, when tool category definitions change, or when localization-independent description data changes.

## Protocol Tools

### `tool_search`

Purpose: find tools, capabilities, or plugins by user intent.

Input:

```ts
interface ToolSearchInput {
  query: string
  kind?: 'tool' | 'capability' | 'plugin' | 'all'
  availability?: ToolAvailability | 'all'
  categoryIds?: string[]
  limit?: number
}
```

Output:

```ts
interface ToolSearchResult {
  query: string
  results: Array<{
    id: string
    kind: 'tool' | 'capability' | 'plugin'
    name: string
    categoryId: string
    summary: string
    matchReason: string
    score: number
    availability: ToolAvailability
    risk: ToolDiscoveryCard['risk']
    schemaState: ToolDiscoveryCard['schemaState']
    nextAction: ToolDiscoveryCard['nextAction']
  }>
  hasMore: boolean
  message: string
}
```

Search is hybrid:

- lexical matching over names, aliases, category labels, summaries, suitable cases, and forbidden cases;
- vector reranking when embedding is configured and available;
- context weighting for active workspace, browser mode, selected role, enabled prompt features, and current visible schemas.

Embedding failure falls back to deterministic lexical search. The fallback is a normal mode, not an error.

### `tool_describe`

Purpose: inspect selected candidates before preparing or calling them.

Input:

```ts
interface ToolDescribeInput {
  ids: string[]
  detail?: 'brief' | 'full' | 'schema_preview'
  surface?: 'preset' | 'guided' | 'direct' | 'expert'
}
```

Output:

```ts
interface ToolDescribeResult {
  tools: Array<{
    id: string
    kind: 'tool' | 'capability' | 'plugin'
    name: string
    categoryId: string
    description: string
    permissions: string[]
    risk: ToolDiscoveryCard['risk']
    availability: ToolAvailability
    schemaState: ToolDiscoveryCard['schemaState']
    schemaPreview?: unknown
    nextAction: ToolDiscoveryCard['nextAction']
  }>
  missingIds: string[]
  message: string
}
```

`tool_describe` is read-only. It never mutates session state, never enables a capability, and never injects a schema by itself.

`schema_preview` is a compact, non-authoritative shape intended for choosing among tools. The authoritative validation schema is the concrete AI SDK tool schema exposed after `tool_prepare`.

### `tool_prepare`

Purpose: mutate session state so selected tools or capabilities become callable.

Input:

```ts
interface ToolPrepareInput {
  targets: string[]
  action: 'load_schema' | 'enable_capability' | 'disable_capability' | 'request_user_action'
  reason: string
  surface?: 'preset' | 'guided' | 'direct' | 'expert'
  approvalMode?: 'auto' | 'ask' | 'blocking_user_action'
}
```

Output:

```ts
interface ToolPrepareResult {
  requestedTargets: string[]
  preparedTools: string[]
  enabledCapabilities: string[]
  disabledCapabilities: string[]
  requiresApproval: string[]
  requiresUserAction: string[]
  unavailableTargets: string[]
  nextTurnHint: string
  message: string
}
```

Rules:

- `load_schema` records budget overrides for concrete tools and, when needed, enables already-approved categories.
- `enable_capability` requests or applies category access.
- `disable_capability` removes non-protected session capability state.
- `request_user_action` produces the plugin/user-action request path through the existing user action card system.
- Plugin-backed tools cannot be silently enabled.
- Protected default categories cannot be disabled.
- `tool_prepare` does not execute the target tool.

## Model Workflow

The system prompt should state the protocol simply:

```text
When a needed tool is not visible:
1. Use tool_search to find candidate tools or capabilities.
2. Use tool_describe when the candidate is ambiguous or the usage details matter.
3. Use tool_prepare to load schemas, request capability approval, or ask the user to enable a plugin.
4. On the next turn, call only concrete tools whose schemas are actually visible.
```

For user questions like "what tools can you use", the model calls `tool_search` with `availability: 'visible'` and answers only from returned results.

## Runtime Architecture

### Registry Responsibilities

`ToolRegistry` owns the source of truth:

- registered tool definitions;
- provider metadata;
- category metadata;
- visible-schema conversion through `ToolSurfaceCatalog`;
- discovery-card generation;
- availability resolution for a given `ToolContext`;
- search over cards;
- detail rendering;
- preparation target resolution.

The registry should expose methods similar to:

```ts
searchToolDiscoveryCards(ctx, input): ToolSearchResult
describeToolDiscoveryCards(ctx, input): ToolDescribeResult
prepareToolTargets(ctx, input): Promise<ToolPrepareResult>
```

The protocol tool implementations should be thin wrappers over these registry methods.

### Discovery Index

Add a `ToolDiscoveryCatalog` next to `ToolSurfaceCatalog`.

Responsibilities:

- build normalized cards from `ToolDescriptor` and structured description specs;
- cache lexical search fields;
- optionally cache embeddings by runtime key and card content hash;
- score and rank cards;
- invalidate cards when providers or tool definitions change.

`ToolSurfaceCatalog` remains responsible for model-facing schema selection. Discovery cards must not duplicate full schema conversion.

### Preparation

Preparation updates the existing `CodingSessionTracker` state:

- enabled tool categories;
- budget override tool names;
- budget override categories;
- prompt feature requests where allowed;
- session category approvals.

The implementation should normalize all requested ids through the discovery catalog first. Unknown ids are returned in `unavailableTargets` or `missingIds`; they are not guessed or fuzzy-applied.

## Removal Plan

The old protocol is removed in the same change set that introduces the new one.

Required removals:

1. Delete old tool definitions from `Categories.tool.ts`.
2. Replace `Categories.ts` schemas and helpers with the new protocol schemas and shared helpers.
3. Remove old tool names from `categoriesTools`.
4. Remove old prompt text and examples that mention retired names.
5. Update tests that assert old tool existence or old result shapes.
6. Update localizations and UI strings that display old discovery tool names.
7. Update renderer/debug views if they hard-code old activity labels.
8. Ensure architecture or collection tests fail if any retired name is reintroduced.

Retired names are not kept as aliases. If a model calls one of the retired names, it should fail like any other unknown tool.

## Error Handling

Errors should be structured and recoverable:

- Empty search query: validation error.
- Unknown ids in `tool_describe`: return `missingIds`.
- Unknown targets in `tool_prepare`: return `unavailableTargets`.
- Approval denied: return `requiresApproval` with a message and leave state unchanged.
- Plugin activation required: return `requiresUserAction`.
- Embedding unavailable: continue lexical search and include a non-fatal message.
- Tool disabled by system settings: expose as `unavailable`, not loadable.

## Testing

Unit tests:

- discovery cards are generated for visible, loadable, approval-required, user-action-required, and unavailable tools;
- `tool_search` ranks exact name matches above fuzzy/vector matches;
- lexical fallback works when embedding fails;
- `tool_describe` returns detail without mutating session state;
- `tool_prepare` updates budget override names for `load_schema`;
- plugin-backed tools route to user action and cannot auto-enable;
- protected categories cannot be disabled;
- retired tool names are absent from the built-in collection.

Integration tests:

- a compact or tiny run can search for a hidden workspace tool, prepare it, and see its schema in the next turn;
- a user-facing "what tools can you use" answer is based on `tool_search(availability='visible')`;
- disabled system tools remain unavailable through search and prepare;
- old tests that used `view_tool_map`, `list_available_tools`, `load_tool_schemas`, `list_inactive_plugins`, `enable_tool_categories`, or `disable_tool_categories` are rewritten to the new protocol.

## Migration Boundaries

This migration intentionally breaks old internal model protocol names. The application should ship the protocol replacement atomically:

- new protocol tools available;
- old protocol tools absent;
- prompts updated;
- tests updated;
- no compatibility layer.

Because these are model-facing internal tools rather than a public user API, the clean break is acceptable and preferred. It reduces prompt confusion and prevents the model from learning two overlapping ways to do the same job.
