import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AuxiliaryModelConfig, ChatConfig } from '@velaros/ipc'

import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

import { resolveAuxiliaryModelRuntime } from '../../../../src/main/application/runtime/AuxiliaryModelRuntime'
import { createExecutionChatConfigResolver } from '../../../../src/main/domain/rules/ModelExecutionChatConfig'
import { DefaultSystemConfig } from '../../../../src/shared/constants/config'

function fixture(override: AuxiliaryModelConfig = { provider: '', model: '', enabled: true }) {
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
    auxiliaryModels: { thinkingTranslation: override, chatSuggestions: override },
  }
  const chatConfig: ChatConfig = {
    provider: 'openrouter',
    model: 'chat-default',
  }
  const selectModel = createExecutionChatConfigResolver(composition.providerCollection)
  return { systemConfig, chatConfig, selectModel }
}

for (const taskId of ['thinkingTranslation', 'chatSuggestions'] as const) {
  void test(`${taskId} does not resolve a model while disabled`, async () => {
    await assert.rejects(
      resolveAuxiliaryModelRuntime({
        ...fixture({ provider: '', model: '', enabled: false }),
        taskId,
        selection: { provider: 'openai', model: 'session-model' },
        modelResolver: { resolve: async () => assert.fail('disabled task resolved a model') },
      }),
      { code: 'VALIDATION' }
    )
  })
  void test(`${taskId} follows the current conversation provider, model and credentials`, async () => {
    const input = fixture()
    const captured = new Error('captured')
    await assert.rejects(
      resolveAuxiliaryModelRuntime({
        ...input,
        taskId,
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
}

void test('a file override takes precedence and a failed override is not retried on another model', async () => {
  const input = fixture({ provider: 'openai', model: 'override-model', enabled: true })
  let calls = 0
  const failure = new Error('provider unavailable')
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      ...input,
      taskId: 'chatSuggestions',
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
          taskId: 'chatSuggestions',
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
      taskId: 'thinkingTranslation',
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
