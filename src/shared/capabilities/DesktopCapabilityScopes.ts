import { isPresent, isString } from '@velaros-ai/velaros/core'

/**
 * Desktop 自持的能力作用域。
 *
 * Kernel 只把作用域标识视为不透明字符串；Workspace 与 Browser 包在 Desktop
 * 组装根注入行为，本模块只描述各产品表面及其会话语义。
 */
export const WorkspaceSpaceKind = {
  Project: 'project',
  Browser: 'browser',
  System: 'system',
} as const

/** 内置身份保持具名常量；Feature 可以注册自己的不透明工作区身份。 */
export type WorkspaceSpaceKind = string

const WorkspaceSpaceKindValues: string[] = Object.values(WorkspaceSpaceKind)

/** 与工作区描述表同步身份；Feature 只通过描述表的注册入口调用。 */
export function registerWorkspaceSpaceKind(id: WorkspaceSpaceKind): () => void {
  WorkspaceSpaceKindValues.push(id)
  return () => {
    const index = WorkspaceSpaceKindValues.indexOf(id)
    if (index >= 0) WorkspaceSpaceKindValues.splice(index, 1)
  }
}

export function isWorkspaceSpaceKind(value: unknown): value is WorkspaceSpaceKind {
  return isString(value) && (WorkspaceSpaceKindValues as readonly string[]).includes(value)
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
    isString(value) ? (RetiredWorkspaceSpaceKinds.get(value) ?? value) : value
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
  if (!isPresent(value)) return undefined
  return assertWorkspaceSpaceKind(value, label)
}

function assertWorkspaceSpaceKind(value: unknown, label = 'capability scope'): WorkspaceSpaceKind {
  if (!isWorkspaceSpaceKind(value)) {
    throw new TypeError(`${label} must be one of: ${WorkspaceSpaceKindValues.join(', ')}`)
  }
  return value
}
