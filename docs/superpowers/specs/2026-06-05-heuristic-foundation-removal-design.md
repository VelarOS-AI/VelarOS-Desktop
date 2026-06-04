# AI Semantic Foundation Replacement Design (Non-Tool Scope)

## Goal

VelarOS should stop using hand-written heuristics as foundation behavior in non-tool
subsystems while preserving a useful, automated product experience. The replacement
is not "make the user confirm everything". The replacement is:

1. use event-triggered AI semantic assessment instead of regexes and ad hoc scores;
2. validate the AI output through deterministic policy before it changes durable state;
3. cache and budget every AI assessment so the system does not send a request every
   turn or every time a large operation starts.

AI is a semantic sensor, not an unbounded authority. It can classify, extract,
rank, deduplicate, and propose retention. Deterministic policies still decide when
the output may write memory, merge durable records, drop context, switch project
authority, associate processes, or route expensive model work.

## Scope

This design explicitly excludes ToolOS, tool discovery, tool exposure, tool
replacement, and tool permission planning. That work is owned by a separate thread.

This design covers:

- automatic memory extraction and write gating
- ContextOS budgeting, retention, and compaction
- project and process inference
- conversation and context retrieval ranking
- memory and knowledge merge decisions
- model routing outside tool capability planning
- non-tool enhancement cleanup

## Non-Goals

- Do not rewrite the entire agent runtime in one pass.
- Do not add compatibility paths for retired heuristic behavior.
- Do not call AI on every user turn by default.
- Do not call AI just because a subsystem exists in the turn.
- Do not send full conversation history to semantic classifiers when a compact
  event packet or ledger reference is enough.
- Do not let a raw model confidence score directly authorize a durable or
  high-risk state change.

## Core Types

### Foundation Fact

A foundation fact is explicit, structured, and sourced from one of:

- user action or saved user setting
- session state persisted by the app
- tool execution result with a schema
- workspace root contract
- provider usage telemetry
- durable metadata such as `mergeKey`, `taskKey`, `workspaceRoot`, `messageId`,
  `toolCallId`, `processId`, or `inputDigest`

Each fact includes provenance:

- `source`
- `sourceId`
- `createdAt`
- optional `expiresAt`
- optional `scope`

### AI Semantic Assessment

An AI semantic assessment is structured model output. It is stronger than an
untyped heuristic suggestion, but weaker than a foundation fact until policy
accepts it.

Suggested shape:

```ts
interface AiSemanticAssessment<T> {
  kind: SemanticAssessmentKind
  schemaVersion: number
  promptVersion: string
  modelId: string
  inputDigest: string
  createdAt: string
  expiresAt?: string
  confidence: number
  riskTier: 'presentation' | 'read' | 'durable' | 'authority' | 'destructive'
  evidenceSpans: SemanticEvidenceSpan[]
  result: T
  alternatives?: T[]
  abstainReason?: string
}
```

Policy may promote an assessment into a decision input only if:

- the schema validates
- the assessment matches the expected `kind`
- the `inputDigest` matches the current source packet
- evidence spans resolve to the source text or ledger item
- risk tier is allowed by the current policy
- the assessment is not expired
- confidence meets the per-kind threshold
- deterministic blockers, such as secret detection or cross-workspace scope
  mismatch, do not fire

### Semantic Decision Runtime

All non-tool AI semantic calls go through one runtime, not ad hoc model calls from
each subsystem.

Components:

- `SemanticInvocationGate`: decides whether an AI call is allowed for this event
- `SemanticDecisionCache`: caches assessments by stable digests
- `SemanticBudgetGovernor`: enforces per-turn, per-session, and global budgets
- `StructuredSemanticClassifier`: performs schema-backed model calls
- `SemanticTraceStore`: records why a call happened, was cached, or was skipped

Suggested locations:

- shared types in `packages/core/src/semantic`
- runtime orchestration in `packages/agent-runtime/src/semantic`
- main-process adapters near each owning subsystem

## AI Call Budgeting

### Hard Rule

No subsystem may call semantic AI by default on every turn.

Every call requires a `SemanticTrigger`:

```ts
interface SemanticTrigger {
  kind: SemanticTriggerKind
  sourceId: string
  inputDigest: string
  reason: string
  priority: 'foreground' | 'background'
  maxInputTokens: number
  maxOutputTokens: number
}
```

### Cache Key

```ts
interface SemanticCacheKey {
  kind: SemanticAssessmentKind
  inputDigest: string
  promptVersion: string
  schemaVersion: number
  modelId: string
  policyVersion: string
  relevantStateVersion: string
}
```

Examples:

- memory extraction includes `sessionId`, `turnBatchDigest`, and
  `memoryPolicyVersion`
- context retention includes `ledgerDigest`, `providerContextWindow`, and
  `retentionPolicyVersion`
- retrieval reranking includes `queryDigest`, `candidateSetDigest`, and
  `indexVersion`
- model routing includes `taskDigest`, `modelManifestVersion`, and
  `routePolicyVersion`

### Default Budgets

Initial conservative budgets:

- foreground semantic calls: max 1 per user turn, only when a trigger exists
- background semantic calls: queued, cancellable, max 1 active per session
- global background concurrency: small fixed limit, such as 2
- classifier input cap: 1,200 tokens
- memory extraction input cap: 1,500 tokens
- retrieval rerank input cap: 1,500 tokens across snippets
- context retention input cap: 2,000 tokens over ledger summaries, not raw history
- output cap: schema dependent, usually 300-700 tokens
- no chain-of-thought capture; store concise reasons and evidence references only

If a call exceeds budget, the runtime must skip, use cache, or fall back to the
deterministic path. It must not silently issue a larger request.

### Trigger Classes

Allowed trigger classes:

- explicit user action, such as save memory or choose project
- durable system event, such as task completed, verification passed, or setting
  changed
- state version change, such as workspace root, provider config, or model manifest
  changed
- pressure event, such as context budget crossing threshold or provider rejecting
  input size
- ambiguity event, such as many retrieval candidates with no exact-scoped winner
- conflict event, such as duplicate memory candidates or cross-scope merge risk
- missing source event, such as project authority absent when a process must be
  displayed or explained

Simple continuation turns, greetings, acknowledgements, and unchanged state do not
trigger AI.

## Batch Plan

### Batch 0: Runtime, Contracts, and Inventory

Purpose: add the shared semantic boundary before subsystem rewrites.

Parallel workstreams:

1. Inventory non-tool heuristic foundation consumers.
2. Add `FoundationFact`, `AiSemanticAssessment`, `SemanticTrigger`, and cache key
   types.
3. Add `SemanticDecisionRuntime` with invocation gate, cache, budget governor, and
   trace store.
4. Add guard tests proving non-tool subsystems cannot bypass the runtime for
   semantic AI calls.
5. Add a migration matrix documenting old heuristic behavior, trigger replacement,
   cache key, budget, and final status.

Exit criteria:

- ToolOS/tool exposure is marked out of scope.
- Every non-tool high-risk heuristic path has an owning workstream.
- Tests prove unchanged simple turns do not create semantic AI calls.
- Tests prove repeated identical triggers use cache.
- No runtime behavior changes except diagnostics, types, and call gating.

### Batch 1: High-Risk Non-Tool Foundation Paths

These can run in parallel after Batch 0 contracts land.

#### Workstream A: Automatic Memory

Current risk: `autoMemoryHeuristics` can decide whether a chat turn attempts memory
extraction, and model confidence can still allow a write.

Target behavior:

- session `autoMemoryEnabled` remains an explicit user/session flag
- automatic extraction is triggered by events, not every turn:
  - explicit save/remember action
  - durable user setting or project decision event
  - task completion event with stable result, such as accepted plan or verified fix
  - idle background batch after enough durable events accumulate
- AI extractor receives a compact turn/event packet, not full chat history
- extractor uses schema-backed output with evidence spans and sensitivity
- deterministic policy decides write, review, or skip
- secret detection remains a deterministic blocker
- uncertain candidates go to review queue or are skipped with trace

Regression tests:

- greeting and assistant self-introduction do not trigger extraction
- unchanged continuation turns do not trigger extraction
- repeated trigger uses cached assessment
- a high AI confidence alone cannot write memory without allowed trigger and policy
- explicit "remember this" can create a deterministic write request
- secret-like content is not stored even if the extractor proposes it

#### Workstream B: ContextOS Compaction and Budgeting

Current risk: local token estimates and zone ratios can decide compaction and
context eviction.

Target behavior:

- local estimates are pressure indicators
- AI retention planner runs only on pressure triggers:
  - context budget crosses configured threshold
  - provider rejects request size
  - tool result payload is too large for direct inclusion
  - task boundary needs a durable phase summary
- planner input is ledger summaries and evidence references, not raw full history
- deterministic ledger protects pinned evidence, latest user guidance, active task,
  write-relevant tool results, and verification evidence
- AI may summarize or rank retention candidates, but cannot drop protected facts
- failed provider request can trigger deterministic degrade actions with recorded
  attempt level

Regression tests:

- normal short turns do not call retention AI
- heuristic undercount or overcount cannot drop protected evidence
- same ledger digest reuses cached retention plan
- compaction output includes kept, summarized, referenced, and evicted ledger items
- repeated context failures advance a deterministic degrade ladder

#### Workstream C: Project and Process Inference

Current risk: recent command, process, and Git scores can look like selected
workspace authority.

Target behavior:

- AI workspace/process resolver runs only when:
  - no explicit workspace root is bound
  - process diagnostics need a project label
  - active root changed
  - process cwd/git metadata changed
  - user asks to explain current process/project state
- resolver can rank candidates and provide evidence
- workspace authority still requires explicit root selection or session root
  contract
- process association can annotate diagnostics but not authorize kill/edit/run
  actions

Regression tests:

- inferred project does not become workspace root
- same process/root digest reuses cached resolver output
- process association cannot issue control action without explicit target and
  approval
- score changes only reorder suggestions

### Batch 2: Medium-Risk Ranking, Merge, and Routing Paths

#### Workstream D: Conversation and Context Retrieval

Current risk: rank scores can over-prune results and shape agent context.

Target behavior:

- exact ids, explicit scopes, time ranges, and source kinds are deterministic
  filters
- AI rerank runs only when deterministic retrieval returns many candidates or no
  clear exact-scoped winner
- rerank input is a capped snippet pack with stable candidate ids
- low-confidence pruning is presentation metadata unless a caller explicitly
  requests a capped result set
- agent-facing retrieval includes trace and candidate count

Regression tests:

- exact-id and explicit-scope results bypass AI rerank
- low score does not erase exact-id or explicit-scope results
- rerank is cached by query, candidate set, and index version
- `lowConfidenceDiscarded` is presentation metadata, not retrieval truth

#### Workstream E: Memory and Knowledge Merge

Current risk: lexical overlap and search score can auto-merge durable memory.

Target behavior:

- deterministic merge still requires explicit `mergeKey` or exact durable identity
- AI duplicate classifier runs only after deterministic retrieval finds scoped
  merge candidates
- classifier receives compact candidate summaries and evidence refs
- AI overlap creates a merge assessment
- conflicting or cross-workspace assessments go to review queue
- model confidence cannot merge without identity evidence and policy acceptance

Regression tests:

- high title overlap alone does not merge
- explicit merge key merges within scope without AI
- no merge candidates means no AI call
- cross-workspace merge is rejected unless explicitly scoped
- cached duplicate assessment is reused for the same candidate set

#### Workstream F: Model Routing

Current risk: model name heuristics can route workers based on `mini`, `coder`,
`pro`, and similar substrings.

Target behavior:

- primary routing uses explicit model capability manifest
- AI task classifier runs only on new task boundary, role change, or model manifest
  change
- classifier can describe task shape, but can choose only from manifest-declared
  capabilities
- missing manifest falls back to shared chat model or explicit configured default,
  not guessed specialization
- route trace shows which inputs were manifest facts and which were semantic
  assessments

Regression tests:

- follow-up turn reuses previous route unless task digest changes
- unknown model names do not receive inferred high capability from substring alone
- explicit manifest outranks AI task preference
- provider cooldown remains deterministic runtime state

### Batch 3: Non-Tool Enhancement Cleanup

Keep heuristic UX features but isolate them:

- Workbench quick open
- editor suggestions
- script ordering
- UI warnings
- arch-guard style checks
- browser login detection badges
- web search score filtering for presentation

Required cleanup:

- rename outputs to `Suggestion`, `Hint`, `Candidate`, or `PresentationRanking`
- prevent these types from crossing into foundation APIs
- document accepted false-positive cost for each enhancement

## Parallel Execution Model

Use one worker per non-tool workstream. Workstreams may read shared contracts from
Batch 0, but only Batch 0 may edit those contracts during the batch.

Allowed parallel groups:

- Batch 1: automatic memory, ContextOS, and project/process inference in parallel
- Batch 2: retrieval, merge, and model routing in parallel
- Batch 3: UI and developer-tool enhancement isolation in parallel after Batch 1
  and 2 pass

Conflict rules:

- ToolOS files and tool exposure policy files are out of scope for this thread.
- Only one worker may edit a shared semantic type/runtime file at a time.
- No worker may silently relax a budget or guard test.
- If two workers need the same semantic contract change, stop and merge the
  contract first.
- Each worker must include before/after behavior, trigger conditions, cache key,
  budget, files changed, tests added, and residual enhancement heuristics.

## Testing Strategy

### Invocation Tests

Add tests proving AI is not called without a trigger:

- simple continuation turn
- greeting
- unchanged session state
- exact-id retrieval
- no merge candidates
- follow-up turn with unchanged model route digest

### Cache Tests

Add tests proving identical triggers reuse cached assessments and state-version
changes invalidate cache.

### Budget Tests

Add tests proving the runtime skips or queues calls when per-turn, per-session, or
input-token budgets are exceeded.

### Regression Tests

Each migrated subsystem must prove the historical failure mode no longer changes
foundation state.

### Trace Tests

Every semantic AI call must record:

- trigger
- cache key
- budget decision
- model id
- prompt version
- schema version
- accepted/rejected policy outcome

### Integration Tests

After each batch:

- targeted subsystem suites
- `typecheck:node`
- memory service tests
- context compilation and compaction tests
- retrieval/search tests
- model routing tests

## Success Criteria

- No non-tool subsystem calls semantic AI on every turn by default.
- No heuristic output can directly write memory.
- No inferred project can become workspace authority.
- No local token estimate can drop protected context without ledgered retention.
- No search score can be the only identity for memory merge.
- No model-name substring can decide routing capability.
- Every AI semantic assessment has trigger, cache key, budget trace, schema
  version, prompt version, model id, and evidence.
- Enhancement heuristics remain available for ranking and UI, but their types
  cannot satisfy foundation decision inputs.

## Migration Notes

The migration should be fail-closed without becoming difficult to operate. If AI
is unavailable or over budget:

- memory extraction skips or queues background work
- ContextOS uses deterministic ledger protection and degrade ladder
- project/process inference shows existing explicit facts and cached suggestions
- retrieval returns deterministic candidates without AI rerank
- merge requires explicit identity or review
- model routing uses manifest/default routing

The first implementation plan should start with Batch 0. Batch 1 can then run with
three parallel workers. Batch 2 should wait until the semantic runtime contracts
have stabilized enough that retrieval, merge, and routing do not chase moving API
shapes.

## Open Decisions Already Resolved

- ToolOS/tool exposure is out of scope for this thread.
- The user wants batched, multi-threaded/concurrent processing.
- AI may replace hand-written heuristics, but only through event triggers, cache,
  budget, schema validation, evidence, and deterministic policy.
- Token cost must be controlled; per-turn default AI classification is forbidden.
- Compatibility with old heuristic-driven behavior is not a goal.
