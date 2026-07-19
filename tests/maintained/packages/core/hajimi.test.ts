import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  normalizeHajimiReasoningLevel,
  normalizeHajimiRunProfile,
  normalizeHajimiTaskPromptFeatures,
} from '../../../../packages/core/src/constants/hajimi'

void describe('Hajimi tolerant task configuration', () => {
  void test('keeps Widget and HTML Live Preview enabled together', () => {
    assert.deepEqual(
      normalizeHajimiTaskPromptFeatures(['html-artifact', 'widget', 'widget-html', 'unknown-plugin']),
      ['html-artifact', 'widget']
    )
  })

  void test('accepts friendly aliases and ignores invalid values', () => {
    assert.equal(normalizeHajimiRunProfile('fast'), 'compact')
    assert.equal(normalizeHajimiReasoningLevel('deep'), 'high')
    assert.equal(normalizeHajimiRunProfile('imaginary'), undefined)
    assert.equal(normalizeHajimiReasoningLevel({ value: 'high' }), undefined)
  })
})
