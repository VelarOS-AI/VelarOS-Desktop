/**
 * Desktop Workspace Crew 的 IPC 控制契约。
 *
 * Crew 是 Desktop 产品会话与调试投影，不属于 Kernel Agent/Core 公共协议。
 */

export type ChatWorkspaceCrewDebugScope =
  | { kind: 'crew' }
  | { kind: 'instance'; instanceId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'envelope'; envelopeId: string }

export interface ChatWorkspaceCrewPresenceSnapshotRequest {
  sessionId: string
}

export interface ChatWorkspaceCrewDebugSnapshotRequest {
  sessionId: string
  selectedScope?: LooseOptional<ChatWorkspaceCrewDebugScope>
}

export interface ChatWorkspaceCrewBrowserPreviewRequest {
  sessionId: string
  instanceId: string
  maxWidth?: number
  quality?: number
}

export interface ChatWorkspaceCrewInstanceCancelRequest {
  sessionId: string
  instanceId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewEnvelopeRetryRequest {
  sessionId: string
  envelopeId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewSessionReconcileRequest {
  sessionId: string
  reason?: LooseOptional<string>
}

export interface ChatWorkspaceCrewSessionClearRequest {
  sessionId: string
  reason?: LooseOptional<string>
}
