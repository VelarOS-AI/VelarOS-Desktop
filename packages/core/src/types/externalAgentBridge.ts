import type { WorkspaceSpaceKind } from '../constants/workspaceSpaces'

export type ExternalAgentBridgeProvider = 'chatgpt'

export type ExternalAgentBridgePhase =
  | 'disabled'
  | 'pairing'
  | 'reconnecting'
  | 'connected'
  | 'busy'
  | 'error'

export interface ExternalAgentBridgeBinding {
  id: string
  provider: ExternalAgentBridgeProvider
  sessionId: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
  conversationKey: string
  tabUrl: string
  modelLabel: Nullable<string>
  connectedAt: number
  lastSeenAt: number
}

export interface ExternalAgentBridgeStatus {
  sessionId: string
  phase: ExternalAgentBridgePhase
  endpoint: Nullable<string>
  extensionRoot: Nullable<string>
  pairingCode: Nullable<string>
  pairingExpiresAt: Nullable<number>
  binding: Nullable<ExternalAgentBridgeBinding>
  activeTurnId: Nullable<string>
  error: Nullable<string>
}

export interface ExternalAgentBridgeSessionRequest {
  sessionId: string
}

export interface ExternalAgentBridgeStartPairingRequest {
  sessionId: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceRoot?: Nullable<string>
  browserSiteUrl?: Nullable<string>
}

export interface ExternalAgentBridgeEvent {
  type: 'status-changed'
  status: ExternalAgentBridgeStatus
}
