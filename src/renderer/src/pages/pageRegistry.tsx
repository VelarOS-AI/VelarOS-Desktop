import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'

import chatPageDefinition from './chat.page'
import componentLibraryPageDefinition from './component-library.page'
import devConsolePageDefinition from './dev-console.page'
import memoryPageDefinition from './memory.page'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageId,
  PageIds,
  type PagePath,
  type PageRouteRenderContext,
  type PageSessionKind,
} from './pageTypes'
import settingsPageDefinition from './settings.page'
import workbenchPageDefinition from './workbench.page'

interface PageRegistrationModule {
  default: PageDefinition
}

const fallbackPageModules: Record<string, PageRegistrationModule> = {
  './chat.page.tsx': { default: chatPageDefinition },
  './workbench.page.tsx': { default: workbenchPageDefinition },
  './memory.page.tsx': { default: memoryPageDefinition },
  './dev-console.page.tsx': { default: devConsolePageDefinition },
  './component-library.page.tsx': { default: componentLibraryPageDefinition },
  './settings.page.tsx': { default: settingsPageDefinition },
}

const pageModules =
  typeof import.meta.glob === 'function'
    ? import.meta.glob<PageRegistrationModule>('./*.page.tsx', { eager: true })
    : fallbackPageModules

function buildPageDefinitions(): readonly PageDefinition[] {
  const definitions = Object.values(pageModules)
    .map((module) => module.default)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
  const expectedIds = new Set<PageId>(PageIds)
  const seenIds = new Set<PageId>()
  const violations: string[] = []

  for (const definition of definitions) {
    if (!expectedIds.has(definition.id)) {
      violations.push(`${definition.id}: page id is not listed in PageIds.`)
      continue
    }

    if (seenIds.has(definition.id)) {
      violations.push(`${definition.id}: duplicate page id.`)
      continue
    }

    seenIds.add(definition.id)
  }

  for (const pageId of PageIds) {
    if (!seenIds.has(pageId)) {
      violations.push(`${pageId}: missing *.page.tsx registration.`)
    }
  }

  if (violations.length) {
    throw new Error(
      `Invalid page registry:\n${violations.map((violation) => `- ${violation}`).join('\n')}`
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

export function getPageDefinitionForSessionKind(kind: PageSessionKind): PageDefinition | undefined {
  return PageDefinitions.find((definition) => definition.sessionKind === kind)
}

export function getVisibleNavigationPageDefinitions(
  context: PageGateContext
): readonly PageDefinition[] {
  return PageDefinitions.filter(
    (definition) => definition.showInSidebar && isPageVisible(definition, context)
  )
}

export function renderPageRoute(
  definition: PageDefinition,
  context: PageRouteRenderContext,
  gateContext: PageGateContext
): ReactElement | null {
  if (!isPageVisible(definition, gateContext)) {
    return <Navigate to={DefaultPagePath} replace />
  }

  if (definition.sessionKind && definition.sessionKind !== context.currentSessionKind) {
    return null
  }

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
  PageSessionKind,
} from './pageTypes'
