/**
 * Desktop 自持的能力作用域。
 *
 * Kernel 只把作用域标识视为不透明字符串；Workspace 与 Browser 包在 Desktop
 * 组装根注入行为，本模块只描述各产品表面及其会话语义。
 *
 * 枚举值是**空间全集**（不是「用户当前能新建哪些空间」）：运行门关着的空间照样是合法的
 * 持久化/IPC 取值，否则存量会话在门开合之间会变成非法值。
 */
export const WorkspaceSpaceKind = {
  Project: 'project',
  Browser: 'browser',
  System: 'system',
} as const

export type WorkspaceSpaceKind = (typeof WorkspaceSpaceKind)[keyof typeof WorkspaceSpaceKind]

export const WorkspaceSpaceKindValues = Object.values(WorkspaceSpaceKind)

export function isWorkspaceSpaceKind(value: unknown): value is WorkspaceSpaceKind {
  return (
    typeof value === 'string' && (WorkspaceSpaceKindValues as readonly string[]).includes(value)
  )
}

/**
 * 已下线空间在存量数据里的值，读盘时落到的现存空间。外部引擎会话本来就绑在项目根上，读成项目
 * 会话：旧对话照样能打开，接着由当前 Platform 执行。
 */
const RetiredWorkspaceSpaceKinds: ReadonlyMap<string, WorkspaceSpaceKind> = new Map([
  ['engine', WorkspaceSpaceKind.Project],
])

/** 读盘用：已下线空间的旧值先换成现存空间，再按全集校验。 */
export function resolveStoredWorkspaceSpaceKind(value: unknown): WorkspaceSpaceKind {
  return resolveWorkspaceSpaceKind(
    typeof value === 'string' ? (RetiredWorkspaceSpaceKinds.get(value) ?? value) : value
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
