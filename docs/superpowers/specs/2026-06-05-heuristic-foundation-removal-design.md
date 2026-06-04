# Heuristic Foundation Removal Design

## Goal

VelarOS currently uses heuristics in several foundational paths: automatic memory, tool discovery and exposure, ContextOS budgeting and compaction, project inference, search ranking, merge decisions, browser state detection, and model routing. The failure pattern is consistent: a heuristic starts as an enhancement, then grows into a hidden source of truth that can write memory, expose tools, discard context, infer authorization, or select runtime behavior.

This design removes heuristics from foundation paths while preserving them as optional enhancements. The rule is:

> Heuristics may produce suggestions, candidates, rankings, debug hints, or defaults. They must not produce facts, permissions, state transitions, writes, context eviction, tool exposure, workspace authority, or irreversible decisions.

The implementation must be batched and parallelized. Each batch has independent workstreams that can be assigned to separate agents or threads, then merged through shared contracts and verification gates.

## Non-Goals

- Do not remove all ranking and fuzzy matching from the product. Ranking is acceptable in UI and discovery surfaces when it only orders explicit candidates.
- Do not rewrite the entire agent runtime in one pass.
- Do not add compatibility paths for retired heuristic behavior. The new contracts should fail closed.
- Do not make model calls a new hidden authority layer. Model classification can propose, but only explicit facts and contracts can decide.
- Do not change unrelated Workbench convenience UX unless it consumes heuristic output as a foundation fact.

## Definitions

### Foundation Decision

A foundation decision changes durable or high-risk system behavior:

- memory write, merge, archive, or delete
- tool category activation, tool exposure, tool replacement, or approval state
- workspace root selection, project authority, edit authority, execute authority
- context compaction, eviction, payload paging, or protected evidence retention
- background task ownership or process association used for control
- model runtime routing when it affects cost, quality, or provider use

Foundation decisions must be deterministic and auditable.

### Heuristic Enhancement

A heuristic enhancement can improve ergonomics without owning state:

- candidate ranking
- fuzzy search
- suggested default values
- UI warnings
- debug traces
- explanation strings
- proposed actions that require explicit confirmation or a deterministic contract

Heuristic enhancements must be typed so they cannot be passed to foundation consumers as facts.

## Architecture

Introduce a shared boundary between foundation facts and heuristic suggestions.

### Foundation Facts

Foundation facts are explicit, structured, and sourced from one of:

- user action or saved user setting
- session state persisted by the app
- tool execution result with a schema
- runtime capability manifest
- workspace root contract
- provider usage telemetry
- explicit metadata such as `mergeKey`, `taskKey`, `workspaceRoot`, `messageId`, or `toolCallId`

Each fact must include provenance:

- `source`
- `sourceId`
- `createdAt`
- optional `expiresAt`
- optional `scope`

### Heuristic Suggestions

Heuristic suggestions are advisory records:

- `kind`
- `confidence`
- `reasons`
- `candidateIds`
- `suggestedAction`
- `expiresAt`

They must be consumed only by UI, logs, debug panels, or explicit review queues. A foundation service may display a suggestion, but may not apply it without an explicit deterministic trigger.

### Contract Rule

Foundation APIs must reject heuristic-only inputs. Suggested types:

- `FoundationFact<T>`
- `HeuristicSuggestion<T>`
- `DecisionInput<TFact>`
- `ReviewQueueItem<TSuggestion>`

If a call site currently passes a score, regex match, inferred intent, or model confidence into a foundation decision, that call site must be converted to either:

- explicit fact input, or
- review queue / UI suggestion, or
- no-op.

## Batch Plan

### Batch 0: Guardrails and Inventory

Purpose: make the boundary visible before subsystem rewrites.

Parallel workstreams:

1. Inventory all heuristic foundation consumers.
2. Add shared types for `FoundationFact` and `HeuristicSuggestion`.
3. Add arch/test guard for forbidden direct consumption: heuristic output cannot call memory write, tool exposure, workspace authority, context eviction, or merge APIs.
4. Add a migration matrix documenting old heuristic behavior, replacement contract, and final status.

Exit criteria:

- every high-risk heuristic path has an owning workstream
- guard tests exist before subsystem migration starts
- no runtime behavior changes except diagnostics and new types

### Batch 1: High-Risk Foundation Paths

These can run in parallel because their owning modules are separate, but they must use Batch 0 contracts.

#### Workstream A: Automatic Memory

Current risk: `autoMemoryHeuristics` can decide whether a chat turn attempts memory extraction, and model confidence can still allow a write.

Target behavior:

- session `autoMemoryEnabled` remains an explicit user/session flag
- heuristic analysis may create a memory candidate only
- automatic writes require a deterministic trigger:
  - explicit user request to remember
  - explicit system event tagged as durable, such as user-approved rule or saved project decision
  - structured assistant output marked by a foundation fact, not by regex
- low-value and sensitive-secret heuristics may block candidate creation, but not silently decide durable memory state
- uncertain candidates go to review queue or are skipped with trace

Regression tests:

- greeting and assistant self-introduction never write memory
- a high heuristic score alone never writes memory
- explicit "remember this" can create a deterministic write request
- secret-like content is not stored even if explicitly requested without redaction

#### Workstream B: ToolOS and Agent Intent

Current risk: regex intent can preload workspace edit/execute categories or force discovery behavior.

Target behavior:

- regex intent creates only a `ToolDiscoverySuggestion`
- tool exposure comes from:
  - run profile
  - explicit enabled categories
  - tool capability manifest
  - user approval or preauthorized capability
  - current runtime state
- `tool_find` and `tool_map` can be suggested, not forced by heuristic intent unless the run profile explicitly requires discovery
- workspace edit/execute activation must be a policy decision from run profile and user/session approvals, not phrase matching

Regression tests:

- "fix this" does not expose edit tools unless the capability policy allows edit
- heuristic browser/workspace/office domain matches only affect discovery suggestions
- old regex-only activation paths fail closed

#### Workstream C: ContextOS Compaction and Budgeting

Current risk: local token estimates and zone ratios can decide compaction and context eviction.

Target behavior:

- local estimates are pressure indicators
- eviction requires a retention plan over a ledger with protected ranges
- pinned evidence, latest turn, active task, pending user guidance, and tool results with write/verify relevance are protected by structured facts
- provider usage telemetry calibrates estimates, but no estimate alone authorizes irreversible dropping
- failed provider request can trigger deterministic degrade actions with recorded attempt level

Regression tests:

- heuristic undercount or overcount cannot drop protected evidence
- compaction output includes a ledger of kept, summarized, referenced, and evicted items
- repeated context failures advance a deterministic degrade ladder

#### Workstream D: Project and Process Inference

Current risk: recent command, process, and Git scores can look like selected workspace authority.

Target behavior:

- active project inference returns suggestions only
- workspace authority requires explicit root selection or session root contract
- process association can annotate diagnostics but not authorize kill/edit/run actions
- high confidence can prefill UI but must not switch workspace automatically

Regression tests:

- inferred project does not become workspace root
- process association cannot issue control action without explicit target and approval
- score changes only reorder suggestions

### Batch 2: Medium-Risk Ranking and Merge Paths

#### Workstream E: Conversation and Context Retrieval

Current risk: rank scores can over-prune results and shape agent context.

Target behavior:

- search scores sort results only
- filters must be explicit scopes, ids, time ranges, or source kinds
- low-confidence pruning is allowed only as a presentation default; callers can request full candidate sets
- agent-facing retrieval should include trace and candidate count

Regression tests:

- low score does not erase exact-id or explicit-scope results
- `lowConfidenceDiscarded` is presentation metadata, not retrieval truth

#### Workstream F: Memory and Knowledge Merge

Current risk: lexical overlap and search score can auto-merge durable memory.

Target behavior:

- automatic merge requires explicit `mergeKey` or exact durable identity
- heuristic overlap creates a merge suggestion
- merge suggestions go to review queue or UI
- model confidence cannot merge without identity evidence

Regression tests:

- high title overlap alone does not merge
- explicit merge key merges within scope
- cross-workspace merge is rejected unless explicitly scoped

#### Workstream G: Model Routing

Current risk: model name heuristics can route workers based on `mini`, `coder`, `pro`, and similar substrings.

Target behavior:

- primary routing uses explicit model capability manifest
- name heuristics are tie-breakers only
- missing manifest falls back to shared chat model or explicit configured default, not guessed specialization
- route trace shows which inputs were facts and which were suggestions

Regression tests:

- unknown model names do not receive inferred high capability from substring alone
- explicit manifest outranks name heuristics
- provider cooldown remains deterministic runtime state

### Batch 3: Enhancement Layer Cleanup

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

Use one worker per workstream. Workstreams may read shared contracts from Batch 0, but only Batch 0 may edit those contracts during the batch.

Allowed parallel groups:

- Batch 1: A, B, C, D in parallel
- Batch 2: E, F, G in parallel
- Batch 3: UI and developer-tool isolation in parallel after Batch 1 and 2 pass

Conflict rules:

- only one worker may edit a shared foundation type file at a time
- no worker may silently relax a guard test
- if two workers need the same contract change, stop and merge the contract first
- each worker must include a before/after behavior note and targeted tests

Recommended agent output format:

1. heuristic entrypoints found
2. current foundation behavior controlled by heuristics
3. deterministic replacement contract
4. files changed
5. tests added
6. residual heuristic enhancement left intentionally

## Testing Strategy

### Contract Tests

Add tests that try to pass heuristic-only data into foundation APIs and expect rejection or no-op.

### Regression Tests

Each migrated subsystem must prove the historical failure mode no longer changes foundation state.

### Trace Tests

Any remaining heuristic suggestion must appear in trace/debug output as advisory, not as the decision source.

### Integration Tests

After each batch:

- targeted subsystem suites
- `typecheck:node`
- agent runtime tests touching tool exposure and context compilation
- memory service tests
- ToolOS discovery tests

## Success Criteria

- No heuristic output can directly write memory.
- No regex intent can directly expose edit or execute tools.
- No inferred project can become workspace authority.
- No local token estimate can drop protected context without ledgered retention.
- No search score can be the only identity for memory merge.
- Model routing trace distinguishes facts from suggestions.
- Enhancement heuristics remain available for ranking and UI, but their types cannot satisfy foundation decision inputs.

## Migration Notes

The migration should be fail-closed. If a deterministic fact is missing, the system should ask, queue a suggestion, or do nothing. It should not revive the old heuristic path as compatibility fallback.

The first implementation plan should start with Batch 0. Batch 1 can then run with four parallel workers. Batch 2 should wait until Batch 1 contracts have stabilized enough that retrieval and merge changes do not chase moving API shapes.

## Open Decisions Already Resolved

- The user wants batched, multi-threaded/concurrent processing.
- Heuristics should be retained only as enhancements.
- Foundation behavior must move to deterministic contracts and explicit facts.
- Compatibility with old heuristic-driven behavior is not a goal.
