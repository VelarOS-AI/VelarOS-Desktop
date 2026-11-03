// 从已持久化的工作区成员派生最近项目，不创建第二份历史存储。
import { isRootBoundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import type { ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat'

const RecentProjectLimit = 8

export function buildRecentProjectOptions(
  sessions: ReadonlyArray<
    Pick<ChatSessionListItem, 'workspaceSpace' | 'workspaceRoot' | 'updatedAt'>
  >
): Array<{ path: string; name: string }> {
  const seen = new Set<string>()
  const projects: Array<{ path: string; name: string }> = []
  for (const session of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const path = session.workspaceRoot?.trim()
    if (!path || !isRootBoundSpace(session.workspaceSpace)) continue
    const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
    const key =
      /^[a-z]:\//i.test(normalized) || normalized.startsWith('//')
        ? normalized.toLowerCase()
        : normalized
    if (seen.has(key)) continue
    seen.add(key)
    projects.push({ path, name: normalized.split('/').at(-1) || path })
    if (projects.length >= RecentProjectLimit) break
  }
  return projects
}
