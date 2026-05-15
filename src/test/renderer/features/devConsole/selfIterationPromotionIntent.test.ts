import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  extractSelfIterationPromotionIntent,
  SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
  stripSelfIterationPromotionIntentFromText,
} from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationPromotionIntent'

test('extractSelfIterationPromotionIntent reads explicit ready intent lines only', () => {
  const intent = extractSelfIterationPromotionIntent(
    [
      '验证已经通过，分身重启后没有 runtime error。',
      'SELF_ITERATION_PROMOTION_INTENT: {"ready":true,"reason":"check passed and target restart is healthy"}',
    ].join('\n')
  )

  assert.deepEqual(intent, {
    ready: true,
    reason: 'check passed and target restart is healthy',
    requiresHostRestart: false,
    restartReason: null,
  })
})

test('extractSelfIterationPromotionIntent reads host restart intent', () => {
  const intent = extractSelfIterationPromotionIntent(
    'SELF_ITERATION_PROMOTION_INTENT: {"ready":true,"reason":"merged main change","requiresHostRestart":true,"restartReason":"main process prompt changed"}'
  )

  assert.deepEqual(intent, {
    ready: true,
    reason: 'merged main change',
    requiresHostRestart: true,
    restartReason: 'main process prompt changed',
  })
})

test('extractSelfIterationPromotionIntent ignores missing or non-ready intents', () => {
  assert.equal(extractSelfIterationPromotionIntent('可以继续迭代，不要合并。'), null)
  assert.equal(
    extractSelfIterationPromotionIntent(
      'SELF_ITERATION_PROMOTION_INTENT: {"ready":false,"reason":"needs more work"}'
    ),
    null
  )
  assert.equal(extractSelfIterationPromotionIntent('SELF_ITERATION_PROMOTION_INTENT: nope'), null)
})

test('promotion intent instruction includes the exact marker', () => {
  assert.ok(
    SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION.includes('SELF_ITERATION_PROMOTION_INTENT:')
  )
  assert.ok(SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION.includes('"ready":true'))
  assert.ok(SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION.includes('"requiresHostRestart":false'))
})

test('stripSelfIterationPromotionIntentFromText removes marker lines', () => {
  const stripped = stripSelfIterationPromotionIntentFromText(
    ['摘要一行。', '', 'SELF_ITERATION_PROMOTION_INTENT: {"ready":true,"reason":"ok"}', ''].join('\n')
  )
  assert.equal(stripped, '摘要一行。')
})

test('stripSelfIterationPromotionIntentFromText removes marker lines with indentation', () => {
  const stripped = stripSelfIterationPromotionIntentFromText(
    ['摘要一行。', '', '  \t SELF_ITERATION_PROMOTION_INTENT: {"ready":true,"reason":"ok"}', ''].join('\n')
  )
  assert.equal(stripped, '摘要一行。')
})
