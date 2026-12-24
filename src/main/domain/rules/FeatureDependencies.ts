import type { DesktopFeature } from '@velaros/ipc'
import { featureManifestSdk, type FeatureManifestV2 } from '@velaros/ipc/feature-contract'

/** 窗口和主进程动作共用当前可用的贡献，包括可选依赖的版本限制。 */
export function availableContributions(
  feature: DesktopFeature,
  installed: readonly DesktopFeature[],
  active: ReadonlySet<string>
): NonNullable<DesktopFeature['contributes']> {
  const contributions = feature.contributes ?? {}
  const dependencies = new Map(
    (feature.featureDependencies ?? []).map((dependency) => [dependency.id, dependency])
  )
  const available = (id: string) => {
    const requirement = dependencies.get(id)
    const provider = installed.find((item) => item.id === id)
    return (
      !!requirement &&
      !!provider &&
      active.has(id) &&
      featureManifestSdk.satisfiesVersion(provider.version, requirement.version)
    )
  }
  const matches = (when?: string) => {
    if (!when || when === 'project.bound') return true
    const id = /^dependency\.(.+)\.enabled$/u.exec(when)?.[1]
    return !!id && available(id)
  }
  return {
    ...contributions,
    ...(contributions.pages && { pages: contributions.pages.filter((page) => matches(page.when)) }),
    ...(contributions.actions && {
      actions: contributions.actions.filter(
        (action) =>
          matches(action.when) &&
          (!action.call.featureId ||
            action.call.featureId === feature.id ||
            available(action.call.featureId))
      ),
    }),
  }
}

/** 缺失或版本不符的必需依赖逐级暂停消费者，偏好仍予保留，可在依赖恢复时再次生效。 */
export function enabledFeatureIds(
  features: ReadonlyArray<
    Pick<DesktopFeature, 'id' | 'installed' | 'version' | 'featureDependencies'>
  >,
  requested: (id: string) => boolean
): Set<string> {
  const installed = new Map(
    features.filter((item) => item.installed).map((item) => [item.id, item])
  )
  const active = new Set([...installed.keys()].filter(requested))
  let changed: boolean
  do {
    changed = false
    for (const id of active) {
      const missing = installed
        .get(id)
        ?.featureDependencies?.some(
          (dependency) =>
            !dependency.optional &&
            (!active.has(dependency.id) ||
              !featureManifestSdk.satisfiesVersion(
                installed.get(dependency.id)!.version,
                dependency.version
              ))
        )
      if (missing) {
        active.delete(id)
        changed = true
      }
    }
  } while (changed)
  return active
}

export function manifestForHostFeature(
  feature: Pick<DesktopFeature, 'id' | 'version' | 'name' | 'description'>
): FeatureManifestV2 {
  const { id, version, name, description } = feature
  return { schemaVersion: 2, hostApi: '*', id, version, name, description }
}
