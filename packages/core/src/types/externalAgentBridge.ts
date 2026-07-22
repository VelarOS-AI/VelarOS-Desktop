import type { WorkspaceSpaceKind } from '../constants/workspaceSpaces'

import type { ProviderCapabilityDescriptor } from './system'
import type { WebConversationProviderSnapshot } from './webConversation'

export type ExternalAgentBridgeProvider = string

export type ExternalAgentBridgeAppEdition = 'development' | 'stable' | 'preview' | 'test'

export type ExternalAgentBridgePhase =
  | 'disabled'
  | 'pairing'
  | 'reconnecting'
  | 'connected'
  | 'error'

export interface ExternalAgentBridgeBinding {
  id: string
  provider: ExternalAgentBridgeProvider
  appVersion: Nullable<string>
  appEdition: Nullable<ExternalAgentBridgeAppEdition>
  capabilities: ProviderCapabilityDescriptor[]
  tabUrl: string
  modelLabel: Nullable<string>
  providerSnapshot: Nullable<WebConversationProviderSnapshot>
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
  /** 官网拥有上下文、Desktop 仅作瞬态只读镜像的远程会话。 */
  remoteSessions: ExternalAgentRemoteSession[]
  error: Nullable<string>
}

export type ExternalAgentRemoteSessionPhase = 'running' | 'completed' | 'error'

export interface ExternalAgentRemoteMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  timestamp: number
}

export interface ExternalAgentRemoteToolActivity {
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
  status: 'running' | 'success' | 'error' | 'denied'
  output: unknown
  error: Nullable<string>
  startedAt: number
  finishedAt: Nullable<number>
}

export interface ExternalAgentRemoteSession {
  id: string
  provider: ExternalAgentBridgeProvider
  title: string
  workspaceSpace: WorkspaceSpaceKind
  phase: ExternalAgentRemoteSessionPhase
  messages: ExternalAgentRemoteMessage[]
  tools: ExternalAgentRemoteToolActivity[]
  createdAt: number
  updatedAt: number
  error: Nullable<string>
}

export interface ExternalAgentBridgeSessionRequest {
  sessionId: string
}

export interface ExternalAgentBridgeDeviceRequest {
  scope: 'device'
}

export interface ExternalAgentBridgeEvent {
  type: 'status-changed'
  scope: 'device'
  sessionId: null
}
