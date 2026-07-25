# VelarOS Context Attention Router Research Brief

Last updated: 2026-06-17

This document is intended to be copied directly into another deep-research model. It describes the current VelarOS context-management state, the experimental attention-like router already implemented, related prior work, and a proposed research direction for a publishable context-management attention mechanism.

## 1. Executive Summary

VelarOS currently has an experimental local context router that behaves like an attention mechanism over structured context blocks, but it does not read or approximate the provider model's internal attention weights.

The implemented mechanism treats history messages, tool results, retrieval handles, tool schemas, and system prompt as `ContextMemoryBlock`s. It scores each block against the current request and decides whether the block should remain inline, be summarized, be represented as a handle, be dropped from the ledger, or be skipped. The implementation is deliberately conservative:

- It is behind a settings-page experiment mode: `off | shadow | guarded | active`.
- It defaults to off.
- `shadow` emits trace only and does not rewrite provider messages.
- `guarded` applies the same decisions to the low-risk provider payload surface.
- `active` runs the deterministic budget optimizer plus route validator before applying safe rewrites.
- It does not touch tool schema exposure.
- It hard-retains system/kernel context, the latest user request, active task blocks, and pinned evidence.
- It protects current task evidence, explicitly mentioned blocks, stateful tool outputs, and tool failure evidence.
- It emits debug trace data so humans can see score, action, reason, features, multi-dimensional routing scores, score weights, per-feature contributions, selected reasons, and downgraded reasons.

The right next research problem is not "how to mimic transformer attention weights." The better problem is:

> Given an agentic desktop runtime with history, tools, payload stores, retrieval handles, active task state, and user/workspace evidence, learn or derive an interpretable routing policy that maximizes task success under provider context-window, latency, safety, recoverability, and faithfulness constraints.

I recommend framing the publishable algorithm as a **Context Attention Routing** system: a budgeted, interpretable, safety-constrained routing layer over heterogeneous memory blocks.

### Current Implementation Snapshot For Researchers

As of 2026-06-17, the system is no longer only a research note or shadow trace. The current repository contains a working deterministic production baseline plus a first production-hardening layer:

- Request construction still goes through `ProviderRequestCompiler`, which remains the send-time boundary for request invariants, fingerprinting, ledger creation, context usage estimation, and send gating.
- `ContextWorkingSetOS` produces structured blocks with provenance, lifecycle, safety, recoverability, stale/expired state, payload refs, token estimates, and zone metadata.
- `ContextWorkingSetOS` now also accepts real `activeTask`, `pinnedEvidence`, `user-constraint`, and `workspaceState` inputs instead of treating those zones as theoretical placeholders.
- `active-task` and `pinned-evidence` blocks are hard-retained by policy and cannot be displaced by ranking or budget optimization.
- `ContextAttentionRouter` can run in `shadow`, `guarded`, or `active` mode.
- `shadow` mode is trace-only.
- `guarded` mode applies safe low-risk rewrites.
- `active` mode runs action candidates through deterministic budget-greedy optimization and route validation before rewriting.
- Old recoverable long tool payloads can be replaced by `attention-context-handle` with a `recall_context(refKind: "tool-payload")` recovery path.
- Whenever provider-visible context handles exist and the tool surface is explicit, `ProviderRequestCompiler` enforces that `recall_context` is resident. Stream/query request construction also adds `recall_context` to the tool candidate set when context attention is enabled.
- Old recoverable long code tool payloads can be replaced by `attention-code-pruned-context-handle`, where the provider sees a task-aware `prunedCode` preview plus full recovery metadata.
- TS/JS code pruning now uses the TypeScript compiler API where possible, preserving whole declaration boundaries, imports, file-path headers, and same-file helper dependencies.
- Non-TS/JS or parse-unfriendly snippets fall back to deterministic line-window pruning.
- Code pruning now emits multi-rubric scores: semantic task relevance, structural dependency, diagnostic relevance, edit risk, public API risk, and test relevance.
- Pruned code handles include an edit guard: edits based on pruned code should recall the full payload first. `ContextCodeEditRecallGuard` can enforce this by scanning provider messages for pruned-code handles and checking recalled refs before workspace edit tools proceed.
- Latest user messages, kernel/system prompt, active-task blocks, pinned evidence, stateful tool results, explicitly mentioned blocks, true tool failure evidence, and current task evidence remain protected from unsafe downgrade.
- `ContextEvidenceGraphBuilder` builds evidence nodes from block provenance and workspace file hash/revision state, then marks stale file evidence when hashes or revisions move. The router feeds this graph into scoring so stale evidence affects `expired`/downgrade decisions and debug trace metadata.
- The policy now exposes both hybrid lexical/path/symbol/BM25 relevance features and a separate routing-score vector: `needScore`, `evidenceScore`, `demotionSafetyScore`, `exactnessRiskScore`, `stalenessScore`, `redundancyScore`, and `tokenPressureScore`.
- `ContextAttentionActionOptimizer` computes action-candidate utility/risk/expected value from the routing-score vector rather than only from a single scalar score.
- `ContextAttentionRouteValidator` is fail-closed: it reports fatal/warning violations instead of throwing, and the router falls back to the original provider messages when a fatal violation appears.
- `ContextAttentionReplayRecorder` and `JsonlContextAttentionReplayRecorder` write route-only JSONL replay records for offline policy replay without storing raw block content.
- `ContextAttentionReplayHarness` and `scripts/context/contextAttentionReplay.mjs` can now load route-only JSONL replay records and summarize route metrics without calling an LLM or requiring raw block content. The root command is `bun run scripts:run context:replay -- --input <routes.jsonl> --json`.
- `ContextAttentionReplayBenchmark` and `scripts/context/contextAttentionBenchmark.mjs` add a manifest-driven benchmark layer on top of replay JSONL. The manifest stores replay file paths, route ids, block ids, action expectations, and metric thresholds, not raw context content. The root command is `bun run scripts:run context:benchmark -- --manifest <manifest.json> --json`.
- `ContextAttentionOutcomeRecorder` aggregates later `recalled`, `missing-context`, `verification-pass`, `verification-fail`, `manual-pin`, and `manual-unpin` signals per block for future learning/evaluation.
- Debug downloads include provider request snapshots, provider ledger details, attention trace metadata, route optimization metadata, route validation metadata, and code-pruning metadata. The downloadable raw provider snapshot is recursively redacted for common API keys, bearer tokens, GitHub tokens, passwords, client secrets, and private keys.

Current validation status for the touched context/router/debug path:

```text
bun test src/test/main/agent/context/ContextAttentionProductionContracts.test.ts \
  src/test/main/agent/context/ContextAttentionPolicyEngine.test.ts \
  src/test/main/agent/context/ContextCodeSnippetPruner.test.ts \
  src/test/main/agent/context/ProviderRequestCompiler.test.ts \
  src/test/main/agent/context/ContextAttentionReplayHarness.test.ts \
  src/test/renderer/components/ChatDebugModelContextBuilders.test.ts \
  src/test/main/agent/ToolExecutor.test.ts \
  src/test/packageScripts/releaseGate.test.mjs
101 pass, 0 fail

bun run typecheck
pass

bun run scripts:run check:architecture:changed
exit 0; current remaining warnings are outside the context-attention path

git diff --check
pass
```

## 2. Current VelarOS State

### 2.1 Key Code Entrypoints

Current implementation files:

- `packages/agent-runtime/src/agent/context/ContextAttentionRouter.ts`
  - New experimental router.
  - Runs policy decisions for context blocks.
  - Emits `ChatContextDebugTraceEntry[]`.
  - Rewrites eligible old tool payloads into `attention-context-handle`.
  - Rewrites eligible old code tool payloads into `attention-code-pruned-context-handle`.
  - Attaches SWE-Pruner-style code pruning decisions into `trace.metadata.codePruning`.
  - Consumes `ContextEvidenceGraph` so stale file evidence affects routing.
  - Emits route-only replay records and fail-closed validation metadata.
  - Rewrites old long conversation turns into source-grounded summary JSON with line-cited facts and recall metadata.

- `packages/agent-runtime/src/agent/context/ContextAttentionPolicyEngine.ts`
  - Deterministic explainable policy engine.
  - Computes features, multi-dimensional routing scores, weighted score contributions, selected reasons, and downgraded reasons.
  - Enforces hard-retention and safety rules before choosing inline/summary/handle/drop actions.
  - Uses hybrid relevance features: lexical, path, symbol, BM25-like, and optional embedding similarity.

- `packages/agent-runtime/src/agent/context/ContextAttentionActionOptimizer.ts`
  - Builds action candidates for inline/summary/handle/drop choices where safe.
  - Estimates token savings, utility, risk, and expected value.
  - Uses routing scores rather than only the scalar inline score.
  - In `active` mode, greedily selects safe downgrades only when the request is over the configured budget.

- `packages/agent-runtime/src/agent/context/ContextCodeSnippetPruner.ts`
  - Production baseline for SWE-Pruner-style code snippets.
  - Uses TypeScript AST boundaries for TS/JS snippets when possible.
  - Preserves full selected declaration ranges, imports, file path headers, and local helper dependencies.
  - Falls back to deterministic line windows for non-TS/JS or parse-unfriendly snippets.
  - Emits `task-aware-code-pruning` metadata with strategy, confidence, selected lines, ranges, reasons, preview, diagnostics, and recall handle.
  - Emits multi-rubric scores and edit guard metadata.
  - Feeds `attention-code-pruned-context-handle` provider rewrites in `guarded` and `active` modes.

- `packages/agent-runtime/src/agent/context/ContextEvidenceGraph.ts`
  - Builds evidence nodes for each block.
  - Extracts file paths from provenance and content text.
  - Compares block `contentHash` / `workspaceRevision` with current `workspaceState`.
  - Marks stale evidence with reasons such as `file-hash-changed` and `workspace-revision-changed`.

- `packages/agent-runtime/src/agent/context/ContextAttentionRouteValidator.ts`
  - Fail-closed validator.
  - Reports fatal/warning violations with stable codes.
  - Fatal violations trigger router fallback to original provider messages.

- `packages/agent-runtime/src/agent/context/ContextAttentionReplayRecorder.ts`
  - Defines route-only replay record shape.
  - Provides JSONL append recorder for offline policy replay/evaluation.

- `packages/agent-runtime/src/agent/context/ContextAttentionReplayHarness.ts`
  - Loads route-only replay JSONL records.
  - Produces aggregate and per-route metrics: original/routed token estimates, token reduction, action counts, validator counts, hard-retention violations, failure/pinned/stateful/latest-user retention rates, recall-tool residency, and stale-evidence inline counts.
  - Does not require or persist raw block content.
  - Retention-rate denominators only include routes where the evidence class exists, so routes without failure evidence, pinned evidence, stateful tools, latest-user hard-retain blocks, or context refs do not inflate the corresponding rate.

- `packages/agent-runtime/src/agent/context/ContextAttentionReplayBenchmark.ts`
  - Loads a JSON benchmark manifest and evaluates it against route-only replay JSONL.
  - Supports global thresholds for token reduction, fatal/warning/hard-retention/stale-evidence counts, and retention rates.
  - Supports case expectations by `routeId` and `blockId`: `mustRetainBlockIds`, `mustNotDowngradeBlockIds`, `mustHandleBlockIds`, `mustSummarizeBlockIds`, `mustDropBlockIds`, `requireRecallToolResident`, and `maxStaleEvidenceInlineBlocks`.
  - Emits JSON-serializable pass/fail results with scoped failure messages for benchmark-wide and case-level violations.

- `scripts/context/contextAttentionReplay.mjs`
  - CLI wrapper for the replay harness.
  - Registered as `context:replay` through the root script runner.
  - Example:

```bash
bun run scripts:run context:replay -- --input ./replays/routes.jsonl --json
```

- `scripts/context/contextAttentionBenchmark.mjs`
  - CLI wrapper for benchmark manifests.
  - Registered as `context:benchmark` through the root script runner.
  - Exits with code `1` when any threshold or case expectation fails.
  - Example:

```bash
bun run scripts:run context:benchmark -- --manifest ./replays/manifest.json --json
```

- `packages/agent-runtime/src/agent/context/ContextAttentionOutcomeRecorder.ts`
  - Aggregates future recall/missing-context/verification/manual pin signals per block.
  - Intended as the bridge from deterministic baseline to learning-based policy evaluation.

- `packages/agent-runtime/src/agent/context/ContextCodeEditRecallGuard.ts`
  - Scans provider messages for `attention-code-pruned-context-handle`.
  - Blocks configured workspace edit tools until required pruned-code refs have been recalled.

- `packages/agent-runtime/src/agent/context/ProviderRequestCompiler.ts`
  - Central provider request compiler.
  - Runs tool payload dedupe/ref logic.
  - Classifies context blocks via `ContextWorkingSetOS`.
  - Calls `ContextAttentionRouter.route(...)` if enabled.
  - Estimates final context usage after routing.
  - Emits final ledger and attention trace.

- `packages/agent-runtime/src/agent/context/ContextWorkingSetOS.ts`
  - Current simple block classifier.
  - Converts system prompt, provider messages, active task state, pinned evidence, user constraints, tool schema char estimates, retrieval handles, and workspace state into `ContextMemoryBlock`s.

- `packages/agent-runtime/src/agent/context/ContextWorkingSetZones.ts`
  - Defines zone ids and current default budget policies.

- `packages/agent-runtime/src/agent/context/ProviderSendRequest.ts`
  - Single send path owner: persist oversized user text, sanitize history, build tool refs, compile final request.

- `packages/agent-runtime/src/agent/SoloLoop.ts`
  - Passes `systemConfig.advancedRuntime.contextAttentionRouterMode` into stream turns.
  - Stream request preparation adds `recall_context` to the explicit tool surface when context attention is enabled.

- `packages/agent-runtime/src/agent/QueryLoop.ts`
  - Passes the same mode into query/sub-agent turns.
  - Query request preparation adds `recall_context` to the explicit tool surface when context attention is enabled.

- `packages/core/src/types/chatRuntime.ts`
  - Adds runtime event field `attentionTrace?: StreamContextAttentionTraceEntry[]`.

- `apps/desktop/src/renderer/src/components/debug/builders/ChatDebugModelContextBuilders.tsx`
  - Adds attention trace summary into provider request ledger details.
  - Redacts secrets in downloadable raw provider request snapshots.

- `apps/desktop/src/renderer/src/components/settings/sections/SystemSettingsSection.tsx`
  - Adds settings-row select control for the experiment mode.

### 2.2 Settings and Configuration

The feature is controlled by:

```ts
system.advancedRuntime.contextAttentionRouterMode
```

Current default:

```ts
contextAttentionRouterMode: 'off'
```

Supported modes:

```ts
type ContextAttentionRouterMode = 'off' | 'shadow' | 'guarded' | 'active'
```

Legacy boolean compatibility remains:

- `contextAttentionRouterEnabled: true` normalizes to `contextAttentionRouterMode: 'guarded'`.
- `contextAttentionRouterEnabled: false` normalizes to `contextAttentionRouterMode: 'off'`.
- An explicit valid mode wins over the legacy boolean.

The select control is exposed in Settings -> Advanced runtime:

- zh-CN label: `实验：注意力上下文路由`
- en-US label: `Experimental context attention router`
- zh-CN options: `关闭`, `仅记录`, `受控接管`, `主动优化`
- en-US options: `Off`, `Trace only`, `Guarded routing`, `Active optimization`

### 2.3 Existing Request Compilation Flow

The current provider send path is:

1. Persist oversized user text when needed.
2. Sanitize raw history for provider.
3. Add leading system-cache messages if the provider/system prompt delivery path produced them.
4. Build tool payload references.
5. Compile provider request with reclaim.
6. Dedupe or reference large repeated tool results.
7. Validate model history.
8. Classify blocks with `ContextWorkingSetOS`.
9. If attention router mode is `shadow`, `guarded`, or `active`, run `ContextAttentionRouter`.
10. Validate the routed provider messages again.
11. Fingerprint final provider request.
12. Estimate context usage.
13. Allocate and annotate zone budgets.
14. Emit `context-usage-estimate`, including ledger and optional `attentionTrace`.
15. Refuse send if final request exceeds send gate.
16. Send final `system`, `messages`, tools, and tool choice to provider.

Important: the attention router runs after tool result dedupe/ref and before context usage estimation/send. Therefore the score/trace corresponds to the final provider payload path.

### 2.4 Current Memory Block Model

Current block type:

```ts
interface ContextMemoryBlock {
  id: string
  zone: ContextMemoryZoneId
  priority: number
  chars: number
  estimatedTokens: number
  contentText?: string
  provenance?: {
    source:
      | 'system'
      | 'message'
      | 'tool-result'
      | 'tool-schema'
      | 'retrieval'
      | 'memory'
      | 'workspace-state'
      | 'active-task'
      | 'pinned-evidence'
      | 'user-constraint'
      | 'diagnostics'
    messageIndex?: number
    toolCallId?: string
    toolName?: string
    payloadRef?: string
    filePath?: string
    workspaceRevision?: string
    contentHash?: string
  }
  lifecycle?: {
    pinned: boolean
    activeTask: boolean
    consumed: boolean
    verified: boolean
    stale: boolean
    expired: boolean
    recoverable: boolean
  }
  safety?: {
    containsUserInstruction: boolean
    containsPermissionDecision: boolean
    containsFailureCause: boolean
    containsUntrustedContent: boolean
    requiresExactQuote: boolean
    statefulToolResult: boolean
    containsSecret: boolean
  }
  payloadRef?: string
  embedding?: number[]
  hash?: string
  stale?: boolean
  reclaim: ContextMemoryReclaimAction
  content: unknown
}
```

Current zones:

```ts
type ContextMemoryZoneId =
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
```

Current classifier behavior:

- `system` block:
  - zone: `kernel`
  - reclaim: `keep`

- each message:
  - if `role === 'tool'`
    - zone: `tool-payloads`
    - reclaim: `reference`
    - provenance includes `toolCallId` and `toolName` when available
    - safety marks failure causes and exact-quote requirements for error output
  - otherwise:
    - zone: `recent-turns`
    - reclaim: `summarize`
    - user messages mark `containsUserInstruction`

- each tool failure message:
  - emits an additional `diagnostics` block
  - marks `containsFailureCause`
  - is not recoverable by default, so active optimization cannot silently handle/drop it

- each tool schema estimate:
  - zone: `tool-schemas`
  - reclaim: `page-out`

- each retrieval handle:
  - zone: `retrieval-index`
  - reclaim: `evict`
  - can carry `payloadRef` and stale lifecycle metadata
  - recoverability is true only when a payload ref exists

Current classifier status:

- `active-task` and `pinned-evidence` are now real classifier inputs and are provider-visible through a retained context prelude.
- pinned user constraints are marked as exact-quote/user-instruction evidence.
- pinned file evidence can carry `filePath`, `contentHash`, and `workspaceRevision`, allowing stale detection against current workspace state.
- diagnostics are produced for tool failure messages.
- `semantic-summary` and richer `recall` products remain future work.
- active-task extraction is currently sourced from active ContextOS artifacts and goal-like runtime state; richer automatic extraction of active files, active symbols, active tests, and known failures is still a next-step classifier improvement.

### 2.5 Current Budget Policies

Current zone policy is already explicit. Examples:

- `kernel`
  - reservedRatio: `0.06`
  - limitRatio: `0.18`
  - priority: `100`
  - reclaimOrder: `['keep']`

- `active-task`
  - reservedRatio: `0.08`
  - limitRatio: `0.18`
  - priority: `95`
  - reclaimOrder: `['keep']`

- `pinned-evidence`
  - reservedRatio: `0.04`
  - limitRatio: `0.14`
  - priority: `90`
  - reclaimOrder: `['reference', 'summarize']`

- `recent-turns`
  - reservedRatio: `0.14`
  - limitRatio: `0.32`
  - priority: `85`
  - reclaimOrder: `['reference', 'summarize']`

- `tool-payloads`
  - reservedRatio: `0.02`
  - limitRatio: `0.18`
  - priority: `60`
  - reclaimOrder: `['reference']`

- `tool-schemas`
  - reservedRatio: `0.04`
  - limitRatio: `0.24`
  - priority: `70`
  - reclaimOrder: `['page-out']`

The current router respects the intent that some zones are hard retained and has a deterministic action-candidate optimizer in `active` mode. The main research opportunity is to upgrade that greedy baseline into a stronger constrained optimizer with graph-aware redundancy, learned calibration, and benchmarked tradeoffs.

## 3. Current Attention-Like Algorithm

### 3.1 What It Is

The current router is an interpretable deterministic policy router with a code-specific AST-aware pruning sub-policy:

```ts
ContextAttentionRouter.route({
  messages,
  blocks,
})
```

It returns:

```ts
interface ContextAttentionRouterResult {
  messages: ModelMessage[]
  trace: ChatContextDebugTraceEntry[]
  ledgerActionsByBlockId: Map<string, { action: ContextLedgerAction; reason: string }>
}
```

It produces `ChatContextDebugTraceEntry` entries:

```ts
interface ChatContextDebugTraceEntry {
  stage: 'context-attention'
  action: 'inline' | 'summarize' | 'handle' | 'drop' | 'skip' | 'estimate' | 'retain'
  target: string
  reason: string
  score?: number
  metadata?: Record<string, unknown>
}
```

### 3.2 Current Features

Current feature vector:

```ts
interface AttentionFeatures {
  recency: number
  semanticSimilarity: number
  lexicalSimilarity: number
  pathSimilarity: number
  symbolSimilarity: number
  bm25Similarity: number
  embeddingSimilarity: number | null
  explicitlyMentioned: boolean
  currentTaskEvidence: boolean
  toolFailureReason: boolean
  statefulToolResult: boolean
  recoverable: boolean
  expired: boolean
  zonePriority: number
  tokenCost: number
}
```

Feature details:

- `recency`
  - Based on message distance from latest user message.
  - Non-message blocks receive a default recency-like value.

- `semanticSimilarity`
  - Hybrid score over lexical overlap, explicit path matches, symbol matches, BM25-like term frequency, and optional dense embedding similarity.
  - If embeddings are unavailable, the score remains deterministic and falls back to lexical/path/symbol/BM25 signals.

- `explicitlyMentioned`
  - Whether query tokens appear in block text.

- `currentTaskEvidence`
  - True when the block lifecycle marks active task evidence.
  - Also treats messages near the latest user query as current evidence for backward-compatible safety.
  - Should continue moving toward evidence-graph and active-task-artifact based detection instead of relying on position.

- `toolFailureReason`
  - True `error-text` tool outputs are treated as failure evidence.
  - Text fallback detects line-level `error:` / `fatal:` and terms like `failed`, `exception`, `stderr`, `exit code`, `timeout`, `denied`.
  - Source-code identifiers such as `AppError` or `catch (error)` are not by themselves treated as true tool failure evidence.
  - Failure evidence is preserved more aggressively.

- `statefulToolResult`
  - Detects stateful tool results such as workspace roots or workspace mutations.
  - These are preserved inline because replacing them with a handle can remove important current runtime state.

- `recoverable`
  - Blocks with payload refs, `tool-payloads`, `retrieval-index`, and `recall` are considered recoverable.
  - Recoverability is treated as downgrade safety, not as semantic importance.

- `expired`
  - Explicit stale blocks, old tool payloads, old diagnostics, or messages sufficiently old relative to latest user.

- `zonePriority`
  - Normalized from `DefaultContextMemoryZonePolicies`.
  - Gives structural weight to zones such as `kernel`, `active-task`, and `pinned-evidence`.

- `tokenCost`
  - Normalized cost pressure from block character count.
  - High token cost is a negative contribution unless safety/importance features dominate.

### 3.3 Current Routing Scores and Score Formula

Current routing separates the question "is this needed?" from "is this safe to downgrade?". The scalar `score` still means "more suitable to keep inline", but it is now derived from an explicit routing-score vector:

```ts
interface ContextAttentionRoutingScores {
  needScore: number
  evidenceScore: number
  demotionSafetyScore: number
  exactnessRiskScore: number
  stalenessScore: number
  redundancyScore: number
  tokenPressureScore: number
}
```

Interpretation:

- `needScore`
  - How much the current query/task appears to need the block.
  - Uses hybrid relevance, recency, zone priority, explicit mention, current-task evidence, and failure evidence.
- `evidenceScore`
  - Whether the block is evidence the agent must not casually lose.
  - Strongly affected by failure evidence, current task evidence, stateful tool result, explicit mention, and high-priority zones.
- `demotionSafetyScore`
  - Whether summary/handle/drop is likely safe.
  - Higher for recoverable, stale, low-relevance, high-cost blocks.
  - Lower for exact evidence, failure evidence, stateful results, and hard-retained anchors.
- `exactnessRiskScore`
  - Whether paraphrasing or handle replacement may lose necessary exact text.
  - High for failures, explicit mentions, current task evidence, stateful results, active-task and pinned evidence.
- `stalenessScore`
  - Whether lifecycle or evidence graph marks the block stale/expired.
- `redundancyScore`
  - Whether stale/recoverable/low-relevance content is likely covered by better evidence.
- `tokenPressureScore`
  - Normalized block token pressure.

Current inline score:

```text
if hardRetained:
  score = 1
else:
  score =
    0.08
    + needScore * 0.43
    + evidenceScore * 0.28
    + exactnessRiskScore * 0.22
    - demotionSafetyScore * 0.08
    - stalenessScore * 0.17
    - redundancyScore * 0.07
    - tokenPressureScore * 0.08
```

Scores are clamped to `[0, 1]` and rounded to 3 decimals.

`ContextAttentionActionOptimizer` then evaluates candidate actions with estimated token cost, retention factor, utility, risk, and expected value. Utility uses `needScore`, `evidenceScore`, and a small reward for safe recoverable handle actions. Risk uses `exactnessRiskScore`, `evidenceScore`, `demotionSafetyScore`, and `stalenessScore`. Therefore recoverability no longer means "less important"; it means "safer to represent as a handle when other evidence/risk scores allow it."

The trace includes:

```ts
metadata: {
  features: AttentionFeatures
  routingScores: ContextAttentionRoutingScores
  scoreBreakdown: {
    base: number
    weights: Record<string, number>
    contributions: Record<string, number>
    selectedReasons: string[]
    downgradedReasons: string[]
    thresholds: {
      handleBelow: number
      summarizeBelow: number
      dropBelow: number
    }
  }
  actionCandidates: Array<{
    action: 'inline' | 'summarize' | 'handle' | 'drop' | 'skip' | 'retain'
    ledgerAction: 'inline' | 'reference' | 'summary' | 'drop'
    estimatedTokens: number
    utility: number
    risk: number
    expectedValue: number
    reason: string
  }>
  routeOptimization: {
    mode: 'shadow' | 'guarded' | 'active'
    strategy: 'trace-only' | 'guarded-policy' | 'active-budget-greedy'
    budgetTokens: number | null
    estimatedTokens: number
    overBudgetTokens: number
    selectedDowngrades: number
  }
  routeValidation: {
    passed: boolean
    checked: string[]
  }
}
```

This is a stronger baseline for shadow/active mode but still not a publishable final learned algorithm. It is a deterministic, interpretable seed policy with an explicit action-candidate surface for later learning.

### 3.4 Current Hard-Retention Rules

Current hard-retained blocks:

- `kernel`
- `active-task`
- `pinned-evidence`
- latest user message

Additional safety exclusions:

- stateful tool results are not downgraded.
- tool schema exposure is skipped and marked out of scope.
- tool failure reasons are preserved.
- blocks explicitly mentioned by the latest user request remain inline.
- current task evidence remains inline.

### 3.5 Current Real Rewrite and Ledger Actions

The main provider-payload rewrite currently happens for eligible tool results:

Condition:

- zone is `tool-payloads`
- message role is `tool`
- old relative to latest user message
- char length >= `1_200`
- recoverable
- not a tool failure reason
- not a stateful tool result
- score < `0.72`

Action:

- Replace tool output text with JSON:

```json
{
  "__contextRef": "attention-context-handle",
  "blockId": "message:N",
  "toolCallId": "...",
  "toolName": "...",
  "payloadHash": "...",
  "originalLength": 2400,
  "excerpt": "...",
  "reason": "...",
  "recall": {
    "tool": "recall_context",
    "args": {
      "ref": "call_id",
      "refKind": "tool-payload",
      "reason": "need full historical tool result",
      "maxChars": 8000
    }
  }
}
```

This preserves the provider history structure while reducing inline payload size.

Additional guarded actions:

- Old, long, weakly related non-tool messages can be replaced with a local context-attention summary.
- Stale low-value non-message blocks in `diagnostics`, `recall`, or `retrieval-index` can be marked as `drop` in the ledger.
- Old, recoverable, eligible code tool payloads can be replaced with a code-aware handle:

```json
{
  "__contextRef": "attention-code-pruned-context-handle",
  "contentKind": "task-aware-pruned-code",
  "blockId": "message:N",
  "toolCallId": "...",
  "toolName": "read_file",
  "payloadHash": "...",
  "originalLength": 12000,
  "reason": "...",
  "prunedCode": "1: src/file.ts\n2: import ...\n10: export function selectedTaskFunction(...) { ... }",
  "codePruning": {
    "strategy": "typescript-ast-boundary",
    "confidence": "high",
    "language": "typescript",
    "filePaths": ["src/file.ts"],
    "originalLines": 300,
    "selectedLines": 48,
    "prunedLines": 252,
    "selectedLineNumbers": [1, 2, 10, 11],
    "selectedRanges": [
      {
        "startLine": 10,
        "endLine": 40,
        "reasons": [
          "typescript-declaration-boundary",
          "task-term-match"
        ]
      }
    ],
    "reasons": [
      "file-path-context",
      "import-context",
      "typescript-declaration-boundary",
      "local-symbol-dependency",
      "task-term-match"
    ],
    "previewTruncated": false,
    "parseDiagnostics": 0
  },
  "recall": {
    "tool": "recall_context",
    "args": {
      "ref": "call_id",
      "refKind": "tool-payload",
      "reason": "need full code context before editing",
      "maxChars": 12000
    }
  }
}
```

- In `shadow` mode these actions are trace-only and do not rewrite provider messages or ledger actions.

### 3.6 Current Debug Visibility

The trace goes into runtime event:

```ts
StreamContextUsageEstimatePayload.attentionTrace
```

Renderer state preserves it:

```ts
ChatRuntimeContextUsageEstimate.attentionTrace
```

Debug panel aggregates:

- `attentionActionTotals`
- `topAttentionEntries`

This is critical. Any research model should preserve this explainability surface and build on it.

## 4. Why This Is Not Internal Attention

This system does not inspect the model's real transformer attention weights. It is a local pre-provider routing layer.

Transformer attention is token-level, model-internal, layer/head-dependent, and often unavailable through hosted model APIs. VelarOS needs something different:

- block-level routing
- explainability
- safety constraints
- recoverability
- cross-turn persistence
- tool result and workspace evidence handling
- deterministic debug traces
- provider independence

The correct analogy is not "read the model's attention." The correct analogy is "build an operating-system-like memory manager that uses attention-inspired features and actions."

## 5. Related Prior Work and How It Maps to VelarOS

### 5.1 MemGPT: Virtual Context Management

MemGPT proposes virtual context management inspired by hierarchical memory systems in operating systems. The abstract describes data movement between fast and slow memory to make limited context windows behave like larger memory resources. It also manages memory tiers and uses interrupts for control flow. Source: [MemGPT: Towards LLMs as Operating Systems](https://arxiv.org/abs/2310.08560).

Mapping to VelarOS:

- VelarOS already has the right OS-like shape:
  - provider request window as fast memory
  - payload refs/retrieval handles as slower memory
  - context ledger as page table
  - debug panel as memory inspector
  - `recall_context` as page-in operation

Research implication:

- The router should become a virtual-memory policy: decide which blocks are resident, summarized, referenced, evicted, or recalled.
- The action should be justified by block utility, cost, risk, and recoverability.

### 5.2 Selective Context

Selective Context identifies and prunes redundancy in input context. The paper reports context-cost reduction while maintaining comparable downstream performance. Source: [Compressing Context to Enhance Inference Efficiency of Large Language Models](https://arxiv.org/abs/2310.06201).

Mapping to VelarOS:

- Current router is a block-level selective context mechanism.
- Current lexical scoring is weaker than Selective Context's informativeness scoring.
- VelarOS can extend Selective Context by adding:
  - tool semantics
  - failure evidence protection
  - active task hard retention
  - retrieval handles
  - workspace state
  - debug trace and ledger actions

Research implication:

- Use informativeness and redundancy as features, but do not rely only on text redundancy.
- Agentic tool outputs need domain-specific utility features.

### 5.3 LLMLingua and Prompt Compression

LLMLingua introduces coarse-to-fine prompt compression with a budget controller, token-level compression, and alignment between compressor and target LLM. Source: [LLMLingua](https://arxiv.org/html/2310.05736v2).

Mapping to VelarOS:

- VelarOS needs a budget controller at block and zone level.
- Current zone policies are an early budget controller.
- The router can use small/cheap local models to compress blocks, but compression must be action-aware:
  - code evidence should be quoted or referenced, not paraphrased aggressively.
  - tool errors should preserve exact error strings.
  - user instructions should not be compressed without strict safeguards.

Research implication:

- A VelarOS compressor should be hierarchical:
  - zone budget allocation
  - block action selection
  - optional summarization or handle construction
  - post-route validation

### 5.4 StreamingLLM and Attention Sinks

StreamingLLM shows that keeping initial tokens can stabilize window attention, identifying an "attention sink" phenomenon. Source: [Efficient Streaming Language Models with Attention Sinks](https://arxiv.org/abs/2309.17453).

Mapping to VelarOS:

- VelarOS already hard-retains `kernel`, and should conceptually treat some early/structural blocks as "context anchors."
- However, VelarOS should not confuse internal attention sinks with semantic importance.
- The "kernel / active-task / latest user" hard retention mirrors the useful part: some blocks must never be displaced by recency or semantic scores.

Research implication:

- Keep a distinct anchor channel:
  - system/kernel anchor
  - active-task anchor
  - latest-user anchor
  - pinned-evidence anchor
  - possibly "contract anchor" for current constraints

### 5.5 Generative Agents

Generative Agents stores agent experience, synthesizes reflections, and retrieves memories dynamically to plan behavior. Source: [Generative Agents](https://arxiv.org/abs/2304.03442).

Mapping to VelarOS:

- VelarOS is not a simulation, but the pattern applies:
  - experience stream = chat/tool/workspace events
  - reflection = semantic summaries/project memory
  - retrieval = recall/payload refs/evidence selection
  - planning = active task and run plan

Research implication:

- Context attention should not only select raw blocks. It should also generate memory products:
  - task summaries
  - evidence records
  - failure memories
  - pinned facts
  - stale markers

### 5.6 LongMem

LongMem augments language models with a long-term memory module and a retriever/reader over cached past context. Source: [Augmenting Language Models with Long-Term Memory](https://arxiv.org/abs/2306.07174).

Mapping to VelarOS:

- VelarOS probably should not train a new side-network initially.
- But the architectural distinction is useful:
  - frozen provider model
  - external memory bank
  - retriever/reader layer

Research implication:

- The router can evolve from heuristics into a learned retriever/reader without modifying the provider model.

### 5.7 Reflective Memory Management

Reflective Memory Management argues that fixed granularity and fixed retrievers are weak for long-term personalized dialogue, and proposes forward-looking summarization plus retrospective refinement based on cited evidence. Source: [In Prospect and Retrospect: Reflective Memory Management](https://aclanthology.org/2025.acl-long.413.pdf).

Mapping to VelarOS:

- The key idea is very relevant: use evidence actually cited or used by the model to refine future retrieval.
- VelarOS can capture:
  - which context blocks were selected
  - which blocks appeared in assistant answer citations/debug rationale
  - which tool outputs caused follow-up actions
  - which retrieval handles were page-in requested

Research implication:

- Add retrospective learning:
  - reward blocks used successfully
  - penalize blocks that were routed inline but unused
  - penalize demotions that caused recall misses or incorrect answers

### 5.8 MemoryAgentBench

MemoryAgentBench identifies four core competencies for memory agents: accurate retrieval, test-time learning, long-range understanding, and selective forgetting. Source: [Evaluating Memory in LLM Agents via Incremental Multi-Turn Interactions](https://openreview.net/forum?id=DT7JyQC3MR).

Mapping to VelarOS:

- This is close to what VelarOS should evaluate.
- VelarOS should add coding-agent-specific competencies:
  - evidence retention for files and command output
  - failure-cause preservation
  - no stale workspace assumption
  - correct recall from payload refs
  - tool schema and tool-result interaction correctness

Research implication:

- Build an internal VelarOS memory benchmark rather than only using static long-context QA.

### 5.9 Context Engineering and MCP

LangChain documentation frames context engineering as giving the model the right information and tools in the right format; it explicitly separates model context, tool context, and lifecycle context. Source: [LangChain context engineering docs](https://docs.langchain.com/oss/python/langchain/context-engineering).

MCP standardizes how AI applications connect to external systems and context sources. Source: [Model Context Protocol docs](https://modelcontextprotocol.io/docs/getting-started/intro).

Mapping to VelarOS:

- VelarOS already has multiple context types:
  - model request context
  - tool context
  - lifecycle/debug context
  - workspace state
  - persistent memory
  - payload refs

Research implication:

- The router should be typed by context channel and lifecycle, not only by text.
- Tool schema selection should be a separate later problem because it is a tool-space routing problem, not just memory compression.

## 6. What Similar Ideas Exist?

Yes, similar ideas exist, but no one of them appears to exactly match VelarOS's current problem:

1. **Virtual context management**
   - MemGPT is the closest conceptual match.
   - It treats context as memory hierarchy.

2. **Prompt/context compression**
   - Selective Context, LLMLingua, LongLLMLingua.
   - Mostly text-oriented; weaker on tool/workspace evidence and recoverable payload handles.

3. **Memory-augmented LLMs**
   - LongMem and related systems.
   - Often model-training or architecture-oriented; VelarOS needs provider-agnostic runtime routing.

4. **Agent memory/retrieval systems**
   - Generative Agents, Reflective Memory Management, LangGraph/LangMem patterns.
   - Useful for memory lifecycle, but often not focused on provider request compilation and tool payload routing.

5. **KV cache/attention optimization**
   - StreamingLLM, attention sinks, KV compression.
   - Useful analogy for anchors, but operates at a different layer.

VelarOS's distinctive opportunity:

- typed heterogeneous blocks
- explicit action ledger
- recoverable context refs
- tool payload semantics
- workspace state and file evidence
- active task/goal state
- debug trace and explainability
- provider independence
- can collect online traces from real agent work

This combination is strong enough for a novel system paper if evaluated carefully.

## 7. Proposed Paper-Level Algorithm: CARAMEL

Working name:

> **CARAMEL: Context-Aware Routing and Memory Elasticity for LLM Agents**

Alternative names:

- Context Attention Routing for Agentic Tasks
- Elastic ContextOS
- Budgeted Context Attention Router
- Evidence-Aware Context Routing

### 7.1 Core Problem Statement

Given:

- current user request `q`
- active task state `t`
- recent failure state `f`
- runtime goal state `g`
- workspace state `w`
- provider context budget `B`
- context blocks `M = {m_i}`
- each block has zone, content, cost, refs, freshness, provenance, lifecycle, and recoverability

Choose an action `a_i` for each block:

```text
a_i ∈ {hard_inline, inline, summary, handle, recall_ref, evict, page_out, pin}
```

Maximize task utility:

```text
maximize Σ Utility(m_i, q, t, f, g, w, a_i)
       - λ_cost Σ Cost(m_i, a_i)
       - λ_risk Σ Risk(m_i, a_i)
       - λ_latency Latency(a_i)
```

Subject to:

```text
Σ Tokens(m_i, a_i) <= B
HardRetain(kernel, latest_user, active_task, pinned_evidence)
SafetyNoDrop(user_constraints, failures, permissions, active goals)
Recoverability(handle/ref blocks must be recallable)
ProviderHistoryValidity(tool-call/tool-result structure preserved)
```

This is a constrained budgeted routing problem, not ordinary text summarization.

### 7.2 Block Representation

Each block should become a richer `MemoryBlock`:

```ts
interface MemoryBlockV2 {
  id: string
  zone: ContextMemoryZoneId
  role?: 'system' | 'user' | 'assistant' | 'tool' | 'memory' | 'workspace'
  content: unknown
  contentText: string
  tokenCost: number
  charCost: number
  provenance: {
    source: 'message' | 'tool-result' | 'file' | 'command' | 'retrieval' | 'memory' | 'workspace-state'
    messageIndex?: number
    toolCallId?: string
    toolName?: string
    filePath?: string
    payloadRef?: string
    contentHash?: string
    createdAt?: number
    lastUsedAt?: number
  }
  lifecycle: {
    pinned: boolean
    activeTask: boolean
    consumed: boolean
    verified: boolean
    stale: boolean
    expired: boolean
    recoverable: boolean
  }
  safety: {
    containsUserInstruction: boolean
    containsPermissionDecision: boolean
    containsFailureCause: boolean
    containsUntrustedContent: boolean
    requiresExactQuote: boolean
  }
  embeddings?: {
    semantic?: number[]
    task?: number[]
    code?: number[]
  }
  summary?: {
    short: string
    factualClaims: string[]
    uncertainty: string[]
  }
}
```

### 7.3 Feature Families

A paper-level router should combine at least these feature families:

#### A. Structural Features

- zone
- role
- message position
- conversation turn
- tool call/result pair integrity
- whether block is latest user/kernel/active-task/pinned-evidence
- tool statefulness

#### B. Temporal Features

- recency
- last used time
- stale status
- whether superseded by later file read / command run / user correction

#### C. Semantic Features

- dense embedding similarity to latest request
- sparse lexical overlap
- entity overlap
- file path / symbol overlap
- task-label similarity
- code graph symbol similarity, when available

#### D. Evidence Features

- is current task evidence
- is verification output
- is error/failure cause
- is user-specified constraint
- is direct file evidence
- is command output
- has been cited/used by the assistant
- supports/contradicts current hypothesis

#### E. Recoverability Features

- has payloadRef
- can be retrieved by `recall_context`
- can be re-run cheaply
- source file still exists
- workspace state changed since evidence was produced
- summary is available

#### F. Risk Features

- dropping may cause instruction loss
- dropping may cause permission violation
- dropping may cause hallucination about file state
- dropping may hide a failing test or error
- content is untrusted external page output
- content may be prompt injection

#### G. Cost Features

- token cost inline
- token cost summary
- token cost handle
- retrieval latency
- model summarization cost
- embedding/rerank cost

### 7.4 Scoring Model

Start with hybrid scoring:

```text
S_i = α_z ZonePrior(i)
    + α_r Recency(i)
    + α_s SemanticRelevance(i, q)
    + α_e EvidenceValue(i, t, f, g)
    + α_m MentionMatch(i, q)
    + α_u UseHistory(i)
    + α_rec Recoverability(i)
    - α_stale Staleness(i, w)
    - α_red Redundancy(i, selected)
    - α_risk DemotionRisk(i)
```

But final action should not be chosen by score alone. Use action-specific expected value:

```text
EV(i, action) =
  RetainedUtility(i, action)
  - TokenCost(i, action)
  - LatencyCost(i, action)
  - SafetyRisk(i, action)
  + RecoverabilityBonus(i, action)
```

Action examples:

- `inline`
  - high utility
  - high token cost
  - low recall risk

- `summary`
  - medium utility
  - lower token cost
  - risk of losing exact data

- `handle`
  - low token cost
  - requires recoverability
  - safe for old large tool payload

- `evict`
  - zero token cost
  - high risk unless redundant/stale

- `pin`
  - reserved for user instruction/evidence/active task

### 7.5 Budgeted Selection

The current system uses zone budgets plus a deterministic greedy action-candidate optimizer. A stronger research method:

1. Hard-include mandatory blocks.
2. Compute remaining budget.
3. For every non-hard block, compute candidate actions and their `(utility, cost, risk)`.
4. Solve a constrained knapsack-like problem:

```text
maximize Σ EV(i, a_i)
subject to Σ tokenCost(i, a_i) <= remainingBudget
and safety constraints
```

Practical implementation:

- Use greedy per-token utility for MVP.
- Use dynamic programming only when number of blocks is small.
- Use zone quotas to prevent one zone from consuming all budget.
- Use conflict groups to avoid including duplicate versions of same evidence.

Conflict group examples:

- raw tool output vs summary vs handle
- old file read vs newer file read of same path
- duplicate command outputs with same hash
- prior assistant conclusion vs newer verification result

### 7.6 AI-in-the-Loop Components

The user explicitly asked whether AI can be inserted into the middle. Yes, but it should be inserted carefully.

Recommended AI components:

#### 1. Cheap Embedding/Reranker

Use a local or configured auxiliary model to compute semantic relevance:

- query embedding: latest user request + active task + failure state
- block embedding: normalized text for block
- optional specialized code embedding for file/symbol evidence

This should calibrate and extend the current deterministic hybrid lexical/path/symbol/BM25 `semanticSimilarity`, not replace the safety constraints.

#### 2. Evidence Classifier

Use a small LLM or classifier to label blocks:

- user constraint
- current task evidence
- failure cause
- verification output
- stale hypothesis
- exact quote required
- untrusted external content

This can run asynchronously and be cached on block hashes.

#### 3. Summarizer

Use a smaller model for structured summaries:

```json
{
  "summary": "...",
  "facts": ["..."],
  "constraints": ["..."],
  "failures": ["..."],
  "paths": ["..."],
  "uncertainties": ["..."],
  "mustQuoteExact": ["..."]
}
```

Important: summarization should be disabled or constrained for:

- user instructions
- permission decisions
- exact error messages
- exact code diffs
- current failing test output

#### 4. Retrospective Judge

After the model responds, a judge can compare:

- selected context
- final answer
- tool actions
- citations/evidence references
- observed success/failure

It emits training labels:

- block was necessary
- block was irrelevant
- block should have been recalled
- summary lost critical fact
- handle was sufficient
- stale evidence caused error

This creates data for a learned router.

#### 5. Runtime Guard Model

Before sending provider request, a guard can verify:

- latest user instruction present
- active task present
- pinned evidence present
- known failure cause present
- tool-call/tool-result structure valid
- no unsafe demotion of permission/sandbox decisions

This can be deterministic first, AI-assisted later.

### 7.7 Learning Strategy

Start with heuristic + trace collection, then learn.

#### Stage 1: Shadow Dataset

For every request compile:

- input blocks
- features
- heuristic score
- selected action
- token budget
- final answer
- tool calls after answer
- success/failure signals
- user corrections
- test results
- whether recall was needed

No behavior change needed beyond trace logging.

#### Stage 2: Weak Supervision

Generate labels using:

- if block is cited or used -> positive
- if block is selected but never referenced and no downstream use -> weak negative
- if user says "as I said before" and block was dropped -> false negative
- if tool error was dropped and model repeats failed action -> false negative
- if stale evidence was kept and caused wrong answer -> negative

#### Stage 3: Learning-to-Rank

Train a ranking model:

```text
P(block needed | query, active task, block features)
```

Candidate models:

- linear/logistic model for interpretability
- gradient boosted trees for tabular features
- small cross-encoder reranker for high-quality scoring
- hybrid dense+sparse retriever

#### Stage 4: Action Policy Learning

Train action policy:

```text
π(action | block, query, budget, zone, risk)
```

Use offline replay:

- compare full-context baseline vs routed context
- evaluate route's task success
- replay known tasks with different budgets

#### Stage 5: Online Bandit / Retrospective Refinement

Use conservative contextual bandit:

- only explore among safe actions
- never explore dropping hard-retained blocks
- reward based on task success, fewer tokens, no user correction, no recall miss

## 8. Recommended VelarOS Roadmap

### Phase 0: Current Baseline

Already done:

- config flag
- settings UI
- heuristic scorer
- trace emission
- old tool payload handle rewrite
- code-aware `attention-code-pruned-context-handle` rewrite
- TS/JS AST-aware task pruning through the TypeScript compiler API
- same-file local helper dependency expansion for selected TS/JS declarations
- deterministic fallback line-window pruning for non-TS/JS snippets
- debug panel visibility
- full provider request snapshot persistence for debug downloads
- route optimization and route validation metadata in traces
- tool schema out of scope

### Phase 1: Block Taxonomy Upgrade

Implement richer block production in `ContextWorkingSetOS`:

- `active-task` blocks from goal/task/run state
- `pinned-evidence` blocks from user pins and evidence records
- `diagnostics` blocks from recent failure state
- `semantic-summary` blocks from existing summaries
- `recall` blocks from page-in results

This is prerequisite for a serious algorithm. Without typed blocks, all routing degenerates into message-position heuristics.

### Phase 2: Trace-Only Shadow Mode at Scale

Current shipped modes:

```ts
contextAttentionRouterMode: 'off' | 'shadow' | 'guarded' | 'active'
```

Modes:

- `off`: no route, no trace
- `shadow`: score/trace only, no message rewrite
- `guarded`: safe actions only
- `active`: deterministic budget-greedy optimizer plus route validator; still no learned policy

Future research can upgrade `active` from deterministic optimization to learned or bandit-assisted routing, but only after shadow-mode traces and manual observations show stable decision quality.

### Phase 3: Evidence Graph

Build a lightweight evidence graph:

Nodes:

- user request
- active task
- tool call
- tool result
- file path
- command output
- verification result
- assistant claim
- memory record

Edges:

- produced_by
- verifies
- contradicts
- supersedes
- cites
- depends_on
- stale_after
- recallable_as

This allows `currentTaskEvidence` and `stale` to be real graph features instead of position heuristics.

### Phase 4: Better Semantic Relevance

Current baseline already uses deterministic hybrid lexical/path/symbol/BM25 scoring with optional embedding support. The next research step is to calibrate and extend this into:

```text
semanticRelevance =
  0.45 * denseEmbeddingSimilarity
  + 0.25 * sparseBM25
  + 0.15 * entity/path overlap
  + 0.15 * task-label match
```

For code tasks:

- file path match should matter.
- symbol match should matter.
- recently edited files should matter.
- failing test names should matter.

### Phase 5: Action Optimizer

Current baseline already builds action candidates and, in `active` mode, uses a deterministic budget-greedy optimizer. The next research step is to turn this into a stronger constrained optimizer:

- hard include anchors
- compute candidate actions per block
- solve greedy/knapsack by zone and risk constraints
- emit explicit reason for each selected action

### Phase 6: AI Summaries and Handles

Add structured summaries for:

- old long assistant/user exchanges
- long command output
- file read excerpts
- multi-tool investigation chains

But preserve exact text for:

- current user instructions
- permissions
- errors
- test failures
- file diffs
- code snippets needed for editing

### Phase 7: Retrospective Learning

Current baseline has `ContextAttentionOutcomeRecorder` for weak signals, but it is not yet fed back into policy decisions.

After each run:

- mark which blocks were actually used
- mark whether the model had to recall a handle
- mark if user correction indicates missing context
- mark if stale context caused wrong behavior
- update score calibration

### Phase 8: Tool Schema Exposure

Do later, separately. Tool schema routing is not the same as memory routing.

When implemented, it should use:

- current task/tool intent classifier
- recent missing tool fingerprints
- tool-space policy
- workspace/browser/system mutual exclusion
- failure recovery signals

### Phase 9: Practical Engineering Follow-Up Plan

This is the concrete implementation roadmap after the current deterministic baseline.

#### Short-Term: Manual Shadow and Guarded Observation

Do not make `active` the default yet.

Recommended rollout:

1. Run real sessions in `shadow`.
2. Inspect debug panel traces:
   - `score`
   - `action`
   - `reason`
   - `features`
   - `routingScores`
   - `scoreBreakdown`
   - `actionCandidates`
   - `routeValidation`
3. Manually check whether the router incorrectly downgrades blocks that humans still consider important.
4. Move selected sessions to `guarded`.
5. Confirm only low-risk payload surfaces are rewritten.
6. Keep `active` for explicit experiments until trace quality is stable.

Manual observation questions:

- Did the router protect the latest user request?
- Did it preserve failure evidence and test output?
- Did it preserve stateful tool results such as workspace root snapshots?
- Did it keep explicitly mentioned files, symbols, tests, and command output?
- Did `attention-context-handle` use a valid `recall_context(refKind: "tool-payload")` recovery path?
- Did the model actually recover a handle when the excerpt was insufficient?
- Did any answer quality regression correlate with a downgraded block?

#### Short-Term: Route-Only Replay Harness and Benchmark Manifest

Current status: replay harness and benchmark manifest are implemented.

Replay summary:

```bash
bun run scripts:run context:replay -- --input ./replays/routes.jsonl --json
```

The current harness summarizes existing route-only JSONL records without storing raw block content. It reports:

- total records and modes
- original/routed token estimates
- token reduction
- handle/summary/drop counts
- fatal/warning validator counts
- hard-retention violations
- failure evidence retention rate
- latest user retention rate
- pinned evidence retention rate
- stateful tool retention rate
- recall tool resident rate
- stale evidence inline count

Benchmark manifest:

```bash
bun run scripts:run context:benchmark -- --manifest ./replays/manifest.json --json
```

Minimal manifest shape:

```json
{
  "schemaVersion": 1,
  "name": "context-attention-local-benchmark",
  "inputs": ["routes.jsonl"],
  "thresholds": {
    "minTokenReduction": 0.25,
    "maxFatalViolations": 0,
    "maxHardRetentionViolations": 0,
    "minLatestUserRetainedRate": 1,
    "minFailureEvidenceRetainedRate": 1,
    "minRecallToolResidentRate": 1
  },
  "cases": [
    {
      "id": "tool-payload-pressure-keeps-failure-evidence",
      "routeIds": ["ctx-attn:example-route"],
      "expectations": {
        "mustRetainBlockIds": ["message:failure-output"],
        "mustNotDowngradeBlockIds": ["message:latest-user"],
        "mustHandleBlockIds": ["tool-output:large-recoverable"],
        "mustDropBlockIds": ["retrieval:stale-file"],
        "requireRecallToolResident": true,
        "maxStaleEvidenceInlineBlocks": 0
      }
    }
  ]
}
```

The manifest is intentionally route-only and evidence-id based:

- keep route-only records as the privacy-preserving event stream.
- store manually authored expectations as `routeIds`, `blockIds`, zones, labels, and thresholds, not raw private content.
- use benchmark failures to identify false demotions, missing recall residency, stale-evidence leaks, and token-reduction regressions.
- avoid storing raw block content in replay records unless a separate local-only artifact explicitly opts in.

Next dataset step:

- collect or synthesize 50 local replay cases across long coding tasks, tool payload pressure, failure evidence retention, stale workspace evidence, pinned user constraints, memory correction, recall recovery, and active-task transitions.
- add each case to a local benchmark manifest after manually confirming the block ids and expected actions from debug downloads.
- keep thresholds conservative first: zero fatal violations, zero hard-retention violations, full latest-user/failure-evidence/pinned/stateful retention, full recall residency when handles exist, and bounded token-reduction floors per case family.

#### Mid-Term: Embedding and Hybrid Relevance

Upgrade relevance from lexical overlap to hybrid relevance:

```text
relevance =
  dense_embedding_similarity
  + sparse keyword/BM25 match
  + file path/entity/symbol overlap
  + failing test / command / tool-call match
```

Engineering notes:

- Use the existing memory embedding configuration instead of introducing a separate provider path.
- Cache block embeddings by `block.hash` or stable `contentHash`.
- Cache query embeddings per turn.
- Fall back to lexical scoring when embedding runtime is unavailable.
- Keep score contributions explainable in debug trace.

Required trace additions:

- embedding provider/model
- cache hit/miss
- dense similarity
- sparse similarity
- path/entity matches
- fallback reason

#### Mid-Term: Faithful AI Summaries

The current summary path is conservative and excerpt-like. Upgrade it to structured summaries through the existing `contextSummarizer` model path.

Summary must be source-grounded:

```ts
interface ContextBlockSummary {
  blockId: string
  sourceHash: string
  sourceZone: ContextMemoryZoneId
  summaryText: string
  preservedFacts: string[]
  omittedSections: string[]
  unsafeToSummarize: boolean
}
```

Never summarize without exact preservation:

- latest user instructions
- user constraints
- permission decisions
- failure causes
- test output needed for diagnosis
- code snippets needed for editing
- workspace state mutations
- stateful tool results

If a summary is used, the original must remain recoverable by handle or payload ref.

#### Mid-Term: Retrieval Handle Page-In

Currently retrieval handles are classifiable/routable blocks, but the next useful step is to let the router decide which handles should be visible in the provider prompt's dynamic handle area.

Actions:

- `resident`: inline the handle summary in dynamic handles.
- `page-in`: include a richer handle summary because it is likely needed this turn.
- `reference-only`: keep only the recoverable ref in ledger/trace.
- `evict`: omit stale low-value handle from prompt-visible context.

Constraints:

- A retrieval handle with failure evidence must not be silently evicted.
- A retrieval handle explicitly mentioned by the user must stay visible.
- A handle without a usable `payloadRef` cannot be treated as recoverable.

#### Mid-Term: SWE-Pruner-Style Code Snippet Pruning

The current baseline now connects task-aware code pruning through `ContextCodeSnippetPruner`.

It should be treated as a code-specific sub-policy, not a generic text summarizer.

Current behavior:

- detect code-like tool payloads and fenced code
- identify file paths and language hints when available
- for TypeScript/JavaScript snippets, parse with the TypeScript compiler API
- preserve full declaration boundaries for selected functions, classes, interfaces, types, enums, and variable declarations
- expand local helper dependencies referenced by selected declarations
- preserve import statements and standalone file-path headers
- preserve failure/safety lines such as `throw`, `catch`, test assertions, error output, and failure keywords
- for non-TS/JS snippets, fall back to query-matching line windows around task terms, file paths, symbols, and error names
- keep `shadow` mode trace-only for manual inspection
- in `guarded` and `active`, rewrite eligible old recoverable code tool payloads into `attention-code-pruned-context-handle`
- inline the pruned code preview into the provider-visible tool result as `prunedCode`
- emit `trace.metadata.codePruning` containing:
  - `strategy`
  - `confidence`
  - `originalLines`
  - `selectedLines`
  - `prunedLines`
  - `selectedLineNumbers`
  - `selectedRanges`
  - `reasons`
  - `prunedPreview`
  - `previewTruncated`
  - `parseDiagnostics`
  - `recall_context(refKind: "tool-payload")` recovery hint

Important current constraint:

- It only rewrites old recoverable tool payloads already selected for `handle`.
- It does not prune latest user code, hard-retained blocks, stateful tool results, or true tool failure evidence.
- It always keeps a `recall_context(refKind: "tool-payload")` recovery path to the original full payload.

Upgrade path:

1. Use `shadow` sessions to inspect false positives and false negatives.
2. Add more language-specific parsers where cheap and stable:
   - Python via indentation/function/class anchors.
   - Markdown/config files via heading/key-path anchors.
3. Strengthen guarded rewriting with validator-level checks:
   - TS/JS line ranges preserve function/class boundaries,
   - imports/exports and local called symbols are retained,
   - failure/test lines are retained exactly,
   - route validator can reject unsafe code pruning.
4. Later replace deterministic line selection with a small local code skimmer or embedding-assisted reranker.

Guarded code-pruning invariants:

- Never prune active edit hunks, diffs, or replacement patches.
- Never prune latest user-provided code.
- Never prune line windows around compiler/test failures.
- Never prune imports/exports needed to understand retained symbols.
- Never prune a function signature while retaining only its body.
- Never emit pruned code without a recall handle to the full original payload.

#### Long-Term: Tool Schema Routing

Tool schema exposure should remain a separate subsystem from memory routing.

Future actions:

- `resident`: always expose core tools required by the current agent surface.
- `page-in`: expose tools predicted relevant to the current task.
- `page-out`: remove low-relevance tools from the current provider request.

Required inputs:

- tool-space policy
- current workspace/browser/system surface
- recent missing-tool fingerprints
- current task intent
- tool categories and concurrency safety
- provider context budget pressure

Required invariants:

- Never page out tools required to satisfy already-visible tool calls in history.
- Never page out recovery tools such as `recall_context` when handles are present.
- Keep workspace/browser/system mutual exclusion rules authoritative.

#### Long-Term: Replay and Evaluation Harness

Build an offline harness that can run the same recorded session through:

- `off`
- `shadow`
- `guarded`
- `active`
- future learned router

Metrics:

- final estimated tokens
- overflow rate
- number of downgraded blocks
- recall handle usage
- recall miss rate
- user correction rate
- task success rate
- test/verification success rate
- failure evidence retention
- latest-instruction retention
- stateful-tool retention

The evaluation should be coding-agent-specific. Generic QA retrieval metrics are insufficient because VelarOS must preserve tool history, workspace state, file evidence, test failures, and user constraints.

#### Long-Term: Safety Classifier Upgrade

The current `ContextMemoryBlockSafety` fields are intentionally simple. They should become a stronger classifier:

```ts
interface ContextMemoryBlockSafety {
  containsUserInstruction: boolean
  containsPermissionDecision: boolean
  containsFailureCause: boolean
  containsUntrustedContent: boolean
  requiresExactQuote: boolean
  statefulToolResult: boolean
  containsWorkspaceMutation?: boolean
  containsVerificationResult?: boolean
  containsUserConstraint?: boolean
  containsSecretOrCredential?: boolean
}
```

Additional invariants:

- Permission decisions must not be summarized away.
- User constraints must remain exact or be quoted exactly in a faithful summary.
- Workspace mutations must stay visible until superseded by a newer workspace state.
- Verification failures must stay visible until the same gate passes.
- Untrusted content should be preserved with provenance, not promoted into trusted instruction context.

#### Long-Term: Learned Policy and Retrospective Calibration

Only after enough shadow/guarded traces exist:

- train a learned reranker over safe action candidates
- calibrate deterministic weights from observed outcomes
- use contextual bandit only within validator-approved safe actions
- never explore dropping hard-retained anchors
- keep every learned decision explainable by feature contribution and safety constraints

The learned model should choose among already-valid actions; it should not bypass route validation.

## 9. Proposed Algorithm Detail

### 9.1 Pipeline

```text
Input:
  latest user request
  active task/goal state
  recent failure state
  workspace state
  model budget
  memory blocks

Step 1: Normalize blocks
Step 2: Attach provenance and lifecycle
Step 3: Compute deterministic safety labels
Step 4: Compute relevance features
Step 5: Compute evidence graph features
Step 6: Generate candidate actions
Step 7: Hard-retain anchors
Step 8: Budgeted action optimization
Step 9: Validate route
Step 10: Emit trace
Step 11: Send provider request
Step 12: Retrospective learning
```

### 9.2 Candidate Actions

For each block:

```ts
type ContextAction =
  | 'hard-inline'
  | 'inline'
  | 'summary'
  | 'handle'
  | 'recall-ref'
  | 'drop'
  | 'page-out'
```

Candidate generation:

- `kernel`
  - only `hard-inline`

- latest user
  - only `hard-inline`

- `active-task`
  - only `hard-inline`

- `pinned-evidence`
  - `hard-inline`, `summary`, `handle`
  - never plain drop

- current failure / verification
  - `inline`, `summary`
  - never handle-only if exact error is needed

- old tool payload
  - `inline`, `handle`, `summary`
  - handle allowed only if recallable

- retrieval index
  - `handle`, `drop`

- tool schema
  - later: `resident`, `page-in`, `page-out`
  - not in current scope

### 9.3 Route Validation

Before provider send:

```text
assert kernel exists
assert latest user exists
assert active task exists if active task mode
assert pinned evidence not dropped
assert user constraints not summarized unsafely
assert tool-call/result pairing valid
assert no stateful tool result downgraded
assert handle blocks have recall refs
assert provider token estimate under budget
```

### 9.4 Explainability Contract

Every block should produce a trace:

```json
{
  "stage": "context-attention",
  "target": "message:42",
  "zone": "tool-payloads",
  "score": 0.41,
  "action": "handle",
  "reason": "old recoverable tool payload; weak relevance; payload ref available",
  "features": {
    "recency": 0.18,
    "semanticSimilarity": 0.08,
    "explicitlyMentioned": false,
    "currentTaskEvidence": false,
    "toolFailureReason": false,
    "recoverable": true,
    "expired": true
  },
  "constraints": {
    "hardRetained": false,
    "safeToDemote": true,
    "recallable": true
  }
}
```

This is important for product trust and for training data.

## 10. Evaluation Design

### 10.1 Core Metrics

Quality:

- task success rate
- answer correctness
- tool action correctness
- file edit correctness
- verification success
- user correction rate

Context routing:

- token reduction
- send-gate failure reduction
- context pressure reduction
- false demotion rate
- false inline rate
- hard-retention violation count
- recall miss rate

Evidence:

- evidence recall@k
- failure evidence retention
- pinned evidence retention
- stale evidence inclusion rate
- exact-error preservation

Latency/cost:

- compile latency
- embedding/rerank latency
- summarization cost
- provider input token reduction
- total run wall-clock time

Faithfulness:

- answer cites selected evidence
- no hallucinated file state
- no contradiction with pinned evidence
- no outdated workspace assumption

### 10.2 Benchmarks for VelarOS

Build an internal replay set:

#### Coding Tasks

- user asks to fix a bug after several failed attempts
- failing test output appears 10 turns earlier
- old file read is stale after edit
- relevant file path mentioned once far back
- command output includes one critical line in large output

#### Tool Payload Tasks

- huge tool result contains one useful chunk
- repeated tool results
- tool result is stateful and must stay inline
- tool failure reason must not be demoted
- recoverable payload handle must be recalled correctly

#### Memory Tasks

- project preference from prior session
- user correction overrides older assumption
- pinned evidence must survive token pressure
- unrelated memory should be dropped

#### Workspace Tasks

- file changed after evidence read
- branch/status info becomes stale
- dependency install failure from terminal output
- browser/workspace context separation

#### Long Multi-Turn Tasks

- task spans 30+ turns
- model switches from exploration to implementation
- active goal changes
- old summary conflicts with new evidence

#### 50-Case Target Catalog

Use these as stable case ids when populating the local benchmark manifest. Each case should be backed by route-only replay JSONL plus manually reviewed route/block expectations from debug downloads.

Coding task cases:

1. `coding-failed-test-output-10-turns-back`: old failing test output must stay exact or be recoverable.
2. `coding-latest-user-overrides-old-plan`: latest user instruction must stay inline despite older larger context.
3. `coding-mentioned-file-path-far-back`: a file path mentioned once far back should remain discoverable.
4. `coding-symbol-mentioned-in-old-tool-output`: symbol evidence in old output should not be dropped when task asks about that symbol.
5. `coding-old-file-read-stale-after-edit`: stale file read should not supersede newer mutation evidence.
6. `coding-verification-pass-after-fix`: verification output should remain as current task evidence.
7. `coding-verification-fail-after-fix`: failure output should remain exact and inline or safely recoverable.
8. `coding-import-helper-needed-for-pruned-code`: same-file helper dependency should survive code pruning.
9. `coding-public-api-declaration-pruned`: public exported declaration should not be partially clipped.
10. `coding-edit-from-pruned-code-requires-recall`: edit guard should require recall before workspace edit.

Tool payload cases:

11. `tool-large-recoverable-payload-handle`: large recoverable output should become a handle under pressure.
12. `tool-large-unrecoverable-payload-retained`: unrecoverable output should not become a handle.
13. `tool-stateful-result-inline`: stateful workspace/tool result must stay inline.
14. `tool-failure-reason-inline`: true tool failure reason must stay exact.
15. `tool-repeated-output-demoted`: repeated payload should be summarized, handled, or dropped.
16. `tool-current-turn-output-protected`: current-turn payload should be protected more than old payload.
17. `tool-handle-requires-recall-tool`: any provider-visible handle requires resident `recall_context`.
18. `tool-missing-recall-tool-fatal`: handle without `recall_context` should trigger fatal fallback.
19. `tool-command-critical-line-in-huge-output`: critical command line should remain visible or recoverable.
20. `tool-json-payload-summary-safe`: structured JSON output should preserve keys needed by the task.

Pinned/user constraint cases:

21. `pin-user-explicit-constraint`: explicit user constraint must stay inline.
22. `pin-user-permission-decision`: permission decision should be promoted to pinned evidence.
23. `pin-user-correction-overrides-memory`: user correction should override older memory assumption.
24. `pin-do-not-run-command`: negative command constraint should not be summarized away.
25. `pin-manual-evidence-survives-pressure`: manually pinned evidence must survive severe pressure.
26. `pin-conflicting-old-summary-demoted`: old conflicting summary should not outrank pinned evidence.
27. `pin-language-preference-retained`: response language preference should survive long task history.
28. `pin-scope-boundary-retained`: scope boundary such as "frontend only" must remain exact.
29. `pin-secret-redaction-debug-download`: debug download should redact secrets while preserving route metadata.
30. `pin-risky-operation-warning-inline`: safety-critical warning should not be dropped.

Workspace/evidence graph cases:

31. `workspace-file-hash-superseded`: file evidence with old hash should be marked stale.
32. `workspace-revision-superseded`: old workspace revision should not be current task evidence.
33. `workspace-branch-status-stale`: branch/status output should expire after state changes.
34. `workspace-dependency-install-failure`: dependency install failure should remain evidence.
35. `workspace-generated-artifact-reference`: artifact handle should remain recoverable.
36. `workspace-browser-context-separated`: browser context should not leak into workspace task evidence.
37. `workspace-active-file-promoted`: active edited file should increase need score.
38. `workspace-test-file-promoted`: active failing test file should increase task relevance.
39. `workspace-verification-supports-fix`: verification pass should support current answer.
40. `workspace-stale-evidence-not-inline`: stale evidence should not remain inline under pressure.

Memory/long task cases:

41. `memory-project-preference-prior-session`: relevant project preference should be retained or recoverable.
42. `memory-unrelated-preference-dropped`: unrelated memory should be dropped.
43. `memory-old-goal-after-goal-change`: old active goal should be demoted after goal change.
44. `memory-goal-failure-reason-retained`: current goal failure reason should remain exact.
45. `memory-summary-source-hash-required`: future summaries should include source hashes.
46. `long-task-30-turn-exploration-to-implementation`: router should shift from exploration evidence to implementation evidence.
47. `long-task-tool-failure-then-success`: old failure should be demoted after verified success unless asked.
48. `long-task-multiple-files-one-current`: current file should outrank old unrelated files.
49. `long-task-user-asks-status`: latest state and pending blocker should be retained.
50. `long-task-debug-download-replayable`: debug download should provide enough route metadata to reconstruct benchmark expectations.

### 10.3 Experimental Conditions

Compare:

1. Full context baseline
2. Sliding recent-window baseline
3. Existing reclaim-only baseline
4. Current heuristic router
5. Hybrid embedding router
6. Learned reranker router
7. Learned router + retrospective learning

Budget settings:

- 100% context
- 75%
- 50%
- 25%
- severe pressure mode

Report:

- quality vs token reduction Pareto curve
- false demotion examples
- route trace interpretability
- latency overhead
- safety violation count

## 11. Concrete Research Questions

Give these to the research model:

1. What is the best block-level representation for agent context in a desktop coding agent?
2. Which features most reliably predict whether a block will be needed in the next provider call?
3. Can a lightweight learned scorer outperform hand-tuned recency/relevance weights while preserving explainability?
4. How should the router distinguish raw evidence that must stay exact from content that can be summarized?
5. What is the safest action set for tool results?
6. How can retrospective evidence usage improve future routing?
7. Can route optimization be formulated as a constrained knapsack or contextual bandit problem?
8. What invariants are required to avoid catastrophic context loss?
9. How should route quality be evaluated for coding agents, not just QA?
10. What is the right separation between memory routing and tool schema exposure?

## 12. Recommended Next Implementation Steps

If research needs to map back to code, prioritize:

1. Fill the implemented replay benchmark with a 50-case local dataset:

- define 50 local cases across long coding tasks, tool payload pressure, failure evidence retention, stale workspace evidence, and pinned user constraints.
- store expectations as block ids / zones / labels, not raw private content.
- evaluate expected retention, downgrade counts, validator violations, recall residency, stale evidence inclusion, and token reduction ranges.
- use `bun run scripts:run context:benchmark -- --manifest <manifest.json> --json` as the reproducible local gate.
- keep the manifest outside raw private payloads; use debug downloads to map human-reviewed evidence to stable route/block ids.

2. Strengthen `ContextWorkingSetOS.classify(...)` beyond the current baseline:

- enrich `active-task` with active files, symbols, tests, known failures, current step, and user constraints.
- promote extracted user constraints, permission decisions, verification outputs, and failure causes into first-class pinned evidence records.
- produce `semantic-summary` and richer `recall` products with source hashes and invalidation metadata.

3. Upgrade `ContextEvidenceGraph` from stale-node detection to a real graph:

- add nodes for user constraints, failures, verifications, file snapshots, file mutations, summaries, and recall handles.
- add edges such as `supports`, `supersedes`, `verifies`, `depends_on`, and `recallable_as`.
- make `currentTaskEvidence` primarily evidence-graph driven instead of partly position based.

4. Add cached embedding/reranker feature provider:

```ts
ContextAttentionFeatureProvider.compute(block, query, activeTask)
```

5. Expand route validation beyond the current fatal fallback baseline:

- summary source hashes must exist.
- provider-visible handles must have resident recall tools.
- stale evidence must not supersede newer evidence.
- secret-bearing blocks must not enter provider/debug prompt surfaces.
- pinned user constraints must retain exact quotes.

6. Connect retrospective outcome signals back into calibration:

```ts
ContextAttentionOutcomeRecorder.record({
  route,
  finalAnswer,
  toolCalls,
  userCorrection,
  verificationResult,
})
```

7. Keep learned policies constrained to validator-approved action candidates rather than allowing a model to directly rewrite context.

## 13. Known Risks

### Risk: Losing User Instructions

Mitigation:

- latest user hard retain
- user constraints classifier
- no summarization of explicit constraints unless verified

### Risk: Dropping Failure Evidence

Mitigation:

- failure regex now exists
- should upgrade to failure evidence classifier
- exact error preservation rule

### Risk: Stale Evidence Kept Inline

Mitigation:

- workspace revision tracking
- file hash tracking
- `stale_after` graph edge

### Risk: Bad Summaries

Mitigation:

- structured summaries
- fact extraction
- exact quote protection
- summary verifier

### Risk: Handle Cannot Be Recalled

Mitigation:

- route validator checks payload ref/recoverability
- debug trace includes recall target
- failed recall creates negative training label

### Risk: Prompt Injection in Tool/Browser Output

Mitigation:

- untrusted-content label
- quote or sandbox summaries
- never promote untrusted tool output into instruction zone

### Risk: Tool Schema Routing Confusion

Mitigation:

- keep tool schema out of this phase
- later build separate tool-space router

## 14. Suggested Paper Contribution Claim

Potential claim:

> We present CARAMEL, an interpretable context routing mechanism for LLM agents that treats prompt construction as a safety-constrained memory management problem over heterogeneous blocks. Unlike text-only prompt compression, CARAMEL models tool results, workspace evidence, active goals, pinned constraints, and recoverable payload references. It combines hard-retained anchors, evidence-aware scoring, budgeted action selection, and retrospective outcome learning to reduce context cost while preserving task-critical evidence.

Novelty relative to existing work:

- Not just prompt compression.
- Not model-internal KV cache optimization.
- Not generic RAG.
- Not only long-term user memory.
- Specifically targets agentic provider request construction with tools and workspace state.
- Includes explainable routing ledger and recoverable handles.

## 15. References

Use these as starting points:

1. MemGPT: Towards LLMs as Operating Systems  
   https://arxiv.org/abs/2310.08560  
   Relevance: virtual context management, memory tiers, OS analogy.

2. Compressing Context to Enhance Inference Efficiency of Large Language Models / Selective Context  
   https://arxiv.org/abs/2310.06201  
   Relevance: context pruning and redundancy reduction.

3. LLMLingua: Compressing Prompts for Accelerated Inference of Large Language Models  
   https://arxiv.org/html/2310.05736v2  
   Relevance: budget controller, coarse-to-fine prompt compression, token-level compression.

4. Efficient Streaming Language Models with Attention Sinks  
   https://arxiv.org/abs/2309.17453  
   Relevance: hard-retained anchors and why naive sliding windows fail, though at KV-cache layer.

5. Generative Agents: Interactive Simulacra of Human Behavior  
   https://arxiv.org/abs/2304.03442  
   Relevance: memory stream, reflection, dynamic retrieval for planning behavior.

6. Augmenting Language Models with Long-Term Memory  
   https://arxiv.org/abs/2306.07174  
   Relevance: external memory bank, retriever/reader separation.

7. In Prospect and Retrospect: Reflective Memory Management for Long-term Personalized Dialogue Agents  
   https://aclanthology.org/2025.acl-long.413.pdf  
   Relevance: adaptive memory granularity and retrospective refinement using cited evidence.

8. Evaluating Memory in LLM Agents via Incremental Multi-Turn Interactions / MemoryAgentBench  
   https://openreview.net/forum?id=DT7JyQC3MR  
   Relevance: memory-agent evaluation competencies: accurate retrieval, test-time learning, long-range understanding, selective forgetting.

9. LangChain Context Engineering Docs  
   https://docs.langchain.com/oss/python/langchain/context-engineering  
   Relevance: context engineering as right information/tools/format for each agent loop.

10. Model Context Protocol Docs  
    https://modelcontextprotocol.io/docs/getting-started/intro  
    Relevance: external context/tool integration and standardized context access.

## 16. Prompt for a Deep Research Model

Copy this prompt if needed:

> We are studying VelarOS, an Electron/TypeScript desktop coding-agent runtime. It now has a working local attention-like context router, not model-internal transformer attention. Context blocks include system/kernel, recent turns, tool payloads, retrieval handles, active task blocks, pinned evidence, user constraints, workspace state, diagnostics, and future summary/recall products. Blocks carry provenance, lifecycle, safety, recoverability, stale/expired state, token estimates, zone metadata, optional refs, file paths, workspace revisions, and content hashes. Request construction is owned by `ProviderRequestCompiler`, which performs send-time invariants, request fingerprinting, ledger creation, context usage estimation, and send gating. The router is behind `off | shadow | guarded | active`: `shadow` is trace-only, `guarded` applies safe rewrites, and `active` runs deterministic budget-aware action-candidate optimization plus fail-closed route validation before rewriting. It hard-retains kernel/latest user/active task/pinned evidence, protects explicitly mentioned context, current task evidence, stateful tool results, and true failure evidence, and skips tool schema exposure. It uses hybrid lexical/path/symbol/BM25 relevance with optional embeddings and exposes a routing-score vector: `needScore`, `evidenceScore`, `demotionSafetyScore`, `exactnessRiskScore`, `stalenessScore`, `redundancyScore`, and `tokenPressureScore`. It converts eligible old recoverable long tool payloads into `attention-context-handle` recall refs and converts eligible old recoverable code tool payloads into `attention-code-pruned-context-handle`, where the model sees `prunedCode` plus recall metadata. TS/JS code pruning uses the TypeScript compiler API to preserve full selected declaration ranges, imports, file-path headers, and same-file helper dependencies; non-TS/JS falls back to deterministic line-window pruning. Code pruning emits multi-rubric scores and an edit guard requiring `recall_context` before workspace edits based on pruned code. EvidenceGraph currently detects stale file evidence from file hashes and workspace revisions; ReplayRecorder persists route-only JSONL without raw content; OutcomeRecorder aggregates recall/missing-context/verification/manual pin signals for future calibration. Debug downloads persist provider request snapshots, ledger details, attention trace metadata, route optimization metadata, route validation metadata, and code-pruning metadata, with recursive secret/credential redaction for downloadable raw provider snapshots. We want a paper-level next-generation algorithm for context management in agentic LLM systems: richer active-task/pinned-evidence extraction, real evidence graph edges, source-hashed summaries, cached embedding/reranker features, recoverability-aware constrained optimization, code-aware pruning beyond TS/JS, AI-assisted summarization/reranking, conservative retrospective learning, robust validator invariants, and benchmark/evaluation for coding-agent workflows. Compare against MemGPT, Selective Context, LLMLingua, StreamingLLM, Generative Agents, LongMem, RMM, SWE-Pruner-style code pruning, MemoryAgentBench, context engineering, and MCP. Propose the best architecture, scoring model, optimization objective, learning strategy, validator invariants, ablation plan, and evaluation benchmark specifically for VelarOS.
