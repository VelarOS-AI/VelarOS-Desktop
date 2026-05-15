import { type ReactElement } from 'react'

import { Stack, Text } from '@velaros/ui-foundation'
import { BusinessSurface } from '@velaros/ui-velar'

import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'

export function BusinessSurfaceExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <BusinessSurface variant="default" padded>
        {isZh ? 'default：MemoryRecordDetail 区块、Skill 编辑器等只读/表单块。' : 'default: MemoryRecordDetail sections, Skill editor blocks.'}
      </BusinessSurface>
      <BusinessSurface variant="code" padded>
        <Text tone="caption" asChild>
          <pre className="m-0 whitespace-pre-wrap font-mono">{`pnpm exec eslint src`}</pre>
        </Text>
      </BusinessSurface>
      <BusinessSurface variant="danger" padded>
        {isZh ? 'danger：强调破坏性或不一致状态。' : 'danger: destructive or inconsistent state emphasis.'}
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
