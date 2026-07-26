/**
 * Desktop 自持的能力作用域。
 *
 * Kernel 只把作用域标识视为不透明字符串；Workspace 与 Browser 包在 Desktop
 * 组装根注入行为，本模块只描述三个产品表面及其会话语义。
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
