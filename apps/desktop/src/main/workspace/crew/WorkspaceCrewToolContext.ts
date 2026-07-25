// Crew 工具上下文契约的单一权威已上移到 @velaros-ai/agent-runtime 的 workspace-crew 域（与信封类型同居）。
// 本文件保留为 desktop 宿主侧的稳定 re-export 缝——WorkspaceCrewRuntime 继续从此路径消费。

export type {
  WorkspaceCrewDelegateRequest,
  WorkspaceCrewEnvelopeRequest,
  WorkspaceCrewToolContext,
} from '@velaros-ai/agent-runtime'
