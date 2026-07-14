# Workspace Collaboration Coordinator

`WorkspaceCollaborationCoordinator` 是主进程内的工作区协作事实源。它把“谁正在工作”和“谁占用了哪些可变资源”集中到一个服务里，供模型 prompt、Workbench、Git UI、workspace command 和 sub-agent 写回共享。

## Responsibilities

- Track active actors: main/sub agents, Workbench mutations, workspace commands, Git UI actions, and future system/external writers.
- Guard mutable resources with leases:
  - `path-write` for known file or directory writes.
  - `workspace-mutate` for broad or unknown workspace mutations.
  - `git-index` for stage, unstage, commit, and discard-style index operations.
  - `git-head` for branch movement, pull, checkout, switch, and reset-like HEAD movement.
  - `git-history` for history-rewriting or remote-overwriting operations.
  - `worktree` for sandbox/worktree creation, cleanup, and writeback.
- Build concise prompt hints so models can see active peers and avoid dangerous Git operations while work is in progress.

## Current Integration Points

- `WorkspaceAgentSignalsCoordinator` adds `workspaceCollaborationHint` to each agent turn.
- `SubAgentDispatcher` registers edit/verify workers and holds a central `workspace-mutate` lease through isolated sandbox writeback.
- `WorkspaceGitService` gates Git UI mutations before entering Git status, branch, commit, or remote logic.
- `CommandRunner` classifies workspace shell commands before spawning and gates Git branch/history/index mutations.
- `WorkbenchFileOperationService` gates save/create/rename/move/delete operations with `path-write` leases.

## Policy

Read operations do not take exclusive leases. Non-overlapping `path-write` leases may run together. Git HEAD/history operations conflict with active workspace writes because branch switches, resets, pulls, and similar operations can invalidate another model's file assumptions. Conflict failures are fail-fast and include the blocking actor and operation so the UI or model can ask the user whether to wait, stop, or take over.
