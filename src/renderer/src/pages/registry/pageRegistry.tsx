import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'

import { AppError } from '@velaros/core/error'

import { PageDefinitionList } from './pageDefinitions'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageId,
  PageIds,
  type PagePath,
  type PageRouteRenderContext,
  type PageRuntimeSessionKind,
  type PageSessionKind,
} from './pageTypes'

function buildPageDefinitions(): readonly PageDefinition[] {
  const definitions = [...PageDefinitionList].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id)
  )
  const expectedIds = new Set<PageId>(PageIds)
  const seenIds = new Set<PageId>()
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

    seenIds.add(definition.id)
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

export const PageDefinitions = buildPageDefinitions()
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

export function getPageDefinition(pageId: PageId): PageDefinition {
  return PageDefinitionById[pageId]
}

export function getPageDefinitionForSessionKind(
  kind: PageSessionKind
): LooseOptional<PageDefinition> {
  return PageDefinitions.find((definition) => definition.sessionKind === kind)
}

export function getVisibleNavigationPageDefinitions(
  context: PageGateContext
): readonly PageDefinition[] {
  return PageDefinitions.filter(
    (definition) => definition.showInSidebar && isPageVisible(definition, context)
  )
}

export function canRenderPageForRuntimeSession(
  definition: PageDefinition,
  currentSessionKind: PageRuntimeSessionKind
): boolean {
  if (!definition.sessionKind) return true
  if (definition.sessionKind === currentSessionKind) return true

  return definition.sessionKind === 'chat' && currentSessionKind === 'memory'
}

export function renderPageRoute(
  definition: PageDefinition,
  context: PageRouteRenderContext,
  gateContext: PageGateContext
): LooseOptional<ReactElement> {
  if (!isPageVisible(definition, gateContext)) return <Navigate to={DefaultPagePath} replace />

  if (!canRenderPageForRuntimeSession(definition, context.currentSessionKind)) return null

  return definition.render(context)
}

export { isPageVisible, PageIds }
export type {
  PageDefinition,
  PageDevGate,
  PageGateContext,
  PageId,
  PagePath,
  PageRouteRenderContext,
  PageRuntimeSessionKind,
  PageSessionKind,
} from './pageTypes'
