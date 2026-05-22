import type { IconProps } from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

import type { MessageKey } from '@/i18n'

import type { SettingsFocusTarget, SettingsTab } from './settingsPageTabs'

export const PageIds = [
  'chat',
  'workbench',
  'memory',
  'devConsole',
  'componentLibrary',
  'settings',
] as const

export type PageId = (typeof PageIds)[number]
export type PagePath = `/${string}`
export type PageSessionKind = 'chat' | 'dev'
export type PageDevGate = 'debugFeatures'

export interface PageGateContext {
  debugFeaturesEnabled: boolean
}

export interface PageRouteRenderContext {
  currentSessionKind: PageSessionKind
  chat: {
    conversationVersion: number
    debugOpen: boolean
    onBrowserLayoutActiveChange: (active: boolean) => void
    onDebugOpenChange: (open: boolean | ((previous: boolean) => boolean)) => void
    onOpenSettingsLocation: (tab: SettingsTab, focus: SettingsFocusTarget) => void
  }
  devConsole: {
    debugOpen: boolean
    onBrowserLayoutActiveChange: (active: boolean) => void
    onDebugOpenChange: (open: boolean | ((previous: boolean) => boolean)) => void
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
  if (!definition.devGate) {
    return true
  }

  return isDevRuntime() && context.debugFeaturesEnabled
}
