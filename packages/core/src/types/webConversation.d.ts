import type { WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '../constants/workspaceSpaces'
import type { ProviderCapabilityDescriptor } from './system'
import type { ReasoningLevel } from './team'

export declare const WebConversationProtocolVersion = 1
export type WebConversationProviderId = string
export type WebConversationWorkspaceSpace = WorkspaceSpaceKindValue
export type WebConversationSurfaceOwner = 'provider'
export interface WebConversationReasoningEffort {
  id: string
  label: string
  description?: string
}
export interface WebConversationModelReasoning {
  configurable: boolean
  efforts: WebConversationReasoningEffort[]
  defaultEffort: Nullable<string>
  levelMap: Partial<Record<ReasoningLevel, Nullable<string>>>
}
export interface WebConversationModelOption {
  id: string
  label: string
  contextWindow: number
  available: boolean
  capabilities: ProviderCapabilityDescriptor[]
  reasoning: Nullable<WebConversationModelReasoning>
}
export interface WebConversationProviderSnapshot {
  provider: WebConversationProviderId
  revision: string
  defaultModelId: Nullable<string>
  models: WebConversationModelOption[]
  fetchedAt: number
}
export declare function normalizeWebConversationProviderCapabilities(
  value: unknown
): ProviderCapabilityDescriptor[]
export declare function normalizeWebConversationProviderSnapshot(
  value: unknown,
  expectedProvider: string
): Nullable<WebConversationProviderSnapshot>
export interface WebConversationToolContractBinding {
  id: string
  catalogRevision: string
  renewedAt: number
  acknowledgedAt: Nullable<number>
  turnsSinceRefresh: number
  needsRefresh: boolean
}
export interface WebConversationWorkspaceOption {
  id: string
  space: WebConversationWorkspaceSpace
  label: string
  description: Nullable<string>
}
export interface WebConversationWorkspaceCatalog {
  revision: string
  workspaces: WebConversationWorkspaceOption[]
}
export interface WebConversationBinding {
  provider: WebConversationProviderId
  /** A provider conversation has exactly one visible surface owner. */
  surfaceOwner: WebConversationSurfaceOwner
  workspaceSpace: WebConversationWorkspaceSpace
  providerConversationId: Nullable<string>
  providerParentMessageId: Nullable<string>
  selectedModelId: Nullable<string>
  selectedReasoningEffort: Nullable<string>
  capabilityValues: Record<string, boolean | string>
  adapterRevision: Nullable<string>
  toolContract: Nullable<WebConversationToolContractBinding>
  createdAt: number
  updatedAt: number
}
export declare function createWebConversationBinding(
  provider?: WebConversationProviderId,
  now?: number,
  workspaceSpace?: WebConversationWorkspaceSpace
): WebConversationBinding
export interface VelarToolDescriptor {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  category?: string
  readOnly?: boolean
}
export interface VelarToolCatalogSnapshot {
  protocolVersion: typeof WebConversationProtocolVersion
  revision: string
  tools: VelarToolDescriptor[]
}
export interface VelarToolCallEnvelope {
  protocolVersion: typeof WebConversationProtocolVersion
  contractId: string
  catalogRevision: string
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
}
export interface VelarToolResultEnvelope {
  protocolVersion: typeof WebConversationProtocolVersion
  contractId: string
  catalogRevision: string
  toolCallId: string
  toolName: string
  status: 'success' | 'error' | 'denied'
  output?: unknown
  error?: string
}
