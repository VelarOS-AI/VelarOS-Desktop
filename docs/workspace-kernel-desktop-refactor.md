# Workspace kernel ↔ Desktop refactor notes

## Goals

- Align desktop workspace tools with `@velaros-ai/workspace` types so advertised parameters (for example `glob`, `maxBytes`) behave as documented.
- Improve search quality and latency with an optional ripgrep backend and clearer truncation signals.
- Reduce stale read snapshots in model history after edits by tracking path revisions and rewriting outdated `velaros_workspace_read` tool outputs before provider replay.

## Issues addressed

| Topic                      | Change                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Search `glob` ignored      | `velaros_workspace_search` maps `glob` into kernel `include[]` (same idea as `WorkspaceDomainService`).                                                                                                                                                                                                                                                                  |
| `caseSensitive`            | Passed through kernel search into adapters / rg (`-i` when false).                                                                                                                                                                                                                                                                                                       |
| Optional ripgrep           | Kernel calls `rg --json` via `CommandProvider` when policy allows; parses hits including UTF‑16 columns; enriches revisions from snapshots; falls back to adapter scan on failure.                                                                                                                                                                                       |
| Read window                | `velaros_workspace_read` exposes optional `maxBytes` aligned with kernel `ReadInput`.                                                                                                                                                                                                                                                                                    |
| Search columns             | `SearchHit.range` may carry `startColumn` / `endColumn`; desktop maps them to `WorkspaceSearchMatch.column`.                                                                                                                                                                                                                                                             |
| `BASE_REVISION_MISMATCH`   | Desktop tools append a short hint on `WorkspaceError` with reason `BASE_REVISION_MISMATCH` (read / prepare_edit / apply_edit paths).                                                                                                                                                                                                                                     |
| Same-file apply queue      | `apply_edit` now relies on kernel per-file locks. Overlapping writes wait in the kernel queue instead of being delegated to a different worker/session.                                                                                                                                                                                                                  |
| Commit edit path           | `commit_edit` wraps prepare + staged overlay validation + optional low-risk apply; failed model review can be repaired with `amend_edit` instead of discarding the full transaction.                                                                                                                                                                                     |
| Replay-friendly operations | `prepare_edit` supports `insert_text_at_anchor`, `append_text` and `prepend_text`; apply can also replay narrow text, symbol and import operations when a queued patch sees a newer revision.                                                                                                                                                                            |
| Truncated search           | When `SearchResult.truncated` is true, the search tool adds a `hint` field for the model.                                                                                                                                                                                                                                                                                |
| Stale read history         | `CodingSessionTracker` merges `newRevisions` and successful read snapshots into a path → revision map; `sanitizeModelHistoryForProvider` replaces outdated read payloads with a compact `{ stale: true, ... }` object. External path hints flow through `WorkspaceAgentSignalsCoordinator` → `notifyExternalFilesystemTouches` (see **Agent workspace signals module**). |

## Agent workspace signals module

Main-process code: `apps/desktop/src/main/workspace/domain/signals/`.

| Piece                                        | Role                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `WorkspaceAgentSignalsCoordinator`           | Facade: `start` / `dispose`, `recordFromWorkbench` (IPC), `consumeHintsForAgentTurn` (drain touches → coding session → prompt hints). |
| `WorkspaceAgentSignalsStore`                 | Per-root filesystem touch sets + Workbench editor snapshot with TTL.                                                                  |
| `WorkspaceFilesystemWatcher`                 | Watches user project roots for active execution sessions; root mutations refresh debounced recursive `fs.watch` handles → store.      |
| `constants.ts`, `workspaceAgentPathUtils.ts` | Debounce/TTL/cooldown timings and shared relative-path normalization (also used by `CodingSessionTracker`).                           |

Renderer: `@shared/constants/workspaceAgentSignals` exports `WorkbenchAgentSignalsReportDebounceMs`; hook `useWorkbenchAgentWorkspaceSignalsReporting` batches IPC to `Workbench_ReportAgentWorkspaceSignals`. Pass **`chatSessionId`** when the sidebar active session is a **chat** session so editor focus hints align with `ToolContext.sessionId`; non-chat sessions use `chatSessionId: null` (`__none__` bucket).

## Runtime behavior

### Ripgrep

- Controlled by kernel `CorePolicy.enableRipgrepSearch` and timeout `ripgrepTimeoutMs`. Desktop registry sets these explicitly when creating the bridge.
- If `rg` is missing, exits with code `2`, throws, or output cannot be parsed, search falls back to adapter traversal (existing behavior).
- Regex mode passes the pattern through to rg; fixed‑string mode uses `--fixed-strings`.

### Revision map and history rewriting

- **Updates** come from tool successes only (skipped tools do not advance revisions).
- **Sources**: `newRevisions` on mutation results (for example `velaros_workspace_commit_edit` / `velaros_workspace_apply_edit`) and `snapshot.revision` on `velaros_workspace_read` (single file or batch `files[]`).
- **Stale rule**: For each historical `velaros_workspace_read` tool result, if `snapshot.revision` for a path differs from the latest revision stored for that path in the tracker, large fields are replaced with a compact placeholder that includes `obsoleteRevision`, `currentRevision`, and `hint`.
- **External filesystem**: Debounced `fs.watch` under workspace roots feeds relative paths into `CodingSessionTracker` via `notifyExternalFilesystemTouches` (suppressed briefly after kernel edits). Those paths trigger the same stale rewrite with `currentRevision: external-filesystem-change` until the model performs a fresh read. Workbench editor focus (path + optional selection) is reported over IPC and surfaced as an optional runtime prompt hint.
- **Limits**: External edits that never flow through tools still rely on `BASE_REVISION_MISMATCH` when edits use stale `baseRevision`; kernel guards remain authoritative for transactional edits.

### Apply queue and replay

- `velaros_workspace_apply_edit` submits the transaction to the shared workspace kernel. The kernel acquires per-file locks for `changedFiles`; same-file writers queue, while unrelated files can proceed.
- `velaros_workspace_commit_edit` is the preferred model-facing write path when no human/user checkpoint is needed. It validates the staged overlay content, applies low-risk validated transactions, and returns explicit diagnostics/status when model review, amendment or manual apply is required.
- `velaros_workspace_amend_edit` lets the model repair one or more local problems on the same transaction after review/validation failure.
- A queued transaction remains the responsibility of the model/session/team worker that prepared it. If replay fails, that same owner must re-read and prepare a new transaction.
- If the current file revision differs from the patch base revision, the kernel attempts a conservative replay only for operations with durable anchors: unique `oldText`, unique `anchorText`, symbol operations, import add/remove, `append_text` and `prepend_text`.
- Successful replay is surfaced as `rebasedFiles` in the apply result. Follow-up edits should re-read those paths.
- Raw range edits, JSON Patch, deletes, renames and broad rewrites are not silently replayed across revision changes.

## Tool schema notes

- Prefer `velaros_workspace_read` for edits because outputs carry `snapshot.revision` used by `commit_edit` and the lower-level `prepare_edit` / `apply_edit` flow.
- Batch reads return `{ files: ReadResult[] }`; history rewriting processes each entry independently.
- Tool descriptions in `src/main/tools/collections/workspace/KernelTools.ts` use a common structure: purpose, when to use, when not to use, how to use and examples. The `prepare_edit` description explicitly says replay-friendly operations are preferred only when same-file concurrency is known; otherwise the model should choose the most semantically appropriate edit operation.

## Compatibility

- Older conversations without revision metadata are unaffected.
- Environments without ripgrep continue to use adapter search only.

## Troubleshooting

- **No rg**: Expect `SearchResult.backend === "adapters"` (when surfaced) and slightly higher latency on large trees.
- **Sudden stale placeholders in history**: Normal after a successful edit or newer read; the model should re‑call `velaros_workspace_read` with bounded windows.
