// 用途：挂载真实 App、路由 lazy 和渲染边界，记录预载调度、原始加载错误与未处理拒绝。
import '@/errors'

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'

import { ConversationLocalizationProvider } from '@velaros-ai/ui/conversation'
import { Log } from '@velaros-ai/velaros/core'
import { createCallbackTransport } from '@velaros-ai/velaros/core/logger'

import App from '@/App'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'

const unhandled = []
const warnings = []
const caught = []
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
Log.addTransport(
  createCallbackTransport({
    id: 'app-route-preload-proof',
    write(record) {
      if (record.kind === 'message' && record.scope === 'app-route-preload')
        warnings.push({ message: record.message, args: record.args.map(String) })
    },
  })
)
const root = createRoot(document.getElementById('root'), {
  onCaughtError: (error) => caught.push(error.message),
})
window.appRoutePreloadProof = {
  unhandled,
  warnings,
  caught,
  scheduled: 0,
  mount() {
    flushSync(() =>
      root.render(
        <HashRouter>
          <RenderErrorBoundary
            scope="app-shell"
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => <div role="alert">{error.message}</div>}
          >
            <ConversationLocalizationProvider
              value={{ locale: 'en-US', setLocale: async () => {}, t: (key) => key }}
            >
              <App />
            </ConversationLocalizationProvider>
          </RenderErrorBoundary>
        </HashRouter>
      )
    )
  },
}
