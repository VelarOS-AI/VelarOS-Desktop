import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatConfig } from '@velaros/ipc'
import { mock } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

interface ValidationRequest {
  resolve(result: Result<{ ok: boolean; message: Nullable<string> }>): void
  reject(error: unknown): void
}

const validationRequests: ValidationRequest[] = []
const validationNotices: unknown[] = []
const message = {
  error: (notice: unknown): void => {
    validationNotices.push(notice)
  },
}

void mock.module('@/ipc', () => ({
  rendererIpc: {
    settings: {
      validateProviderRuntime: () =>
        new Promise<Result<{ ok: boolean; message: Nullable<string> }>>((resolve, reject) => {
          validationRequests.push({ resolve, reject })
        }),
    },
  },
}))
void mock.module('@/contexts/GlobalMessageContext', () => ({
  useGlobalMessage: () => message,
}))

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
const { useProviderValidation } = await import('@/hooks/settings/model/useProviderValidation')
const { getCachedProviderValidation, getProviderValidationSignature } =
  await import('@/utils/model/providerValidation.utils')

function captureManualValidation(): ReturnType<
  typeof useProviderValidation
>['runProviderValidation'] {
  let validate: Nullable<ReturnType<typeof useProviderValidation>['runProviderValidation']> = null
  function Capture() {
    validate = useProviderValidation((key) => key, [runtime]).runProviderValidation
    return null
  }
  renderToStaticMarkup(createElement(Capture))
  assert.ok(validate)
  return validate
}

function credentialedRuntime(apiKey: string): () => void {
  const previous = { apiKey: runtime.apiKey, apiKeyOptional: runtime.providerScript.apiKeyOptional }
  runtime.apiKey = apiKey
  runtime.providerScript.apiKeyOptional = false
  state.ready = true
  state.issue = null
  state.config = null
  state.error = null
  state.selectedProvider = FixtureProvider
  return () => {
    runtime.apiKey = previous.apiKey
    runtime.providerScript.apiKeyOptional = previous.apiKeyOptional
  }
}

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

for (const preflightOk of [true, false])
  void test(`a late preflight ${preflightOk ? 'success' : 'failure'} cannot replace a newer manual verdict`, async () => {
    const restore = credentialedRuntime(`preflight-race-${preflightOk}`)
    const signature = getProviderValidationSignature(
      FixtureProvider,
      runtime.apiKey,
      runtime.baseURL
    )
    const first = validationRequests.length
    try {
      const preflight = captureValidation()()
      const manual = captureManualValidation()({ ...runtime })
      assert.equal(validationRequests.length, first + 2)
      validationRequests[first + 1]!.resolve(
        Result.ok({ ok: !preflightOk, message: 'manual verdict' })
      )
      await manual
      const manualVerdict = getCachedProviderValidation(signature)
      assert.equal(manualVerdict?.status, preflightOk ? 'invalid' : 'valid')
      validationRequests[first]!.resolve(
        Result.ok({ ok: preflightOk, message: 'preflight verdict' })
      )
      const result = await preflight
      assert.equal(!!result.notice, !preflightOk, 'the caller keeps its own operation result')
      assert.deepEqual(getCachedProviderValidation(signature), manualVerdict)
    } finally {
      restore()
    }
  })

void test('a rejected preflight settles its own checking ticket and preserves the original rejection', async () => {
  const restore = credentialedRuntime('preflight-rejected')
  const signature = getProviderValidationSignature(FixtureProvider, runtime.apiKey, runtime.baseURL)
  const first = validationRequests.length
  const failure = new AppError('NETWORK', 'fixture transport rejected')
  try {
    const preflight = captureValidation()()
    validationRequests[first]!.reject(failure)
    await assert.rejects(preflight, (error: unknown) => error === failure)
    assert.equal(getCachedProviderValidation(signature)?.status, 'invalid')
    assert.equal(getCachedProviderValidation(signature)?.message, failure.message)
  } finally {
    restore()
  }
})

void test('another pending preflight is not treated as a failed provider verdict', async () => {
  const restore = credentialedRuntime('preflight-concurrent')
  const signature = getProviderValidationSignature(FixtureProvider, runtime.apiKey, runtime.baseURL)
  const first = validationRequests.length
  try {
    const validate = captureValidation()
    const earlier = validate()
    const later = validate()
    assert.equal(validationRequests.length, first + 2)
    validationRequests[first + 1]!.resolve(Result.ok({ ok: true, message: null }))
    assert.equal((await later).notice, undefined)
    const current = getCachedProviderValidation(signature)
    validationRequests[first]!.resolve(Result.ok({ ok: false, message: 'earlier rejected' }))
    assert.ok((await earlier).notice)
    assert.deepEqual(getCachedProviderValidation(signature), current)
  } finally {
    restore()
  }
})
