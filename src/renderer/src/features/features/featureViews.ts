/** 外部视图仅使用宿主按安装代次提供的包内资源。路由、菜单和 iframe 共享一份解析结果。 */
import type { DesktopFeature } from '@velaros/ipc'

import { hasEnabledFeature, isFeatureEnabled } from './featureAvailability'

export type FeaturePagePath = `/features/${string}` | `/settings/features/${string}`

export interface FeaturePage {
  slot: 'settings' | 'sidebar'
  path: FeaturePagePath
  label: string
  src: string
}

const installationId = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/iu

export function featureViewUrl(generation: Nullable<string>, view: string): Nullable<string> {
  if (!generation || !installationId.test(generation)) return null
  const parts = view.split('/')
  if (
    parts.some((part) => !part || part === '.' || part === '..' || /[\\:\u0000-\u001f]/u.test(part))
  )
    return null
  return `velaros-feature://${generation}/${parts.map(encodeURIComponent).join('/')}`
}

export function matchesFeatureContext(
  when: LooseOptional<string>,
  features: readonly DesktopFeature[],
  projectBound: boolean
): boolean {
  if (!when) return true
  if (when === 'project.bound') return projectBound
  const dependency = /^dependency\.(.+)\.enabled$/u.exec(when)?.[1]
  return !!dependency && hasEnabledFeature(features, dependency)
}

export function compareContributionKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function getFeaturePages(
  features: readonly DesktopFeature[],
  projectBound: boolean
): FeaturePage[] {
  const pages = features.flatMap((feature) => {
    if (!isFeatureEnabled(feature) || feature.delivery !== 'external') return []
    return (feature.contributes?.pages ?? []).flatMap((page) => {
      if (!matchesFeatureContext(page.when, features, projectBound)) return []
      const src = featureViewUrl(feature.generation, page.view)
      if (!src) return []
      const identity = [feature.id, page.id].map(encodeURIComponent).join('/')
      const path: FeaturePagePath =
        page.slot === 'settings'
          ? `/settings/features/${identity}/${feature.generation}`
          : `/features/${identity}/${feature.generation}`
      return [{ slot: page.slot, path, label: page.label || page.id, src }]
    })
  })
  return pages.sort((a, b) => compareContributionKeys(a.path, b.path))
}
