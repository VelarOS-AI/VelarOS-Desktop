import type { AppResourcePluginCatalog, AppResourcePluginId } from '@velaros/ipc'

const ResourceToolNamesByPlugin = {
  // project:query-code 始终由 Project Mod 提供；CodeGraph 只增强同一工具，不能控制其可见性。
  codegraph: [],
  markitdown: ['office:convert_document_to_markdown'],
  computeruse: [
    'computer:screenshot',
    'computer:screen_size',
    'computer:move',
    'computer:click',
    'computer:type',
    'computer:key',
  ],
  whisper: [],
  lancedb: [],
  'claude-agent': [],
  'codex-agent': [],
  chatgpt: [],
} as const satisfies Record<AppResourcePluginId, readonly string[]>

export const AllAppResourceToolNames: readonly string[] =
  Object.values(ResourceToolNamesByPlugin).flat()

export function buildAppResourceHiddenToolNames(
  catalog: AppResourcePluginCatalog
): ReadonlySet<string> {
  const availablePluginIds = new Set(
    catalog.plugins.filter((plugin) => plugin.status === 'available').map((plugin) => plugin.id)
  )
  return new Set(
    Object.entries(ResourceToolNamesByPlugin).flatMap(([pluginId, toolNames]) =>
      availablePluginIds.has(pluginId as AppResourcePluginId) ? [] : toolNames
    )
  )
}
