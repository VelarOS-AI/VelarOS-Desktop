import { lazy, Suspense } from 'react'
import { GearSixIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazySettingsPage = lazy(async () => {
  const module = await import('./SettingsPage')
  return { default: module.SettingsPage }
})

export default definePage({
  id: 'settings',
  path: '/settings',
  labelKey: 'common.settings',
  icon: GearSixIcon,
  order: 50,
  showInSidebar: true,
  render: ({ settings }) => (
    <Suspense fallback={null}>
      <LazySettingsPage
        requestedTab={settings.requestedTab}
        requestedFocus={settings.requestedFocus}
        requestedKey={settings.requestedKey}
      />
    </Suspense>
  ),
})
