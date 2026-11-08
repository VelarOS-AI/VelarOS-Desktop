import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatConfig } from '@velaros/ipc'
import { mock } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'

const FixtureProvider = 'fixture-provider' as ChatConfig['provider']
const runtime = {
  provider: FixtureProvider,
  enabled: true,
  apiKey: '',
  baseURL: 'https://fixture.example/v1',
  defaultModel: 'gpt-5',
  providerScript: {
    id: FixtureProvider,
    label: 'Fixture',
    description: '',
    defaultBaseURL: 'https://fixture.example/v1',
    defaultApiKey: '',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault: true,
    defaultModel: 'gpt-5',
    models: [{ id: 'gpt-5', label: 'Fixture model' }],
  },
}
const state: {
  config: Nullable<ChatConfig>
  error: Nullable<AppError>
  selectedProvider: Nullable<ChatConfig['provider']>
  ready: boolean
  issue: Nullable<{ operation: 'load'; error: AppError }>
} = {
  config: null,
  error: null,
  selectedProvider: FixtureProvider,
  ready: true,
  issue: null,
}
void mock.module('@/hooks/app/provider/AppConfigProvider', () => ({
  useAppConfig: () => ({
    modelProvider: { isReady: state.ready, issue: state.issue, providerRuntimeConfigs: [runtime] },
  }),
}))
void mock.module('@/hooks/chat/config/useChatConfig', () => ({
  useChatConfig: () => ({ config: state.config, error: state.error }),
}))
void mock.module('@/hooks/chat/runtime/hooks/useChat', () => ({
  useChat: () => ({
    currentSession: {
      selectedProvider: state.selectedProvider,
      selectedModel: 'gpt-5',
      space: 'system',
    },
  }),
}))
void mock.module('@/i18n/core/I18nContext', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en-US' }),
}))
void mock.module('@/runtime/account/CloudAccountContext', () => ({
  useCloudManagedModelConfigs: () => [],
}))
const { useProviderPreflightValidation } =
  await import('@/hooks/chat/runtime/hooks/useChatPreflight/useProviderPreflightValidation')

function captureValidation(): ReturnType<
  typeof useProviderPreflightValidation
>['validateProviderPreflight'] {
  let validate: Nullable<
    ReturnType<typeof useProviderPreflightValidation>['validateProviderPreflight']
  > = null
  function Capture() {
    validate = useProviderPreflightValidation().validateProviderPreflight
    return null
  }
  renderToStaticMarkup(createElement(Capture))
  assert.ok(validate)
  return validate
}

void test('a valid explicit session selection passes while the global configuration is unavailable', async () => {
  state.config = null
  state.error = new AppError('IPC', 'configuration read failed')
  state.selectedProvider = FixtureProvider
  state.ready = true
  assert.equal((await captureValidation()()).notice, undefined)
})

void test('a session without a provider reports its actual global loading failure', async () => {
  state.config = null
  state.error = new AppError('IPC', 'configuration read failed')
  state.selectedProvider = null
  state.ready = true
  assert.equal((await captureValidation()()).notice?.description, 'configuration read failed')
})

void test('an unsupported session provider is never replaced with a usable global provider', async () => {
  state.config = { provider: 'openai', model: 'gpt-5' }
  state.error = null
  state.selectedProvider = 'missing-provider' as ChatConfig['provider']
  state.ready = true
  assert.equal(
    (await captureValidation()()).notice?.description,
    'errors.model.providerUnsupported'
  )
})

void test('an explicit session still waits for its credential directory to finish loading', async () => {
  state.config = null
  state.error = null
  state.selectedProvider = FixtureProvider
  state.ready = false
  assert.equal((await captureValidation()()).notice?.description, 'errors.config.loading')
})

void test('a failed credential directory reports its authoritative error instead of perpetual loading', async () => {
  state.config = null
  state.error = null
  state.selectedProvider = FixtureProvider
  state.ready = false
  state.issue = {
    operation: 'load',
    error: new AppError('IPC', 'credential directory could not be read'),
  }
  try {
    assert.equal(
      (await captureValidation()()).notice?.description,
      'credential directory could not be read'
    )
  } finally {
    state.issue = null
  }
})
