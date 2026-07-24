import {
  WorkspaceSpaceKind,
  type WorkspaceSpaceKind as WorkspaceSpaceKindValue,
} from '../constants/workspaceSpaces'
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
} from '../typeGuards'
import { isEmpty } from '../utils/array.js'
import { optionalWhen } from '../utils/optionalWhen'

import type { ProviderCapabilityDescriptor } from './system'
import type { ReasoningLevel } from './team'

/**
 * 官网会话工作区协议版本。
 *
 * 这个协议只描述“会话中新发生了什么”，不承载 AI SDK prompt/history。
 * 官网负责上下文，VelarOS 只保存会话绑定、展示投影和本地工具执行记录。
 */
export const WebConversationProtocolVersion = 1

export type WebConversationProviderId = string
export type WebConversationWorkspaceSpace = WorkspaceSpaceKindValue
export type WebConversationSurfaceOwner = 'provider'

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

const WebConversationCapabilityKinds = new Set<ProviderCapabilityDescriptor['kind']>([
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
  if (!isArray(value))
    return [
      {
        kind: 'language.generate',
        execution: 'provider',
        optional: false,
        streaming: true,
      },
    ]
  const capabilities = value.flatMap((raw): ProviderCapabilityDescriptor[] => {
    if (!isPlainObject(raw)) return []
    if (
      !isString(raw.kind) ||
      !WebConversationCapabilityKinds.has(raw.kind as ProviderCapabilityDescriptor['kind']) ||
      (raw.execution !== 'provider' && raw.execution !== 'client') ||
      !isBoolean(raw.optional)
    )
      return []
    return [
      {
        kind: raw.kind as ProviderCapabilityDescriptor['kind'],
        execution: raw.execution,
        optional: raw.optional,
        streaming: optionalWhen(isBoolean, raw.streaming),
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
    : [
        {
          kind: 'language.generate',
          execution: 'provider',
          optional: false,
          streaming: true,
        },
        ...capabilities,
      ]
}

function normalizeWebConversationModelReasoning(
  value: unknown
): Nullable<WebConversationModelReasoning> {
  if (!isPlainObject(value)) return null
  const efforts = (isArray(value.efforts) ? value.efforts : []).flatMap((raw) => {
    if (!isPlainObject(raw) || !isNonBlankString(raw.id)) return []
    const id = raw.id.trim().slice(0, 128)
    return [{ id, label: isNonBlankString(raw.label) ? raw.label.trim().slice(0, 128) : id }]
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
  return !isEmpty(efforts) || configurable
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
  if (isEmpty(models)) return null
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

/** 官网扩展可见的工作区条目；id 是设备作用域的不透明标识，不暴露本地路径或会话 id。 */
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

/** 官网可见会话与一个无界面的 VelarOS Kernel surface 一对一绑定。 */
export interface WebConversationBinding {
  provider: WebConversationProviderId
  /** 可见界面始终属于官网；Desktop 只执行工作区工具。 */
  surfaceOwner: WebConversationSurfaceOwner
  /** 网页会话复用哪一种本地工作区；它只改变对话后端，不创造第四种资源空间。 */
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
  workspaceSpace: WebConversationWorkspaceSpace = WorkspaceSpaceKind.System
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

// 官网插件 wire 面（旧「Velar*」前缀改「WebWire*」消同名异义）：这些是 web 桥对外的 wire 形状，与
// @velaros/kernel-protocol 的同职能协议类型（`VelarToolCallEnvelope` 等）**同名异义**——前者是插件面
// 兼容 wire、后者是内核跨边界协议契约。改前缀让两者在同一 import 图里一眼可辨，web 桥内做形状映射。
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
