import {
  fieldRecommendations,
  InputExtensionExamples,
} from '@/features/componentLibrary/examples/FoundationFormExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.foundation,
  entryOrder: 10,
  entry: {
    id: 'fields',
    name: 'Input / Select / TextSelect / Textarea / NumberInput / Picker / Calendar / Date Range / TimePicker',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui',
    usage:
      'Dense settings forms: MemoryEditDialog uses Select + Textarea with size="sm"; Memory/Skill panels use Input inside AnchoredPopover search surfaces. Scheduled tasks compose CalendarDatePicker + TimePicker instead of native datetime popovers. CalendarDatePicker can localize its calendar, set the first weekday, and present a derived label through displayValue. CalendarDateRangePicker reuses the same trigger and calendar tokens for two-step start/end selection. Model, system and memory overview rows reuse the same primitives—see Recommended usage for source index.',
    avoid:
      'Keep IPC DTOs out of raw inputs; map to view models in hooks/settings before rendering.',
    recommendations: fieldRecommendations,
    apiComponents: [
      'Input',
      'Select',
      'TextSelect',
      'Textarea',
      'NumberInput',
      'Picker',
      'Calendar',
      'CalendarDatePicker',
      'CalendarRange',
      'CalendarDateRangePicker',
      'TimePicker',
    ],
    examples: [
      {
        id: 'input-extensions',
        label: 'Numeric / picker helpers',
        node: <InputExtensionExamples />,
      },
    ],
  },
})
