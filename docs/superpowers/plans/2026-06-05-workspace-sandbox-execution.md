# Workspace Sandbox Execution Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement opt-in Git worktree sandbox execution, serialized verified writeback, and sub-agent sandbox scope propagation without changing model-facing tool names. The feature is exposed as an experimental composer `+` menu prompt feature and remains disabled by default.

**Architecture:** Add a workspace-owned sandbox service and writeback coordinator, gate primary sandbox creation on the `workspace-sandbox` prompt feature, route workspace execution roots through task-local sandbox scopes, and pass the same sandbox runtime to both primary and sub-agent execution paths. Real workspace writes happen only through the coordinator, which checks the sandbox base fingerprint, rejects overlapping conflicts, requires a `CodingSessionTracker`-backed verification gate for non-empty diffs, and rolls back touched paths on apply failure.

**Tech Stack:** TypeScript, Bun tests, Node filesystem/crypto/path APIs, existing `RuntimeWorkspaceStore`, existing `WorkspaceRootService` AsyncLocalStorage root routing, existing AgentRunner/SubAgentDispatcher tool context plumbing.

---

## File Structure

- Create `src/main/workspace/sandbox/Types.ts`: shared sandbox, fingerprint, writeback, and conflict types.
- Create `src/main/workspace/sandbox/Git.ts`: small git command helper used by sandbox tests and services.
- Create `src/main/workspace/sandbox/Service.ts`: Git worktree sandbox lifecycle, base fingerprint capture, diff collection, cleanup.
- Create `src/main/workspace/sandbox/WritebackCoordinator.ts`: serialized apply lock, conflict detection, required verification callback, apply, rollback.
- Create `src/main/workspace/sandbox/index.ts`: public exports.
- Modify `src/main/storage/core/PathService.ts`: add sandbox worktree base directory resolver.
- Modify `src/main/workspace/domain/Roots.ts`: add sandbox execution-root override state and fork behavior.
- Modify `src/main/workspace/Runtime.ts` and `src/main/bootstrap/RuntimeTypes.ts`: construct and expose sandbox service/coordinator.
- Modify `src/main/agent/AgentRunner.ts`, `src/main/agent/SubAgentDispatcher.ts`, and `src/main/tools/ToolContextTypes.ts`: carry sandbox runtime and sub-agent scope.
- Modify `packages/core/src/types/agent.ts` and `packages/core/src/constants/promptFeatures.ts`: add the `workspace-sandbox` prompt feature as an experimental plugin, default disabled.
- Modify `src/renderer/src/components/chat/composer/chatInputUtils.tsx` and renderer i18n messages: expose the experimental prompt feature in the composer `+` menu.
- Add tests under `src/test/domain/workspace` and `src/test/main/agent`.

## Tasks

### Task 1: Sandbox Root Routing

**Files:**
- Modify: `src/main/workspace/domain/Roots.ts`
- Test: `src/test/domain/workspace/WorkspaceRootService.test.ts`

- [x] Write failing tests proving a sandbox root overrides execution root without changing active root and is inherited only by selected worker forks.
- [x] Run: `bun test src/test/domain/workspace/WorkspaceRootService.test.ts --test-name-pattern sandbox`
- [x] Add `sandboxRoot` state, `runWithSandboxRoot`, and fork options.
- [x] Re-run the focused test.

### Task 2: Git Sandbox Service

**Files:**
- Create: `src/main/workspace/sandbox/Types.ts`
- Create: `src/main/workspace/sandbox/Git.ts`
- Create: `src/main/workspace/sandbox/Service.ts`
- Create: `src/main/workspace/sandbox/index.ts`
- Modify: `src/main/storage/core/PathService.ts`
- Test: `src/test/domain/workspace/WorkspaceSandboxService.test.ts`

- [x] Write failing tests for creating a Git worktree sandbox, recording base fingerprint, collecting changed paths/diff, and cleanup.
- [x] Run: `bun test src/test/domain/workspace/WorkspaceSandboxService.test.ts`
- [x] Implement the minimal service using `RuntimeWorkspaceStore`.
- [x] Re-run the focused test.

### Task 3: Writeback Coordinator

**Files:**
- Create: `src/main/workspace/sandbox/WritebackCoordinator.ts`
- Test: `src/test/domain/workspace/WorkspaceWritebackCoordinator.test.ts`

- [x] Write failing tests for clean apply, unrelated real-workspace change, overlapping same-file conflict, and required verification gating.
- [x] Run: `bun test src/test/domain/workspace/WorkspaceWritebackCoordinator.test.ts`
- [x] Implement serialized writeback, conflict checks, required verification gating, touched-path checkpointing, apply, and rollback.
- [x] Re-run the focused test.

### Task 4: Runtime Wiring

**Files:**
- Modify: `src/main/workspace/Runtime.ts`
- Modify: `src/main/bootstrap/RuntimeTypes.ts`
- Modify: `src/main/execution/Runtime.ts`
- Modify: `packages/core/src/types/agent.ts`
- Modify: `src/main/tools/ToolContextTypes.ts`
- Modify: `src/main/agent/AgentRunner.ts`
- Test: `src/test/main/agent/AgentRunnerSandbox.test.ts`

- [x] Write failing tests or type-level test seams proving mutation-capable primary agent executions receive a sandbox runtime and workspace root routing uses it.
- [x] Run the focused tests and typecheck target.
- [x] Wire the sandbox service/coordinator into workspace and agent runtime.
- [x] Gate sandbox creation on the experimental `workspace-sandbox` prompt feature so default runs stay in the project workspace.
- [x] Gate primary sandbox writeback on the current `CodingSessionTracker` verification state and clean up sandboxes even if setup fails after creation.
- [x] Re-run focused checks.

### Task 5: Sub-Agent Sandbox Scope

**Files:**
- Modify: `src/main/agent/SubAgentDispatcher.ts`
- Modify: `src/main/agent/AgentRunner.ts`
- Test: `src/test/services/agent/SubAgentDispatcher.test.ts`

- [x] Write failing tests for read-only sub-agents sharing parent sandbox and edit-capable sub-agents getting isolated sandbox scope.
- [x] Run: `bun test src/test/services/agent/SubAgentDispatcher.test.ts --test-name-pattern sandbox`
- [x] Implement scope resolution and prompt/context annotations.
- [x] Gate isolated sub-agent writeback on the merged child `CodingSessionTracker` verification snapshot.
- [x] Re-run the focused test.

### Task 6: Verification And Docs

**Files:**
- Modify: `docs/superpowers/specs/2026-06-05-workspace-sandbox-execution-design.md` if implementation changes a contract.

- [x] Run focused workspace sandbox tests.
- [x] Run affected root/sub-agent tests.
- [x] Run `bun run scripts:run typecheck:node`.
- [x] Run `git diff --check`.
- [x] Summarize changed files and remaining risks.
