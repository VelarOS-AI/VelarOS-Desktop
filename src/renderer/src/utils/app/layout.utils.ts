/** URL 路径按完整路径段解析为页面 id，未知路径使用默认页。 */
import { DefaultPageId, PageDefinitions, type PageId } from '@/pages/registry/pageRegistry'

export interface LayoutState {
  overlay: boolean
  sidebarCollapsed: boolean
  toggleSidebar: () => void
  dismissSidebar: () => void
}

const PagesByPathLength = [...PageDefinitions].sort(
  (left, right) => right.path.length - left.path.length
)

/** 按完整路径段匹配页面，未知地址回到默认页。 */
export function getPageIdFromPath(pathname: string): PageId {
  const path = normalizePathname(pathname)
  return (
    PagesByPathLength.find((page) => path === page.path || path.startsWith(`${page.path}/`))?.id ??
    DefaultPageId
  )
}

function normalizePathname(pathname: string): string {
  if (!pathname) return '/'
  const normalized = pathname.startsWith('/') ? pathname : `/${pathname}`
  return normalized.replace(/\/+$/, '')
}
