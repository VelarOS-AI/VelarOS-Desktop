import { AppError } from '@velaros-ai/core/error'
import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'

import { PageDefinitionList } from './pageDefinitions'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageId,
  PageIds,
  type PagePath,
  type PageRouteContext,
  type PageRuntimeSessionKind,
  type PageSessionKind,
  RequiredHostPageIds,
} from './pageTypes'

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

  for (const pageId of RequiredHostPageIds) {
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
export const Pages = PageDefinitions
export const DefaultPageId = 'chat' satisfies PageId

export const PageDefinitionById = PageDefinitions.reduce<Record<PageId, PageDefinition>>(
  (definitions, definition) => {
    definitions[definition.id] = definition
    return definitions
  },
  {} as Record<PageId, PageDefinition>
)

export const PagePathById = PageDefinitions.reduce<Record<PageId, PagePath>>(
  (paths, definition) => {
    paths[definition.id] = definition.path
    return paths
  },
  {} as Record<PageId, PagePath>
)

export const DefaultPagePath = PagePathById[DefaultPageId]

export function getPageDefinition(
  pageId: PageId,
  definitions: readonly PageDefinition[] = PageDefinitions
): PageDefinition {
  return (
    definitions.find((definition) => definition.id === pageId) ?? PageDefinitionById[DefaultPageId]
  )
}

export function getPageDefinitionForSessionKind(
  kind: PageSessionKind,
  definitions: readonly PageDefinition[] = PageDefinitions
): LooseOptional<PageDefinition> {
  return definitions.find((definition) => definition.sessionKind === kind)
}

export function getVisibleNavigationPageDefinitions(
  context: PageGateContext,
  definitions: readonly PageDefinition[] = PageDefinitions
): readonly PageDefinition[] {
  return definitions.filter(
    (definition) => definition.showInSidebar && isPageVisible(definition, context)
  )
}

export function canRenderPageForRuntimeSession(
  definition: PageDefinition,
  currentSessionKind: PageRuntimeSessionKind
): boolean {
  if (!definition.sessionKind) return true
  return definition.sessionKind === currentSessionKind
}

export function renderPageRoute(
  definition: PageDefinition,
  context: PageRouteContext,
  gateContext: PageGateContext
): LooseOptional<ReactElement> {
  if (!isPageVisible(definition, gateContext)) return <Navigate to={DefaultPagePath} replace />
  if (!canRenderPageForRuntimeSession(definition, context.currentSessionKind)) return null

  return definition.render(context)
}

export type {
  PageDefinition,
  PageDevGate,
  PageGateContext,
  PageId,
  PagePath,
  PageRouteContext,
  PageRuntimeSessionKind,
  PageSessionKind,
} from './pageTypes'
export { isPageVisible, PageIds } from './pageTypes'
