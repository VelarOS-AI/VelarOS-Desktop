/**
 * Desktop 自持的能力作用域。
 *
 * Kernel 只把作用域标识视为不透明字符串；Workspace 与 Browser 包在 Desktop
 * 组装根注入行为，本模块只描述各产品表面及其会话语义。
 *
 * 枚举值是**空间全集**（不是「用户当前能看见哪些空间」）：可见性由
 * `SpaceDescriptor.availability` 声明，未启用的空间照样是合法的持久化/IPC 取值，
 * 否则存量会话在门开合之间会变成非法值。
 */
export const WorkspaceSpaceKind = {
  Project: 'project',
  Browser: 'browser',
  System: 'system',
  /** VelarOS AI 游戏引擎项目空间（仅在对应 mod 激活时可见）。 */
  Game: 'game',
  /** 外部 agent 引擎空间（Claude Code / Codex 等以执行体身份接管一条会话）。 */
  Engine: 'engine',
} as const

export type WorkspaceSpaceKind = (typeof WorkspaceSpaceKind)[keyof typeof WorkspaceSpaceKind]

export const WorkspaceSpaceKindValues = Object.values(WorkspaceSpaceKind)

export function isWorkspaceSpaceKind(value: unknown): value is WorkspaceSpaceKind {
  return (
    typeof value === 'string' && (WorkspaceSpaceKindValues as readonly string[]).includes(value)
  )
}

export function resolveWorkspaceSpaceKind(
  value: unknown,
  fallback: WorkspaceSpaceKind = WorkspaceSpaceKind.System,
  label = 'capability scope'
): WorkspaceSpaceKind {
  return parseOptionalWorkspaceSpaceKind(value, label) ?? fallback
}

export function parseOptionalWorkspaceSpaceKind(
  value: unknown,
  label = 'capability scope'
): WorkspaceSpaceKind | undefined {
  if (value === undefined || value === null) return undefined
  return assertWorkspaceSpaceKind(value, label)
}

export function assertWorkspaceSpaceKind(
  value: unknown,
  label = 'capability scope'
): WorkspaceSpaceKind {
  if (!isWorkspaceSpaceKind(value)) {
    throw new TypeError(`${label} must be one of: ${WorkspaceSpaceKindValues.join(', ')}`)
  }
  return value
}
