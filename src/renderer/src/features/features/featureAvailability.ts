import type { DesktopFeature } from '@velaros/ipc'

/** ID 来自发行清单。Lite / Pro 的默认选择由宿主目录决定。 */
export const DesktopFeatureIds = {
  tasks: 'scheduled-tasks',
  people: 'people',
  memory: 'memory',
  mcpServer: 'mcp-server',
  visualization: 'visualization',
  feedback: '@velaros-ai/skill-problem-feedback',
  project: '@velaros-ai/skill-project',
  browser: '@velaros-ai/skill-browser',
  office: '@velaros-ai/skill-office',
  development: '@velaros-ai/skill-feature-development',
  computer: '@velaros-ai/skill-computeruse',
  markitdown: '@velaros-ai/skill-markitdown',
  toolSetup: '@velaros-ai/skill-tool-setup',
} as const

type FeatureKind = 'skill' | 'tool' | 'extension'

/** 按功能分组，来源、安装状态和授权独立。扩展可能同时附带工具和说明。 */
export function featureKind(feature: DesktopFeature): FeatureKind {
  const ui = feature.contributes
  if (
    ui ||
    (feature.builtin &&
      [
        DesktopFeatureIds.people,
        DesktopFeatureIds.tasks,
        DesktopFeatureIds.memory,
        DesktopFeatureIds.mcpServer,
        DesktopFeatureIds.visualization,
      ].some((id) => id === feature.id))
  )
    return 'extension'
  if (
    (feature.toolDependencies?.length &&
      (feature.builtin || feature.id.startsWith('local-tool-'))) ||
    feature.grants?.length ||
    (feature.distributionId && !feature.distributionId.startsWith('@')) ||
    (feature.builtin &&
      (feature.id === DesktopFeatureIds.project || feature.id === DesktopFeatureIds.feedback))
  )
    return 'tool'
  return 'skill'
}

export function isFeatureEnabled(feature: DesktopFeature): boolean {
  return feature.installed && feature.enabled !== false
}

export function hasEnabledFeature(features: readonly DesktopFeature[], id: string): boolean {
  return features.some((feature) => feature.id === id && isFeatureEnabled(feature))
}

export function bindingVisibility(features: readonly DesktopFeature[]) {
  const people = hasEnabledFeature(features, DesktopFeatureIds.people)
  const project = hasEnabledFeature(features, DesktopFeatureIds.project)
  return { people, project, any: people || project }
}

/** 停用不改成员配置。保留缺失引用，方便在成员详情中定位待安装的能力。 */
export function visiblePersonCapabilities(
  ids: readonly string[],
  features: ReadonlyMap<string, DesktopFeature>
): string[] {
  return ids.filter((id) => features.get(id)?.enabled !== false)
}
