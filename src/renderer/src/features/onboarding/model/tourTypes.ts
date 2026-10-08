import { type MessageKey } from '@/i18n/messages/index'
import type { PageId } from '@/pages/registry/pageRegistry'
import { type SettingsFocusTarget, type SettingsTab } from '@/pages/registry/settingsRouteContract'

import type { TourAnchorId } from './tourAnchors'

interface TourStepLocation {
  page: PageId
  settingsTab?: SettingsTab
  settingsFocus?: SettingsFocusTarget
}

export interface TourStageDefinition {
  id: string
  titleKey: MessageKey
  bodyKey: MessageKey
  stepIds: readonly string[]
}

export interface TourStepDefinition {
  id: string
  /** 主题选择页；由用户主动选择要浏览的阶段。 */
  stageMenu?: boolean
  /** 所属可选阶段；阶段最后一步推进后回到主题选择页。 */
  stageId?: string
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
  stages?: readonly TourStageDefinition[]
}
