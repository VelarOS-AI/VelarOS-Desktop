import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  applyPrimaryColorTheme,
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
} from '../../../../src/renderer/src/utils/primaryColorTheme'
import { DefaultRendererPreferences } from '../../../../src/shared/constants/config'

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

function appliedThemeVariables(color: unknown): Map<string, unknown> {
  const variables = new Map<string, unknown>()
  applyPrimaryColorTheme(
    {
      setProperty: (name, value) => {
        variables.set(name, value)
      },
      removeProperty: () => '',
    },
    color
  )
  return variables
}

void describe('primary color foreground', () => {
  void test('selects the stronger existing foreground contrast without changing the primary color', () => {
    for (const [input, primary, foreground] of [
      ['#aaa', '#aaaaaa', '#111111'],
      ['#888', '#888888', '#111111'],
      ['#0Af', '#00aaff', '#111111'],
      ['#000', '#000000', '#ffffff'],
      ['#fff', '#ffffff', '#111111'],
      ['#2563eb', '#2563eb', '#ffffff'],
    ] as const) {
      const variables = appliedThemeVariables(input)
      assert.equal(variables.get('--primary'), primary, input)
      assert.equal(variables.get('--primary-foreground'), foreground, input)
    }
  })

  void test('applies the default primary and its white foreground for invalid preferences', () => {
    for (const input of [undefined, null, 'not-a-color', 42]) {
      const variables = appliedThemeVariables(input)
      assert.equal(variables.get('--primary'), DEFAULT_PRIMARY_COLOR)
      assert.equal(variables.get('--primary-foreground'), '#ffffff')
    }
  })
})
