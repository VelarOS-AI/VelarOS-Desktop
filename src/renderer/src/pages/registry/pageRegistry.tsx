import type { ReactElement } from 'react'
import { Navigate } from 'react-router-dom'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'
import type { DesktopFeature } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { FeatureView } from '@/features/features/FeatureView'
import { hasEnabledFeature } from '@/features/features/featureAvailability'
import { getFeaturePages } from '@/features/features/featureViews'

import { PageDefinitionList } from './pageDefinitions'
import {
  type PageDefinition,
  type PageId,
  PageIds,
  type PagePath,
  type NavigationPage,
  type NavigationPageId,
  type PageRouteContext,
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
export const DefaultPageId = 'chat' satisfies PageId

export const PagePathById = PageDefinitions.reduce<Record<PageId, PagePath>>(
  (paths, definition) => {
    paths[definition.id] = definition.path
    return paths
  },
  {} as Record<PageId, PagePath>
)

export const DefaultPagePath = PagePathById[DefaultPageId]

interface PageRoute {
  path: PagePath
  render: (context: PageRouteContext) => Nullable<ReactElement>
}

const settingsDefinition = PageDefinitions.find((definition) => definition.id === 'settings')!

// 贡献路径含编码后的包名。路由只匹配宿主前缀，具体页面必须完整匹配当前安装代次。
const featureRoutes: readonly PageRoute[] = [
  {
    path: '/features/*',
    render: ({ featureRoute: { page, pending } }) => {
      if (page?.slot === 'sidebar')
        return <FeatureView key={page.path} src={page.src} label={page.label} />
      return pending ? null : <Navigate to={DefaultPagePath} replace />
    },
  },
  {
    path: '/settings/features/*',
    render: (context) => {
      const { page, pending } = context.featureRoute
      if (page?.slot === 'settings') {
        return settingsDefinition.render({
          ...context,
          settings: { ...context.settings, activeFeaturePage: page },
        })
      }
      return pending ? null : <Navigate to={`${PagePathById.settings}?tab=features`} replace />
    },
  },
]

export function createPageRegistry(features: readonly DesktopFeature[], projectBound: boolean) {
  const builtinPages = PageDefinitions.filter(
    (page) => !page.featureId || hasEnabledFeature(features, page.featureId)
  )
  const featurePages = getFeaturePages(features, projectBound)
  const navigationPages: NavigationPage[] = [
    ...builtinPages.filter((page) => page.showInSidebar),
    ...featurePages
      .filter((page) => page.slot === 'sidebar')
      .map(({ path, label }) => ({ id: path, label, icon: PuzzlePieceIcon })),
  ]
  return {
    PageDefinitions: [...builtinPages, ...featureRoutes],
    NavigationPages: navigationPages,
    settingsPages: featurePages.filter((page) => page.slot === 'settings'),
    findFeaturePage: (pathname: string) => featurePages.find((page) => page.path === pathname),
    pathFor: (id: NavigationPageId) =>
      builtinPages.find((page) => page.id === id)?.path ??
      featurePages.find((page) => page.path === id)?.path,
  }
}

export type PageRegistry = ReturnType<typeof createPageRegistry>

export type { PageDefinition, PageId, PagePath, PageRouteContext } from './pageTypes'
export { PageIds } from './pageTypes'
