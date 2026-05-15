import { lazy, Suspense } from 'react'
import { BrainIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazyMemoryPage = lazy(async () => {
  const module = await import('./MemoryPage')
  return { default: module.MemoryPage }
})

export default definePage({
  id: 'memory',
  path: '/memory',
  labelKey: 'common.memory',
  icon: BrainIcon,
  order: 20,
  showInSidebar: true,
  render: () => (
    <Suspense fallback={null}>
      <LazyMemoryPage />
    </Suspense>
  ),
})
