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

/** 内置插件按主要用途归类。技能调用宿主能力所需的授权不改变其分类。 */
const builtinKinds = new Map<string, FeatureKind>([
  [DesktopFeatureIds.feedback, 'skill'],
  [DesktopFeatureIds.project, 'skill'],
  [DesktopFeatureIds.development, 'skill'],
  [DesktopFeatureIds.people, 'extension'],
  [DesktopFeatureIds.tasks, 'extension'],
  [DesktopFeatureIds.memory, 'extension'],
  [DesktopFeatureIds.mcpServer, 'extension'],
  [DesktopFeatureIds.visualization, 'extension'],
])

export function featureKind(feature: DesktopFeature): FeatureKind {
  if (feature.contributes) return 'extension'
  if (feature.builtin) {
    const kind = builtinKinds.get(feature.id)
    if (kind) return kind
  }
  if (
    (feature.toolDependencies?.length &&
      (feature.builtin || feature.id.startsWith('local-tool-'))) ||
    feature.grants?.length ||
    (feature.distributionId && !feature.distributionId.startsWith('@'))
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
