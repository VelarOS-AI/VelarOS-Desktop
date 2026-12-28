import type { FeatureSummary } from '@velaros-ai/capabilities/features/contracts'
import type { FeatureDefinition } from '@velaros/ipc'

/** 模型能力面由锁定版 Platform 定义。功能中心可独立扩展其展示与分发数据。 */
export function modelFeatureDefinition(feature: FeatureDefinition): FeatureDefinition {
  const {
    schemaVersion,
    category,
    id,
    name,
    description,
    version,
    prompt,
    source,
    diagnostics,
    toolDependencies,
    instructions,
    permissions,
    distributionId,
  } = feature
  return structuredClone({
    schemaVersion,
    ...(category !== undefined && { category }),
    id,
    name,
    description,
    version,
    prompt,
    source,
    diagnostics,
    toolDependencies,
    ...(instructions !== undefined && { instructions }),
    ...(permissions !== undefined && { permissions }),
    ...(distributionId !== undefined && { distributionId }),
  })
}

export function modelFeatureSummary(feature: FeatureSummary): FeatureSummary {
  const { installed, builtin, grants, generation, selected, availableVersion } = feature
  return {
    ...modelFeatureDefinition(feature),
    installed,
    builtin,
    grants: [...grants],
    generation,
    ...(selected !== undefined && { selected }),
    ...(availableVersion !== undefined && { availableVersion }),
  }
}
