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
  /** 工作台项目管理页。 */
  'workbench-project-manager': '[data-tour-id="workbench-project-manager"]',
  'workbench-project-actions': '[data-tour-id="workbench-project-actions"]',
  'workbench-project-list': '[data-tour-id="workbench-project-list"]',
  /** 侧边栏下半区：会话工具、工作区成员列表与文件夹新增菜单。 */
  'sidebar-session-overview': '[data-tour-id="sidebar-session-overview"]',
  'sidebar-session-search': '[data-tour-id="sidebar-session-search"]',
  'sidebar-session-search-panel': '[data-tour-id="sidebar-session-search-panel"]',
  'sidebar-session-new-folder': '[data-tour-id="sidebar-session-new-folder"]',
  'sidebar-workspace-list': '[data-tour-id="sidebar-workspace-list"]',
  'sidebar-folder-add': '[data-tour-id="sidebar-folder-add"]',
  'sidebar-demo-folder-add': '[data-tour-id="sidebar-demo-folder-add"]',
  'sidebar-folder-add-menu': '[data-tour-id="sidebar-folder-add-menu"]',
  'sidebar-folder-archive': '[data-tour-id="sidebar-folder-archive"]',
  'sidebar-folder-archive-confirm': '[data-tour-id="sidebar-folder-archive-confirm"]',
  /** 侧边栏底部账号入口（重开新手引导的入口）。 */
  'sidebar-account': '[data-tour-id="sidebar-account"]',
  'sidebar-account-archive': '[data-tour-id="sidebar-account-archive"]',
  'sidebar-account-tour': '[data-tour-id="sidebar-account-tour"]',
  'sidebar-desktop-update': '[data-tour-id="sidebar-desktop-update"]',
  /** 归档页中本次引导演示的会话组及恢复动作。 */
  'archive-demo-session': '[data-tour-id="archive-demo-session"]',
  'archive-demo-restore': '[data-tour-id="archive-demo-restore"]',
  /** 设置页顶部 tab 触发器（value 与 SettingsTab 一致）。 */
  'settings-tab-plugins': '[data-tour-id="settings-tab-plugins"]',
  'settings-tab-model': '[data-tour-id="settings-tab-model"]',
  'settings-tab-memory': '[data-tour-id="settings-tab-memory"]',
  'settings-tab-skills': '[data-tour-id="settings-tab-skills"]',
  'settings-navigation': '[data-tour-id="settings-navigation"]',
  /** 插件市场里的单个插件卡片。 */
  'plugin-marketplace-options': '[data-tour-id="plugin-marketplace-options"]',
  'plugin-card-airjelly-injector': '[data-tour-id="plugin-card-airjelly-injector"]',
  /** 用户主动选择后才进入的进阶功能实际页面。 */
  'scheduled-task-options': '[data-tour-id="scheduled-task-options"]',
  'scheduled-task-create': '[data-tour-id="scheduled-task-create"]',
  'scheduled-task-list': '[data-tour-id="scheduled-task-list"]',
  'background-task-list': '[data-tour-id="background-task-list"]',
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
  'chat-add-menu-plugins': '[data-tour-id="chat-add-menu-plugins"]',
  'chat-add-menu-rendering': '[data-tour-id="chat-add-menu-rendering"]',
  'chat-plugin-office': '[data-tour-id="chat-plugin-office"]',
  'chat-rendering-widget': '[data-tour-id="chat-rendering-widget"]',
  'chat-rendering-html-artifact': '[data-tour-id="chat-rendering-html-artifact"]',
  'chat-result-link': '[data-tour-id="chat-result-link"]',
  /** 顶部工作区切换 dock（复用既有属性；无会话时不存在）。 */
  'workspace-dock': '[data-chat-space-dock]',
  'workspace-dock-system': '[data-tour-id="workspace-dock-system"]',
  'workspace-dock-project': '[data-tour-id="workspace-dock-project"]',
  'workspace-dock-browser': '[data-tour-id="workspace-dock-browser"]',
  /** 右侧无会话占位页的三种工作区启动入口。 */
  'workspace-launcher-options': '[data-tour-id="workspace-launcher-options"]',
  'project-setup-folder-actions': '[data-tour-id="project-setup-folder-actions"]',
  'browser-main-pane': '[data-tour-id="browser-main-pane"]',
  'browser-automation-stage': '[data-tour-id="browser-automation-stage"]',
  'browser-start-search': '[data-tour-id="browser-start-search"]',
  'browser-toolbar': '[data-tour-id="browser-toolbar"]',
  'browser-address': '[data-tour-id="browser-address"]',
  'browser-element-picker-button': '[data-tour-id="browser-element-picker-button"]',
  'chat-browser-element-selection': '[data-plugin-id="browser-element"]',
  'browser-layout-controls': '[data-tour-id="browser-layout-controls"]',
  'workbench-overview': '[data-tour-id="workbench-overview"]',
  'workbench-file-tree': '[data-tour-id="workbench-file-tree"]',
  'workbench-editor': '[data-tour-id="workbench-editor"]',
  'workbench-bottom-tools': '[data-tour-id="workbench-bottom-tools"]',
  'workbench-command-panel': '[data-tour-id="workbench-command-panel"]',
  'workbench-ai-controls': '[data-tour-id="workbench-ai-controls"]',
  'workbench-codegraph-choice': '[data-tour-id="workbench-codegraph-choice"]',
} as const satisfies Record<string, string>

export type TourAnchorId = keyof typeof TourAnchorSelectors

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

function findLatestAssistantResultLink(): Nullable<HTMLElement> {
  const outputSelector = TourAnchorSelectors['chat-output']
  const linkSelector = TourAnchorSelectors['chat-result-link']
  const outputs = Array.from(document.querySelectorAll<HTMLElement>(outputSelector)).filter(
    hasRenderedBox
  )

  // 同一会话可能经历全屏/分栏切换，DOM 中会暂时同时存在旧输出区和当前输出区。
  // 从当前仍有布局的输出区倒序寻找，再从最后一条助手回答倒序寻找，避免永远命中
  // 首次生成的文件链接。
  for (let outputIndex = outputs.length - 1; outputIndex >= 0; outputIndex -= 1) {
    const output = outputs[outputIndex]
    const assistantMessages = Array.from(
      output.querySelectorAll<HTMLElement>('[data-message-role="assistant"]')
    )

    for (let messageIndex = assistantMessages.length - 1; messageIndex >= 0; messageIndex -= 1) {
      const links = Array.from(
        assistantMessages[messageIndex].querySelectorAll<HTMLElement>(linkSelector)
      ).filter(hasRenderedBox)
      const latestLink = links[links.length - 1]
      if (latestLink) return latestLink
    }

    const outputLinks = Array.from(output.querySelectorAll<HTMLElement>(linkSelector)).filter(
      hasRenderedBox
    )
    const latestOutputLink = outputLinks[outputLinks.length - 1]
    if (latestOutputLink) return latestOutputLink
  }

  const renderedLinks = Array.from(document.querySelectorAll<HTMLElement>(linkSelector)).filter(
    hasRenderedBox
  )
  return renderedLinks[renderedLinks.length - 1] ?? null
}

export function findTourAnchorElement(id: TourAnchorId): Nullable<HTMLElement> {
  if (id === 'chat-result-link') return findLatestAssistantResultLink()

  const elements = Array.from(document.querySelectorAll<HTMLElement>(TourAnchorSelectors[id]))
  return elements.find(hasRenderedBox) ?? elements[0] ?? null
}

/**
 * 滚轮桥接不能沿用普通锚点的“第一个可见元素”策略。同一聊天会在全屏、分栏切换时
 * 短暂保留多个输出区；真正承载当前消息的通常是最后挂载且确实产生溢出的那个。
 */
export function selectTourScrollTargetElement(
  elements: readonly HTMLElement[]
): Nullable<HTMLElement> {
  const rendered = elements.filter(hasRenderedBox)
  const candidates = rendered.isEmpty ? elements : rendered

  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const candidate = candidates[index]
    if (
      candidate.scrollHeight > candidate.clientHeight + 1 ||
      candidate.scrollWidth > candidate.clientWidth + 1
    )
      return candidate
  }

  return candidates.at(-1) ?? null
}

export function findTourScrollTargetElement(id: TourAnchorId): Nullable<HTMLElement> {
  const elements = Array.from(document.querySelectorAll<HTMLElement>(TourAnchorSelectors[id]))
  return selectTourScrollTargetElement(elements)
}
