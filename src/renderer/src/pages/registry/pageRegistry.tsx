import { AppError } from '@velaros-ai/core/error'
import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'

import { PageDefinitionList } from './pageDefinitions'
import {
  type BuiltinPageId,
  isNamespacedModPageDefinition,
  isPageGatePending,
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageId,
  PageIds,
  type PagePath,
  type PageRouteHostContext,
  type PageRouteRenderContext,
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
    if (!expectedIds.has(definition.id) && !isNamespacedModPageDefinition(definition)) {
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
    if (!definition.labelKey && !definition.label) {
      violations.push(`${definition.id}: 页面缺少 labelKey / label。`)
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

export const PageDefinitionById = PageDefinitions.reduce<Record<BuiltinPageId, PageDefinition>>(
  (definitions, definition) => {
    definitions[definition.id as BuiltinPageId] = definition
    return definitions
  },
  {} as Record<BuiltinPageId, PageDefinition>
)

export const PagePathById = PageDefinitions.reduce<Record<BuiltinPageId, PagePath>>(
  (paths, definition) => {
    paths[definition.id as BuiltinPageId] = definition.path
    return paths
  },
  {} as Record<BuiltinPageId, PagePath>
)

export const DefaultPagePath = PagePathById[DefaultPageId]

/**
 * 静态页 + 当前外部页组成一份运行时快照。
 *
 * 动态页若撞静态 id/path、彼此撞 id/path、伪造 Host 派生关系，全部 fail closed（不注册）。
 * 这份函数不抛，避免一个坏 Mod 把整个应用路由树砸掉。
 */
export function buildRuntimePageDefinitions(
  dynamicDefinitions: readonly PageDefinition[]
): readonly PageDefinition[] {
  const staticIds = new Set(PageDefinitions.map((definition) => definition.id))
  const staticPaths = new Set(PageDefinitions.map((definition) => definition.path))
  const idCounts = new Map<string, number>()
  const pathCounts = new Map<string, number>()
  for (const definition of dynamicDefinitions) {
    idCounts.set(definition.id, (idCounts.get(definition.id) ?? 0) + 1)
    pathCounts.set(definition.path, (pathCounts.get(definition.path) ?? 0) + 1)
  }

  const accepted = dynamicDefinitions.filter(
    (definition) =>
      isNamespacedModPageDefinition(definition) &&
      (!!definition.label || !!definition.labelKey) &&
      !staticIds.has(definition.id) &&
      !staticPaths.has(definition.path) &&
      idCounts.get(definition.id) === 1 &&
      pathCounts.get(definition.path) === 1
  )

  return [...PageDefinitions, ...accepted].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id)
  )
}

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

export function findPageDefinitionForExactPath(
  pathname: string,
  definitions: readonly PageDefinition[] = PageDefinitions
): LooseOptional<PageDefinition> {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/u, '') : pathname
  return definitions.find((definition) => definition.path === normalized)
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
  context: PageRouteHostContext,
  gateContext: PageGateContext
): LooseOptional<ReactElement> {
  if (isPageGatePending(definition, gateContext)) return null
  if (!isPageVisible(definition, gateContext)) return <Navigate to={DefaultPagePath} replace />

  if (!canRenderPageForRuntimeSession(definition, context.currentSessionKind)) return null

  const {
    invokeModCapability,
    patchModSettings,
    readModSettings,
    ...sharedContext
  } = context
  const renderContext: PageRouteRenderContext = definition.ownerModId
    ? {
        ...sharedContext,
        modCapabilities: {
          invoke: (request) =>
            invokeModCapability({
              ...request,
              contributionId: definition.id,
              modId: definition.ownerModId!,
            }),
        },
        modSettings: {
          read: () => readModSettings(definition.ownerModId!),
          patch: (values) => patchModSettings(definition.ownerModId!, values),
        },
      }
    : sharedContext

  return definition.render(renderContext)
}

export type {
  BuiltinPageId,
  PageDefinition,
  PageDevGate,
  PageGateContext,
  PageId,
  PagePath,
  PageRouteHostContext,
  PageRouteRenderContext,
  PageRuntimeSessionKind,
  PageSessionKind,
} from './pageTypes'
export { isExternalModPagePath, isPageGatePending, isPageVisible, PageIds } from './pageTypes'
