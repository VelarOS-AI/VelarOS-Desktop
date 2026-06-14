/**
 * @test-meta
 * title: 配置归一化器
 * summary: 主进程 · 配置：验证 provider runtime 启用状态不会被当前聊天配置反向强制开启。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ConfigStoreNormalizer } from '../../../main/config/Normalizer'

test('ConfigStoreNormalizer preserves disabled state for the current chat provider runtime', () => {
  const normalizer = new ConfigStoreNormalizer()
  const normalized = normalizer.normalizeStore({
    chat: {
      provider: 'anthropic',
      apiKey: 'chat-anthropic-key',
      baseURL: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-6',
      systemPromptAppend: '',
    },
    system: {
      providerRuntimeConfigs: [
        {
          provider: 'anthropic',
          enabled: false,
          apiKey: '',
          baseURL: 'https://api.anthropic.com/v1',
          defaultModel: 'claude-sonnet-4-6',
        },
      ],
    },
  } as any)
  const runtimeConfig = normalized.system.providerRuntimeConfigs.find(
    (config) => config.provider === 'anthropic'
  )

  assert.equal(runtimeConfig?.enabled, false)
  assert.equal(runtimeConfig?.apiKey, 'chat-anthropic-key')
})

test('ConfigStoreNormalizer migrates legacy cautious permission flag to confirmation strategy', () => {
  const normalizer = new ConfigStoreNormalizer()
  const legacyCautious = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        cautiousPermissionMode: true,
      },
    },
  } as any)
  const legacyOpen = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        cautiousPermissionMode: false,
      },
    },
  } as any)
  const explicitMode = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        cautiousPermissionMode: true,
        permissionConfirmationMode: 'never-ask',
      },
    },
  } as any)

  assert.equal(legacyCautious.system.advancedRuntime.permissionConfirmationMode, 'ask-every-time')
  assert.equal(legacyOpen.system.advancedRuntime.permissionConfirmationMode, 'standard-open')
  assert.equal(explicitMode.system.advancedRuntime.permissionConfirmationMode, 'never-ask')
})

test('ConfigStoreNormalizer defaults browser search to google and normalizes unknown engines', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const bingStore = normalizer.normalizeStore({
    system: {
      browser: {
        searchEngine: 'bing',
      },
    },
  } as any)
  const unknownStore = normalizer.normalizeStore({
    system: {
      browser: {
        searchEngine: 'baidu',
      },
    },
  } as any)

  assert.equal(defaultStore.system.browser.searchEngine, 'google')
  assert.equal(bingStore.system.browser.searchEngine, 'bing')
  assert.equal(unknownStore.system.browser.searchEngine, 'google')
})

test('ConfigStoreNormalizer migrates git private key config and preserves ssh command', () => {
  const normalizer = new ConfigStoreNormalizer()
  const legacyStore = normalizer.normalizeStore({
    system: {
      git: {
        sshKeyPath: ' ~/.ssh/legacy_key ',
      },
    },
  } as any)
  const explicitStore = normalizer.normalizeStore({
    system: {
      git: {
        sshCommand: ' ssh -F ~/.ssh/config.velaros ',
        privateKeyPath: ' ~/.ssh/new_key ',
        sshKeyPath: ' ~/.ssh/legacy_key ',
      },
    },
  } as any)

  assert.equal(legacyStore.system.git.privateKeyPath, '~/.ssh/legacy_key')
  assert.equal(legacyStore.system.git.sshKeyPath, '~/.ssh/legacy_key')
  assert.equal(explicitStore.system.git.sshCommand, 'ssh -F ~/.ssh/config.velaros')
  assert.equal(explicitStore.system.git.privateKeyPath, '~/.ssh/new_key')
  assert.equal(explicitStore.system.git.sshKeyPath, '~/.ssh/legacy_key')
})
