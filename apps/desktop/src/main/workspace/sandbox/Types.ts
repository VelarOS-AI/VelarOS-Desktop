// 工作区沙箱事务契约的单一权威已上移到 @velaros-ai/workspace（kernel 簇，一包一义：沙箱是工作区
// 文件事务的作用域形态）。本文件保留为 desktop 宿主侧的稳定 re-export 缝——宿主实现（Service /
// Git / WritebackCoordinator）继续从 '../sandbox' 消费这些类型，结构化满足契约、不重复定义。

export type {
  WorkspaceSandbox,
  WorkspaceSandboxBaseFingerprint,
  WorkspaceSandboxChanges,
  WorkspaceSandboxCreateInput,
  WorkspaceWritebackConflict,
  WorkspaceWritebackInput,
  WorkspaceWritebackResult,
  WorkspaceWritebackStatus,
  WorkspaceWritebackVerificationContext,
  WorkspaceWritebackVerificationResult,
} from '@velaros-ai/workspace'
