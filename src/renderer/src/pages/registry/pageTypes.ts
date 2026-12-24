import type { IconProps } from '@phosphor-icons/react/lib'
import type { DesktopSpaceOverview } from '@velaros/ipc'
import type { ComponentType, ReactElement } from 'react'

import type { FeaturePage, FeaturePagePath } from '@/features/features/featureViews'
import type { WorkbenchSidePanelControl } from '@/features/workbench/workbenchSidePanel'
import { type MessageKey } from '@/i18n/messages/index'

import type { SettingsFocusTarget, SettingsTab } from './settingsRouteContract'

export const PageIds = [
  'teams',
  'chat',
  'tasks',
  'archive',
  'profile',
  'token-usage',
  'settings',
] as const

export type PageId = (typeof PageIds)[number]
export type PagePath = `/${string}`

export type NavigationPageId = PageId | FeaturePagePath
export type NavigationPage =
  | Pick<PageDefinition, 'id' | 'labelKey' | 'icon'>
  | { id: FeaturePagePath; label: string; icon: PageDefinition['icon'] }

export interface PageRouteContext {
  featureRoute: { page?: FeaturePage; pending: boolean }
  chat: {
    conversationVersion: number
    resources: Nullable<DesktopSpaceOverview>
    onSelectFileProject: (root: string) => Promise<boolean>
    sidePanel: WorkbenchSidePanelControl
    debugOpen: boolean
    onDebugOpenChange: (open: boolean | ((previous: boolean) => boolean)) => void
    onOpenSettingsLocation: (tab: SettingsTab, focus: SettingsFocusTarget) => void
  }
  settings: {
    featurePages?: readonly FeaturePage[]
    activeFeaturePage?: FeaturePage
    onSelectTab?: (tab: SettingsTab | FeaturePagePath) => void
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
  featureId?: string
  showInSidebar: boolean
  render: (context: PageRouteContext) => ReactElement
}

export function definePage<const TDefinition extends PageDefinition>(
  definition: TDefinition
): TDefinition {
  return definition
}
