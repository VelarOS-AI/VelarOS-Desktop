import { WorkbenchTokenExamples } from '@/features/componentLibrary/examples/TokenExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.tokens,
  entryOrder: 20,
  entry: {
    id: 'workbench-scoped-tokens',
    name: 'Workbench Scoped Tokens',
    layer: 'Token',
    status: 'candidate',
    domain: 'Workbench / editor window',
    source: 'WorkbenchPage.module.css .root --workbench-*',
    usage:
      'Use only under the workbench root scope for IDE-like dense panes, trees, tabs and editor chrome. The preview host applies the same .root class so variables match the app.',
    avoid:
      'Avoid consuming --workbench-* in chat, settings, shell or main-window business components.',
    examples: [
      {
        id: 'workbench-token-scale',
        label: 'Scoped token scale',
        node: <WorkbenchTokenExamples />,
      },
    ],
  },
})
