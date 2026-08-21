# OpenCode and Reasonix Kernel Absorption Design

## Goal

Absorb the core agent-kernel strengths from OpenCode and Reasonix into VelarOS without copying their code or product surfaces.

The target is VelarOS as an Agent OS Kernel. The first absorption scope is:

- OpenCode: durable session/execution, context epochs, system context registry, tool output storage, provider protocol isolation.
- Reasonix: transport-agnostic controller, pure permission policy, cache-first prompt discipline, small interface boundaries.

Private product experiments and cc-haha are intentionally out of scope for this phase. Private experiments belong in VelarOS-Labs, and cc-haha remains a UX and quality-gate reference only.

## Current VelarOS Fit

VelarOS already has the right destination seams:

- `packages/agent-runtime`: agent loop, history, tool executor, context pipeline, sub-agent helpers.
- `src/main/execution`: managed execution lifecycle, session guard, user input/confirmation, execution records and debug events.
- `src/main/tools` and tool packages: tool collections, tool registry, tool context, workspace/browser/system tools.
- `packages/model-runtime`: provider adapters and model resolution.
- `packages/memory`: memory and knowledge storage/runtime.
- `src/main/bootstrap`: Electron host composition and lifecycle wiring.

The gap is not a missing feature list. The gap is that some core decisions still happen too late or in too many places: prompt/context construction, tool exposure, permission/approval, provider quirks, execution persistence, and UI debug projection are not yet governed by one durable kernel contract.

## Non-Goals

- Do not import OpenCode or Reasonix source code.
- Do not redesign private product experiments or cc-haha in this phase.
- Do not replace the current Electron desktop product.
- Do not rename existing user-facing tools in the first migration.
- Do not rewrite `SoloLoop` or `ExecutionService` wholesale.
- Do not move Electron/browser/system dependencies into package-level kernel code.
- Do not make prompts the source of truth for policy, permissions, tool availability, or recovery.

## Absorption Principles

1. **Absorb contracts before behavior.** Define stable kernel concepts first, then migrate current behavior behind them.
2. **Durability before cleverness.** If a turn cannot be replayed, diagnosed, or recovered, the runtime is not kernel-grade.
3. **Context changes enter only at safe boundaries.** Borrow OpenCode's context epoch discipline and Reasonix's cache-first restraint.
4. **Pure policy, host-mediated approval.** Permission decisions must be deterministic and testable without UI. Electron approval is an adapter.
5. **Provider quirks stay below the model runtime.** Agent loop and renderer must not learn provider wire details.
6. **Small interfaces constrain the kernel.** Use Reasonix-style narrow interfaces as a check against VelarOS becoming a product-specific main-process service graph.

## Source Patterns to Absorb

### OpenCode Patterns

#### Durable Session Admission

OpenCode records durable session input before execution wakes. VelarOS should adopt the same invariant:

- user input is admitted as a durable `ExecutionInput` before any provider call;
- the runner drains admitted work instead of owning the only copy of the prompt;
- retries reconcile against durable input ids;
- interruption and resume target execution/session ids, not transient promise chains.

VelarOS mapping:

- extend `ExecutionStore` from record snapshots toward append-only input/event rows;
- keep `ExecutionService.runManagedExecution` as the host lifecycle wrapper during migration;
- add durable input ids before changing existing renderer contracts.

#### Context Epochs

OpenCode separates baseline context from chronological updates. VelarOS should introduce `ContextEpoch` as the provider-request context contract:

- a baseline is created before the first provider turn of an epoch;
- context source changes are sampled at safe provider-turn boundaries;
- multiple source changes combine into one durable context update event;
- compaction, model switch, role switch, and workspace move start a new epoch.

VelarOS mapping:

- create a package-level context registry in `packages/agent-runtime`;
- migrate current prompt segments into typed context sources over time;
- retain existing `StreamTurnContextPayload` as debug projection, not source of truth.

#### System Context Registry

OpenCode's context source model should become VelarOS's replacement for ad hoc prompt fragments.

Initial VelarOS context sources:

- effective role and run profile;
- model/provider identity and context window;
- workspace roots and active root;
- project instructions and rules;
- memory recall summary and provenance;
- capability/tool availability summary;
- policy posture;
- active execution/task state;
- relevant user preferences.

Each source needs:

- stable key;
- loader;
- codec or stable JSON representation;
- baseline renderer;
- update renderer;
- removal renderer only when removal matters.

#### Tool Output Store

OpenCode bounds model-visible tool output and stores complete output separately. VelarOS should make this a kernel rule:

- tool result model projection is bounded and replayable;
- full output goes to an artifact/output store;
- replay references the durable bounded projection, not arbitrary files that may disappear;
- renderer can inspect full output through a product API.

VelarOS mapping:

- add the `ToolOutputStore` contract under `packages/agent-runtime`, because the first consumer is the agent turn/tool replay path;
- connect it to current execution artifacts and active context artifacts;
- migrate large workspace/browser/system outputs first.

#### Provider Protocol Isolation

OpenCode keeps provider wire formats below the LLM/provider layer. VelarOS should make this stricter:

- provider adapters own native request/response mapping;
- agent loop consumes provider-neutral events;
- provider-specific cache, reasoning, tool-call, and context-overflow details are normalized before reaching `SoloLoop`;
- renderer sees provider metadata only as typed diagnostics.

VelarOS mapping:

- keep this in `packages/model-runtime`;
- move remaining provider conditionals out of `AgentRunner` and prompt/debug builders when encountered.

### Reasonix Patterns

#### Transport-Agnostic Controller

Reasonix has one controller behind CLI, desktop, and HTTP/SSE. VelarOS should define the same kernel-facing controller contract:

```ts
interface KernelController {
  send(input: KernelInput): Promise<KernelInputReceipt>
  cancel(target: KernelTarget): Promise<void>
  approve(input: KernelApprovalInput): Promise<void>
  reject(input: KernelApprovalInput): Promise<void>
  answer(input: KernelAnswerInput): Promise<void>
  compact(target: KernelTarget): Promise<void>
  stream(target: KernelTarget): AsyncIterable<KernelEvent>
}
```

This controller is not a new product API yet. It is the internal target that Electron IPC, future CLI, and future SDK should converge on.

VelarOS mapping:

- first implement as an adapter over existing `ExecutionService`, `AgentRunner`, and IPC flows;
- then move execution lifecycle decisions behind it;
- keep Electron window/session concerns outside the controller.

#### Pure Permission Policy

Reasonix separates pure policy from interactive gates. VelarOS should split permission into:

- `PolicyEngine`: pure decision from capability, scope, risk, grant state, and request metadata;
- `ApprovalBroker`: waits for product shell/user;
- `ApprovalReceiptStore`: durable result tied to execution id, tool call id, scope, and grant lifetime.

VelarOS mapping:

- keep current confirmation UI as approval broker;
- move tool execution policy out of main/UI-facing services into package-level pure decision code;
- keep product overrides additive and restrictive only.

#### Cache-First Prompt Discipline

Reasonix treats cache-stable prefix churn as a design smell. VelarOS should adopt this rule:

- static kernel instructions and stable tool schemas belong in the epoch baseline;
- volatile memory, active execution details, and fresh user guidance enter as chronological context updates or turn-tail guidance;
- mid-turn user guidance is consumed once and recorded as an event;
- prompt builders must report why a segment is baseline, update, or turn-tail.

VelarOS mapping:

- extend prompt segment trace with `placement: baseline | context-update | turn-tail`;
- use this telemetry before changing prompt output.

#### Narrow Interfaces

Reasonix's `Provider`, `Tool`, `Policy`, and `Controller` are small enough to explain without reading their implementation. VelarOS should use this as the kernel API bar.

Rule: a package-level kernel interface is too broad if it needs Electron, renderer, or product-specific nouns to explain it.

## Proposed VelarOS Architecture

### 1. Kernel Session and Execution Ledger

Introduce durable kernel records without replacing current execution records immediately:

- `KernelSession`: stable conversation/execution owner.
- `ExecutionInput`: admitted user/system/product input.
- `ExecutionEvent`: append-only event stream.
- `ProviderTurn`: one model request/response attempt.
- `ToolCallEvent`: start/update/result for a tool call.
- `ContextEpochRecord`: baseline and update history.
- `ApprovalReceipt`: durable approval or rejection.
- `ToolOutputArtifact`: bounded projection plus full-output reference.

Migration path:

1. Add types and in-memory/file-backed adapters.
2. Mirror existing `ExecutionService` updates into the ledger.
3. Drive debug UI from ledger projection.
4. Move runner recovery/resume to ledger state.

### 2. Context Source Registry and Epoch Manager

Create `ContextSourceRegistry` and `ContextEpochManager` under `packages/agent-runtime`.

Initial behavior:

- wrap existing prompt segment builders as context sources;
- create a baseline at execution start;
- emit telemetry showing what would be baseline/update/turn-tail;
- only after tests stabilize, make provider requests consume the epoch output.

Core contracts:

```ts
interface ContextSource<T> {
  key: string
  load(input: ContextLoadInput): Promise<T | ContextUnavailable>
  encode(value: T): JsonValue
  renderBaseline(value: T): string
  renderUpdate(previous: T, next: T): string | null
  renderRemoval?(previous: T): string | null
}
```

### 3. Tool Output Store

Add a tool output boundary:

- tools return structured result and optional full output;
- executor creates a bounded model projection;
- full output is stored once and referenced by id;
- context replay uses the bounded projection;
- renderer/product API can fetch full output by id.

First targets:

- command execution output;
- grep/search output;
- browser page extraction;
- workspace inspect/refactor output;
- CodeGraph results.

### 4. Provider-Neutral Turn Events

Define provider-neutral stream events before they reach the agent loop:

- text delta;
- reasoning delta;
- tool call delta/complete;
- usage;
- provider diagnostic;
- context overflow;
- retryable provider error;
- non-retryable provider error.

Provider-specific fields remain in diagnostics and are never required by `SoloLoop` control flow.

### 5. Kernel Controller Adapter

Add an internal `KernelController` facade over current services:

- Electron IPC calls the controller for send/cancel/approve/answer paths.
- Dev workbench and future CLI use the same controller.
- `ExecutionService` remains the backing implementation in phase one.
- UI state and renderer-specific debug payloads stay outside the controller.

This creates the seam needed to make VelarOS headless-capable later without forcing an immediate rewrite.

### 6. Policy Engine and Approval Receipts

Move toward a pure policy pipeline:

```ts
interface PolicyDecision {
  status: 'allow' | 'ask' | 'deny'
  reason: string
  risk: 'low' | 'medium' | 'high'
  scope: PolicyScope
  grantOptions: GrantLifetime[]
}
```

Execution flow:

1. Tool executor asks `PolicyEngine`.
2. `allow` runs immediately and records a decision event.
3. `ask` creates a pending approval event and waits through `ApprovalBroker`.
4. User response creates `ApprovalReceipt`.
5. Tool call resumes or returns a typed denial result to the model.

## Migration Phases

### Phase 1: Ledger Mirror

Goal: durable observability without behavior change.

Deliverables:

- define kernel ledger types;
- mirror execution input, events, tool calls, approvals, and provider turns;
- add projection tests against current `ExecutionRecord`;
- keep renderer contracts stable.

Success criteria:

- a current chat execution can be reconstructed from ledger events;
- existing debug payloads match ledger projection for covered fields;
- no tool behavior or prompt text changes.

### Phase 2: Context Epoch Telemetry

Goal: classify context placement before changing prompts.

Deliverables:

- context source registry;
- epoch manager in observe-only mode;
- prompt segment placement telemetry;
- tests for baseline/update/turn-tail classification.

Success criteria:

- each current prompt segment has a stable source key and placement;
- context source failure is visible as unavailable, not silently omitted;
- no provider request output changes yet.

### Phase 3: Tool Output Store

Goal: prevent large tool output from becoming hidden session debt.

Deliverables:

- bounded model projection;
- full output artifact references;
- migration for selected high-volume tools;
- renderer inspection path for full output.

Success criteria:

- repeated large outputs replay as bounded projections;
- full output remains available through product API;
- tests cover truncation, missing artifact, and replay.

### Phase 4: Controller and Policy Split

Goal: make execution driveable without Electron-specific control flow.

Deliverables:

- internal `KernelController` facade;
- pure `PolicyEngine`;
- approval broker adapter around current confirmation UI;
- approval receipt records.

Success criteria:

- send/cancel/approve/answer can be tested through controller without renderer;
- policy decisions have deterministic unit tests;
- high-risk tool calls produce durable approval receipts.

### Phase 5: Provider Runtime Isolation

Goal: keep provider quirks below `packages/model-runtime`.

Deliverables:

- provider-neutral event contract;
- normalized context overflow and retryable error handling;
- tests for OpenAI-compatible, Anthropic-like, Gemini-like, and Gateway metadata shapes.

Success criteria:

- `SoloLoop` branches on provider-neutral events only;
- provider-specific metadata stays typed as diagnostics;
- model switch starts a new context epoch.

## Testing Strategy

- Unit tests for ledger reducers, context source reconciliation, policy decisions, output bounding, and provider event normalization.
- Contract tests that project existing `ExecutionRecord` and new ledger state to the same renderer-facing debug model.
- Focused integration tests for send/cancel/approve/answer through `KernelController`.
- Replay tests using stored execution events to rebuild provider-turn inputs.
- Architecture checks that prevent Electron/renderer imports from package-level kernel modules.

## Risks and Controls

### Risk: The migration changes prompt behavior too early.

Control: run context epoch in telemetry-only mode first. Provider requests keep current prompt output until source placement is verified.

### Risk: The ledger duplicates existing execution state indefinitely.

Control: every phase must retire one projection or writer path once the ledger owns it. The mirror phase is temporary.

### Risk: The controller becomes another facade over everything.

Control: the controller only owns session/execution commands and event streaming. It must not expose renderer state, window state, or product-specific UI models.

### Risk: Policy becomes UI-shaped.

Control: `PolicyEngine` has no Electron, IPC, renderer, or dialog dependency. UI approval is an adapter behind `ApprovalBroker`.

### Risk: OpenCode concepts are copied mechanically.

Control: every borrowed concept must map to a VelarOS package and remove an existing ambiguity. Concepts that do not reduce ambiguity stay out.

## Explicitly Deferred

- Private experimental product flows.
- cc-haha IM adapters, desktop UX, and release workflow patterns.
- Public SDK surface.
- Plugin marketplace.
- Full memory schema redesign.
- Clustered or multi-process session ownership.

## Design Decisions

1. Implement the ledger mirror before `KernelController`, so the controller has durable state to expose instead of becoming another transient service facade.
2. Put `ContextSourceRegistry`, `ContextEpochManager`, and `ToolOutputStore` contracts in `packages/agent-runtime` for the first implementation. Move them only if a second package-level consumer appears.
3. Use current execution/artifact storage as the first host adapter for full tool output. The replay contract lives in package code; the bytes can remain in host storage until a shared artifact package is justified.
