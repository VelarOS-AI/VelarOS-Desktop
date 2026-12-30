import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AuxiliaryModelConfig, ChatConfig } from '@velaros/ipc'

import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

import { createConversationConfiguration } from '../../../../src/main/application/runtime/ConversationConfiguration'
import { resolveAuxiliaryModelRuntime } from '../../../../src/main/application/runtime/AuxiliaryModelRuntime'
import { createExecutionChatConfigResolver } from '../../../../src/main/domain/rules/ModelExecutionChatConfig'
import { DefaultSystemConfig } from '../../../../src/shared/constants/config'

function fixture(override: Partial<AuxiliaryModelConfig> = {}) {
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  const systemConfig = {
    ...structuredClone(DefaultSystemConfig),
    providerRuntimeConfigs: (['openrouter', 'openai'] as const).map((provider) => ({
      ...composition.providerCollection.getDefaultRuntimeConfig(provider),
      enabled: true,
      apiKey: `${provider}-key`,
    })),
    auxiliaryModel: { ...DefaultSystemConfig.auxiliaryModel, ...override },
  }
  const chatConfig: ChatConfig = {
    provider: 'openrouter',
    model: 'chat-default',
  }
  const selectModel = createExecutionChatConfigResolver(composition.providerCollection)
  return { systemConfig, chatConfig, selectModel }
}

void test(`assistant does not resolve a model while disabled`, async () => {
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      ...fixture({ provider: '', model: '', enabled: false }),
      selection: { provider: 'openai', model: 'session-model' },
      modelResolver: { resolve: async () => assert.fail('disabled task resolved a model') },
    }),
    { code: 'VALIDATION' }
  )
})
void test(`assistant follows the current conversation provider, model and credentials`, async () => {
  const input = fixture()
  const captured = new Error('captured')
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      ...input,
      selection: { provider: 'openai', model: 'session-model' },
      modelResolver: {
        resolve: async (selection, context) => {
          assert.equal(selection.provider, 'openai')
          assert.equal(selection.model, 'session-model')
          assert.equal(selection.apiKey, undefined)
          assert.equal(
            context.providerRuntimeConfigs.find((row) => row.provider === selection.provider)
              ?.apiKey,
            'openai-key'
          )
          assert.equal(selection.reasoningLevel, 'low')
          throw captured
        },
      },
    }),
    (error) => error === captured
  )
})

void test('a file override takes precedence and a failed override is not retried on another model', async () => {
  const input = fixture({ provider: 'openai', model: 'override-model', enabled: true })
  let calls = 0
  const failure = new Error('provider unavailable')
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      ...input,
      selection: { provider: 'openrouter', model: 'session-model' },
      modelResolver: {
        resolve: async (selection) => {
          calls++
          assert.equal(selection.provider, 'openai')
          assert.equal(selection.model, 'override-model')
          throw failure
        },
      },
    }),
    (error) => error === failure
  )
  assert.equal(calls, 1)
})

void test('an unavailable explicit auxiliary provider does not inherit the chat service', () => {
  for (const provider of ['ollama', 'fixture-pending']) {
    const input = fixture({
      provider: provider as ChatConfig['provider'],
      model: 'chosen',
      enabled: true,
    })
    assert.throws(
      () =>
        resolveAuxiliaryModelRuntime({
          ...input,
          selection: { provider: 'openai', model: 'session-model' },
          modelResolver: {
            resolve: async () => assert.fail('an invalid override reached a model'),
          },
        }),
      { code: 'VALIDATION' }
    )
  }
})

void test('a conversation without a separate selection follows current global chat defaults', async () => {
  const input = fixture()
  const captured = new Error('captured')
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      ...input,
      selection: {},
      modelResolver: {
        resolve: async (selection, context) => {
          assert.equal(selection.model, 'chat-default')
          assert.equal(selection.apiKey, undefined)
          assert.equal(
            context.providerRuntimeConfigs.find((row) => row.provider === selection.provider)
              ?.apiKey,
            'openrouter-key'
          )
          throw captured
        },
      },
    }),
    (error) => error === captured
  )
})

void test('context management follows each chat by default and resolves an override only when needed', async () => {
  const { chatConfig, systemConfig, selectModel } = fixture()
  const seen: string[] = []
  const purposes: (string | undefined)[] = []
  const depths: unknown[] = []
  const config = createConversationConfiguration({
    read: () => ({ chat: chatConfig, system: systemConfig }),
    selectModel,
    modelResolver: {
      resolve: async (selection) => {
        seen.push(selection.provider + '/' + selection.model)
        return {
          providerId: selection.provider,
          model: selection.model,
          providerModel: selection.model,
          contextWindow: 128000,
          resolutionSource: 'provider-collection',
          resolutionTrace: [],
          supportedInputModalities: ['text'],
          provider: (_model, options) => {
            purposes.push(options?.purpose)
            depths.push(Reflect.get(options ?? {}, 'auxiliaryReasoningLevel'))
            return {
              supportedUrls: {},
              doGenerate: async () => assert.fail('unexpected generate'),
              doStream: async () => assert.fail('unexpected stream'),
              provider: 'fixture',
              modelId: selection.model,
              specificationVersion: 'v3',
            }
          },
        }
      },
    },
  })
  const signal = new AbortController().signal
  const configure = async () => {
    const current = await config.configure(
      {
        sessionId: 's',
        provider: 'openai',
        model: 'current',
        message: { role: 'user', textBlocks: ['test'], toolCalls: [] },
      },
      signal
    )
    assert('model' in current)
    assert.equal(current.model.id, 'openai/current')
    return current
  }
  const followed = await configure()
  assert(followed.assistantModel)
  const history = await followed.assistantModel(signal)
  const memory = await followed.assistantModel(signal)
  await followed.assistantModel(signal, 'decision')
  assert.deepEqual(purposes, [undefined, 'auxiliary', 'auxiliary', 'decision'])
  assert.equal(history.id, followed.model.id)
  assert.notEqual(history.limits, followed.model.limits)
  assert.notEqual(memory.limits, history.limits)
  assert.match(followed.routeKey!, /^[0-9a-f]{64}$/)
  systemConfig.auxiliaryModel = {
    ...systemConfig.auxiliaryModel,
    provider: 'openrouter',
    model: 'small',
    enabled: true,
  }
  const selected = await configure()
  assert.notEqual(selected.routeKey, followed.routeKey)
  const background = selected.assistantModel
  assert.deepEqual(seen, ['openai/current', 'openai/current'])
  assert(background)
  const decision = await background(signal, 'decision')
  const review = await background(signal)
  assert.equal(review.id, 'openrouter/small')
  assert.notEqual(decision.limits, review.limits)
  assert.deepEqual(seen, ['openai/current', 'openai/current', 'openrouter/small'])
  await assert.rejects(background(AbortSignal.abort()))
  systemConfig.auxiliaryModel.provider = 'openai'
  systemConfig.auxiliaryModel.model = 'current'
  const same = await configure()
  assert(same.assistantModel)
  assert.equal((await same.assistantModel(signal)).id, 'openai/current')
  assert.equal(seen.length, 4)
  systemConfig.auxiliaryModel.provider = 'openrouter'
  systemConfig.auxiliaryModel.model = 'small'
  assert.equal(followed.allowBrief?.(), false)
  assert.equal(selected.allowAutomaticMemory?.(), false)
  systemConfig.auxiliaryModel.provider = 'openai'
  const authorized = await configure()
  assert.equal(authorized.allowAutomaticMemory?.(), true)
  assert.equal(authorized.allowBrief?.(), true)
  const original = systemConfig.memory.userProvider
  systemConfig.memory.userProvider = original === 'local' ? 'mem0' : 'local'
  assert.equal(authorized.allowAutomaticMemory?.(), false)
  systemConfig.memory.userProvider = original
  assert.equal(authorized.allowNextSuggestions?.(), true)
  systemConfig.auxiliaryModel.nextSuggestions = false
  assert.equal(authorized.allowNextSuggestions?.(), false)
  assert.equal(authorized.allowSkillCapture?.(), true)
  const mode = systemConfig.advancedRuntime.permissionConfirmationMode
  systemConfig.advancedRuntime.permissionConfirmationMode =
    mode === 'never-ask' ? 'standard-open' : 'never-ask'
  assert.equal(authorized.allowSkillCapture?.(), false)
  systemConfig.advancedRuntime.permissionConfirmationMode = mode
  systemConfig.auxiliaryModel.skillCapture = false
  assert.equal(authorized.allowSkillCapture?.(), false)
  assert.equal(authorized.allowAutomaticMemory?.(), true)
  assert.equal(authorized.allowBrief?.(), true)
  let prior = 0
  for (const level of ['low', 'medium', 'high', 'xhigh', 'max'] as const) {
    systemConfig.auxiliaryModel.reasoningLevel = level
    const custom = await configure()
    assert(custom.assistantModel)
    const helper = await custom.assistantModel(signal, 'decision')
    assert.deepEqual(depths.slice(-2), [undefined, level])
    assert.equal(authorized.allowBrief?.(), true)
    const reserve = helper.limits.reasoningReserveTokens ?? 0
    assert.ok(reserve > prior)
    prior = reserve
  }
  systemConfig.auxiliaryModel.enabled = false
  const disabled = await configure()
  assert.equal(disabled.assistantModel, false)
  assert.equal(disabled.allowToolSetup?.(), true)
  assert.equal(disabled.allowAutomaticMemory?.(), false)
})
