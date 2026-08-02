import { DevelopmentToolNames } from '@velaros-ai/development/contracts'

import type {
  AppResourcePluginCatalog,
  AppResourcePluginId,
  BundledAppResourcePluginId,
} from '@velaros/ipc'

const ResourceToolNamesByPlugin = {
  codegraph: [DevelopmentToolNames.queryCode],
  markitdown: ['office:convert_document_to_markdown'],
  cloakbrowser: [],
  computeruse: [
    'computer:screenshot',
    'computer:screen_size',
    'computer:move',
    'computer:click',
    'computer:type',
    'computer:key',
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
