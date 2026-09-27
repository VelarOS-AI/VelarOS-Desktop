import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { AuxiliaryModelConfig } from '@velaros/ipc'

import { createModelRuntimeComposition } from '@velaros-ai/model'

import {
  isAuxiliaryModelTaskEnabled,
  resolveAuxiliaryModelRuntime,
} from '../../../../src/main/application/runtime/AuxiliaryModelRuntime'
import { DefaultSystemConfig } from '../../../../src/shared/constants/config'

function configuration(selection: AuxiliaryModelConfig) {
  return {
    ...structuredClone(DefaultSystemConfig),
    auxiliaryModels: {
      ...structuredClone(DefaultSystemConfig.auxiliaryModels),
      chatSuggestions: selection,
    },
  }
}

void test('incomplete auxiliary configuration cannot resolve or call a model', async () => {
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  let resolutions = 0
  for (const selection of [
    { provider: '' as const, model: '', enabled: true },
    { provider: 'openai' as const, model: '', enabled: true },
    { provider: '' as const, model: 'chosen', enabled: true },
  ]) {
    const systemConfig = configuration(selection)
    assert.equal(isAuxiliaryModelTaskEnabled(systemConfig, 'chatSuggestions'), false)
    await assert.rejects(
      resolveAuxiliaryModelRuntime({
        taskId: 'chatSuggestions',
        systemConfig,
        providerCollection: composition.providerCollection,
        modelResolver: {
          resolve: async () => {
            resolutions++
            throw new Error('must not resolve')
          },
        },
      }),
      { code: 'VALIDATION' }
    )
  }
  assert.equal(resolutions, 0)
})

void test('configured official auxiliary models reach the current resolver unchanged', async () => {
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  composition.velarCloudRuntime.registerProvider('velaros', {
    baseURL: 'https://cloud.example/v1/model',
    fetch: async () => Response.json({}),
  })
  const systemConfig = configuration({
    provider: 'velaros',
    model: 'VelarOS/chosen',
    enabled: true,
  })
  const runtime = await resolveAuxiliaryModelRuntime({
    taskId: 'chatSuggestions',
    systemConfig,
    providerCollection: composition.providerCollection,
    modelResolver: composition.agentModelResolver,
  })
  assert.equal(runtime.providerId, 'velaros')
  assert.equal(runtime.model, 'VelarOS/chosen')
})

void test('failed auxiliary resolution never retries with the primary model', async () => {
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  const systemConfig = configuration({ provider: 'openai', model: 'chosen', enabled: true })
  let resolutions = 0
  const failure = new Error('configured provider unavailable')
  await assert.rejects(
    resolveAuxiliaryModelRuntime({
      taskId: 'chatSuggestions',
      systemConfig,
      providerCollection: composition.providerCollection,
      modelResolver: {
        resolve: async () => {
          resolutions++
          throw failure
        },
      },
    }),
    (error) => error === failure
  )
  assert.equal(resolutions, 1)
})

void test('automatic auxiliary tasks require both configuration and their enabled switch', () => {
  const systemConfig = structuredClone(DefaultSystemConfig)
  systemConfig.auxiliaryModels.chatSuggestions.enabled = true
  assert.equal(isAuxiliaryModelTaskEnabled(systemConfig, 'chatSuggestions'), false)
  systemConfig.auxiliaryModels.chatSuggestions = {
    provider: 'velaros',
    model: 'velaros/auto',
    enabled: true,
  }
  assert.equal(isAuxiliaryModelTaskEnabled(systemConfig, 'chatSuggestions'), true)
  systemConfig.auxiliaryModels.chatSuggestions.enabled = false
  assert.equal(isAuxiliaryModelTaskEnabled(systemConfig, 'chatSuggestions'), false)
})
