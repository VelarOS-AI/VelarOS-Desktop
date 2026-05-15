import { lazy, Suspense } from 'react'
import { CodeIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazyWorkbenchPage = lazy(async () => {
  const module = await import('./WorkbenchPage')
  return { default: module.WorkbenchPage }
})

export default definePage({
  id: 'workbench',
  path: '/workbench',
  labelKey: 'common.workbench',
  icon: CodeIcon,
  order: 10,
  showInSidebar: true,
  render: () => (
    <Suspense fallback={null}>
      <LazyWorkbenchPage />
    </Suspense>
  ),
})
