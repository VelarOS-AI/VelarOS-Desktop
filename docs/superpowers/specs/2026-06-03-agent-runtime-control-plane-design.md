# Agent Runtime Control Plane Design

## Goal

Unify the agent runtime decision path so ToolOS, ContextOS, RunProfile, capability policy, prompt reminders, recovery, and verification reinforce each other instead of making isolated per-module decisions.

The concrete output is an `AgentRunPlan` generated once per model turn and executed by `SoloLoop`. This keeps existing tool names, provider APIs, renderer APIs, and storage schemas stable while moving policy decisions out of ad hoc loop branches.

## Problem Statement

The current system has several strong subsystems:

- ContextOS manages message/tool payload pressure and provider request compilation.
- ToolOS provides a page-table protocol for discoverable and resident tools.
- RunProfile adapts visible tool schemas and prompt size to model context windows.
- Capability Registry reasons about categories, permissions, runtime availability, and page state.
- Prompt builders inject role, workspace, memory, and runtime context.
- SoloLoop handles turn orchestration, retries, post-tool reminders, and verification gates.

Each subsystem is useful on its own, but the integration is fragmented. `SoloLoop` currently combines runtime selection, tool category enabling, bootstrap discovery, tool budget pruning, prompt construction, context compaction, overflow recovery, tool result handling, final reminders, and automatic verification in one execution path. The result is a system where good ideas compete rather than compose.

Observed symptoms:

- A tool can exist in the catalog but fail to appear because residency, role gates, category state, and schema budgets are decided in different places.
- ContextOS treats tool schemas as a budgeted zone, but ToolOS still has its own resident-set logic and page-fault feedback path.
- Prompt reminders are injected by multiple modules without a single ledger explaining why they appeared.
- Complex or uncertain requests rely on the model to voluntarily search the page table, even when the runtime already knows discovery is required.
- Recovery differs by failure shape: explicit context overflow has a ladder, empty output and ignored discovery require separate ad hoc checks.
- Debug telemetry reports many local facts but does not show one authoritative decision tree for the turn.

## Non-Goals

- Do not rename tools or change tool input/output schemas.
- Do not change renderer IPC contracts in the first migration.
- Do not replace the existing ContextOS compiler or Tool Space protocol.
- Do not move Electron-specific workspace, browser, or system dependencies into package-level runtime code.
- Do not rewrite `SoloLoop` wholesale. The first phase should wrap and extract existing behavior under a stable plan model.
- Do not make prompts the source of truth for policy. Prompts may explain decisions, but typed planners decide them.

## Design Principles

1. **One turn, one plan.** Every model turn gets one `AgentRunPlan` that records intended capability exposure, context policy, prompt injections, recovery rules, and verification gates.
2. **Capability decides availability; ContextOS decides residency.** Capability Registry says what exists and what is allowed. ContextOS decides what fits in the provider request.
3. **RunProfile is a policy input, not an executor.** RunProfile selects budgets and default strategy, but it does not directly mutate session state outside the control plane.
4. **SoloLoop executes decisions; it does not discover policy inline.** The loop remains responsible for ordering and side effects.
5. **Recovery is planned before failure.** The runtime should know how to react to ignored discovery, missing tools, budget pressure, stale workspace evidence, and context overflow before the model call begins.
6. **Low-risk bootstrap is allowed; high-risk activation is not silent.** The runtime may preload authorized workspace inspection/edit/execute categories when the request clearly needs them. Plugin activation, risky external actions, and unavailable categories still require explicit user or runtime approval.
7. **Telemetry explains cause, not just outcome.** Every page-in, page-out, forced discovery, prompt reminder, context reference, and retry should have a typed reason in the plan ledger.

## Proposed Architecture

### 1. AgentRunPlan

Create a package-level control-plane model:

- `packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts`
- `packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts`

Core shape:

```ts
export interface AgentRunPlan {
  id: string
  turn: number
  intent: AgentIntentPlan
  runtime: AgentRuntimePlan
  capabilities: CapabilityRunPlan
  context: ContextRunPlan
  prompt: PromptRunPlan
  recovery: RecoveryRunPlan
  verification: VerificationRunPlan
  ledger: AgentRunPlanLedgerEntry[]
}
```

The plan is generated after provider/runtime resolution and before prompt construction. It owns all decisions that affect the provider-bound request.

The planner receives already-resolved runtime facts and mutable session state through a narrow input object:

```ts
export interface AgentRunPlannerInput {
  turn: number
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileId
  toolContext: AgentRunToolContext
  roleAllowedTools: string[]
  configuredTools?: string[]
  systemConfig: AgentRunSystemConfig
}
```

`AgentRunToolContext` and `AgentRunSystemConfig` should be focused type aliases over the existing context/config shapes. They are not new runtime services.

Plan ledger entries share one compact reason model:

```ts
export type AgentRunPlanLedgerSource =
  | 'intent'
  | 'capability'
  | 'context'
  | 'prompt'
  | 'recovery'
  | 'verification'

export interface AgentRunPlanLedgerEntry {
  id: string
  source: AgentRunPlanLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}
```

### 2. Runtime Plan

`AgentRuntimePlan` freezes the provider/model/run-profile facts used by later planners:

```ts
export interface AgentRuntimePlan {
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  runProfile: RunProfileId
  runProfileReason: string
  modelRequestOptions?: ModelRequestOptions
}
```

`SoloLoop` still resolves the provider and model. The control plane records the result so capability, context, prompt, and recovery planners use the same runtime facts.

### 3. Intent Plan

`AgentIntentPlan` is a conservative classifier over the latest user request and relevant session state. It should replace narrow one-off bootstrap heuristics with reusable intent facts:

```ts
export type AgentIntentDomain =
  | 'workspace'
  | 'browser'
  | 'office'
  | 'web'
  | 'memory'
  | 'system'
  | 'unknown'

export interface AgentIntentPlan {
  latestUserText: string
  domains: AgentIntentDomain[]
  complexity: 'low' | 'single-domain' | 'multi-domain'
  confidence: 'low' | 'medium' | 'high'
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresToolDiscovery: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}
```

Rules:

- Greetings and low-signal chat produce no forced discovery.
- Code-reading, bug-fix, implementation, and repository questions require workspace evidence.
- Multi-domain requests require a global page-table map before acting.
- Requests involving latest information, remote browsing, office files, memory, or unknown capabilities require discovery unless the needed tool is already resident and unambiguous.

### 4. Capability Run Plan

`CapabilityRunPlan` merges ToolOS bootstrap, Capability Registry, RunProfile defaults, session page-ins, role boundaries, permission gates, and category availability into one result.

```ts
export interface ToolPageFault {
  toolName: string
  categoryId?: ToolCategoryId
  reason: 'schema-budget' | 'role-boundary' | 'permission' | 'runtime-unavailable'
  recoveryHint: 'page-out-other-tools' | 'request-approval' | 'request-user-action' | 'stop'
}

export interface CapabilityRunPlan {
  requestedCategories: ToolCategoryId[]
  enabledCategories: ToolCategoryId[]
  protectedToolNames: string[]
  baseAllowedToolNames: string[]
  residentToolNames: string[]
  droppedToolNames: string[]
  forcedToolChoice?: { type: 'tool'; toolName: string }
  pageFaults: ToolPageFault[]
}
```

Ownership:

- Capability Registry resolves page availability, category access, permissions, runtime availability, and plugin/user-action status.
- Session state records explicit category/tool page-ins and page-outs.
- ContextOS budget allocation decides how many tool schemas can be resident.
- RunProfile contributes default categories, byte/count limits, and prompt budget.
- `CapabilityRunPlanner` ranks and filters candidate tool names. It may call existing `applyRunProfileToolExposure` during migration.

The initial implementation can wrap the current `planToolSpaceBootstrap`, `resolveSoloLoopToolCategoriesForExposure`, `resolveSoloLoopProtectedTools`, and `applyRunProfileToolExposure` outputs. Later phases should move the ranking logic behind the planner.

### 5. Context Run Plan

`ContextRunPlan` coordinates ContextOS and provider request compilation:

```ts
export interface ContextRunPlan {
  contextWindow: number
  usableContextWindow: number
  zoneAllocation: ContextMemoryBudgetAllocation
  toolSchemaCharBudget: number
  expectedInputTokens?: number
  payloadPolicy: 'inline' | 'reference-large' | 'dedupe-and-reference'
  pressure: ProviderRequestPressureKind
}
```

Rules:

- Tool schemas are just the `tool-schemas` zone in ContextOS.
- Tool result payloads belong to `tool-payloads`; repeated large payloads must become references before provider replay.
- Semantic summaries belong to `semantic-summary`; older raw turns should not expand automatically after compaction.
- Context pressure decisions are based on the provider-bound compiled request, not on UI-visible token bars alone.

The first phase should keep `ProviderRequestCompiler` inside `StreamTurn`, but the planner should compute and pass the same zone allocation and tool schema budget that capability planning uses.

### 6. Prompt Run Plan

`PromptRunPlan` owns typed prompt injections:

```ts
export interface PromptRunPlan {
  runProfile: RunProfileId
  promptBudget?: { profile: RunProfileId; maxChars: number }
  internalReminders: Array<{
    id: string
    phase: 'before-model' | 'after-tool' | 'finishing'
    reason: string
    text: string
    dedupeKey?: string
  }>
}
```

Rules:

- Prompt builders produce stable context segments.
- Control-plane planners produce runtime reminders.
- `SoloLoop` injects reminders only from `PromptRunPlan`, so reminder origin is traceable.
- Reminder dedupe uses plan IDs and stable dedupe keys, not scattered history text checks.

### 7. Recovery Run Plan

`RecoveryRunPlan` makes uncertainty and failure handling explicit:

```ts
export interface RecoveryRunPlan {
  ignoredToolChoice: {
    enabled: boolean
    maxRetries: number
    fallbackReminderId?: string
  }
  contextOverflow: {
    ladder: ContextDegradeAction[]
  }
  missingCapability: {
    action: 'discover' | 'read-page' | 'request-user-action' | 'stop'
  }
  staleEvidence: {
    action: 'reread-workspace' | 'none'
  }
}
```

Rules:

- If the model ignores a forced `tool_find` or `tool_map`, retry at most once with a stricter reminder.
- If the discovery tool is not resident after final exposure, do not pass illegal `toolChoice`; emit a ledger reason and fall back to normal model choice.
- If a page-in is evicted by schema budget, tell the model exactly which tools were evicted and how to recover.
- Explicit context overflow uses the existing degrade ladder, but ladder selection should become part of the plan.
- Empty high-input outputs should be classified as context pressure and routed into the same recovery mechanism when provider usage indicates likely pressure.

### 8. Verification Run Plan

`VerificationRunPlan` makes evidence-first coding behavior a runtime policy:

```ts
export interface VerificationRunPlan {
  evidenceRequired: boolean
  minimumActions: Array<'read-workspace' | 'inspect-diff' | 'run-targeted-tests'>
  finishingGate: 'none' | 'remind' | 'auto-verify'
}
```

Rules:

- Implementation and bug-fix tasks require workspace evidence before confident final answers.
- If files changed, finishing should consider targeted tests or an explicit reason tests were skipped.
- Existing `tickLoopReminders` and `runAutomaticVerification` remain execution mechanisms, but the control plane decides when they are required.

## Runtime Flow

Target flow:

```text
turn start
  -> resolve provider/model
  -> resolve run profile
  -> AgentRunPlanner.build()
       -> classify intent
       -> resolve capability availability
       -> allocate ContextOS zones
       -> rank resident tools under tool-schemas budget
       -> choose forced discovery/toolChoice if needed
       -> create typed prompt reminders
       -> create recovery and verification policy
       -> emit plan ledger
  -> apply plan side effects
       -> enable allowed categories/tools
       -> set current visible tool names
       -> inject before-model reminders
  -> build prompt using plan role/runtime inputs
  -> compile provider request
  -> stream model with plan.toolChoice
  -> append tool results
  -> execute after-tool or finishing plan
  -> if failure/ignored discovery/context pressure, follow plan recovery
```

`SoloLoop` should gradually move toward this structure without losing existing behavior.

## Migration Plan

### Phase 1: Wrap Current Decisions

Create the control-plane types and a planner that calls existing helpers:

- `planToolSpaceBootstrap`
- `resolveSoloLoopToolCategoriesForExposure`
- `resolveSoloLoopProtectedTools`
- `applyRunProfileToolExposure`
- `ContextMemoryBudgetGovernor.allocate`

Move no behavior yet. Tests should assert that existing tool exposure and bootstrap behavior are preserved.

### Phase 2: Move Side Effects To Plan Application

Add `applyAgentRunPlan` inside `SoloLoop` or a focused helper. It should be the only place that mutates:

- enabled tool categories,
- explicit tool residency,
- current visible tool names,
- before-model internal reminders,
- bootstrap state.

This removes policy mutation from the middle of prompt construction.

### Phase 3: Unify Tool Schema Budget With ContextOS

Make `CapabilityRunPlanner` receive the ContextOS `tool-schemas` budget from `ContextRunPlan`. Tool ranking remains the same, but the ownership becomes clear:

- ContextOS owns the budget.
- Capability planner owns candidate ranking.
- SoloLoop owns applying the chosen visible set.

### Phase 4: Move Recovery Into Typed Plan

Replace scattered fallback branches with `RecoveryRunPlan` execution:

- ignored forced discovery,
- tool page eviction reminders,
- context overflow degrade ladder,
- empty context-pressure output,
- missing capability or plugin user-action requirements.

### Phase 5: Emit Control-Plane Ledger

Extend turn context telemetry with plan ledger entries:

- capability enabled because intent required workspace inspection,
- category skipped because role boundary denied it,
- tool dropped because schema budget evicted it,
- `tool_find` forced because discovery was required,
- reminder injected because page-in was evicted,
- request retried because context overflow ladder chose `narrow-tools`.

Renderer changes can wait until backend tests prove the ledger is useful.

## Files To Create

- `packages/agent-runtime/src/agent/control-plane/AgentRunPlan.ts`
- `packages/agent-runtime/src/agent/control-plane/AgentRunPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedger.ts`
- `packages/agent-runtime/src/agent/control-plane/AgentRunPlanLedgerPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/IntentPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/ContextRunPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/PromptRunPlanner.ts`
- `packages/agent-runtime/src/agent/control-plane/RecoveryRunPlanner.ts`
- Verification planning is implemented as `AgentRunPlanComposer.buildVerification()` rather than a separate file.
- `packages/agent-runtime/src/agent/SoloRunPlanPreparer.ts`
- `src/test/main/agent/control-plane/AgentRunPlanner.test.ts`
- `src/test/main/agent/control-plane/CapabilityRunPlanner.test.ts`
- `src/test/main/agent/control-plane/RecoveryRunPlanner.test.ts`
- `src/test/main/agent/control-plane/PromptRunPlanner.test.ts`
- `src/test/main/agent/control-plane/VerificationRunPlanner.test.ts`
- `src/test/main/agent/SoloRunPlanPreparer.test.ts`

## Files To Modify

- `packages/agent-runtime/src/agent/SoloLoop.ts`
- `packages/agent-runtime/src/agent/ToolSpaceBootstrapPlanner.ts`
- `packages/agent-runtime/src/agent/RunProfile.ts`
- `packages/agent-runtime/src/agent/context/ContextMemoryBudgetGovernor.ts`
- `packages/agent-runtime/src/agent/context/ProviderRequestCompiler.ts`
- `packages/agent-runtime/src/tools/capability-registry.ts`
- `packages/agent-runtime/src/agent/index.ts`
- `src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts`
- `src/test/main/agent/RunProfile.test.ts`

## Testing Strategy

### Unit Tests

- Intent classification:
  - greeting does not force discovery,
  - code-reading requires workspace evidence,
  - implementation requires inspect/edit and verification,
  - multi-domain request chooses global map,
  - unknown capability chooses discovery without silent activation.
- Capability planning:
  - category page-in respects role boundary,
  - resident set honors ContextOS tool-schema budget,
  - protected workspace tools survive budget pruning,
  - explicit page-ins get priority but can still be evicted with feedback.
- Recovery planning:
  - ignored forced discovery retries once,
  - missing discovery tool does not produce illegal `toolChoice`,
  - context overflow ladder order is deterministic,
  - page eviction reminders are deduped.

### Integration Tests

- `SoloLoop` uses the plan to expose tools and pass `toolChoice`.
- `SoloLoop` injects before-model reminders only through the plan.
- Tool-space bootstrap state is updated after successful tool use.
- Context overflow retries rebuild the request with the planned degrade action.
- File-edit tasks trigger verification policy after tool calls.

### Regression Tests

- Existing Tool Space protocol tests continue to pass.
- Existing RunProfile budget tests continue to pass.
- Provider request compiler tests continue to pass.
- Workspace exposure recovery tests continue to pass.

## Acceptance Criteria

- `SoloLoop` no longer contains inline policy branches for new bootstrap, capability exposure, or prompt reminder decisions; those decisions come from `AgentRunPlan`.
- Tool exposure for the current implemented behavior remains unchanged unless a test explicitly documents an improvement.
- Forced tool discovery is visible in the plan ledger with a reason and retry policy.
- Tool schema budget is traceable from ContextOS zone allocation to the final resident tool set.
- Context pressure, page-fault, and ignored-discovery recovery paths are represented in one `RecoveryRunPlan`.
- Targeted tests pass:
  - `bun test src/test/main/agent/control-plane`
  - `bun test src/test/main/agent/SoloLoopToolSpaceBootstrap.test.ts src/test/main/agent/RunProfile.test.ts src/test/tools/collections/BuiltinTools.test.ts`
- Node typecheck passes:
  - `PATH="$PWD/node_modules/.bin:$PATH" bun run scripts:run typecheck:node`

## Implementation Status

Completed on `main` as a behavior-preserving migration:

- `SoloStreamLoop` now obtains turn policy through `prepareSoloRunPlanForTurn`, which builds an `AgentRunPlan` and applies capability requests, resident tools, bootstrap state, prompt budget, and before-model reminders in one path.
- `control-plane/**` owns intent, context budget, capability exposure/page-faults, prompt reminders, recovery rules, verification gates, and typed ledger composition.
- The first ledger is backend-only: `SoloLoop` emits `controlPlaneLedger` on the turn context payload, with no renderer UI rendering change.
- `ToolSpaceBootstrapPlanner` remains as a compatibility helper behind capability planning. Folding it fully into `IntentPlanner`, adding empty high-input output recovery, and rendering the ledger in debug UI remain explicit follow-ups.

## Open Questions

1. Should the first control-plane ledger be backend-only, or should it immediately appear in the renderer debug panel?
2. Should `ToolSpaceBootstrapPlanner` be folded into `IntentPlanner` in the first phase, or kept as a compatibility helper until Phase 2?
3. Should empty high-input output recovery be implemented during this project, or deferred until after plan wrapping is stable?

Recommended answers:

1. Keep the first ledger backend-only and test-visible. Renderer debug can follow once the ledger shape stabilizes.
2. Keep `ToolSpaceBootstrapPlanner` as a compatibility helper in Phase 1, then fold it into `IntentPlanner` once behavior is fully covered.
3. Defer empty-output recovery until after `RecoveryRunPlan` exists, then add it as a focused follow-up.
