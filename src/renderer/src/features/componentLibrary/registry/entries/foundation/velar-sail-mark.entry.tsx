import {
  VelarSailMarkPlayground,
  velarSailPlaygroundCode,
  velarSailRecommendations,
} from '@/features/componentLibrary/examples/FoundationBrandExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.foundation,
  entryOrder: 40,
  entry: {
    id: 'velar-sail-mark',
    name: 'VelarSailMark',
    layer: 'UI',
    status: 'ready',
    domain: 'Brand',
    source: 'components/brand',
    usage:
      'Product sail mark: StartupIntro in RootRuntime wraps default props inside appStartupSailScene; SidebarHeader uses tiny+steady inside the ghost brand Button when collapsed; EmptyState stacks large+steady above WorkspaceSessionControl.',
    avoid:
      'Do not stack multiple marks in one dense toolbar row; reserve tiny for rail chrome and large for startup, empty states, and roomy surfaces.',
    recommendations: velarSailRecommendations,
    apiComponents: ['VelarSailMark'],
    api: [
      {
        name: 'VelarSailMark.size',
        description: 'Layout preset controlling artboard bounds and stroke scale.',
        type: "'tiny' | 'small' | 'large'",
        defaultValue: "'large'",
        recommended: "'tiny' in collapsed chrome, 'small' in empty states",
      },
      {
        name: 'VelarSailMark.motion',
        description: 'Animation personality when animated is true.',
        type: "'intro' | 'steady' | 'still'",
        defaultValue: "'intro'",
        recommended: "'steady' for recurring UI chrome",
      },
      {
        name: 'VelarSailMark.animated',
        description: 'Toggles CSS/SVG motion; false pins the mark to the still frame.',
        type: 'boolean',
        defaultValue: 'true',
      },
      {
        name: 'VelarSailMark.decorative',
        description: 'When true, hides the mark from assistive tech via aria-hidden.',
        type: 'boolean',
        defaultValue: 'true',
        recommended: 'false only when the mark is the primary communicated brand',
      },
    ],
    examples: [
      {
        id: 'velar-sail-mark-playground',
        label: 'Configurable preview',
        node: <VelarSailMarkPlayground />,
        code: velarSailPlaygroundCode,
        interactive: true,
      },
    ],
  },
})
