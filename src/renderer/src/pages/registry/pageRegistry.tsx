import { AppError } from '@velaros-ai/velaros/core/error'

import { PageDefinitionList } from './pageDefinitions'
import { type PageDefinition, type PageId, PageIds, type PagePath } from './pageTypes'

export function buildStaticPageDefinitions(
  input: readonly PageDefinition[] = PageDefinitionList
): readonly PageDefinition[] {
  const definitions: PageDefinition[] = [...input].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id)
  )
  const expectedIds = new Set<string>(PageIds)
  const seenIds = new Set<string>()
  const seenPaths = new Set<PagePath>()
  const violations: string[] = []

  for (const definition of definitions) {
    if (!expectedIds.has(definition.id)) {
      violations.push(`${definition.id}: 页面 id 未列入 PageIds。`)
      continue
    }

    if (seenIds.has(definition.id)) {
      violations.push(`${definition.id}: 页面 id 重复。`)
      continue
    }

    if (seenPaths.has(definition.path)) {
      violations.push(`${definition.path}: 页面路径重复。`)
      continue
    }
    seenIds.add(definition.id)
    seenPaths.add(definition.path)
  }

  for (const pageId of PageIds) {
    if (!seenIds.has(pageId)) {
      violations.push(`${pageId}: 缺少页面定义。`)
    }
  }

  if (violations.some((violation) => !!violation)) {
    throw new AppError(
      'VALIDATION',
      `页面注册无效：\n${violations.map((violation) => `- ${violation}`).join('\n')}`
    )
  }

  return definitions
}

export const PageDefinitions = buildStaticPageDefinitions()
export const NavigationPages = PageDefinitions.filter((definition) => definition.showInSidebar)
export const DefaultPageId = 'teams' satisfies PageId

export const PagePathById = PageDefinitions.reduce<Record<PageId, PagePath>>(
  (paths, definition) => {
    paths[definition.id] = definition.path
    return paths
  },
  {} as Record<PageId, PagePath>
)

export const DefaultPagePath = PagePathById[DefaultPageId]

export type { PageDefinition, PageId, PagePath, PageRouteContext } from './pageTypes'
export { PageIds } from './pageTypes'
