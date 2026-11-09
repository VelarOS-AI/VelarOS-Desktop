import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { DynamicGuideHost } from '@/features/onboarding/components/DynamicGuideHost'

const listeners = new Set()
const requests = []
const notices = []
const fixture = {
  requests,
  notices,
  get listenerCount() {
    return listeners.size
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  publish(event) {
    for (const listener of listeners) listener(event)
  },
  submit(result) {
    const pending = Promise.withResolvers()
    requests.push({ result, ...pending })
    return pending.promise
  },
  accept(index, accepted) {
    requests[index].resolve(Result.ok(accepted))
  },
  fail(index) {
    requests[index].resolve(Result.fail(new AppError('AUTH', 'Guide authorization expired')))
  },
  reject(index) {
    requests[index].reject(new Error('Guide transport unavailable'))
  },
  messages: {
    warning(options) {
      notices.push({ tone: 'warning', ...options })
    },
    error(options) {
      notices.push({ tone: 'error', ...options })
    },
  },
}
window.dynamicGuideFixture = fixture

const root = createRoot(document.getElementById('root'))
root.render(
  <>
    <button
      data-tour-id="sidebar-nav"
      style={{ position: 'fixed', left: 80, top: 100, width: 120, height: 30 }}
    >
      Real anchor
    </button>
    <DynamicGuideHost />
  </>
)
fixture.unmount = () => root.unmount()
