import { readFileSync } from 'node:fs'

import type { ChatConfig } from '@velaros/ipc'
import { afterEach, describe, expect, test } from 'bun:test'

import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import { buildAvailableProviderModelOptions } from '../../../../../src/renderer/src/utils/model/modelOptions.utils'
import {
  beginProviderValidation,
  getCachedProviderValidation,
  getProviderValidationRevision,
  getProviderValidationSignature,
  getProviderValidationSignatureRevision,
  rememberProviderValidation,
  subscribeProviderValidation,
} from '../../../../../src/renderer/src/utils/model/providerValidation.utils'

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
    return
  }
  Reflect.deleteProperty(globalThis, 'window')
})

describe('provider validation workspace refresh', () => {
  test('publishes validation changes so unchanged workspace inputs can reveal the provider', () => {
    const config: ChatConfig = {
      provider: 'openrouter',
      model: 'openrouter/free',
    }
    const anthropicRuntime: AgentProviderRuntimeConfig = {
      provider: 'anthropic',
      enabled: true,
      apiKey: 'test-anthropic-key',
      baseURL: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-6',
    }
    const providerRuntimeConfigs = [anthropicRuntime]
    const buildProviders = () =>
      buildAvailableProviderModelOptions({
        config,
        providerRuntimeConfigs,
        selectedProvider: null,
        selectedModel: '',
        providerCatalogs: {
          anthropic: {
            provider: 'anthropic',
            source: 'remote',
            fetchedAt: Date.now(),
            models: [{ id: 'claude-sonnet-4-6', label: 'Claude Sonnet' }],
          },
        },
        t: (key) => key,
      })

    expect(buildProviders().some((provider) => provider.value === 'anthropic')).toBeFalse()

    const previousRevision = getProviderValidationRevision()
    let notifications = 0
    let providerVisibleDuringNotification = false
    const unsubscribe = subscribeProviderValidation(() => {
      notifications += 1
      providerVisibleDuringNotification = buildProviders().some(
        (provider) => provider.value === 'anthropic'
      )
    })

    rememberProviderValidation(
      getProviderValidationSignature(
        anthropicRuntime.provider,
        anthropicRuntime.apiKey,
        anthropicRuntime.baseURL
      ),
      'valid',
      'ok'
    )

    expect(getProviderValidationRevision()).toBe(previousRevision + 1)
    expect(notifications).toBe(1)
    expect(providerVisibleDuringNotification).toBeTrue()
    expect(buildProviders().find((provider) => provider.value === 'anthropic')?.defaultModel).toBe(
      'claude-sonnet-4-6'
    )

    unsubscribe()
    rememberProviderValidation(
      getProviderValidationSignature(
        anthropicRuntime.provider,
        anthropicRuntime.apiKey,
        anthropicRuntime.baseURL
      ),
      'invalid',
      'invalid again'
    )
    expect(notifications).toBe(1)
    expect(buildProviders().some((provider) => provider.value === 'anthropic')).toBeFalse()
  })

  test('keeps credential identities and checking state in memory without touching storage', () => {
    let storageAccesses = 0
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        get localStorage(): never {
          storageAccesses += 1
          throw new Error('validation must not access browser storage')
        },
      },
    })
    const signature = getProviderValidationSignature('openrouter', ' memory-key ', 'https://one/')
    const otherKey = getProviderValidationSignature('openrouter', 'other-key', 'https://one')
    const otherURL = getProviderValidationSignature('openrouter', 'memory-key', 'https://two')
    expect(signature).toBe(
      getProviderValidationSignature('openrouter', 'memory-key', 'https://one')
    )
    rememberProviderValidation(signature, 'valid', 'available')
    expect(getCachedProviderValidation(signature)?.status).toBe('valid')
    expect(getCachedProviderValidation(otherKey)).toBeNull()
    expect(getCachedProviderValidation(otherURL)).toBeNull()

    const first = beginProviderValidation(signature)
    const second = beginProviderValidation(signature)
    expect(second).toBeGreaterThan(first)
    expect(getProviderValidationSignatureRevision(signature)).toBe(second)
    expect(getCachedProviderValidation(signature)?.status).toBe('checking')
    expect(getCachedProviderValidation(signature)?.message).toBeNull()
    rememberProviderValidation(signature, 'invalid', 'rejected')
    expect(getProviderValidationSignatureRevision(signature)).toBeGreaterThan(second)
    expect(getCachedProviderValidation(signature)?.message).toBe('rejected')
    expect(storageAccesses).toBe(0)
  })

  test('the chat composer invalidates its model options memo from validation revisions', () => {
    const source = readFileSync(
      'src/renderer/src/hooks/chat/composer/useChatComposerOptions.ts',
      'utf8'
    )

    expect(source).toContain('useSyncExternalStore(')
    expect(source).toContain('subscribeProviderValidation,')
    expect(source).toMatch(
      /providerCatalogs,\s+providerValidationRevision,\s+providerRuntimeConfigs,/
    )
  })

  test('a synchronous subscriber cannot transfer a checking ticket to its replacement', () => {
    const signature = getProviderValidationSignature('openrouter', 'reentrant-key', '')
    const unsubscribe = subscribeProviderValidation(() => {
      if (getCachedProviderValidation(signature)?.status === 'checking')
        rememberProviderValidation(signature, 'invalid', 'replaced while notifying')
    })
    try {
      const ticket = beginProviderValidation(signature)
      expect(getProviderValidationSignatureRevision(signature)).toBeGreaterThan(ticket)
      expect(getCachedProviderValidation(signature)?.status).toBe('invalid')
    } finally {
      unsubscribe()
    }
  })
})
