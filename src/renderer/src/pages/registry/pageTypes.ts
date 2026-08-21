import type { IconProps } from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

import type { MessageKey } from '@/i18n'

import type { SettingsFocusTarget, SettingsTab } from './settingsRouteContract'

export const PageIds = [
  'chat',
  'tasks',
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
  'archive',
  'profile',
  'token-usage',
  'mods',
  'settings',
] as const satisfies ReadonlyArray<(typeof PageIds)[number]>

export type PageId = (typeof PageIds)[number]
export type PagePath = `/${string}`
export type PageSessionKind = 'chat'
export type PageRuntimeSessionKind = PageSessionKind
export type PageDevGate = 'debugFeatures'

export interface PageGateContext {
  debugFeaturesEnabled: boolean
}

export interface PageRouteRenderContext {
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
  devGate?: PageDevGate
  sessionKind?: PageSessionKind
  render: (context: PageRouteRenderContext) => ReactElement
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
  definition: Pick<PageDefinition, 'devGate'>,
  context: PageGateContext
): boolean {
  if (!definition.devGate) return true

  return isDevRuntime() && context.debugFeaturesEnabled
}
