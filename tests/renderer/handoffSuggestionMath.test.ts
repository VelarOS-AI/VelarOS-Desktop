import { describe, expect, test } from 'bun:test'

import {
  appendHandoffRunwaySample,
  HandoffMinCompactionGenerations,
  HandoffPostCompactionPressurePercent,
  HandoffRunwaySampleLimit,
  isHandoffRunwayShrinking,
  resolveHandoffDegradationSignal,
  shouldArmHandoffSuggestion,
} from '../../src/renderer/src/hooks/chat/runtime/hooks/useChat/handoffSuggestion.pure'
import type { ChatSessionHandoffSuggestionState } from '../../src/renderer/src/hooks/chat/runtime/models/chatTypes'

// 转交触发数学的纯函数护栏：真机链路用 hook arm_handoff 绕过判定驱动卡片后链路，
// 「压不下去 + 变频繁」的自然触发条件在这里穷举覆盖。
function makeHandoff(
  input: Partial<ChatSessionHandoffSuggestionState> = {}
): ChatSessionHandoffSuggestionState {
  return {
    status: 'idle',
    compactionGenerations: 0,
    lastCompactionSourceCount: null,
    runwaySamples: [],
    snoozedAtGenerations: null,
    snoozedAtMessageCount: null,
    armedCardId: null,
    handedOffToFolderId: null,
    updatedAt: 0,
    ...input,
  }
}

describe('appendHandoffRunwaySample', () => {
  test('首代压缩只记基线，不产生样本', () => {
    expect(appendHandoffRunwaySample([], null, 12)).toEqual([])
  })

  test('后续压缩记录两代之间的新增消息量', () => {
    expect(appendHandoffRunwaySample([], 12, 20)).toEqual([8])
    expect(appendHandoffRunwaySample([8], 20, 24)).toEqual([8, 4])
  })

  test('覆盖数回退时钳到 0，不产生负 runway', () => {
    expect(appendHandoffRunwaySample([8], 20, 16)).toEqual([8, 0])
  })

  test('样本窗口按上限滚动', () => {
    let samples: number[] = []
    let prev = 0
    for (let index = 1; index <= HandoffRunwaySampleLimit + 3; index += 1) {
      const next = prev + index
      samples = appendHandoffRunwaySample(samples, prev, next)
      prev = next
    }
    expect(samples.length).toBe(HandoffRunwaySampleLimit)
  })
})

describe('isHandoffRunwayShrinking', () => {
  test('样本不足不判收缩', () => {
    expect(isHandoffRunwayShrinking([])).toBe(false)
    expect(isHandoffRunwayShrinking([8])).toBe(false)
  })

  test('最新 runway 明显小于此前最大值判收缩', () => {
    expect(isHandoffRunwayShrinking([8, 4])).toBe(true)
  })

  test('正常波动（≥0.75×此前最大）不误报，边界取不收缩', () => {
    expect(isHandoffRunwayShrinking([8, 5])).toBe(true)
    expect(isHandoffRunwayShrinking([8, 6])).toBe(false)
    expect(isHandoffRunwayShrinking([8, 8])).toBe(false)
  })

  test('此前最大为 0 时不判收缩（避免除零语义）', () => {
    expect(isHandoffRunwayShrinking([0, 0])).toBe(false)
  })
})

describe('resolveHandoffDegradationSignal', () => {
  test('代数不足 → insufficient-generations', () => {
    const signal = resolveHandoffDegradationSignal(
      makeHandoff({ compactionGenerations: HandoffMinCompactionGenerations - 1, runwaySamples: [8, 4] }),
      90
    )
    expect(signal.degraded).toBe(false)
    expect(signal.reason).toBe('insufficient-generations')
  })

  test('压后用量恢复 → pressure-recovered', () => {
    const signal = resolveHandoffDegradationSignal(
      makeHandoff({ compactionGenerations: 3, runwaySamples: [8, 4] }),
      HandoffPostCompactionPressurePercent - 1
    )
    expect(signal.degraded).toBe(false)
    expect(signal.reason).toBe('pressure-recovered')
  })

  test('runway 稳定 → runway-stable', () => {
    const signal = resolveHandoffDegradationSignal(
      makeHandoff({ compactionGenerations: 3, runwaySamples: [8, 8] }),
      90
    )
    expect(signal.degraded).toBe(false)
    expect(signal.reason).toBe('runway-stable')
  })

  test('三条件齐备才 degraded', () => {
    const signal = resolveHandoffDegradationSignal(
      makeHandoff({ compactionGenerations: 2, runwaySamples: [8, 4] }),
      70
    )
    expect(signal.degraded).toBe(true)
    expect(signal.reason).toBeNull()
  })
})

describe('shouldArmHandoffSuggestion', () => {
  const degraded = resolveHandoffDegradationSignal(
    makeHandoff({ compactionGenerations: 3, runwaySamples: [8, 4] }),
    90
  )

  test('未降级不布防', () => {
    const calm = resolveHandoffDegradationSignal(makeHandoff(), 10)
    expect(shouldArmHandoffSuggestion(makeHandoff(), calm)).toBe(false)
  })

  test('idle + 降级 → 布防', () => {
    expect(shouldArmHandoffSuggestion(makeHandoff({ status: 'idle' }), degraded)).toBe(true)
  })

  test('armed / handed-off 不重复布防', () => {
    expect(shouldArmHandoffSuggestion(makeHandoff({ status: 'armed' }), degraded)).toBe(false)
    expect(shouldArmHandoffSuggestion(makeHandoff({ status: 'handed-off' }), degraded)).toBe(false)
  })

  test('snoozed 需再积累一代压缩才重弹', () => {
    const snoozedAtSame = makeHandoff({ status: 'snoozed', snoozedAtGenerations: 3 })
    expect(shouldArmHandoffSuggestion(snoozedAtSame, degraded)).toBe(false)

    const snoozedEarlier = makeHandoff({ status: 'snoozed', snoozedAtGenerations: 2 })
    expect(shouldArmHandoffSuggestion(snoozedEarlier, degraded)).toBe(true)
  })
})
