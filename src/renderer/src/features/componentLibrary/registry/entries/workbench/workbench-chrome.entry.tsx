import { WorkbenchChromeExample } from '@/features/componentLibrary/examples/WorkbenchExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.workbench,
  entryOrder: 0,
  entry: {
    id: 'workbench-chrome',
    name: 'Workbench Chrome',
    layer: 'Feature',
    status: 'ready',
    domain: 'Workbench',
    source: '@/features/workbench/components',
    origin: 'features/workbench/components/chrome',
    exampleMode: 'fixture',
    usage:
      'Use workbench chrome components for editor breadcrumbs, tool strips and status summaries inside the IDE-like surface.',
    avoid: 'Do not use workbench-scoped chrome in chat, settings or shell surfaces.',
    examples: [
      {
        id: 'workbench-chrome-fixture',
        label: 'Fixture: editor chrome',
        node: <WorkbenchChromeExample />,
      },
    ],
  },
})
