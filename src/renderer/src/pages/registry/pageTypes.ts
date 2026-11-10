import type { IconProps } from '@phosphor-icons/react/lib'
import type { ComponentType, ReactElement } from 'react'

import { type MessageKey } from '@/i18n/messages/index'

import type { SettingsFocusTarget, SettingsTab } from './settingsRouteContract'

export const PageIds = [
  'teams',
  'chat',
  'people',
  'tasks',
  'archive',
  'profile',
  'token-usage',
  'settings',
] as const

export type PageId = (typeof PageIds)[number]
export type PagePath = `/${string}`

export interface PageRouteContext {
  chat: {
    conversationVersion: number
    browserStartPageActive: boolean
    onCloseBrowserStartPage: () => void
    onOpenBrowserStartPage: () => void
    onBrowserLayoutActiveChange: (active: boolean) => void
    debugOpen: boolean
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
  render: (context: PageRouteContext) => ReactElement
}

export function definePage<const TDefinition extends PageDefinition>(
  definition: TDefinition
): TDefinition {
  return definition
}
