import type { ChatFolderSurfaceScope } from './chatTypes'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 兼容读取旧 `{ surface: 'workbench', projectRoot }`，运行态只保留通用资源身份。 */
export function normalizeChatFolderSurfaceScope(value: unknown): Nullable<ChatFolderSurfaceScope> {
  if (!isRecord(value) || typeof value.surface !== 'string') return null
  const surface = value.surface.trim()
  if (!surface) return null

  const resourceIdCandidate =
    typeof value.resourceId === 'string'
      ? value.resourceId
      : typeof value.projectRoot === 'string'
        ? value.projectRoot
        : ''
  const resourceId = resourceIdCandidate.trim()
  const metadata = isRecord(value.metadata) ? value.metadata : undefined

  return {
    surface: surface === 'workbench' ? 'project' : surface,
    ...(resourceId ? { resourceId } : {}),
    ...(metadata ? { metadata } : {}),
  }
}

export function getChatFolderSurfaceActiveKey(surfaceScope: ChatFolderSurfaceScope): string {
  return [surfaceScope.surface.trim(), surfaceScope.resourceId?.trim() ?? ''].join(':')
}
