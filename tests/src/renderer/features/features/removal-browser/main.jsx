// 用途：真实能力设置 Section、hooks 与共享对话框；仅控制 Main 目录/卸载回执和通知出口。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { FeatureSettingsSection } from '@/features/features/FeatureSettingsSection'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const requests = []
const notices = []
const listeners = new Set()
const unhandled = []
let root

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function feature(builtin = false, overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'review',
    name: 'Review',
    description: 'Review actual evidence',
    version: '1.0.0',
    prompt: '',
    source: 'native',
    diagnostics: [],
    toolDependencies: [],
    generation: '78c20cd6-65ef-45d8-81d7-cfca172685fb',
    installed: true,
    builtin,
    grants: [],
    ...overrides,
  }
}

window.featureRemovalProof = {
  message: { error: (notice) => notices.push(notice) },
  request(method, input) {
    return new Promise((resolve) => requests.push({ method, input, resolve, settled: false }))
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  mount(locale = 'en-US') {
    root = createRoot(document.getElementById('root'))
    flushSync(() =>
      root.render(
        <I18nContext.Provider
          value={{
            locale,
            setLocale: async () => {},
            t: (key, params) => translateMessage(locale, key, params),
          }}
        >
          <FeatureSettingsSection />
        </I18nContext.Provider>
      )
    )
  },
  changed() {
    for (const listener of listeners) listener()
  },
  complete(index, response) {
    const request = requests[index]
    const data =
      request.method === 'list'
        ? response.catalog === 'absent'
          ? []
          : (response.features ?? [{}]).map((overrides) =>
              feature(response.catalog === 'builtin', overrides)
            )
        : request.method === 'instructions'
          ? (response.instructions ?? null)
          : response.directory
    const result = response.failure
      ? Result.fail(new AppError('UNAVAILABLE', response.failure))
      : Result.ok(data)
    request.settled = true
    request.resolve(structuredClone(result))
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      notices: [...notices],
      subscriptions: listeners.size,
      unhandled: [...unhandled],
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
