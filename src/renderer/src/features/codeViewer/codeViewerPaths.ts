import { currentPlatform as platformCompatibility } from '@velaros-ai/velaros/core/platform'
/** 查看器路径规整：绝对 / 相对聊天路径统一折算成工作区相对路径。 */

/** 根外绝对路径返回 null，根本身返回 '.'；包含关系与平台路径规则共用一个实现。 */
export function resolveWorkspaceRelativePath(
  path: string,
  workspaceRootPath: string
): Nullable<string> {
  const trimmedPath = path.trim()
  if (!trimmedPath) return null

  if (!platformCompatibility.isAbsolutePathText(trimmedPath))
    return platformCompatibility.stripLeadingPathTextSeparators(trimmedPath.replace(/^\.\//, ''))

  return platformCompatibility.relativePathTextInside(trimmedPath, workspaceRootPath)
}

export function normalizeWorkspaceRootPath(path: LooseOptional<string>): string {
  const trimmed = path?.trim()
  return trimmed ? platformCompatibility.normalizePathTextForComparison(trimmed) : ''
}

export function fileNameOfPath(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const name = normalized.split('/').pop()
  return name || normalized || path
}

export function fileExtensionOfPath(path: string): string {
  const name = fileNameOfPath(path)
  const dotIndex = name.lastIndexOf('.')
  return dotIndex > 0 ? name.slice(dotIndex + 1).toLowerCase() : ''
}
