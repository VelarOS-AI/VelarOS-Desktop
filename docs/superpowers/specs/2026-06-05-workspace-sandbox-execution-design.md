# Workspace Sandbox Execution Design

## Goal

Add an opt-in workspace sandbox execution layer so agents and sub-agents can modify, test, and converge on changes in isolated Git worktrees before writing verified diffs back to the real workspace.

The user should only need to enable the experimental `Workspace Sandbox` prompt feature from the composer `+` menu. Creation, execution-root routing, verification, writeback, conflict recovery, rollback, and cleanup are runtime responsibilities after that feature is enabled.

## Current State

The desktop runtime already has useful command and workspace boundaries:

- `velaros_workspace_run_command` and `run_verification_plan` can execute bounded workspace commands.
- `run_command` can execute broader system commands.
- Workspace paths are constrained to the active root and hide internal entries.
- Dangerous or long-running commands already go through command policy and approval-risk handling.
- `@velaros/workspace` exposes a `SandboxProvider` type, but the desktop bridge does not inject or call a concrete sandbox provider.
- Sub-agents inherit workspace context today, but they do not have isolated write roots or transactional writeback.

The missing layer is an execution environment that can make agent-side trial-and-error isolated when the experimental feature is explicitly enabled.

## Non-Goals

- Do not introduce Docker, VM, or remote execution in the first implementation.
- Do not require the user to manually review, copy, apply, or clean sandbox files.
- Do not make last-write-wins a valid conflict strategy.
- Do not auto-commit Git changes. Writeback updates the working tree only.
- Do not bypass existing command danger detection, workspace root authorization, hidden-path checks, or tool category policy.
- Do not route normal browser-site private workspaces through project writeback.

## Recommended Approach

Use Git worktrees as the primary sandbox implementation.

For Git project roots, the runtime creates a temporary worktree from the current project state after the `workspace-sandbox` prompt feature is selected. The model reads, edits, and runs verification in that worktree. When the sandbox passes verification, the runtime extracts a diff and applies it back to the real workspace through a serialized writeback coordinator.

The public model leaves room for a future session-copy implementation, but the first implementation is Git-only. Non-Git roots return a clear unsupported result rather than silently using a lower-fidelity copy strategy.

## Architecture

### 1. Sandbox Runtime

Add a desktop-owned sandbox runtime that implements the existing provider concept instead of embedding worktree logic directly into tools:

```ts
interface WorkspaceSandbox {
  sandboxId: string
  sourceRoot: string
  sandboxRoot: string
  kind: 'git-worktree' | 'session-copy'
  ownerExecutionId: string
  ownerTaskId?: string
  ownerAgentId?: string
  baseFingerprint: WorkspaceBaseFingerprint
  createdAt: number
}
```

The provider owns:

- creating a sandbox root;
- recording the base fingerprint;
- resolving the sandbox execution root;
- collecting changed paths and diff evidence;
- disposing the worktree or temp directory.

The desktop runtime remains responsible for command policy, workspace visibility, model tool exposure, and writeback.

### 2. Base Fingerprint

Every sandbox records the state it branched from:

```ts
interface WorkspaceBaseFingerprint {
  head: string | null
  sourceRoot: string
  dirtyPathHashes: Record<string, string>
  untrackedPathHashes: Record<string, string>
  ignoredPolicyVersion: string
  createdAt: number
}
```

The writeback coordinator uses this to decide whether real workspace files changed since sandbox creation. Git `HEAD` alone is not enough because the real workspace can already be dirty.

### 3. Execution Root Routing

Workspace inspect, edit, and execute tools should run against the sandbox root when a sandbox is active for the current execution task.

Routing rules:

- Parent agent tasks get a sandbox only when the `workspace-sandbox` prompt feature is selected.
- Read-only tasks may keep using the real workspace unless the parent already created a sandbox for the task.
- Write tools always target the active sandbox when one exists.
- `workspace-execute` commands run in the sandbox by default.
- System `run_command` does not silently inherit the sandbox; if a command belongs to the project, the agent should use workspace execution.

This keeps the model-visible tool contract stable while changing the execution root behind the workspace context.

## Sub-Agent Support

Sub-agents should use the same sandbox system rather than a separate implementation.

### Sandbox Ownership

Each execution task can have a sandbox scope:

```ts
type SandboxScope =
  | { mode: 'none' }
  | { mode: 'shared'; sandboxId: string }
  | { mode: 'isolated'; sandboxId: string; parentSandboxId?: string }
```

Default behavior:

- A parent coding task creates a sandbox for its own mutation loop when the experimental prompt feature is enabled.
- A sub-agent with read-only or research responsibility inherits the parent sandbox as `shared`.
- A sub-agent with edit responsibility gets an `isolated` sandbox branched from the parent sandbox when possible.
- A verifier sub-agent runs against the candidate sandbox without creating a separate one when it does not mutate files.
- A verifier sub-agent that needs to modify fixtures, snapshots, generated baselines, or other files gets an `isolated` sandbox.

This allows parallel sub-agents to work without writing into the same directory.

### Sub-Agent Writeback

Sub-agents do not write directly to the real workspace.

Their output is a candidate patch plus evidence:

```ts
interface SubAgentSandboxResult {
  sandboxId: string
  taskId: string
  changedPaths: string[]
  diffSummary: string
  verification: 'passed' | 'failed' | 'not-run'
  evidenceRefs: string[]
  writebackIntent: 'propose' | 'auto-apply' | 'discard'
}
```

The parent execution or coordinator decides when to submit a candidate to writeback. Multiple sub-agent candidates can run in parallel, but the real workspace apply phase is serialized.

### Parent Merge Flow

When multiple sub-agents produce successful candidates:

1. The parent execution ranks or groups candidates by task dependency.
2. Independent path sets are submitted to writeback in any order.
3. Overlapping path sets are merged in a parent sandbox first.
4. The parent sandbox runs verification after combining candidates.
5. Only the verified combined diff is submitted to real workspace writeback.

This prevents a swarm of sub-agents from racing the real project root.

## Writeback Coordinator

The writeback coordinator is the only component allowed to apply sandbox diffs to the real workspace.

Responsibilities:

- acquire a short repo-level apply lock;
- verify the sandbox base fingerprint against current real workspace state;
- detect path and line conflicts;
- apply the patch transactionally;
- run real-workspace smoke verification;
- rollback on failed verification or apply error;
- record evidence and cleanup outcome.

The apply lock covers only the real workspace writeback phase. Sandbox execution remains parallel.

## Conflict Handling

Conflict policy is optimistic and deterministic.

### No Conflict

If the sandbox changed files that have not changed in the real workspace since `baseFingerprint`, apply automatically.

Unrelated real workspace changes do not block writeback.

### Same File, Non-Overlapping Changes

If the same file changed but the diff hunks do not overlap, the coordinator may perform a three-way merge:

- base: sandbox base version;
- ours: current real workspace version;
- theirs: sandbox version.

After merge, the coordinator runs sandbox-level validation if needed and real-workspace smoke verification before finalizing.

### Overlapping Changes

If hunks overlap, do not write to the real workspace.

The coordinator sends a structured conflict package back to the owning sandbox task:

```ts
interface SandboxWritebackConflict {
  sandboxId: string
  sourceRoot: string
  path: string
  baseContentRef: string
  realContentRef: string
  sandboxContentRef: string
  conflictSummary: string
  attempt: number
}
```

The model may rebase the sandbox candidate and retry. Default retry limit is two writeback attempts per sandbox. After that, the task is marked blocked and the real workspace remains untouched.

### High-Risk Conflicts

Never auto-merge:

- hidden workspace paths;
- lockfiles when dependency install commands were not part of the verified plan;
- binary files;
- generated files with no stable source change;
- files outside the source root;
- files that match secret or credential policy;
- destructive Git state changes.

These candidates are discarded or returned to the model for a safer patch.

## Auto-Apply Policy

Automatic writeback is allowed when all conditions are true:

- the sandbox completed successfully;
- required verification passed in the sandbox;
- the host writeback call provides a verification callback backed by the current `CodingSessionTracker` state;
- the latest tracked workspace edit version no longer needs verification and its latest verification status is `passed`;
- the diff only touches model-visible workspace paths;
- no high-risk conflict exists;
- the writeback coordinator can apply or auto-merge the diff;
- real-workspace smoke verification passes after apply when a post-apply verifier is configured.

Automatic writeback is blocked when any condition fails. A missing verification callback is a `verification_failed` result, not an implicit pass. Blocked candidates do not prompt the user by default; they are returned to the owning agent loop as evidence so the model can fix or report the blocker.

## Rollback

Before writeback, the coordinator creates a real-workspace rollback checkpoint for touched paths.

If apply succeeds but real-workspace verification fails:

1. restore the touched paths from the checkpoint;
2. restore deleted and newly-created path state;
3. record verification output and rollback result;
4. return the candidate to the owning agent as failed evidence.

Rollback should be local to touched paths. It must not reset unrelated user changes.

## Execution Records

Every sandbox run should attach evidence to the execution graph:

- sandbox id and kind;
- source root and sandbox root;
- owner execution/task/agent id;
- base fingerprint summary;
- command runs and verification results;
- changed paths and diff summary;
- writeback attempts;
- conflict packages;
- final state: `applied`, `rolled_back`, `discarded`, `blocked`, or `cleaned`.

This keeps DVD replay, execution inspection, and future debugging useful without making the user operate the sandbox.

## Tool And Runtime Integration

The first implementation should avoid changing model-facing tool names.

Integration points:

- `WorkspaceRootService` gains an execution-task sandbox override alongside existing root override behavior.
- `ToolContextBuilder` exposes sandbox state to workspace context construction.
- Workspace tools resolve their root through the sandbox-aware execution root.
- `SubAgentDispatcher` forks sandbox scope when dispatching edit or verify sub-agents.
- `ExecutionService` owns sandbox lifecycle at task boundaries.
- `WorkspaceSandboxService` owns creation, diff extraction, cleanup, and provider integration.
- `WorkspaceWritebackCoordinator` owns apply locking, conflict detection, merge, verification, and rollback.

The existing `SandboxProvider` type can remain small. Desktop-specific worktree behavior belongs in desktop services, not in `@velaros/workspace` core.

## Lifecycle

```text
task_planned
  -> sandbox_created
  -> sandbox_active
  -> sandbox_verified
  -> writeback_pending
  -> apply_lock_acquired
  -> conflict_check
  -> auto_merge | model_rebase | writeback_blocked
  -> apply_to_workspace
  -> real_workspace_verify
  -> applied | rolled_back | discarded
  -> cleanup
```

Sub-agent lifecycle follows the same states, but sub-agent candidates usually stop at `sandbox_verified` until the parent or coordinator submits them for writeback.

## Testing

Add tests in small layers:

- Sandbox provider creates and cleans Git worktrees.
- Workspace root resolution uses sandbox roots for workspace tools while sandbox is active.
- Sub-agent dispatch assigns shared or isolated sandbox scopes based on task role.
- Parallel sandbox runs can complete without touching the real workspace.
- Writeback applies when touched files are unchanged since base.
- Writeback ignores unrelated real workspace changes.
- Writeback auto-merges non-overlapping same-file edits.
- Writeback returns structured conflicts for overlapping edits.
- Retry limit stops repeated conflict loops.
- Failed real-workspace smoke verification rolls back touched paths only.
- Hidden paths, binary files, and high-risk candidates are not auto-applied.

## Rollout

1. Add sandbox data models and `WorkspaceSandboxService` behind tests.
2. Add Git worktree creation, diff collection, and cleanup.
3. Add sandbox-aware execution root routing for workspace tools.
4. Add sub-agent sandbox scope propagation.
5. Add `WorkspaceWritebackCoordinator` with apply lock and no-conflict writeback.
6. Add conflict detection and structured model rebase feedback.
7. Add real-workspace smoke verification and rollback.
8. Expose the feature as an experimental composer `+` menu prompt feature, default disabled.

## Open Policy Defaults

Use these defaults for the first implementation:

- Git worktree sandbox only; non-Git roots return unsupported.
- Composer `+` menu opt-in only; default prompt features do not include `workspace-sandbox`.
- Automatic writeback enabled after sandbox verification.
- Real-workspace writeback lock is repo-level.
- Maximum writeback conflict retries per sandbox: two.
- No auto Git commits.
- No user confirmation for normal successful writeback.
- Existing high-risk command confirmation policy remains in force.
