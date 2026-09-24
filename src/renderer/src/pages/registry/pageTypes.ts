import type { IconProps } from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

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
  'settings',
] as const

/** Host 壳必须始终提供的页面；其余 PageId 可以由随发行裁剪的官方 Mod 贡献。 */
export const RequiredHostPageIds = [
  'chat',
  'tasks',
  'archive',
  'profile',
  'token-usage',
  'settings',
] as const satisfies ReadonlyArray<(typeof PageIds)[number]>

export type PageId = (typeof PageIds)[number]
export type PagePath = `/${string}`
export type PageSessionKind = 'chat'
export type PageRuntimeSessionKind = PageSessionKind
export type PageDevGate = 'debugFeatures'

export interface PageGateContext {
  debugFeaturesEnabled: boolean
  /** 页面 owner 是否已接回当前 Platform；没接回的官方 Mod 页面一律不可见。 */
  isModConnected: (modId: string) => boolean
}

export interface PageRouteContext {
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
}

export interface PageDefinition {
  id: PageId
  path: PagePath
  labelKey: MessageKey
  icon: ComponentType<IconProps>
  order: number
  showInSidebar: boolean
  /** 由 Mod catalog 注入，Mod 自己不得伪造别的 owner。 */
  ownerModId?: string
  devGate?: PageDevGate
  sessionKind?: PageSessionKind
  render: (context: PageRouteContext) => ReactElement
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
  if (definition.ownerModId && !context.isModConnected(definition.ownerModId)) return false
  if (!definition.devGate) return true

  return isDevRuntime() && context.debugFeaturesEnabled
}
