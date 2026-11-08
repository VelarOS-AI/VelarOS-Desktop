import { StrictMode, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
import { OpenRouterFreeModelId } from '@velaros-ai/velaros/model/catalog'
import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/components/index.css'
import '@velaros-ai/ui/styles/components/product.css'

import { DefaultBrowserConfig, DefaultSystemConfig } from '@shared/constants/config'
import { AppConfigErrorNotice } from '@/runtime/config/AppConfigErrorNotice'
import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { ModelProviderConfigCard } from '@/components/business/model/ModelProviderConfigCard'
import { BrowserPreferencesSettingsSection } from '@/features/browser/BrowserPreferencesSettingsSection'
import { BrowserHeaderControls } from '@/features/browser/chrome/BrowserHeaderControls'
import { BrowserWorkspaceStage } from '@/features/browser/workspace/BrowserWorkspaceStage'
import { useMemorySettings } from '@/features/memory/useMemorySettings'
import {
  AppConfigProvider,
  useAppConfig,
  useRendererPreferences,
} from '@/hooks/app/provider/AppConfigProvider'
import { useModelSettings } from '@/hooks/settings/model/useModelSettings'
import { usePermissionSettings } from '@/hooks/settings/usePermissionSettings'
import { usePreferencesSettings } from '@/hooks/settings/usePreferencesSettings'
import { useProductAnalyticsNotice } from '@/hooks/settings/useProductAnalyticsNotice'
import { useChatConfigState } from '@/hooks/chat/config/useChatConfigState'

const copy = (value) => structuredClone(value)
const calls = []
const pending = new Map()
const listeners = new Set()
const operations = new Map()
const notices = []
const navigations = []
const chatWrites = []
let context
let views
let root
let renderKey = 0
let sequence = 0
const backend = { system: copy(DefaultSystemConfig), browser: copy(DefaultBrowserConfig) }
backend.system.providerRuntimeConfigs = backend.system.providerRuntimeConfigs.map((runtime) =>
  runtime.provider === 'openai-compatible-gateway'
    ? {
        ...runtime,
        apiKey: 'saved-key',
        baseURL: 'https://saved.example/v1',
        defaultModel: 'gpt-5.5',
      }
    : runtime
)

function request(domain, method, value) {
  const call = { id: ++sequence, domain, method, value: value && copy(value), settled: false }
  calls.push(call)
  return new Promise((resolve, reject) => pending.set(call.id, { call, resolve, reject }))
}

function respond(id, outcome = {}) {
  const operation = pending.get(id)
  if (!operation) throw new Error(`No pending IPC call ${id}`)
  pending.delete(id)
  const { call, resolve, reject } = operation
  const value = outcome.value ?? (call.method === 'set' ? call.value : backend[call.domain])
  if (outcome.commit || (call.method === 'set' && !outcome.failure && !outcome.reject))
    backend[call.domain] = copy(value)
  call.settled = true
  if (outcome.reject) reject(new Error(outcome.reject))
  else if (outcome.failure) resolve(Result.fail(new AppError('IO', outcome.failure)))
  else resolve(Result.ok(copy(value)))
}

function start(label, invoke) {
  const operation = { status: 'pending' }
  operations.set(label, operation)
  void invoke().then(
    (value) =>
      Object.assign(operation, {
        status: 'fulfilled',
        ok: value?.ok ?? true,
        code: value?.error?.code,
      }),
    (error) => Object.assign(operation, { status: 'rejected', message: String(error) })
  )
}

const message = {
  error: (notice) => notices.push({ ...notice, kind: 'error' }),
  success: (notice) => notices.push({ ...notice, kind: 'success' }),
}
const translate = (key) => key
const chatConfig = {
  config: { provider: 'openai-compatible-gateway', model: 'gpt-5.5' },
  error: null,
  saveState: { status: 'idle', message: null },
  replaceConfig: async (config) => {
    chatWrites.push(copy(config))
  },
}
const memoryEntry = {
  id: 'fixture-entry',
  title: 'Saved fact',
  content: 'A real independent entry',
}
let memoryEntries = [memoryEntry]

window.configProofPorts = {
  request,
  subscribe: (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  message,
  translate,
  chatConfig,
  account: { openWebsitePage: async () => {} },
  managedModels: [],
  memory: {
    listScopes: () => Result.ok([{ scope: 'system', count: memoryEntries.length }]),
    listEntries: () => Result.ok(copy(memoryEntries)),
    remove: () => {
      memoryEntries = []
      return Result.ok(undefined)
    },
  },
}

function describeDomain(domain) {
  return {
    ready: domain.isReady,
    loading: domain.isLoading,
    saving: domain.isSaving,
    issue: domain.issue?.error.message ?? null,
  }
}

function Probe({ showViews, debugSync }) {
  const config = useAppConfig()
  const preferences = useRendererPreferences()
  useLayoutEffect(() => {
    context = { config, preferences }
  })
  return (
    <>
      <output id="config-state">
        {JSON.stringify({
          system: {
            ...describeDomain(config.modelProvider),
            memory: config.memory.config,
            advanced: config.advancedRuntime.config,
            providers: config.modelProvider.providerRuntimeConfigs,
            openRouter: config.modelProvider.openRouter,
          },
          browser: { ...describeDomain(config.browser), config: config.browser.config },
          locale: preferences.locale,
          primaryColor: preferences.primaryColor,
        })}
      </output>
      <AppConfigErrorNotice />
      {debugSync && <DebugSyncProbe />}
      {showViews && <SettingsProbe />}
    </>
  )
}

function DebugSyncProbe() {
  const { modelProvider } = useAppConfig()
  const [, rerender] = useState(0)
  const chat = useChatConfigState({
    providerRuntimeConfigsReady: modelProvider.isReady,
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    openRouter: modelProvider.openRouter,
    setOpenRouterConfig: modelProvider.setOpenRouterConfig,
    t: translate,
  })
  return (
    <>
      <output id="debug-sync-state">
        {JSON.stringify({ model: chat.config?.model, saving: chat.isSaving })}
      </output>
      <button id="rerender-debug" onClick={() => rerender((current) => current + 1)}>
        Rerender
      </button>
      <button
        id="select-free-model"
        onClick={() =>
          void chat.replaceConfig({ provider: 'openrouter', model: OpenRouterFreeModelId })
        }
      >
        Free model
      </button>
    </>
  )
}

function SettingsProbe() {
  const model = useModelSettings()
  const preferences = usePreferencesSettings()
  const memory = useMemorySettings()
  const permission = usePermissionSettings()
  const analytics = useProductAnalyticsNotice()
  const viewportRef = useRef(null)
  const webviewRef = useRef(null)
  useLayoutEffect(() => {
    views = { model, preferences, memory, permission, analytics }
  })
  const notification = permission.items.find((item) => item.id === 'notification')
  return (
    <>
      <div id="system-status">
        <AppConfigStatus status={model.footer.configStatus} />
      </div>
      <div id="provider-inputs">
        <ModelProviderConfigCard
          control={model.providerCard.control}
          copy={{
            providerLabel: 'Provider',
            providerHint: '',
            apiKeyLabel: 'API Key',
            baseUrlLabel: 'Base URL',
            baseUrlHint: '',
            validationValidLabel: 'valid',
            validationInvalidLabel: 'invalid',
          }}
        />
      </div>
      <button id="language" onClick={() => preferences.language.onChange('en-US')}>
        Language
      </button>
      <button id="primary" onClick={() => preferences.primaryColor.onChange('#ff0000')}>
        Color
      </button>
      <button
        id="analytics-preference"
        disabled={preferences.productAnalytics.disabled}
        onClick={() => preferences.productAnalytics.onChange(false)}
      >
        Analytics preference
      </button>
      <button
        id="memory-toggle"
        disabled={!memory.configStatus.isReady || memory.configStatus.isSaving}
        onClick={() => memory.setEnabled(!memory.enabled)}
      >
        Memory
      </button>
      <button
        id="remove-memory"
        disabled={memory.loading || !memory.scopes[0]?.entries.length}
        onClick={() => void memory.remove('system', memory.scopes[0].entries[0])}
      >
        Remove entry
      </button>
      <output id="memory-state">
        {JSON.stringify({ loading: memory.loading, count: memory.scopes[0]?.entries.length ?? 0 })}
      </output>
      <output id="analytics-state">
        {JSON.stringify({ open: analytics.open, pending: analytics.pending })}
      </output>
      <button
        id="decline"
        disabled={!analytics.open || analytics.pending}
        onClick={() => void analytics.resolve('declined')}
      >
        Decline
      </button>
      <output id="notification-state">
        {JSON.stringify({ granted: notification.granted, busy: notification.busy })}
      </output>
      <button id="notification" disabled={notification.busy} onClick={notification.onRequest}>
        Notification
      </button>
      <button
        id="notification-enable"
        disabled={preferences.advancedRuntime.systemNotificationsEnabled.disabled}
        onClick={() => preferences.advancedRuntime.systemNotificationsEnabled.onChange(true)}
      >
        Enable notifications
      </button>
      <div id="browser-settings">
        <BrowserPreferencesSettingsSection />
      </div>
      <div id="browser-header">
        <BrowserHeaderControls
          controller={{
            browserContext: null,
            addressUrl: '',
            addressLabel: '',
            isCapturing: false,
            isNavigating: false,
            pageState: { canGoBack: false, canGoForward: false },
            navigate: async () => {},
            captureScreenshot: async () => {},
          }}
          onNavigateAddress={(url) => navigations.push({ source: 'header', url })}
        />
      </div>
      <div id="browser-stage">
        <BrowserWorkspaceStage
          viewportRef={viewportRef}
          webviewRef={webviewRef}
          webviewPartition="fixture"
          onNavigateAddress={(url) => navigations.push({ source: 'stage', url })}
        />
      </div>
    </>
  )
}

function mount({ strict = false, showViews = false, debugSync = false } = {}) {
  if (!root) root = createRoot(document.getElementById('root'))
  const children = (
    <AppConfigProvider key={++renderKey}>
      <Probe showViews={showViews} debugSync={debugSync} />
    </AppConfigProvider>
  )
  flushSync(() => root.render(strict ? <StrictMode>{children}</StrictMode> : children))
}

function unmount() {
  flushSync(() => root.unmount())
  root = null
  context = null
  views = null
}

window.configProof = {
  mount,
  unmount,
  respond,
  patch(label, domain, patch) {
    start(label, () => context.config[domain].setConfig(patch))
  },
  provider(label, patch) {
    start(label, () =>
      context.config.modelProvider.setProviderRuntimeConfig('openai-compatible-gateway', patch)
    )
  },
  refresh(label, domain = 'modelProvider') {
    start(label, () => context.config[domain].refresh())
  },
  external(key, value) {
    if (value) backend.system = copy(value)
    for (const listener of listeners) listener({ key })
  },
  notifyPermission(permission = 'default') {
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        get permission() {
          return permission
        },
        requestPermission: async () => {
          permission = 'granted'
          return permission
        },
      },
    })
  },
  failPermissionRead() {
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: {
        get permission() {
          throw new Error('OS permission read failed')
        },
      },
    })
  },
  configure(patch) {
    Object.assign(backend.system.advancedRuntime, patch)
  },
  selectProvider(provider) {
    views.model.providerCard.control.provider.onChange(provider)
  },
  state() {
    return JSON.parse(document.querySelector('#config-state').textContent)
  },
  snapshot() {
    return {
      calls: copy(calls),
      operations: Object.fromEntries(operations),
      listenerCount: listeners.size,
      notices: copy(notices),
      navigations: copy(navigations),
      chatWrites: copy(chatWrites),
      backend: copy(backend),
    }
  },
}
