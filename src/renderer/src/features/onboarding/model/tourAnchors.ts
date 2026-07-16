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
  'sidebar-nav-workbench': '[data-tour-id="sidebar-nav-workbench"]',
  'sidebar-nav-tasks': '[data-tour-id="sidebar-nav-tasks"]',
  'sidebar-nav-settings': '[data-tour-id="sidebar-nav-settings"]',
  /** 侧边栏底部账号入口（重开新手引导的入口）。 */
  'sidebar-account': '[data-tour-id="sidebar-account"]',
  /** 设置页顶部 tab 触发器（value 与 SettingsTab 一致）。 */
  'settings-tab-plugins': '[data-tour-id="settings-tab-plugins"]',
  'settings-tab-model': '[data-tour-id="settings-tab-model"]',
  'settings-tab-memory': '[data-tour-id="settings-tab-memory"]',
  'settings-tab-skills': '[data-tour-id="settings-tab-skills"]',
  /** 插件市场里的单个插件卡片。 */
  'plugin-card-airjelly-injector': '[data-tour-id="plugin-card-airjelly-injector"]',
  /** 模型设置的服务商配置卡（复用既有属性）。 */
  'model-provider-card': '[data-business-model-provider-config-card]',
  /** 系统设置的高级运行时区块（权限确认模式等）。 */
  'settings-advanced-runtime': '[data-settings-advanced-runtime]',
  /** 聊天输入框根节点（复用既有属性）。 */
  'chat-composer': '[data-chat-input-root]',
  /** 顶部工作区切换 dock（复用既有属性；无会话时不存在）。 */
  'workspace-dock': '[data-chat-space-dock]',
} as const satisfies Record<string, string>

export type TourAnchorId = keyof typeof TourAnchorSelectors

export function findTourAnchorElement(id: TourAnchorId): Nullable<HTMLElement> {
  const element = document.querySelector(TourAnchorSelectors[id])
  return element instanceof HTMLElement ? element : null
}
