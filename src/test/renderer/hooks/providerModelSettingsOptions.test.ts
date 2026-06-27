/**
 * @test-meta
 * title: Provider model settings options
 * summary: Renderer · 设置：验证 provider 列表的可见性和默认配置补全。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { AirJellyGatewayBaseURL, ChatProviderPresets } from '@velaros/core/constants/chat'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderModelCatalog,
} from '@velaros/core/types'

import {
  buildProviderPresetChatConfigPatch,
  buildProviderSettingsOptions,
  buildProviderSuggestedModelOptions,
  getCachedProviderModelCatalog,
  ProviderModelCatalogCacheTtlMs,
  writeProviderModelCatalogCacheEntry,
} from '../../../renderer/src/hooks/settings/model/useProviderModelSettings'

const GenericGatewayProviderId = 'freellmapi' as ChatProviderId
const TestDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(TestDir, '../../../..')

function readRepoFile(path: string): string {
  return readFileSync(resolve(RepoRoot, path), 'utf8')
}

test('provider settings keeps AirJelly and the OpenAI-compatible gateway visible without debug features', () => {
  const hiddenOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: 'airjelly',
    includeDebugProviders: false,
  })

  assert.equal(
    hiddenOptions.some((option) => option.value === 'airjelly'),
    true
  )
  assert.equal(
    hiddenOptions.some((option) => option.value === GenericGatewayProviderId),
    true
  )
})

test('provider settings keeps the selected gateway provider visible without debug features', () => {
  const options = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider: GenericGatewayProviderId,
    includeDebugProviders: false,
  })

  assert.equal(
    options.some((option) => option.value === GenericGatewayProviderId),
    true
  )
})

test('model settings persists provider changes through chat config immediately', () => {
  const source = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')

  assert.match(source, /updateConfig/u)
  assert.match(source, /persist:\s*'immediate'/u)
  assert.match(source, /buildProviderPresetChatConfigPatch/u)
})

test('model settings exposes auxiliary model task controls', () => {
  const hookSource = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')
  const sectionSource = readRepoFile(
    'src/renderer/src/components/settings/model/ModelSettingsSection.tsx'
  )
  const contextSource = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')

  assert.match(contextSource, /auxiliaryModels/u)
  assert.match(contextSource, /setAuxiliaryModelConfig/u)
  assert.match(hookSource, /useAuxiliaryModelSettings/u)
  assert.match(sectionSource, /AuxiliaryModelSettingsCard/u)
})

test('model settings exposes automatic thinking translation as a model behavior switch', () => {
  const hookSource = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')
  const sectionSource = readRepoFile(
    'src/renderer/src/components/settings/model/ModelSettingsSection.tsx'
  )
  const cardSource = readRepoFile(
    'src/renderer/src/components/business/model/ThinkingTranslationSettingsCard.tsx'
  )
  const contextSource = readRepoFile('src/renderer/src/hooks/app/provider/appContext.shared.ts')
  const providerSource = readRepoFile('src/renderer/src/hooks/app/provider/AppConfigProvider.tsx')
  const actionSource = readRepoFile('src/renderer/src/hooks/app/provider/useSystemConfigActions.ts')
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.match(contextSource, /autoTranslateThinking/u)
  assert.match(contextSource, /setAutoTranslateThinking/u)
  assert.match(providerSource, /runtimeConfig\.autoTranslateThinking/u)
  assert.match(actionSource, /setAutoTranslateThinking/u)
  assert.match(hookSource, /autoTranslateThinkingCard/u)
  assert.match(hookSource, /setAutoTranslateThinking/u)
  assert.match(sectionSource, /ThinkingTranslationSettingsCard/u)
  assert.match(zhMessages, /thinkingAutoTranslateLabel: '自动翻译思考过程'/u)
  assert.match(enMessages, /thinkingAutoTranslateLabel: 'Auto-translate thinking'/u)
  assert.doesNotMatch(hookSource, /reasoningLanguageOptions/u)
  assert.doesNotMatch(cardSource, /reasoningLanguageLabel/u)
  assert.doesNotMatch(cardSource, /onReasoningLanguageChange/u)
  assert.doesNotMatch(cardSource, /<Select/u)
})

test('model settings exposes default model as editable remote suggestions', () => {
  const hookSource = readRepoFile(
    'src/renderer/src/hooks/settings/model/useProviderModelSettings.ts'
  )
  const settingsSource = readRepoFile('src/renderer/src/hooks/settings/model/useModelSettings.ts')
  const cardSource = readRepoFile(
    'src/renderer/src/components/business/model/ModelProviderConfigCard.tsx'
  )
  const cardStyles = readRepoFile(
    'src/renderer/src/styles/components/business/model/ModelProviderConfigCard.module.css'
  )

  assert.match(hookSource, /listProviderModels/u)
  assert.match(hookSource, /ProviderModelCatalogCacheTtlMs/u)
  assert.match(settingsSource, /loadSuggestions/u)
  assert.match(settingsSource, /commitDraft/u)
  assert.match(cardSource, /<datalist/u)
  assert.match(cardSource, /onFocus=\{control\.model\.onOpen\}/u)
  assert.match(cardSource, /className=\{styles\.modelSelectInput\}/u)
  assert.match(cardStyles, /\.modelInputWrap\s*\{[\s\S]*width:\s*var\(--model-provider-control-width\);/u)
  assert.match(cardStyles, /\.modelSelectInput\s*\{[\s\S]*height:\s*var\(--ui-control-height-sm\);/u)
  assert.match(cardStyles, /\.modelSelectInput\s*\{[\s\S]*background:\s*rgba\(17,\s*17,\s*17,\s*0\.05\);/u)
  assert.doesNotMatch(cardSource, /ModelSelectionControl/u)
})

test('provider preset patch falls back to AirJelly defaults for persistence', () => {
  assert.deepEqual(buildProviderPresetChatConfigPatch('airjelly', []), {
    provider: 'airjelly',
    apiKey: 'airjelly-dev',
    baseURL: AirJellyGatewayBaseURL,
    model: 'auto',
  })
})

test('provider preset patch persists the selected provider runtime values', () => {
  const providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [
    {
      provider: 'airjelly',
      enabled: true,
      apiKey: 'airjelly-team-key',
      baseURL: 'https://airjelly.example/v1',
      defaultModel: 'pro',
    },
  ]

  assert.deepEqual(buildProviderPresetChatConfigPatch('airjelly', providerRuntimeConfigs), {
    provider: 'airjelly',
    apiKey: 'airjelly-team-key',
    baseURL: 'https://airjelly.example/v1',
    model: 'pro',
  })
})

test('provider model suggestions merge remote models while preserving manual input', () => {
  const options = buildProviderSuggestedModelOptions({
    provider: 'openai',
    currentModel: 'custom-current-model',
    catalog: {
      provider: 'openai',
      source: 'remote',
      fetchedAt: 123,
      models: [
        { id: 'gpt-5.1', label: 'gpt-5.1' },
        { id: 'gpt-5.1-mini', label: 'gpt-5.1-mini' },
      ],
    },
    query: '',
  })

  assert.deepEqual(
    options.map((option) => option.value),
    ['custom-current-model', 'gpt-5.1', 'gpt-5.1-mini']
  )
})

test('provider model suggestions filter by user input without hiding typed custom model', () => {
  const options = buildProviderSuggestedModelOptions({
    provider: 'openai',
    currentModel: 'custom-current-model',
    catalog: {
      provider: 'openai',
      source: 'remote',
      fetchedAt: 123,
      models: [
        { id: 'gpt-5.1', label: 'gpt-5.1' },
        { id: 'gpt-5.1-mini', label: 'gpt-5.1-mini' },
      ],
    },
    query: 'mini',
  })

  assert.deepEqual(
    options.map((option) => option.value),
    ['custom-current-model', 'gpt-5.1-mini']
  )
})

test('provider model suggestions do not fall back to maintained provider catalogs', () => {
  const options = buildProviderSuggestedModelOptions({
    provider: 'openai',
    currentModel: '',
    catalog: null,
    query: '',
  })

  assert.deepEqual(options, [])
})

test('provider model catalog cache reuses one provider fetch for 24 hours', () => {
  const now = 1_000_000
  const catalog: ProviderModelCatalog = {
    provider: 'openai',
    source: 'remote',
    fetchedAt: now,
    models: [{ id: 'gpt-5.1', label: 'gpt-5.1' }],
  }
  const cache = writeProviderModelCatalogCacheEntry({
    cache: {},
    provider: 'openai',
    signature: 'provider-signature-a',
    catalog,
    now,
  })

  assert.deepEqual(
    getCachedProviderModelCatalog({
      cache,
      provider: 'openai',
      signature: 'provider-signature-a',
      now: now + ProviderModelCatalogCacheTtlMs - 1,
    }),
    catalog
  )
  assert.equal(
    getCachedProviderModelCatalog({
      cache,
      provider: 'openai',
      signature: 'provider-signature-a',
      now: now + ProviderModelCatalogCacheTtlMs,
    }),
    null
  )
  assert.equal(
    getCachedProviderModelCatalog({
      cache,
      provider: 'openai',
      signature: 'provider-signature-b',
      now: now + 1_000,
    }),
    null
  )
})
