/**
 * Hash 路由与页面 id 互转：`getPageFromPath` 按最长前缀匹配，避免父子路径误判。
 */
import {
  DefaultPagePath,
  type PageDefinition,
  type PageId,
  PagePathById,
  Pages,
} from '@/config/pages.config'

function normalizePathname(pathname: string): string {
  if (!pathname) return '/'

  const normalizedPathname = pathname.startsWith('/') ? pathname : `/${pathname}`
  if (normalizedPathname.length === 1) return normalizedPathname

  return normalizedPathname.replace(/\/+$/, '')
}

function matchesPagePath(pathname: string, pagePath: string): boolean {
  const normalizedPathname = normalizePathname(pathname)
  const normalizedPagePath = normalizePathname(pagePath)

  return (
    normalizedPathname === normalizedPagePath ||
    normalizedPathname.startsWith(`${normalizedPagePath}/`)
  )
}

export function getPagePath(
  pageId: PageId,
  definitions: readonly PageDefinition[] = Pages
): string {
  return (
    definitions.find((definition) => definition.id === pageId)?.path ??
    (pageId in PagePathById ? PagePathById[pageId as keyof typeof PagePathById] : DefaultPagePath)
  )
}

function getPageFromPath(
  pathname: string,
  definitions: readonly PageDefinition[] = Pages
): PageDefinition {
  const matchedPage = [...definitions]
    .sort((left, right) => right.path.length - left.path.length)
    .find((page) => matchesPagePath(pathname, page.path))

  return matchedPage ?? Pages[0]!
}

export function getPageIdFromPath(
  pathname: string,
  definitions: readonly PageDefinition[] = Pages
): PageId {
  return getPageFromPath(pathname, definitions).id
}

export interface LayoutState {
  sidebarCollapsed: boolean
  setSidebarCollapsed: (collapsed: boolean) => void
  toggleSidebar: () => void
}
