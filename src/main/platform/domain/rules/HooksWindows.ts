/** 冷启动窗口完成水合并订阅 Hook 通道的等待上限。 */
export const HookRendererBridgeReadyTimeoutMs = 15_000

/** 主窗口页面路由；设置页由 IPC 的路由构造函数生成深链。 */
export const HookPageRoutes = {
  chat: '/chat',
  tasks: '/tasks',
  archive: '/archive',
  profile: '/account/profile',
  'token-usage': '/account/token-usage',
  mods: '/mods',
  settings: '/settings',
} as const
