import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { requestScrollIntoView } from '@utils/dom/scroll.utils'
import {
  buildSettingsTabContributionIndex,
  DefaultSettingsTab,
  getSettingsFocusElement,
  getSettingsTabForFocusTarget,
  isSettingsTab,
  isSettingsTabVisible,
  resolveSettingsTabRoute,
  type SettingsContribution,
  type SettingsDomain,
  type SettingsFocusTarget,
  type SettingsTab,
  type SettingsTabVisibilityContext,
} from '@/pages/registry/settingsPageTabs'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>

interface UseSettingsPageModelInput {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
  /**
   * 全部注册分区（builtin + 激活 mod 贡献）。
   *
   * 由页面注入而不是本 hook 自取：`hooks/settings` 不得 import `components/settings`
   * （架构守卫的目录边界），而注册清单天然住在组件树那侧（见 `useSettingsContributions`）。
   */
  contributions: readonly SettingsContribution[]
}

interface SettingsPageModel {
  activeTab: SettingsDomain
  providerCardRef: ProviderCardRef
  /** 领域 → 分区序列 + 可见性输入，供页面折成 tab 与内容。 */
  visibility: SettingsTabVisibilityContext
  setActiveTab(tab: SettingsDomain): void
}

export function useSettingsPageModel({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
  contributions,
}: UseSettingsPageModelInput): SettingsPageModel {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const featureAccess = useCloudFeatureAccess()
  const [rawActiveTab, setActiveTab] = useState<SettingsDomain>(DefaultSettingsTab)
  // 旧 tab 一律折到它现在的落点：路由认得它们（深链 / 书签 / 桌宠产品手册），但页面上没有它们
  // 的格子。折在**读**这一侧而不是写：写侧再包一层就多一个不稳定的函数身份，effect 依赖表跟着脏。
  // 重定向表只管产品自有 tab；mod 自建 tab（`mod.<id>`）不在表里，原样通过。
  const activeTab: SettingsDomain = isSettingsTab(rawActiveTab)
    ? resolveSettingsTabRoute(rawActiveTab)
    : rawActiveTab
  const providerCardRef = useRef<LooseOptional<HTMLDivElement>>(null)

  const visibility = useMemo<SettingsTabVisibilityContext>(
    () => ({
      debugFeaturesEnabled,
      featureAccess,
      contributionIndex: buildSettingsTabContributionIndex(contributions),
    }),
    [contributions, debugFeaturesEnabled, featureAccess]
  )

  // 关闭调试能力、或某个领域的分区全没了时，当前 tab 会变不可见：拉回默认，避免空路由。
  useEffect(() => {
    if (!isSettingsTabVisible(activeTab, visibility)) setActiveTab(DefaultSettingsTab)
  }, [activeTab, visibility])

  useEffect(() => {
    const requested =
      requestedTab ?? (requestedFocus ? getSettingsTabForFocusTarget(requestedFocus) : null)
    const nextTab = requested ? resolveSettingsTabRoute(requested) : null

    if (!nextTab || !isSettingsTabVisible(nextTab, visibility)) return

    setActiveTab(nextTab)

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    if (requestedFocus) {
      requestScrollIntoView(() => getSettingsFocusElement(requestedFocus, { providerCardRef }))
    }
  }, [requestedFocus, requestedKey, requestedTab, visibility])

  return {
    activeTab,
    providerCardRef,
    visibility,
    setActiveTab,
  }
}

export type { SettingsFocusTarget, SettingsPageModel, SettingsTab }
