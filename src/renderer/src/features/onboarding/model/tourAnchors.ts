import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { toNullable } from '@velaros-ai/velaros/core'

/**
 * 新手引导锚点注册表：引导步骤 → 界面元素的唯一对照表。
 *
 * 约定：优先复用界面上已有的稳定 data 属性；没有的元素挂 `data-tour-id`
 * （通过 {@link tourAnchorAttributes} 生成，保证与本表拼写一致）。
 * 步骤定义只允许引用 {@link TourAnchorId}，不允许写裸 CSS 选择器，
 * 这样锚点漂移时只需要改这一处。
 */
export const TourAnchorSelectors = {
  /** 侧边栏主导航整块（介绍页面布局用）。 */
  'sidebar-nav': '[data-tour-id="sidebar-nav"]',
  'sidebar-nav-chat': '[data-tour-id="sidebar-nav-chat"]',
  'sidebar-nav-tasks': '[data-tour-id="sidebar-nav-tasks"]',
  'sidebar-nav-settings': '[data-tour-id="sidebar-nav-settings"]',
  /** 侧边栏下半区：会话工具、工作区成员列表与文件夹新增菜单。 */
  'sidebar-session-overview': '[data-tour-id="sidebar-session-overview"]',
  'sidebar-session-search': '[data-tour-id="sidebar-session-search"]',
  'sidebar-session-search-panel': '[data-tour-id="sidebar-session-search-panel"]',
  'sidebar-session-new-folder': '[data-tour-id="sidebar-session-new-folder"]',
  'sidebar-workspace-list': '[data-tour-id="sidebar-workspace-list"]',
  'sidebar-folder-add': '[data-tour-id="sidebar-folder-add"]',
  'sidebar-folder-archive-confirm': '[data-tour-id="sidebar-folder-archive-confirm"]',
  /** 侧边栏底部账号入口（重开新手引导的入口）。 */
  'sidebar-account': '[data-tour-id="sidebar-account"]',
  'sidebar-account-archive': '[data-tour-id="sidebar-account-archive"]',
  'sidebar-account-tour': '[data-tour-id="sidebar-account-tour"]',
  /** 设置页的分区入口（value 与设置深链一致）。 */
  'settings-tab-model': '[data-tour-id="settings-tab-model"]',
  'feature-filters': '[data-tour-id="feature-filters"]',
  'feature-people': `[data-plugin-id="${DesktopFeatureIds.people}"]`,
  'feature-computer': `[data-plugin-id="${DesktopFeatureIds.computer}"]`,
  'talent-library': '[data-tour-id="talent-library"]',
  'settings-tab-features': '[data-tour-id="settings-tab-features"]',
  'settings-tab-memory': '[data-tour-id="settings-tab-memory"]',
  'settings-navigation': '[data-tour-id="settings-navigation"]',
  /** 账户页里的反馈按钮组与邀请卡片。 */
  'profile-feedback': '[data-tour-id="profile-feedback"]',
  'profile-invite': '[data-tour-id="profile-invite"]',
  /** 用户主动选择后才进入的进阶功能实际页面。 */
  'new-scheduled-task': '[data-tour-id="new-scheduled-task"]',
  'background-task-list': '[data-tour-id="scheduled-task-list"]',
  'memory-settings-options': '[data-tour-id="memory-settings-options"]',
  /** 模型设置的服务商配置卡（复用既有属性）。 */
  'model-provider-card': '[data-business-model-provider-config-card]',
  /** 聊天输入框根节点（复用既有属性）。 */
  'chat-conversation': '[data-tour-id="chat-conversation"]',
  'chat-composer': '[data-chat-input-root]',
  'chat-output': '[data-tour-id="chat-output"]',
  'chat-model-run-controls': '[data-tour-id="chat-model-run-controls"]',
  'chat-model-run-menu': '[data-tour-id="chat-model-run-menu"]',
  'chat-add-menu-trigger': '[data-tour-id="chat-add-menu-trigger"]',
  'chat-add-menu': '[data-tour-id="chat-add-menu"]',
  'chat-result-link': '[data-tour-id="chat-result-link"]',
  /** 左侧绑定入口和右侧工具栏各自高亮。 */
  'workbench-tools': '[data-tour-id="workbench-tools"]',
  'workbench-actions': '[data-tour-id="workbench-actions"]',
} as const satisfies Record<string, string>

export type TourAnchorId = keyof typeof TourAnchorSelectors

type TourAnchorScrollBlock = 'nearest' | 'center'

/**
 * 页面底部的账户动作会在资料与用量加载后继续下移，首次定位不能只保证“擦边可见”。
 * 锚点滚动策略与选择器放在同一注册表中，避免步骤和页面组件各自维护一份位置规则。
 */
const TourAnchorScrollBlocks: Partial<Record<TourAnchorId, TourAnchorScrollBlock>> = {
  'feature-people': 'center',
  'feature-computer': 'center',
  'profile-feedback': 'center',
  'profile-invite': 'center',
}

export function getTourAnchorScrollBlock(id: TourAnchorId): TourAnchorScrollBlock {
  return TourAnchorScrollBlocks[id] ?? 'nearest'
}

function hasRenderedBox(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) return true

  // 部分锚点为了不改变真实工具栏布局使用 display: contents；容器没有盒子，
  // 但它的按钮仍然是可见且可交互的，不能把这类锚点误判为失效。
  return Array.from(element.querySelectorAll<HTMLElement>('*')).some((child) => {
    const childRect = child.getBoundingClientRect()
    return childRect.width > 0 && childRect.height > 0
  })
}

function selectCurrentAssistantResultLink(outputs: readonly HTMLElement[]): Nullable<HTMLElement> {
  // 同一聊天在全屏/分栏切换时可能短暂保留多个输出区；与滚轮桥接一致，最后挂载且
  // 仍有布局的输出区才代表当前页面。链接教学只检查其中最后一条可见助手回答：
  // 最新回答没有链接时必须跳过，不能回捞本会话早先的链接或其他页面残留的链接。
  const currentOutput = outputs.filter(hasRenderedBox).at(-1)
  if (!currentOutput) return null

  const currentAssistantMessage = Array.from(
    currentOutput.querySelectorAll<HTMLElement>('[data-message-role="assistant"]')
  )
    .filter(hasRenderedBox)
    .at(-1)
  if (!currentAssistantMessage) return null

  return toNullable(
    Array.from(
      currentAssistantMessage.querySelectorAll<HTMLElement>(TourAnchorSelectors['chat-result-link'])
    )
      .filter(hasRenderedBox)
      .at(-1)
  )
}

function findLatestAssistantResultLink(): Nullable<HTMLElement> {
  return selectCurrentAssistantResultLink(
    Array.from(document.querySelectorAll<HTMLElement>(TourAnchorSelectors['chat-output']))
  )
}

export function findTourAnchorElement(id: TourAnchorId): Nullable<HTMLElement> {
  if (id === 'chat-result-link') return findLatestAssistantResultLink()

  const elements = Array.from(document.querySelectorAll<HTMLElement>(TourAnchorSelectors[id]))
  return toNullable(elements.find(hasRenderedBox) ?? elements[0])
}
