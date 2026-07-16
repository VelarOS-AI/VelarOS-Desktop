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
  'sidebar-account-tour': '[data-tour-id="sidebar-account-tour"]',
  /** 设置页顶部 tab 触发器（value 与 SettingsTab 一致）。 */
  'settings-tab-plugins': '[data-tour-id="settings-tab-plugins"]',
  'settings-tab-model': '[data-tour-id="settings-tab-model"]',
  'settings-tab-memory': '[data-tour-id="settings-tab-memory"]',
  'settings-tab-skills': '[data-tour-id="settings-tab-skills"]',
  /** 插件市场里的单个插件卡片。 */
  'plugin-marketplace-options': '[data-tour-id="plugin-marketplace-options"]',
  'plugin-card-airjelly-injector': '[data-tour-id="plugin-card-airjelly-injector"]',
  /** 用户主动选择后才进入的进阶功能实际页面。 */
  'scheduled-task-options': '[data-tour-id="scheduled-task-options"]',
  'memory-settings-options': '[data-tour-id="memory-settings-options"]',
  'skill-settings-options': '[data-tour-id="skill-settings-options"]',
  'skill-market-tab': '[data-tour-id="skill-market-tab"]',
  'skill-card-velaros-control': '[data-tour-id="skill-card-velaros-control"]',
  /** 模型设置的服务商配置卡（复用既有属性）。 */
  'model-provider-card': '[data-business-model-provider-config-card]',
  /** 系统设置的高级运行时区块（权限确认模式等）。 */
  'settings-advanced-runtime': '[data-settings-advanced-runtime]',
  /** 聊天输入框根节点（复用既有属性）。 */
  'chat-conversation': '[data-tour-id="chat-conversation"]',
  'chat-composer': '[data-chat-input-root]',
  'chat-output': '[data-tour-id="chat-output"]',
  'chat-model-run-controls': '[data-tour-id="chat-model-run-controls"]',
  'chat-model-run-menu': '[data-tour-id="chat-model-run-menu"]',
  'chat-add-menu-trigger': '[data-tour-id="chat-add-menu-trigger"]',
  'chat-add-menu': '[data-tour-id="chat-add-menu"]',
  'chat-result-link': '[data-tour-id="chat-result-link"]',
  /** 顶部工作区切换 dock（复用既有属性；无会话时不存在）。 */
  'workspace-dock': '[data-chat-space-dock]',
  'workspace-dock-system': '[data-tour-id="workspace-dock-system"]',
  'workspace-dock-project': '[data-tour-id="workspace-dock-project"]',
  'workspace-dock-browser': '[data-tour-id="workspace-dock-browser"]',
  /** 左侧会话文件夹与工作区成员列表。 */
  'sidebar-workspace-list': '[data-tour-id="sidebar-workspace-list"]',
  /** 无会话时右侧占位页的三种工作区启动入口。 */
  'workspace-launcher-options': '[data-tour-id="workspace-launcher-options"]',
  /** 文件夹行悬浮后出现的添加入口，以及入口弹出的项目工作区按钮。 */
  'sidebar-folder-add': '[data-tour-id="sidebar-folder-add"]',
  'sidebar-folder-add-menu': '[data-tour-id="sidebar-folder-add-menu"]',
  'sidebar-folder-add-project': '[data-tour-id="sidebar-folder-add-project"]',
  'project-setup-open-folder': '[data-tour-id="project-setup-open-folder"]',
  'browser-main-pane': '[data-tour-id="browser-main-pane"]',
  'browser-toolbar': '[data-tour-id="browser-toolbar"]',
  'browser-address': '[data-tour-id="browser-address"]',
  'browser-layout-controls': '[data-tour-id="browser-layout-controls"]',
  'workbench-overview': '[data-tour-id="workbench-overview"]',
  'workbench-file-tree': '[data-tour-id="workbench-file-tree"]',
  'workbench-editor': '[data-tour-id="workbench-editor"]',
  'workbench-bottom-tools': '[data-tour-id="workbench-bottom-tools"]',
  'workbench-command-panel': '[data-tour-id="workbench-command-panel"]',
  'workbench-ai-controls': '[data-tour-id="workbench-ai-controls"]',
} as const satisfies Record<string, string>

export type TourAnchorId = keyof typeof TourAnchorSelectors

export function findTourAnchorElement(id: TourAnchorId): Nullable<HTMLElement> {
  const element = document.querySelector(TourAnchorSelectors[id])
  return element instanceof HTMLElement ? element : null
}
