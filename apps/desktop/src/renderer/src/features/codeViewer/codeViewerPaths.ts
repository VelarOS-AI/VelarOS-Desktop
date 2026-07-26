/** 查看器路径规整：绝对 / 相对聊天路径统一折算成工作区相对路径。 */
import { systemPlatformCompatibility as platformCompatibility } from '@velaros-ai/system-tools/platform-compatibility'

/** 与旧 workbench chat 路径语义对齐：根外绝对路径返回 null,根本身返回 '.'。 */
export function resolveWorkspaceRelativePath(
  path: string,
  workspaceRootPath: string
): Nullable<string> {
  const trimmedPath = path.trim()
  if (!trimmedPath) return null

  if (!platformCompatibility.isAbsolutePathText(trimmedPath))
    return platformCompatibility.stripLeadingPathTextSeparators(trimmedPath.replace(/^\.\//, ''))

  const normalizedPath = platformCompatibility.normalizePathTextForComparison(trimmedPath)
  const normalizedRoot = platformCompatibility.normalizePathTextForComparison(workspaceRootPath)

  if (normalizedPath === normalizedRoot) return '.'
  if (!normalizedPath.startsWith(`${normalizedRoot}/`)) return null

  return normalizedPath.slice(normalizedRoot.length).replace(/^\/+/, '')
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
