import { type ReactElement } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { BusinessSurface } from '@velaros/ui/product/layout/BusinessSurface'

import { useI18n } from '@/i18n'

export function BusinessSurfaceExamples(): ReactElement {
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <BusinessSurface variant="default" padded>
        {t('componentLibrary.businessSurfaceExample.defaultBody')}
      </BusinessSurface>
      <BusinessSurface variant="code" padded>
        <Text tone="caption" asChild>
          <pre className="m-0 whitespace-pre-wrap font-mono">{`pnpm exec eslint src`}</pre>
        </Text>
      </BusinessSurface>
      <BusinessSurface variant="danger" padded>
        {t('componentLibrary.businessSurfaceExample.dangerBody')}
      </BusinessSurface>
    </Stack>
  )
}

export const businessSurfaceRecommendations = [
  {
    id: 'memory-record-detail-pane',
    title: 'Memory inspect sections',
    description:
      'MemoryRecordDetail composes BusinessSurface variants for summary vs code-style blocks plus tag chips—prefer this over bespoke bordered panels inside settings dialogs.',
    code: `// components/business/memory/MemoryRecordDetail.tsx
<BusinessSurface variant="default" padded>...</BusinessSurface>
<BusinessSurface variant="code" padded>...</BusinessSurface>`,
  },
]
