import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'

import type { AppResourcePluginRecord } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { SettingsFocusTarget, SettingsTab } from '@utils/settings/settingsRouteGuards'
import type { PageId } from '@/config/pages.config'
import type { MessageKey } from '@/i18n'
import type { CloudFeatureAccessSnapshot } from '@/runtime/account/cloudAccountModel'

import type { OnboardingOptionalFeature } from './onboardingOptionalFeatures'
import type { TourAnchorId } from './tourAnchors'

export type TourTopicChoiceIcon =
  | 'book'
  | 'compare'
  | 'file-code'
  | 'file-text'
  | 'folder'
  | 'list-checks'
  | 'news'
  | 'pencil'
  | 'search'
  | 'shield-check'
  | 'terminal'
  | 'tree'

export type TourTopicPromptFeature = Extract<OnboardingOptionalFeature, ChatPromptFeatureId>

export interface TourTopicPromptEnhancementDefinition {
  /** 只有用户在开场偏好中勾选该能力时才应用。 */
  feature: TourTopicPromptFeature
  /** 追加到基础任务后的展示方式指令。 */
  instructionKey: MessageKey
}

export interface TourTopicChoiceDefinition {
  labelKey: MessageKey
  promptKey: MessageKey
  icon: TourTopicChoiceIcon
  /** 按任务适用度排序；用户同时勾选多个渲染能力时第一项优先。 */
  promptEnhancements?: readonly TourTopicPromptEnhancementDefinition[]
  /** 浏览器演示专用：网址先进入左侧起始页；promptKey 随后才进入右侧输入框。 */
  browserAddress?: string
}

export interface TourTopicChoiceVariantDefinition {
  branch: { group: string; value: string }
  topicChoices: readonly TourTopicChoiceDefinition[]
}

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

/** 步骤资格判定的输入：启动引导那一刻的账号、插件目录与云端功能开关。 */
export interface TourEligibilityContext {
  plugins: readonly AppResourcePluginRecord[]
  /** 当前 chat 配置选中的服务商 id；读取失败为 null。 */
  chatProvider: Nullable<string>
  featureAccess: CloudFeatureAccessSnapshot
  /** 仅 Cloud 账号明确标记 official 时为 true，管理员不自动等同官方成员。 */
  officialAccount: boolean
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
  /** 首屏可选的哈基米实时语音入口；保留原 CTA 作为手动引导。 */
  voiceGuideCtaKey?: MessageKey
  /** 非 next 步骤也显示继续按钮；用于既可点击真实页面、也可结束该选择阶段的导航枢纽。 */
  showAdvanceButton?: boolean
  /** 点击继续或完成真实交互后跳到稳定步骤；用于页面教学结束后返回导航枢纽。 */
  advanceTargetStepId?: string
  /**
   * 「上一步」应返回的稳定步骤。临时菜单等锚点步骤关闭后无法直接恢复，
   * 这类场景显式指向“重新打开”步骤，避免返回后因锚点缺失立即又跳回。
   */
  retreatTargetStepId?: string
  location?: TourStepLocation
  /** 步骤专属内容板块：入门设置、插件推荐与运行时决策等。 */
  content?:
    | 'theme-choice'
    | 'onboarding-profile'
    | 'plugin-offer'
    | 'topic-choice'
    | 'chat-followup-choice'
  /** topic-choice 按工作区类型展示不同的卡片语言。 */
  topicChoiceWorkspace?: WorkspaceSpaceKind
  /** topic-choice 展示的用户决策项；普通选题直接写入输入框，浏览器选题先打开网页。 */
  topicChoices?: readonly TourTopicChoiceDefinition[]
  /** 按运行时分支替换推荐卡，例如空项目与已有项目使用不同任务。 */
  topicChoiceVariants?: readonly TourTopicChoiceVariantDefinition[]
  /** chat-followup-choice 选择继续追问时进入的自由对话步骤。 */
  followupTargetStepId?: string
  /** chat-followup-choice 选择继续引导时应跳过自由对话并进入的步骤。 */
  followupNextStepId?: string
  /** 演示预填：进入本步后把该提示词填进聊天输入框，让用户亲手点发送。 */
  demoDraftKey?: MessageKey
  /** 浏览器选页后，在本步把与网址分离的任务描述填入右侧聊天输入框。 */
  demoDraftFromBrowserPageChoice?: boolean
  /** 浏览器演示需要同时展示左侧网页与右侧聊天时，进入本步强制恢复双栏。 */
  ensureBrowserSideChatOpen?: boolean
  /** 任务准备阶段仍可编辑草稿，但发送必须等到正式发送步骤，避免提前触发后续事件。 */
  lockComposerSend?: boolean
  /** 引导讲解级联菜单时锁定主面板或插件子面板，避免遮罩换位造成失焦断链。 */
  composerMenuLock?: 'primary' | 'rendering' | 'plugins'
  /** 遮罩存在时把滚轮稳定转发到指定区域，供回答生成和自由追问阶段查看聊天记录。 */
  scrollTargetAnchorId?: TourAnchorId
  /** 进入本步时清空输入框，让用户亲手输入内容。 */
  resetComposer?: boolean
  advance: TourAdvanceRule
  /** 交互步骤是否允许「跳过此步」（例如安装可能因网络失败）。 */
  allowSkipStep?: boolean
  /**
   * 「跳过此步」应直接落到的下一阶段入口。若该入口因资格或偏好被过滤，
   * 运行时会继续寻找它之后第一个仍有效的步骤。
   */
  skipTargetStepId?: string
  /** 锚点等待超时后的行为：跳过该步（默认）或降级为居中卡片。 */
  missingAnchor?: 'skip' | 'center'
  /** 锚点缺失时点“下一步”所需的默认分支，避免交互分支未决导致后续步骤全部保留。 */
  fallbackBranches?: ReadonlyArray<{ group: string; value: string }>
  /** 个别分支锚点可用更短等待时间快速跳过；默认由 Overlay 使用 8 秒。 */
  anchorTimeoutMs?: number
  /** 点击本步“下一步”时收起输入框内已打开的级联菜单。 */
  closeComposerMenusOnAdvance?: boolean
  /** 进入本步时先收起输入框内已打开的级联菜单。 */
  closeComposerMenusOnEnter?: boolean
  /** 点击本步“下一步”时收起顶部工作区切换菜单。 */
  closeWorkspaceMenusOnAdvance?: boolean
  /** 搜索面板教学退出时关闭临时面板，避免遮挡后续 Dock 教学。 */
  closeSidebarSessionSearchOnExit?: boolean
  /** 离开本步时结束网页元素选取，避免跳步或关闭引导后仍残留十字光标。 */
  closeBrowserElementPickerOnAdvance?: boolean
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'auto'
  spotlightPadding?: number
  /** 运行时分支；用户做出选择后，同组未选中的后续步骤会从序列移除。 */
  runtimeBranch?: { group: string; value: string }
  /** 仅当用户在入门偏好中主动勾选该功能时保留。 */
  optionalFeature?: OnboardingOptionalFeature
  /** 仅当用户至少勾选其中一项时保留，用于多个能力共用一次入口教学。 */
  optionalFeaturesAny?: readonly OnboardingOptionalFeature[]
  /** 启动引导时判定本步是否纳入；不填恒纳入。 */
  when?: (context: TourEligibilityContext) => boolean
}

/** 具名引导事件源：订阅后在事件发生时调用 emit，返回清理函数。 */
export type TourEventSource = (emit: () => void) => () => void

export interface TourDefinition {
  id: string
  /**
   * 当前内容版本。代码只维护最新步骤定义；内容大改时提升此值，
   * 让旧展示记录失效并自动展示当前版（判定见 tourProgressStore.hasTourBeenShown）。
   */
  version: number
  onStart?: () => void
  steps: readonly TourStepDefinition[]
  eventSources?: Record<string, TourEventSource>
}
