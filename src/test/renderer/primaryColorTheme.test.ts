import { describe, expect, test } from 'bun:test'

import {
  buildPrimaryColorThemeVariables,
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
} from '../../renderer/src/utils/style/primaryColorTheme'

describe('primary color theme variables', () => {
  test('keeps white foreground for the default dark primary color', () => {
    expect(normalizePrimaryColor(undefined)).toBe(DEFAULT_PRIMARY_COLOR)

    const variables = buildPrimaryColorThemeVariables(DEFAULT_PRIMARY_COLOR)

    expect(variables['--primary']).toBe('#111111')
    expect(variables['--primary-rgb']).toBe('17, 17, 17')
    expect(variables['--primary-foreground']).toBe('#ffffff')
  })

  test('uses dark foreground when the selected primary color is light', () => {
    const variables = buildPrimaryColorThemeVariables('#ffffff')

    expect(variables['--primary']).toBe('#ffffff')
    expect(variables['--primary-rgb']).toBe('255, 255, 255')
    expect(variables['--primary-foreground']).toBe('#111111')
  })
})
