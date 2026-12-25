/** 主窗口页面路由；设置页由 IPC 的路由构造函数生成深链。 */
export const DesktopPageRoutes = {
  chat: '/chat',
  tasks: '/tasks',
  archive: '/archive',
  profile: '/account/profile',
  'token-usage': '/account/token-usage',
  settings: '/settings',
} as const
