/**
 * @test-meta
 * title: 配置归一化器
 * summary: 主进程 · 配置：验证当前聊天 provider 的旧禁用状态会被迁移为可用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ConfigStoreNormalizer } from '../../../main/config/Normalizer'

test('ConfigStoreNormalizer enables the current chat provider runtime during normalization', () => {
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

  assert.equal(runtimeConfig?.enabled, true)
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

test('ConfigStoreNormalizer defaults context attention router experiment off and preserves explicit opt-in', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const shadowStore = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        contextAttentionRouterMode: 'shadow',
      },
    },
  } as any)
  const activeStore = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        contextAttentionRouterMode: 'active',
      },
    },
  } as any)
  const enabledStore = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        contextAttentionRouterEnabled: true,
      },
    },
  } as any)
  const invalidStore = normalizer.normalizeStore({
    system: {
      advancedRuntime: {
        contextAttentionRouterEnabled: 'yes',
        contextAttentionRouterMode: 'learning',
      },
    },
  } as any)

  assert.equal(defaultStore.system.advancedRuntime.contextAttentionRouterEnabled, false)
  assert.equal(defaultStore.system.advancedRuntime.contextAttentionRouterMode, 'off')
  assert.equal(shadowStore.system.advancedRuntime.contextAttentionRouterEnabled, true)
  assert.equal(shadowStore.system.advancedRuntime.contextAttentionRouterMode, 'shadow')
  assert.equal(activeStore.system.advancedRuntime.contextAttentionRouterEnabled, true)
  assert.equal(activeStore.system.advancedRuntime.contextAttentionRouterMode, 'active')
  assert.equal(enabledStore.system.advancedRuntime.contextAttentionRouterEnabled, true)
  assert.equal(enabledStore.system.advancedRuntime.contextAttentionRouterMode, 'guarded')
  assert.equal(invalidStore.system.advancedRuntime.contextAttentionRouterEnabled, false)
  assert.equal(invalidStore.system.advancedRuntime.contextAttentionRouterMode, 'off')
})

test('ConfigStoreNormalizer defaults system safety governor to enabled protective mode', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const disabledStore = normalizer.normalizeStore({
    system: {
      systemSafety: {
        enabled: false,
        mode: 'observe',
      },
    },
  } as any)
  const invalidStore = normalizer.normalizeStore({
    system: {
      systemSafety: {
        enabled: 'yes',
        mode: 'panic',
      },
    },
  } as any)

  assert.equal(defaultStore.system.systemSafety.enabled, true)
  assert.equal(defaultStore.system.systemSafety.mode, 'protective')
  assert.equal(disabledStore.system.systemSafety.enabled, false)
  assert.equal(disabledStore.system.systemSafety.mode, 'observe')
  assert.equal(invalidStore.system.systemSafety.enabled, true)
  assert.equal(invalidStore.system.systemSafety.mode, 'protective')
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

test('ConfigStoreNormalizer defaults and normalizes auxiliary model configs', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const customStore = normalizer.normalizeStore({
    system: {
      auxiliaryModels: {
        gitCommitMessage: {
          provider: 'anthropic',
          model: ' claude-haiku-4-6 ',
        },
        memoryRelevance: {
          provider: 'unknown-provider',
          model: ' ignored-model ',
        },
      },
    },
  } as any)

  assert.equal(defaultStore.system.auxiliaryModels.gitCommitMessage.provider, 'chat-config')
  assert.equal(defaultStore.system.auxiliaryModels.memoryChatDraft.provider, 'chat-config')
  assert.equal(customStore.system.auxiliaryModels.gitCommitMessage.provider, 'anthropic')
  assert.equal(customStore.system.auxiliaryModels.gitCommitMessage.model, 'claude-haiku-4-6')
  assert.equal(customStore.system.auxiliaryModels.memoryRelevance.provider, 'chat-config')
  assert.equal(customStore.system.auxiliaryModels.memoryRelevance.model, 'ignored-model')
})

test('ConfigStoreNormalizer defaults automatic thinking translation off and preserves explicit opt-in', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const enabledStore = normalizer.normalizeStore({
    system: {
      autoTranslateThinking: true,
    },
  } as any)
  const invalidStore = normalizer.normalizeStore({
    system: {
      autoTranslateThinking: 'yes',
    },
  } as any)

  assert.equal(defaultStore.system.autoTranslateThinking, false)
  assert.equal(enabledStore.system.autoTranslateThinking, true)
  assert.equal(invalidStore.system.autoTranslateThinking, false)
})

test('ConfigStoreNormalizer defaults reasoning language to auto and preserves explicit preferences', () => {
  const normalizer = new ConfigStoreNormalizer()
  const defaultStore = normalizer.normalizeStore({} as any)
  const zhStore = normalizer.normalizeStore({
    system: {
      reasoningLanguage: 'zh',
    },
  } as any)
  const enStore = normalizer.normalizeStore({
    system: {
      reasoningLanguage: 'en',
    },
  } as any)
  const invalidStore = normalizer.normalizeStore({
    system: {
      reasoningLanguage: 'jp',
    },
  } as any)

  assert.equal(defaultStore.system.reasoningLanguage, 'auto')
  assert.equal(zhStore.system.reasoningLanguage, 'zh')
  assert.equal(enStore.system.reasoningLanguage, 'en')
  assert.equal(invalidStore.system.reasoningLanguage, 'auto')
})

test('ConfigStoreNormalizer migrates git private key config and preserves auth fields', () => {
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
        githubToken: ' ghp_test_token ',
        privateKeyPath: ' ~/.ssh/new_key ',
        sshKeyPath: ' ~/.ssh/legacy_key ',
      },
    },
  } as any)

  assert.equal(legacyStore.system.git.privateKeyPath, '~/.ssh/legacy_key')
  assert.equal(legacyStore.system.git.sshKeyPath, '~/.ssh/legacy_key')
  assert.equal(explicitStore.system.git.githubToken, 'ghp_test_token')
  assert.equal(explicitStore.system.git.privateKeyPath, '~/.ssh/new_key')
  assert.equal(explicitStore.system.git.sshKeyPath, '~/.ssh/legacy_key')
})
