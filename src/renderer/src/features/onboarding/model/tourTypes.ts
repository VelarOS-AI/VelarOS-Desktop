import type { AppResourcePluginRecord } from '@velaros/core/types'

import type { SettingsFocusTarget, SettingsTab } from '@utils/settings/settingsRouteGuards'
import type { PageId } from '@/config/pages.config'
import type { MessageKey } from '@/i18n'
import type { CloudFeatureAccessSnapshot } from '@/runtime/account/cloudAccountModel'

import type { TourAnchorId } from './tourAnchors'

/**
 * 步骤推进规则：
 * - `next`：气泡里的「下一步」按钮推进（纯介绍步骤）。
 * - `anchor-click`：用户点击被高亮的元素才推进（跟着做步骤）。
 * - `event`：等待具名引导事件（由 TourDefinition.eventSources 提供订阅），
 *   例如「插件安装完成」。
 */
export type TourAdvanceRule =
  | { kind: 'next' }
  | { kind: 'anchor-click' }
  | { kind: 'event'; event: string }

/** 步骤展示前要求所在的位置；不满足时引导会自动导航过去。 */
export interface TourStepLocation {
  page: PageId
  settingsTab?: SettingsTab
  /** 设置页 focus 目标（如 provider 卡片滚动定位），随导航一起下发。 */
  settingsFocus?: SettingsFocusTarget
}

/** 步骤资格判定的输入：启动引导那一刻的插件目录、当前模型服务商与云端功能开关。 */
export interface TourEligibilityContext {
  plugins: readonly AppResourcePluginRecord[]
  /** 当前 chat 配置选中的服务商 id；读取失败为 null。 */
  chatProvider: Nullable<string>
  featureAccess: CloudFeatureAccessSnapshot
}

export interface TourStepDefinition {
  id: string
  /** 不填 = 居中卡片（欢迎/收尾），填了 = 高亮该锚点并把气泡吸附过去。 */
  anchorId?: TourAnchorId
  titleKey: MessageKey
  bodyKey: MessageKey
  /** 交互步骤的提示行；不填时按推进规则用默认提示文案。 */
  hintKey?: MessageKey
  /** 「下一步」按钮的自定义文案（欢迎步「开始引导」、收尾步「完成」）。 */
  ctaKey?: MessageKey
  location?: TourStepLocation
  /** 步骤专属内容板块：plugin-offer = 引导屏内嵌插件推荐卡（不跳页安装 + 自动配置）。 */
  content?: 'plugin-offer'
  /** 演示预填：进入本步后把该提示词填进聊天输入框，让用户亲手点发送。 */
  demoDraftKey?: MessageKey
  advance: TourAdvanceRule
  /** 交互步骤是否允许「跳过此步」（例如安装可能因网络失败）。 */
  allowSkipStep?: boolean
  /** 锚点等待超时后的行为：跳过该步（默认）或降级为居中卡片。 */
  missingAnchor?: 'skip' | 'center'
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto'
  spotlightPadding?: number
  /** 启动引导时判定本步是否纳入；不填恒纳入。 */
  when?: (context: TourEligibilityContext) => boolean
}

/** 具名引导事件源：订阅后在事件发生时调用 emit，返回清理函数。 */
export type TourEventSource = (emit: () => void) => () => void

export interface TourDefinition {
  id: string
  /**
   * 内容版本。已完成记录绑定版本号；未来引导内容大改时把版本 +1，
   * 老用户不会被重新打扰（判定见 tourProgressStore.isTourFinished）。
   */
  version: number
  steps: readonly TourStepDefinition[]
  eventSources?: Record<string, TourEventSource>
}
