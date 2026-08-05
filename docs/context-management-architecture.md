# Context OS Architecture

> **陈旧告示（2026-08-06）。本文描述的是 v1 Context OS，多数器官已不在代码里。**
> 上下文治理的**权威蓝图是 [context-governance-v2-design.md](./context-governance-v2-design.md)**，
> 动治理链路先读它。本文列举的 `ContextViewCompactionService` / `AgentHistoryHelper` /
> `ContextRetrievalPlanner` / `ContextSemanticSummarizer` 已随 v2-B1/B1c 删除，
> `ContextEvidenceLedger` 已随 2026-08-06 死代码清理批处决（生死簿见 v2 设计 §6、纪要见 §18）；
> 仍然成立的只有 `context:recall` / PayloadStore 全保真 / 骨架摘要格式 / 锚点这几条（v2 设计 §6
> 判"活"的行）。本文暂留作 v1 设计意图的档案，**不要按它接线**。

> Context OS treats model context as a versioned, rollback-capable, retrievable, auditable derived view. The source of truth is the session source graph: visible transcript, active context, evidence ledger, workspace payloads, terminal logs, workspace revisions, memory, and knowledge.

## Why This Exists

The old compaction model treated history as one mutable list and folded old turns into a single summary when estimates crossed a threshold. That is useful as a guardrail, but it is not enough for long coding sessions:

- summaries become a second source of truth and can drift after multiple passes
- important tool results can be replaced by a path reference too early
- local token estimates can be far away from provider accounting
- sending the full visible transcript fights dynamic context discovery
- manual compaction needs session-level timing, not per-turn timing

The core rule is now:

1. The visible transcript is user-facing source data, but not the only source.
2. The session source graph is the truth boundary for Context OS.
3. Model context is a derived `ChatSessionContextView`.
4. Context views are versioned through parent view ids and rollback metadata.
5. Context views are invalidated when model choice or transcript shape changes.
6. Current-run evidence wins over older summary text.
7. Retrieval is explicit and loop-guarded; long outputs should be stored and reloaded on demand.

## Source Graph

Every Context OS view records `sourceGraph` with bounded counts and metadata for:

- visible transcript
- active context
- evidence ledger
- workspace payloads
- terminal logs
- workspace revisions
- memory
- knowledge

This makes it clear which source systems contributed to a derived model view. It also keeps future retrieval tools from treating one assistant summary as source truth.

## Pipeline Factory

`packages/agent/src/agent/ContextPipelineFactory.ts` defines the stable extension point
(`@velaros-ai/agent` has moved to the kernel repo, `../VelarOS-Platform/packages/agent`):

- `pre-send-discovery`
- `post-run-cleanup`
- `manual-aggressive`
- `auto-conservative`
- `team-worker-minimal`
- `recovery-safe`

Each profile is composed from stages:

- `usage-telemetry`
- `task-boundary`
- `intent-snapshot`
- `active-anchor`
- `work-route-evidence`
- `pinned-evidence`
- `sanitizer`
- `intent-relevance-rank`
- `retention-planner`
- `dynamic-discovery`
- `summary-assembler`
- `persist-view`

Budget lanes are explicit:

- `system`
- `active-context`
- `recent-turns`
- `pinned-evidence`
- `summary`
- `retrieval-handles`
- `output-reserve`

This is intentionally a factory, not a single monolithic compactor. New strategies can be registered as profiles without changing the chat IPC, transcript storage, or model runtime contract. Compaction is one possible action inside Context OS, not the architecture itself.

## Current Implementation Boundary

The landed slices provide the view contract and the first runtime signals:

- `ChatSession.contextView` stores the active derived model context.
- `ChatSession.contextViewStore` keeps bounded view history for future rollback and diffing.
- `ChatSendRequest.modelContextView` lets the main process use that view and append only newer messages.
- `Chat_CompactContext` builds a session-level view through `AgentHistoryHelper`.
- `ChatSessionContextView.parentViewId`, `sourceGraph`, `tokenStats`, `rollbackMeta`, `protectedEvidenceIds`, and `droppedRanges` define the Context OS view contract.
- `ChatSessionContextView.pipeline` records the selected profile, stage status, and budget lanes.
- ~~`ContextEvidenceLedger` extracts compact evidence from workspace reads, file mutations, command output, and verification runs.~~ Decommissioned on 2026-08-06 — the extractor registry was empty in both repos, so the ledger was always `[]`. See [context-governance-v2-design.md](./context-governance-v2-design.md) §18 ④/⑥.
- ~~`ChatSessionContextView.evidenceLedger` carries retained evidence metadata alongside the compacted model view.~~ Field survives on the v1 view type only; nothing writes it.
- ~~The compaction view injects a bounded `[置顶执行证据]` block so critical current-run snippets stay inline after old turns are summarized.~~ Never fired in practice; removed with the ledger.
- `ContextRetrievalPlanner` emits bounded dynamic retrieval handles and injects `[动态检索句柄]`.
- `context:recall` exposes the single model-facing Context Retrieval entry point for history search, evidence, saved tool payloads, terminal logs, and compacted context handles.
- `ContextRetrievalIndexFileStore` persists a per-session retrieval shard and validates it with source file mtimes before ranking.
- Repeated handle, evidence, payload, or equivalent query retrieval is warned within the current execution scope.
- Retrieved tool payloads automatically expand internal `run_command` log references when the output was truncated.
- `ChatSessionContextView.debugTrace` records why the session view estimated, summarized, pinned, exposed handles, and persisted.
- The context usage tooltip shows state, threshold, token pressure, cost source/confidence, and the latest Context OS view summary.
- The debug panel exposes the full compacted view, diff from the previous view, source graph, pipeline stages, evidence ledger, retrieval handles, retrieval index diagnostics, active-context governance suggestions, and `debugTrace`.
- The composer context button only schedules one compaction at a time.
- If clicked while a run is active, the request becomes `pending-after-run` and executes only after the task finishes.
- Manual compaction is allowed above `50%`.
- Automatic compaction arms at `80%`, waits for a safe run boundary, and blocks queued submissions until the derived view is finished.
- Stream diagnostics emit `usage-telemetry` when the provider reports token usage.
- The top bar cost display prefers provider token usage and labels the remaining price math as an estimate.
- Tool-result serialization now honors the original tool-call output budget (`maxChars`, `maxBytes`, `maxOutputChars`) so current-run evidence is not silently collapsed to the default 8k cap.

This gives us the shell for Context OS without forcing every stage to exist on day one.

## Evidence Rules

Important current-run evidence must not be reduced to a path-only handle. `ContextEvidenceLedger` tracks:

- source tool call id
- path and workspace revision when applicable
- content hash
- compact excerpt
- importance
- freshness
- lifecycle: `active`, `pinned`, `consumed`, `demoted`, `stale`

Pinned evidence has higher priority than old summaries. Workspace file reads that become stale are retained only as freshness markers in compacted views; their old excerpts are removed so the model must reread before using them as proof.

The first implementation keeps evidence bounded:

- at most 100 records in renderer runtime state
- at most 24 retained records in a compacted session view
- at most 900 characters per inline excerpt
- at most 14k characters for the whole inline evidence block

This is deliberately not a replacement for dynamic retrieval. It is the red-line safety layer for facts the current run has already paid to discover.

## Active Context Governance

`ActiveContextStore` remains the durable lane for plans, decisions, and requirements that should survive history compaction. Governance is intentionally advisory:

- active artifacts are never automatically deleted or archived by compaction
- governance reports can suggest `suggest-complete`, `suggest-archive`, or `review`
- completed artifacts get an archive suggestion only after a grace period
- duplicate active artifacts prefer the newest entry and suggest archiving older duplicates
- completed-looking plans suggest completion, but only after confirming current user intent
- stale requirements default to review rather than archive because they may still be hard constraints

Runtime prompts include governance suggestions when available, but they explicitly say that archive/completion requires user or tool confirmation. This keeps `ActiveContextStore` from becoming a new context pollution source without violating the rule that long-lived user constraints must not disappear silently.

Long-lived user directives are the `requirement` subset marked with `metadata.directive=true`.
They remain bound to the active member session (the current workspace), and the model maintains them
through `directive:list`, `directive:upsert`, and `directive:archive`. Desktop exposes the same records
in the top-bar workspace notebook without introducing another store or prompt lane. The user surface is
deliberately read-and-remove only: it may list active directives and archive selected exact IDs, while
creation and rewriting stay with the model-side directive contract.

The debug panel can now apply governance decisions:

- `accept` applies the suggested completion or archive mutation
- `reject` suppresses the same suggestion for that artifact/action
- `ignore` suppresses the same suggestion temporarily

All decisions are stored on the artifact metadata so governance remains auditable and reversible through future tooling.

## Dynamic Retrieval

Dynamic retrieval uses handles instead of eager history replay:

- `message:<index>` retrieves a saved historical message.
- `tool:<toolCallId>` retrieves a saved tool payload from the session workspace payload store.
- The compacted model view only includes a bounded handle index, not the full historical payload.
- `context:recall({ query, kind })` searches visible historical messages and safe internal terminal log references.
- `context:recall({ ref, refKind, reason })` reads evidence records, saved tool payloads, payload refs, or compacted context handles through one schema.
- Conversation, evidence, and terminal-log search rank from a persisted per-session retrieval shard. The shard is invalidated when the session state or workspace payload file mtime changes, then rebuilt from source data.
- The retrieval index store exposes diagnostics for shard freshness, source mtimes, entry counts, log/artifact reference counts, and stale reasons.
- Search results include baseline ranking signals: term coverage, exact phrase, path overlap, symbol overlap, error fingerprints, plan links, and recency.
- Search results include query traces with normalized query, scope id, repeated count, candidate count, returned handles, top score, and match reasons.
- This retrieval tool is in the default `general` tool category, so the model can call it without enabling a separate capability.
- Repeated retrieval of the same handle or same normalized search query is flagged within the current execution scope to break reread loops without polluting later turns.
- If a retrieved tool payload contains an internal command `logPath`, the service reads a bounded text sample from that log and includes it inline.
- If a retrieved tool payload contains a `.velaros/artifacts` path, the service returns a bounded artifact manifest and short text preview when safe.

The retrieval result is still compacted and bounded. Workspace truth must still come from current workspace tools, especially after file changes or stale read markers.

The expansion rules are intentionally narrow: command logs must match VelarOS-generated log filenames, artifacts must live under `.velaros/artifacts`, and both reject non-regular files. General workspace paths remain explicit workspace/file-tool reads instead of hidden reads inside Context OS retrieval.

## Debug Trace

Every Context OS view includes `debugTrace` entries with:

- pipeline stage
- action (`estimate`, `summarize`, `inline`, `handle`, `retain`, `skip`)
- target
- reason
- optional score and metadata

This trace is for architecture debugging and future UI inspection. It does not replace the source graph or the derived model messages.

## Usage And Cost

Usage accounting must report source and confidence:

- `provider`: actual provider usage
- `provider-count`: provider token counting API
- `gateway-cost`: gateway-reported cost
- `local-estimate`: VelarOS estimate fallback

The UI may show estimates, but must label them as estimates until provider usage lands. Local estimates should never be used as the only source for billing-grade cost display.

Current state:

- provider token usage is captured when the AI SDK exposes it in `finish` / `finish-step`
- local pricing tables still convert token counts to a displayed estimate
- if a stream exposes `costUsd`, the UI treats it as `gateway-cost` and does not recompute it from local prices

## Designs To Avoid

Do not make these patterns core architecture:

- using `serializeMessages(session.messages)` as the permanent model input path
- relying on one assistant summary as the only compressed truth
- enabling opaque provider truncation as the default policy
- replacing current-run file contents or critical tool results with path references only
- letting `ActiveContextStore` grow forever without archival governance

## Next Work

The next slices should add:

- richer ranking for `ContextRetrievalIndex` results, including embedding/vector signals and workspace symbol indexes
- query trace refinements in the debug panel, including score distribution histograms and rebuild timing
- rollback/restore controls for previous `SessionContextViewStore` versions
