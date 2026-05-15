import { ToolRendererExample } from '@/features/componentLibrary/examples/DebugExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.debugTools,
  entryOrder: 10,
  entry: {
    id: 'tool-renderers',
    name: 'Tool Renderers',
    layer: 'Feature',
    status: 'ready',
    domain: 'Debug / Tool output',
    source: '@components/debug',
    origin: 'components/debug/toolRenders',
    exampleMode: 'fixture',
    usage:
      'Use shared compact rows and disclosure cards for command, file, plan and rich tool output.',
    avoid:
      'Do not create one-off tool result cards when ToolDisclosureCard or CompactToolRow fits.',
    examples: [
      {
        id: 'tool-renderers-fixture',
        label: 'Fixture: compact and expanded tool output',
        node: <ToolRendererExample />,
      },
    ],
  },
})
