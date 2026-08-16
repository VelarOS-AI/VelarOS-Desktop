import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { DefaultRendererPreferences } from '../../../../../../apps/desktop/src/shared/constants/config'
import {
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
} from '../../../../../../apps/desktop/src/renderer/src/utils/style/primaryColorTheme'

void describe('primary color normalization', () => {
  void test('uses the former onboarding blue preset as the default', () => {
    assert.equal(DEFAULT_PRIMARY_COLOR, '#2563eb')
    assert.equal(DefaultRendererPreferences.primaryColor, DEFAULT_PRIMARY_COLOR)
    assert.equal(normalizePrimaryColor(undefined), '#2563eb')
  })

  void test('accepts arbitrary long and short hex colors', () => {
    assert.equal(normalizePrimaryColor('#be3a68'), '#be3a68')
    assert.equal(normalizePrimaryColor('#0AF'), '#00aaff')
  })

  void test('falls back only when the value is not a valid color', () => {
    assert.equal(normalizePrimaryColor('not-a-color'), DEFAULT_PRIMARY_COLOR)
  })
})
