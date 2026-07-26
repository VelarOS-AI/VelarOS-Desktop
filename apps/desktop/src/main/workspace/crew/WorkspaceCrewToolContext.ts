// Crew 是 Desktop 的产品会话语义，不属于通用 Kernel。这里作为产品层稳定导出缝，
// 实际文件、Git、命令与验证能力仍由 @velaros-ai/workspace 注入。

export type {
  WorkspaceCrewDelegateRequest,
  WorkspaceCrewEnvelopeRequest,
  WorkspaceCrewToolContext,
} from './WorkspaceCrewContracts'
