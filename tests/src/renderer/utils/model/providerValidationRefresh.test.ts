import { readFileSync } from 'node:fs'

import type { ChatConfig } from '@velaros/ipc'
import { afterEach, describe, expect, test } from 'bun:test'

import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import { buildAvailableProviderModelOptions } from '../../../../../src/renderer/src/utils/model/modelOptions.utils'
import {
  getProviderValidationRevision,
  getProviderValidationSignature,
  rememberProviderValidation,
  subscribeProviderValidation,
} from '../../../../../src/renderer/src/utils/model/providerValidation.utils'

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')

function createMemoryStorage(): Storage {
  const values = new Map<string, string>()

  return {
    get length(): number {
      return values.size
    },
    clear(): void {
      values.clear()
    },
    getItem(key: string): string | null {
      return values.get(key) ?? null
    },
    key(index: number): string | null {
      return [...values.keys()][index] ?? null
    },
    removeItem(key: string): void {
      values.delete(key)
    },
    setItem(key: string, value: string): void {
      values.set(key, value)
    },
  }
}

function installRendererWindow(): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: createMemoryStorage() },
  })
}

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, 'window', originalWindowDescriptor)
    return
  }
  Reflect.deleteProperty(globalThis, 'window')
})

describe('provider validation workspace refresh', () => {
  test('publishes validation changes so unchanged workspace inputs can reveal the provider', () => {
    installRendererWindow()
    const config: ChatConfig = {
      provider: 'openrouter',
      apiKey: '',
      baseURL: 'https://openrouter.ai/api/v1',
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
})
