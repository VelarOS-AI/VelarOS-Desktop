import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import '@/errors'
import {
  AppShellRenderFailureResult,
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { RootRuntime } from '@/runtime/RootRuntime'
import { StartupSequence } from '@/runtime/StartupSequence'

const root = createRoot(document.getElementById('root'))
const unhandled = []
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
Object.assign(window, {
  startupProof: {
    unhandled,
    mount: () => {
      if (window.location.hash.startsWith('#/browser-preview')) {
        flushSync(() => root.render(<RootRuntime />))
        return
      }
      flushSync(() =>
        root.render(
          <RenderErrorBoundary
            scope="app-shell"
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => <AppShellRenderFailureResult error={error} />}
          >
            <StartupSequence />
          </RenderErrorBoundary>
        )
      )
    },
  },
})
