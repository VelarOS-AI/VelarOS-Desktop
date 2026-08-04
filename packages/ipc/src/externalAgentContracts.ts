import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBoolean,
  isFalse,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isNumber,
  isPlainObject,
  isString,
  isTrue,
} from '@velaros-ai/core'

/**
 * 网页 agent 桥（浏览器扩展）里一条会话能绑的工作区空间。
 *
 * 刻意不含 `engine`：那条链路的执行体是**远端 provider**（ChatGPT 等网页会话），engine 空间的
 * 执行体是本机外部 agent 进程——两者都是「以对方为主体」的接入，但主体不同，绑同一条会话即冲突。
 */
export type WebConversationWorkspaceSpace = 'system' | 'project' | 'browser'
export type WebConversationProviderId = string
export type WebConversationSurfaceOwner = 'provider'

export type ProviderCapabilityKind =
  | 'language.generate'
  | 'embedding.create'
  | 'web.search'
  | 'research.deep'
  | 'file.input'
  | 'file.output'
  | 'image.generate'
  | 'code.complete'

export interface ProviderCapabilityDescriptor {
  kind: ProviderCapabilityKind
  execution: 'provider' | 'client'
  optional: boolean
  streaming?: boolean
  inputMediaTypes?: string[]
  outputMediaTypes?: string[]
}

/**
 * 官网持有的会话投影协议版本。
 *
 * 协议只携带增量活动和 Desktop 工具委托，不传输厂商的提示词或历史状态。
 */
export const WebConversationProtocolVersion = 1 as const

export interface WebConversationModelOption {
  id: string
  label: string
  contextWindow: number
  available: boolean
  capabilities: ProviderCapabilityDescriptor[]
  reasoning: Nullable<WebConversationModelReasoning>
}

export interface WebConversationModelReasoning {
  configurable: boolean
  efforts: WebConversationReasoningEffort[]
  defaultEffort: Nullable<string>
  levelMap: Partial<Record<ReasoningLevel, Nullable<string>>>
}

export interface WebConversationReasoningEffort {
  id: string
  label: string
  description?: string
}

export interface WebConversationProviderSnapshot {
  provider: WebConversationProviderId
  revision: string
  defaultModelId: Nullable<string>
  models: WebConversationModelOption[]
  fetchedAt: number
}

const WebConversationCapabilityKinds = new Set<ProviderCapabilityKind>([
  'language.generate',
  'embedding.create',
  'web.search',
  'research.deep',
  'file.input',
  'file.output',
  'image.generate',
  'code.complete',
])
const WebConversationReasoningLevels = ['off', 'low', 'medium', 'high', 'ultra'] as const

export function normalizeWebConversationProviderCapabilities(
  value: unknown
): ProviderCapabilityDescriptor[] {
  if (!isArray(value)) return [defaultLanguageCapability()]
  const capabilities = value.flatMap((raw): ProviderCapabilityDescriptor[] => {
    if (
      !isPlainObject(raw) ||
      !isString(raw.kind) ||
      !WebConversationCapabilityKinds.has(raw.kind as ProviderCapabilityKind) ||
      (raw.execution !== 'provider' && raw.execution !== 'client') ||
      !isBoolean(raw.optional)
    )
      return []

    return [
      {
        kind: raw.kind as ProviderCapabilityKind,
        execution: raw.execution,
        optional: raw.optional,
        streaming: isBoolean(raw.streaming) ? raw.streaming : undefined,
        inputMediaTypes: isArray(raw.inputMediaTypes)
          ? raw.inputMediaTypes.filter(isString)
          : undefined,
        outputMediaTypes: isArray(raw.outputMediaTypes)
          ? raw.outputMediaTypes.filter(isString)
          : undefined,
      },
    ]
  })
  return capabilities.some((capability) => capability.kind === 'language.generate')
    ? capabilities
    : [defaultLanguageCapability(), ...capabilities]
}

function defaultLanguageCapability(): ProviderCapabilityDescriptor {
  return {
    kind: 'language.generate',
    execution: 'provider',
    optional: false,
    streaming: true,
  }
}

function normalizeWebConversationModelReasoning(
  value: unknown
): Nullable<WebConversationModelReasoning> {
  if (!isPlainObject(value)) return null
  const efforts = (isArray(value.efforts) ? value.efforts : []).flatMap((raw) => {
    if (!isPlainObject(raw) || !isNonBlankString(raw.id)) return []
    const id = raw.id.trim().slice(0, 128)
    return [
      {
        id,
        label: isNonBlankString(raw.label) ? raw.label.trim().slice(0, 128) : id,
      },
    ]
  })
  const effortIds = new Set(efforts.map((effort) => effort.id))
  const rawMap = isPlainObject(value.levelMap) ? value.levelMap : {}
  const levelMap: WebConversationModelReasoning['levelMap'] = {}
  for (const level of WebConversationReasoningLevels) {
    const effort = rawMap[level]
    if (isNull(effort)) levelMap[level] = null
    else if (isNonBlankString(effort) && effortIds.has(effort.trim()))
      levelMap[level] = effort.trim()
  }
  const defaultEffort =
    isNonBlankString(value.defaultEffort) && effortIds.has(value.defaultEffort.trim())
      ? value.defaultEffort.trim()
      : null
  const configurable = isTrue(value.configurable)
  return efforts.length > 0 || configurable
    ? { configurable, efforts, defaultEffort, levelMap }
    : null
}

export function normalizeWebConversationProviderSnapshot(
  value: unknown,
  expectedProvider: string
): Nullable<WebConversationProviderSnapshot> {
  if (
    !isPlainObject(value) ||
    value.provider !== expectedProvider ||
    !isNonBlankString(value.revision) ||
    !isFiniteNumber(value.fetchedAt) ||
    !isArray(value.models)
  )
    return null

  const models = value.models.slice(0, 128).flatMap((raw): WebConversationModelOption[] => {
    if (
      !isPlainObject(raw) ||
      !isNonBlankString(raw.id) ||
      !isNumber(raw.contextWindow) ||
      !Number.isInteger(raw.contextWindow) ||
      raw.contextWindow <= 0 ||
      raw.contextWindow > 4_000_000
    )
      return []
    const id = raw.id.trim().slice(0, 256)
    return [
      {
        id,
        label: isNonBlankString(raw.label) ? raw.label.trim().slice(0, 160) : id,
        contextWindow: raw.contextWindow,
        available: !isFalse(raw.available),
        capabilities: normalizeWebConversationProviderCapabilities(raw.capabilities),
        reasoning: normalizeWebConversationModelReasoning(raw.reasoning),
      },
    ]
  })
  if (models.length === 0) return null

  const requestedDefault = isNonBlankString(value.defaultModelId)
    ? value.defaultModelId.trim()
    : null
  const defaultModelId =
    models.find((model) => model.id === requestedDefault && model.available)?.id ??
    models.find((model) => model.available)?.id ??
    models[0].id
  return {
    provider: expectedProvider,
    revision: value.revision.trim().slice(0, 128),
    defaultModelId,
    models,
    fetchedAt: value.fetchedAt,
  }
}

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

export function createWebConversationBinding(
  provider: WebConversationProviderId = 'chatgpt',
  now: number = Date.now(),
  workspaceSpace: WebConversationWorkspaceSpace = 'system'
): WebConversationBinding {
  return {
    provider,
    surfaceOwner: 'provider',
    workspaceSpace,
    providerConversationId: null,
    providerParentMessageId: null,
    selectedModelId: null,
    selectedReasoningEffort: null,
    capabilityValues: {},
    adapterRevision: null,
    toolContract: null,
    createdAt: now,
    updatedAt: now,
  }
}

export interface WebWireToolDescriptor {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  category?: string
  readOnly?: boolean
}

export interface WebWireToolCatalogSnapshot {
  protocolVersion: typeof WebConversationProtocolVersion
  revision: string
  tools: WebWireToolDescriptor[]
}

export interface WebWireToolCallEnvelope {
  protocolVersion: typeof WebConversationProtocolVersion
  contractId: string
  catalogRevision: string
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
}

export interface WebWireToolResultEnvelope {
  protocolVersion: typeof WebConversationProtocolVersion
  contractId: string
  catalogRevision: string
  toolCallId: string
  toolName: string
  status: 'success' | 'error' | 'denied'
  output?: unknown
  error?: string
}

export type ExternalAgentBridgeProvider = string
export type ExternalAgentBridgeAppEdition = 'development' | 'stable' | 'preview' | 'test'
export type ExternalAgentBridgePhase =
  'disabled' | 'pairing' | 'reconnecting' | 'connected' | 'error'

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
  workspaceSpace: WebConversationWorkspaceSpace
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
