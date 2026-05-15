import { lazy, Suspense } from 'react'
import { SquaresFourIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazyDevConsolePage = lazy(async () => {
  const module = await import('./DevConsolePage')
  return { default: module.default }
})

export default definePage({
  id: 'devConsole',
  path: '/dev-console',
  labelKey: 'common.devConsole',
  icon: SquaresFourIcon,
  order: 30,
  showInSidebar: true,
  devGate: 'debugFeatures',
  sessionKind: 'dev',
  render: ({ devConsole }) => (
    <Suspense fallback={null}>
      <LazyDevConsolePage
        debugOpen={devConsole.debugOpen}
        onDebugOpenChange={devConsole.onDebugOpenChange}
      />
    </Suspense>
  ),
})
