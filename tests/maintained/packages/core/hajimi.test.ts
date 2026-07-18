import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  normalizeHajimiReasoningLevel,
  normalizeHajimiRunProfile,
  normalizeHajimiTaskPromptFeatures,
} from '../../../../packages/core/src/constants/hajimi'

void describe('Hajimi tolerant task configuration', () => {
  void test('maps Widget HTML requests to HTML Artifact and resolves mutual exclusion', () => {
    assert.deepEqual(
      normalizeHajimiTaskPromptFeatures(['widget', 'widget-html', 'unknown-plugin']),
      ['html-artifact']
    )
  })

  void test('accepts friendly aliases and ignores invalid values', () => {
    assert.equal(normalizeHajimiRunProfile('fast'), 'compact')
    assert.equal(normalizeHajimiReasoningLevel('deep'), 'high')
    assert.equal(normalizeHajimiRunProfile('imaginary'), undefined)
    assert.equal(normalizeHajimiReasoningLevel({ value: 'high' }), undefined)
  })
})
