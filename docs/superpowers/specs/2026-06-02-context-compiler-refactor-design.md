# Context Compiler Refactor Design

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace threshold-only context compaction with a mature request compilation pipeline that measures the exact provider-bound payload, deduplicates repeated tool results, references large payloads through retrieval handles, and retries context-pressure failures before surfacing them to the user.

**Architecture:** Introduce a global Context Memory OS plus a provider request compiler between runtime history and `streamText`. The Memory OS assigns every content block to a fixed zone with quotas, priorities, and reclaim policy. The compiler asks the OS for a provider-bound view, then owns sanitization, content-addressed tool payload storage, model-visible reference substitution, final request accounting, budget gating, and degraded retry request rebuilding. Existing compaction, retrieval, payload store, zone allocation, and overflow ladder become OS/compiler stages instead of separate partial safeguards.

**Tech Stack:** TypeScript, AI SDK `ModelMessage`, existing VelarOS agent runtime, `ChatPayloadStore`, `ChatContextRetrievalService`, `ContextRetrievalPlanner`, existing context usage estimator and calibrator.

---

## Problem Statement

The current system has several useful pieces, but they are not connected into one authoritative send path.

Observed failure:

- The UI showed a moderate token ratio, but model requests still produced empty streams or context failures.
- Tool discovery calls such as `tool_find`, `tool_read`, `tool_map`, and `tool_page` accumulated large JSON payloads in history.
- Identical or semantically identical tool payloads were preserved multiple times under different `toolCallId`s.
- Explicit context overflow errors have a retry ladder, but empty streams caused by context pressure are currently converted into a display-only assistant message and treated as a normal turn result.

The root problem is not one threshold. The root problem is that VelarOS does not have one global memory manager and one compiler that owns the final payload sent to the provider.

## Current Chain

Main solo stream path:

1. Renderer serializes visible chat state through `serializeMessages`.
2. Main/runtime converts serialized messages to `ModelMessage[]`.
3. `SoloLoop` builds system prompt and allowed tools.
4. `AgentLoopHistoryManager.prepareHistory` sanitizes structure and may compact based on an estimate.
5. `SoloLoop` may run semantic compaction based on that estimate.
6. `StreamTurn.executeStreamTurn` calls `sanitizeHistoryForProvider` again.
7. `StreamTurn` passes `system`, `messages`, and `tools` to `streamText`.
8. `StreamConsumer` consumes chunks, emits text/tool events, and appends assistant/tool messages.

Recovery path:

- `SoloLoop` and `QueryLoop` catch `isContextOverflowError`.
- On explicit overflow, they walk `ContextDegradeLadder`: soft compact, hard compact, semantic compact, narrow tools, drop history, surrender.
- This works only when an exception reaches the outer loop.

Storage and retrieval path:

- `ChatPayloadStore` persists large user, assistant, and tool payloads outside the main chat state.
- `read_tool_payload`, `retrieve_chat_context`, and the retrieval index can fetch old payloads.
- Provider replay still rebuilds full `tool-result` messages from `serializedResult`, so payload storage does not reduce model input by itself.

Existing dedupe path:

- `ToolCallDeduper` intercepts repeated idempotent tool calls before execution.
- `sanitizeModelHistory` dedupes repeated parts with the same `toolCallId`.
- There is no content-addressed dedupe for different `toolCallId`s with the same `serializedResult`.

Existing zone path:

- `packages/core/src/utils/contextZones.ts` already treats context as physical memory and splits it into `system`, `tools`, `recall`, and `history`.
- `SoloLoop` uses this mainly to budget tool schema exposure.
- The idea is correct, but the scope is too narrow. It does not yet assign every message, tool result, evidence record, retrieval handle, memory item, and semantic summary to a managed zone.

## Design Principles

1. **Final payload is the source of truth.** All accounting and gates must run on the same messages and tools that will be passed to `streamText`.
2. **Every block belongs to a zone.** System prompt, tool schemas, active instructions, pinned evidence, recent turns, compressed history, retrieval handles, recall, and tool payload manifests each have a fixed memory region managed by the same OS.
3. **Payload text is not memory.** Tool outputs, command logs, discovery pages, screenshots, and generated documents live in payload storage. Model history gets summaries and handles.
4. **Reference beats repetition.** If two tool results serialize to the same content hash, only one stored payload is authoritative. Additional occurrences replay as references.
5. **Retry uses a rebuilt request.** Every recovery attempt reruns the compiler with stricter policy and rebuilt tools/messages.
6. **Empty context-pressure streams are recoverable.** A high-input empty stream is treated like a context-pressure signal, not as a successful assistant turn.
7. **Recent does not mean unlimited.** The latest tool results get priority, but they must still fit per-turn and aggregate budgets. Oversized current-turn results become focused manifests with retrieval handles.
8. **Semantic compression is model-assisted.** Local rules handle hard safety, structure, dedupe, and references. A summarizer model handles meaning preservation for older conversation spans and important tool evidence.
9. **Debug output must explain decisions.** The debug panel should show why each large payload was inlined, referenced, deduped, compacted, summarized, or dropped.

## Proposed Components

### 1. Global Context Memory OS

Promote the existing ContextOS / ToolOS zone idea into a global memory manager.

Suggested files:

- Modify: `packages/core/src/utils/contextZones.ts`
- Create: `packages/agent-runtime/src/agent/context/ContextMemoryOS.ts`
- Create: `packages/agent-runtime/src/agent/context/ContextMemoryZones.ts`

The current four-zone allocator should become a compatibility layer over finer global zones:

| Zone | Purpose | Reclaim Policy |
| --- | --- | --- |
| `kernel` | non-negotiable system rules, safety, role identity | never drop; only shrink through prompt budget rules |
| `tool-schemas` | AI SDK tool schemas exposed this turn | page in/out through ToolOS resident set |
| `active-task` | current user request, active plan, open constraints | never drop during the current run |
| `pinned-evidence` | critical facts, file revisions, verification results | keep inline until stale, then require reread |
| `recent-turns` | latest user/assistant/tool exchange | bounded inline, large payloads become references |
| `semantic-summary` | model-assisted summary of older turns | replaceable by better summary, never raw-expand automatically |
| `retrieval-index` | dynamic handles and payload refs | bounded manifest, may be regenerated |
| `recall` | memory, knowledge, web/RAG snippets | evict first under pressure unless explicitly pinned |
| `tool-payloads` | manifests for stored tool outputs | inline only summaries/refs; full text stays in store |
| `diagnostics` | debug trace and accounting | not sent unless requested/debug mode requires it |

Each content block gets a zone assignment:

```ts
export type ContextMemoryZoneId =
  | 'kernel'
  | 'tool-schemas'
  | 'active-task'
  | 'pinned-evidence'
  | 'recent-turns'
  | 'semantic-summary'
  | 'retrieval-index'
  | 'recall'
  | 'tool-payloads'
  | 'diagnostics'

export interface ContextMemoryBlock {
  id: string
  zone: ContextMemoryZoneId
  priority: number
  chars: number
  estimatedTokens: number
  payloadRef?: string
  hash?: string
  stale?: boolean
  reclaim: 'keep' | 'summarize' | 'reference' | 'evict' | 'page-out'
  content: unknown
}
```

The OS is responsible for:

- assigning blocks to zones,
- tracking reserved and max budgets per zone,
- allowing controlled borrowing between zones,
- deciding reclaim order under pressure,
- exposing the final zone ledger to the compiler,
- making ToolOS just one managed zone instead of a special path.

This keeps the design aligned with the existing `ContextZoneAllocation` concept while making it global.

### 2. Context Ledger

Create a ledger for request accounting and debug visibility.

Suggested file:

- `packages/agent-runtime/src/agent/context/ContextLedger.ts`

Ledger entries:

```ts
export type ContextLedgerEntryKind =
  | 'system'
  | 'message'
  | 'tool-call'
  | 'tool-result'
  | 'tool-schema'
  | 'retrieval-handle'
  | 'compaction-summary'

export interface ContextLedgerEntry {
  id: string
  kind: ContextLedgerEntryKind
  zone: ContextMemoryZoneId
  source: 'history' | 'system' | 'tools' | 'compiler' | 'recovery'
  chars: number
  estimatedTokens: number
  hash?: string
  ref?: string
  toolCallId?: string
  toolName?: string
  action: 'inline' | 'reference' | 'dedupe-reference' | 'summary' | 'drop'
  reason: string
}
```

The ledger is produced for every request attempt and emitted through the existing turn context diagnostics.

### 3. Payload Reference Store

Introduce a runtime-facing abstraction so the agent runtime can store and reference content without depending directly on renderer state.

Suggested files:

- `packages/agent-runtime/src/agent/context/ContextPayloadStore.ts`
- `src/main/chat/ContextPayloadStoreAdapter.ts`

Interface:

```ts
export interface ContextPayloadRecord {
  hash: string
  toolCallId: string
  toolName: string
  serializedResult: string
  displayResult?: unknown
  createdAt: number
}

export interface ContextPayloadStore {
  putToolResult(input: {
    sessionId: string
    toolCallId: string
    toolName: string
    serializedResult: string
    displayResult?: unknown
  }): Promise<ContextPayloadRecord>
  findByHash(sessionId: string, hash: string): Promise<Nullable<ContextPayloadRecord>>
  findByToolCallId(sessionId: string, toolCallId: string): Promise<Nullable<ContextPayloadRecord>>
}
```

Implementation should reuse `ChatPayloadStore` on desktop and an in-memory store in unit tests.

### 4. Tool Result Canonicalizer

Canonicalizes tool result payloads before they enter provider replay.

Suggested file:

- `packages/agent-runtime/src/agent/context/ToolResultCanonicalizer.ts`

Responsibilities:

- Serialize with existing `serializeToolResultForModel`.
- Compute a stable SHA-256 over the serialized result.
- Store full payload in `ContextPayloadStore`.
- Return a model-visible value based on policy:
  - Inline only if the payload is small, unique, and within current budget.
  - Use `dedupe-reference` if the same hash was already seen in this session or request.
  - Use `reference` if the payload is large, even if it is recent.

Model-visible reference shape:

```json
{
  "payloadRef": "payload:sha256:<hash>",
  "toolCallId": "<current tool call id>",
  "toolName": "<tool name>",
  "sameAsToolCallId": "<first matching tool call id when duplicate>",
  "summary": "<bounded human-readable summary>",
  "retrieval": {
    "tool": "read_tool_payload",
    "args": {
      "toolCallId": "<current or canonical tool call id>",
      "maxChars": 8000
    }
  }
}
```

This preserves tool-call/result pairing for providers while avoiding repeated payload bodies.

### 5. Provider Request Compiler

Create one authoritative compiler for `streamText` and query turns.

Suggested file:

- `packages/agent-runtime/src/agent/context/ProviderRequestCompiler.ts`

Input:

```ts
export interface CompileProviderRequestInput {
  chain: 'solo' | 'query'
  phase: 'stream' | 'query'
  sessionId: string
  turn: number
  model: string
  systemPrompt: string
  stableCutoff?: number
  history: ModelMessage[]
  allowedTools: string[]
  toolContext: AgentHistoryToolContext
  contextUsageOptions: EstimateContextUsageOptions
  recoveryLevel?: number
  memoryOS: ContextMemoryOS
}
```

Output:

```ts
export interface CompiledProviderRequest {
  system: string
  messages: ModelMessage[]
  tools: ToolSet
  ledger: ContextLedgerEntry[]
  estimate: ContextUsageEstimate
  decision: {
    okToSend: boolean
    pressureKind: 'none' | 'tokens' | 'payload' | 'tool-schema' | 'mixed'
    nextDegradeAction?: ContextDegradeAction
    reason: string
  }
}
```

Compiler stages:

1. Ask `ContextMemoryOS` to classify raw runtime inputs into memory blocks.
2. Build system delivery, including leading messages.
3. Sanitize provider history once.
4. Canonicalize tool results and replace duplicates/large payloads with references.
5. Inject dynamic retrieval handles from the `retrieval-index` zone.
6. Serialize tool schemas through the `tool-schemas` zone and `toAiTools`.
7. Measure final provider-bound messages and tool schemas per zone.
8. Apply budget gate and zone reclaim policy.
9. Emit ledger diagnostics.

The existing `prepareHistory` should become a compiler sub-stage or be replaced by compiler policies. It should no longer be the sole gate.

### 6. Budget Gate

The gate checks final compiled request, not pre-sanitized history.

Required checks:

- `estimatedInputTokens + reservedOutputTokens <= usableContextWindow`
- `finalSerializedChars <= providerPayloadCharBudget`
- `toolSchemaChars <= toolSchemaCharBudget`
- `singleMessageChars <= singleMessageCharBudget`
- `recentToolResultChars <= currentTurnToolResultBudget`
- every zone stays within its effective limit after borrowing and reclaim

Default policy:

```ts
export interface ContextBudgetPolicy {
  maxInputWindowRatio: number
  maxPayloadChars: number
  maxSingleToolResultChars: number
  maxRecentToolResultChars: number
  maxToolSchemaChars: number
  zonePolicies: Record<ContextMemoryZoneId, {
    reservedRatio: number
    limitRatio: number
    reclaim: Array<'summarize' | 'reference' | 'evict' | 'page-out'>
  }>
}
```

Initial defaults should be conservative:

- `maxInputWindowRatio`: `0.78` of usable input window.
- `maxPayloadChars`: keep existing payload pressure model as a starting point, but measure final compiled payload.
- `maxSingleToolResultChars`: `8_000` for model-visible inline text.
- `maxRecentToolResultChars`: `48_000` per turn before reference substitution.
- `maxToolSchemaChars`: use existing `resolveToolSchemaCharBudget`.

These numbers are not the root solution. They are guardrails after the compiler removes repeated and oversized payloads.

Zone pressure handling:

1. `recall`: evict or shorten snippets first.
2. `tool-payloads`: convert inline payload text to references.
3. `retrieval-index`: shrink manifest to top handles.
4. `recent-turns`: reference large tool results while preserving user/assistant text.
5. `semantic-summary`: ask summarizer for a tighter summary.
6. `tool-schemas`: narrow ToolOS resident set.
7. `pinned-evidence`: keep only current critical evidence and mark stale evidence for reread.
8. `active-task` and `kernel`: protected.

### 7. Recovery Policy

Create a classifier for both exceptions and suspicious successful streams.

Suggested file:

- `packages/agent-runtime/src/agent/context/ContextPressureRecovery.ts`

Signals:

- Explicit overflow: current `isContextOverflowError`.
- Empty context-pressure stream:
  - no visible chars,
  - no tool calls,
  - finish reason `stop` or equivalent,
  - output tokens less than or equal to `2`,
  - compiled request had high token or payload pressure.
- Provider rejected payload size even when token estimate looked safe.

Behavior:

1. Do not append display-only empty response text to replayable history.
2. Return a recoverable result to `SoloLoop`/`QueryLoop`.
3. Walk `ContextDegradeLadder`.
4. Rerun `ProviderRequestCompiler` after every action.
5. Retry only when the compiler produces `okToSend`.
6. Stop with a clear error after the ladder reaches surrender.

### 8. Model-Assisted Semantic Compression

Local compaction is necessary but not sufficient. It can safely remove repeated bytes, enforce pairing, and build references, but it cannot reliably decide which decisions, user constraints, file edits, failed attempts, and verification results must survive. The compiler should therefore have a model-assisted semantic compression stage.

Suggested files:

- `packages/agent-runtime/src/agent/context/SemanticContextCompressor.ts`
- `packages/agent-runtime/src/agent/context/SemanticCompressionPrompt.ts`

Inputs:

```ts
export interface SemanticCompressionInput {
  chain: 'solo' | 'query'
  model: string
  targetChars: number
  olderMessages: ModelMessage[]
  payloadManifests: ContextPayloadManifest[]
  existingSummary?: string
  ledger: ContextLedgerEntry[]
  signal: AbortSignal
}
```

Output:

```ts
export interface SemanticCompressionResult {
  ok: boolean
  summary: string
  retainedHandles: string[]
  droppedHandles: string[]
  decisions: string[]
  openTasks: string[]
  verificationState: string[]
  risks: string[]
  estimatedChars: number
}
```

Prompt contract:

- Preserve user goals, explicit constraints, current plan, file paths, commands, errors, edits, verification results, and unresolved questions.
- Convert large tool payloads into evidence bullets with `payloadRef` / `toolCallId` handles.
- Do not invent results that are not in the input.
- Prefer citations to handles over copying full payload text.
- Return strict JSON so the runtime can validate shape and length.

Where it runs:

1. Pre-send when zone pressure remains high after local dedupe/reference substitution.
2. Recovery after explicit overflow.
3. Recovery after context-pressure empty stream.
4. Manual user-triggered compaction.

Guardrails:

- The summarizer must run with a smaller, bounded input constructed by the Memory OS from selected zones, not the same oversized raw history.
- If the summarizer fails, returns invalid JSON, or exceeds target size, fall back to deterministic rule summary plus retrieval handles.
- Summarizer output is never trusted blindly. The compiler re-measures the final request after inserting the summary.
- The semantic summary must include a retrieval handle index for any dropped large payload that might still matter.

This builds on the existing `summarizeOlderHistory` and `ContextSemanticSummarizer`, but moves the decision of when and how to use it into the Memory OS/compiler. The current semantic compaction path is a useful primitive; it is not yet a complete request-level strategy because it runs beside, not inside, final provider payload compilation.

### 9. Retrieval-First Replay

Historical replay should prefer references.

Changes:

- `TurnHistory.appendToolResultsToHistory` should store canonical payload records and append compact model-visible references when needed.
- `ChatMessageHelper.toModelMessages` should not blindly replay every `serializedResult`; it should use the compiler/canonicalizer for restored sessions.
- `read_tool_payload` should accept either `toolCallId` or `payloadRef`, while preserving the current `toolCallId` path for compatibility.
- `ContextRetrievalPlanner` should include payload hash and canonical tool call information in handles.

### 10. Debug and Observability

Every request attempt should expose:

- final compiled token estimate,
- final compiled payload chars,
- zone reserved/limit/actual usage,
- zone reclaim actions,
- tool schema chars,
- top payload entries by chars,
- dedupe count,
- referenced payload count,
- semantic summary chars and source span,
- summarizer model and validation status,
- inlined recent tool-result chars,
- recovery attempt number and action,
- provider actual usage when available,
- calibration factor before and after actual usage feedback.

This should replace ambiguous UI labels such as a single “context percent”.

## Implementation Phases

### Phase 1: Diagnostics and Compiler Skeleton

Add `ContextLedger`, `ContextMemoryOS`, and `ProviderRequestCompiler` with no reference substitution yet. Route solo and query request construction through it. The compiler should produce the same provider messages as today, plus zone-aware ledger accounting.

Acceptance:

- Tests prove the compiler estimate is calculated from final provider messages and final tools.
- Tests prove every final provider block has a zone.
- Debug payload shows top context contributors.
- Existing stream/query behavior remains unchanged.

### Phase 2: Content-Addressed Tool Result References

Add payload hashing, payload store abstraction, and duplicate reference substitution.

Acceptance:

- Two different `toolCallId`s with identical serialized output produce one stored payload and one `dedupe-reference`.
- Rehydrated sessions do not replay duplicate large payload bodies.
- `read_tool_payload` can retrieve by both canonical tool call and payload ref.

### Phase 3: Large Payload Reference Policy

Reference oversized tool results even when they are recent. Preserve only bounded summary/manifests inline.

Acceptance:

- A single current-turn tool result larger than the inline budget is replaced with a retrieval manifest before provider send.
- Tool-call/result pairing remains valid.
- The model can retrieve the full payload through `read_tool_payload`.

### Phase 4: Model-Assisted Semantic Compression

Move model summarization into the compiler as an explicit stage after local dedupe/reference substitution and before the final send gate.

Acceptance:

- When older history exceeds the semantic compression trigger, the compiler sends a bounded summarizer request and inserts a validated summary.
- The summary contains retained handles for important payloads instead of copying full payload bodies.
- If summarizer output is invalid or too long, the compiler falls back to deterministic summary plus handles.
- Manual compaction and automatic recovery use the same semantic compressor.

### Phase 5: Send Gate and Retry Rebuild

Move send gating into the Memory OS/compiler. Solo and query loops must compile, check `okToSend`, apply zone reclaim/degradation, then compile again before calling `streamText`.

Acceptance:

- If final compiled request exceeds budget, `streamText` is not called.
- Overflow retry rebuilds messages and tools from scratch after each degrade action.
- Narrow-tools recovery updates tool schemas before retry.
- A pressure event in one zone triggers that zone's reclaim policy before global history drop.

### Phase 6: Empty Stream Recovery

Treat context-pressure empty streams as recoverable.

Acceptance:

- A simulated empty stream with high compiled pressure triggers recovery instead of appending the display-only failure text.
- The second attempt uses a stricter compiled request.
- If all recovery levels fail, the user gets a clear final error without polluting replay history.

### Phase 7: UI and Debug Labels

Replace ambiguous single percent display with separate metrics:

- Token pressure,
- payload pressure,
- tool schema pressure,
- per-zone pressure,
- send gate status,
- last compiler action,
- dedupe/reference savings.

Acceptance:

- UI no longer claims “safe” because token percent is low while payload pressure is high.
- Debug export can answer “which exact method call or payload caused growth”.

## Test Matrix

Required tests:

1. `ProviderRequestCompiler` measures the final sanitized provider messages, not pre-sanitized history.
2. The compiler includes final tool schema chars in the budget decision.
3. Every provider-bound block is assigned to exactly one zone.
4. Zone limits support reserved quota, soft limit, borrowing, and ordered reclaim.
5. ToolOS schema paging is governed through the `tool-schemas` zone.
6. Duplicate tool results with identical serialized payload become one canonical payload plus references.
7. Duplicate tool results remain provider-valid: each assistant tool call still has a following tool result.
8. Restored `SerializedMessage` replay uses reference substitution for large historical payloads.
9. Large current-turn tool output becomes a manifest plus retrieval handle when it exceeds inline budget.
10. Compiler blocks `streamText` when final payload exceeds send budget.
11. Explicit context overflow reruns compiler before retrying.
12. Empty high-pressure stream enters recovery and does not append replayable failure text.
13. Retrieval by `payloadRef` returns the canonical payload.
14. Debug ledger lists top contributors and counts dedupe/reference savings.
15. Existing stale workspace read rewrite still works after reference substitution.
16. Semantic compressor returns strict JSON and preserves decisions, open tasks, file paths, verification state, and payload handles.
17. Invalid semantic summary output falls back to deterministic summary.
18. Final send gate re-measures the request after semantic summary insertion.

## Migration Strategy

1. Keep existing `serializedResult` storage format for backward compatibility.
2. Add optional hash/ref metadata without requiring existing sessions to migrate.
3. On first compiler pass for old sessions, compute hashes lazily and store canonical payload records.
4. Preserve `toolCallId` retrieval behavior.
5. Add `payloadRef` retrieval as an extension.
6. Keep existing compaction summaries readable.
7. Keep existing four-zone `ContextZoneAllocation` as compatibility data while introducing finer global zones.
8. Gradually move ToolOS fixed schema budget to the global `tool-schemas` zone.
9. Remove threshold-only auto-compaction behavior only after compiler send gate is active.

## Non-Goals

- Do not remove compaction. Local compaction and model-assisted semantic compression become compiler actions.
- Do not rely on provider-specific private APIs.
- Do not attempt perfect token counting for every provider. The compiler uses final-payload estimation plus provider usage calibration.
- Do not inline full tool discovery pages for historical replay.
- Do not treat UI display payload and model replay payload as the same object.
- Do not give any zone unlimited space just because it is recent or user-visible.

## Open Engineering Decisions

1. The first implementation can keep `ContextPayloadStore` session-scoped. Cross-session payload dedupe is not required for this fix.
2. Payload hashing should use the serialized model result string, not display result, because provider replay is what needs dedupe.
3. Current-turn large payloads should be referenceable. “Recent” gets priority for summaries and handles, not unlimited inline size.
4. Empty-stream recovery should be limited by the existing degrade ladder to avoid infinite retry loops.
5. The old manual 50% and hard 90% terms should remain UI hints only until the compiler gate replaces them with final request pressure.
6. Semantic compression should use the configured summarizer model when available; otherwise it can fall back to the main model with stricter input/output limits.
7. A semantic summary is accepted only after schema validation and final request re-measurement.
8. The initial global zone table should map old `system/tools/recall/history` into finer zones rather than deleting existing allocator behavior.
9. Borrowing between zones is allowed only after the lending zone preserves its reserved quota.

## Design Self-Review

- Spec coverage: covers estimation accuracy, global memory zones, send-before-check, post-overflow retry, empty stream retry, repeated tool payload dedupe, payload references, model-assisted semantic compression, and debug visibility.
- Placeholder scan: no placeholder sections remain.
- Type consistency: compiler input/output, ledger entries, and payload store interfaces use explicit names that can map to existing runtime modules.
- Scope check: this is one coherent refactor because all items depend on a single provider request compiler boundary.
- Ambiguity check: “same content” means identical serialized model-visible payload hash, not similar display text.
