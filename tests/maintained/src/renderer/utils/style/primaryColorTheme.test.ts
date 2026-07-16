import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
  PrimaryColorPresets,
} from '../../../../../../src/renderer/src/utils/style/primaryColorTheme'

void describe('primary color presets', () => {
  void test('offers a unique curated palette that includes the existing default', () => {
    const colors = PrimaryColorPresets.map((preset) => preset.color)

    assert.equal(new Set(colors).size, colors.length)
    assert.ok(colors.includes(DEFAULT_PRIMARY_COLOR))
    assert.ok(colors.every((color) => normalizePrimaryColor(color) === color))
  })

  void test('preserves an existing valid custom color until the user chooses a preset', () => {
    assert.equal(normalizePrimaryColor('#be3a68'), '#be3a68')
  })
})
