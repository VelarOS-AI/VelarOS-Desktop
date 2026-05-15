import { lazy, Suspense } from 'react'
import { PaletteIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazyComponentLibraryPage = lazy(async () => {
  const module = await import('./ComponentLibraryPage')
  return { default: module.ComponentLibraryPage }
})

export default definePage({
  id: 'componentLibrary',
  path: '/component-library',
  labelKey: 'common.componentLibrary',
  icon: PaletteIcon,
  order: 40,
  showInSidebar: true,
  devGate: 'debugFeatures',
  render: () => (
    <Suspense fallback={null}>
      <LazyComponentLibraryPage />
    </Suspense>
  ),
})
