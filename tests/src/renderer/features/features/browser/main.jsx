// 用途：真实 Feature hooks、稳定消息翻译与 I18n Provider，仅替换 Main IPC 和通知出口。
import { useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { Result } from '@velaros-ai/velaros/core/result'

import { userFacingError } from '@shared/UserFacingError'
import { useFeatureSettings } from '@/features/features/useFeatureSettings'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const requests = []
const notices = []
const listeners = new Set()
const outcomes = []
const unhandled = []
let subscriptions = 0
let releases = 0
let current
let changeLocale
let root

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function Probe() {
  const settings = useFeatureSettings()
  useLayoutEffect(() => {
    current = settings
  })
  return <output>{JSON.stringify(settings.features.map((feature) => feature.id))}</output>
}

function Harness() {
  const [locale, setLocale] = useState('zh-CN')
  changeLocale = setLocale
  return (
    <I18nContext.Provider
      value={{
        locale,
        setLocale: async (next) => setLocale(next),
        t: (key, params) => translateMessage(locale, key, params),
      }}
    >
      <Probe />
    </I18nContext.Provider>
  )
}

function feature(id) {
  return {
    schemaVersion: 1,
    id,
    name: id,
    description: 'Fixture Feature',
    version: '1.0.0',
    prompt: '',
    source: 'native',
    diagnostics: [],
    toolDependencies: [],
    generation: '99883d06-4813-4e5c-8ce7-e270b728176b',
    installed: true,
    builtin: false,
    grants: [],
  }
}

window.featureSettingsProof = {
  message: { error: (notice) => notices.push(notice) },
  request(method, input) {
    return new Promise((resolve) => requests.push({ method, input, resolve, settled: false }))
  },
  subscribe(listener) {
    subscriptions++
    listeners.add(listener)
    return () => {
      releases++
      listeners.delete(listener)
    }
  },
  mount() {
    root = createRoot(document.getElementById('root'))
    flushSync(() => root.render(<Harness />))
  },
  setLocale(locale) {
    flushSync(() => changeLocale(locale))
  },
  install() {
    void current.install({ path: '/fixture/feature' }).then((result) => outcomes.push(result))
  },
  cancel() {
    void current.cancel()
  },
  changed(change = { kind: 'removed', id: 'unrelated-feature' }) {
    for (const listener of listeners) listener(change)
  },
  complete(index, response) {
    const request = requests[index]
    const result = response.failure
      ? Result.fail(
          userFacingError('UNAVAILABLE', 'Fixture configuration unavailable.', {
            key: 'settings.featureNeedsConfiguration',
          })
        )
      : Result.ok(
          request.method === 'list'
            ? { profile: 'lite', features: response.features.map(feature) }
            : undefined
        )
    request.settled = true
    request.resolve(structuredClone(result))
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      notices: [...notices],
      outcomes: [...outcomes],
      features: current?.features.map((feature) => feature.id) ?? [],
      loading: current?.loading,
      busy: current?.busy,
      installation: current?.installation?.requestId ?? null,
      subscriptions,
      releases,
      activeSubscriptions: listeners.size,
      unhandled: [...unhandled],
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
