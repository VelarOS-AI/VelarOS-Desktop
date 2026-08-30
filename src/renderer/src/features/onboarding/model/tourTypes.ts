import type { SettingsFocusTarget, SettingsTab } from '@utils/settings/settingsRouteGuards'
import type { PageId } from '@/config/pages.config'
import type { MessageKey } from '@/i18n'

import type { TourAnchorId } from './tourAnchors'

interface TourStepLocation {
  page: PageId
  settingsTab?: SettingsTab
  settingsFocus?: SettingsFocusTarget
}

export interface TourStepDefinition {
  id: string
  anchorId?: TourAnchorId
  titleKey: MessageKey
  bodyKey: MessageKey
  ctaKey?: MessageKey
  location?: TourStepLocation
  advance:
    | { kind: 'next' }
    | {
        kind: 'event'
        eventName: string
        detailMatches?: Readonly<Record<string, string>>
      }
  missingAnchor?: 'skip' | 'center'
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto'
  spotlightPadding?: number
}

export interface TourDefinition {
  id: string
  version: number
  steps: readonly TourStepDefinition[]
}
