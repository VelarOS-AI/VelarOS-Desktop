import { tabsRecommendations } from '@/features/componentLibrary/examples/FoundationLayoutExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.foundation,
  entryOrder: 90,
  entry: {
    id: 'tabs',
    name: 'Tabs',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui/primitives/layout/Tabs',
    usage:
      'Velar uses Radix Tabs for the settings shell (see SettingsPage + SettingsTabsFrame): title row, TabsList triggers, and TabsContent per domain section.',
    avoid: 'Do not reuse this shell for chat-level navigation; keep chat navigation in shell/top bar patterns.',
    recommendations: tabsRecommendations,
    apiComponents: ['TabsList', 'TabsTrigger', 'TabsContent'],
    examples: [],
  },
})
