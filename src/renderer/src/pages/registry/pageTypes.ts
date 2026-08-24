import type { IconProps } from '@phosphor-icons/react'
import type {
  AgentProductSurfaceDefinition,
  AgentSurfaceContextSnapshot,
} from '@velaros-ai/agent/protocol'
import type { ComponentType, ReactElement, ReactNode } from 'react'

import type {
  ModCapabilityInvocationRequest,
  ModCapabilityInvocationResult,
  ModSettingValue,
} from '@velaros/ipc'

import type { MessageKey } from '@/i18n'

import type { SettingsFocusTarget, SettingsTab } from './settingsRouteContract'

export const PageIds = [
  'chat',
  'tasks',
  'flagged-tasks',
  'scheduled-tasks',
  'archive',
  'profile',
  'token-usage',
  // Mods 注册表是**平级页面**，不是设置页的一个 tab：设置页答「这个功能怎么调」，
  // 它答「我装了什么、开着没、带来了什么」。与 archive 同档，只从左下角账户菜单进。
  'mods',
  'settings',
] as const

/** Host 壳必须始终提供的页面；其余 PageId 可以由随发行裁剪的官方 Mod 贡献。 */
export const RequiredHostPageIds = [
  'chat',
  'tasks',
  'archive',
  'profile',
  'token-usage',
  'mods',
  'settings',
] as const satisfies ReadonlyArray<(typeof PageIds)[number]>

export type BuiltinPageId = (typeof PageIds)[number]
/** 外部页面的全局 id 只能由 Host 派生，manifest 里没有这个字段。 */
type ExternalModPageId = `mod-page:${string}:${string}`
export type PageId = BuiltinPageId | ExternalModPageId
export type PagePath = `/${string}`
export type PageSessionKind = 'chat'
export type PageRuntimeSessionKind = PageSessionKind
export type PageDevGate = 'debugFeatures'

export interface PageGateContext {
  debugFeaturesEnabled: boolean
  /** listMods 首次快照是否已经到达；用于区分“尚未知晓”与“确认未激活”。 */
  modActivationReady: boolean
  /** 当前已激活 Mod 的真值快照；快照未到达时为空集，Mod 页面 fail closed。 */
  activeModIds: ReadonlySet<string>
}

interface PageRouteSharedContext {
  currentSessionKind: PageRuntimeSessionKind
  chat: {
    conversationVersion: number
    browserStartPageActive: boolean
    debugOpen: boolean
    onCloseBrowserStartPage: () => void
    onBrowserLayoutActiveChange: (active: boolean) => void
    onDebugOpenChange: (open: boolean | ((previous: boolean) => boolean)) => void
    onOpenBrowserStartPage: () => void
    onOpenSettingsLocation: (tab: SettingsTab, focus: SettingsFocusTarget) => void
  }
  settings: {
    requestedFocus?: SettingsFocusTarget
    requestedKey?: number
    requestedTab?: SettingsTab
  }
  hostSurfaces: {
    /** 复用 Host 会话、模型、Execution 与确认链的通用侧栏；Mod 不导入聊天页私有实现。 */
    AgentChatPanel: ComponentType<PageHostAgentChatPanelProps>
  }
}

/** 原生 Mod 页面拿到的能力调用口已绑定 owner；页面不能自行填写或切换 modId。 */
// check:dead-export-ok trusted build-time Mod compositions consume this public page port structurally.
export interface PageOwnedModCapabilityInvoker {
  invoke(request: {
    capabilityId: string
    operation: string
    input?: Readonly<Record<string, unknown>>
  }): Promise<ModCapabilityInvocationResult>
}

// check:dead-export-ok trusted build-time Mod compositions consume this public page port structurally.
export type PageOwnedModSettingsResult =
  { status: 'ok'; values: Readonly<Record<string, unknown>> } | { status: 'failed'; reason: string }

/** Mod page settings are permanently bound to the page owner namespace. */
// check:dead-export-ok trusted build-time Mod compositions consume this public page port structurally.
export interface PageOwnedModSettings {
  read(): Promise<PageOwnedModSettingsResult>
  patch(values: Readonly<Record<string, ModSettingValue>>): Promise<PageOwnedModSettingsResult>
}

export interface PageRouteRenderContext extends PageRouteSharedContext {
  /** 仅 ownerModId 页面存在；内置 Host 页面不需要也拿不到。 */
  modCapabilities?: PageOwnedModCapabilityInvoker
  /** Shares the declarative settings shard; owner id is not caller-controlled. */
  modSettings?: PageOwnedModSettings
}

/** App → route registry 的宿主上下文；registry 会移除原始口并按页面 owner 生成窄口。 */
export interface PageRouteHostContext extends PageRouteSharedContext {
  invokeModCapability(
    request: ModCapabilityInvocationRequest
  ): Promise<ModCapabilityInvocationResult>
  readModSettings(modId: string): Promise<PageOwnedModSettingsResult>
  patchModSettings(
    modId: string,
    values: Readonly<Record<string, ModSettingValue>>
  ): Promise<PageOwnedModSettingsResult>
}

export interface PageHostAgentChatPanelProps {
  /** Platform-owned product composition; it selects Skills but grants no authority. */
  agentSurface: AgentProductSurfaceDefinition
  /** 本轮领域数据快照；仅作为数据块进入消息，不改变可见的用户输入。 */
  surfaceContext?: AgentSurfaceContextSnapshot
  title?: string
  composerPlaceholder?: string
  ariaLabel?: string
  emptyState?: {
    icon?: ReactNode
    title: string
    description?: string
    suggestions?: ReadonlyArray<{
      label: string
      prompt: string
    }>
  }
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export interface PageDefinition {
  id: PageId
  path: PagePath
  /** 壳与编译期 Mod 使用 i18n key；外部 Mod v1 使用字面量 label。二者必须至少给一个。 */
  labelKey?: MessageKey
  label?: string
  icon: ComponentType<IconProps>
  order: number
  showInSidebar: boolean
  /** 由 Mod catalog 注入，Mod 自己不得伪造别的 owner。 */
  ownerModId?: string
  devGate?: PageDevGate
  sessionKind?: PageSessionKind
  render: (context: PageRouteRenderContext) => ReactElement
}

function isExternalModPageId(pageId: string): pageId is ExternalModPageId {
  return pageId.startsWith('mod-page:')
}

/** 与 manifest `ui.pages[].id` 相同的公开词法；拒绝斜杠、点段、百分号与编码别名。 */
const NamespacedModPageLocalIdPattern = /^[a-z][a-z0-9-]{0,63}$/u

/** 编译期与外部 Mod 共用同一套 namespaced page 身份约束。 */
export function isNamespacedModPageDefinition(
  definition: Pick<PageDefinition, 'id' | 'path' | 'ownerModId'>
): boolean {
  if (!isExternalModPageId(definition.id) || !definition.ownerModId) return false
  const segments = definition.id.split(':')
  if (segments.length !== 3) return false
  const [, encodedModId, localId] = segments
  return (
    !!encodedModId &&
    NamespacedModPageLocalIdPattern.test(localId) &&
    encodeURIComponent(definition.ownerModId) === encodedModId &&
    definition.path === `/mods/${encodedModId}/${localId}`
  )
}

/** `/mods` 是内置注册表页；只有更深一层的命名空间才属于外部 Mod 页面深链。 */
export function isExternalModPagePath(pathname: string): boolean {
  return /^\/mods\/[^/]+\/[^/]+\/?$/u.test(pathname)
}

export function definePage<const TDefinition extends PageDefinition>(
  definition: TDefinition
): TDefinition {
  return definition
}

function isDevRuntime(): boolean {
  const env = (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env
  return !!env?.DEV
}

export function isPageVisible(
  definition: Pick<PageDefinition, 'devGate' | 'ownerModId'>,
  context: PageGateContext
): boolean {
  if (definition.ownerModId && !context.activeModIds.has(definition.ownerModId)) return false
  if (!definition.devGate) return true

  return isDevRuntime() && context.debugFeaturesEnabled
}

export function isPageGatePending(
  definition: Pick<PageDefinition, 'ownerModId'>,
  context: PageGateContext
): boolean {
  return !!definition.ownerModId && !context.modActivationReady
}
