import { describe, expect, test } from 'bun:test'

import { resolvePlanModePromptFeatures } from '../../../src/renderer/src/hooks/chat/composer/usePlanModePreflight'

describe('plan mode prompt resolver', () => {
  test('enables plan directly when the user expresses plan intent', () => {
    const originalFeatures = ['widget'] as const

    expect(
      resolvePlanModePromptFeatures({
        enabled: true,
        input: '先给我一个实现计划，然后再动手',
        promptFeatures: [...originalFeatures],
      })
    ).toEqual(['widget', 'plan'])
  })

  test('preserves manual plan selection without duplicates', () => {
    expect(
      resolvePlanModePromptFeatures({
        enabled: true,
        input: '直接处理',
        promptFeatures: ['plan'],
      })
    ).toEqual(['plan'])
  })

  test('proposal intent takes precedence over plan and enters proposal mode directly', () => {
    expect(
      resolvePlanModePromptFeatures({
        enabled: true,
        input: '先给我一个技术方案，不要开始实现',
        promptFeatures: ['plan'],
      })
    ).toEqual(['proposal'])
  })

  test('respects explicit proposal-mode negation', () => {
    expect(
      resolvePlanModePromptFeatures({
        enabled: true,
        input: '不要用方案模式，直接处理',
        promptFeatures: [],
      })
    ).toEqual([])
  })

  test('respects negation and disabled surfaces', () => {
    expect(
      resolvePlanModePromptFeatures({
        enabled: true,
        input: '不要做计划，直接处理',
        promptFeatures: [],
      })
    ).toEqual([])
    expect(
      resolvePlanModePromptFeatures({
        enabled: false,
        input: '给我一个计划',
        promptFeatures: [],
      })
    ).toEqual([])
  })
})
