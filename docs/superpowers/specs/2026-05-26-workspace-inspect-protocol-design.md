# Workspace Inspect Protocol Design

## Goal

Upgrade the workspace inspect toolchain so models follow a clear, bounded, evidence-first workflow:

```text
list_files / search -> file_stat -> read bounded -> resolve_target -> build_evidence
```

The goal is not to replace the knowledge/RAG system. This design focuses only on workspace files and edit evidence. The final behavior should make it hard for a model to read too broadly, rely on stale snippets, or treat search results as final evidence.

## Current Problems

The current workspace tools already have strong primitives, but their protocol is not explicit enough:

- `velaros_workspace_read` enforces bounded reads and returns revision-aware snapshots, but models still need a lightweight way to inspect file size, binary status, and line count before choosing a window.
- `velaros_workspace_search` and `velaros_workspace_list_files` are described at length, but the main rule is simple: they locate candidates and should not be treated as final evidence.
- `velaros_workspace_build_evidence` is described as an evidence pack tool, but the exposed schema does not match the underlying `BuildEvidencePackInput`. The underlying kernel supports `include.currentWindow`, `windowLinesBefore`, and `windowLinesAfter`, but the tool schema currently exposes unrelated `symbols/imports/callers` flags.
- Evidence packs contain a `currentWindow`, path, and revision, but not enough structured citation metadata for models to cite line ranges or decide what to read next.

## Non-Goals

- Do not redesign `search_knowledge`, embeddings, LanceDB, or the memory/knowledge store.
- Do not add PDF, Office, OCR, or layout-aware document parsing.
- Do not create a one-shot autonomous retrieval orchestrator.
- Do not loosen bounded-read requirements.
- Do not remove existing fields from `EvidencePack`; preserve compatibility and extend in place.

## Tool Protocol

### 1. Discover Paths

Use `velaros_workspace_list_files` for path, directory, glob, and extension discovery. It never reads file bodies.

Expected model guidance:

- Use this before content search when the clue is a path, directory, route, or filename.
- Use `limit` and `maxDepth` when discovery is recursive or filtered.
- Treat results as candidates, not evidence.

### 2. Search Text

Use `velaros_workspace_search` for literal or regex content search. It returns candidate hits with path, range, snippet, revision, and truncation state.

Expected model guidance:

- Use this when the query is expected to appear in file contents.
- Narrow with `path`, `glob`, `extensions`, `excludePresets`, and `maxResults`.
- Treat search hits as pointers. Before answering or editing, call `read`, `resolve_target`, or `build_evidence`.

### 3. Inspect Metadata

Add `velaros_workspace_file_stat`.

Input:

```ts
interface WorkspaceFileStatInput {
  path: string
}
```

Output:

```ts
interface WorkspaceFileStatResult {
  path: string
  type: 'file' | 'directory' | 'missing'
  exists: boolean
  isBinary: boolean
  sizeBytes: number
  mtimeMs: number | null
  revision: string | null
  lineCount: number | null
  readableText: boolean
  recommendedRead: null | {
    range: { startLine: number; endLine: number }
    maxBytes: number
  }
  warnings: string[]
}
```

Behavior:

- It returns no file body.
- For readable text files, count lines using bounded text loading consistent with workspace policy.
- For directories, missing files, binary files, denied paths, or files too large to cheaply count, return a stable result with warnings instead of throwing when practical.
- `recommendedRead` starts with a conservative window, normally lines 1-120 and `maxBytes` around 50,000.

### 4. Read Bounded Windows

Keep `velaros_workspace_read` as the canonical body-read tool.

Required behavior remains:

- Require `range.endLine`, `maxBytes`, or `maxChars`.
- Return `snapshot.revision`.
- Return `truncated`, `hasMore`, `nextStartLine`, `remainingLines`, and `totalLines`.
- Do not make full-file reads the default.

Description cleanup:

- State the bounded-read rule once.
- State that `read` is for body windows, not path discovery or evidence aggregation.
- Keep one example.

### 5. Resolve Targets

Use `velaros_workspace_resolve_target` to convert a path plus symbol, snippet, or range into a revision-bound `targetId`.

Schema alignment:

- Prefer the existing kernel names: `exactSnippet`, `lineHint`, and `anchors`.
- The public tool can keep compatible aliases only if they are normalized before calling the kernel.
- Returned `targetId` should be used by `build_evidence` and edit tools.

### 6. Build Evidence

Use `velaros_workspace_build_evidence` to turn a target into a compact, citable evidence pack.

Public schema should align with the kernel input:

```ts
interface WorkspaceBuildEvidenceToolInput {
  task?: {
    goal?: string
    userConstraints?: string[]
    successCriteria?: string[]
    riskLevel?: 'low' | 'medium' | 'high'
  }
  target?: {
    targetId?: string
    path?: string
    baseRevision?: string
    range?: { startLine: number; endLine: number }
  }
  include?: {
    currentWindow?: boolean
    windowLinesBefore?: number
    windowLinesAfter?: number
  }
  editScope?: {
    allowedFiles?: string[]
    forbiddenFiles?: string[]
    maxChangedFiles?: number
    maxChangedLines?: number
    allowFullFileRewrite?: boolean
  }
  metadata?: Record<string, unknown>
}
```

Default behavior:

- If `target.targetId` is present, resolve the stored target and default `include.currentWindow` to `true`.
- If only `target.path` and `target.range` are present, build a weaker evidence pack directly from that range.
- Default neighbor window should be small and high signal, around 8-12 lines before and after.
- Always preserve and return revision data.

## Evidence Pack Shape

Extend `EvidencePack.freshContext` without removing current fields:

```ts
interface EvidenceFreshContext {
  currentWindow?: string
  path?: string
  revision?: string
  citation?: {
    source: 'workspace'
    path: string
    revision: string
    startLine: number
    endLine: number
  }
  targetRange?: { startLine: number; endLine: number }
  contextRange?: { startLine: number; endLine: number }
  truncated?: boolean
  hasMoreBefore?: boolean
  hasMoreAfter?: boolean
  suggestedReads?: Array<{
    reason: string
    path: string
    range: { startLine: number; endLine: number }
    maxBytes: number
  }>
  metadata?: Record<string, unknown>
}
```

The evidence pack should remain compact. It should include only the target-neighbor window by default, not the full file.

## Implementation Plan Shape

The implementation should touch these areas:

- `packages/workspace/src/types/io.ts`: add stat input and output types.
- `packages/workspace/src/core/file-store.ts`: add stat support close to `snapshot` and `read`.
- `packages/workspace/src/core/workspace.ts`: expose `stat`, update `buildEvidencePack`, and use stored target details when `targetId` is supplied.
- `packages/workspace/src/types/context.ts`: extend `EvidencePack.freshContext`.
- `packages/workspace/src/agent-tools.ts`: include the new stat tool for workspace kernel users.
- `packages/core/src/constants/workspaceToolNames.ts`: add the stable tool name.
- `src/main/tools/collections/workspace/KernelTools.ts`: register `velaros_workspace_file_stat`, align `build_evidence` schema, and shorten inspect tool descriptions.
- Tests under `packages/workspace/test` and `src/test` should cover kernel behavior and tool schema behavior.

## Description Guidelines

Workspace inspect tool descriptions should be short and role-specific:

- Purpose: one sentence.
- Use when: two or three bullets.
- Do not use when: only the critical misuses.
- How to use: one or two rules.
- Example: one realistic call.

Each description must satisfy two checks:

- Every important parameter in the description exists in the schema.
- Every schema parameter that affects retrieval safety is mentioned or has a clear schema description.

## Error Handling

- `file_stat` should prefer stable structured results for common non-happy paths: missing, directory, binary, too large, denied.
- `read` should keep throwing or returning existing errors for invalid bounded reads and revision mismatches.
- `build_evidence` should return warnings in metadata when it cannot include a current window, for example missing range, binary file, or revision mismatch.
- If a stored `targetId` has gone stale, `build_evidence` should fail clearly or return a reread-required warning rather than silently using old content.

## Tests

Required coverage:

- `file_stat` returns stable metadata for text files, directories, missing paths, binary files, and oversized files.
- `read` still rejects unbounded reads through the public tool schema.
- `build_evidence` with `targetId` returns `currentWindow`, `citation`, `targetRange`, `contextRange`, and revision.
- `build_evidence` with path and range returns a weaker but usable evidence pack.
- `build_evidence` emits suggested reads when the selected context has more content before or after.
- Public tool schemas expose only parameters that the implementation honors.
- Tool descriptions no longer mention unsupported `symbols/imports/callers` evidence flags.

## Acceptance Criteria

- A model can inspect an unknown file without reading its body.
- A model can move from search hit to citable evidence without guessing line windows.
- Evidence packs include path, revision, and line citation metadata.
- Search and list outputs are clearly positioned as candidate discovery, not final evidence.
- Workspace read remains bounded and paginated.
- Existing edit flows using `targetId` and `evidenceId` continue to work.
