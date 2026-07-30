import type {
  AppResourcePluginCatalog,
  AppResourcePluginId,
  BundledAppResourcePluginId,
} from '@velaros/ipc'

const ResourceToolNamesByPlugin = {
  codegraph: ['code_graph'],
  markitdown: ['convert_document_to_markdown'],
  cloakbrowser: [],
  computeruse: [
    'computer_screenshot',
    'computer_screen_size',
    'computer_move',
    'computer_click',
    'computer_type',
    'computer_key',
  ],
  whisper: [],
  'airjelly-injector': [],
  'web-agent-bridge': [],
} as const satisfies Record<BundledAppResourcePluginId, readonly string[]>

export const AllAppResourceToolNames = Object.values(ResourceToolNamesByPlugin).flat()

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
