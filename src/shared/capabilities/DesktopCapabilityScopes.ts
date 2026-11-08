/**
 * Desktop 自持的能力作用域。
 *
 * Kernel 只把作用域标识视为不透明字符串；Workspace 与 Browser 包在 Desktop
 * 组装根注入行为；本模块只声明内置身份，登记与校验由空间描述注册表持有。
 */
export const WorkspaceSpaceKind = {
  Project: 'project',
  Browser: 'browser',
  System: 'system',
} as const

/** 内置身份保持具名常量；Feature 可以注册自己的不透明工作区身份。 */
export type WorkspaceSpaceKind = string
