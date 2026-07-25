# Tool Access Simplification And Category Taxonomy Design

## Status

Implemented on `main` on 2026-06-04. The first pass added category groups,
batch/group imports, a shared access decision shape, removed coarse Office
session approval, removed widget from plugin activation, and downgraded raw
`ToolPermission` from an availability gate to a risk/audit label.

## Goal

Unpollute the ToolOS access chain by separating taxonomy, capability activation, runtime prerequisites, security permissions, and user approval. At the same time, reduce ordinary tool-use friction by default-opening low-risk capabilities and keeping manual confirmation only for truly high-risk or external user-action cases.

## Current State

The current implementation has the right safety primitives, but the decisions are spread across too many layers:

- `ToolRegistry.listAvailableEntries` filters by role allow-list, category runtime availability, system enablement, tool `isAvailable`, category access, active category access, prompt feature gate, and raw permissions.
- `tool-space-resolver` recomputes a similar decision tree to produce `visible`, `loadable`, `requires_approval`, `requires_user_action`, or `unavailable`.
- `Categories.ts` builds activation guidance and batch replacement plans from those already-collapsed states.
- `ExecutionPolicy` performs another session-level confirmation path for selected categories.
- `CodingSessionTracker` stores enabled categories, active categories, prompt features, session approvals, and budget overrides.

The result is that "permission" is used to mean several different things:

- low-level security permissions such as `fs:read`, `fs:write`, `network`, and `process:exec`;
- product capabilities such as `workspace-edit` or `office`;
- runtime prerequisites such as an active workspace root or browser isolation;
- plugin/user actions such as enabling Browser or Office;
- session approval prompts.

This makes ToolOS hard for the model to reason about. It also makes category v2 risky, because adding more categories would add more ambiguous gates instead of simplifying the path.

One important current fact: raw `ToolPermission` is already default-granted by `PermissionPolicy`. In practice, the noisy path is not the raw permission whitelist; it is the capability/runtime/approval mixture.

## Design Principles

1. **Taxonomy is not permission.** Category groups and bundles help the model discover and import tools. They must not become new security gates.
2. **Capability is not security.** `ToolCategoryId` should mean "which product capability is enabled", not "which OS permission is granted".
3. **Runtime prerequisites are factual.** Missing workspace root, browser isolation, and tool `isAvailable` are prerequisites, not approval prompts.
4. **Security permission is low-level.** `ToolPermission` remains the raw execution capability model. Since the runtime currently grants all of them, it should be treated as audit/risk metadata unless a future hard-deny configuration is added.
5. **Manual approval is rare.** Only dangerous execution, non-transactional mutation, local app/input control, plugin login/connection, or explicit high-risk tool options should require user confirmation.
6. **Discovery must stay complete.** `tool_map`, `tool_find`, `tool_page`, `tool_read`, and `tool_batch` should show blocked/unavailable tools with typed reasons instead of hiding them behind vague permission language.

## Simplified Access Model

Introduce a single access decision kernel that produces a typed decision for every tool page and capability page.

```ts
type ToolAccessLayer =
  | 'catalog'
  | 'capability'
  | 'runtime'
  | 'security'
  | 'approval'
  | 'residency'
  | 'plugin'

type ToolAccessFinalState =
  | 'visible'
  | 'loadable'
  | 'requires_approval'
  | 'requires_user_action'
  | 'unavailable'

interface ToolAccessReason {
  layer: ToolAccessLayer
  code: string
  message: string
  details?: Record<string, unknown>
}

interface ToolAccessDecision {
  targetId: string
  kind: 'tool' | 'capability' | 'plugin'
  toolName?: string
  categoryId: ToolCategoryId
  finalState: ToolAccessFinalState
  reasons: ToolAccessReason[]
  nextAction:
    | 'call_tool'
    | 'describe'
    | 'replace_page'
    | 'request_approval'
    | 'request_user_action'
    | 'inspect_reasons'
    | 'none'
  gates: {
    catalog: 'ready' | 'role_blocked' | 'system_disabled'
    capability: 'enabled' | 'default_open' | 'loadable' | 'requires_approval'
    runtime: 'ready' | 'missing_workspace' | 'browser_isolated' | 'tool_unavailable'
    security: 'granted'
    approval: 'not_required' | 'auto_approved' | 'manual_required' | 'rejected'
    residency: 'visible' | 'loadable' | 'not_resident'
    plugin: 'not_required' | 'enabled' | 'requires_user_action'
  }
}
```

This kernel becomes the shared source of truth for:

- ToolOS discovery pages;
- ToolOS batch import planning;
- registry exposure filtering;
- execution-time blocked results;
- prompt/runtime guidance.

The first implementation should preserve existing final states while changing ownership of the logic.

## Permission Simplification Policy

### Default Open

These should not require manual category approval in ordinary sessions:

- ToolOS control tools under `general`: `tool_batch`, `tool_map`, `tool_find`, `tool_page`, `tool_read`, `tool_replace`, `tool_reflect`.
- Planning and conversation control tools.
- Workspace root inspection/switch entrypoints, especially `workspace_roots`.
- Workspace inspection tools after a workspace root exists.
- Web search/read tools.
- Low-risk confirmation flows already marked `approvalRisk: "low"`.

Default-open does not bypass runtime prerequisites. For example, workspace inspection is still `requires_user_action` or `unavailable` until a workspace root exists.

### Auto-Approve With Notice

These can be enabled or executed without a blocking confirmation, but should leave structured notice/audit metadata when useful:

- Transactional workspace edits using the workspace kernel prepare/apply/commit flow.
- Ordinary workspace verification commands that are not marked dangerous.
- Office document generation and conversion after the corresponding plugin feature is enabled.
- Memory read/write when the session-level memory setting allows it.
- Category imports initiated by `tool_batch(action:"import")` for low-risk categories.

This reduces repeated "permission" cards while still giving the UI and transcript a way to explain what happened.

### Manual Confirmation Required

These remain hard gates:

- `process:exec:unsafe` or commands classified as dangerous by the command planner.
- Non-transactional workspace writes.
- System app control and local app opening when the operation is high risk.
- Screen capture, window tracking, and input control for browser/computer-control style tools.
- Plugin or connector activation that requires user login, account connection, or explicit install.
- Any tool invocation whose local options set `requireManualApproval`.

Manual confirmation should be reported as `approval.manual_required`, not as a generic permission failure.

## Category Taxonomy V2

Keep current `ToolCategoryId` stable for capability activation:

- `general`
- `web`
- `browser`
- `memory`
- `knowledge`
- `office`
- `system-control`
- `workspace`
- `workspace-inspect`
- `workspace-edit`
- `workspace-execute`
- `code-intelligence`

Add an outer taxonomy layer for discovery and batch import:

```ts
type ToolCategoryGroupId =
  | 'tool-os-core'
  | 'workspace-code'
  | 'workspace-read'
  | 'workspace-write'
  | 'workspace-run'
  | 'web-research'
  | 'context-memory'
  | 'knowledge-base'
  | 'office-docs'
  | 'browser-automation'
  | 'system-ops'
```

Groups expand to existing category ids:

- `tool-os-core` -> `general`
- `workspace-code` -> `workspace`
- `workspace-read` -> `workspace-inspect`, `code-intelligence`
- `workspace-write` -> `workspace-edit`
- `workspace-run` -> `workspace-execute`
- `web-research` -> `web`
- `context-memory` -> `memory`
- `knowledge-base` -> `knowledge`
- `office-docs` -> `office`
- `browser-automation` -> `browser`
- `system-ops` -> `system-control`

The taxonomy layer may include labels, aliases, search hints, and import examples. It must not introduce new runtime security gates.

## Component Boundaries

### `@velaros-ai/core/constants/toolCategories`

Owns stable category definitions and taxonomy metadata:

- existing `ToolCategoryDefinitions`;
- new group definitions;
- helpers to expand group ids to category ids;
- helpers to describe default-open categories.

### `@velaros-ai/agent-runtime/src/tools/access-decision.ts`

Owns the shared decision kernel:

- accepts catalog entry, runtime state, coding session state, prompt feature policy, plugin state, and visible tool names;
- returns `ToolAccessDecision`;
- contains no UI rendering and no mutation.

### `@velaros-ai/agent-runtime/src/tools/tool-space-resolver.ts`

Becomes a mapper from `ToolAccessDecision` to ToolOS page cards:

- no independent permission/category/runtime recomputation;
- still owns search hints, summaries, and schema policy mapping.

### `src/main/tools/collections/builtin/Categories.ts`

Uses the same decision output for:

- activation dependencies;
- batch target resolution;
- grouped category output;
- taxonomy group filters.

### `@velaros-ai/agent-runtime/src/tools/registry.ts`

Uses the decision kernel for exposure filtering:

- `scope="enabled"` exposes only decisions whose final state is `visible`;
- broader scopes can include `loadable` or blocked entries for discovery.

### `@velaros-ai/agent-runtime/src/tools/ExecutionPolicy.ts`

Uses the decision kernel for execution preflight and final blocked failure details:

- retains manual confirmation only for manual-required decisions;
- removes category-specific confirmation special cases where they are redundant with risk policy.

## Migration Plan

### Phase 1: Behavior Freeze

Add tests that describe current access states for representative tools:

- visible resident ToolOS control tool;
- loadable workspace inspect tool with workspace root;
- workspace tool without workspace root;
- browser or office plugin-backed capability;
- dangerous command/tool requiring manual confirmation;
- low-risk category import through `tool_batch`.

No behavior change in this phase.

### Phase 2: Decision Kernel

Extract current decision logic into `ToolAccessDecision` while preserving external states:

- `tool-space-resolver` should produce the same page states;
- `ToolRegistry.listAvailableEntries` should expose the same enabled tools;
- existing tests should still pass.

### Phase 3: Simplify Defaults

Apply the simplified policy:

- default-open low-risk capability categories;
- remove redundant session approval for low-risk Office/category paths;
- keep plugin/user-action and high-risk execution gates.

This is the first phase that intentionally changes behavior.

### Phase 4: Taxonomy V2

Add category groups and aliases:

- expose groups in `tool_map`;
- accept groups in `tool_batch`, `tool_map`, `tool_find`, and `tool_page`;
- keep `categoryIds` backward-compatible and add `categoryGroupIds` for the new layer.

### Phase 5: Cleanup

Remove duplicate reason construction and old ambiguous wording:

- replace "permission" with "capability", "runtime prerequisite", "manual approval", or "raw permission";
- update prompt guidance to tell models to import by group/category bundle.

## Testing Requirements

- Core category tests cover group expansion and default-open metadata.
- ToolOS tests cover `categoryGroupIds` schema parsing and group expansion.
- Resolver tests cover final state preservation before simplification.
- Registry tests confirm default-open categories appear without manual category activation when runtime prerequisites are satisfied.
- Execution policy tests confirm low-risk paths auto-approve and dangerous paths still require manual confirmation.
- Batch tests confirm `tool_batch(action:"import", categoryGroupIds:["workspace-code"])` expands to the existing workspace bundle and keeps next-turn semantics.

## Non-Goals

- Do not rename existing `ToolCategoryId` values.
- Do not remove current ToolOS tools.
- Do not bypass workspace root requirements.
- Do not silently enable plugins or connectors that require user action.
- Do not remove high-risk confirmation.
- Do not create many new fine-grained raw permissions.
- Do not redesign the renderer settings UI in this slice.

## Open Decisions Resolved For Implementation

- Raw `ToolPermission` remains full-granted by default in the current product behavior.
- The new taxonomy is an outer grouping layer, not a security layer.
- Low-risk access should optimize for fewer blocking loops.
- High-risk execution and external user-action paths remain explicit.
- The implementation should first preserve behavior, then simplify defaults in a separate tested step.
