import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
} from '../../../../../../apps/desktop/src/renderer/src/utils/style/primaryColorTheme'

void describe('primary color normalization', () => {
  void test('accepts arbitrary long and short hex colors', () => {
    assert.equal(normalizePrimaryColor('#be3a68'), '#be3a68')
    assert.equal(normalizePrimaryColor('#0AF'), '#00aaff')
  })

  void test('falls back only when the value is not a valid color', () => {
    assert.equal(normalizePrimaryColor('not-a-color'), DEFAULT_PRIMARY_COLOR)
  })
})
