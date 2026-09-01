import type { AppResourcePluginId } from '@velaros/ipc'

import { MemoryEmbeddingSettingsSection } from '@plugins/lancedb/renderer/MemoryEmbeddingSettingsSection'

import {
  defineSettingsContribution,
  type SettingsContribution,
} from './settingsContributionRegistry'

const LanceDbMemorySettingsContribution = defineSettingsContribution({
  id: 'plugin.lancedb.memory-settings',
  domain: 'memory',
  order: 160,
  source: { kind: 'plugin', pluginId: 'lancedb', name: 'LanceDB' },
  render: () => <MemoryEmbeddingSettingsSection />,
})

/** 资源插件只在安装且启用后把自己的设置分区注册进功能领域。 */
export function collectAppResourcePluginSettingsContributions(
  availablePluginIds: ReadonlySet<AppResourcePluginId>
): readonly SettingsContribution[] {
  return availablePluginIds.has('lancedb') ? [LanceDbMemorySettingsContribution] : []
}
