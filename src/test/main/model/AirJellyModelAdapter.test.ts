import assert from 'node:assert/strict'
import test from 'node:test'
import type { AirJellyAgentModelConfig } from '../../../main/model/AirJellyGatewayClient'
import {
  createAirJellyReasoningProviderOptions,
  shouldEnableAirJellyReasoning,
} from '../../../main/model/AirJellyModelAdapter'

function createConfig(
  overrides: Partial<AirJellyAgentModelConfig> = {}
): AirJellyAgentModelConfig {
  return {
    provider: 'anthropic',
    model: 'anthropic/us.anthropic.claude-sonnet-4-6',
    ...overrides,
  }
}

test('AirJelly reasoning falls back to model capability inference', () => {
  assert.equal(shouldEnableAirJellyReasoning(createConfig()), true)
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'google',
        model: 'google/gemini-2.5-pro',
      })
    ),
    true
  )
  assert.equal(
    shouldEnableAirJellyReasoning(
      createConfig({
        provider: 'deepseek',
        model: 'deepseek-reasoner',
      })
    ),
    true
  )
})

test('AirJelly reasoning honors an explicit gateway flag', () => {
  assert.equal(shouldEnableAirJellyReasoning(createConfig({ reasoning: true })), true)
  assert.equal(shouldEnableAirJellyReasoning(createConfig({ reasoning: false })), false)
})

test('AirJelly reasoning enables summarized adaptive thinking for Claude 4.6', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({ reasoning: true, maxTokens: 12_000 })
  ) as Record<string, { thinking: { type: string; display?: string }; effort?: string }>

  assert.deepEqual(providerOptions.anthropic, {
    sendReasoning: true,
    thinking: {
      type: 'adaptive',
      display: 'summarized',
    },
    effort: 'medium',
  })
  assert.deepEqual(providerOptions.airjelly, providerOptions.anthropic)
})

test('AirJelly reasoning enables Gemini thoughts when the gateway marks it supported', () => {
  const providerOptions = createAirJellyReasoningProviderOptions(
    createConfig({
      provider: 'vertex',
      model: 'gemini-2.5-pro',
      reasoning: true,
      maxTokens: 10_000,
    })
  ) as Record<string, { thinkingConfig: { includeThoughts: boolean; thinkingBudget: number } }>

  assert.deepEqual(providerOptions.vertex, {
    thinkingConfig: {
      includeThoughts: true,
      thinkingBudget: 3500,
    },
  })
  assert.deepEqual(providerOptions.google, providerOptions.vertex)
})
