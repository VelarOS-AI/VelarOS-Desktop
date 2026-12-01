import { StrictMode, useLayoutEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
import { OpenRouterFreeModelId } from '@velaros-ai/velaros/model/catalog'
import { ConversationLocalizationProvider } from '@velaros-ai/ui/conversation'
import {
  ChatSurfaceComposer,
  ConversationComposerPortProvider,
  emptyConversationComposerPort,
} from '@velaros-ai/ui/conversation/composer'
import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/components/index.css'
import '@velaros-ai/ui/styles/components/product.css'

import { DefaultBrowserConfig, DefaultSystemConfig } from '@shared/constants/config'
import { ProductAnalyticsNoticeDialog } from '@/components/settings/ProductAnalyticsNoticeDialog'
import { AppConfigErrorNotice } from '@/runtime/config/AppConfigErrorNotice'
import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { ModelProviderConfigCard } from '@/components/business/model/ModelProviderConfigCard'
import { ModelSettingsSection } from '@/components/settings/ModelSettingsSection'
import { BrowserPreferencesSettingsSection } from '@/features/browser/BrowserPreferencesSettingsSection'
import { useMemorySettings } from '@/features/memory/useMemorySettings'
import { useMemoryEntries } from '@/features/memory/useMemoryEntries'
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
import { useChatComposerOptions } from '@/hooks/chat/composer/useChatComposerOptions'

const copy = (value) => structuredClone(value)
const calls = []
const pending = new Map()
const listeners = new Set()
const operations = new Map()
const notices = []
const navigations = []
const chatWrites = []
const validations = []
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
  reference: { source: 'local:fixture-account:fixture-person', id: 'fixture-entry' },
  type: 'work',
  description: '',
  tags: [],
  updatedAt: null,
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
  validate(request) {
    validations.push(copy(request))
    return { ok: true, data: { ok: true, message: null } }
  },
  account: {
    state: { status: 'ready', snapshot: { account: { id: 'fixture-account' } } },
    openWebsitePage: async () => {},
  },
  people: {
    catalog: () =>
      Result.ok({
        templates: [],
        people: [
          {
            id: 'fixture-person',
            name: 'Fixture',
            specialty: 'Testing',
            description: '',
            tags: [],
            templateId: 'fixture-template',
            templateVersion: 1,
            createdAt: 1,
            configuration: {
              instructions: '',
              preferences: { responseStyle: 'concise', language: 'auto' },
              capabilities: [],
            },
          },
        ],
      }),
  },
  managedModels: [],
  memory: {
    listEntries: () =>
      Result.ok({
        provider: 'local',
        source: memoryEntry.reference.source,
        status: 'completed',
        records: copy(memoryEntries),
        total: memoryEntries.length,
        nextPage: null,
      }),
    remove: (request) => {
      const before = memoryEntries.length
      memoryEntries = memoryEntries.filter(
        (entry) => entry.reference.source !== request.source || entry.reference.id !== request.id
      )
      return Result.ok({
        provider: 'local',
        source: request.source,
        status: 'completed',
        references: [{ source: request.source, id: request.id }],
        removed: memoryEntries.length < before,
      })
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

function Probe({ showViews, debugSync, showAnalyticsDialog, showWebSearch, showModelSetup }) {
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
      {showAnalyticsDialog && <ProductAnalyticsNoticeDialog />}
      {showModelSetup && <ComposerModelSetupProbe />}
      {debugSync && <DebugSyncProbe />}
      {showViews && <SettingsProbe />}
      {showWebSearch && (
        <>
          <div id="model-settings">
            <ModelSettingsSection />
          </div>
          <div id="browser-settings">
            <BrowserPreferencesSettingsSection />
          </div>
        </>
      )}
    </>
  )
}

function ComposerModelSetupProbe() {
  const { providerRuntimeConfigs } = useAppConfig().modelProvider
  const { execution, ...modelControls } = useChatComposerOptions({
    config: null,
    onModelSelectionChange: () => {},
    onOpenModelSettings: () => navigations.push('composer-model-settings'),
    providerRuntimeConfigs,
    selectedProvider: null,
    selectedModel: '',
  })
  return (
    <ConversationLocalizationProvider
      value={{ locale: 'en-US', t: translate, setLocale: async () => {} }}
    >
      <ConversationComposerPortProvider value={emptyConversationComposerPort}>
        <ChatSurfaceComposer
          control={{
            ...modelControls,
            input: {
              input: { value: '', onValueChange: () => {}, onSend: () => {} },
              attachments: { files: [] },
              execution,
            },
          }}
        />
      </ConversationComposerPortProvider>
    </ConversationLocalizationProvider>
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
  const entries = useMemoryEntries('fixture-person')
  const permission = usePermissionSettings()
  const analytics = useProductAnalyticsNotice()
  useLayoutEffect(() => {
    views = { model, preferences, memory, permission, analytics }
  })
  const notification = permission.items.find((item) => item.id === 'notification')
  return (
    <>
      <div id="system-status">
        <AppConfigStatus status={model.footer.configStatus} showSaving={false} />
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
        disabled={entries.loading || !entries.records.length}
        onClick={() =>
          void entries.remove({ personId: 'fixture-person', ...entries.records[0].reference })
        }
      >
        Remove entry
      </button>
      <output id="memory-state">
        {JSON.stringify({ loading: entries.loading, count: entries.records.length })}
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
    </>
  )
}

function mount({
  strict = false,
  showViews = false,
  debugSync = false,
  showAnalyticsDialog = false,
  showWebSearch = false,
  showModelSetup = false,
} = {}) {
  if (!root) root = createRoot(document.getElementById('root'))
  const children = (
    <AppConfigProvider key={++renderKey}>
      <Probe
        showViews={showViews}
        debugSync={debugSync}
        showAnalyticsDialog={showAnalyticsDialog}
        showWebSearch={showWebSearch}
        showModelSetup={showModelSetup}
      />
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
      validations: copy(validations),
      backend: copy(backend),
    }
  },
}
