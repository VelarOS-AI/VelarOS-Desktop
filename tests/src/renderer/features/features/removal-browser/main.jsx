// 用途：真实能力设置 Section、hooks 与共享对话框；仅控制 Main 目录/安装回执和通知出口。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import {
  startTour,
  advanceTour,
  selectTourStage,
  requestTourStart,
} from '@/features/onboarding/model/tourController'
import { createNewUserTour } from '@/features/onboarding/tours/newUserTour'
import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { FeatureSettingsSection } from '@/features/features/FeatureSettingsSection'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const requests = []
const notices = []
const listeners = new Set()
const unhandled = []
let root
let account = { status: 'ready', snapshot: { account: { id: 'account-a' } } }
const accountListeners = new Set()

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function setLocale(locale) {
  flushSync(() =>
    root.render(
      <I18nContext.Provider
        value={{ locale, setLocale, t: (key, params) => translateMessage(locale, key, params) }}
      >
        <FeatureSettingsSection />
      </I18nContext.Provider>
    )
  )
}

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

const progressListeners = new Set()
let resolveProgress
let resolveDistributions
let distributionReads = 0
window.featureRemovalProof = {
  guidePlugin() {
    const { profile, features } = featureCatalogStore.getSnapshot()
    const tour = createNewUserTour(profile, features)
    startTour(tour, tour.steps)
    selectTourStage('features')
    advanceTour()
  },
  leavePlugin() {
    requestTourStart('')
  },
  subscribeProgress(listener) {
    progressListeners.add(listener)
    return () => progressListeners.delete(listener)
  },
  getInstallProgress() {
    return location.search === '?progress'
      ? new Promise((resolve) => {
          resolveProgress = resolve
        })
      : Promise.resolve(Result.ok([]))
  },
  hydrate(entries) {
    resolveProgress(Result.ok(entries))
  },
  refreshDistributions() {
    distributionReads++
    return new Promise((resolve) => {
      resolveDistributions = resolve
    })
  },
  distributionsRefreshed(success) {
    resolveDistributions(
      success ? Result.ok(undefined) : Result.fail(new AppError('UNAVAILABLE', 'Offline'))
    )
  },
  progress(event) {
    for (const listener of progressListeners) listener(event)
  },
  account: () => account,
  subscribeAccount(listener) {
    accountListeners.add(listener)
    return () => accountListeners.delete(listener)
  },
  changeAccount(id) {
    account = id ? { status: 'ready', snapshot: { account: { id } } } : { status: 'signed-out' }
    for (const listener of accountListeners) listener()
  },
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
    setLocale(locale)
  },
  setLocale,
  changed(change = { kind: 'removed', id: 'unrelated-feature' }) {
    for (const listener of listeners) listener(change)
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
          : request.method.startsWith('api-')
            ? response.data
            : response.directory
    const result = response.failure
      ? Result.fail(new AppError('UNAVAILABLE', response.failure))
      : Result.ok(request.method === 'list' ? { profile: 'lite', features: data } : data)
    request.settled = true
    request.resolve(structuredClone(result))
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      notices: [...notices],
      subscriptions: listeners.size,
      distributionReads,
      progressSubscriptions: progressListeners.size,
      unhandled: [...unhandled],
    }
  },
  unmount() {
    flushSync(() => root.unmount())
  },
}
