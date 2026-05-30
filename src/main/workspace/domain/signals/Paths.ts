import {
  shouldSkipWorkspaceToolDirectory,
  WorkspaceInternalEntryNameSet,
} from '@shared/constants/workspaceVisibility'

/**
 * 归一化用于智能体信号记录的工作区相对路径。
 * 空路径或存在路径穿越风险时返回空值。
 */
export function normalizeWorkspaceRelativePath(raw: string): Nullable<string> {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!rel || rel.includes('..')) {
    return null
  }
  return rel
}

/** 触达进入智能体提示流水线前使用的粗粒度忽略规则。 */
export function shouldIgnoreRelativeWorkspacePath(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/')
  const segments = norm.split('/').filter(Boolean)
  return segments.some(
    (segment, index) =>
      shouldSkipWorkspaceToolDirectory(segment) ||
      (index === segments.length - 1 && WorkspaceInternalEntryNameSet.has(segment)),
  )
}
